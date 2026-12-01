// Original eight-bar chiptune, synthesized locally without an audio download.
(() => {
  let context;
  let buffer;
  let source;
  const beat = 60 / 132;
  const melody = [
    [72, 76, 79, 76, 81, 79, 76, 74],
    [72, 76, 79, 84, 83, 79, 76, 0],
    [69, 72, 76, 79, 81, 79, 76, 72],
    [71, 74, 79, 74, 77, 76, 74, 0],
    [72, 76, 79, 84, 86, 84, 79, 76],
    [69, 72, 77, 81, 79, 77, 76, 72],
    [71, 74, 79, 83, 81, 79, 77, 74],
    [76, 79, 84, 79, 76, 74, 72, 0],
  ];
  const roots = [48, 48, 45, 43, 48, 41, 43, 48];

  function compose() {
    const rate = context.sampleRate;
    const result = context.createBuffer(1, Math.ceil(32 * beat * rate), rate);
    const samples = result.getChannelData(0);
    function note(midi, start, duration, volume, square) {
      if (!midi) return;
      const frequency = 440 * 2 ** ((midi - 69) / 12);
      const offset = Math.round(start * rate);
      const length = Math.floor(duration * rate);
      for (let i = 0; i < length && offset + i < samples.length; i++) {
        const t = i / rate;
        const phase = (t * frequency) % 1;
        const wave = square ? (phase < 0.5 ? 1 : -1) : 1 - 4 * Math.abs(phase - 0.5);
        const envelope = Math.min(1, t / 0.005, (duration - t) / 0.025);
        samples[offset + i] += wave * volume * envelope;
      }
    }
    for (let bar = 0; bar < 8; bar++) {
      melody[bar].forEach((pitch, step) => {
        note(pitch, (bar * 4 + step / 2) * beat, beat * 0.39, 0.055, true);
      });
      for (let step = 0; step < 8; step++) {
        const start = (bar * 4 + step / 2) * beat;
        note(roots[bar] + (step % 2 ? 7 : 0), start, beat * 0.38, 0.09, false);
        // Short pitched clicks on offbeats and a descending kick on beats.
        const offset = Math.round(start * rate);
        const duration = step % 2 ? 0.025 : 0.12;
        for (let i = 0; i < duration * rate && offset + i < samples.length; i++) {
          const t = i / rate;
          const phase = step % 2 ? 2 * Math.PI * 1800 * t
            : 2 * Math.PI * (55 * t + 65 * (1 - Math.exp(-30 * t)) / 30);
          samples[offset + i] += Math.sin(phase) * Math.exp(-t * (step % 2 ? 150 : 35))
            * (step % 2 ? 0.025 : 0.12) * Math.min(1, t / 0.002);
        }
      }
    }
    return result;
  }

  window.TetridgeMusic = {
    get playing() { return Boolean(source && context?.state === 'running'); },
    async start() {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) throw new Error('Web Audio unavailable');
      context ||= new AudioContext();
      context.onstatechange = () => {
        if (typeof updateSoundButton === 'function') updateSoundButton();
      };
      await context.resume();
      if (context.state !== 'running' || document.hidden) throw new Error('Audio paused');
      if (source) return;
      buffer ||= compose();
      source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(context.destination);
      source.start();
    },
    stop() {
      if (source) {
        source.stop();
        source.disconnect();
        source = null;
      }
      if (context?.state === 'running') context.suspend().catch(() => {});
    },
  };
})();
