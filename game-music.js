'use strict';
(() => {
  const audio = document.getElementById('game-music');
  const toggle = document.getElementById('music-toggle');
  const volume = document.getElementById('music-volume');
  const status = document.getElementById('music-status');
  const output = document.getElementById('music-volume-value');
  if (!audio || !toggle) return;
  const menu = toggle.dataset.musicMode === 'menu';
  const soundLabel = menu ? toggle.querySelector('.sound-label') : null;
  const storageKey = 'tetridge.music';
  let saved = null;
  try { saved = JSON.parse(globalThis.localStorage?.getItem(storageKey) || 'null'); } catch {}

  const onlineMatch = new URLSearchParams(location.search).get('mode')==='online' ||
    new URLSearchParams(location.search).has('room');
  // Avoid downloading the soundtrack over the match relay until explicitly enabled.
  let enabled = onlineMatch ? false : typeof saved?.enabled === 'boolean' ? saved.enabled : !menu;
  let active = true, interacted = !onlineMatch && saved?.enabled === true, failed = false, pending = null;
  audio.volume = typeof saved?.volume === 'number' && Number.isFinite(saved.volume)
    ? Math.max(0, Math.min(1, saved.volume)) : .25;
  if (volume) volume.value = String(Math.round(audio.volume * 100));

  function save() {
    try { globalThis.localStorage?.setItem(storageKey, JSON.stringify({enabled, volume: audio.volume})); } catch {}
  }

  const shouldPlay = () => enabled && active && interacted && !document.hidden && audio.volume > 0;
  function updateLabel() {
    const on = enabled && interacted && !failed && audio.volume > 0;
    if (soundLabel) soundLabel.textContent = on ? 'SOUND ON' : 'SOUND OFF';
    else toggle.textContent = on ? '음악 끄기' : '음악 켜기';
    toggle.setAttribute('aria-pressed', String(on));
    toggle.setAttribute('aria-label', on ? '배경음악 끄기' : '배경음악 켜기');
    toggle.title = failed ? '음악을 불러오지 못했어요. 눌러서 다시 시도하세요.'
      : on ? '배경음악 끄기' : '배경음악 켜기';
    if (output) output.value = `${Math.round(audio.volume * 100)}%`;
    if (volume) volume.setAttribute('aria-valuetext', `${Math.round(audio.volume * 100)}%`);
    if (status) status.textContent = failed ? '음악을 불러오지 못했어요. 음악 켜기로 다시 시도하세요.'
      : !interacted && enabled ? '클릭하거나 키를 누르면 재생돼요'
      : !enabled || audio.volume === 0 ? '음악 꺼짐'
      : !active || document.hidden ? '음악 일시 정지'
      : '8BIT · 150 BPM';
  }
  function sync() {
    updateLabel();
    if (!shouldPlay()) {
      audio.pause();
      return;
    }
    if (failed || pending || !audio.paused) return;
    pending = audio.play();
    if (!pending) return;
    pending.then(() => {
      if (!shouldPlay()) audio.pause();
    }).catch(error => {
      // A quick pause can cancel an in-flight play request without an audio failure.
      if (error.name === 'NotAllowedError') interacted = false;
      else if (error.name !== 'AbortError') failed = true;
      updateLabel();
    }).finally(() => {
      pending = null;
      if (!failed && shouldPlay() && audio.paused) sync();
    });
  }
  function interact(event) {
    if (interacted) return;
    if (menu && !enabled) return;
    if (event.target.closest?.('#music-controls, #music-toggle') || event.ctrlKey || event.metaKey || event.altKey) return;
    interacted = true;
    sync();
  }
  document.addEventListener('pointerdown', interact, {passive: true});
  document.addEventListener('keydown', interact);
  toggle.addEventListener('click', () => {
    enabled = !(enabled && interacted && !failed && audio.volume > 0);
    interacted = true;
    if (enabled && audio.volume === 0) {
      audio.volume = .25;
      if (volume) volume.value = '25';
    }
    if (failed) audio.load();
    failed = false;
    save();
    sync();
  });
  volume?.addEventListener('input', () => {
    audio.volume = Math.max(0, Math.min(1, Number(volume.value) / 100));
    interacted = true;
    save();
    sync();
  });
  audio.addEventListener('error', () => { failed = true; updateLabel(); });
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', () => audio.pause());
  window.addEventListener('pageshow', sync);
  globalThis.TetridgeMusic = {
    setPlaying(value) {
      if (active === Boolean(value)) return;
      active = Boolean(value);
      sync();
    }
  };
  sync();
})();
