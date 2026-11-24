export const stages = Object.freeze({
  idle: 'Ready',
  reading: 'Reading threads',
  planting: 'Planting a Bead',
  done: 'Bead planted',
  failed: 'Stopped: the run failed',
  cancelled: 'Stopped: the run was cancelled',
  timeout: 'Stopped: the run timed out',
});

export function isActive(state) {
  return state === 'reading' || state === 'planting';
}

export function createCue({ render, sound, after = setTimeout, clear = clearTimeout, timeout = 25_000 }) {
  let state = 'idle';
  let enabled = false;
  let speaking = false;
  let timer;
  let generation = 0;

  function sync() {
    if (enabled && !speaking && isActive(state)) sound.startWater();
    else sound.silence();
    render(state);
  }

  function finish(result) {
    if (!isActive(state)) return;
    clear(timer);
    state = result;
    sync();
    if (result === 'done' && enabled && !speaking) sound.drop();
  }

  sync();
  return {
    start() {
      if (isActive(state)) return;
      sound.silence();
      state = 'reading';
      const run = ++generation;
      timer = after(() => { if (run === generation) finish('timeout'); }, timeout);
      sync();
    },
    advance() {
      if (state !== 'reading') return;
      state = 'planting';
      sync();
      if (enabled && !speaking) sound.twig();
    },
    complete: () => finish('done'),
    fail: () => finish('failed'),
    cancel: () => finish('cancelled'),
    enable(value) { enabled = value; sync(); },
    speak(value) { speaking = value; sync(); },
  };
}

export function createBogSound() {
  let context;
  let water;
  const playing = new Set();

  function track(source, nodes) {
    playing.add(source);
    source.onended = () => {
      playing.delete(source);
      source.disconnect();
      for (const node of nodes) node.disconnect();
    };
  }

  function noise(seconds, loop, frequency, peak) {
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = loop ? 0.85 : 2;
    const envelope = context.createGain();
    source.connect(filter).connect(envelope).connect(context.destination);
    const now = context.currentTime;
    envelope.gain.setValueAtTime(0, now);
    if (loop) {
      // Gentle irregular pulses; the bed itself stays low and has no ticking beat.
      const level = context.createGain();
      envelope.disconnect();
      envelope.connect(level).connect(context.destination);
      const curve = new Float32Array(129);
      for (let i = 0; i < curve.length; i++) {
        const phase = i / (curve.length - 1) * Math.PI * 2;
        curve[i] = 1 + 0.26 * Math.sin(3 * phase) + 0.18 * Math.sin(7 * phase + 1);
      }
      const lfo = context.createOscillator();
      const shape = context.createWaveShaper();
      shape.curve = curve;
      lfo.frequency.value = 0.21;
      level.gain.value = 0;
      lfo.connect(shape).connect(level.gain);
      lfo.start();
      track(source, [filter, envelope, level, shape, lfo]);
      source.addEventListener('ended', () => lfo.stop());
      envelope.gain.linearRampToValueAtTime(peak, now + .15);
    } else {
      track(source, [filter, envelope]);
      envelope.gain.linearRampToValueAtTime(peak, now + .012);
      envelope.gain.exponentialRampToValueAtTime(.0001, now + seconds);
    }
    source.start();
    return source;
  }

  return {
    async unlock() {
      context ??= new AudioContext();
      await context.resume();
    },
    startWater() {
      if (context?.state === 'running' && !water) water = noise(3.7, true, 710, .039);
    },
    silence() {
      for (const source of playing) source.stop();
      playing.clear();
      water = undefined;
    },
    twig() {
      if (context?.state === 'running') noise(.2, false, 1600, .070);
    },
    drop() {
      if (context?.state !== 'running') return;
      const now = context.currentTime;
      const tone = context.createOscillator();
      const gain = context.createGain();
      tone.frequency.setValueAtTime(410, now);
      tone.frequency.exponentialRampToValueAtTime(215, now + .17);
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(.035, now + .011);
      gain.gain.exponentialRampToValueAtTime(.0001, now + .25);
      tone.connect(gain).connect(context.destination);
      track(tone, [gain]);
      tone.start(now);
      tone.stop(now + .26);
    },
  };
}
