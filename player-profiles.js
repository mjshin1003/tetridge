'use strict';
globalThis.TetridgeProfiles = (() => {
  const key='tetridge.profiles';
  // Keep the original IDs and defaults so existing saved profiles still work.
  const palette=[
    ['green','초록'],['pink','분홍'],['purple','보라'],
    ['red','빨강'],['blue','파랑'],['orange','주황'],['yellow','노랑'],
    ['black','검정'],['white','하양'],['brown','갈색'],['cyan','하늘'],
    ['lime','라임'],['maroon','적갈'],['rose','장미'],['banana','바나나'],
    ['gray','회색'],['tan','황갈'],['coral','산호']
  ];
  const avatars=palette.map(([id])=>id);
  const avatarUrl=(avatar,pose='front')=>`assets/kenney/character_${avatar}_${pose}.svg`;

  function fillAvatarSelect(select){
    select.textContent='';
    for(const [id,label] of palette){
      const option=document.createElement('option');
      option.value=id;
      option.textContent=label;
      select.append(option);
    }
  }

  function normalize(value,index){
    return {
      name:typeof value?.name==='string' ? [...value.name.replace(/[\u0000-\u001f]/g,'').trim()].slice(0,20).join('') : '',
      avatar:avatars.includes(value?.avatar) ? value.avatar : avatars[index]
    };
  }
  function read(){
    let saved;
    try{saved=JSON.parse(localStorage.getItem(key));}catch{}
    return [0,1].map(index=>normalize(saved?.[index],index));
  }
  function save(profiles){
    try{localStorage.setItem(key,JSON.stringify(profiles));return true;}
    catch{return false;}
  }
  return {avatars,avatarUrl,fillAvatarSelect,normalize,read,save};
})();
