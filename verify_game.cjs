'use strict';
// Dependency-free regression checks: node verify_game.cjs
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');
const source = name => fs.readFileSync(path.join(__dirname, name), 'utf8');

function loadGame(search = '', savedScheme = null, options = {}) {
  const elements = new Map(), documentListeners = new Map(), requests = [];
  const storage = new Map(savedScheme ? [['tetridge.onlineControls', savedScheme]] : []);
  const document = {activeElement:null, addEventListener(type, fn) {documentListeners.set(type, fn);}};
  function element(id) {
    if (elements.has(id)) return elements.get(id);
    const listeners = new Map(), attrs = new Map();
    const el = {
      id, hidden:false, value:'', textContent:'', dataset:{}, style:{}, children:[],
      classList:{toggle(){}}, parentElement:{dataset:{}},
      addEventListener(type, fn) {listeners.set(type, fn);},
      emit(type, values = {}) {return listeners.get(type)?.({target:el, preventDefault(){}, ...values});},
      append(child) {this.children.push(child);},
      setAttribute(key, value) {attrs.set(key, value);}, getAttribute(key) {return attrs.get(key);},
      focus() {document.activeElement = el;}, matches() {return false;}, getContext() {return {};}
    };
    elements.set(id, el);
    return el;
  }
  document.getElementById = element;
  document.createElement = () => element('created-' + elements.size);
  const context = {
    console, document, URL, URLSearchParams, Map, Set, WeakMap, WeakSet,
    location:{search, href:'http://localhost/game.html' + search},
    localStorage:{getItem:key => storage.get(key) ?? null, setItem:(key, val) => storage.set(key, val)},
    sessionStorage:{getItem:() => null},
    performance:{now:() => 1000}, requestAnimationFrame:() => 1,
    Image:class {}, Path2D:class {}, matchMedia:() => ({matches:false}),
    fetch:(...args) => {requests.push(args); return new Promise(() => {});},
    AbortController, setTimeout:() => 1, clearTimeout(){}, ...options
  };
  vm.createContext(context);
  vm.runInContext('let seed=12345;Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);', context);
  for (const name of ['planck.min.js','visual-art.js','lab-physics.js','bridge-rule.js',
    'item-data.js','bridge-collapse.js','player-profiles.js','game-finale.js','game-network.js']) vm.runInContext(source(name), context);
  // Expose closure state only inside this VM; production has no testing hooks.
  const exportCode = `
    const realPublishState=publishState;
    render=()=>{};publishState=()=>{};
    globalThis.testGame={get players(){return players;},network,keys,frame,reset,move,fall,land,
      enterRoom,openEvents,realtimePost,realPublishState,applyRemoteInput,keyBinding,bindings,blastKey,clear,makeSnapshot,receiveSnapshot,updateConnection,sendInput,clearRepeats,settledPose,useItem,finish,
      setScheme(s){onlineScheme=s;},configureSeat(index){
        network.mode=index?'guest':'host';network.session={player:index,inputs:[],sendingInputs:true,inputSequence:0,inputBatch:8,stream:'test-stream',predictions:[]};network.started=true;
      },start(){reset();},setFinale(index){winner=index;paused=true;finale={startedAt:0,blastedAt:null};},
      get finale(){return finale;},get winner(){return winner;}};
  `;
  const code = source('game.js').replace(/\}\)\(\);\s*$/, exportCode + '\n})();');
  vm.runInContext(code, context);
  function key(type, key, code, extra = {}) {
    documentListeners.get(type)({key, code, repeat:false, preventDefault(){}, ...extra});
  }
  return {context, game:context.testGame, element, key, requests, storage};
}

const terrain = [[[18,340],[150,340],[150,670],[18,670]],
  [[194,340],[282,340],[282,384],[194,384]],[[326,340],[458,340],[458,670],[326,670]]];
const local = loadGame(), P = local.context.TetridgePhysics;

// Flat supported stacks should retain the same visible grid after physics settles.
const board = P.createBoard(.65, terrain);
for (let row = 0; row < 4; row++) {
  board.blocks.push(P.piece('O', 40, 296 - row * 44));
  for (let step = 0; step < 240; step++) P.simulate(board);
}
board.blocks.forEach((block, row) => {
  assert.ok(Math.abs(block.x - 62) < .01, 'stack horizontal alignment');
  assert.ok(Math.abs(block.y - (318 - row * 44)) < .01, 'stack vertical alignment');
  assert.ok(Math.abs(block.angle) < .0001, 'flat stack should not acquire artificial tilt');
});

for (let sample = 0; sample < 2000; sample++) {
  const islands = P.randomLayout();
  islands.forEach((island, i) => {
    assert.ok(island[0][1] >= P.LIMIT + 8 * P.CELL, 'island height cap');
    assert.ok(island[0][1] <= 450 - 3 * P.CELL, 'island visible above floor');
    assert.ok(Math.abs((island[0][1] - 340) % P.CELL) < 1e-8, 'vertical terrain grid');
    assert.equal((island[0][0] - 18) % P.CELL, 0, 'horizontal terrain grid');
    if (i) assert.ok(island[0][0] - islands[i-1][1][0] >= P.CELL, 'islands do not overlap');
  });
}

// Every shape keeps cell edges on the grid during full rotations and translation.
for (const name of Object.keys(P.shapes)) {
  const player = local.game.players[0];
  player.board = P.createBoard(.65, terrain);
  const body = P.piece(name, 172, 120);
  const pivot = name === 'I' ? {x:44,y:22} : name === 'O' ? {x:22,y:22} : {x:33,y:33};
  body.rotationPivot = {x:172+pivot.x-body.x, y:120+pivot.y-body.y};
  player.active = body;
  for (let turn = 0; turn < 4; turn++) {
    local.game.move(0, 0, Math.PI/2);
    for (const cell of body.cells) {
      const box = P.polygon(body, cell).bounds;
      assert.ok(Math.abs((box.l-18)/22 - Math.round((box.l-18)/22)) < 1e-8, name + ' rotated x grid');
      assert.ok(Math.abs((box.t-340)/22 - Math.round((box.t-340)/22)) < 1e-8, name + ' rotated y grid');
    }
  }
  const x = body.x;
  local.game.move(0, 22);
  assert.equal(body.x, x + 22);
}

// A small real overlap must be rejected in both lateral and downward placement.
{
  const player = local.game.players[0];
  const base = P.piece('O', 40, 296);
  player.board = P.createBoard(.65, terrain);
  player.board.blocks.push(base);
  player.active = P.piece('O', 83.7, 296);
  assert.equal(local.game.clear(player, player.active), false, 'reject .3px side penetration');
}

// Solver drift must not close a one-cell slot that is visibly open on the grid.
{
  const run=loadGame(),P=run.context.TetridgePhysics,player=run.game.players[0];
  player.board=P.createBoard(.65,terrain);
  player.board.blocks.push(P.piece('O',43,296));
  const active=P.piece('O',84,296);player.active=active;
  assert.equal(run.game.clear(player,active),false);
  const x=active.x;run.game.move(0,22);
  assert.equal(active.x,x+22,'player can escape a pile that moved into the active piece');
  assert.equal(run.game.clear(player,active),true);
}
for (const drift of [-.08, -.04, .04, .08]) {
  const run = loadGame(), P = run.context.TetridgePhysics, player = run.game.players[0];
  const flat = [[[18,340],[480,340],[480,670],[18,670]], terrain[1], terrain[2]];
  player.board = P.createBoard(.65, flat);
  const left = P.piece('O', 40, 296), right = P.piece('O', 106, 296);
  left.x += drift; right.x += drift;
  player.board.blocks.push(left, right);
  const bar = P.piece('I', 0, 0);
  bar.angle = Math.PI / 2;
  const boxes = bar.cells.map(cell => P.polygon(bar, cell).bounds);
  bar.x += 84 - Math.min(...boxes.map(box => box.l));
  bar.y += 120 - Math.min(...boxes.map(box => box.t));
  player.active = bar;
  run.game.fall(0, 550);
  assert.ok(player.board.blocks.includes(bar), 'bar lands in the open slot');
  const bottom = Math.max(...bar.cells.map(cell => P.polygon(bar, cell).bounds.b));
  assert.ok(Math.abs(bottom - 340) < 1e-4, 'tiny solver drift must not catch a falling bar: ' + drift);
}

// A sweep must land on the first surface, including rotated thin overhangs.
for (const angle of [0, .12, -.12, Math.PI/2]) {
  const run=loadGame(), P=run.context.TetridgePhysics, player=run.game.players[0];
  player.board=P.createBoard(.65,terrain);
  const support=P.piece('I',172,230);support.angle=angle;
  player.board.blocks.push(support);
  const falling=P.piece('O',194,98);player.active=falling;
  const oldY=falling.y;
  run.game.fall(0,550);
  assert.ok(player.board.blocks.includes(falling), 'first surface catches drop');
  assert.ok(falling.y>oldY&&falling.y<300, 'drop must not tunnel through a platform');
  for(const a of falling.cells.map(c=>P.polygon(falling,c)))for(const b of support.cells.map(c=>P.polygon(support,c)))
    assert.ok((P.contact(a,b)?.depth||0)<=1e-6, 'swept landing has no penetration');
}

// A block touching only a diagonal corner must fall rather than hang in midair.
{
  const run=loadGame(),P=run.context.TetridgePhysics,board=P.createBoard(.65,terrain);
  const lower=P.piece('S',40,296);board.blocks.push(lower);
  for(let step=0;step<240;step++)P.simulate(board);
  const upper=P.piece('J',0,0);upper.angle=-Math.PI/2;
  const boxes=upper.cells.map(c=>P.polygon(upper,c).bounds);
  upper.x+=106-Math.min(...boxes.map(b=>b.l));
  upper.y+=296-Math.max(...boxes.map(b=>b.b));
  const startY=upper.y;board.blocks.push(upper);
  for(let step=0;step<600;step++)P.simulate(board);
  assert.ok(upper.y>startY+30, 'corner-only contact cannot suspend the block');
  assert.ok([upper.x,upper.y,upper.angle].every(Number.isFinite), 'corner contact remains stable');
}

// Ordinary block geometry is sent once by shape; modified item cells survive intact.
// Guest movement is immediate, retained until acknowledged, and never applied twice.
{
  const host=loadGame('?mode=online'),guest=loadGame('?mode=online');
  host.game.start();host.game.configureSeat(0);guest.game.start();guest.game.configureSeat(1);
  const P=host.context.TetridgePhysics;
  host.game.players[1].active=P.piece('O',84,120);
  const custom=P.piece('T',194,296);custom.cells[0].kind='weight';
  host.game.players[1].board.blocks.push(custom);
  const packet=()=>JSON.parse(JSON.stringify(host.game.makeSnapshot()));
  const initial=packet();
  assert.equal(initial.players[1].active.cells,undefined,'canonical cells omitted on the wire');
  assert.equal(initial.players[1].board.blocks[0].cells[0].kind,'weight','custom cells retained');
  assert.ok(guest.game.receiveSnapshot(initial));
  const session=guest.game.network.session,x=guest.game.players[1].active.x;
  guest.game.sendInput(session,'right',false);
  assert.equal(guest.game.players[1].active.x,x+22,'guest moves without a server round trip');
  assert.ok(guest.game.receiveSnapshot(packet()));
  assert.equal(guest.game.players[1].active.x,x+22,'unacknowledged movement survives snapshots');
  host.game.move(1,22);
  host.game.network.session.inputAck=1;host.game.network.session.inputStream='test-stream';
  guest.game.receiveSnapshot(packet());
  assert.equal(guest.game.players[1].active.x,x+22,'acknowledged movement is not doubled');
  assert.equal(session.predictions.length,0);
  guest.game.sendInput(session,'right',true);
  assert.equal(guest.game.players[1].active.x,x+44);
  guest.game.clearRepeats('right');
  assert.equal(guest.game.players[1].active.x,x+22,'canceled unsent repeats roll back');
  guest.game.sendInput(session,'left',false);
  host.game.players[1].active=P.piece('T',40,32);
  const replacement=packet();guest.game.receiveSnapshot(replacement);
  assert.equal(session.predictions.length,0,'old piece predictions never move a new piece');
  assert.equal(guest.game.players[1].active.x,replacement.players[1].active.x);
}

// Ending a round stops input/scoring, but must not suspend an unsupported bar.
for(const controlled of [false,true]){
  const run=loadGame(),P=run.context.TetridgePhysics,player=run.game.players[0];
  for(const p of run.game.players){p.board=P.createBoard(.65,terrain);p.active=null;}
  player.board.blocks.push(P.piece('O',194,296));
  for(let step=0;step<240;step++)P.simulate(player.board);
  const bar=P.piece('I',128,controlled?252:274),startY=bar.y;
  if(controlled)player.active=bar;else player.board.blocks.push(bar);
  const lives=player.lives;
  run.game.finish(0,'');
  assert.equal(player.active,null,'round-ending controlled piece is released to gravity');
  assert.ok(player.board.blocks.includes(bar),'released piece joins the physics world');
  run.game.frame(1000);
  for(let frame=1;frame<=120;frame++)run.game.frame(1000+frame*1000/60);
  assert.ok(bar.angle<-.2,'off-center bar tips down toward its unsupported side after WIN');
  assert.ok(bar.y>startY+5,'unsupported bar falls after WIN');
  assert.equal(run.game.winner,0,'settling cannot change the winner');
  assert.equal(player.lives,lives,'settling cannot remove lives');
}

// Settling respects balanced supports, online interpolation and manual pauses.
{
  const run=loadGame(),P=run.context.TetridgePhysics,player=run.game.players[0];
  for(const p of run.game.players){p.board=P.createBoard(.65,terrain);p.active=null;}
  player.board.blocks.push(P.piece('O',194,296));
  for(let step=0;step<240;step++)P.simulate(player.board);
  const balanced=P.piece('I',172,274);player.board.blocks.push(balanced);
  run.game.finish(0,'',[{x:28,y:315},{x:438,y:315}]);
  const count=player.board.blocks.length;
  run.game.finish(1,'');
  assert.equal(player.board.blocks.length,count,'repeated finish cannot release pieces twice');
  run.game.frame(1000);
  for(let frame=1;frame<=120;frame++)run.game.frame(1000+frame*1000/60);
  assert.ok(Math.abs(balanced.angle)<.01,'a centered supported bar remains balanced after a bridge win');
  assert.equal(run.game.winner,0);
}
{
  const host=loadGame(),P=host.context.TetridgePhysics,player=host.game.players[0];
  for(const p of host.game.players){p.board=P.createBoard(.65,terrain);p.active=null;}
  player.board.blocks.push(P.piece('O',194,296),P.piece('I',128,274));
  host.game.finish(0,'');
  const guest=loadGame('?mode=online');guest.game.start();guest.game.configureSeat(1);
  guest.game.receiveSnapshot(JSON.parse(JSON.stringify(host.game.makeSnapshot())));
  const old=guest.game.players[0].board.blocks[1].angle;
  host.game.frame(1000);
  for(let frame=1;frame<=60;frame++)host.game.frame(1000+frame*1000/60);
  guest.game.receiveSnapshot(JSON.parse(JSON.stringify(host.game.makeSnapshot())));
  const remote=guest.game.players[0].board.blocks[1],between=guest.game.settledPose(remote,1008);
  assert.ok(remote.angle<-.2,'host publishes falling blocks after the result');
  assert.ok(between.angle<old&&between.angle>remote.angle,'online result keeps smooth physics motion');
  let simulations=0;
  guest.context.TetridgePhysics.simulate=()=>{simulations++;};
  guest.game.frame(1000);guest.game.frame(1100);
  assert.equal(simulations,0,'guest never runs a second independent physics simulation');
}
{
  const run=loadGame(),player=run.game.players[0],active=player.active;
  const startY=active.y,age=player.board.age;
  run.element('pause').emit('click');
  run.game.frame(1000);run.game.frame(1250);
  assert.equal(active.y,startY,'manual pause still stops the controlled piece');
  assert.equal(player.board.age,age,'manual pause still stops physics');
}

// Match weights share release rules and preserve their appearance for online guests.
{
  const run=loadGame(),P=run.context.TetridgePhysics,player=run.game.players[0],target=run.game.players[1];
  target.board=P.createBoard(.65,P.islandLayout());
  const block=P.spawn(target.board,'O',74,318),mass=block.mass;
  for(let step=0;step<120;step++)P.simulate(target.board);
  const weight=run.context.TetridgeItems.items.find(item=>item.id==='weight');
  for(const [index,x] of [73,95].entries()){
    player.held=weight;run.game.useItem(0);
    player.target='opponent';player.aim=x;run.game.useItem(0);
    assert.equal(player.held,null,'match consumes the weight item');
    assert.equal(target.board.drops[0].x,x,'match uses the grid aim');
    assert.equal(target.board.drops[0].y,60,'match uses the shared release height');
    assert.equal(target.board.drops[0].opponentItem,true);
    for(let step=0;step<240;step++)P.simulate(target.board);
    assert.equal(block.mass,mass*3**(index+1),'each weight multiplies the current block mass by three');
    assert.equal(block.weightScale,3**(index+1));
    assert.equal(block.cells.filter(cell=>cell.kind==='weight').length,index+1);
  }
  const guest=loadGame('?mode=online');guest.game.start();guest.game.configureSeat(1);
  assert.equal(guest.game.receiveSnapshot(JSON.parse(JSON.stringify(run.game.makeSnapshot()))),true);
  const remote=guest.game.players[1].board.blocks[0];
  assert.equal(remote.weight,true,'online guest receives weight appearance');
  assert.equal(remote.weightScale,9,'online guest receives cumulative weight label');
  const labels=[];
  const ctx=new Proxy({},{get:(obj,key)=>key in obj?obj[key]:(...args)=>{if(key==='fillText')labels.push({text:args[0],font:obj.font});}});
  guest.context.TetridgePhysics.drawBlock(ctx,remote);
  assert.ok(labels.some(label=>label.text==='×9'&&label.font==='bold 16px sans-serif'),'match and demo share the total-weight label renderer');
}

// Input repeat and automatic falling must agree at different display refresh rates.
const timed = [];
for (const fps of [10, 15, 30, 60, 144]) {
  const run = loadGame();
  for (const player of run.game.players) player.board = P.createBoard(.65, terrain);
  const startX = run.game.players[0].active.x;
  const startY = run.game.players[0].active.y;
  run.key('keydown','d','KeyD');
  run.game.frame(1000);
  for (let frame = 1; frame <= fps; frame++) run.game.frame(1000 + frame * 1000 / fps);
  timed.push({fps, x:run.game.players[0].active.x-startX, y:run.game.players[0].active.y-startY});
}
timed.forEach(result => {
  assert.equal(result.x, timed[0].x, 'frame-independent held movement at ' + result.fps);
  assert.equal(result.y, timed[0].y, 'frame-independent falling at ' + result.fps);
});

// Host and guest may independently use either set of keys; unused keys do nothing.
for (const seat of [0,1]) for (const scheme of ['wasd','arrows']) {
  const run = loadGame('?mode=online');
  run.game.start();run.game.configureSeat(seat);run.game.setScheme(scheme);
  const expected = scheme === 'wasd' ? ['d','KeyD'] : ['ArrowRight','ArrowRight'];
  const other = scheme === 'wasd' ? ['ArrowRight','ArrowRight'] : ['d','KeyD'];
  assert.equal(run.game.keyBinding(other[0].toLowerCase()), null, 'unselected scheme ignored');
  const binding = run.game.keyBinding(expected[0].toLowerCase());
  assert.equal(binding.index, seat);assert.equal(binding.action, 'right');
  const x = run.game.players[seat].active.x;
  run.key('keydown', ...expected);
  if (seat === 0) assert.equal(run.game.players[seat].active.x, x+22);
  else {
    assert.equal(run.game.network.session.inputs.at(-1).action, 'right');
    run.game.network.session.inputs.push({action:'right',repeated:true});
    run.key('keyup', ...expected);
    assert.ok(!run.game.network.session.inputs.some(input => input.repeated), 'keyup clears guest repeats');
  }
  assert.equal(run.game.blastKey(seat), scheme === 'wasd' ? 'E' : '/');
  const item = scheme === 'wasd' ? ['e','KeyE'] : ['/','Slash'];
  const drop = scheme === 'wasd' ? ['f','KeyF'] : ['Enter','Enter'];
  assert.equal(run.game.keyBinding(item[0].toLowerCase()).action, 'item');
  assert.equal(run.game.keyBinding(drop[0].toLowerCase()).action, 'drop');
}

const invite = loadGame('?room=ABCDEF');
assert.equal(invite.requests.length, 0, 'invite waits for key selection');
assert.equal(invite.element('create-room').disabled, true);
invite.element('control-scheme').emit('change', {target:{value:'wasd'}});
invite.element('confirm-controls').emit('click');
assert.equal(invite.storage.get('tetridge.onlineControls'), 'wasd');
assert.equal(invite.requests.length, 1, 'confirmed invite joins once');
assert.match(invite.requests[0][0], /ABCDEF\/join$/);
const saved = loadGame('?mode=online', 'wasd');
assert.equal(saved.element('control-scheme').value, 'wasd');
assert.equal(saved.element('create-room').disabled, true, 'remembered choice still requires confirmation');

console.log('PASS: post-win gravity, stable supports, released pieces, online settling, manual pause, grid slots, collisions, weight parity, prediction/acknowledgment, 2,000 island layouts, 10–144 FPS.');


// A persistent connection never waits for HTTP completion to send controls;
// stalled uploads stay bounded and resume with the latest game state.
module.exports=(async()=>{
  class Socket {
    constructor(url){this.url=url;this.readyState=1;this.bufferedAmount=0;this.sent=[];Socket.last=this;}
    send(raw){this.sent.push(JSON.parse(raw));}
    close(){this.readyState=3;this.onclose?.();}
    message(event,data){this.onmessage({data:JSON.stringify({event,data})});}
  }
  const run=loadGame('?mode=online',null,{WebSocket:Socket});
  run.game.enterRoom({room:'ABC123',token:'host-token',player:0});
  const wire=Socket.last,session=run.game.network.session;
  wire.message('hello',{stream:'host-stream',match:1,joined:[true,true],connected:[true,true],profiles:[null,null],inputBatch:8});
  run.game.realPublishState(1000);
  run.game.players[0].active.x+=22;
  run.game.realPublishState(1100);
  for(let i=0;i<20;i++){run.game.players[0].active.x+=1;run.game.realPublishState(1200+i*100);}
  assert.equal(wire.sent.filter(p=>p.op==='state').length,2,'only two uploads can wait for receipt');
  wire.message('sent',{sequence:1});
  run.game.realPublishState(4000);
  const packets=wire.sent.filter(p=>p.op==='state');
  assert.equal(packets.length,3);
  assert.equal(packets[2].data.snapshot.players[0].active.x,run.game.players[0].active.x,'resume with the latest pose');

  const guest=loadGame('?mode=online',null,{WebSocket:Socket});
  guest.game.enterRoom({room:'ABC123',token:'guest-token',player:1});
  const guestWire=Socket.last,guestSession=guest.game.network.session;
  guestWire.message('hello',{stream:'guest-stream',match:1,joined:[true,true],connected:[true,true],profiles:[null,null],inputBatch:8,snapshot:run.game.makeSnapshot()});
  for(let i=0;i<12;i++)await guest.game.sendInput(guestSession,i%2?'right':'left',false);
  assert.equal(guestWire.sent.filter(p=>p.op==='input').length,12,'controls do not wait for HTTP responses');
  assert.equal(guest.requests.length,0,'playing over the socket makes no HTTP requests');
  guestWire.message('state',{match:1,serial:7,snapshot:run.game.makeSnapshot()});
  assert.equal(guestWire.sent.at(-1).op,'viewed');
  assert.equal(guestWire.sent.at(-1).data.serial,7,'only acknowledge the received state');


  const directStates=[];
  session.peer={ready:true,serial:0,send(kind,data){directStates.push({kind,data});return true;}};
  for(let i=0;i<6;i++){
    run.game.players[0].active.x+=1;
    run.game.realPublishState(5000+i*100);
  }
  assert.equal(directStates.filter(p=>p.kind==='state').length,6,'peer updates continue while relay receipts are delayed');
  guestSession.peer={send(kind,data){directStates.push({kind,data});return true;}};
  const sentBefore=guestWire.sent.length;
  await guest.game.sendInput(guestSession,'left',false);
  assert.equal(guestWire.sent.length,sentBefore,'direct input bypasses the public relay');
  const oldX=run.game.players[1].active.x;
  run.game.applyRemoteInput(session,{match:1,stream:'guest-stream',sequence:100,action:'right'});
  const newX=run.game.players[1].active.x;
  run.game.applyRemoteInput(session,{match:1,stream:'guest-stream',sequence:99,action:'left'});
  assert.equal(run.game.players[1].active.x,newX,'late relay input cannot replay after a newer direct input');

  const fallback=loadGame('?mode=online',null,{WebSocket:Socket,EventSource:class {
    constructor(){this.listeners=new Map();}
    addEventListener(name,handler){this.listeners.set(name,handler);}
    close(){}
  }});
  fallback.game.enterRoom({room:'ABC123',token:'guest-token',player:1});
  const failed=Socket.last;
  failed.onerror();
  assert.equal(fallback.game.network.session.socket,null);
  assert.equal(fallback.game.network.session.useHttp,true,'blocked socket falls back to HTTP/SSE');

  for(const search of ['?mode=online','?room=ABC123','']){
    const listeners=new Map(),controls=new Map();
    let plays=0;
    const audio={paused:true,volume:0,pause(){this.paused=true;},play(){plays++;this.paused=false;return Promise.resolve();},addEventListener(){},load(){}};
    const control=id=>{
      if(id==='game-music')return audio;
      if(!controls.has(id))controls.set(id,{dataset:{},value:'',setAttribute(){},querySelector(){return null;},
        addEventListener(type,callback){this[type]=callback;}});
      return controls.get(id);
    };
    const musicContext={
      URLSearchParams,location:{search},document:{hidden:false,getElementById:control,
        addEventListener(type,callback){listeners.set(type,callback);}},
      window:{addEventListener(){}},localStorage:{getItem:()=>JSON.stringify({enabled:true,volume:.25}),setItem(){}}
    };
    vm.createContext(musicContext);
    vm.runInContext(source('game-music.js'),musicContext);
    if(search){
      assert.equal(plays,0,'online does not download audio automatically, including a saved music preference');
      listeners.get('keydown')({target:{closest:()=>false}});
      assert.equal(plays,0,'gameplay input does not start a large audio download');
      control('music-toggle').click();
      assert.equal(plays,1,'the music button still enables playback');
    }else assert.equal(plays,1,'local music preference is preserved');
  }
  console.log('PASS: immediate socket controls, bounded uploads, latest-state recovery, and HTTP fallback.');
})().catch(error=>{console.error(error);throw error;});
