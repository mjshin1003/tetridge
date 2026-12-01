// The guide uses the match's Planck gravity and one tile per world unit.
(() => {
  const physics = TetridgePhysics;
  const scenes = [];
  function island(column, width, top, bottom) {
    const left = 18 + column * physics.CELL;
    const right = left + width * physics.CELL;
    return [[left,top],[right,top],[right,bottom],[left,bottom]];
  }
  function makeScene(canvas, index) {
    const ctx = canvas.getContext('2d');
    let board, last, elapsed, held, path;
    function reset() {
      board = physics.createBoard(.65, [
        island(1,6,318,670), island(8,4,340,384), island(13,6,340,670)
      ]);
      const piece = (name,col,y) => physics.piece(name,40+col*physics.CELL,y);
      if (index === 0) {
        last = piece('T',1,194);
        last.angle = .22;
      } else {
        board.blocks.push(piece('T',0,274), piece('I',3,296),
          piece('I',10,318), piece('O',14,296), piece('O',16,296));
        last = piece('T',7,index === 1 ? 186 : 296);
      }
      board.blocks.push(last);
      elapsed = held = 0;
      path = null;
    }
    reset();
    function step() {
      if (elapsed > (index === 1 ? 2.8 : 4)) reset();
      for (let tick=0;tick<2;tick++) {
        physics.simulate(board,physics.STEP);
        elapsed += physics.STEP;
      }
      if (index !== 0) {
        // A falling piece cannot complete the route until it has landed.
        const connected = Math.abs(last.vy) < 2 && TetridgeBridge.connected(board,physics);
        held = connected ? held + 1/60 : 0;
        if (connected && !path) path = TetridgeBridge.findPath(board,physics);
        if (!connected) path = null;
      }
    }
    function draw() {
      // Crop the same board renderer used by the match around the playable islands.
      ctx.setTransform(1,0,0,1,-8,-132);
      physics.render(ctx,board,board.age);
      if (index === 2 && path) {
        ctx.strokeStyle = '#fff3ad';
        ctx.lineWidth = 3;
        ctx.beginPath();
        path.forEach(({x,y},i)=>i===0 ? ctx.moveTo(x,y) : ctx.lineTo(x,y));
        ctx.stroke();
        ctx.fillStyle = '#173548';
        ctx.fillRect(120,153,254,43);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 22px system-ui';
        ctx.textAlign = 'center';
        ctx.fillText(held >= .7 ? '0.7초 · 승리' : '연결 유지 중',247,180);
        ctx.fillStyle = '#62dda8';
        ctx.fillRect(120,191,254*Math.min(held/.7,1),5);
      }
    }
    return {draw,step};
  }
  document.querySelectorAll('.step canvas').forEach((canvas,index) => scenes.push(makeScene(canvas,index)));
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (let tick=0;tick<90;tick++) scenes.forEach(scene=>scene.step());
    scenes.forEach(scene=>scene.draw());
    window.addEventListener('load',()=>scenes.forEach(scene=>scene.draw()),{once:true});
    return;
  }
  let previous, remainder=0;
  function frame(now) {
    remainder += Math.min((now-(previous ?? now))/1000,0.1);
    previous=now;
    while (remainder >= 1/60) {
      scenes.forEach(scene=>scene.step());
      remainder -= 1/60;
    }
    scenes.forEach(scene=>scene.draw());
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
