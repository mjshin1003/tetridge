'use strict';
globalThis.TetridgeItems = (() => {
  const art=globalThis.TetridgeArt, c=art.color;
  const svg = content => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 120" aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round">${content}</svg>`;
  // The vector tile remains visible when this SVG is loaded as a canvas image.
  const tile=(x,y,fill,size=27)=>
    `<rect x="${x+1}" y="${y+1}" width="${size-2}" height="${size-2}" rx="4" fill="${fill}"/>${art.svgCell(x,y,fill,size)}`;
  const asset=(name,x,y,size)=>`<image href="assets/kenney/${name}.svg" x="${x}" y="${y}" width="${size}" height="${size}"/>`;
  const icons = {
    hinge: svg(`${tile(19,45,art.blocks.J)}${tile(93,45,art.blocks.L)}<path d="M48 58h43" stroke="${c.amber}" stroke-width="5"/><circle cx="70" cy="58" r="10" fill="${c.panel}" stroke="${c.amber}" stroke-width="4"/><circle cx="70" cy="58" r="3" fill="${c.amber}"/>`),
    wheel: svg(`${tile(22,28,art.blocks.I)}<circle cx="88" cy="72" r="27" fill="${c.panel}" stroke="${c.muted}" stroke-width="5"/><circle cx="88" cy="72" r="15" stroke="${c.aqua}" stroke-width="3"/><path d="M73 72h30M88 57v30" stroke="${c.aqua}" stroke-width="3"/><circle cx="88" cy="72" r="4" fill="${c.amber}"/>`),
    glasses: svg(`<path d="M14 55h17m78 0h17M61 56h18" stroke="${c.box}" stroke-width="5"/><rect x="31" y="43" width="31" height="27" rx="5" fill="${c.panel}" stroke="${c.box}" stroke-width="4"/><rect x="78" y="43" width="31" height="27" rx="5" fill="${c.panel}" stroke="${c.box}" stroke-width="4"/><path d="M36 48l15 15m32-15 15 15" stroke="${c.box}" stroke-opacity=".55" stroke-width="2"/>`),
    magnet: svg(`<path d="M43 25v39a27 27 0 0 0 54 0V25" stroke="${art.blocks.Z}" stroke-width="19"/><path d="M43 23v20m54-20v20" stroke="${c.text}" stroke-width="19"/><path d="M63 55h14m-7-7v14" stroke="${c.aqua}" stroke-width="3"/>`),
    weight: svg(`${asset('weight',33,23,74)}<text x="70" y="88" text-anchor="middle" fill="${c.bg}" font-family="sans-serif" font-size="24" font-weight="800">×3</text>`),
    mini: svg(`${asset('block_T',23,59,27)}${asset('block_L',54,30,23)}${asset('block_S',87,68,27)}<path d="M24 28h12m-6-6v12m81-4h12m-6-6v12" stroke="${c.aqua}" stroke-width="2"/>`),
    ice: svg(`${asset('terrain_snow_block',57,19,27)}${asset('terrain_snow_block',30,46,27)}${asset('terrain_snow_block',57,46,27)}${asset('terrain_snow_block',84,46,27)}`),
    box: svg(`${asset('block_empty',41,27,58)}<rect x="52" y="38" width="36" height="36" rx="6" fill="${c.box}"/><text x="70" y="65" text-anchor="middle" fill="${c.bg}" font-family="sans-serif" font-size="28" font-weight="800">?</text>`)
  };
  const items = [
    {id:'hinge', name:'경첩', tag:'연결 · 회전', tone:'#fff0d8', accent:'#9a611d', desc:'두 블록을 연결해요. 연결점은 유지하면서 블록이 회전할 수 있어요.', effect:'두 블록이 경첩으로 이어졌어요. 흔들려도 연결점이 유지됩니다.'},
    {id:'wheel', name:'바퀴', tag:'방해 · 구르기', tone:'#e1f4f6', accent:'#087c82', desc:'선택한 블록 표면에 바퀴를 달아요. 다른 블록이 둥근 바퀴에 닿아 쉽게 미끄러져요.', effect:'선택한 표면에 바퀴가 붙었어요. 둥근 면으로 다른 블록과 접촉합니다.'},
    {id:'glasses', name:'선글라스', tag:'대결 · 시야 방해', tone:'#efe7ff', accent:'#7254ae', desc:'1대1 대결에서 상대 화면을 5초 동안 어둡게 만들어 시야를 방해해요.', effect:'상대의 시야를 5초 동안 가립니다. 시간이 지나면 회복됩니다.'},
    {id:'magnet', name:'자석', tag:'부착 · 고정', tone:'#e2f5e8', accent:'#36764f', desc:'가까운 두 블록을 끌어당겨 붙여요. 붙은 블록은 함께 움직여요.', effect:'두 블록을 끌어당겨 붙였어요. 이제 한 덩어리로 움직입니다.'},
    {id:'weight', name:'가중 아이템', tag:'방해 · 무게', tone:'#e7eff3', accent:'#4d6b80', desc:'추가 붙은 블록의 질량이 3배가 돼요. 부착 위치에 따라 그 블록의 무게중심이 바뀌어요.', effect:'추가 선택한 블록에 붙었어요. 그 블록의 질량이 3배로 늘고 무게중심이 바뀝니다.'},
    {id:'mini', name:'미니블록', tag:'방해 · 틈새', tone:'#fff0e4', accent:'#a35428', desc:'작은 테트리스 블록 3개를 떨어뜨려요. 나 또는 상대의 쌓기를 방해할 수 있어요.', effect:'미니블록 3개가 떨어집니다. 기존 블록 위에 쌓여 장애물이 됩니다.'},
    {id:'ice', name:'얼음 테트리스 블록', tag:'방해 · 미끄러짐', tone:'#e1f4fc', accent:'#337b9b', desc:'마찰력이 작은 얼음 블록이 나와요. 쉽게 미끄러져 쌓기가 어려워져요.', effect:'얼음 T 블록을 떨어뜨렸어요. 일반 블록보다 마찰이 작아 미끄러집니다.'},
    {id:'box', name:'랜덤상자 블록', tag:'랜덤 · 블록 획득', tone:'#fff0e4', accent:'#a35428', desc:'상자를 열면 7가지 테트리스 모양 중 한 가지 블록이 무작위로 나와요.', effect:'랜덤상자를 열었어요.'}
  ];
  return {icons,items};
})();
