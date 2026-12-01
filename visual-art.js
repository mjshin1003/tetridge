'use strict';
// One visual vocabulary for the match canvas and the item guide.
globalThis.TetridgeArt = (() => {
  const color = Object.freeze({
    bg:'#eff7f8', panel:'#ffffff', panelRaised:'#e6f1f2', line:'#bfd6dd',
    text:'#18394d', muted:'#587487', aqua:'#008f94', amber:'#ce8624',
    island:'#d78354', islandSide:'#bc6840', grass:'#39c978', ice:'#83dff4', box:'#8f68db'
  });
  const blocks = Object.freeze({I:'#35b7d5', O:'#e9b948', T:'#a37be8', L:'#ef914d', J:'#5f8fea', S:'#45bc83', Z:'#e66c84'});
  const assetBase='assets/kenney/';
  const landscape = 'background_fade_trees';
  const flags = Object.freeze({START:'flag_blue_a', GOAL:'flag_green_a'});
  const flagSize = 44;
  const flagPoleX = 10 / 64;
  const flagLabelX = 40 / 64;
  const flagLabelY = 27 / 64;
  const grassTiles = [
    ['top_left', 'top', 'top_right'],
    ['left', 'center', 'right'],
    ['bottom_left', 'bottom', 'bottom_right']
  ].map(row => row.map(name => `terrain_grass_block_${name}`));
  const grassAssets = grassTiles.flat();
  const terrainAssets = [landscape,...Object.values(flags),...grassAssets];
  const assets={};
  if(typeof Image!=='undefined'){
    const names=[...terrainAssets,'terrain_snow_block','weight','block_empty',
      ...Object.keys(blocks).map(name=>`block_${name}`)];
    for(const name of names){const img=new Image();img.src=`${assetBase}${name}.svg`;assets[name]=img;}
  }
  const loaded=name=>assets[name]?.complete&&assets[name].naturalWidth>0;
  const terrainAssetsSettled=()=>terrainAssets.every(name=>assets[name]?.complete ?? true);

  function rounded(ctx,x,y,w,h,r=3){ctx.beginPath();ctx.roundRect(x,y,w,h,r);}
  function cell(ctx,x,y,size,fill,{ice=false,kind='',name=''}={}) {
    const asset=kind==='weight'?'weight':ice?'terrain_snow_block':blocks[name]?`block_${name}`:'block_empty';
    if(loaded(asset)){ctx.drawImage(assets[asset],x,y,size,size);if(kind==='weight'){ctx.fillStyle=color.bg;ctx.font='bold 9px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('×3',x+size/2,y+size/2);}return;}
    const pad=Math.max(1,size*.055),left=x+pad,top=y+pad,edge=size-2*pad;
    rounded(ctx,x,y,size,size,Math.min(3,size*.12));ctx.fillStyle='#353541';ctx.fill();
    rounded(ctx,left,top,edge,edge,Math.min(3,edge*.12));ctx.fillStyle=fill;ctx.fill();
    ctx.fillStyle='#ffffff45';ctx.fillRect(left+2,top+2,Math.max(0,edge-4),Math.max(1,edge*.11));
    rounded(ctx,x+size*.19,y+size*.22,size*.62,size*.61,Math.min(2,size*.05));
    ctx.fillStyle='#26384d4a';ctx.fill();
    if(ice){ctx.strokeStyle='#ebfbff';ctx.lineWidth=1.4;ctx.beginPath();ctx.moveTo(left+5,top+edge-5);ctx.lineTo(left+edge-5,top+5);ctx.stroke();}
    if(kind==='weight'){ctx.fillStyle='#132338';ctx.font='bold 9px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('×3',x+size/2,y+size/2);}
  }
  function wheel(ctx,x,y,r,angle=0){
    ctx.fillStyle='#122132';ctx.strokeStyle=color.muted;ctx.lineWidth=2;
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();ctx.stroke();
    ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.strokeStyle=color.aqua;ctx.lineWidth=1.5;
    ctx.beginPath();ctx.moveTo(-r*.6,0);ctx.lineTo(r*.6,0);ctx.moveTo(0,-r*.6);ctx.lineTo(0,r*.6);ctx.stroke();ctx.restore();
    ctx.fillStyle=color.amber;ctx.beginPath();ctx.arc(x,y,Math.max(2,r*.2),0,Math.PI*2);ctx.fill();
  }
  function background(ctx){
    const width = 500, height = 450;
    ctx.save();
    if (loaded(landscape)) {
      ctx.drawImage(assets[landscape],0,0,width,height);
    } else {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0,0,width,height);
    }

    ctx.strokeStyle = '#31566a18';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for(let x=18;x<width;x+=22){ctx.moveTo(x,0);ctx.lineTo(x,height);}
    for(let y=10;y<height;y+=22){ctx.moveTo(0,y);ctx.lineTo(width,y);}
    ctx.stroke();
    ctx.restore();
  }
  function grassTile(row,col,rows,cols,closed){
    const tileRow = row === 0 ? 0 : closed && row === rows - 1 ? 2 : 1;
    const tileCol = col === 0 ? 0 : col === cols - 1 ? 2 : 1;
    return grassTiles[tileRow][tileCol];
  }
  function island(ctx,island){
    const l=island[0][0],t=island[0][1],r=island[1][0],bottom=Math.min(450,island[2][1]);
    const closed = island[2][1] <= 450;
    if(grassAssets.every(loaded)){
      const cols=Math.round((r-l)/22),rows=Math.ceil((bottom-t)/22);
      ctx.save();ctx.beginPath();ctx.rect(l,t,r-l,bottom-t);ctx.clip();
      for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
        const name = grassTile(row,col,rows,cols,closed);
        ctx.drawImage(assets[name],l+col*22,t+row*22,22,22);
      }
      ctx.restore();
      return;
    }
    ctx.fillStyle=color.islandSide;ctx.fillRect(l,t+8,r-l,bottom-t-8);
    ctx.fillStyle=color.island;ctx.fillRect(l,t,r-l,Math.min(33,bottom-t));
    ctx.fillStyle=color.grass;ctx.fillRect(l,t,r-l,5);
    ctx.strokeStyle='#353541';ctx.lineWidth=1.375;
    const inset = ctx.lineWidth / 2;
    const edgeBottom = closed ? bottom-inset : bottom;
    ctx.beginPath();
    ctx.moveTo(l+inset,edgeBottom);
    ctx.lineTo(l+inset,t+inset);
    ctx.lineTo(r-inset,t+inset);
    ctx.lineTo(r-inset,edgeBottom);
    if(closed) ctx.closePath();
    ctx.stroke();
    ctx.strokeStyle='#ffffff19';ctx.lineWidth=1;ctx.beginPath();
    for(let x=l+13;x<r-4;x+=17){ctx.moveTo(x,t+11);ctx.lineTo(x-7,Math.min(bottom-4,t+23));}
    ctx.stroke();
  }
  function flag(ctx,point,label){
    const left = point.x - flagSize * flagPoleX;
    const top = point.y - flagSize;
    const name = flags[label];
    ctx.save();
    if(loaded(name)) ctx.drawImage(assets[name],left,top,flagSize,flagSize);
    ctx.fillStyle = '#102634';
    ctx.font = '800 8px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label,left + flagSize * flagLabelX,top + flagSize * flagLabelY,30);
    ctx.restore();
  }
  const svgCell=(x,y,fill,size=25)=>`<image href="${assetBase}block_${Object.keys(blocks).find(name=>blocks[name]===fill)||'L'}.svg" x="${x}" y="${y}" width="${size}" height="${size}"/>`;
  function pieceSvg(coords,fill,size=25){return coords.map(([x,y])=>svgCell(10+x*size,10+y*size,fill,size)).join('');}
  function previewSvg(){
    const image=(name,x,y,size=22)=>`<image href="${assetBase}${name}.svg" x="${x}" y="${y}" width="${size}" height="${size}"/>`;
    const svgFlag = (label,x,y) => {
      const left = x - flagSize * flagPoleX;
      const top = y - flagSize;
      return `${image(flags[label],left,top,flagSize)}<text x="${left + flagSize * flagLabelX}" y="${top + flagSize * flagLabelY}" dominant-baseline="central" text-anchor="middle" fill="#102634" font-size="8" font-family="system-ui" font-weight="800">${label}</text>`;
    };
    const svgIsland=(x,y,cols,rows,closed=false)=>Array.from({length:rows},(_,row)=>
      Array.from({length:cols},(_,col)=>
        image(grassTile(row,col,rows,cols,closed),x+col*22,y+row*22)
      ).join('')
    ).join('');
    const tiles=[[0,1],[1,1],[2,1],[1,0]].map(([x,y])=>image('block_T',177+x*22,95+y*22)).join('');
    return `<svg viewBox="0 0 400 230" role="img" aria-label="게임과 같은 에셋의 섬, START·GOAL 깃발, T 블록">
      <rect width="400" height="230" fill="#fff"/>
      <image href="${assetBase}${landscape}.svg" width="400" height="230" preserveAspectRatio="none"/>
      ${svgIsland(0,164,5,3)}${svgIsland(154,186,4,2,true)}${svgIsland(290,164,5,3)}
      ${svgFlag('START',24,164)}${svgFlag('GOAL',352,164)}${tiles}
    </svg>`;
  }
  return {color,blocks,cell,wheel,background,island,flag,svgCell,pieceSvg,previewSvg,terrainAssetsSettled};
})();
