const dialog = document.querySelector('.dialog');
const dialogText = dialog.querySelector('p');
const bridge = document.querySelector('.bridge');
let dialogTimer;
let bridgeClicks = 0;

const matchPicker = document.getElementById('match-picker');
const profileEditor = document.getElementById('profile-editor');
const menuProfileForm = document.getElementById('menu-profile-form');
const menuAvatar = document.getElementById('menu-avatar');
const profileStatus = document.getElementById('menu-profile-status');
const profiles = globalThis.TetridgeProfiles;
const profileFields = [...menuProfileForm.querySelectorAll('fieldset')].map(fieldset => ({
  name:fieldset.querySelector('input'),
  avatar:fieldset.querySelector('select'),
  preview:fieldset.querySelector('img')
}));

window.addEventListener('pageshow', () => {
  if(profiles)menuAvatar.src = profiles.avatarUrl(profiles.read()[0].avatar);
});
document.getElementById('open-match-picker').addEventListener('click', () => matchPicker.showModal());
document.getElementById('open-profile-editor').addEventListener('click', () => {
  if(!profiles){
    showDialog('프로필 설정을 불러오지 못했습니다. 새로고침한 뒤 다시 시도해 주세요.');
    return;
  }
  profiles.read().forEach((profile,index) => {
    const fields=profileFields[index];
    fields.name.value=profile.name;
    fields.avatar.value=profile.avatar;
    fields.preview.src=profiles.avatarUrl(profile.avatar);
  });
  profileStatus.textContent='';
  profileEditor.showModal();
});
profileFields.forEach(({avatar,preview}) => {
  profiles?.fillAvatarSelect(avatar);
  avatar.addEventListener('change', () => { preview.src=profiles.avatarUrl(avatar.value); });
});
menuProfileForm.addEventListener('submit', event => {
  event.preventDefault();
  const choices=profileFields.map(({name,avatar},index) =>
    profiles.normalize({name:name.value,avatar:avatar.value},index));
  if(!profiles.save(choices)){
    profileStatus.textContent='이 브라우저에 프로필을 저장하지 못했습니다.';
    return;
  }
  menuAvatar.src=profiles.avatarUrl(choices[0].avatar);
  profileEditor.close();
  showDialog('프로필을 저장했습니다.');
});

function showDialog(message) {
  window.clearTimeout(dialogTimer);
  dialogText.textContent = message;
  dialog.classList.add('is-visible');
  dialog.setAttribute('aria-hidden', 'false');
  dialogTimer = window.setTimeout(hideDialog, 4200);
}

function hideDialog() {
  dialog.classList.remove('is-visible');
  dialog.setAttribute('aria-hidden', 'true');
}

document.querySelectorAll('.action-button').forEach((button) => {
  button.addEventListener('click', () => showDialog(button.dataset.message));
});
document.querySelector('.dialog-close').addEventListener('click', hideDialog);

function pressBridge(block, impactPoint = null) {
  if (!block || bridgeClicks >= 5) return;
  bridgeClicks += 1;
  if (bridgeClicks !== 5) return;
  if (!window.planck || !window.TetridgeCollapse) {
    bridgeClicks = 4;
    showDialog('물리 엔진을 불러오지 못했습니다. 페이지를 새로고침해 주세요.');
    return;
  }
  bridge.classList.add('is-collapsing');
  bridge.setAttribute('aria-label', '무너진 다리');
  startBridgeCollapse(block, impactPoint);
}

function bridgePointFromClick(event) {
  const bounds = bridge.querySelector('.bridge-blocks').getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom) return null;
  return {
    x: (event.clientX - bounds.left) * 264 / bounds.width,
    y: (event.clientY - bounds.top) * 88 / bounds.height,
  };
}

bridge.addEventListener('click', (event) => {
  pressBridge(event.target.closest('.bridge-block'), bridgePointFromClick(event));
});
bridge.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    const block = event.target.closest('.bridge-block');
    if (!block) return;
    event.preventDefault();
    pressBridge(block);
  }
});

function readBridgeBlock(group) {
  const squares = [...group.querySelectorAll('rect, image')].map((rect) => ({
    x: Number(rect.getAttribute('x')) + 11,
    y: Number(rect.getAttribute('y')) + 11,
  }));
  const x = squares.reduce((sum, square) => sum + square.x, 0) / squares.length;
  const y = squares.reduce((sum, square) => sum + square.y, 0) / squares.length;
  return { x, y, angle: 0, size: 22, cells: squares.map(square => ({x:square.x-x,y:square.y-y})) };
}

function startBridgeCollapse(selectedGroup, impactPoint) {
  const bridgeBounds = bridge.getBoundingClientRect();
  const pixelsPerSvgUnit = bridgeBounds.width / 264;
  const islands = [...bridge.closest('.scene').querySelectorAll('.island')].map(element => {
    const bounds = element.getBoundingClientRect();
    return {
      left:(bounds.left-bridgeBounds.left)/pixelsPerSvgUnit,
      top:(bounds.top-bridgeBounds.top)/pixelsPerSvgUnit,
      right:(bounds.right-bridgeBounds.left)/pixelsPerSvgUnit,
      bottom:(bounds.bottom-bridgeBounds.top)/pixelsPerSvgUnit
    };
  });
  const groups = [...bridge.querySelectorAll('.bridge-block')];
  const blocks = groups.map(readBridgeBlock);
  const collapse = TetridgeCollapse.create(islands, blocks, groups.indexOf(selectedGroup), impactPoint);
  const {x,y} = collapse.origin;
  bridge.querySelector('.bridge-burst').setAttribute('transform', `translate(${x} ${y})`);

  let previousTime;
  let elapsed = 0;
  function animate(time) {
    if (previousTime === undefined) previousTime = time;
    elapsed = Math.min(8000,elapsed+Math.min(time-previousTime,50));
    previousTime = time;
    collapse.advance(elapsed);
    collapse.pieces.forEach((piece,index) => {
      const group=groups[index],start=blocks[index],angle=piece.angle*180/Math.PI;
      group.setAttribute('transform',
        `translate(${piece.x.toFixed(2)} ${piece.y.toFixed(2)}) rotate(${angle.toFixed(2)}) translate(${-start.x} ${-start.y})`);
      if (piece.y > 390) group.style.visibility = 'hidden';
    });
    if (elapsed < 8000) window.requestAnimationFrame(animate);
  }
  window.requestAnimationFrame(animate);
}
