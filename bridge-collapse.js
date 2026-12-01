'use strict';
globalThis.TetridgeCollapse = (() => {
  const CELL = 22, GRAVITY = 430, STEPS_PER_SECOND = 60;
  const clamp = value => Math.max(-1,Math.min(1,value));

  function kick(piece,origin,selected){
    const dx=(piece.x-origin.x)/CELL,dy=(piece.y-origin.y)/CELL;
    if(selected)return {x:clamp(dx)*175.5,y:-442+clamp(dy)*100,spin:clamp(dx)*1.8};
    const distance=Math.max(Math.hypot(dx,dy),.001), strength=Math.max(.55,1-distance/14);
    return {
      x:dx/distance*13*CELL*strength,
      y:(dy/distance*13-9)*CELL*strength,
      spin:(dx>=0?1:-1)*3.6*strength
    };
  }

  function create(islands,blocks,selectedIndex,impactPoint,{strength=1,waveSpeed=0,additionalBursts=[]}={}){
    const bursts=[{index:selectedIndex,impactPoint,delay:0},...additionalBursts].map(({index,impactPoint,delay})=>{
      const block=blocks[index];
      const point=impactPoint || block || {x:250,y:220};
      return {index,x:point.x,y:point.y,delay};
    });
    const [origin]=bursts;
    const pieces=blocks.map(block=>({...block}));
    const impulses=blocks.map((block,index)=>{
      const ownBurst=bursts.find(burst=>burst.index===index);
      let source=ownBurst||origin, time=source.delay;
      if(!ownBurst&&waveSpeed>0){
        time=Infinity;
        for(const burst of bursts){
          const arrival=burst.delay+Math.hypot(block.x-burst.x,block.y-burst.y)*1000/waveSpeed;
          if(arrival<time){time=arrival;source=burst;}
        }
      }
      const velocity=kick(block,source,Boolean(ownBurst));
      const step=Math.round(time*STEPS_PER_SECOND/1000);
      return {x:velocity.x*strength,y:velocity.y*strength,spin:velocity.spin*strength,step,ownBurst};
    });
    const engine=globalThis.planck;
    if(!engine){
      return {origin,bursts,pieces,advance(milliseconds){
        const time=Math.max(0,milliseconds)/1000;
        pieces.forEach((piece,index)=>{
          const block=blocks[index],impulse=impulses[index];
          const travel=Math.max(0,time-impulse.step/STEPS_PER_SECOND);
          piece.x=block.x+impulse.x*travel;
          piece.y=block.y+impulse.y*travel+GRAVITY*time*time/2;
          piece.angle=block.angle+impulse.spin*travel;
        });
      }};
    }
    const vector=(x,y)=>engine.Vec2(x/CELL,y/CELL);
    const world=new engine.World({gravity:vector(0,GRAVITY)});
    for(const {left,top,right,bottom} of islands){
      const body=world.createBody();
      body.createFixture(new engine.Box(
        (right-left)/(2*CELL),(bottom-top)/(2*CELL),vector((left+right)/2,(top+bottom)/2)
      ),{friction:.8,restitution:.02});
    }
    const bodies=pieces.map(piece=>{
      const body=world.createDynamicBody({
        position:vector(piece.x,piece.y),angle:piece.angle,
        linearDamping:.06,angularDamping:.12,bullet:true
      });
      for(const cell of piece.cells){
        const center=vector(cell.x,cell.y),halfSize=(cell.size||piece.size)/(2*CELL);
        const shape=cell.kind==='wheel' ? new engine.Circle(center,cell.radius/CELL) :
          new engine.Box(halfSize,halfSize,center);
        body.createFixture(shape,{density:1,friction:.65,restitution:.03});
      }
      return body;
    });
    const wave=new Map();
    impulses.forEach((impulse,index)=>{
      if(!wave.has(impulse.step))wave.set(impulse.step,[]);
      wave.get(impulse.step).push(index);
    });
    let steps=0;
    return {origin,bursts,pieces,advance(milliseconds){
      const target=Math.floor(milliseconds*STEPS_PER_SECOND/1000+1e-6);
      if(target<=steps)return;
      while(steps<target){
        wave.get(steps)?.forEach(index=>{
          const body=bodies[index],impulse=impulses[index],mass=body.getMass();
          if(impulse.ownBurst){
            const position=body.getPosition(),block=blocks[index];
            impulse.ownBurst.x+=position.x*CELL-block.x;
            impulse.ownBurst.y+=position.y*CELL-block.y;
          }
          body.applyLinearImpulse(vector(mass*impulse.x,mass*impulse.y),body.getWorldCenter(),true);
          body.applyAngularImpulse(body.getInertia()*impulse.spin,true);
        });
        world.step(1/STEPS_PER_SECOND,10,8);
        steps++;
      }
      bodies.forEach((body,index)=>{
        const position=body.getPosition(),piece=pieces[index];
        piece.x=position.x*CELL;
        piece.y=position.y*CELL;
        piece.angle=body.getAngle();
      });
    }};
  }
  return {create};
})();
