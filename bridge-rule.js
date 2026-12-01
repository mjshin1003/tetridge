'use strict';
// A bridge is a continuous chain of settled tetromino cells touching both flags.
globalThis.TetridgeBridge = (() => {
  const anchor=({x,y})=>[{x:x-10,y:y-25},{x:x+10,y:y-25},{x:x+10,y},{x:x-10,y}];
  const TOLERANCE = 1.5;
  function near(a,b) {
    for(const poly of [a,b]) for(let i=0;i<poly.length;i++) {
      const p=poly[i],q=poly[(i+1)%poly.length],dx=q.x-p.x,dy=q.y-p.y,length=Math.hypot(dx,dy);
      if(!length)continue;
      const nx=-dy/length,ny=dx/length;
      const ad=a.map(v=>v.x*nx+v.y*ny),bd=b.map(v=>v.x*nx+v.y*ny);
      const gap=Math.max(Math.min(...ad)-Math.max(...bd),Math.min(...bd)-Math.max(...ad));
      if(gap>TOLERANCE)return false;
    }
    return true;
  }
  function connection(board,physics) {
    const START=anchor(board.flags.start),GOAL=anchor(board.flags.goal);
    const blocks=board.blocks.filter(b=>physics.shapes[b.name] && b.y<450);
    const cells=blocks.map(b=>b.cells.filter(c=>!c.kind).map(c=>physics.polygon(b,c)));
    const touches=(a,b)=>a.some(p=>b.some(q=>near(p,q)));
    const parents=new Map(),queue=[];
    cells.forEach((polys,i)=>{if(touches(polys,[START])){parents.set(i,-1);queue.push(i);}});
    for(let head=0;head<queue.length;head++){
      const i=queue[head];
      if(touches(cells[i],[GOAL]))return {cells,parents,last:i,start:START,goal:GOAL};
      for(let j=0;j<cells.length;j++)if(!parents.has(j)&&touches(cells[i],cells[j])){parents.set(j,i);queue.push(j);}
    }
    return null;
  }
  function findPath(board,physics){
    const route=connection(board,physics);
    if(!route)return null;
    const cells=[];
    for(let i=route.last;i!==-1;i=route.parents.get(i))cells.push(...route.cells[i]);
    const getCenter=poly=>poly.reduce((point,vertex)=>({
      x:point.x+vertex.x/poly.length,y:point.y+vertex.y/poly.length
    }),{x:0,y:0});
    const queue=[route.start],parents=new Map([[route.start,null]]);
    for(let head=0;head<queue.length;head++){
      const poly=queue[head];
      if(near(poly,route.goal)){
        const path=[{...board.flags.goal}];
        for(let current=poly;current!==route.start;current=parents.get(current))path.push(getCenter(current));
        path.push({...board.flags.start});
        return path.reverse();
      }
      for(const cell of cells)if(!parents.has(cell)&&near(poly,cell)){
        parents.set(cell,poly);
        queue.push(cell);
      }
    }
    return null;
  }
  return {connected:(board,physics)=>Boolean(connection(board,physics)),findPath,near,anchor};
})();
