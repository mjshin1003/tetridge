'use strict';
(() => {
  const {icons,items}=globalThis.TetridgeItems;
  const P=globalThis.TetridgePhysics;
  const art=globalThis.TetridgeArt,colors=art.color;
  const $=id=>document.getElementById(id);
  const preview=$('item-preview');if(preview)preview.innerHTML=art.previewSvg();
  const dialog=$('item-demo'), canvas=$('demo-canvas'), ctx=canvas.getContext('2d');
  const directIcons={weight:'weight',mini:'block_T',ice:'terrain_snow_block',box:'block_empty'};
  const dropIcons=Object.fromEntries(Object.entries(icons).map(([id,svg])=>{
    const image=new Image();image.src=directIcons[id]?`assets/kenney/${directIcons[id]}.svg`:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);return [id,image];
  }));
  const guides={
    hinge:{where:'서로 맞닿거나 아주 가까운 두 블록 위에 가로 위치를 맞추세요.', result:'떨어져 있던 두 블록 사이에 H 연결점이 생겼어요. 오른쪽 블록이 아래로 회전해도 연결은 유지됩니다.'},
    wheel:{where:'다른 블록과 겹치지 않는 빈 블록 표면 위에 가로 위치를 맞추세요.', result:'블록 위에 둥근 바퀴가 붙습니다. 이어서 떨어지는 블록이 바퀴와 접촉하는 모습을 보세요.'},
    glasses:{where:'선글라스는 적용 대상이 자동으로 상대 블록으로 지정됩니다. 상대 블록 또는 섬 위를 선택하세요.', result:'이 화면을 상대 화면이라고 생각해 보세요. 도착한 순간부터 5초 동안 어두워졌다가 회복됩니다.'},
    magnet:{where:'섬 위의 지지 블록에 자석을 사용하면 가까이에서 떨어지는 블록도 붙잡을 수 있어요.', result:'떨어지던 블록이 지지 블록에 붙었어요. M 연결점이 생기고 두 블록이 함께 움직입니다.'},
    weight:{where:'상대 다리에서 받침 밖으로 튀어나온 끝 블록의 빈 표면을 노리세요. 추를 붙인 쪽으로 무게중심이 바뀝니다.', result:'추가 붙은 블록의 전체 질량이 3배로 늘고 무게중심이 바뀝니다. 받침 바깥쪽을 무겁게 하면 다리의 균형을 깨뜨릴 수 있어요. 넓은 섬 위에 안정적으로 놓인 블록은 무거워져도 바로 무너지지 않습니다.'},
    mini:{where:'상대가 블록을 쌓는 위치에 작은 블록 3개를 떨어뜨려 보세요.', result:'미니블록이 평평한 받침 위에 장애물을 만들어요. 다음 일반 블록이 반듯하게 쌓이기 어려워지는 모습을 왼쪽과 비교하세요.'},
    ice:{where:'상대가 다리를 쌓는 위치에 얼음 받침을 놓으면 다음 블록의 쌓기를 방해할 수 있어요.', result:'① T 받침 투하 → ② 그 위로 일반 I 블록 투하 → ③ 결과 비교. 같은 조건에서 얼음 받침이 미끄러지면 위 블록도 받침과 쌓은 높이를 잃습니다.'},
    box:{where:'새 블록을 받을 가로 위치와 적용 대상을 선택하세요.', result:'상자가 도착하면 7가지 테트리스 모양 중 하나가 무작위로 나옵니다. 다시 실행하면 모양이 달라질 수 있어요.'}
  };
  $('cards').innerHTML=items.map((item,i)=>`<button type="button" class="card item-card" data-item="${item.id}" style="--tone:${item.tone};--accent:${item.accent}" aria-haspopup="dialog" aria-controls="item-demo" aria-label="${item.name} 사용 방법과 효과 체험하기"><span class="item-art"><span class="item-number">0${i+1}</span>${icons[item.id]}</span><span class="card-copy"><strong class="item-card-title">${item.name}</strong><span class="item-card-description">${item.desc}</span><span class="demo-link">사용 방법 · 직접 체험하기 →</span></span></button>`).join('');

  let selected=null, opener=null, board=null, frameId=0, previous=0, accumulator=0, used=false, elapsed=0, probe=false;
  let comparison=null, iceStage=0, magnet=null, hinge=null, weight=null, paused=false;
  // Keep examples repeatable while sharing the match's island sizes and grid.
  const practiceIslands=P.islandLayout([0,10,15],[340,384,340]);
  const leftCenter=(practiceIslands[0][0][0]+practiceIslands[0][1][0])/2;
  const practiceBoard=()=>P.createBoard(.65,practiceIslands);
  const aimX=()=>selected.id==='hinge'?138:74;
  function setPaused(value){
    paused=value;previous=0;accumulator=0;
    $('demo-pause').textContent=paused?'계속 보기 ▶':'일시정지 ⏸';
    $('demo-pause').setAttribute('aria-pressed',String(paused));
  }
  function drawPractice(scene,now){
    P.render(ctx,scene,now);
    ctx.save();
    if(scene.darkUntil<=now){
      for(const drop of scene.drops){
        const image=dropIcons[drop.id];
        if(image?.complete&&image.naturalWidth)ctx.drawImage(image,drop.x-15,drop.y-15,30,30);
      }
      for(const joint of scene.joints){
        const point=P.world(joint.a,joint.la);
        ctx.fillStyle=colors.panel;ctx.beginPath();ctx.arc(point.x,point.y,8,0,Math.PI*2);ctx.fill();
        ctx.fillStyle=joint.weld?colors.aqua:colors.amber;ctx.font='bold 11px sans-serif';ctx.textAlign='center';
        ctx.fillText(joint.weld?'M':'H',point.x,point.y+4);
      }
    }
    ctx.restore();
  }
  function drawComparison(now){
    const stacked=window.matchMedia('(max-width:600px)').matches;
    const width=stacked?500:1000,height=stacked?900:450;
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
    comparison.forEach((scene,i)=>{
      const left=stacked?0:i*500,top=stacked?i*450:0;
      ctx.save();ctx.beginPath();ctx.rect(left,top,500,450);ctx.clip();
      ctx.translate(left,top);
      ctx.save();drawPractice(scene,now);
      if(weight&&!used&&i===1){
        const target=weight.targets[1],cells=target.cells.map(c=>P.polygon(target,c).bounds);
        const l=Math.min(...cells.map(c=>c.l)),r=Math.max(...cells.map(c=>c.r)),t=Math.min(...cells.map(c=>c.t)),b=Math.max(...cells.map(c=>c.b));
        ctx.strokeStyle=colors.aqua;ctx.lineWidth=2;ctx.setLineDash([4,3]);ctx.strokeRect(l-3,t-3,r-l+6,b-t+6);ctx.setLineDash([]);
        ctx.font='bold 13px sans-serif';ctx.textAlign='center';ctx.fillStyle=colors.text;ctx.fillText('이 블록에 ×3',target.x,t-12);
      }
      ctx.restore();
      ctx.fillStyle=colors.panel;ctx.fillRect(0,0,500,57);
      ctx.fillStyle=colors.text;ctx.textAlign='center';ctx.font='bold 19px sans-serif';
      ctx.fillText(selected.id==='weight'?(i===0?'가중 없음 · 균형 유지':'끝 블록에 ×3 적용'):selected.id==='mini'?(i===0?'미니블록 없음':'미니블록 사용'):(i===0?'일반 T 블록 받침':'얼음 T 블록 받침'),250,24);
      ctx.font='13px sans-serif';ctx.fillText(selected.id==='weight'?'같은 다리 · 같은 받침 · 오른쪽에만 가중 아이템 사용':selected.id==='mini'?'같은 받침 · 같은 위치로 일반 O 블록 투하':'같은 위치 · 같은 I 블록 · 같은 낙하와 가로 속도',250,46);
      ctx.strokeStyle=colors.text;ctx.lineWidth=2;ctx.strokeRect(1,1,498,448);
      ctx.restore();
    });
  }
  function reset(){
    cancelAnimationFrame(frameId);
    board=practiceBoard();
    magnet=null;hinge=null;weight=null;setPaused(false);
    comparison=['ice','mini','weight'].includes(selected.id)?[practiceBoard(),board]:null;iceStage=0;
    canvas.classList.toggle('ice-comparison',!!comparison);
    canvas.width=comparison?1000:500;canvas.height=450;
    if(selected.id==='magnet'){
      // Leave an open gap beneath the falling block; the match physics handles the rescue.
      // Use the match's default cell size; keep the support's right edge by the gap.
      magnet={anchor:P.spawn(board,'I',106,329),falling:null,stage:'ready'};
    }else if(selected.id==='hinge'){
      hinge={anchor:P.spawn(board,'I',106,329),arm:null,stage:'ready',connectedAt:0};
    }else if(selected.id==='weight'){
      // Identical balanced bridges: changing only one end's mass tips the loaded bridge.
      const islands=P.islandLayout([0,10,15],[340,340,384]);
      comparison=[P.createBoard(.65,islands),P.createBoard(.65,islands)];board=comparison[1];
      weight={targets:comparison.map(scene=>{
        const edge=scene.islands[1][1][0],center=edge-6;
        P.spawn(scene,'I',center,329);P.spawn(scene,'O',center-33,292);
        const target=P.spawn(scene,'O',center+33,292);
        for(let i=0;i<240;i++)P.simulate(scene);
        return target;
      }),stage:'ready'};
    }else if(selected.id==='mini'){
      comparison.forEach(scene=>P.spawn(scene,'I',106,329));
    }else if(!comparison){P.spawn(board,'O',74,318);P.spawn(board,'O',118,318);}
    // Settle the example so attachment items have clear surfaces.
    if(!weight)for(let i=0;i<120;i++)P.simulate(board);
    if(selected.id==='mini')for(let i=0;i<120;i++)P.simulate(comparison[0]);
    if(hinge)hinge.arm=P.spawn(board,'I',204,329);
    used=false;elapsed=0;probe=false;previous=0;accumulator=0;
    $('demo-use').disabled=false;
    $('demo-use').textContent=weight?'오른쪽 예시의 끝 블록에 ×3 적용':magnet?'① 블록 낙하 시작 ↓':hinge?'경첩으로 두 블록 연결':selected.id==='mini'?'미니블록으로 쌓기 방해하기':'아이템 사용해 보기';
    $('demo-status').textContent=magnet?'① 낙하를 시작한 뒤 ② ‘자석으로 붙잡기’를 누르세요. 블록이 섬 사이로 떨어지는 동안 자석으로 연결해 보세요. 관찰하기 쉽도록 천천히 재생됩니다.':'준비 완료 · 아래의 ‘아이템 사용해 보기’를 눌러 효과를 확인하세요.';
    if(hinge)$('demo-status').textContent='두 블록 사이에 틈이 있고 아직 연결되지 않았어요. 경첩으로 이은 뒤 오른쪽 블록이 떨어지지 않고 매달려 회전하는 모습을 확인하세요.';
    if(selected.id==='mini')$('demo-status').textContent='양쪽은 같은 평평한 받침입니다. 오른쪽에만 미니블록 3개를 놓고, 같은 일반 블록을 떨어뜨려 쌓이는 모습을 비교합니다.';
    if(weight)$('demo-status').textContent='양쪽 다리는 중간섬 끝에 걸쳐 균형을 유지하고 있어요. 오른쪽 끝 블록에 게임과 같은 가중 아이템을 떨어뜨립니다. 질량과 무게중심이 바뀐 뒤의 움직임을 비교하세요.';
    if(comparison)drawComparison(performance.now());else drawPractice(board,performance.now());
    frameId=requestAnimationFrame(frame);
  }
  function use(){
    if(paused)setPaused(false);
    if(magnet){
      if(magnet.stage==='ready'){
        magnet.falling=P.spawn(board,'O',180,270);magnet.falling.vy=35;
        magnet.stage='falling';
        $('demo-use').textContent='② 자석으로 붙잡기';
        $('demo-status').textContent='블록이 아래로 떨어지고 있어요! 가까이에 있을 때 ‘자석으로 붙잡기’를 눌러 지지 블록과 연결하세요.';
      }else if(magnet.stage==='falling'){
        // Apply to the support surface so the item can reach it while the other body falls.
        P.apply(board,'magnet',{x:magnet.anchor.x+magnet.anchor.size*1.5,y:magnet.anchor.y-magnet.anchor.size/2-.5});
        magnet.stage='catching';used=true;$('demo-use').disabled=true;
        $('demo-status').textContent='자석 사용! 떨어지는 블록을 지지 블록으로 끌어당기고 있어요.';
      }
      return;
    }
    if(used)return;
    used=true;$('demo-use').disabled=true;
    if(weight){
      P.releaseItem(board,'weight',weight.targets[1].x,true);weight.stage='dropping';
      $('demo-status').textContent='오른쪽 끝 블록에 추를 떨어뜨립니다. 추가 붙으면 총질량이 3배로 늘어나 무거워진 쪽으로 기울어요.';
    }else if(selected.id==='mini'){
      P.apply(board,'mini',{x:106,y:180});iceStage=1;
      $('demo-status').textContent='① 오른쪽에 미니블록 3개 투하 · 작은 블록이 평평했던 받침을 울퉁불퉁하게 만들어요.';
    }else if(comparison){
      P.spawn(comparison[0],'T',leftCenter,80);
      P.apply(board,'ice',{x:leftCenter,y:80});
      iceStage=1;
      $('demo-status').textContent='① 받침 투하 · 같은 위치에 일반 T 블록과 얼음 T 블록을 떨어뜨립니다. 착지하면 그 위로 일반 I 블록이 자동으로 떨어집니다.';
    }else{
      P.apply(board,selected.id,{x:aimX(),y:hinge?316:80});
      if(hinge)hinge.stage='connecting';
      $('demo-status').textContent=hinge?'경첩이 두 블록을 잇고 있어요. H 연결점이 생긴 뒤 오른쪽 블록이 회전합니다.':guides[selected.id].result;
    }
  }
  function frame(now){
    if(!dialog.open)return;
    const dt=previous?Math.min((now-previous)/1000,.05):0;previous=now;
    if(!paused&&!(hinge?.stage==='ready')&&!(weight?.stage==='ready'))accumulator+=dt*(magnet ? .22 : 1);
    while(accumulator>=P.STEP){
      if(comparison)comparison.forEach(scene=>P.simulate(scene));else P.simulate(board);
      accumulator-=P.STEP;
      if(used)elapsed+=P.STEP;
      if(weight?.stage==='dropping'&&weight.targets[1].weight){weight.stage='tipping';weight.appliedAt=elapsed;}
      if(weight?.stage==='tipping'&&elapsed-weight.appliedAt>=1){
        weight.stage='shown';
        $('demo-status').textContent='결과 비교 · '+guides.weight.result+' 실제 게임과 같은 속도로 재생됩니다. ‘일시정지’로 움직임을 멈춰 비교할 수 있어요.';
      }
      if(selected.id==='mini'&&used&&iceStage===1&&elapsed>=2.5){
        comparison.forEach(scene=>P.spawn(scene,'O',106,170));iceStage=2;
        $('demo-status').textContent='② 같은 일반 O 블록 투하 · 왼쪽의 평평한 착지와 오른쪽 장애물 위의 착지를 비교해 보세요.';
      }
      if(selected.id==='mini'&&iceStage===2&&elapsed>=3.4){
        iceStage=3;setPaused(true);
        $('demo-status').textContent='③ 결과 비교 · '+guides.mini.result+' 결과를 볼 수 있도록 일시정지했어요. ‘계속 보기’로 이어 볼 수 있습니다.';
      }
      if(selected.id==='ice'&&used&&iceStage===1&&elapsed>=2.5){
        // Identical incoming motion isolates the effect of the support's friction.
        comparison.forEach(scene=>{const block=P.spawn(scene,'I',leftCenter-P.CELL,150);block.vx=38;});
        iceStage=2;
        $('demo-status').textContent='② 일반 블록 투하 · 두 받침 위에 같은 I 블록을 같은 가로 속도로 떨어뜨립니다. 얼음 쪽 받침이 밀려나는지 살펴보세요.';
      }
      if(selected.id==='ice'&&iceStage===2&&elapsed>=6.5){
        iceStage=3;setPaused(true);
        $('demo-status').textContent='③ 결과 비교 · 일반 받침 위에서는 높이를 유지하지만, 얼음 받침은 낮은 마찰로 밀려나 위 블록이 기울어집니다. 결과를 볼 수 있도록 멈췄어요. ‘계속 보기’로 이어 볼 수 있습니다. 정확히 수직으로 안정되게 놓으면 항상 미끄러지는 것은 아닙니다.';
      }
      if(used&&selected.id==='wheel'&&!probe&&elapsed>1.6){P.spawn(board,'O',80,160);probe=true;}
      if(magnet?.stage==='catching'&&board.joints.some(j=>(j.a===magnet.anchor&&j.b===magnet.falling)||(j.b===magnet.anchor&&j.a===magnet.falling))){
        magnet.stage='caught';magnet.caughtAt=elapsed;
        $('demo-status').textContent='연결 성공! '+guides.magnet.result;
      }
      if(magnet?.stage==='caught'&&!magnet.autoPaused&&elapsed-magnet.caughtAt>=.3){
        magnet.autoPaused=true;setPaused(true);
        $('demo-status').textContent='연결 성공! '+guides.magnet.result+' 화면 밖으로 이동하지 않도록 자동으로 멈췄어요. ‘계속 보기’와 ‘일시정지’로 움직임을 조절하세요.';
      }
      if(hinge?.stage==='connecting'&&board.joints.length){
        hinge.stage='connected';hinge.connectedAt=elapsed;
        $('demo-status').textContent=guides.hinge.result;
      }
      if(hinge?.stage==='connected'&&elapsed-hinge.connectedAt>=.7){
        hinge.stage='shown';setPaused(true);
        $('demo-status').textContent=guides.hinge.result+' 연결과 회전을 볼 수 있도록 멈췄어요. ‘계속 보기’로 이어 볼 수 있습니다.';
      }
      if(magnet&&((magnet.stage==='falling'&&magnet.falling.y>390)||(magnet.stage==='catching'&&!board.drops.length))){
        magnet.stage='missed';$('demo-use').disabled=true;
        $('demo-status').textContent='블록이 자석의 연결 범위를 벗어나 떨어졌어요. ‘처음부터 다시 보기’를 누르고 조금 더 일찍 자석을 사용해 보세요.';
      }
    }
    if(board.events.length){
      const event=board.events[board.events.length-1];board.events.length=0;
      if(!magnet&&!hinge&&!weight)$('demo-status').textContent=`${event} ${guides[selected.id].result}`;
    }
    if(comparison)drawComparison(now);else drawPractice(board,now);
    if(hinge){
      ctx.save();ctx.font='bold 13px sans-serif';ctx.textAlign='center';ctx.fillStyle=colors.text;
      ctx.fillText(hinge.stage==='ready'?'① 아직 연결되지 않은 두 블록':'② H 연결 유지 · 회전 가능',250,80);
      if(hinge.stage==='ready'){
        ctx.fillText('지지 블록',106,290);ctx.fillText('연결할 블록',204,290);
        ctx.strokeStyle=colors.aqua;ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(150,350);ctx.lineTo(160,350);ctx.stroke();
        ctx.fillText('틈',155,372);
      }
      ctx.restore();
    }
    if(magnet){
      ctx.save();ctx.font='bold 13px sans-serif';ctx.textAlign='center';ctx.fillStyle=colors.text;
      ctx.fillText('섬 위의 지지 블록',magnet.anchor.x,magnet.anchor.y-magnet.anchor.size/2-10);
      if(magnet.stage==='falling'){
        ctx.fillStyle=colors.aqua;ctx.fillText('↓ 떨어지는 블록',magnet.falling.x,magnet.falling.y-33);
      }else if(magnet.stage==='caught'){
        ctx.fillStyle=colors.aqua;ctx.fillText('자석으로 연결!',250,80);
      }
      ctx.restore();
    }
    if(!used&&!comparison&&!magnet&&!hinge){
      ctx.save();ctx.strokeStyle=colors.aqua;ctx.lineWidth=2;ctx.setLineDash([5,5]);
      const x=aimX();
      ctx.beginPath();ctx.moveTo(x,65);ctx.lineTo(x,280);ctx.stroke();
      ctx.setLineDash([]);ctx.fillStyle=colors.text;ctx.font='bold 13px sans-serif';ctx.textAlign='left';ctx.fillText('↓ 사용 위치',x+10,80);ctx.restore();
    }
    frameId=requestAnimationFrame(frame);
  }
  $('cards').addEventListener('click',event=>{
    const button=event.target.closest('[data-item]');if(!button)return;
    const item=items.find(item=>item.id===button.dataset.item);if(!item)return;
    opener=button;selected=item;
    $('demo-title').textContent=`${selected.name} 사용 예시`;
    $('demo-description').textContent=selected.desc;
    const steps=selected.id==='weight'?[
      '사용 목적: 상대 다리의 끝부분을 무겁게 만들어 균형을 깨뜨리고 연결을 방해합니다.',
      '‘오른쪽 예시의 끝 블록에 ×3 적용’을 누르세요. 게임과 같은 조준 위치·낙하 높이·재생 속도로 오른쪽에만 추를 떨어뜨립니다.',
      '실전에서는 아이템 키로 조준을 시작하고 이동키로 끝 블록 위에 위치를 맞추세요. 아래쪽 회전키로 상대 화면을 고른 뒤 같은 아이템 키로 사용합니다. 안정된 바닥 위에서는 효과가 잘 드러나지 않아요.'
    ]:selected.id==='hinge'?[
      '처음에는 틈을 사이에 둔 두 블록이 서로 연결되어 있지 않습니다.',
      '‘경첩으로 두 블록 연결’을 눌러 H 연결점을 만드세요.',
      '오른쪽 블록이 회전해도 연결이 유지됩니다. 경첩은 블록을 이어 주면서 회전을 허용합니다.'
    ]:selected.id==='mini'?[
      '왼쪽은 평평한 받침, 오른쪽은 미니블록을 놓을 받침입니다.',
      '‘미니블록으로 쌓기 방해하기’를 누르면 오른쪽에만 작은 블록 3개가 떨어집니다.',
      '양쪽에 같은 일반 블록이 떨어집니다. 미니블록이 다음 블록의 착지를 방해하는 모습을 비교하세요.'
    ]:selected.id==='magnet'?[
      '‘블록 낙하 시작’을 누르면 섬 옆의 블록이 아래로 떨어집니다.',
      '떨어지는 동안 ‘자석으로 붙잡기’를 눌러 섬 위의 지지 블록에 자석을 사용하세요.',
      'M 연결점과 낙하가 멈추는 모습을 확인하세요. 너무 늦었다면 ‘처음부터 다시 보기’로 재도전하세요.'
    ]:[
      '아래의 ‘아이템 사용해 보기’를 누르면 이 예시에서 효과를 체험할 수 있어요.',
      '실전에서는 아이템 키로 조준을 시작하고 좌우 이동키로 위치를 맞추세요. '+guides[selected.id].where,
      selected.id==='glasses'?'같은 아이템 키로 확정하세요. 선글라스는 항상 상대 화면에 적용됩니다.':'회전키로 내 화면·상대 화면을 고른 뒤 같은 아이템 키로 확정하세요. 한 컴퓨터 2인은 1P E / 2P 슬래시(/), 온라인은 시작 전에 선택한 방식의 아이템 키를 사용합니다.'
    ];
    $('demo-steps').replaceChildren(...steps.map(text=>{const li=document.createElement('li');li.textContent=text;return li;}));
    canvas.setAttribute('aria-label',`${selected.name} 적용 예시. ${guides[selected.id].result}`);
    dialog.showModal();document.body.classList.add('demo-open');reset();$('demo-use').focus();
  });
  $('demo-use').addEventListener('click',use);
  $('demo-pause').addEventListener('click',()=>setPaused(!paused));
  $('demo-reset').addEventListener('click',reset);
  $('demo-close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}});
  dialog.addEventListener('close',()=>{cancelAnimationFrame(frameId);document.body.classList.remove('demo-open');opener?.focus();});
  document.addEventListener('visibilitychange',()=>{previous=0;});
})();
