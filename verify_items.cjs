'use strict';
// Run with node verify_items.cjs. Exercises the real item demos without dependencies.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const source=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
function load(narrow=false){
  const nodes=new Map(),listeners=new Map(),frames=new Map(),drawn=[];
  let clock=1000,sequence=0;
  const ctx=new Proxy({globalAlpha:1},{get:(obj,key)=>key in obj?obj[key]:(...args)=>{if(key==='fillText')drawn.push(args[0]);}});
  const document={activeElement:null,addEventListener:(type,fn)=>listeners.set(type,fn)};
  const element=id=>{
    if(nodes.has(id))return nodes.get(id);
    const events=new Map(),attrs=new Map(),classes=new Set();
    const node={id,dataset:{},textContent:'',innerHTML:'',children:[],width:500,height:450,open:false,disabled:false,
      classList:{add:name=>classes.add(name),remove:name=>classes.delete(name),toggle:(name,on)=>on?classes.add(name):classes.delete(name)},
      addEventListener:(type,fn)=>events.set(type,fn),
      emit(type,event={}){return events.get(type)?.({target:node,...event});},
      setAttribute:(name,val)=>attrs.set(name,val),getAttribute:name=>attrs.get(name),
      getContext:()=>ctx,replaceChildren(...children){node.children=children;},
      showModal(){node.open=true;},close(){node.open=false;node.emit('close');},
      focus(){document.activeElement=node;},getBoundingClientRect:()=>({left:0,right:1000,top:0,bottom:900})
    };
    nodes.set(id,node);return node;
  };
  document.getElementById=element;document.createElement=()=>element('created-'+nodes.size);document.body=element('body');
  const context={console,document,Image:class {},performance:{now:()=>clock},
    window:{matchMedia:()=>({matches:narrow})},
    requestAnimationFrame:fn=>{const id=++sequence;frames.set(id,fn);return id;},cancelAnimationFrame:id=>frames.delete(id)};
  vm.createContext(context);
  vm.runInContext('let seed=12345;Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);',context);
  for(const file of ['planck.min.js','visual-art.js','lab-physics.js','item-data.js'])vm.runInContext(source(file),context);
  const hook=`globalThis.demoTest={get state(){return {selected,board,comparison,magnet,hinge,weight,paused,used,elapsed,iceStage};}};`;
  vm.runInContext(source('item-catalog.js').replace(/\}\)\(\);\s*$/,hook+'})();'),context);
  function advance(seconds){
    for(let i=0;i<Math.ceil(seconds*60);i++){
      clock+=1000/60;
      const pending=[...frames];frames.clear();pending.forEach(([,fn])=>fn(clock));
    }
  }
  const open=id=>{
    const card=element('card-'+id);card.dataset.item=id;card.closest=()=>card;
    element('cards').emit('click',{target:card});return card;
  };
  return {context,element,advance,open,frames,drawn,get state(){return context.demoTest.state;},visibility:()=>listeners.get('visibilitychange')()};
}

for(const narrow of [false,true]){
  const run=load(narrow),P=run.context.TetridgePhysics;
  assert.equal((run.element('cards').innerHTML.match(/data-item=/g)||[]).length,8);
  assert.ok(run.element('item-preview').innerHTML.includes('<svg'),'shared game artwork preview');
  for(const id of ['hinge','wheel','glasses','magnet','weight','mini','ice','box']){
    const card=run.open(id);
    assert.equal(run.element('item-demo').open,true,id+' opens');
    assert.ok(run.element('demo-title').textContent.length);
    assert.equal(run.element('demo-steps').children.length,3);
    assert.equal(run.frames.size,1,id+' has one animation loop');
    for(const scene of run.state.comparison||[run.state.board]){
      scene.islands.forEach((island,index)=>{
        assert.equal(island[1][0]-island[0][0],[6,4,6][index]*P.CELL,id+' shares match island widths');
        if(index===1)assert.equal(island[2][1]-island[0][1],2*P.CELL,id+' middle island is two cells deep');
        assert.equal((island[0][0]-18)%P.CELL,0,id+' island aligns horizontally');
        assert.equal((island[0][1]-340)%P.CELL,0,id+' island aligns vertically');
        if(index)assert.ok(island[0][0]-scene.islands[index-1][1][0]>=P.CELL,id+' island gaps use match spacing');
      });
    }
    if(run.state.comparison)assert.equal(JSON.stringify(run.state.comparison[0].islands),JSON.stringify(run.state.comparison[1].islands),id+' comparison uses identical terrain');
    const originalCount=run.state.board.blocks.length;
    const originalMass=id==='weight'?run.state.weight.targets[1].mass:null;
    run.advance(.1);run.element('demo-use').emit('click');
    if(id==='weight'){
      const drop=run.state.board.drops[0];
      assert.equal(drop.x,P.itemAim(run.state.weight.targets[1].x),'demo uses match aim positions');
      assert.equal(drop.y,60,'demo uses match release height');
      assert.equal(drop.opponentItem,true,'demo targets the opponent side like the match');
      const age=run.state.board.age;
      run.advance(.5);
      assert.ok(Math.abs(run.state.board.age-age-.5)<2*P.STEP,'weight demo runs at match speed');
    }
    if(id==='magnet'){run.advance(.3);run.element('demo-use').emit('click');}
    run.advance(id==='ice'?7.5:id==='mini'?4:6);
    const state=run.state;
    const scenes=state.comparison||[state.board];
    for(const scene of scenes)for(const block of scene.blocks){
      for(const key of ['x','y','angle','vx','vy','spin'])assert.ok(Number.isFinite(block[key]),id+' finite '+key);
    }
    if(id==='hinge')assert.ok(state.board.joints.some(j=>!j.weld),'hinge connects');
    if(id==='magnet')assert.equal(state.magnet.stage,'caught','magnet catches falling piece');
    if(id==='wheel')assert.ok(state.board.blocks.some(b=>b.wheels),'wheel attaches');
    if(id==='glasses')assert.ok(state.board.darkUntil>0,'glasses activated');
    if(id==='weight'){
      assert.equal(state.weight.targets[1].mass,originalMass*3,'demo and match both triple the attached block mass');
      assert.equal(state.weight.targets[1].weightScale,3,'weight attaches x3');
      assert.equal(state.paused,false,'weight demo continues like the match until the user pauses it');
      assert.ok(Math.abs(state.board.blocks[0].angle)>.25,'weighted bridge visibly tips');
      assert.ok(Math.abs(state.comparison[0].blocks[0].angle)<.05,'unweighted bridge stays balanced');
    }
    if(id==='mini')assert.equal(state.board.blocks.filter(b=>b.size===10).length,3,'three mini blocks');
    if(id==='ice'){
      assert.ok(state.board.blocks.some(b=>b.ice),'ice spawned');
      assert.equal(state.iceStage,3,'ice comparison completes');
      assert.ok(state.board.blocks.find(b=>b.ice).friction<state.comparison[0].blocks[0].friction,'ice has less friction');
      assert.ok(state.board.blocks[1].y-state.comparison[0].blocks[1].y>10,'ice visibly disrupts stacking');
      assert.ok(Math.abs(state.board.blocks[0].x-state.comparison[0].blocks[0].x)>10,'ice support visibly slides');
    }
    if(id==='box')assert.equal(state.board.blocks.length,originalCount+1,'random box creates block');
    if(state.comparison){
      assert.equal(run.element('demo-canvas').width,narrow?500:1000);
      assert.equal(run.element('demo-canvas').height,narrow?900:450);
    }
    // Pause freezes physics; resuming and resetting never create duplicate loops.
    if(!state.paused)run.element('demo-pause').emit('click');
    const age=state.board.age;run.advance(.2);assert.equal(state.board.age,age,id+' paused');
    run.element('demo-pause').emit('click');run.advance(.2);assert.ok(state.board.age>age,id+' resumed');
    run.element('demo-reset').emit('click');assert.equal(run.state.used,false);assert.equal(run.frames.size,1);
    run.visibility();run.advance(.1);assert.equal(run.frames.size,1);
    run.element('demo-close').emit('click');assert.equal(run.frames.size,0,id+' close cancels animation');
    assert.equal(run.element('item-demo').open,false);assert.equal(run.context.document.activeElement,card,'focus restored');
  }
  assert.ok(run.drawn.includes('H')&&run.drawn.includes('M'),'demo joint labels rendered');
  assert.ok(run.drawn.includes('×3'),'weight label rendered');
}
console.log('PASS: all 8 demos share match island geometry, desktop/mobile comparisons, real item effects, pause/reset/close, animation cleanup and focus.');
