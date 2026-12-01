'use strict';
// Each tetromino is one rigid body. Its cells are used only to find contact surfaces.
globalThis.TetridgePhysics = (() => {
  const CELL=22, TOP=340, LIMIT=76, STEP=1/120;
  // Planck adds a 0.01m polygon skin and allows 0.005m contact slop.
  // Inset both faces by half the remaining gap so rendered 22px cells touch.
  const CONTACT_INSET=.01-.005/2;
  const planckBoards=new WeakMap(),customBoards=new WeakSet();
  const terrainLayers=new WeakMap();
  const fixtureLayouts=new WeakMap();
  const shapes={I:[[0,0],[1,0],[2,0],[3,0]],O:[[0,0],[1,0],[0,1],[1,1]],T:[[1,0],[0,1],[1,1],[2,1]],L:[[0,0],[0,1],[0,2],[1,2]],J:[[0,0],[1,0],[2,0],[2,1]],S:[[1,0],[2,0],[0,1],[1,1]],Z:[[0,0],[1,0],[1,1],[2,1]]};
  const colors=globalThis.TetridgeArt.blocks;
  const islandWidths=[6,4,6];
  function islandLayout(columns=[0,10,15],tops=[TOP,TOP,TOP]) {
    return islandWidths.map((width,index)=>{
      const left=18+columns[index]*CELL,right=left+width*CELL;
      const top=TOP+Math.round((tops[index]-TOP)/CELL)*CELL;
      const bottom=index===1?top+2*CELL:TOP%CELL+30*CELL;
      return [[left,top],[right,top],[right,bottom],[left,bottom]];
    });
  }
  function randomLayout() {
    // Align all island edges with the same 22px grid used by falling blocks.
    const left=18,gridY=TOP%CELL,widthCells=islandWidths,gapCells=1;
    const randomInt=(min,max)=>min+Math.floor(Math.random()*(max-min+1));
    const boardCells=Math.floor((482-left)/CELL);
    const free=boardCells-widthCells.reduce((sum,width)=>sum+width,0)-2*gapCells;
    const cuts=[randomInt(0,free),randomInt(0,free),randomInt(0,free)].sort((a,b)=>a-b);
    const highestTop = LIMIT + 8 * CELL;
    const lowestTop = 450 - 3 * CELL;
    const minRow = Math.ceil((highestTop - gridY) / CELL);
    const maxRow = Math.floor((lowestTop - gridY) / CELL);
    const tops=widthCells.map(()=>gridY+randomInt(minRow,maxRow)*CELL),columns=[];
    let column=cuts[0];
    for(let i=0;i<3;i++){
      columns.push(column);
      if(i<2)column+=widthCells[i]+gapCells+cuts[i+1]-cuts[i];
    }
    return islandLayout(columns,tops);
  }
  const cross=(a,b)=>a.x*b.y-a.y*b.x;
  const rotate=(p,a)=>{
    const quarter=Math.round(a/(Math.PI/2)),exact=Math.abs(a-quarter*Math.PI/2)<1e-10;
    const c=exact?[1,0,-1,0][((quarter%4)+4)%4]:Math.cos(a),s=exact?[0,1,0,-1][((quarter%4)+4)%4]:Math.sin(a);
    return{x:p.x*c-p.y*s,y:p.x*s+p.y*c};
  };
  const world=(b,p)=>{const r=rotate(p,b.angle);return{x:b.x+r.x,y:b.y+r.y}};
  const local=(b,p)=>rotate({x:p.x-b.x,y:p.y-b.y},-b.angle);
  function body(cells,size=CELL,color=colors.S,name='') {
    const x=cells.reduce((s,p)=>s+p[0]+size/2,0)/cells.length,y=cells.reduce((s,p)=>s+p[1]+size/2,0)/cells.length;
    const offsets=cells.map(p=>({x:p[0]+size/2-x,y:p[1]+size/2-y}));
    const inertia=offsets.reduce((s,p)=>s+p.x*p.x+p.y*p.y+size*size/6,0);
    return{x,y,angle:0,vx:0,vy:0,spin:0,cells:offsets,size,color,name,mass:cells.length,inverseMass:1/cells.length,inertia,inverseInertia:1/inertia,friction:.65,ice:false,wheels:false,weight:false};
  }
  function piece(name,x,y,size=CELL,color=colors[name]) {return body(shapes[name].map(p=>[x+p[0]*size,y+p[1]*size]),size,color,name)}
  function createBoard(friction=.65,islands=randomLayout()) {
    const islandPolygons=islands.map(island=>{const points=island.map(([x,y])=>({x,y}));points.bounds=bounds(points);return points;});
    const flags={start:{x:islands[0][0][0]+20,y:islands[0][0][1]},goal:{x:islands[2][1][0]-20,y:islands[2][0][1]}};
    return{blocks:[],islands,islandPolygons,flags,friction,mode:null,darkUntil:0,age:0,joints:[],drops:[],events:[]};
  }
  function setFriction(board,value) {
    if(!Number.isFinite(value))return;
    board.friction=Math.max(0,Math.min(1,value));
    for(const b of board.blocks)b.friction=board.friction*(b.ice?.012/.65:1);
    wake(board);
  }

  const ground={x:0,y:0,angle:0,vx:0,vy:0,spin:0,inverseMass:0,inverseInertia:0,friction:.7};
  function bounds(points) {let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;for(const p of points){l=Math.min(l,p.x);r=Math.max(r,p.x);t=Math.min(t,p.y);b=Math.max(b,p.y);}return{l,r,t,b};}
  const overlaps=(a,b)=>a.r>b.l&&b.r>a.l&&a.b>b.t&&b.b>a.t;
  function polygon(b,c) {
    let points;
    if(c.kind==='wheel'){
      const center=world(b,c),r=c.radius;
      points=Array.from({length:16},(_,i)=>({x:center.x+r*Math.cos(i*Math.PI/8),y:center.y+r*Math.sin(i*Math.PI/8)}));
      points.circle={...center,r};points.bounds={l:center.x-r,r:center.x+r,t:center.y-r,b:center.y+r};
    }else{const size=c.size||b.size;points=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>world(b,{x:c.x+x*size/2,y:c.y+y*size/2}));points.bounds=bounds(points);}
    return points;
  }
  function placementPolygons(block) {
    const polys=block.cells.map(cell=>polygon(block,cell));
    // Resting stacks drift by hundredths of a pixel in the solver. Preserve real
    // slopes/motion, but do not let that drift close an otherwise exact grid slot.
    if(block.size!==CELL||block.ice||block.wheels||block.weight||
      block.cells.some(cell=>cell.kind)||Math.hypot(block.vx??0,block.vy??0)>.25||Math.abs(block.spin??0)>.001)return polys;
    const snap=(value,origin)=>origin+Math.round((value-origin)/CELL)*CELL;
    const aligned=polys.map(poly=>poly.map(p=>({x:snap(p.x,18),y:snap(p.y,TOP)})));
    if(polys.some((poly,i)=>poly.some((p,j)=>Math.abs(p.x-aligned[i][j].x)>.12||Math.abs(p.y-aligned[i][j].y)>.12)))return polys;
    for(const poly of aligned)poly.bounds=bounds(poly);
    return aligned;
  }
  function sweepDown(polys,obstacles,distance) {
    let travel=distance,hit=false;
    for(const a of polys)for(const b of obstacles){
      if(Math.min(a.bounds.r,b.bounds.r)-Math.max(a.bounds.l,b.bounds.l)<=1e-6||
        b.bounds.b<=a.bounds.t||b.bounds.t>a.bounds.b+travel)continue;
      let enter=-Infinity,exit=Infinity,apart=false;
      for(const poly of [a,b]){
        for(let i=0;i<(poly.length===4?2:poly.length);i++){
          const p=poly[i],q=poly[(i+1)%poly.length],length=Math.hypot(q.x-p.x,q.y-p.y);
          const nx=-(q.y-p.y)/length,ny=(q.x-p.x)/length;
          let amin=Infinity,amax=-Infinity,bmin=Infinity,bmax=-Infinity;
          for(const p of a){const d=p.x*nx+p.y*ny;amin=Math.min(amin,d);amax=Math.max(amax,d);}
          for(const p of b){const d=p.x*nx+p.y*ny;bmin=Math.min(bmin,d);bmax=Math.max(bmax,d);}
          if(Math.abs(ny)<1e-10){
            if(Math.min(amax,bmax)-Math.max(amin,bmin)<=1e-6){apart=true;break;}
          }else{
            const first=(bmin-amax)/ny,last=(bmax-amin)/ny;
            enter=Math.max(enter,Math.min(first,last));exit=Math.min(exit,Math.max(first,last));
            if(enter>=exit-1e-8){apart=true;break;}
          }
        }
        if(apart)break;
      }
      if(!apart&&exit>1e-8&&enter<=travel&&enter>=-1e-6){travel=Math.max(0,enter);hit=true;}
    }
    return {distance:travel,hit};
  }
  function clip(subject,boundary) {
    let points=subject;
    for(let i=0;i<boundary.length&&points.length;i++){
      const a=boundary[i],b=boundary[(i+1)%boundary.length],dist=p=>(b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x),input=points;points=[];
      for(let j=0;j<input.length;j++){
        const p=input[j],q=input[(j+1)%input.length],d=dist(p),e=dist(q);
        if(d>=0)points.push(p);
        if((d>=0)!==(e>=0)){const t=d/(d-e);points.push({x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t});}
      }
    }return points;
  }
  function contact(a,b) {
    if(!overlaps(a.bounds||bounds(a),b.bounds||bounds(b)))return null;
    if(a.circle&&b.circle){
      const dx=b.circle.x-a.circle.x,dy=b.circle.y-a.circle.y,d=Math.hypot(dx,dy),depth=a.circle.r+b.circle.r-d;if(depth<=0)return null;
      const normal=d?{x:dx/d,y:dy/d}:{x:0,y:1};
      return{depth,normal,friction:.02,points:[{x:a.circle.x+normal.x*(a.circle.r-depth/2),y:a.circle.y+normal.y*(a.circle.r-depth/2)}]};
    }
    if(a.circle||b.circle){
      const swapped=!a.circle,circle=swapped?b.circle:a.circle,poly=swapped?a:b;
      let closest=null,distance=Infinity,inside=true;
      for(let i=0;i<poly.length;i++){
        const p=poly[i],q=poly[(i+1)%poly.length],ex=q.x-p.x,ey=q.y-p.y;
        if(ex*(circle.y-p.y)-ey*(circle.x-p.x)<0)inside=false;
        const t=Math.max(0,Math.min(1,((circle.x-p.x)*ex+(circle.y-p.y)*ey)/(ex*ex+ey*ey))),point={x:p.x+t*ex,y:p.y+t*ey},d=Math.hypot(point.x-circle.x,point.y-circle.y);
        if(d<distance){distance=d;closest=point;}
      }
      if(!inside&&distance>=circle.r)return null;
      const sign=inside?-1:1,n=distance>1e-8?{x:sign*(closest.x-circle.x)/distance,y:sign*(closest.y-circle.y)/distance}:{x:0,y:1};
      return{depth:inside?circle.r+distance:circle.r-distance,normal:swapped?{x:-n.x,y:-n.y}:n,friction:.02,points:[closest]};
    }
    let depth=Infinity,normal;
    // Rectangles have only two distinct separating axes, including rotated cells.
    for(const poly of [a,b])for(let i=0;i<2;i++){
      const p=poly[i],q=poly[(i+1)%poly.length],length=Math.hypot(q.x-p.x,q.y-p.y),axis={x:-(q.y-p.y)/length,y:(q.x-p.x)/length};
      let amin=Infinity,amax=-Infinity,bmin=Infinity,bmax=-Infinity;
      for(const p of a){const d=p.x*axis.x+p.y*axis.y;amin=Math.min(amin,d);amax=Math.max(amax,d);}
      for(const p of b){const d=p.x*axis.x+p.y*axis.y;bmin=Math.min(bmin,d);bmax=Math.max(bmax,d);}
      const overlap=Math.min(amax,bmax)-Math.max(amin,bmin);
      if(overlap<=0)return null;if(overlap<depth){depth=overlap;normal=axis;}
    }
    const center=p=>p.reduce((s,q)=>({x:s.x+q.x/p.length,y:s.y+q.y/p.length}),{x:0,y:0}),ac=center(a),bc=center(b);
    if((bc.x-ac.x)*normal.x+(bc.y-ac.y)*normal.y<0)normal={x:-normal.x,y:-normal.y};
    const points=clip(a,b);if(!points.length)return null;
    const tangent={x:-normal.y,y:normal.x},sorted=points.sort((p,q)=>(p.x-q.x)*tangent.x+(p.y-q.y)*tangent.y);
    // Two ends of the contact surface prevent a flat landing from receiving one large artificial torque.
    return{depth,normal,points:[sorted[0],sorted[sorted.length-1]]};
  }
  function impulse(b,p,j) {b.vx+=j.x*b.inverseMass;b.vy+=j.y*b.inverseMass;b.spin+=cross({x:p.x-b.x,y:p.y-b.y},j)*b.inverseInertia;}
  function resolve(a,b,c) {
    const n=c.normal,m=a.inverseMass+b.inverseMass;
    for(const p of c.points){
      const ra={x:p.x-a.x,y:p.y-a.y},rb={x:p.x-b.x,y:p.y-b.y};
      const velocity=()=>({x:b.vx-b.spin*rb.y-a.vx+a.spin*ra.y,y:b.vy+b.spin*rb.x-a.vy-a.spin*ra.x});
      const v=velocity(),speed=v.x*n.x+v.y*n.y,den=m+cross(ra,n)**2*a.inverseInertia+cross(rb,n)**2*b.inverseInertia;
      if(speed>=0)continue;
      const amount=-(1+(speed< -65?.08:0))*speed/den;
      impulse(a,p,{x:-n.x*amount,y:-n.y*amount});impulse(b,p,{x:n.x*amount,y:n.y*amount});
      const t={x:-n.y,y:n.x},after=velocity(),td=m+cross(ra,t)**2*a.inverseInertia+cross(rb,t)**2*b.inverseInertia;
      const friction=Math.min(c.friction??Infinity,Math.sqrt(a.friction*b.friction)),j=Math.max(-amount*friction,Math.min(amount*friction,-(after.x*t.x+after.y*t.y)/td));
      impulse(a,p,{x:-t.x*j,y:-t.y*j});impulse(b,p,{x:t.x*j,y:t.y*j});
    }
    const correction=Math.max(0,c.depth-.015)*.35/m;
    a.x-=n.x*correction*a.inverseMass;a.y-=n.y*correction*a.inverseMass;b.x+=n.x*correction*b.inverseMass;b.y+=n.y*correction*b.inverseMass;
  }
  function addJoint(board,a,b,point,weld=false) {board.joints.push({a,b,la:local(a,point),lb:local(b,point),weld,angle:b.angle-a.angle});}
  function solveJoint(j,dt) {
    const {a,b}=j,pa=world(a,j.la),pb=world(b,j.lb),ra={x:pa.x-a.x,y:pa.y-a.y},rb={x:pb.x-b.x,y:pb.y-b.y};
    const m=a.inverseMass+b.inverseMass,kx=m+ra.y*ra.y*a.inverseInertia+rb.y*rb.y*b.inverseInertia,ky=m+ra.x*ra.x*a.inverseInertia+rb.x*rb.x*b.inverseInertia,kxy=-ra.x*ra.y*a.inverseInertia-rb.x*rb.y*b.inverseInertia,det=kx*ky-kxy*kxy;
    const vx=b.vx-b.spin*rb.y-a.vx+a.spin*ra.y+(pb.x-pa.x)*.14/dt,vy=b.vy+b.spin*rb.x-a.vy-a.spin*ra.x+(pb.y-pa.y)*.14/dt;
    const force={x:(-ky*vx+kxy*vy)/det,y:(kxy*vx-kx*vy)/det};
    impulse(a,pa,{x:-force.x,y:-force.y});impulse(b,pb,force);
    if(j.weld){const k=a.inverseInertia+b.inverseInertia,spin=-(b.spin-a.spin+(b.angle-a.angle-j.angle)*.12/dt)/k;a.spin-=spin*a.inverseInertia;b.spin+=spin*b.inverseInertia;}
  }
  function planckReady(board) {
    return globalThis.planck&&!customBoards.has(board)&&!board.joints.length&&
      board.blocks.every(b=>b.size===CELL&&b.cells.every(c=>!c.kind));
  }
  function createPlanckBoard(board) {
    const world=new planck.World({gravity:planck.Vec2(0,430/CELL)}),islandFixtures=[];
    for(const island of board.islandPolygons){
      const box=island.bounds,body=world.createBody();
      islandFixtures.push(body.createFixture(new planck.Box((box.r-box.l)/(2*CELL)-CONTACT_INSET,(box.b-box.t)/(2*CELL)-CONTACT_INSET,planck.Vec2((box.l+box.r)/(2*CELL),(box.t+box.b)/(2*CELL))),{friction:board.friction,restitution:.02}));
    }
    const state={world,bodies:new Map(),islandFixtures,friction:board.friction};
    planckBoards.set(board,state);return state;
  }
  function fixtureRectangles(block) {
    if(fixtureLayouts.has(block.cells))return fixtureLayouts.get(block.cells);
    const rows=[];
    for(const cell of [...block.cells].sort((a,b)=>a.y-b.y||a.x-b.x)){
      const previous=rows.at(-1);
      if(previous&&Math.abs(previous.y-cell.y)<1e-8&&Math.abs(previous.right-(cell.x-CELL/2))<1e-8)previous.right=cell.x+CELL/2;
      else rows.push({left:cell.x-CELL/2,right:cell.x+CELL/2,y:cell.y});
    }
    const rectangles=[];
    for(const row of rows){
      const above=rectangles.find(rect=>Math.abs(rect.left-row.left)<1e-8&&Math.abs(rect.right-row.right)<1e-8&&Math.abs(rect.bottom-(row.y-CELL/2))<1e-8);
      if(above)above.bottom=row.y+CELL/2;
      else rectangles.push({left:row.left,right:row.right,top:row.y-CELL/2,bottom:row.y+CELL/2});
    }
    fixtureLayouts.set(block.cells,rectangles);
    return rectangles;
  }
  function simulatePlanck(board,dt) {
    const state=planckBoards.get(board)||createPlanckBoard(board);
    let frictionChanged=false;
    if(state.friction!==board.friction){for(const fixture of state.islandFixtures)fixture.setFriction(board.friction);state.friction=board.friction;frictionChanged=true;}
    const present=new Set(board.blocks);
    for(const [block,entry] of state.bodies)if(!present.has(block)){state.world.destroyBody(entry.body);state.bodies.delete(block);}
    for(const block of board.blocks){
      let entry=state.bodies.get(block);
      if(!entry){
        const body=state.world.createDynamicBody({position:planck.Vec2(block.x/CELL,block.y/CELL),angle:block.angle,linearDamping:.06,angularDamping:.16});
        body.setLinearVelocity(planck.Vec2(block.vx/CELL,block.vy/CELL));body.setAngularVelocity(block.spin);
        // Merge adjoining cells so their internal fixture seams cannot snag a
        // neighbouring body. This also cuts the number of collision fixtures.
        const fixtures=fixtureRectangles(block).map(r=>body.createFixture(new planck.Box((r.right-r.left)/(2*CELL)-CONTACT_INSET,(r.bottom-r.top)/(2*CELL)-CONTACT_INSET,planck.Vec2((r.left+r.right)/(2*CELL),(r.top+r.bottom)/(2*CELL))),{density:1,friction:block.friction,restitution:.02}));
        entry={body,fixtures,friction:block.friction};state.bodies.set(block,entry);
      }else if(entry.friction!==block.friction){
        for(const fixture of entry.fixtures)fixture.setFriction(block.friction);
        entry.friction=block.friction;entry.body.setAwake(true);frictionChanged=true;
      }
    }
    if(frictionChanged)for(let contact=state.world.getContactList();contact;contact=contact.getNext())contact.resetFriction();
    state.world.step(dt,10,8);
    for(const [block,{body}] of state.bodies){
      const position=body.getPosition(),velocity=body.getLinearVelocity();
      block.x=position.x*CELL;block.y=position.y*CELL;block.angle=body.getAngle();
      block.vx=velocity.x*CELL;block.vy=velocity.y*CELL;block.spin=body.getAngularVelocity();
    }
  }
  function simulate(board,dt=STEP) {
    stepDrops(board,dt);
    board.age+=dt;
    // Keep a board on the original solver once an item changes its body or adds a joint.
    if(board.joints.length||board.blocks.some(b=>b.size!==CELL||b.cells.some(c=>c.kind)))customBoards.add(board);
    if(planckReady(board)){
      try{simulatePlanck(board,dt);board.physicsEngine='Planck.js';return;}
      catch(error){
        // The optional pilot must not stop a match if the library fails at runtime.
        console.warn('Planck.js simulation failed; using the original solver for this board.',error);
        customBoards.add(board);
      }
    }
    if(planckBoards.has(board))planckBoards.delete(board);
    board.physicsEngine='custom';simulateCustom(board,dt);
  }
  function simulateCustom(board,dt) {
    const islandPolygons=board.islandPolygons;
    const active=board.blocks.filter(b=>b.y<600&&b.x> -100&&b.x<600);
    const floor={...ground,friction:board.friction??ground.friction};
    for(const b of active){b.vy+=430*dt;b.vx*=Math.exp(-.06*dt);b.spin*=Math.exp(-.16*dt);b.x+=b.vx*dt;b.y+=b.vy*dt;b.angle+=b.spin*dt;}
    for(let pass=0;pass<8;pass++){
      const geometry=active.map(b=>{const cells=b.cells.map(c=>polygon(b,c));return{cells,bounds:bounds(cells.flat())};});
      for(let i=0;i<active.length;i++)for(const cell of geometry[i].cells){
        for(const island of islandPolygons){const hit=contact(cell,island);if(hit)resolve(active[i],floor,hit);}
      }
      for(let i=0;i<active.length;i++)for(let k=i+1;k<active.length;k++){
        const a=active[i],b=active[k];if(!overlaps(geometry[i].bounds,geometry[k].bounds))continue;
        for(const ca of geometry[i].cells)for(const cb of geometry[k].cells){const hit=contact(ca,cb);if(hit)resolve(a,b,hit);}
      }
      board.joints.forEach(j=>solveJoint(j,dt));
    }
  }
  function wake(board){const state=planckBoards.get(board);if(state)for(const {body} of state.bodies.values())body.setAwake(true);}
  function aim(board,x,y) {
    let hit=null;
    for(const b of board.blocks){if(b.y>500)continue;for(const c of b.cells){
      const poly=polygon(b,c),ys=[];let normal={x:0,y:-1};
      if(poly.circle){const cc=poly.circle,dx=x-cc.x;if(Math.abs(dx)<=cc.r){const half=Math.sqrt(cc.r*cc.r-dx*dx);ys.push(cc.y-half,cc.y+half);normal={x:dx/cc.r,y:-half/cc.r};}}
      else for(let i=0;i<poly.length;i++){const p=poly[i],q=poly[(i+1)%poly.length];if(x>=Math.min(p.x,q.x)&&x<=Math.max(p.x,q.x)&&Math.abs(p.x-q.x)>.00001){const yy=p.y+(q.y-p.y)*(x-p.x)/(q.x-p.x);if(!ys.length||yy<Math.min(...ys)){const length=Math.hypot(q.x-p.x,q.y-p.y);normal={x:(q.y-p.y)/length,y:-(q.x-p.x)/length};}ys.push(yy);}}
      if(ys.length){const top=Math.min(...ys),bottom=Math.max(...ys);if(bottom>=y){const yy=Math.max(y,top);if(!hit||yy<hit.y)hit={body:b,x,y:yy,normal};}}
    }}return hit;
  }
  function nearestPair(board,a,at={x:a.x,y:a.y}) {
    let best=null;
    for(const b of board.blocks){if(a===b||b.y>500)continue;
      for(const ca of a.cells)for(const cb of b.cells){const pa=world(a,ca),pb=world(b,cb),distance=Math.hypot(pa.x-pb.x,pa.y-pb.y)-(a.size+b.size)/2;
        const point={x:(pa.x+pb.x)/2,y:(pa.y+pb.y)/2},score=distance+Math.hypot(point.x-at.x,point.y-at.y)*.65;
        if(!best||score<best.score)best={body:b,distance,score,point,pa,pb};
      }
    }return best&&best.distance<70?best:null;
  }
  function spawn(board,name,x,y,size=CELL,color=colors[name]) {
    const p=piece(name,0,0,size,color);p.x=x;p.y=y;p.friction=board.friction??.65;
    // Place the whole shape above occupied cells so release never starts inside another piece.
    let top=Infinity;const halfWidth=Math.max(...p.cells.map(c=>Math.abs(c.x)))+size/2;
    for(const b of board.blocks)for(const c of b.cells){const poly=polygon(b,c),box=poly.bounds;if(box.r>x-halfWidth&&box.l<x+halfWidth&&box.b>=y-40)top=Math.min(top,box.t);}
    const bottom=Math.max(...p.cells.map(c=>c.y))+size/2;
    if(top<Infinity)p.y=Math.min(y,top-bottom-4);
    board.blocks.push(p);wake(board);return p;
  }
  function apply(board,id,position={x:250,y:75},opponentItem=false) {
    wake(board);board.mode=id;
    if(id==='ice'){const p=spawn(board,'T',position.x,position.y,CELL,globalThis.TetridgeArt.color.ice);p.ice=true;p.friction=(board.friction??.65)*.012/.65;return p;}
    if(id==='mini'){return ['T','L','S'].map((name,i)=>{
      const block=spawn(board,name,position.x+(i-1)*17,position.y-i*20,10);
      block.opponentItem=opponentItem;
      return block;
    });}
    const target=aim(board,position.x,position.y);
    const surface=target?aim({blocks:[target.body]},position.x,0):null;
    board.drops.push({id,x:position.x,y:surface?Math.min(position.y,surface.y-12):position.y,vy:0,age:0,opponentItem});return null;
  }
  function itemAim(x) {
    const first=18+CELL/2,last=first+20*CELL;
    return Math.max(first,Math.min(last,first+Math.round((x-first)/CELL)*CELL));
  }
  function releaseItem(board,id,x,opponentItem=false) {
    return apply(board,id,{x:itemAim(x),y:60},opponentItem);
  }
  function addPart(board,a,part,mass,velocity,partInertia) {
    const oldMass=a.mass,oldInertia=a.inertia,total=oldMass+mass,offset={x:part.x*mass/total,y:part.y*mass/total};
    const shift=rotate(offset,a.angle),newOffset={x:part.x-offset.x,y:part.y-offset.y},r=rotate(newOffset,a.angle);
    const inertia=oldInertia+oldMass*(offset.x**2+offset.y**2)+partInertia+mass*(newOffset.x**2+newOffset.y**2);
    const angular=oldInertia*a.spin+cross({x:-shift.x,y:-shift.y},{x:oldMass*a.vx,y:oldMass*a.vy})+cross(r,{x:mass*velocity.x,y:mass*velocity.y});
    a.vx=(oldMass*a.vx+mass*velocity.x)/total;a.vy=(oldMass*a.vy+mass*velocity.y)/total;
    a.spin=angular/inertia;a.x+=shift.x;a.y+=shift.y;
    for(const c of a.cells){c.x-=offset.x;c.y-=offset.y;}
    part.x=newOffset.x;part.y=newOffset.y;a.cells.push(part);
    for(const j of board.joints){if(j.a===a){j.la.x-=offset.x;j.la.y-=offset.y;}if(j.b===a){j.lb.x-=offset.x;j.lb.y-=offset.y;}}
    a.mass=total;a.inverseMass=1/total;a.inertia=inertia;a.inverseInertia=1/inertia;wake(board);
  }
  function clearAttachment(board,a,part) {
    const shape=polygon(a,part);
    for(const b of board.blocks){for(const c of b.cells){const hit=contact(shape,polygon(b,c));if(hit&&hit.depth>.03)return false;}}
    for(const island of board.islandPolygons){const hit=contact(shape,island);if(hit&&hit.depth>.03)return false;}
    return true;
  }
  function attach(board,drop,hit) {
    const a=hit.body,id=drop.id;let label='';
    if(id==='hinge'||id==='magnet'){
      const pair=nearestPair(board,a,hit);if(!pair){board.events.push('근처에 연결할 두 번째 블록이 없어요. 두 블록이 가까운 곳을 골라 주세요.');return;}
      if(id==='hinge'&&pair.distance>18){board.events.push('경첩은 서로 맞닿거나 가까운 두 블록에 사용하세요. 떨어진 블록에는 자석을 사용할 수 있어요.');return;}
      const existing=board.joints.find(j=>(j.a===a&&j.b===pair.body)||(j.b===a&&j.a===pair.body));
      if(existing){existing.weld=id==='magnet';existing.angle=existing.b.angle-existing.a.angle;}
      else {
        addJoint(board,a,pair.body,pair.point,id==='magnet');
        if(id==='magnet'&&pair.distance>2){
          const j=board.joints[board.joints.length-1],length=Math.hypot(pair.pb.x-pair.pa.x,pair.pb.y-pair.pa.y),nx=(pair.pb.x-pair.pa.x)/length,ny=(pair.pb.y-pair.pa.y)/length;
          j.la=local(a,{x:pair.pa.x+nx*a.size/2,y:pair.pa.y+ny*a.size/2});j.lb=local(pair.body,{x:pair.pb.x-nx*pair.body.size/2,y:pair.pb.y-ny*pair.body.size/2});
        }
      }
      label=id==='hinge'?'경첩 연결 · 회전 가능':'자석 부착 · 회전 고정';
    }
    if(id==='weight'){
      const normal=hit.normal||{x:0,y:-1},size=16;
      const normalLocal=rotate(normal,-a.angle);
      const offset=(size/2)*(Math.abs(normalLocal.x)+Math.abs(normalLocal.y))+.15;
      const center=local(a,{x:hit.x+normal.x*offset,y:hit.y+normal.y*offset});
      const part={...center,size,kind:'weight',color:'#8da6bb'};
      if(!clearAttachment(board,a,part)){board.events.push('추를 놓을 공간이 부족해요. 블록의 빈 표면을 골라 주세요.');return;}
      const addedMass=a.mass*2;
      addPart(board,a,part,addedMass,{x:0,y:drop.vy},addedMass*size*size/6);
      a.weight=true;a.weightScale=(a.weightScale||1)*3;label='추가 한 덩어리로 부착됐어요. 총질량 ×3 · 무게중심 변경';
    }
    if(id==='wheel'){
      const normal=hit.normal||{x:0,y:-1},radius=8,center=local(a,{x:hit.x+normal.x*(radius+.1),y:hit.y+normal.y*(radius+.1)}),part={...center,kind:'wheel',radius};
      if(!clearAttachment(board,a,part)){board.events.push('바퀴를 놓을 공간이 부족해요. 다른 블록과 겹치지 않는 표면을 골라 주세요.');return;}
      const addedMass=.2,r=rotate(center,a.angle);
      addPart(board,a,part,addedMass,{x:a.vx-a.spin*r.y,y:a.vy+a.spin*r.x},addedMass*radius*radius/2);
      a.wheels=true;label='선택한 표면에 바퀴 부착 · 둥근 면으로 접촉';
    }
    wake(board);board.events.push(label);
  }
  function openBox(board,drop,y) {
    const names=Object.keys(shapes),name=names[Math.floor(Math.random()*names.length)];
    const block=spawn(board,name,drop.x,y);
    block.opponentItem=drop.opponentItem;
    board.events.push(`상자에서 ${name} 블록이 나왔어요.`);
  }
  function stepDrops(board,dt) {
    const keep=[];
    for(const d of board.drops){d.age+=dt;const old=d.y;d.vy+=430*dt;d.y+=d.vy*dt;
      const hit=aim(board,d.x,old-1);
      if(hit&&d.y>=hit.y){
        if(d.id==='glasses'){board.darkUntil=performance.now()+5000;board.events.push('선택한 상대 위치에 선글라스 도착 · 시야 방해 5초');}
        else if(d.id==='box')openBox(board,d,hit.y-55);
        else attach(board,d,hit);
      }else if(board.islands.some(island=>d.x>=island[0][0]&&d.x<=island[1][0]&&old<=island[0][1]&&d.y>=island[0][1])){
        if(d.id==='glasses'){board.darkUntil=performance.now()+5000;board.events.push('선글라스 도착 · 시야 방해 5초');}
        else if(d.id==='box')openBox(board,d,old-55);
        else board.events.push('아이템이 섬에 닿았어요. 블록이 있는 위치에 떨어뜨려 주세요.');
      }else if(d.y>470)board.events.push('아이템이 섬 사이로 떨어졌어요. 블록 위의 위치를 골라 주세요.');
      else keep.push(d);
    }board.drops=keep;
  }
  function drawTerrain(ctx,board) {
    const art=globalThis.TetridgeArt;
    art.background(ctx);
    board.islands.forEach(island=>art.island(ctx,island));
    art.flag(ctx,board.flags.start,'START');
    art.flag(ctx,board.flags.goal,'GOAL');
  }
  function renderTerrain(ctx,board) {
    let layer=terrainLayers.get(board.flags);
    if(!layer){
      if(!globalThis.TetridgeArt.terrainAssetsSettled()){
        drawTerrain(ctx,board);
        return;
      }
      layer=document.createElement('canvas');
      layer.width=500;
      layer.height=450;
      drawTerrain(layer.getContext('2d'),board);
      terrainLayers.set(board.flags,layer);
    }
    ctx.drawImage(layer,0,0);
  }
  function drawBlock(ctx,b,pose=b){
    const art=globalThis.TetridgeArt;
    if(pose.y>550)return;
    ctx.save();ctx.translate(pose.x,pose.y);ctx.rotate(pose.angle);
    for(const cell of b.cells){
      if(cell.kind==='wheel'){art.wheel(ctx,cell.x,cell.y,cell.radius,pose.x/cell.radius);continue;}
      const size=cell.size||b.size;art.cell(ctx,cell.x-size/2,cell.y-size/2,size,cell.color||b.color,{ice:b.ice&&!cell.kind,kind:cell.kind,name:b.name});
    }
    ctx.restore();
    if(b.weight&&pose.y<500){
      ctx.save();ctx.font='bold 16px sans-serif';ctx.textAlign='center';ctx.lineWidth=4;ctx.strokeStyle=art.color.panel;
      const label=`×${b.weightScale||3}`;
      ctx.strokeText(label,pose.x,pose.y+5);ctx.fillStyle=art.color.text;ctx.fillText(label,pose.x,pose.y+5);
      ctx.restore();
    }
  }
  const originalPose=block=>block;
  function render(ctx,board,now,blockOpacity=1,pose=originalPose) {
    const art=globalThis.TetridgeArt;
    renderTerrain(ctx,board);
    ctx.save();ctx.globalAlpha*=blockOpacity;
    if(blockOpacity>0)for(const block of board.blocks)drawBlock(ctx,block,pose(block,now));
    if(blockOpacity>0)for(const j of board.joints){if(j.b.ballast)continue;
      const a=pose(j.a,now),b=pose(j.b,now),p=world(a,j.la),q=world(b,j.lb);
      ctx.strokeStyle=j.weld?art.color.aqua:art.color.amber;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.lineTo(b.x,b.y);ctx.stroke();ctx.beginPath();ctx.arc(p.x,p.y,6,0,Math.PI*2);ctx.fillStyle=art.color.panel;ctx.fill();ctx.stroke();}
    ctx.restore();
    if(board.darkUntil>now){ctx.fillStyle='#050a15ed';ctx.fillRect(0,0,500,450);ctx.fillStyle=art.color.box;ctx.textAlign='center';ctx.font='bold 24px system-ui';ctx.fillText('시야 방해 중',250,204);ctx.font='15px system-ui';ctx.fillText(`${Math.ceil((board.darkUntil-now)/1000)}초 후 시야 회복`,250,236);}
  }
  return{createBoard,islandLayout,randomLayout,piece,simulate,apply,itemAim,releaseItem,drawBlock,render,shapes,CELL,LIMIT,STEP,polygon,placementPolygons,sweepDown,contact,world,aim,nearestPair,spawn,wake,setFriction};
})();
