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

  function sync(fadeSeconds) {
    if (enabled && !speaking && isActive(state)) sound.startWater(state);
    else sound.silence(fadeSeconds);
    render(state);
  }

  function finish(result) {
    if (!isActive(state)) return;
    clear(timer);
    state = result;
    sync(1.5);
    if (!enabled || speaking) return;
    if (result === 'done') sound.drop?.();
    else if (result === 'failed') sound.fail?.();
    else if (result === 'cancelled') sound.cancel?.();
  }

  sync();
  return {
    start() {
      if (isActive(state)) return;
      sound.silence();
      state = 'reading';
      const run = ++generation;
      if (Number.isFinite(timeout) && timeout > 0) {
        timer = after(() => { if (run === generation) finish('timeout'); }, timeout);
      }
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

// Pure just-intonation D major pentatonic overtones (D3..A4): any overlapping
// swells lock into warm, natural consonance without harsh beating or melody loops.
const VERDANT_RATIOS = Object.freeze([1, 3 / 2, 5 / 3, 2, 9 / 4, 5 / 2, 3]);
const VERDANT_ROOT_HZ = 146.832; // D3
const AMBIENCE_GAIN = 0.44; // Keeps background ambience genuinely quiet beneath cues and voice.
const DEFAULT_VOLUME = 0.6; // Maps to ~1.0 calibrated gain via perceptual taper, leaving headroom up to 1.0.

function volumeToGain(level) {
  const clamped = Math.max(0, Math.min(1, Number(level) || 0));
  return clamped <= 0 ? 0 : Math.pow(clamped, 1.6) * 2.25;
}

export function createBogSound({
  createContext = () => new AudioContext(),
  random = Math.random,
  after = setTimeout,
  clear = clearTimeout,
} = {}) {
  let context;
  let outputGain;
  let volumeLevel = DEFAULT_VOLUME;
  let activeBus;
  let activeMode = 'reading';
  let growthStarted = false;
  let waterSession = 0;
  const playing = new Set();
  const fadingBuses = new Set();
  const timers = new Set();

  const rand = (min, max) => min + random() * (max - min);
  const logRand = (min, max) => min * Math.pow(max / min, random());
  const expGap = (mean, min, max) => {
    const sample = -mean * Math.log(Math.max(1e-6, 1 - random()));
    return Math.min(max, Math.max(min, sample));
  };

  function ensureOutput() {
    if (!outputGain) {
      outputGain = context.createGain();
      outputGain.gain.value = volumeToGain(volumeLevel);
      outputGain.connect(context.destination);
    }
    return outputGain;
  }

  function track(source, nodes, endTime = Infinity, bus = null) {
    const entry = { source, endTime, bus };
    playing.add(entry);
    source.onended = () => {
      playing.delete(entry);
      source.disconnect();
      for (const node of nodes) node.disconnect();
    };
  }

  function schedule(fn, delayMs, session) {
    const id = after(() => {
      timers.delete(id);
      if (session !== waterSession) return;
      // Keep the loop alive across transient browser tab suspension instead of stalling.
      if (context?.state !== 'running') {
        schedule(fn, 500, session);
        return;
      }
      fn();
    }, delayMs);
    timers.add(id);
  }

  function createMossySpace() {
    const now = context.currentTime;
    const out = ensureOutput();
    const input = context.createGain();
    const master = context.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(AMBIENCE_GAIN, now + 0.4);

    const nodes = [input, master];
    const feedbacks = [];

    if (typeof context.createDelay === 'function') {
      const dry = context.createGain();
      dry.gain.value = 0.78;
      input.connect(dry).connect(master);
      nodes.push(dry);

      const wet = context.createGain();
      wet.gain.value = 0.42;
      input.connect(wet);
      nodes.push(wet);

      // Mutually prime short reflection taps with warm moss lowpass damping.
      const taps = [
        { time: 0.043, cutoff: 1450, fb: 0.26, pan: -0.56 },
        { time: 0.071, cutoff: 1150, fb: 0.29, pan: 0.14 },
        { time: 0.113, cutoff: 880, fb: 0.23, pan: 0.56 },
      ];
      for (const tap of taps) {
        const delay = context.createDelay(0.25);
        delay.delayTime.value = tap.time;
        const damp = context.createBiquadFilter();
        damp.type = 'lowpass';
        damp.frequency.value = tap.cutoff;
        damp.Q.value = 0.6;
        const fb = context.createGain();
        fb.gain.value = tap.fb;

        wet.connect(delay);
        delay.connect(damp);
        damp.connect(fb).connect(delay);
        nodes.push(delay, damp, fb);
        feedbacks.push(fb);

        if (typeof context.createStereoPanner === 'function') {
          const panner = context.createStereoPanner();
          panner.pan.value = tap.pan;
          damp.connect(panner).connect(master);
          nodes.push(panner);
        } else {
          damp.connect(master);
        }
      }
    } else {
      input.connect(master);
    }

    master.connect(out);

    let tornDown = false;
    return {
      input,
      master,
      fadeOut(duration = 0.04) {
        if (tornDown) return;
        const t = context.currentTime;
        const span = Math.max(0.03, duration);
        for (const fb of feedbacks) {
          fb.gain.cancelScheduledValues(t);
          if (span <= 0.1) {
            fb.gain.setValueAtTime(0, t);
          } else {
            fb.gain.setValueAtTime(Math.max(0, fb.gain.value), t);
            fb.gain.linearRampToValueAtTime(0, t + span * 0.65);
          }
        }
        master.gain.cancelScheduledValues(t);
        const startVal = Math.max(0.0001, master.gain.value);
        master.gain.setValueAtTime(startVal, t);
        if (span <= 0.1) {
          master.gain.linearRampToValueAtTime(0, t + span);
        } else {
          master.gain.exponentialRampToValueAtTime(0.0005, t + span * 0.88);
          master.gain.linearRampToValueAtTime(0, t + span);
        }
      },
      disconnect() {
        if (tornDown) return;
        tornDown = true;
        fadingBuses.delete(this);
        for (const node of nodes) node.disconnect();
      },
    };
  }

  function connectVoice(node, panAmount, destination) {
    const target = destination || ensureOutput();
    if (typeof context.createStereoPanner === 'function') {
      const panner = context.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, panAmount));
      node.connect(panner).connect(target);
      return [panner];
    }
    node.connect(target);
    return [];
  }

  function playDroplet(startTime, {
    freq,
    duration,
    rise,
    pan = rand(-0.6, 0.6),
    gainScale = 1,
    allowEcho = true,
    destination = activeBus?.input,
  } = {}) {
    // Minnaert bubble resonance: two-stage cavity hold then accelerating upward chirp.
    const t0 = Math.max(context.currentTime + 0.004, startTime);
    let f0 = freq;
    let dur = duration;
    let chirp = rise;
    if (f0 === undefined) {
      const roll = random();
      if (roll < 0.16) {
        // Deep hollow bog-pool bloop.
        f0 = logRand(250, 440);
        dur = rand(0.064, 0.108);
        chirp = rand(1.24, 1.48);
      } else if (roll < 0.7) {
        // Clear moss/stone droplet.
        f0 = logRand(460, 1080);
        dur = rand(0.036, 0.068);
        chirp = rand(1.38, 1.78);
      } else {
        // Delicate fern-tip dewdrop.
        f0 = logRand(1100, 2100);
        dur = rand(0.022, 0.042);
        chirp = rand(1.48, 1.92);
      }
    } else {
      dur ??= Math.min(0.095, Math.max(0.02, (0.018 + (760 / f0) * 0.022) * rand(0.85, 1.25)));
      chirp ??= rand(1.32, 1.78);
    }

    const attack = Math.min(0.0042, dur * 0.12);
    const peak = rand(0.055, 0.115) * Math.pow(650 / f0, 0.42) * gainScale;

    const osc = context.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0, t0);
    osc.frequency.exponentialRampToValueAtTime(f0 * (1 + (chirp - 1) * 0.14), t0 + dur * 0.16);
    osc.frequency.exponentialRampToValueAtTime(f0 * chirp, t0 + dur * 0.88);

    const env = context.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0002, t0 + dur * 0.94);
    env.gain.linearRampToValueAtTime(0, t0 + dur);

    const stopAt = t0 + dur + 0.012;
    osc.connect(env);
    const extra = connectVoice(env, pan, destination);
    track(osc, [env, ...extra], stopAt, destination === activeBus?.input ? activeBus : null);
    osc.start(t0);
    osc.stop(stopAt);

    // Occasional tiny liquid pinch-off echo (pure water resonance, never noise static).
    if (allowEcho && f0 < 1050 && random() < 0.28) {
      playDroplet(t0 + rand(0.014, 0.032), {
        freq: Math.min(2300, f0 * rand(1.62, 2.25)),
        duration: rand(0.018, 0.03),
        rise: rand(1.4, 1.85),
        pan: pan + rand(-0.08, 0.08),
        gainScale: gainScale * rand(0.22, 0.36),
        allowEcho: false,
        destination,
      });
    }
  }

  function playWoodModalPulse(startTime, {
    freq,
    overtoneRatio = rand(2.42, 2.78),
    duration = rand(0.032, 0.068),
    bend = rand(1.03, 1.1),
    peak = rand(0.014, 0.028),
    cutoff = rand(950, 1550),
    pan = 0,
    destination = activeBus?.input,
  }) {
    const t0 = Math.max(context.currentTime + 0.004, startTime);
    const body = context.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(freq, t0);
    body.frequency.exponentialRampToValueAtTime(freq * bend, t0 + duration * 0.8);

    const bodyEnv = context.createGain();
    bodyEnv.gain.setValueAtTime(0.0001, t0);
    bodyEnv.gain.linearRampToValueAtTime(peak, t0 + Math.min(0.004, duration * 0.14));
    bodyEnv.gain.exponentialRampToValueAtTime(0.0002, t0 + duration * 0.94);
    bodyEnv.gain.linearRampToValueAtTime(0, t0 + duration);

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    filter.Q.value = 0.7;

    const busOwner = destination === activeBus?.input ? activeBus : null;
    const bodyStop = t0 + duration + 0.012;
    body.connect(bodyEnv).connect(filter);
    const extra = connectVoice(filter, pan, destination);
    track(body, [bodyEnv, filter, ...extra], bodyStop, busOwner);
    body.start(t0);
    body.stop(bodyStop);

    // Cylindrical wood/stem inharmonic mode (~2.5-2.76x fundamental), decaying faster.
    const wood = context.createOscillator();
    wood.type = 'sine';
    const woodDur = Math.min(duration, Math.max(0.012, duration * 0.44));
    wood.frequency.setValueAtTime(freq * overtoneRatio, t0);
    wood.frequency.exponentialRampToValueAtTime(freq * overtoneRatio * (1 + (bend - 1) * 0.6), t0 + woodDur);

    const woodEnv = context.createGain();
    woodEnv.gain.setValueAtTime(0.0001, t0);
    woodEnv.gain.linearRampToValueAtTime(peak * 0.34, t0 + 0.0025);
    woodEnv.gain.exponentialRampToValueAtTime(0.0002, t0 + woodDur * 0.92);
    woodEnv.gain.linearRampToValueAtTime(0, t0 + woodDur);

    const woodStop = t0 + woodDur + 0.012;
    wood.connect(woodEnv).connect(filter);
    track(wood, [woodEnv], woodStop, busOwner);
    wood.start(t0);
    wood.stop(woodStop);
  }

  function playSproutCreak(startTime) {
    // Tender stem / curling root flex: 3-6 tiny dry-damp woody micro-creaks stepping organically.
    const count = 3 + Math.floor(random() * 4);
    let freq = logRand(260, 520);
    const basePan = rand(-0.55, 0.55);
    let offset = 0;
    for (let i = 0; i < count; i++) {
      playWoodModalPulse(startTime + offset, {
        freq,
        overtoneRatio: rand(2.52, 2.86),
        duration: rand(0.014, 0.032),
        bend: rand(1.02, 1.09),
        peak: rand(0.024, 0.048) * (0.65 + 0.35 * (i / Math.max(1, count - 1))),
        cutoff: rand(1100, 1750),
        pan: basePan + rand(-0.08, 0.08),
      });
      freq = Math.min(780, freq * rand(1.03, 1.13));
      offset += rand(0.022, 0.095);
    }
  }

  function playDewPluck(startTime, ratio) {
    // Delicate hollow-reed / dew-nudged tendril harmonic.
    const t0 = Math.max(context.currentTime + 0.004, startTime);
    const detune = Math.pow(2, rand(-5, 5) / 1200);
    const freq = VERDANT_ROOT_HZ * 2 * ratio * detune;
    const dur = rand(0.32, 0.68);
    const pan = rand(-0.58, 0.58);
    const peak = rand(0.022, 0.038);

    const osc = context.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * 0.996, t0);
    osc.frequency.exponentialRampToValueAtTime(freq, t0 + 0.03);

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(1300, freq * 2.2), t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(240, freq * 1.1), t0 + dur);
    filter.Q.value = 0.7;

    const env = context.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + 0.007);
    env.gain.exponentialRampToValueAtTime(0.0002, t0 + dur * 0.94);
    env.gain.linearRampToValueAtTime(0, t0 + dur);

    const stopAt = t0 + dur + 0.015;
    osc.connect(filter).connect(env);
    const extra = connectVoice(env, pan, activeBus?.input);
    track(osc, [filter, env, ...extra], stopAt, activeBus || null);
    osc.start(t0);
    osc.stop(stopAt);
  }

  function playVerdantBloom(startTime, ratio, pan) {
    // Quiet, airy living swell (like sunlight through wet leaves): brief warm overtone breath,
    // staying well beneath the water droplets so it never feels like a synth drone.
    const t0 = Math.max(context.currentTime + 0.006, startTime);
    const detune = Math.pow(2, rand(-5, 5) / 1200);
    const freq = VERDANT_ROOT_HZ * ratio * detune;
    const attack = rand(1.1, 2.2);
    const release = rand(1.8, 3.4);
    const dur = attack + release;
    const peak = rand(0.015, 0.026) * Math.pow(260 / freq, 0.25);

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.max(180, freq * 1.4), t0);
    filter.frequency.exponentialRampToValueAtTime(Math.min(1800, freq * 2.7), t0 + attack);
    filter.frequency.exponentialRampToValueAtTime(Math.max(180, freq * 1.2), t0 + dur);
    filter.Q.value = 0.55;

    const extra = connectVoice(filter, pan, activeBus?.input);

    const partials = [
      { mult: 1, amp: 1, decayScale: 1 },
      { mult: 2, amp: 0.22, decayScale: 0.68 },
      { mult: 3, amp: 0.06, decayScale: 0.45 },
    ];
    for (let i = 0; i < partials.length; i++) {
      const p = partials[i];
      const pDur = attack + release * p.decayScale;
      const osc = context.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * p.mult * 0.994, t0);
      osc.frequency.exponentialRampToValueAtTime(freq * p.mult, t0 + attack);

      const env = context.createGain();
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(peak * p.amp, t0 + attack);
      env.gain.exponentialRampToValueAtTime(0.0002, t0 + pDur * 0.94);
      env.gain.linearRampToValueAtTime(0, t0 + pDur);

      const pStop = t0 + pDur + 0.02;
      osc.connect(env).connect(filter);
      track(osc, i === 0 ? [env, filter, ...extra] : [env], pStop, activeBus || null);
      osc.start(t0);
      osc.stop(pStop);
    }
  }

  function startWaterStream(session) {
    let flow = rand(0.38, 0.72);
    const nextEvent = () => {
      const now = context.currentTime;
      // Bounded random walk creates natural swells of seepage and quiet still moments.
      flow = Math.min(1, Math.max(0.22, flow + rand(-0.22, 0.22)));
      const roll = random();
      if (roll < 0.4) {
        playDroplet(now + 0.006);
      } else if (roll < 0.78) {
        // Short rivulet spill of 2-5 bubbles trickling down moss or roots.
        const count = 2 + Math.floor(random() * 4);
        const baseFreq = logRand(500, 1450);
        let pan = rand(-0.55, 0.55);
        const panDrift = rand(-0.08, 0.08);
        let offset = 0.006;
        for (let i = 0; i < count; i++) {
          playDroplet(now + offset, {
            freq: Math.min(2200, Math.max(360, baseFreq * rand(0.74, 1.36))),
            pan,
            gainScale: rand(0.62, 1.08),
          });
          pan = Math.max(-0.75, Math.min(0.75, pan + panDrift + rand(-0.06, 0.06)));
          offset += rand(0.038, 0.135);
        }
      } else {
        // Soft percolating eddy of 5-8 hushed micro-bubbles (no noise static).
        const count = 5 + Math.floor(random() * 4);
        let freq = logRand(760, 1680);
        const basePan = rand(-0.55, 0.55);
        let offset = 0.006;
        for (let i = 0; i < count; i++) {
          playDroplet(now + offset, {
            freq,
            duration: rand(0.018, 0.036),
            rise: rand(1.3, 1.72),
            pan: basePan + rand(-0.18, 0.18),
            gainScale: rand(0.28, 0.52),
            allowEcho: false,
          });
          freq = Math.min(2200, Math.max(540, freq * rand(0.78, 1.28)));
          offset += rand(0.024, 0.06);
        }
      }

      const meanGap = 760 - flow * 430;
      schedule(nextEvent, expGap(meanGap, 95, 1300), session);
    };
    schedule(nextEvent, rand(40, 180), session);
  }

  function startGrowthStream(session) {
    let lastPluckIndex = -1;
    const nextGrowth = () => {
      const now = context.currentTime;
      if (random() < 0.62) {
        playSproutCreak(now + 0.01);
      } else {
        let idx = Math.floor(random() * 5); // Lower 5 ratios keep dew plucks warm.
        if (idx === lastPluckIndex) idx = (idx + 1 + Math.floor(random() * 3)) % 5;
        lastPluckIndex = idx;
        playDewPluck(now + 0.01, VERDANT_RATIOS[idx]);
      }
      schedule(nextGrowth, expGap(1650, 620, 3600), session);
    };
    schedule(nextGrowth, rand(220, 520), session);
  }

  function startVerdantBreaths(session) {
    let lastIndex = -1;
    const pickIndex = () => {
      let idx = Math.floor(random() * VERDANT_RATIOS.length);
      if (idx === lastIndex) idx = (idx + 1 + Math.floor(random() * (VERDANT_RATIOS.length - 1))) % VERDANT_RATIOS.length;
      lastIndex = idx;
      return idx;
    };

    const nextBloom = () => {
      const now = context.currentTime;
      const idx = pickIndex();
      const pan = rand(-0.52, 0.52);
      playVerdantBloom(now + 0.01, VERDANT_RATIOS[idx], pan);

      // Occasionally let a quiet companion harmonic overlap in the opposite hemisphere.
      if (random() < 0.32) {
        const companionIdx = pickIndex();
        const companionPan = -pan * rand(0.45, 0.95);
        schedule(() => {
          playVerdantBloom(context.currentTime + 0.01, VERDANT_RATIOS[companionIdx], companionPan);
        }, rand(800, 1650), session);
      }

      schedule(nextBloom, expGap(3200, 1550, 6000), session);
    };
    schedule(nextBloom, rand(320, 750), session);
  }

  function ensureGrowthLayers(session) {
    if (growthStarted) return;
    growthStarted = true;
    startGrowthStream(session);
    startVerdantBreaths(session);
  }

  return {
    async unlock() {
      context ??= createContext();
      ensureOutput();
      await context.resume();
    },
    setVolume(level) {
      volumeLevel = Math.max(0, Math.min(1, Number(level) || 0));
      if (!outputGain || !context) return;
      const now = context.currentTime;
      const target = volumeToGain(volumeLevel);
      outputGain.gain.cancelScheduledValues(now);
      outputGain.gain.setValueAtTime(outputGain.gain.value, now);
      outputGain.gain.linearRampToValueAtTime(target, now + 0.035);
    },
    startWater(mode = 'reading') {
      if (context?.state !== 'running') return;
      const nextMode = mode === 'planting' ? 'planting' : 'reading';
      if (!activeBus) {
        const session = ++waterSession;
        activeMode = nextMode;
        growthStarted = false;
        activeBus = createMossySpace();
        startWaterStream(session);
        if (nextMode === 'planting') ensureGrowthLayers(session);
        return;
      }
      if (nextMode === 'planting' && activeMode !== 'planting') {
        activeMode = 'planting';
        ensureGrowthLayers(waterSession);
      }
    },
    silence(fadeSeconds = 0.045) {
      waterSession++;
      activeMode = 'reading';
      growthStarted = false;
      for (const id of timers) clear(id);
      timers.clear();
      const now = context?.currentTime ?? 0;
      const fade = Math.max(0.03, Number(fadeSeconds) || 0.045);
      const isGentle = fade > 0.1;

      const bus = activeBus;
      activeBus = undefined;

      if (!isGentle) {
        // Immediate clean cut (speech ducking, mute, or fresh run start): stop everything.
        for (const oldBus of [...fadingBuses]) {
          oldBus.fadeOut(0.035);
          oldBus.disconnect();
        }
        if (bus) bus.fadeOut(0.04);
        const activeEntries = [...playing];
        playing.clear();
        if (activeEntries.length === 0) {
          if (bus) bus.disconnect();
          return;
        }
        let remaining = activeEntries.length;
        const done = () => {
          if (--remaining === 0 && bus) bus.disconnect();
        };
        const stopAt = now + 0.045;
        for (const entry of activeEntries) {
          const prevEnded = entry.source.onended;
          entry.source.onended = () => {
            prevEnded?.();
            done();
          };
          try {
            entry.source.stop(Math.min(entry.endTime, stopAt));
          } catch {
            done();
          }
        }
        return;
      }

      // Gentle run-end fade: stop scheduling new ambience while existing ripples recede smoothly.
      if (!bus) return;
      fadingBuses.add(bus);
      bus.fadeOut(fade);
      const busEntries = [...playing].filter(entry => entry.bus === bus);
      if (busEntries.length === 0) return;
      let remaining = busEntries.length;
      const done = () => {
        if (--remaining === 0) bus.disconnect();
      };
      const capAt = now + fade + 0.025;
      for (const entry of busEntries) {
        const prevEnded = entry.source.onended;
        entry.source.onended = () => {
          prevEnded?.();
          done();
        };
        if (entry.endTime > capAt) {
          try {
            entry.source.stop(capAt);
          } catch {
            done();
          }
        }
      }
    },
    twig() {
      if (context?.state !== 'running') return;
      const now = context.currentTime;
      const out = ensureOutput();
      const basePan = rand(-0.2, 0.2);
      // Momentarily louder tactile planting cue (direct out, unattenuated by quiet ambience bus):
      // crisp dry-woody twig snap + damp earth settle + brief warm sprout lift into growing mode.
      const grains = 4 + Math.floor(random() * 2);
      let freq = rand(430, 620);
      let offset = 0;
      for (let i = 0; i < grains; i++) {
        const peak = rand(0.11, 0.175) * (i === grains - 1 ? 1.2 : 0.85);
        playWoodModalPulse(now + offset, {
          freq,
          overtoneRatio: rand(2.68, 3.16),
          duration: rand(0.01, 0.022),
          bend: rand(0.93, 1.05),
          peak,
          cutoff: rand(2600, 3800),
          pan: basePan + rand(-0.08, 0.08),
          destination: out,
        });
        freq *= rand(1.06, 1.22);
        offset += rand(0.011, 0.03);
      }

      // Damp hollow root settle right behind the twig snap.
      playWoodModalPulse(now + offset + 0.01, {
        freq: rand(185, 235),
        overtoneRatio: rand(2.35, 2.65),
        duration: 0.11,
        bend: rand(1.08, 1.18),
        peak: 0.085,
        cutoff: 950,
        pan: basePan * 0.5,
        destination: out,
      });

      // Brief warm rising sprout harmonic bridging into the now-growing ambience.
      const liftStart = now + offset + 0.025;
      const liftFreq = VERDANT_ROOT_HZ * 2 * Math.pow(2, rand(-3, 3) / 1200); // D4
      for (const [mult, amp, dur] of [[1, 0.055, 0.95], [1.5, 0.026, 0.72]]) {
        const osc = context.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(liftFreq * mult * 0.985, liftStart);
        osc.frequency.exponentialRampToValueAtTime(liftFreq * mult, liftStart + 0.18);
        const env = context.createGain();
        env.gain.setValueAtTime(0.0001, liftStart);
        env.gain.linearRampToValueAtTime(amp, liftStart + 0.085);
        env.gain.exponentialRampToValueAtTime(0.0002, liftStart + dur * 0.94);
        env.gain.linearRampToValueAtTime(0, liftStart + dur);
        osc.connect(env);
        const extra = connectVoice(env, basePan * 0.4, out);
        const stopAt = liftStart + dur + 0.02;
        track(osc, [env, ...extra], stopAt, null);
        osc.start(liftStart);
        osc.stop(stopAt);
      }
    },
    drop() {
      if (context?.state !== 'running') return;
      const now = context.currentTime;
      const out = ensureOutput();
      const base = rand(380, 440);
      const pan = rand(-0.1, 0.1);
      // Sharp completion drop: clear upward cavity chirp + surface ripple + verdant resolution bloom.
      playDroplet(now, {
        freq: base,
        duration: 0.15,
        rise: rand(2.05, 2.35),
        pan,
        gainScale: 1.5,
        allowEcho: false,
        destination: out,
      });
      playDroplet(now + rand(0.068, 0.095), {
        freq: base * rand(1.42, 1.6),
        duration: 0.082,
        rise: rand(1.68, 1.96),
        pan: pan + rand(-0.07, 0.07),
        gainScale: 0.65,
        allowEcho: false,
        destination: out,
      });
      // Luminous just-intonation D-major dew bloom settling smoothly into the receding bog.
      const chordStart = now + 0.028;
      for (const [ratio, amp, dur, pShift] of [
        [2, 0.032, 1.35, -0.14],     // D4
        [5 / 2, 0.024, 1.15, 0.16],  // F#4
        [3, 0.02, 0.98, 0.02],       // A4
      ]) {
        const freq = VERDANT_ROOT_HZ * ratio;
        const osc = context.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * 0.996, chordStart);
        osc.frequency.exponentialRampToValueAtTime(freq, chordStart + 0.09);
        const env = context.createGain();
        env.gain.setValueAtTime(0.0001, chordStart);
        env.gain.linearRampToValueAtTime(amp, chordStart + 0.045);
        env.gain.exponentialRampToValueAtTime(0.0002, chordStart + dur * 0.94);
        env.gain.linearRampToValueAtTime(0, chordStart + dur);
        osc.connect(env);
        const extra = connectVoice(env, pan + pShift, out);
        const stopAt = chordStart + dur + 0.02;
        track(osc, [env, ...extra], stopAt, null);
        osc.start(chordStart);
        osc.stop(stopAt);
      }
    },
    fail() {
      if (context?.state !== 'running') return;
      const now = context.currentTime;
      const out = ensureOutput();
      const pan = rand(-0.12, 0.12);
      // Sharp dry-stick crack + heavy damp bog-mud thud + descending hollow sigh (zero static/buzz).
      playWoodModalPulse(now, {
        freq: rand(340, 410),
        overtoneRatio: rand(2.75, 3.15),
        duration: 0.026,
        bend: 0.86,
        peak: 0.15,
        cutoff: 3200,
        pan,
        destination: out,
      });
      playWoodModalPulse(now + 0.024, {
        freq: rand(260, 310),
        overtoneRatio: rand(2.55, 2.9),
        duration: 0.042,
        bend: 0.82,
        peak: 0.11,
        cutoff: 2200,
        pan: pan + 0.06,
        destination: out,
      });

      // Damp sunken-log / bog-mud thud.
      const thudStart = now + 0.032;
      const thud = context.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(165, thudStart);
      thud.frequency.exponentialRampToValueAtTime(76, thudStart + 0.19);
      const thudFilter = context.createBiquadFilter();
      thudFilter.type = 'lowpass';
      thudFilter.frequency.value = 380;
      const thudEnv = context.createGain();
      thudEnv.gain.setValueAtTime(0.0001, thudStart);
      thudEnv.gain.linearRampToValueAtTime(0.11, thudStart + 0.006);
      thudEnv.gain.exponentialRampToValueAtTime(0.0002, thudStart + 0.24);
      thudEnv.gain.linearRampToValueAtTime(0, thudStart + 0.26);
      thud.connect(thudFilter).connect(thudEnv);
      const thudExtra = connectVoice(thudEnv, pan, out);
      track(thud, [thudFilter, thudEnv, ...thudExtra], thudStart + 0.28, null);
      thud.start(thudStart);
      thud.stop(thudStart + 0.28);

      // Descending hollow reed / sinking bubble sigh receding with the water.
      const sighStart = now + 0.085;
      const sigh = context.createOscillator();
      sigh.type = 'triangle';
      sigh.frequency.setValueAtTime(310, sighStart);
      sigh.frequency.exponentialRampToValueAtTime(196, sighStart + 0.85);
      const sighFilter = context.createBiquadFilter();
      sighFilter.type = 'lowpass';
      sighFilter.frequency.setValueAtTime(680, sighStart);
      sighFilter.frequency.exponentialRampToValueAtTime(260, sighStart + 0.85);
      const sighEnv = context.createGain();
      sighEnv.gain.setValueAtTime(0.0001, sighStart);
      sighEnv.gain.linearRampToValueAtTime(0.042, sighStart + 0.045);
      sighEnv.gain.exponentialRampToValueAtTime(0.0002, sighStart + 0.9);
      sighEnv.gain.linearRampToValueAtTime(0, sighStart + 0.96);
      sigh.connect(sighFilter).connect(sighEnv);
      const sighExtra = connectVoice(sighEnv, pan - 0.08, out);
      track(sigh, [sighFilter, sighEnv, ...sighExtra], sighStart + 0.98, null);
      sigh.start(sighStart);
      sigh.stop(sighStart + 0.98);
    },
    cancel() {
      if (context?.state !== 'running') return;
      const now = context.currentTime;
      const out = ensureOutput();
      const pan = rand(-0.1, 0.1);
      // Clean wooden set-down double knock + calm receding ripple into quiet stillness.
      playWoodModalPulse(now, {
        freq: rand(490, 560),
        overtoneRatio: rand(2.55, 2.85),
        duration: 0.032,
        bend: 0.94,
        peak: 0.12,
        cutoff: 2400,
        pan,
        destination: out,
      });
      playWoodModalPulse(now + 0.058, {
        freq: rand(350, 410),
        overtoneRatio: rand(2.45, 2.75),
        duration: 0.046,
        bend: 0.92,
        peak: 0.072,
        cutoff: 1600,
        pan: pan - 0.06,
        destination: out,
      });

      // Soft downward-settling water ripple (calm pullback rather than celebratory chirp).
      const ripStart = now + 0.045;
      const rip = context.createOscillator();
      rip.type = 'sine';
      rip.frequency.setValueAtTime(590, ripStart);
      rip.frequency.exponentialRampToValueAtTime(415, ripStart + 0.13);
      const ripEnv = context.createGain();
      ripEnv.gain.setValueAtTime(0.0001, ripStart);
      ripEnv.gain.linearRampToValueAtTime(0.045, ripStart + 0.006);
      ripEnv.gain.exponentialRampToValueAtTime(0.0002, ripStart + 0.16);
      ripEnv.gain.linearRampToValueAtTime(0, ripStart + 0.18);
      rip.connect(ripEnv);
      const ripExtra = connectVoice(ripEnv, pan + 0.08, out);
      track(rip, [ripEnv, ...ripExtra], ripStart + 0.19, null);
      rip.start(ripStart);
      rip.stop(ripStart + 0.19);

      // Neutral hollow A3 stillness tail fading gently with the ambience.
      const tailStart = now + 0.07;
      const tail = context.createOscillator();
      tail.type = 'sine';
      tail.frequency.setValueAtTime(VERDANT_ROOT_HZ * 1.5, tailStart);
      const tailEnv = context.createGain();
      tailEnv.gain.setValueAtTime(0.0001, tailStart);
      tailEnv.gain.linearRampToValueAtTime(0.022, tailStart + 0.04);
      tailEnv.gain.exponentialRampToValueAtTime(0.0002, tailStart + 0.82);
      tailEnv.gain.linearRampToValueAtTime(0, tailStart + 0.88);
      tail.connect(tailEnv);
      const tailExtra = connectVoice(tailEnv, pan, out);
      track(tail, [tailEnv, ...tailExtra], tailStart + 0.9, null);
      tail.start(tailStart);
      tail.stop(tailStart + 0.9);
    },
  };
}
