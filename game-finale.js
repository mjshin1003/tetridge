'use strict';
globalThis.TetridgeFinale = (() => {
  if(!globalThis.TetridgeProfiles)return;
  const {avatars,avatarUrl} = globalThis.TetridgeProfiles;
  const BUILD_TIME = 1750;
  const WALK_START = 1200, WALK_TIME = 2550, ARRIVAL = WALK_START + WALK_TIME;
  const STEP_TIME = 155;
  const READY = ARRIVAL + 350, AUTO_BLAST = READY + 5300, BLAST_LENGTH = 2800;
  const burstRays = new Path2D('M0 -32v12 M0 20v12 M-32 0h12 M20 0h12 M-23 -23l9 9 M14 14l9 9 M23 -23l-9 9 M-14 14l-9 9');
  const sparkColors = ['#fff6c7','#ffc85e','#ed7936'];
  const blastSparks = Array.from({length:24},(_,index)=>{
    const angle=index*2.399963, speed=105+(index*31)%150;
    return {
      vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed-48,
      delay:index%4*24,lifetime:420+(index*53)%570,
      color:sparkColors[index%sparkColors.length],width:1+index%3*.65
    };
  });
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const sprites = new Map();
  for(const avatar of avatars)for(const pose of ['front','walk_a','walk_b','jump']){
    const image = new Image();
    image.src = avatarUrl(avatar,pose);
    sprites.set(avatarUrl(avatar,pose),image);
  }

  const clamp = value => Math.max(0,Math.min(1,value));
  const mix = (start,end,amount) => start+(end-start)*amount;
  function trace(points){
    const route = [];
    let length = 0;
    for(const point of points){
      const last = route.at(-1);
      if(last)length += Math.hypot(point.x-last.x,point.y-last.y);
      route.push({x:point.x,y:point.y,distance:length});
    }
    return route;
  }
  function position(route,step){
    const distance = clamp(step)*route.at(-1).distance;
    const end = route.findIndex(point=>point.distance>=distance);
    if(end<=0)return route[0];
    const a=route[end-1], b=route[end], amount=(distance-a.distance)/(b.distance-a.distance);
    return {x:mix(a.x,b.x,amount),y:mix(a.y,b.y,amount)};
  }
  function bridgeProgress(elapsed){
    return reducedMotion.matches ? 1 : clamp(elapsed/BUILD_TIME);
  }
  function drawBridge(ctx,route,elapsed,avatar){
    const reveal = bridgeProgress(elapsed);
    if(reveal<=0)return;
    const end = position(route,reveal), distance = route.at(-1).distance;
    const visible = route.filter(point=>point.distance<distance*reveal).concat(end);
    ctx.save();
    ctx.lineJoin='round';
    ctx.lineCap='round';
    ctx.beginPath();
    visible.forEach(({x,y},i)=>i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
    ctx.strokeStyle='#553827';ctx.lineWidth=21;ctx.stroke();
    ctx.strokeStyle='#ba7b49';ctx.lineWidth=16;ctx.stroke();
    ctx.strokeStyle='#eabb77';ctx.lineWidth=5;ctx.stroke();
    ctx.beginPath();
    for(let offset=10;offset<distance*reveal;offset+=10){
      const seam=position(route,offset/distance);
      const next=position(route,(offset+1)/distance);
      const angle=Math.atan2(next.y-seam.y,next.x-seam.x);
      const dx=Math.sin(angle)*7, dy=Math.cos(angle)*7;
      ctx.moveTo(seam.x-dx,seam.y+dy);ctx.lineTo(seam.x+dx,seam.y-dy);
    }
    ctx.strokeStyle='#704526';ctx.lineWidth=1;ctx.stroke();
    ctx.beginPath();
    visible.forEach(({x,y},i)=>i ? ctx.lineTo(x,y-17) : ctx.moveTo(x,y-17));
    for(let offset=0;offset<distance*reveal;offset+=18){
      const post=position(route,offset/distance);
      ctx.moveTo(post.x,post.y-17);ctx.lineTo(post.x,post.y+5);
    }
    ctx.strokeStyle='#573c2b';ctx.lineWidth=3;ctx.stroke();

    if(elapsed>=WALK_START || reducedMotion.matches){
      const walk = reducedMotion.matches ? 1 : clamp((elapsed-WALK_START)/WALK_TIME);
      const point = position(route,walk);
      const celebrating = walk===1;
      const celebrationElapsed = elapsed-ARRIVAL;
      const jump = celebrating && !reducedMotion.matches &&
        Math.floor(celebrationElapsed/600)%2===0;
      const pose = jump ? 'jump' : celebrating ? 'front' :
        Math.floor((elapsed-WALK_START)/STEP_TIME)%2 ? 'walk_a' : 'walk_b';
      const sprite = sprites.get(avatarUrl(avatar,pose));
      const lift = jump ? 13*Math.sin(Math.PI*(celebrationElapsed%600)/600) : 0;
      if(sprite?.complete&&sprite.naturalWidth){
        ctx.drawImage(sprite,point.x-24,point.y-47-lift,48,48);
      }
      if(celebrating){
        ctx.fillStyle='#a06219';ctx.font='700 23px system-ui';ctx.textAlign='center';
        ctx.fillText('✦',point.x-25,point.y-49);
        ctx.fillText('✦',point.x+24,point.y-61);
      }
    }
    ctx.restore();
  }

  function impactPoint(block){
    return {x:block.x+(block.x>=250?-7:7),y:block.y+4};
  }
  function createBlast(board){
    const islands=board.islands.map(([topLeft,topRight,bottomRight])=>({
      left:topLeft[0],top:topLeft[1],right:topRight[0],bottom:bottomRight[1]
    }));
    let selected=-1,closest=Infinity;
    board.blocks.forEach((block,index)=>{
      const distance=Math.hypot(block.x-250,block.y-220);
      if(distance<closest){selected=index;closest=distance;}
    });
    const targets=selected<0 ? [] : [selected];
    while(targets.length<Math.min(3,board.blocks.length)){
      let next=-1,largestGap=-1;
      board.blocks.forEach((block,index)=>{
        if(targets.includes(index))return;
        const gap=Math.min(...targets.map(target=>{
          const other=board.blocks[target];
          return Math.hypot(block.x-other.x,block.y-other.y);
        }));
        if(gap>largestGap){next=index;largestGap=gap;}
      });
      if(next<0)break;
      targets.push(next);
    }
    const additionalBursts=targets.slice(1).map((index,order)=>({
      index,impactPoint:impactPoint(board.blocks[index]),delay:(order+1)*200
    }));
    const impact=selected<0 ? null : impactPoint(board.blocks[selected]);
    return globalThis.TetridgeCollapse.create(islands,board.blocks,selected,impact,{
      strength:1.16,waveSpeed:1150,additionalBursts
    });
  }
  function shakeBlast(ctx,elapsed){
    if(elapsed<0||elapsed>=360||reducedMotion.matches)return;
    const energy=(1-elapsed/360)**2;
    const x=Math.sin(elapsed*.078)*7*energy,y=Math.cos(elapsed*.056)*4*energy;
    const zoom=1+.035*energy;
    ctx.translate(250+x,225+y);
    ctx.scale(zoom,zoom);
    ctx.translate(-250,-225);
  }
  function drawShockwave(ctx,elapsed,delay,range,color){
    const progress=(elapsed-delay)/580;
    if(progress<0||progress>=1)return;
    ctx.strokeStyle=color;
    ctx.globalAlpha=(1-progress)**2;
    ctx.lineWidth=mix(6,1,progress);
    ctx.beginPath();
    ctx.arc(0,0,mix(13,range,1-(1-progress)**2),0,Math.PI*2);
    ctx.stroke();
  }
  function drawBurst(ctx,origin,elapsed){
    ctx.save();
    ctx.translate(origin.x,origin.y);
    const flash=clamp(elapsed/260);
    if(flash<1){
      const radius=mix(32,85,flash),glow=ctx.createRadialGradient(0,0,0,0,0,radius);
      glow.addColorStop(0,'#fff7c9');
      glow.addColorStop(.45,'#ffbd57b8');
      glow.addColorStop(1,'#f28f3500');
      ctx.globalAlpha=(1-flash)*.9;
      ctx.fillStyle=glow;
      ctx.beginPath();ctx.arc(0,0,radius,0,Math.PI*2);ctx.fill();
    }
    drawShockwave(ctx,elapsed,0,164,'#ffd276');
    drawShockwave(ctx,elapsed,95,120,'#fff4ce');
    const rays=clamp(elapsed/360);
    if(rays<1){
      const scale=mix(.72,1.7,rays);
      ctx.scale(scale,scale);
      ctx.strokeStyle='#fff7ba';ctx.lineCap='round';
      ctx.globalAlpha=1-rays;ctx.lineWidth=mix(6,1,rays);
      ctx.stroke(burstRays);
    }
    ctx.restore();
  }
  function drawSparks(ctx,origin,elapsed){
    ctx.save();
    ctx.translate(origin.x,origin.y);
    ctx.lineCap='round';
    for(const spark of blastSparks){
      const age=elapsed-spark.delay;
      if(age<0||age>=spark.lifetime)continue;
      const time=age/1000,tail=Math.max(0,time-.035);
      ctx.globalAlpha=1-age/spark.lifetime;
      ctx.strokeStyle=spark.color;ctx.lineWidth=spark.width;
      ctx.beginPath();
      ctx.moveTo(spark.vx*tail,spark.vy*tail+170*tail**2);
      ctx.lineTo(spark.vx*time,spark.vy*time+170*time**2);
      ctx.stroke();
    }
    ctx.restore();
  }
  function drawBlast(ctx,collapse,elapsed,physics){
    if(reducedMotion.matches)return;
    const time=Math.max(0,Math.min(elapsed,BLAST_LENGTH));
    collapse.advance(time);
    for(const burst of collapse.bursts){
      const age=time-burst.delay;
      if(age>=0&&age<675)drawBurst(ctx,burst,age);
    }
    for(const piece of collapse.pieces)physics.drawBlock(ctx,piece);
    for(const burst of collapse.bursts){
      const age=time-burst.delay;
      if(age>=0&&age<1100)drawSparks(ctx,burst,age);
    }
  }

  return {READY,AUTO_BLAST,BLAST_LENGTH,trace,bridgeProgress,drawBridge,createBlast,shakeBlast,drawBlast};
})();
