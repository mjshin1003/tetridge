'use strict';
(() => {
  const $=id=>document.getElementById(id),canvas=$('world'),ctx=canvas.getContext('2d'),P=globalThis.TetridgePhysics;
  const F=globalThis.TetridgeFinale, Bridge=globalThis.TetridgeBridge;
  const Profiles=globalThis.TetridgeProfiles;
  if(!P || !F || !Bridge || !Profiles || !globalThis.TetridgeItems || !globalThis.TetridgeCollapse)return;
  const {icons,items}=globalThis.TetridgeItems;
  const params=new URLSearchParams(location.search);
  const invited=params.get('room'),online=params.get('mode')==='online'||params.has('room');
  const landingDemo = params.get('mode') === 'landing';
  const frictionKey = landingDemo ? 'tetridge.demoFriction' : 'tetridge.friction';
  const centerToggle = $('demo-center');
  if (landingDemo) {
    document.body.classList.add('landing-demo');
    document.title = '연습';
    $('sim-title').textContent = '연습';
    $('friction-caption').textContent = '(마찰)';
    $('reset').textContent = '다시';
    $('demo-center-option').hidden = false;
  }
  const pick=list=>list[Math.floor(Math.random()*list.length)];
  function setText(element,text){if(element.textContent!==text)element.textContent=text;}
  const directIcons={weight:'weight',mini:'block_T',ice:'terrain_snow_block',box:'block_empty'};
  const iconsLoaded=Object.fromEntries(Object.entries(icons).map(([id,svg])=>{const img=new Image();img.src=directIcons[id]?`assets/kenney/${directIcons[id]}.svg`:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);return[id,img];}));
  let players=[],previous=0,accumulator=0,paused=false,friction=.65;
  let winner=null,finale=null,round=0,winClock=0;
  const STATE_INTERVAL=50,MAX_INPUT_BATCH=8;
  const BRIDGE_HOLD=.7;
  const bodyIds=new WeakMap(),motion=new WeakMap();
  let nextBodyId=0;
  const ITEM_REVEAL_TIME=1450;
  let itemRevealSequence=0;
  let frameRequest=null;
  const network={mode:online?'lobby':'local',session:null,started:!online};
  const controlsPlayer = index => network.mode==='local'||network.session?.player===index;
  const controlSchemes={
    wasd:{keys:{a:'left',d:'right',w:'rotateRight',s:'rotateLeft',f:'drop',e:'item'},itemLabel:'E',dropLabel:'F',help:'A/D 이동 · W/S 회전 · F 낙하 · E 아이템 조준'},
    arrows:{keys:{arrowleft:'left',arrowright:'right',arrowup:'rotateRight',arrowdown:'rotateLeft',enter:'drop','/':'item'},itemLabel:'/',dropLabel:'Enter',help:'←/→ 이동 · ↑/↓ 회전 · Enter 낙하 · / 아이템 조준'}
  };
  let onlineScheme='arrows',controlsConfirmed=false,pendingInvitation=invited;
  try{const saved=localStorage.getItem('tetridge.onlineControls');if(Object.hasOwn(controlSchemes,saved))onlineScheme=saved;}catch{}
  $('control-scheme').value=onlineScheme;
  const bindings=index=>online ? (controlsPlayer(index)?controlSchemes[onlineScheme]:null) : controlSchemes[index?'arrows':'wasd'];
  function keyBinding(key){
    for(let index=0;index<2;index++){
      const action=bindings(index)?.keys[key];
      if(action)return {index,action};
    }
    return null;
  }
  function syncControls(){
    const session=network.session;
    $('online-controls').hidden=!online||Boolean(session);
    $('create-room').disabled=$('join-room').disabled=roomBusy||!controlsConfirmed;
    if(online){
      const description=`내 조작${session?` (${session.player+1}P)`:''}: ${controlSchemes[onlineScheme].help}`;
      setText($('control-help'),description);
      canvas.setAttribute('aria-label',`2인 블록 다리 게임. ${description}`);
    }
  }
  const localProfiles=Profiles.read();
  function playerProfile(index){
    const session=network.session;
    const profile=session ? session.roster?.profiles?.[index] || (session.player===index ? localProfiles[0] : null) : localProfiles[index];
    const normalized=Profiles.normalize(profile,index);
    return {...normalized,name:normalized.name || `플레이어 ${index+1}`};
  }
  try{const saved=globalThis.localStorage.getItem(frictionKey);if(saved!==null&&saved.trim()!==''&&Number.isFinite(Number(saved)))friction=Math.max(0,Math.min(1,Number(saved)));}catch{}
  const CELL=P.CELL, LEFT=18, TOP=340, LIMIT=P.LIMIT, DROP_INTERVAL=.8, START_LIVES=5;
  const PLACEMENT_EPSILON=1e-6;
  const fullHeart = 'assets/kenney/hud_heart.svg';
  const emptyHeart = 'assets/kenney/hud_heart_empty.svg';
  const lifeMeters = [1,2].map(number => {
    const meter = $(`lives${number}`);
    const hearts = Array.from({length:START_LIVES}, () => {
      const icon = document.createElement('img');
      icon.alt = '';
      meter.append(icon);
      return icon;
    });
    return {meter, hearts, shownLives:null};
  });
  const AIM_MIN=LEFT+CELL/2, AIM_MAX=LEFT+20*CELL+CELL/2, AIM_START=LEFT+10*CELL+CELL/2;
  const keys=new Map();
  const pieceSequence=[];
  function shapeAt(index){while(pieceSequence.length<=index)pieceSequence.push(pick(Object.keys(P.shapes)));return pieceSequence[index];}
  function bounds(body){const cells=body.cells.map(c=>P.polygon(body,c).bounds);return {l:Math.min(...cells.map(c=>c.l)),t:Math.min(...cells.map(c=>c.t))};}
  function message(text){$('status').textContent=text;}
  function loseLives(player,count){
    if(!count)return;
    player.lives=Math.max(0,player.lives-count);
    if(player.lives===0){player.over=true;player.failure='lives';player.active=null;player.targeting=false;player.bridgeTime=0;message(`${player.label}: 목숨을 모두 잃었어요. GAME OVER`);}
    else message(`${player.label}: 블록 ${count}개가 밖으로 떨어졌어요. 남은 목숨 ${player.lives}개`);
    sync();
  }
  function finish(index,reason,path=null){
    if(winner!==null)return;
    winner=index;paused=true;keys.clear();
    finale=path ? {round,path,route:F.trace(path),startedAt:gameClock(),blastedAt:null} : null;
    players.forEach(player=>{
      player.targeting=false;player.board.darkUntil=0;
      // Input and scoring end here; visible pieces still obey gravity. A piece
      // that was controlled (or triggered the limit) must not freeze in midair.
      for(const body of [player.active,player.limitBlock]){
        if(body&&!player.board.blocks.includes(body))player.board.blocks.push(body);
      }
      player.active=null;
      P.wake(player.board);
    });
    const result=index<0?'무승부':`${index+1}P 승리!`;
    message(reason?`${result}${index<0?' · ':' '}${reason}`:result);
    sync();
  }
  function checkBridge(dt){
    if(winner!==null)return;
    for(let i=0;i<2;i++){
      const player=players[i];
      const connected=!player.over&&Bridge.connected(player.board,P);
      player.bridgeTime=connected&&player.bridgeConnected?Math.min(BRIDGE_HOLD,player.bridgeTime+dt):0;
      player.bridgeConnected=connected;
      if(player.bridgeTime>=BRIDGE_HOLD){finish(i,'START와 GOAL이 블록으로 연결됐습니다.',Bridge.findPath(player.board,P));return;}
    }
    if(players[0].over&&players[1].over)finish(-1,'두 플레이어 모두 게임 오버되었습니다.');
    else for(let i=0;i<2;i++){
      const player=players[i];
      if(!player.over)continue;
      const reason={
        lives:'상대의 목숨이 모두 소진됐습니다.',
        limit:'',
        spawn:'상대의 새 블록이 나올 공간이 막혔습니다.'
      };
      finish(1-i,reason[player.failure]);
    }
    if(winner===null)sync();
  }
  function newPiece(player){
    if(player.over)return;
    const name=shapeAt(player.turn++);player.next=shapeAt(player.turn);
    const body=P.piece(name,LEFT+CELL,TOP-14*CELL);player.fallClock=0;
    // Rotate around a fixed grid pivot, independently of the shape's mass center.
    const origin={x:LEFT+CELL,y:TOP-14*CELL};
    const pivot=name==='I'?{x:2*CELL,y:CELL}:name==='O'?{x:CELL,y:CELL}:{x:1.5*CELL,y:1.5*CELL};
    body.rotationPivot={x:origin.x+pivot.x-body.x,y:origin.y+pivot.y-body.y};
    body.friction=friction;player.active=body;player.hasReward=Math.random()<.25;
    if(!clear(player,body)){player.over=true;player.failure='spawn';player.active=null;player.targeting=false;message(`${player.label}: 새 블록이 나올 공간이 없어요. GAME OVER`);}
  }
  function obstaclePolygons(board){
    return board.blocks.flatMap(block=>P.placementPolygons(block)).concat(board.islandPolygons);
  }
  function clear(player,body,obstacles=obstaclePolygons(player.board)){
    const polys=body.cells.map(c=>P.polygon(body,c));
    if(polys.some(p=>p.bounds.l<LEFT-.01||p.bounds.r>482.01||p.bounds.t<10-.01))return false;
    return !polys.some(p=>obstacles.some(q=>{
      const box=q.bounds;
      if(Math.min(p.bounds.r,box.r)-Math.max(p.bounds.l,box.l)<=PLACEMENT_EPSILON)return false;
      return (P.contact(p,q)?.depth||0)>PLACEMENT_EPSILON;
    }));
  }
  function move(index,dx,angle=0){
    const player=players[index],body=player.active;if(!body||paused)return;
    const x=body.x,y=body.y,a=body.angle;
    const pivot=body.rotationPivot||{x:0,y:0},fixed=P.world(body,pivot);
    body.angle+=angle;
    if(angle){
      const cos=Math.cos(body.angle),sin=Math.sin(body.angle);
      body.x=fixed.x-(pivot.x*cos-pivot.y*sin);
      body.y=fixed.y-(pivot.x*sin+pivot.y*cos);
    }
    // Check the path as well as the destination; one-cell moves must not tunnel.
    const obstacles=obstaclePolygons(player.board);
    const penetrations=()=>{
      const result=new Map();
      for(const cell of body.cells){const p=P.polygon(body,cell);for(const q of obstacles){
        const depth=P.contact(p,q)?.depth||0;
        if(depth>PLACEMENT_EPSILON)result.set(q,Math.max(result.get(q)||0,depth));
      }}
      return result;
    };
    let overlap=!angle&&!clear(player,body,obstacles)?penetrations():null;
    for(let remaining=Math.abs(dx);remaining>0;remaining-=1){
      body.x+=Math.sign(dx)*Math.min(1,remaining);
      if(clear(player,body,obstacles)){overlap=null;continue;}
      if(overlap?.size){
        const next=penetrations();
        const total=depths=>[...depths.values()].reduce((sum,depth)=>sum+depth,0);
        // A moving pile may overlap the controlled piece. Allow an escape only
        // while every existing penetration shrinks and no new obstacle is hit.
        if([...next].every(([q,depth])=>depth<=(overlap.get(q)||0)+PLACEMENT_EPSILON)&&total(next)<total(overlap)-PLACEMENT_EPSILON){overlap=next;continue;}
      }
      body.x=x;body.y=y;body.angle=a;return;
    }
    // If the rotated shape does not fit, leave it in place instead of kicking sideways.
    if(clear(player,body))return;
    body.x=x;body.y=y;body.angle=a;
  }

  function land(index){
    const player=players[index],body=player.active;if(!body)return;
    const top=bounds(body).t;
    if(top<LIMIT-.01){
      player.over=true;player.failure='limit';player.limitBlock=body;player.active=null;player.targeting=false;
      sync();return;
    }
    player.board.blocks.push(body);P.wake(player.board);player.count++;
    if(player.hasReward){
      player.held=pick(items);
      player.targeting=false;
      player.itemReveal={item:player.held,sequence:++itemRevealSequence,x:body.x,y:top,expiresAt:gameClock()+ITEM_REVEAL_TIME};
    }
    newPiece(player);sync();
  }
  const belowScene=body=>body.y>450&&body.cells.every(cell=>P.polygon(body,cell).bounds.t>450);
  function checkFallen(player,score=true){
    const fallen=player.board.blocks.filter(belowScene);if(!fallen.length)return;
    const removed=new Set(fallen);
    player.board.blocks=player.board.blocks.filter(body=>!removed.has(body));
    player.board.joints=player.board.joints.filter(j=>!removed.has(j.a)&&!removed.has(j.b));
    if(removed.has(player.limitBlock))player.limitBlock=null;
    if(score)loseLives(player,fallen.filter(block=>!block.opponentItem).length);
  }
  function fall(index,distance){
    const player=players[index],body=player.active;if(!body||paused)return;
    const obstacles=obstaclePolygons(player.board);
    // A moving pile can enter the controlled piece between ticks. Never turn
    // that interpenetration into a newly landed physics body.
    if(!clear(player,body,obstacles))return;
    const sweep=P.sweepDown(body.cells.map(cell=>P.polygon(body,cell)),obstacles,distance);
    body.y+=sweep.distance;
    if(sweep.hit){land(index);return;}
    if(belowScene(body)){player.active=null;loseLives(player,1);newPiece(player);sync();}
  }
  function hardDrop(index){if(!paused){fall(index,550);sync();}}
  function applyControl(index,action){
    if(action==='blast'){startBlast(index);return;}
    const player=players[index];if(paused||winner!==null||!network.started||player.over)return;
    if(player.targeting){
      if(action==='left')player.aim=Math.max(AIM_MIN,player.aim-CELL);
      if(action==='right')player.aim=Math.min(AIM_MAX,player.aim+CELL);
      if(action==='rotateRight'&&player.held?.id!=='glasses')player.target='self';
      if(action==='rotateLeft')player.target='opponent';
      if(action==='drop'){player.targeting=false;message(`${player.label}: 아이템 조준을 취소했어요.`);}
      if(action==='item')useItem(index);
      sync();return;
    }
    if(action==='left')move(index,-CELL);
    if(action==='right')move(index,CELL);
    if(action==='rotateRight')move(index,0,Math.PI/2);
    if(action==='rotateLeft')move(index,0,-Math.PI/2);
    if(action==='drop')hardDrop(index);
    if(action==='item')useItem(index);
    sync();
  }
  function control(index,action,repeated=false){
    if(network.mode==='guest'){
      if(index===1&&network.started&&(action==='blast' ? canBlast(index,gameClock()) : !paused))sendInput(network.session,action,repeated);
    }else if(network.mode==='local'||index===0){
      applyControl(index,action);
      if(network.mode==='host')network.session.nextStateAt=0;
    }
  }
  const blastKey=index=>bindings(index)?.itemLabel||'';
  function canBlast(index,now){
    return network.started&&finale&&index===winner&&finale.blastedAt===null&&now-finale.startedAt>=F.READY;
  }
  function startBlast(index){
    const now=gameClock();
    if(canBlast(index,now))finale.blastedAt=now;
  }
  async function post(path,data,readBody=true){
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(),8000);
    try {
      const response = await fetch(path,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:typeof data==='string'?data:JSON.stringify(data),signal:abort.signal
      });
      if(response.ok&&!readBody){
        response.arrayBuffer().catch(()=>{});
        return;
      }
      const result = await response.json().catch(() => ({}));
      if(!response.ok){
        const error = new Error(result.error || `서버 오류 ${response.status}`);
        error.status = response.status;
        throw error;
      }
      return result;
    } finally {
      clearTimeout(timer);
    }
  }

  const networkStatus = text => {
    const status = $('network-status');
    if(status.textContent !== text) status.textContent = text;
  };
  const roomPath = (room,operation) => `api/rooms/${room}/${operation}`;
  const currentRoom = session => network.session === session;
  const credentialKey = room => `tetridge.room.${room}`;
  const gameClock = () => network.session?.suspendedAt ?? performance.now();
  let roomBusy = false;

  function invitation(room){
    const link = new URL('game.html',location.href);
    if(room) link.searchParams.set('room',room);
    else link.searchParams.set('mode','online');
    return link;
  }

  function roomAddress(room){
    try { history.replaceState(null,'',invitation(room)); } catch {}
  }

  function showMode(){
    const session = network.session;
    syncControls();
    show($('online-lobby'),online);
    show($('match-play'),!online||Boolean(session));
    syncProfiles();
    $('mode-actions').hidden = Boolean(session);
    $('invite-box').hidden = !session;
    setText($('mode-badge'),session ? `온라인 · ${session.player+1}P` : online ? '온라인 매치' : '한 컴퓨터 2인');
    if(!session) return;
    const link = invitation(session.room).href;
    $('invite-code').textContent = session.room;
    $('invite-address').value = link;
    $('invite-link').href = link;
    const roster = session.roster;
    const joined = roster?.joined ?? [true,session.player===1];
    const connected = roster?.connected ?? [false,false];
    $('room-count').textContent = `참가 ${joined.filter(Boolean).length}/2명`;
    $('room-connections').textContent = joined.map((member,index) => {
      const state = !member ? '빈 자리' : connected[index] && (index!==session.player || session.stream) ? '연결됨' : '연결 대기';
      return `${index+1}P ${state}`;
    }).join(' · ');
    $('leave-room').disabled = session.leaving;
    if(session.leaving) networkStatus('방을 나가는 중입니다.');
    else if(!session.stream) networkStatus('서버에 연결하는 중입니다.');
    else if(network.started) networkStatus(session.peer?.ready?'두 플레이어가 직접 연결되었습니다.':'두 플레이어가 연결되었습니다.');
    else if(!joined[1-session.player]) networkStatus('상대의 참가를 기다리는 중입니다.');
    else if(!connected[1-session.player]) networkStatus('상대 연결이 끊겼습니다. 다시 연결되면 경기를 이어갑니다.');
    else networkStatus('방장의 경기 상태를 기다리는 중입니다.');
  }

  function updateConnection(session){
    const active = Boolean(!session.leaving && session.stream &&
      session.roster?.connected.every(Boolean) && (session.player===0 || session.hasSnapshot));
    if(active !== network.started){
      const now = performance.now();
      if(active && session.suspendedAt!==null){
        const delay=now-session.suspendedAt;
        for(const player of players){
          if(player.board.darkUntil > session.suspendedAt) player.board.darkUntil += delay;
          if(player.itemReveal?.expiresAt>session.suspendedAt)player.itemReveal.expiresAt+=delay;
        }
        if(finale){
          finale.startedAt+=delay;
          if(finale.blastedAt!==null)finale.blastedAt+=delay;
        }
        session.suspendedAt = null;
      } else if(!active){
        session.suspendedAt = now;
        session.inputs.length = 0;
      }
      network.started = active;
      if(active&&session.player===0){
        session.lastState=null;
        session.nextStateAt=0;
      }
      keys.clear();
      previous = 0;
      accumulator = 0;
    }
    if(!active && session.suspendedAt===null) session.suspendedAt = performance.now();
    syncPeer(session);
    showMode();
    sync();
  }

  function applyRemoteInput(session,data){
    if(session.player!==0||data.match!==session.roster?.match||!Number.isSafeInteger(data.sequence))return;
    if(data.stream===session.inputStream&&data.sequence<=session.inputAck)return;
    applyControl(1,data.action);
    session.inputAck=data.sequence;session.inputStream=data.stream;
    session.nextStateAt=0;session.nextPeerStateAt=0;
  }
  function applyRemoteState(session,data){
    if(session.player!==1||data.match!==session.roster?.match||!receiveSnapshot(data.snapshot))return;
    if(session.hasSnapshot)sync();
    else {session.hasSnapshot=true;updateConnection(session);}
  }
  function syncPeer(session){
    if(!currentRoom(session))return;
    if(!session.stream||!session.roster?.connected.every(Boolean)||
      session.peer&&session.peer.match!==session.roster.match){
      session.peer?.close();session.peer=null;
    }
    if(session.peer||!session.stream||!session.roster?.connected.every(Boolean)||
       typeof RTCPeerConnection!=='function'||!globalThis.TetridgePeer)return;
    let peer;
    try{
      peer=new globalThis.TetridgePeer({
        player:session.player,match:session.roster.match,stream:session.stream,
        signal:signal=>realtimePost(session,'signal',{...participant(session),signal}),
        change:()=>{
          if(!currentRoom(session))return;
          session.lastState=null;session.nextStateAt=0;
          session.lastPeerState=null;session.nextPeerStateAt=0;showMode();
        },
        packet:(kind,data)=>{
          if(!currentRoom(session)||session.peer!==peer)return;
          if(kind==='control'&&session.player===0&&data.stream===peer.remoteStream){
            for(const input of data.inputs||[data]){
              if(['left','right','rotateLeft','rotateRight','drop','item','blast'].includes(input.action))
                applyRemoteInput(session,{...input,stream:data.stream,match:data.match});
            }
          }else if(kind==='state'&&session.player===1&&
                    Number.isSafeInteger(data.sequence)&&data.sequence>peer.viewSequence){
            peer.viewSequence=data.sequence;
            applyRemoteState(session,data);peer.hasState=true;
          }
        }
      });
      session.peer=peer;
    }catch{peer?.close();}
  }

  function clearSession(session){
    session.peer?.close();
    session.events?.close();
    clearTimeout(session.heartbeat);
    clearTimeout(session.retry);
    clearTimeout(session.connectTimer);
    session.inputs.length = 0;
    session.predictions=[];
    try {
      const saved = JSON.parse(sessionStorage.getItem(credentialKey(session.room)));
      if(saved?.token===session.token) sessionStorage.removeItem(credentialKey(session.room));
    } catch {}
  }

  function returnToLobby(session,notice){
    if(!currentRoom(session)) return;
    clearSession(session);
    network.session = null;
    network.mode = 'lobby';
    network.started = false;
    players=[];winner=null;finale=null;keys.clear();
    roomAddress(null);
    showMode();
    networkStatus(notice);
    $('create-room').focus({preventScroll:true});
  }

  const shapeCells=new Map();
  function standardCells(name,size){
    if(!Object.hasOwn(P.shapes,name))return null;
    const key=`${name}:${size}`;
    if(!shapeCells.has(key))shapeCells.set(key,P.piece(name,0,0,size).cells);
    return shapeCells.get(key);
  }
  function bodyView(body,active=false){
    if(!body)return body;
    if(!bodyIds.has(body))bodyIds.set(body,++nextBodyId);
    const standard=standardCells(body.name,body.size);
    const canonical=standard&&standard.length===body.cells.length&&body.cells.every((cell,i)=>
      !cell.kind&&!cell.color&&!cell.size&&cell.x===standard[i].x&&cell.y===standard[i].y);
    const round=(value,scale)=>Math.round(value*scale)/scale;
    return {
      id:bodyIds.get(body),x:round(body.x,1000),y:round(body.y,1000),angle:round(body.angle,100000),size:body.size,color:body.color,
      name:body.name,ice:body.ice,ballast:body.ballast,cells:canonical?undefined:body.cells,
      weight:body.weight||undefined,weightScale:body.weightScale,
      rotationPivot:active?body.rotationPivot:undefined
    };
  }
  function restoreBody(body){
    if(body&&!body.cells)body.cells=standardCells(body.name,body.size);
    return body;
  }
  function settledPose(body,now){
    const tween=motion.get(body);
    if(!tween||now>=tween.until)return body;
    const fraction=Math.max(0,(now-tween.start)/(tween.until-tween.start)),from=tween.from;
    return {
      x:from.x+(body.x-from.x)*fraction,
      y:from.y+(body.y-from.y)*fraction,
      angle:from.angle+(body.angle-from.angle)*fraction
    };
  }
  function smoothBlocks(previous,blocks,clock,duration){
    const previousById=new Map(previous.filter(block=>Number.isSafeInteger(block.id)).map(block=>[block.id,block]));
    for(const block of blocks){
      const old=previousById.get(block.id);
      if(!old||old.cells.length!==block.cells.length)continue;
      const from=settledPose(old,clock);
      if(from.x===block.x&&from.y===block.y&&from.angle===block.angle)continue;
      motion.set(block,{from,start:clock,until:clock+duration});
    }
  }
  function itemRevealView(reveal,clock){
    if(!reveal||reveal.expiresAt<=clock)return null;
    return {id:reveal.item.id,sequence:reveal.sequence,x:reveal.x,y:reveal.y,remaining:reveal.expiresAt-clock};
  }
  function receiveItemReveal(data,previous,clock){
    if(!data||!Number.isSafeInteger(data.sequence)||!Number.isFinite(data.x)||!Number.isFinite(data.y)||
      !Number.isFinite(data.remaining)||data.remaining<=0)return null;
    if(previous?.sequence===data.sequence)return previous;
    const item=items.find(item=>item.id===data.id);
    if(!item)return null;
    return {item,sequence:data.sequence,x:data.x,y:data.y,expiresAt:clock+Math.min(data.remaining,ITEM_REVEAL_TIME)};
  }

  function makeSnapshot(){
    const clock=gameClock();
    return {
      inputAck:network.session?.inputAck??0,inputStream:network.session?.inputStream??null,
      players:players.map(player=>({
        active:bodyView(player.active,true),limitBlock:bodyView(player.limitBlock),held:player.held?.id||null,next:player.next,
        itemReveal:itemRevealView(player.itemReveal,clock),
        over:player.over,lives:player.lives,count:player.count,aim:player.aim,
        targeting:player.targeting,target:player.target,bridgeTime:player.bridgeTime,
        board:{
          islands:player.board.islands,flags:player.board.flags,blocks:player.board.blocks.map(body=>bodyView(body)),
          drops:player.board.drops.map(drop=>({id:drop.id,x:drop.x,y:drop.y})),
          joints:player.board.joints.map(j=>({a:player.board.blocks.indexOf(j.a),b:player.board.blocks.indexOf(j.b),la:j.la,lb:j.lb,weld:j.weld})),
          darkRemaining:Math.max(0,player.board.darkUntil-clock)
        }
      })),
      finale:finale && {round:finale.round,path:finale.path,elapsed:Math.min(F.AUTO_BLAST,clock-finale.startedAt),
        blastElapsed:finale.blastedAt===null ? null : Math.min(F.BLAST_LENGTH,clock-finale.blastedAt)},
      paused,winner,friction,status:$('status').textContent
    };
  }

  function receiveFinale(data){
    if(!data || (winner!==0 && winner!==1)){finale=null;return;}
    const now=gameClock();
    if(!finale || finale.round!==data.round){
      if(!Array.isArray(data.path)||data.path.length<2||
        data.path.some(point=>!Number.isFinite(point?.x)||!Number.isFinite(point?.y))||!Number.isFinite(data.elapsed)){
        finale=null;return;
      }
      finale={round:data.round,path:data.path,route:F.trace(data.path),startedAt:now-Math.max(0,data.elapsed),blastedAt:null};
    }
    if(finale.blastedAt===null && Number.isFinite(data.blastElapsed))finale.blastedAt=now-Math.max(0,data.blastElapsed);
  }

  function receiveSnapshot(state){
    if(!state || !Array.isArray(state.players) || state.players.length!==2 ||
      state.players.some(data=>!Array.isArray(data?.board?.islands) || data.board.islands.length!==3 ||
        !data.board.flags?.start || !data.board.flags?.goal)) return false;
    const clock=gameClock();
    const session=network.session;
    const duration=Math.max(16,Math.min(120,clock-(session.viewAt??clock-STATE_INTERVAL)));
    session.viewAt=clock;
    players = state.players.map((data,i)=>{
      const {board} = data, blocks=(board.blocks||[]).map(restoreBody), held=items.find(item=>item.id===data.held)||null;
      const terrainKey = JSON.stringify([board.islands,board.flags]);
      const previous=players[i],previousBoard=previous.board;
      if(network.started&&(!state.paused||state.winner!=null))smoothBlocks(previousBoard.blocks,blocks,clock,duration);
      const terrain = previousBoard.terrainKey===terrainKey ? previousBoard : board;
      // A frame timestamp can precede snapshot receipt even when that frame draws the snapshot.
      const darkUntil = board.darkRemaining>0 ? clock+board.darkRemaining : 0;
      return {label:`${i+1}P`,active:restoreBody(data.active),limitBlock:restoreBody(data.limitBlock),held,
        itemReveal:receiveItemReveal(data.itemReveal,previous.itemReveal,clock),
        next:data.next,over:data.over,lives:Number.isInteger(data.lives)&&data.lives>=0&&data.lives<=START_LIVES?data.lives:START_LIVES,count:data.count,
        aim:Number.isFinite(data.aim)?Math.max(AIM_MIN,Math.min(AIM_MAX,data.aim)):AIM_START,
        targeting:Boolean(data.targeting&&held),target:held?.id==='glasses'||data.target==='opponent'?'opponent':'self',bridgeTime:data.bridgeTime||0,
        board:{islands:terrain.islands,flags:terrain.flags,islandPolygons:terrain.islandPolygons||P.createBoard(friction,terrain.islands).islandPolygons,terrainKey,blocks,drops:board.drops||[],
          joints:(board.joints||[]).filter(j=>blocks[j.a]&&blocks[j.b]).map(j=>({a:blocks[j.a],b:blocks[j.b],la:j.la,lb:j.lb,weld:j.weld})),
          darkUntil}};
    });
    paused=Boolean(state.paused);winner=state.winner??null;friction=state.friction??friction;
    if(network.mode==='guest'){
      const ack=state.inputStream===session.stream&&Number.isSafeInteger(state.inputAck)?state.inputAck:0;
      session.confirmedActive=players[1].active?{...players[1].active}:null;
      session.predictions=(session.predictions||[]).filter(input=>input.sequence>ack&&input.piece===players[1].active?.id);
      if(!paused&&winner===null&&!players[1].targeting)for(const input of session.predictions)predictMovement(input.action);
    }
    receiveFinale(state.finale);
    if($('friction').value!==String(friction))$('friction').value=String(friction);
    setText($('friction-value'),friction.toFixed(2));
    setText($('pause'),paused?'계속하기':'일시 정지');
    if(state.status && $('status').textContent!==state.status) message(state.status);
    return true;
  }

  function applyRoster(session,data){
    if(session.roster && data.match < session.roster.match) return;
    const changed = session.roster && data.match!==session.roster.match;
    session.roster = {match:data.match,joined:data.joined,connected:data.connected,profiles:data.profiles};
    if(changed){
      session.hasSnapshot = false;
      session.viewAt = null;
      session.suspendedAt = null;
      session.inputs.length = 0;
      session.predictions=[];
      session.inputAck=0;session.inputStream=null;
      if(session.player===0) reset();
      else{winner=null;finale=null;players.forEach(player=>{player.itemReveal=null;});}
      const notice = session.player===1
        ? '방장이 새로고침했습니다. 새 경기를 시작합니다.'
        : data.joined[1] ? '새 상대와 경기를 시작합니다.' : '2P가 방을 나갔습니다. 새 상대를 기다립니다.';
      $('room-feedback').textContent = notice;
      if(session.player===0) message(notice);
    }
  }

  const participant = session => ({token:session.token,stream:session.stream,match:session.roster?.match});
  const roomExpired = error => error.status===403 || error.status===404;

  function reconnect(session,events){
    if(!currentRoom(session) || events!==session.events || session.retry) return;
    session.peer?.close();session.peer=null;
    session.events?.close();
    session.events = null;
    session.stream = null;
    session.socket = null;
    session.inflightStates?.clear();
    clearTimeout(session.connectTimer);
    session.predictions=[];
    clearTimeout(session.heartbeat);
    updateConnection(session);

    const retry = async () => {
      try {
        await post(roomPath(session.room,'resume'),{token:session.token});
        if(!currentRoom(session)) return;
        session.retry = null;
        openEvents(session);
      } catch(error){
        if(!currentRoom(session)) return;
        if(roomExpired(error)) returnToLobby(session,error.message);
        else session.retry = setTimeout(retry,1500);
      }
    };
    session.retry = setTimeout(retry,800);
  }

  function openEvents(session){
    const socketMode = typeof WebSocket==='function' && !session.useHttp;
    const address = new URL(roomPath(session.room,socketMode?'socket':'events'),location.href);
    address.searchParams.set('token',session.token);
    if(socketMode)address.protocol=address.protocol==='https:'?'wss:':'ws:';
    const events = socketMode ? new WebSocket(address.href) : new EventSource(address.href);
    session.socket = socketMode ? events : null;
    session.inflightStates = new Set();
    session.stateSequence = 0;
    const handlers = new Map();
    const fallback = () => {
      if(!currentRoom(session)||session.events!==events||session.stream)return;
      clearTimeout(session.connectTimer);
      session.events=null;session.socket=null;session.useHttp=true;
      events.close();openEvents(session);
    };
    if(socketMode){
      session.connectTimer=setTimeout(fallback,6000);
      events.onmessage = event => {
        if(!currentRoom(session)||session.events!==events)return;
        let packet;
        try{packet=JSON.parse(event.data);}catch{return;}
        handlers.get(packet.event)?.(packet.data);
        if(packet.event==='state'&&events.readyState===1)
          events.send(JSON.stringify({op:'viewed',data:{serial:packet.data.serial}}));
      };
      events.onclose = () => {
        if(!currentRoom(session)||session.events!==events)return;
        if(!session.stream)fallback();else reconnect(session,events);
      };
    }
    session.events = events;
    const listen = (name,handler) => {
      if(socketMode)handlers.set(name,handler);
      else events.addEventListener(name,event=>{
        if(currentRoom(session) && session.events===events)handler(JSON.parse(event.data));
      });
    };
    const heartbeat = async () => {
      if(!currentRoom(session) || session.events!==events) return;
      try {
        await realtimePost(session,'heartbeat',participant(session));
        if(currentRoom(session) && session.events===events) session.heartbeat = setTimeout(heartbeat,3500);
      } catch(error){
        if(currentRoom(session) && session.events===events) reconnect(session,events);
      }
    };
    listen('sent',data=>session.inflightStates.delete(data.sequence));
    listen('failure',data=>{
      if(data.status===403||data.status===404)returnToLobby(session,data.error);
      else if(data.status===409)reconnect(session,events);
      else $('room-feedback').textContent=data.error||'대전 연결을 다시 확인해 주세요.';
    });
    listen('hello',data=>{
      clearTimeout(session.connectTimer);
      session.stream = data.stream;
      session.inputSequence = 0;
      session.predictions=[];
      session.inputBatch = Number.isInteger(data.inputBatch)?Math.max(1,Math.min(MAX_INPUT_BATCH,data.inputBatch)):1;
      applyRoster(session,data);
      if(session.player===1 && data.snapshot) session.hasSnapshot = receiveSnapshot(data.snapshot);
      updateConnection(session);
      session.heartbeat = setTimeout(heartbeat,3500);
    });
    listen('room',data=>{
      applyRoster(session,data);
      updateConnection(session);
    });
    listen('signal',data=>{
      if(data.match!==session.roster?.match)return;
      syncPeer(session);
      session.peer?.accept(data.signal,data.stream);
    });
    listen('state',data=>{
      if(!session.peer?.ready||!session.peer.hasState)applyRemoteState(session,data);
    });
    listen('input',data=>applyRemoteInput(session,data));
    listen('closed',data=>returnToLobby(session,data.reason));
    listen('reconnect',()=>reconnect(session,events));
    events.onerror = () => {
      if(socketMode&&!session.stream)fallback();else reconnect(session,events);
    };
  }

  function enterRoom(data,notice){
    const session = {
      room:data.room,token:data.token,player:data.player,stream:null,roster:null,
      events:null,retry:null,heartbeat:null,hasSnapshot:false,leaving:false,
      suspendedAt:performance.now(),inputs:[],inputSequence:0,inputBatch:1,sendingInputs:false,
      nextStateAt:0,lastState:null,stateRequest:null,viewAt:null,predictions:[],inputAck:0,inputStream:null
    };
    network.session = session;
    network.mode = session.player===0 ? 'host' : 'guest';
    network.started = false;
    try { sessionStorage.setItem(credentialKey(session.room),JSON.stringify({token:session.token,player:session.player})); } catch {}
    roomAddress(session.room);
    showMode();
    reset();
    $('room-feedback').textContent = notice || '';
    message(notice || '블록을 착지시키면 가끔 랜덤 아이템을 얻습니다.');
    openEvents(session);
    queueFrame();
  }

  async function roomOperation(action){
    if(!online || !controlsConfirmed || roomBusy || network.session) return;
    roomBusy = true;
    $('create-room').disabled = $('join-room').disabled = true;
    try { await action(); }
    catch(error){
      if(error.name==='AbortError') networkStatus('서버 응답이 늦습니다. 다시 시도하세요.');
      else if(error instanceof TypeError) networkStatus('온라인 서버에 연결할 수 없습니다. server.py를 실행한 주소에서 접속해 주세요.');
      else networkStatus(error.message);
    }
    finally {
      roomBusy = false;
      syncControls();
    }
  }

  const createRoom = () => roomOperation(async () => enterRoom(await post('api/rooms',{profile:localProfiles[0]})));

  function joinRoom(code,restore=false){
    code = code.trim().toUpperCase();
    if(!/^[A-Z0-9]{6}$/.test(code)){
      networkStatus('방 코드 6자리를 입력하세요.');
      return;
    }
    return roomOperation(async () => {
      let saved;
      try { saved = JSON.parse(sessionStorage.getItem(credentialKey(code))); } catch {}
      if(saved?.token){
        const hostRefresh = restore && (saved.player===0 || saved.mode==='host');
        try {
          const data = await post(roomPath(code,'resume'),{token:saved.token,restart:hostRefresh});
          return enterRoom(data,hostRefresh ? '방장을 새로고침하여 경기를 초기화했습니다.' : '');
        } catch(error){
          if(!roomExpired(error)) throw error;
          try { sessionStorage.removeItem(credentialKey(code)); } catch {}
          if(error.status===404 || hostRefresh) {
            roomAddress(null);
            throw error;
          }
        }
      }
      enterRoom(await post(roomPath(code,'join'),{profile:localProfiles[0]}));
    });
  }

  async function leaveRoom(){
    const session = network.session;
    if(!session || session.leaving) return;
    session.leaving = true;
    updateConnection(session);
    try {
      await post(roomPath(session.room,'leave'),{token:session.token});
      returnToLobby(session,'방을 나왔습니다. 새 방을 만들거나 다른 방에 참가할 수 있습니다.');
    } catch(error){
      if(!currentRoom(session)) return;
      if(roomExpired(error)) returnToLobby(session,error.message);
      else {
        session.leaving = false;
        $('room-feedback').textContent = '서버에 방 나가기를 전달하지 못했습니다. 다시 시도하세요.';
        updateConnection(session);
      }
    }
  }

  async function copyInvite(kind){
    const session = network.session;
    if(!session) return;
    const text = kind==='code' ? session.room : invitation(session.room).href;
    const label = kind==='code' ? '방 코드' : '초대 링크';
    let copied = false;
    try { await navigator.clipboard.writeText(text); copied = true; } catch {}
    if(!copied && currentRoom(session)){
      const previousFocus = document.activeElement;
      const field = document.createElement('textarea');
      field.className = 'copy-buffer';
      field.value = text;
      field.readOnly = true;
      document.body.append(field);
      field.select();
      try { copied = document.execCommand('copy'); } catch {}
      field.remove();
      previousFocus?.focus();
    }
    if(currentRoom(session)) $('room-feedback').textContent = copied ? `${label} 복사 완료` : `직접 복사해 주세요. ${text}`;
  }

  function realtimePost(session,operation,data){
    if(operation==='input'&&session.peer?.send('control',data))return Promise.resolve();
    const socket=session.socket;
    if(socket&&socket.readyState===1){
      const {token,stream,...payload}=data;
      socket.send(JSON.stringify({op:operation,data:payload}));
      return Promise.resolve();
    }
    return post(roomPath(session.room,operation),data,false);
  }

  function predictMovement(action){
    if(action==='left')move(1,-CELL);
    else if(action==='right')move(1,CELL);
    else if(action==='rotateLeft')move(1,0,-Math.PI/2);
    else if(action==='rotateRight')move(1,0,Math.PI/2);
    else return false;
    return true;
  }
  async function sendInput(session,action,repeated){
    if(session.inputs.length>=64||repeated&&session.inputs.some(input=>input.repeated&&input.action===action))return;
    const input={action,sequence:++session.inputSequence,repeated};
    session.inputs.push(input);
    const player=players[1];
    if(player.active&&!player.targeting&&!paused&&winner===null&&predictMovement(action)){
      (session.predictions??=[]).push({...input,piece:player.active.id});
    }
    if(session.sendingInputs) return;
    session.sendingInputs = true;
    try {
      while(currentRoom(session) && network.started && session.inputs.length){
        const inputs=session.inputs.splice(0,session.inputBatch).map(({action,sequence})=>({action,sequence}));
        try {
          const data=session.inputBatch>1?{inputs}:inputs[0];
          await realtimePost(session,'input',{...participant(session),...data});
        } catch(error){
          session.predictions=(session.predictions||[]).filter(input=>!inputs.some(sent=>sent.sequence===input.sequence));
          if(currentRoom(session) && error.status!==409) $('room-feedback').textContent = '조작 전송에 실패했습니다.';
        }
      }
    } finally {
      session.sendingInputs = false;
    }
  }

  function publishState(now){
    const session = network.session;
    if(network.mode!=='host'||!network.started)return;
    const direct=Boolean(session.peer?.ready);
    if(direct&&now>=(session.nextPeerStateAt||0)){
      const snapshot=makeSnapshot(),state=JSON.stringify(snapshot);
      if(state!==session.lastPeerState&&session.peer.send('state',{
        match:session.roster?.match,sequence:++session.peer.serial,snapshot
      }))session.lastPeerState=state;
      session.nextPeerStateAt=now+STATE_INTERVAL;
    }
    if(session.stateRequest||now<session.nextStateAt)return;
    const interval=direct?1000:STATE_INTERVAL;
    const socket=session.socket;
    if(socket?.readyState===1){
      // Keep at most two uploads and one unviewed download in flight.
      // Slow links get a fresh snapshot instead of a queue of stale frames.
      if(session.inflightStates.size>=2||socket.bufferedAmount>16384)return;
      const snapshot=makeSnapshot(),state=JSON.stringify(snapshot);
      session.nextStateAt=now+interval;
      if(state===session.lastState)return;
      const sequence=++session.stateSequence;
      try{
        socket.send(JSON.stringify({op:'state',data:{match:session.roster?.match,sequence,snapshot}}));
        session.inflightStates.add(sequence);session.lastState=state;
      }catch{reconnect(session,session.events);}
      return;
    }
    session.nextStateAt=now+interval;
    const payload=JSON.stringify({...participant(session),snapshot:makeSnapshot()});
    if(payload===session.lastState)return;
    session.stateRequest = post(roomPath(session.room,'state'),payload,false)
      .then(()=>{session.lastState=payload;})
      .catch(error=>{
        if(currentRoom(session) && error.status!==409) $('room-feedback').textContent = '경기 상태를 전송하지 못했습니다.';
      }).finally(()=>{session.stateRequest=null;});
  }

  $('create-room').addEventListener('click',createRoom);
  $('join-form').addEventListener('submit',event=>{event.preventDefault();joinRoom($('room-code').value);});
  $('leave-room').addEventListener('click',leaveRoom);
  $('copy-code').addEventListener('click',()=>copyInvite('code'));
  $('copy-link').addEventListener('click',()=>copyInvite('link'));
  function setAvatar(element,avatar){
    const source=Profiles.avatarUrl(avatar);
    if(element.getAttribute('src')!==source)element.src=source;
  }
  function syncProfiles(){
    $('local-profile').hidden=network.mode!=='local';
    setText($('my-profile-seat'),`${(network.session?.player ?? 0) + 1}player 프로필`);
    for(let index=0;index<2;index++){
      const profile=playerProfile(index);
      setText($(`match-name${index+1}`),profile.name);
      setAvatar($(`match-avatar${index+1}`),profile.avatar);
    }
  }
  localProfiles.forEach((profile,index)=>{
    const number=index+1,select=$(`profile-avatar${number}`);
    Profiles.fillAvatarSelect(select);
    $(`profile-name${number}`).value=profile.name;
    select.value=profile.avatar;
    const preview=$(`profile-preview${number}`);
    setAvatar(preview,profile.avatar);
    select.addEventListener('change',()=>setAvatar(preview,select.value));
  });
  const profileCards = [$('first-profile'), $('local-profile')];
  for (const card of profileCards) {
    function selectCard() {
      for (const other of profileCards) other.classList.toggle('is-selected', other === card);
    }
    card.addEventListener('click', selectCard);
    card.addEventListener('focusin', selectCard);
  }
  $('profile-form').addEventListener('submit',async event=>{
    event.preventDefault();
    const session=network.session,button=$('profile-save'),feedback=$('profile-feedback');
    if(button.disabled)return;
    for(let index=0;index<(session?1:2);index++){
      const input=$(`profile-name${index+1}`);
      localProfiles[index]=Profiles.normalize({name:input.value,avatar:$(`profile-avatar${index+1}`).value},index);
      input.value=localProfiles[index].name;
    }
    const stored=Profiles.save(localProfiles);
    if(!session){
      syncProfiles();
      setText(feedback,stored?'프로필을 저장했습니다.':'이 탭에 프로필을 적용했습니다.');
      return;
    }
    button.disabled=true;
    try{
      await post(roomPath(session.room,'profile'),{token:session.token,profile:localProfiles[0]});
      setText(feedback,'현재 방에 프로필을 적용했습니다.');
    }catch(error){
      setText(feedback,`방에 프로필을 반영하지 못했습니다. ${error.message}`);
    }finally{button.disabled=false;}
  });
  function show(element,visible){
    if(element.hidden===visible)element.hidden=!visible;
  }
  function syncFinale(now){
    const results=winner!==null && (!finale || (finale.blastedAt!==null && now-finale.blastedAt>=F.BLAST_LENGTH));
    const action=$('match-action');
    const prompt=Boolean(controlsPlayer(winner)&&canBlast(winner,now));
    if(prompt){
      const seat=String(winner+1);
      if(action.dataset.winner!==seat)action.dataset.winner=seat;
      setText($('blast-key'),blastKey(winner));
    }
    show($('match-results'),results);
    show(action,prompt);
    if(results){
      for(let i=0;i<2;i++){
        const result=$(`result${i+1}`),outcome=winner===-1?'DRAW':winner===i?'WIN':'LOSE';
        setText($(`result-name${i+1}`),playerProfile(i).name);
        setText(result,outcome);
        if(result.parentElement.dataset.outcome!==outcome.toLowerCase())result.parentElement.dataset.outcome=outcome.toLowerCase();
      }
    }
  }
  $('blast').addEventListener('click',()=>{
    if(finale&&controlsPlayer(winner))control(winner,'blast');
    focus();
  });
  const shownItemIds = [];
  function syncButton(button,disabled,text,label,description=''){
    if(button.disabled!==disabled)button.disabled=disabled;
    setText(button,text);
    if(button.getAttribute('aria-label')!==label)button.setAttribute('aria-label',label);
    if(button.title!==description)button.title=description;
  }
  function syncLives(player,index){
    const display = lifeMeters[index];
    display.meter.classList.toggle('is-mine',network.mode!=='local'&&controlsPlayer(index));
    if(display.shownLives===player.lives) return;

    display.shownLives = player.lives;
    display.meter.setAttribute('aria-label',`${player.label} 남은 목숨 ${player.lives}개 / ${START_LIVES}개`);
    display.hearts.forEach((heart,slot) => {
      const source = slot < player.lives ? fullHeart : emptyHeart;
      if(heart.getAttribute('src')!==source) heart.src = source;
    });
  }
  function sync(){
    globalThis.TetridgeMusic?.setPlaying(network.mode==='lobby'||(network.started&&!paused));
    players.forEach((player,i)=>{
      syncLives(player,i);
      const item=player.held, itemId=item?.id??null, n=i+1;
      const itemName = $(`held-name${n}`);
      const description = item ? item.desc : '블록을 착지시키면 가끔 랜덤 아이템을 얻어요.';
      if(shownItemIds[i]!==itemId){
        shownItemIds[i]=itemId;
        $(`held-icon${n}`).innerHTML=item?icons[itemId]:icons.box;
        itemName.textContent=item?item.name:'없음';
        itemName.title=description;
      }
      const disabled=!controlsPlayer(i) || paused || player.over || !network.started;
      const scheme=bindings(i),useKey=scheme?.itemLabel||'상대',dropKey=scheme?.dropLabel||'상대';
      const useAction = player.targeting ? '사용' : '조준';
      syncButton($(`use${n}`),disabled||!item,`${useAction} · ${useKey}`,`${n}P 아이템 ${useAction} · ${useKey}`,description);
      syncButton($(`drop${n}`),disabled,`${player.targeting ? '취소' : '낙하'} · ${dropKey}`,`${n}P ${player.targeting ? '조준 취소' : '즉시 낙하'} · ${dropKey}`);
      setText($(`preview${n}`),player.targeting
        ? `${player.target==='self'?'내 화면':'상대'} 조준 · ${Math.round(player.aim)}`
        : `다음 블록 · ${player.next || '?'}`);
    });
    for(const id of ['pause','reset','friction']){
      const element=$(id),disabled=network.mode==='guest'||(id==='pause'&&winner!==null);
      if(element.disabled!==disabled)element.disabled=disabled;
    }
  }
  function focus(){canvas.focus({preventScroll:true});}
  function useItem(index){
    const player=players[index],item=player.held;if(!item||paused||player.over)return;
    if(!player.targeting){player.targeting=true;player.target=item.id==='glasses'?'opponent':'self';message(`${player.label}: 아이템 조준 중 · 이동키로 위치, 회전키로 대상 선택, 아이템 키로 확정하세요.`);sync();return;}
    const target=item.id==='glasses'||player.target==='opponent'?1-index:index;
    if(players[target].over){message('게임이 끝난 플레이어에게는 아이템을 사용할 수 없어요.');return;}
    P.releaseItem(players[target].board,item.id,player.aim,target!==index);player.held=null;player.targeting=false;player.target='self';
    message(`${index+1}P: ${target+1}P 화면의 선택 위치에 ${item.name} 사용`);sync();
  }
  [0,1].forEach(i=>{
    $(`use${i+1}`).addEventListener('click',()=>{control(i,'item');focus();});
    $(`drop${i+1}`).addEventListener('click',()=>{control(i,'drop');focus();});
  });
  canvas.addEventListener('pointerdown',focus);
  const controlKey=event=>({KeyA:'a',KeyD:'d',KeyW:'w',KeyS:'s',KeyF:'f',KeyE:'e',Slash:'/'}[event.code]||event.key.toLowerCase());
  $('control-scheme').addEventListener('change',event=>{
    if(network.session)return;
    onlineScheme=event.target.value;controlsConfirmed=false;
    keys.clear();
    setText($('control-choice-status'),'선택한 키를 확인하고 이 키로 시작을 누르세요.');
    syncControls();
  });
  $('confirm-controls').addEventListener('click',()=>{
    if(network.session)return;
    controlsConfirmed=true;
    try{localStorage.setItem('tetridge.onlineControls',onlineScheme);}catch{}
    setText($('control-choice-status'),`선택 완료: ${controlSchemes[onlineScheme].help}. 방을 만들거나 참가하세요.`);
    syncControls();
    if(pendingInvitation){const code=pendingInvitation;pendingInvitation=null;joinRoom(code,true);}
  });
  document.addEventListener('keydown',event=>{
    const key=controlKey(event);
    const focused=document.activeElement;
    if(finale&&key===blastKey(winner).toLowerCase()&&controlsPlayer(winner)&&canBlast(winner,gameClock())&&
      !event.ctrlKey&&!event.metaKey&&!event.altKey&&!focused?.matches('input,select,textarea')&&!focused?.isContentEditable){
      event.preventDefault();
      if(!event.repeat)control(winner,'blast');
      return;
    }
    if(focused!==canvas)return;
    if(event.ctrlKey||event.metaKey||event.altKey)return;
    const binding=keyBinding(key);if(!binding)return;
    event.preventDefault();
    if(paused||!network.started)return;
    if(event.repeat)return;
    const {index,action}=binding;
    if(action==='left'||action==='right')keys.set(key,.18);
    control(index,action);
  });
  function repeatControls(dt){
    for(const [key,timer] of keys){
      const binding=keyBinding(key);if(!binding){keys.delete(key);continue;}
      let remaining=timer-dt;
      while(remaining<=1e-9){control(binding.index,binding.action,true);remaining+=.1;}
      keys.set(key,remaining);
    }
  }
  function clearRepeats(action){
    const session=network.session;
    if(session?.player===1){
      const canceled=new Set(session.inputs.filter(input=>input.repeated&&(!action||input.action===action)).map(input=>input.sequence));
      session.inputs=session.inputs.filter(input=>!canceled.has(input.sequence));
      session.predictions=(session.predictions||[]).filter(input=>!canceled.has(input.sequence));
      if(canceled.size&&session.confirmedActive&&session.confirmedActive.id===players[1]?.active?.id){
        players[1].active={...session.confirmedActive};
        if(!paused&&!players[1].targeting)for(const input of session.predictions)predictMovement(input.action);
      }
    }
  }
  document.addEventListener('keyup',event=>{
    const key=controlKey(event);
    keys.delete(key);
    const action=keyBinding(key)?.action;
    if(action==='left'||action==='right')clearRepeats(action);
  });
  canvas.addEventListener('blur',()=>{keys.clear();clearRepeats();});
  $('pause').addEventListener('click',()=>{if(network.mode==='guest'||winner!==null)return;paused=!paused;keys.clear();previous=0;$('pause').textContent=paused?'계속하기':'일시 정지';sync();focus();});
  function updateFriction(value){
    if(!Number.isFinite(value))return;
    friction=Math.max(0,Math.min(1,value));$('friction').value=String(friction);$('friction-value').textContent=friction.toFixed(2);
    for(const player of players){P.setFriction(player.board,friction);if(player.active)player.active.friction=friction;}
    try{globalThis.localStorage.setItem(frictionKey,String(friction));}catch{}
  }
  $('friction').addEventListener('input',event=>{if(network.mode!=='guest')updateFriction(Number(event.target.value));});
  function reset(){
    pieceSequence.length=0;
    const islands=P.randomLayout();
    players=[0,1].map(i=>({
      label:`${i+1}P`,board:P.createBoard(friction,islands),active:null,limitBlock:null,held:null,next:null,
      hasReward:false,itemReveal:null,over:false,failure:null,lives:START_LIVES,count:0,turn:0,aim:AIM_START,
      targeting:false,target:'self',fallClock:0,bridgeTime:0,bridgeConnected:false
    }));
    round++;winner=null;finale=null;winClock=0;paused=false;previous=0;accumulator=0;keys.clear();
    players.forEach(newPiece);$('pause').textContent='일시 정지';updateFriction(friction);
    sync();syncFinale(gameClock());focus();
  }
  $('reset').addEventListener('click',()=>{if(network.mode==='guest')return;reset();message('새 게임 시작! START와 GOAL을 연결하세요.');focus();});
  const arena=$('arena'),fullscreenButton=$('fullscreen');
  function syncFullscreen(){const active=document.fullscreenElement===arena;fullscreenButton.textContent=active?'전체 화면 종료':'전체 화면 ⛶';fullscreenButton.setAttribute('aria-pressed',String(active));}
  fullscreenButton.addEventListener('click',async()=>{
    try{
      if(document.fullscreenElement===arena)await document.exitFullscreen();
      else if(arena.requestFullscreen)await arena.requestFullscreen();
      else throw Error('이 브라우저에서는 전체 화면을 사용할 수 없습니다.');
      focus();
    }catch(error){message(`전체 화면으로 전환할 수 없습니다: ${error.message}`);}
  });
  document.addEventListener('fullscreenchange',syncFullscreen);
  function drawBody(body,alpha=1){ctx.save();ctx.globalAlpha=alpha;ctx.translate(body.x,body.y);ctx.rotate(body.angle);for(const cell of body.cells){const size=cell.size||body.size;globalThis.TetridgeArt.cell(ctx,cell.x-size/2,cell.y-size/2,size,cell.color||body.color,{ice:body.ice&&!cell.kind,kind:cell.kind,name:body.name});}ctx.restore();}
  function drawLimitBlock(body){
    drawBody(body);
    ctx.save();
    ctx.lineJoin='round';
    ctx.beginPath();
    for(const cell of body.cells){
      const poly=P.polygon(body,cell);
      poly.forEach(({x,y},index)=>index ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
      ctx.closePath();
    }
    ctx.strokeStyle='#fff';ctx.lineWidth=6;ctx.stroke();
    ctx.strokeStyle='#b51e39';ctx.lineWidth=3;ctx.stroke();
    ctx.restore();
  }
  function drawItemReveal(reveal,now){
    const remaining=reveal.expiresAt-now;
    if(remaining<=0)return;
    const rise=Math.max(0,Math.min(10,(ITEM_REVEAL_TIME-remaining)/90));
    ctx.save();
    ctx.globalAlpha=Math.min(1,remaining/260);
    ctx.font='700 14px system-ui';
    const width=Math.ceil(ctx.measureText(reveal.item.name).width)+48;
    const x=Math.max(7,Math.min(reveal.x-width/2,493-width)),y=Math.max(7,reveal.y-39-rise);
    ctx.beginPath();ctx.roundRect(x,y,width,31,8);
    ctx.fillStyle='#f7fffc';ctx.fill();
    ctx.strokeStyle='#278772';ctx.lineWidth=1.5;ctx.stroke();
    const icon=iconsLoaded[reveal.item.id];
    if(icon?.complete&&icon.naturalWidth)ctx.drawImage(icon,x+5,y+3,25,25);
    ctx.fillStyle='#163e39';ctx.textAlign='left';ctx.textBaseline='middle';
    ctx.fillText(reveal.item.name,x+34,y+15.5);
    ctx.restore();
  }
  function render(now){
    ctx.clearRect(0,0,1000,450);
    const pose=network.mode==='guest'&&network.started&&(!paused||winner!==null)?settledPose:undefined;
    players.forEach((player,i)=>{ctx.save();ctx.translate(i*500,0);ctx.beginPath();ctx.rect(0,0,500,450);ctx.clip();
      const bridge=finale&&winner===i;
      const blasted=finale&&winner!==i&&finale.blastedAt!==null;
      const elapsed=bridge ? now-finale.startedAt : 0;
      const blastElapsed=blasted ? now-finale.blastedAt : 0;
      if(blasted)F.shakeBlast(ctx,blastElapsed);
      P.render(ctx,player.board,now,bridge ? 1-F.bridgeProgress(elapsed) : blasted ? 0 : 1,pose);
      if(!finale)for(const drop of player.board.drops){const img=iconsLoaded[drop.id];if(img?.complete&&img.naturalWidth)ctx.drawImage(img,drop.x-15,drop.y-15,30,30);}
      if(!finale&&player.active&&player.board.darkUntil<=now)drawBody(player.active);
      if (landingDemo && centerToggle.checked && !finale) {
        const mark = block => {
          ctx.beginPath();
          ctx.arc(block.x, block.y, 3, 0, 2*Math.PI);
          ctx.fillStyle='#b51e39';ctx.fill();
          ctx.lineWidth=1;ctx.strokeStyle='#fff';ctx.stroke();
        };
        player.board.blocks.forEach(mark);
        if (player.active) mark(player.active);
      }
      ctx.save();
      ctx.strokeStyle='#f1849b';ctx.lineWidth=1.5;ctx.setLineDash([5,5]);
      ctx.beginPath();ctx.moveTo(18,LIMIT);ctx.lineTo(482,LIMIT);ctx.stroke();
      ctx.fillStyle='#f1849b';ctx.font='bold 10px system-ui';ctx.textAlign='right';
      ctx.fillText('LIMIT / GAME OVER',474,LIMIT-6);
      ctx.restore();
      players.forEach((owner,ownerIndex)=>{
        if(!owner.targeting||!owner.held||(owner.target==='self'?ownerIndex:1-ownerIndex)!==i)return;
        const x=owner.aim,hit=P.aim(player.board,x,0);
        let landing=hit?.y??450;
        for(const island of player.board.islands)if(x>=island[0][0]&&x<=island[1][0])landing=Math.min(landing,island[0][1]);
        ctx.save();ctx.strokeStyle=ownerIndex===0?globalThis.TetridgeArt.color.aqua:globalThis.TetridgeArt.color.box;ctx.fillStyle=ctx.strokeStyle;ctx.lineWidth=2;ctx.setLineDash([6,4]);ctx.beginPath();ctx.moveTo(x,98);ctx.lineTo(x,Math.max(98,landing));ctx.stroke();ctx.setLineDash([]);
        ctx.beginPath();ctx.arc(x,landing,6,0,Math.PI*2);ctx.fill();ctx.fillRect(x-16,80+ownerIndex*18,32,17);
        ctx.fillStyle=globalThis.TetridgeArt.color.bg;ctx.font='bold 11px system-ui';ctx.textAlign='center';ctx.fillText(`${ownerIndex+1}P`,x,93+ownerIndex*18);ctx.restore();
      });
      if(network.mode!=='local'&&controlsPlayer(i)){ctx.strokeStyle=globalThis.TetridgeArt.color.aqua;ctx.lineWidth=3;ctx.strokeRect(2,2,496,446);}
      if(!network.started || (winner===null&&(paused || (player.over&&!player.limitBlock)))){
        ctx.fillStyle='#fffffff0';ctx.fillRect(0,150,500,100);
        ctx.fillStyle=globalThis.TetridgeArt.color.text;
        ctx.font='bold 25px system-ui';ctx.textAlign='center';
        const label = !network.started ? '연결 대기 중' : player.over ? 'GAME OVER' : '일시 정지';
        ctx.fillText(label,250,208);
      }
      if(bridge)F.drawBridge(ctx,finale.route,elapsed,playerProfile(i).avatar);
      if(blasted){
        finale.collapse ??= F.createBlast(player.board);
        F.drawBlast(ctx,finale.collapse,blastElapsed,P);
      }
      if(!finale&&player.itemReveal)drawItemReveal(player.itemReveal,now);
      if(player.limitBlock)drawLimitBlock(player.limitBlock);
      ctx.restore();});
  }
  function queueFrame(){
    if(frameRequest===null)frameRequest=requestAnimationFrame(frame);
  }
  function frame(now){
    frameRequest=null;
    if(!players.length)return;
    const dt=previous?Math.max(0,Math.min((now-previous)/1000,.25)):0;previous=now;
    if(network.started&&(!paused||winner!==null)){
      accumulator+=dt;
      while(accumulator+1e-9>=P.STEP){
        if(winner===null)repeatControls(P.STEP);
        if(network.mode!=='guest'){
          if(winner===null){
            players.forEach((player,i)=>{if(!player.over){P.simulate(player.board);checkFallen(player);if(!player.over){player.fallClock+=P.STEP;if(player.fallClock+1e-9>=DROP_INTERVAL){player.fallClock-=DROP_INTERVAL;fall(i,CELL);}}}});
            winClock+=P.STEP;if(winClock+1e-9>=.1){checkBridge(winClock);winClock=0;}
          }else{
            players.forEach((player,i)=>{
              if(finale&&i!==winner&&finale.blastedAt!==null)return;
              P.simulate(player.board);checkFallen(player,false);
            });
          }
        }
        accumulator=Math.max(0,accumulator-P.STEP);if(paused&&winner===null)break;
      }
      if(network.mode!=='guest'){
        players.forEach(player=>{while(player.board.events.length){const event=player.board.events.shift();if(winner===null)message(`${player.label}: ${event}`);}});
      }
    }
    const clock=network.session?.suspendedAt ?? now;
    if(finale&&network.mode!=='guest'&&finale.blastedAt===null&&clock-finale.startedAt>=F.AUTO_BLAST)startBlast(winner);
    syncFinale(clock);
    publishState(now);
    render(clock);queueFrame();
  }
  document.addEventListener('visibilitychange',()=>{previous=0;accumulator=0;keys.clear();clearRepeats();});
  showMode();
  if(!online){reset();queueFrame();}
  else if(invited){
    $('room-code').value=invited;
    networkStatus('초대받은 방에 참가하기 전에 내 조작 키를 선택하세요.');
  }
  $('game-loading').hidden=true;
})();
