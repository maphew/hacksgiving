// Layered procedural swamp soundscape for the Seeps Boggin demo stage.
// Every activating Swamp behavior integrates a distinct organic sound layer
// (dripping, slithering, branches, leaves, growing) into one shared mossy space,
// calibrated for 5-8% ambient volume beneath ~25% Seeps narration.

const VERDANT_RATIOS = Object.freeze([1, 3 / 2, 5 / 3, 2, 9 / 4, 5 / 2, 3]);
const VERDANT_ROOT_HZ = 146.832; // D3

export const DEFAULT_AMBIENCE_PCT = 7;   // Right inside the 5-8% pocket.
export const DEFAULT_NARRATION_PCT = 25; // Calibrated Seeps voice level.
export const ACTIVE_LAYERS = Object.freeze(['dripping', 'slithering', 'branches', 'leaves', 'growing']);

export const LAYER_LABELS = Object.freeze({
  dripping: 'dripping',
  slithering: 'slithering',
  branches: 'branches moving',
  leaves: 'leaves falling',
  growing: 'things growing',
  settling: 'settling',
});

export function mapBehaviorToLayer(behavior = '', method = '', cue = '') {
  const c = String(cue || '').toLowerCase();
  if (c === 'sprite') return 'slithering';
  if (c === 'inspect') return 'dripping';
  if (c === 'branches') return 'branches';
  if (c === 'leaves') return 'leaves';
  if (c === 'grow' || c === 'plant') return 'growing';
  if (c === 'report' || c === 'done' || c === 'fail' || c === 'cancel') return 'settling';

  const b = String(behavior || '').toLowerCase();
  const m = String(method || '').toLowerCase();
  if (b.includes('sprite') && (m === 'create' || m === 'lookup' || m === 'restart')) return 'slithering';
  if (b.includes('connector') || m.includes('gateway')) return 'branches';
  if (b.includes('bd') || m.includes('compost') || m.includes('grow') || m.includes('fix')) return 'growing';
  if (m.includes('file') || m.includes('list') || m.includes('read')) return 'leaves';
  if (m.includes('scan') || m.includes('inspect') || m.includes('probe')) return 'dripping';
  if (m.includes('exec')) return 'branches';
  return 'dripping';
}

// Perceptual ambient gain calibrated so 5%..8% is genuinely audible, textured,
// and warm without competing with 25% narration.
export function ambienceLevelToGain(level) {
  const clamped = Math.max(0, Math.min(1, Number(level) || 0));
  if (clamped <= 0) return 0;
  return Math.pow(clamped, 0.85) * 2.15;
}

export function createSwampSoundscape({
  createContext = () => new AudioContext(),
  random = Math.random,
  after = setTimeout,
  clear = clearTimeout,
} = {}) {
  let context;
  let outputGain;
  let duckGain;
  let ambienceLevel = DEFAULT_AMBIENCE_PCT / 100;
  let speaking = false;
  let activeBus;
  let sessionId = 0;
  const activeLayers = new Set();
  const playing = new Set();
  const fadingBuses = new Set();
  const timers = new Set();
  const cleanupTimers = new Set();

  const rand = (min, max) => min + random() * (max - min);
  const logRand = (min, max) => min * Math.pow(max / min, random());
  const expGap = (mean, min, max) => {
    const sample = -mean * Math.log(Math.max(1e-6, 1 - random()));
    return Math.min(max, Math.max(min, sample));
  };

  function ensureOutput() {
    if (!outputGain) {
      duckGain = context.createGain();
      duckGain.gain.value = speaking ? 0.42 : 1;
      outputGain = context.createGain();
      outputGain.gain.value = ambienceLevelToGain(ambienceLevel);
      duckGain.connect(outputGain).connect(context.destination);
    }
    return duckGain;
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
      if (session !== sessionId) return;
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
    master.gain.linearRampToValueAtTime(0.82, now + 0.5);

    const nodes = [input, master];
    const feedbacks = [];

    if (typeof context.createDelay === 'function') {
      const dry = context.createGain();
      dry.gain.value = 0.76;
      input.connect(dry).connect(master);
      nodes.push(dry);

      const wet = context.createGain();
      wet.gain.value = 0.48;
      input.connect(wet);
      nodes.push(wet);

      // Mutually prime damp bog reflections unify every layer into one living place.
      const taps = [
        { time: 0.047, cutoff: 1380, fb: 0.28, pan: -0.58 },
        { time: 0.079, cutoff: 1080, fb: 0.31, pan: 0.12 },
        { time: 0.127, cutoff: 820, fb: 0.24, pan: 0.58 },
      ];
      for (const tap of taps) {
        const delay = context.createDelay(0.3);
        delay.delayTime.value = tap.time;
        const damp = context.createBiquadFilter();
        damp.type = 'lowpass';
        damp.frequency.value = tap.cutoff;
        damp.Q.value = 0.65;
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
      fadeOut(duration = 0.05) {
        if (tornDown) return;
        const t = context.currentTime;
        const span = Math.max(0.03, duration);
        for (const fb of feedbacks) {
          fb.gain.cancelScheduledValues(t);
          fb.gain.setValueAtTime(Math.max(0, fb.gain.value), t);
          fb.gain.linearRampToValueAtTime(0, t + span * 0.65);
        }
        master.gain.cancelScheduledValues(t);
        const startVal = Math.max(0.0001, master.gain.value);
        master.gain.setValueAtTime(startVal, t);
        if (span <= 0.12) {
          master.gain.linearRampToValueAtTime(0, t + span);
        } else {
          master.gain.exponentialRampToValueAtTime(0.0004, t + span * 0.9);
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
    const target = destination || activeBus?.input || ensureOutput();
    if (typeof context.createStereoPanner === 'function') {
      const panner = context.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, panAmount));
      node.connect(panner).connect(target);
      return [panner];
    }
    node.connect(target);
    return [];
  }

  // 1. DRIPPING — Minnaert bubble cavity chirps & moss rivulets.
  function playDroplet(startTime, {
    freq,
    duration,
    rise,
    pan = rand(-0.62, 0.62),
    gainScale = 1,
    allowEcho = true,
    destination = activeBus?.input,
  } = {}) {
    const t0 = Math.max(context.currentTime + 0.005, startTime);
    let f0 = freq;
    let dur = duration;
    let chirp = rise;
    if (f0 === undefined) {
      const roll = random();
      if (roll < 0.2) {
        f0 = logRand(230, 420);
        dur = rand(0.068, 0.115);
        chirp = rand(1.22, 1.48);
      } else if (roll < 0.72) {
        f0 = logRand(450, 1080);
        dur = rand(0.036, 0.068);
        chirp = rand(1.38, 1.78);
      } else {
        f0 = logRand(1120, 2100);
        dur = rand(0.022, 0.042);
        chirp = rand(1.48, 1.92);
      }
    } else {
      dur ??= Math.min(0.11, Math.max(0.02, (0.018 + (760 / f0) * 0.024) * rand(0.85, 1.25)));
      chirp ??= rand(1.34, 1.78);
    }

    const attack = Math.min(0.0045, dur * 0.12);
    const peak = rand(0.09, 0.17) * Math.pow(650 / f0, 0.42) * gainScale;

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

    const stopAt = t0 + dur + 0.014;
    osc.connect(env);
    const extra = connectVoice(env, pan, destination);
    track(osc, [env, ...extra], stopAt, destination === activeBus?.input ? activeBus : null);
    osc.start(t0);
    osc.stop(stopAt);

    if (allowEcho && f0 < 1050 && random() < 0.3) {
      playDroplet(t0 + rand(0.015, 0.034), {
        freq: Math.min(2300, f0 * rand(1.62, 2.2)),
        duration: rand(0.018, 0.03),
        rise: rand(1.42, 1.85),
        pan: pan + rand(-0.08, 0.08),
        gainScale: gainScale * rand(0.24, 0.38),
        allowEcho: false,
        destination,
      });
    }
  }

  // 2. SLITHERING — Velvet damp movement through reeds & wet moss (dual sweeping formants + mud bubble).
  function playSlither(startTime, { gainScale = 1, destination = activeBus?.input } = {}) {
    const t0 = Math.max(context.currentTime + 0.006, startTime);
    const dur = rand(0.65, 1.35);
    const startPan = rand(-0.65, 0.35);
    const endPan = Math.max(-0.85, Math.min(0.85, startPan + rand(0.25, 0.55) * (random() < 0.5 ? 1 : -1)));
    const fStart = logRand(130, 240);
    const fMid = fStart * rand(1.18, 1.48);
    const fEnd = fStart * rand(0.82, 1.04);

    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(fStart * 2.1, t0);
    filter.frequency.exponentialRampToValueAtTime(fMid * 2.8, t0 + dur * 0.45);
    filter.frequency.exponentialRampToValueAtTime(fEnd * 1.7, t0 + dur);
    filter.Q.value = 2.6;

    const env = context.createGain();
    const peak = rand(0.055, 0.095) * gainScale;
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(peak, t0 + dur * 0.34);
    env.gain.exponentialRampToValueAtTime(peak * 0.48, t0 + dur * 0.72);
    env.gain.exponentialRampToValueAtTime(0.0002, t0 + dur * 0.96);
    env.gain.linearRampToValueAtTime(0, t0 + dur);

    filter.connect(env);
    const panNodes = [];
    if (typeof context.createStereoPanner === 'function') {
      const panner = context.createStereoPanner();
      panner.pan.setValueAtTime(startPan, t0);
      panner.pan.linearRampToValueAtTime(endPan, t0 + dur);
      env.connect(panner).connect(destination || ensureOutput());
      panNodes.push(panner);
    } else {
      env.connect(destination || ensureOutput());
    }

    const busOwner = destination === activeBus?.input ? activeBus : null;
    const stopAt = t0 + dur + 0.02;
    for (const [idx, ratio, type] of [[0, 1, 'triangle'], [1, 1.498, 'sine']]) {
      const osc = context.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(fStart * ratio, t0);
      osc.frequency.exponentialRampToValueAtTime(fMid * ratio, t0 + dur * 0.48);
      osc.frequency.exponentialRampToValueAtTime(fEnd * ratio, t0 + dur);
      osc.connect(filter);
      track(osc, idx === 0 ? [filter, env, ...panNodes] : [], stopAt, busOwner);
      osc.start(t0);
      osc.stop(stopAt);
    }

    // Soft displaced mud bubble near the tail of the glide.
    if (random() < 0.75) {
      playDroplet(t0 + dur * rand(0.45, 0.78), {
        freq: logRand(210, 360),
        duration: rand(0.075, 0.12),
        rise: rand(1.18, 1.38),
        pan: endPan,
        gainScale: 0.72 * gainScale,
        allowEcho: false,
        destination,
      });
    }
  }

  // Modal wood pulse helper shared by branches moving & tender sprout growth.
  function playWoodModalPulse(startTime, {
    freq,
    overtoneRatio = rand(2.45, 2.82),
    duration = rand(0.035, 0.08),
    bend = rand(1.03, 1.12),
    peak = rand(0.032, 0.06),
    cutoff = rand(900, 1600),
    pan = 0,
    destination = activeBus?.input,
  }) {
    const t0 = Math.max(context.currentTime + 0.005, startTime);
    const body = context.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(freq, t0);
    body.frequency.exponentialRampToValueAtTime(Math.max(40, freq * bend), t0 + duration * 0.82);

    const bodyEnv = context.createGain();
    bodyEnv.gain.setValueAtTime(0.0001, t0);
    bodyEnv.gain.linearRampToValueAtTime(peak, t0 + Math.min(0.006, duration * 0.15));
    bodyEnv.gain.exponentialRampToValueAtTime(0.0002, t0 + duration * 0.94);
    bodyEnv.gain.linearRampToValueAtTime(0, t0 + duration);

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    filter.Q.value = 0.75;

    const busOwner = destination === activeBus?.input ? activeBus : null;
    const bodyStop = t0 + duration + 0.014;
    body.connect(bodyEnv).connect(filter);
    const extra = connectVoice(filter, pan, destination);
    track(body, [bodyEnv, filter, ...extra], bodyStop, busOwner);
    body.start(t0);
    body.stop(bodyStop);

    const wood = context.createOscillator();
    wood.type = 'sine';
    const woodDur = Math.min(duration, Math.max(0.014, duration * 0.46));
    wood.frequency.setValueAtTime(freq * overtoneRatio, t0);
    wood.frequency.exponentialRampToValueAtTime(
      Math.max(60, freq * overtoneRatio * (1 + (bend - 1) * 0.6)),
      t0 + woodDur,
    );

    const woodEnv = context.createGain();
    woodEnv.gain.setValueAtTime(0.0001, t0);
    woodEnv.gain.linearRampToValueAtTime(peak * 0.36, t0 + 0.003);
    woodEnv.gain.exponentialRampToValueAtTime(0.0002, t0 + woodDur * 0.92);
    woodEnv.gain.linearRampToValueAtTime(0, t0 + woodDur);

    const woodStop = t0 + woodDur + 0.014;
    wood.connect(woodEnv).connect(filter);
    track(wood, [woodEnv], woodStop, busOwner);
    wood.start(t0);
    wood.stop(woodStop);
  }

  // 3. BRANCHES MOVING — Deep swaying cypress limb creaks & shifting timber grains.
  function playBranchSway(startTime, { gainScale = 1, destination = activeBus?.input } = {}) {
    const grains = 4 + Math.floor(random() * 4);
    let freq = logRand(115, 225);
    const basePan = rand(-0.6, 0.6);
    const panStep = rand(-0.04, 0.04);
    let offset = 0;
    for (let i = 0; i < grains; i++) {
      const rising = i < grains / 2;
      playWoodModalPulse(startTime + offset, {
        freq,
        overtoneRatio: rand(2.38, 2.74),
        duration: rand(0.055, 0.135),
        bend: rising ? rand(1.04, 1.12) : rand(0.9, 0.97),
        peak: rand(0.045, 0.085) * gainScale * (0.7 + 0.3 * Math.sin((i + 1) / grains * Math.PI)),
        cutoff: rand(680, 1250),
        pan: basePan + panStep * i,
        destination,
      });
      freq = Math.min(340, Math.max(95, freq * (rising ? rand(1.03, 1.11) : rand(0.92, 0.98))));
      offset += rand(0.055, 0.145);
    }
  }

  // 4. LEAVES FALLING — Airy fluttering downward ticks & gentle landing on damp moss/water.
  function playFallingLeaves(startTime, { gainScale = 1, destination = activeBus?.input } = {}) {
    const flutters = 4 + Math.floor(random() * 4);
    let freq = logRand(1450, 2600);
    let pan = rand(-0.62, 0.62);
    const drift = rand(-0.14, 0.14);
    let offset = 0;

    for (let i = 0; i < flutters; i++) {
      const t0 = Math.max(context.currentTime + 0.005, startTime + offset);
      const dur = rand(0.038, 0.085);
      const peak = rand(0.022, 0.045) * gainScale * (1 - i * 0.08);

      const osc = context.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(520, freq * rand(0.76, 0.9)), t0 + dur);

      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = freq * 1.05;
      filter.Q.value = 3.2;

      const env = context.createGain();
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(peak, t0 + dur * 0.25);
      env.gain.exponentialRampToValueAtTime(0.0002, t0 + dur * 0.92);
      env.gain.linearRampToValueAtTime(0, t0 + dur);

      const stopAt = t0 + dur + 0.012;
      osc.connect(filter).connect(env);
      const extra = connectVoice(env, pan, destination);
      track(osc, [filter, env, ...extra], stopAt, destination === activeBus?.input ? activeBus : null);
      osc.start(t0);
      osc.stop(stopAt);

      freq = Math.max(640, freq * rand(0.82, 0.94));
      pan = Math.max(-0.8, Math.min(0.8, pan + drift * (i % 2 === 0 ? 1 : -0.6)));
      offset += rand(0.075, 0.19);
    }

    // Soft dew landing tap when the leaf touches water or moss.
    playDroplet(startTime + offset + 0.03, {
      freq: logRand(920, 1550),
      duration: rand(0.024, 0.042),
      rise: rand(1.22, 1.45),
      pan,
      gainScale: 0.45 * gainScale,
      allowEcho: false,
      destination,
    });
  }

  // 5. THINGS GROWING — Tender sprout creaks + warm just-intonation verdant blooms.
  function playSproutGrowth(startTime, { gainScale = 1, destination = activeBus?.input } = {}) {
    const count = 3 + Math.floor(random() * 3);
    let freq = logRand(280, 520);
    const basePan = rand(-0.55, 0.55);
    let offset = 0;
    for (let i = 0; i < count; i++) {
      playWoodModalPulse(startTime + offset, {
        freq,
        overtoneRatio: rand(2.55, 2.86),
        duration: rand(0.018, 0.042),
        bend: rand(1.04, 1.12),
        peak: rand(0.036, 0.068) * gainScale,
        cutoff: rand(1150, 1850),
        pan: basePan + rand(-0.08, 0.08),
        destination,
      });
      freq = Math.min(820, freq * rand(1.05, 1.15));
      offset += rand(0.025, 0.085);
    }

    // Warm living overtone swell blooming out of the sprout.
    const ratio = VERDANT_RATIOS[Math.floor(random() * VERDANT_RATIOS.length)];
    const t0 = Math.max(context.currentTime + 0.008, startTime + offset * 0.5);
    const detune = Math.pow(2, rand(-5, 5) / 1200);
    const bloomFreq = VERDANT_ROOT_HZ * ratio * detune;
    const attack = rand(0.85, 1.75);
    const release = rand(1.4, 2.8);
    const dur = attack + release;
    const peak = rand(0.03, 0.052) * Math.pow(260 / bloomFreq, 0.25) * gainScale;

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.max(190, bloomFreq * 1.4), t0);
    filter.frequency.exponentialRampToValueAtTime(Math.min(1800, bloomFreq * 2.8), t0 + attack);
    filter.frequency.exponentialRampToValueAtTime(Math.max(190, bloomFreq * 1.2), t0 + dur);
    filter.Q.value = 0.6;

    const busOwner = destination === activeBus?.input ? activeBus : null;
    const extra = connectVoice(filter, basePan * 0.7, destination);

    for (const [idx, mult, amp] of [[0, 1, 1], [1, 2, 0.24]]) {
      const osc = context.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(bloomFreq * mult * 0.993, t0);
      osc.frequency.exponentialRampToValueAtTime(bloomFreq * mult, t0 + attack);

      const env = context.createGain();
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(peak * amp, t0 + attack);
      env.gain.exponentialRampToValueAtTime(0.0002, t0 + dur * 0.94);
      env.gain.linearRampToValueAtTime(0, t0 + dur);

      const stopAt = t0 + dur + 0.02;
      osc.connect(env).connect(filter);
      track(osc, idx === 0 ? [env, filter, ...extra] : [env], stopAt, busOwner);
      osc.start(t0);
      osc.stop(stopAt);
    }
  }

  function startLayerLoop(layer, session) {
    if (layer === 'dripping') {
      let flow = rand(0.4, 0.75);
      const tick = () => {
        const now = context.currentTime;
        flow = Math.min(1, Math.max(0.24, flow + rand(-0.22, 0.22)));
        const roll = random();
        if (roll < 0.45) {
          playDroplet(now + 0.008);
        } else {
          const count = 2 + Math.floor(random() * 4);
          const baseFreq = logRand(480, 1450);
          let pan = rand(-0.55, 0.55);
          let offset = 0.008;
          for (let i = 0; i < count; i++) {
            playDroplet(now + offset, {
              freq: Math.min(2200, Math.max(320, baseFreq * rand(0.75, 1.35))),
              pan,
              gainScale: rand(0.65, 1.05),
            });
            pan = Math.max(-0.78, Math.min(0.78, pan + rand(-0.1, 0.1)));
            offset += rand(0.04, 0.14);
          }
        }
        schedule(tick, expGap(820 - flow * 420, 120, 1500), session);
      };
      schedule(tick, rand(60, 220), session);
    } else if (layer === 'slithering') {
      const tick = () => {
        playSlither(context.currentTime + 0.01);
        schedule(tick, expGap(3200, 1500, 6200), session);
      };
      schedule(tick, rand(900, 1800), session);
    } else if (layer === 'branches') {
      const tick = () => {
        playBranchSway(context.currentTime + 0.01);
        schedule(tick, expGap(3600, 1600, 6800), session);
      };
      schedule(tick, rand(1000, 2000), session);
    } else if (layer === 'leaves') {
      const tick = () => {
        playFallingLeaves(context.currentTime + 0.01);
        schedule(tick, expGap(2900, 1200, 5600), session);
      };
      schedule(tick, rand(800, 1700), session);
    } else if (layer === 'growing') {
      const tick = () => {
        playSproutGrowth(context.currentTime + 0.01);
        schedule(tick, expGap(2800, 1300, 5400), session);
      };
      schedule(tick, rand(600, 1500), session);
    }
  }

  function playArrivalMoment(layer) {
    if (context?.state !== 'running') return;
    const now = context.currentTime;
    const dest = activeBus?.input || ensureOutput();
    if (layer === 'dripping') {
      playDroplet(now + 0.01, { freq: 520, duration: 0.09, rise: 1.65, gainScale: 1.35, destination: dest });
      playDroplet(now + 0.09, { freq: 860, duration: 0.055, rise: 1.75, gainScale: 1.0, destination: dest });
    } else if (layer === 'slithering') {
      playSlither(now + 0.01, { gainScale: 1.45, destination: dest });
    } else if (layer === 'branches') {
      playBranchSway(now + 0.01, { gainScale: 1.35, destination: dest });
    } else if (layer === 'leaves') {
      playFallingLeaves(now + 0.01, { gainScale: 1.35, destination: dest });
    } else if (layer === 'growing') {
      playSproutGrowth(now + 0.01, { gainScale: 1.45, destination: dest });
    }
  }

  function ensureActiveBus() {
    if (!activeBus) {
      sessionId++;
      activeBus = createMossySpace();
      // Always wake base quiet seepage so the swamp is never sterile while working.
      if (!activeLayers.has('dripping')) {
        activeLayers.add('dripping');
        startLayerLoop('dripping', sessionId);
      }
    }
  }

  return {
    async unlock() {
      context ??= createContext();
      ensureOutput();
      await context.resume();
    },
    isUnlocked() {
      return context?.state === 'running';
    },
    getActiveLayers() {
      return [...activeLayers];
    },
    setAmbienceVolume(level) {
      ambienceLevel = Math.max(0, Math.min(1, Number(level) || 0));
      if (!outputGain || !context) return;
      const now = context.currentTime;
      outputGain.gain.cancelScheduledValues(now);
      outputGain.gain.setValueAtTime(outputGain.gain.value, now);
      outputGain.gain.linearRampToValueAtTime(ambienceLevelToGain(ambienceLevel), now + 0.05);
    },
    setSpeaking(isSpeaking) {
      speaking = Boolean(isSpeaking);
      if (!duckGain || !context) return;
      const now = context.currentTime;
      duckGain.gain.cancelScheduledValues(now);
      duckGain.gain.setValueAtTime(duckGain.gain.value, now);
      // Gentle ducking under narration: keep the swamp alive at ~42% instead of cutting dead.
      duckGain.gain.linearRampToValueAtTime(speaking ? 0.42 : 1, now + (speaking ? 0.18 : 0.48));
    },
    activateLayer(layerName) {
      if (context?.state !== 'running') return false;
      const layer = ACTIVE_LAYERS.includes(layerName) ? layerName : 'dripping';
      ensureActiveBus();
      const isNew = !activeLayers.has(layer);
      if (isNew) {
        activeLayers.add(layer);
        startLayerLoop(layer, sessionId);
      }
      playArrivalMoment(layer);
      return isNew;
    },
    complete({ keepQuietBed = false } = {}) {
      if (context?.state !== 'running') return;
      const now = context.currentTime;
      const out = ensureOutput();
      const base = rand(390, 440);
      playDroplet(now + 0.01, {
        freq: base,
        duration: 0.16,
        rise: rand(2.05, 2.35),
        pan: 0,
        gainScale: 1.5,
        allowEcho: false,
        destination: out,
      });
      const chordStart = now + 0.04;
      for (const [ratio, amp, dur, pan] of [
        [2, 0.05, 1.5, -0.18],
        [5 / 2, 0.038, 1.3, 0.18],
        [3, 0.03, 1.1, 0],
      ]) {
        const freq = VERDANT_ROOT_HZ * ratio;
        const osc = context.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * 0.996, chordStart);
        osc.frequency.exponentialRampToValueAtTime(freq, chordStart + 0.09);
        const env = context.createGain();
        env.gain.setValueAtTime(0.0001, chordStart);
        env.gain.linearRampToValueAtTime(amp, chordStart + 0.05);
        env.gain.exponentialRampToValueAtTime(0.0002, chordStart + dur * 0.94);
        env.gain.linearRampToValueAtTime(0, chordStart + dur);
        osc.connect(env);
        const extra = connectVoice(env, pan, out);
        track(osc, [env, ...extra], chordStart + dur + 0.02, null);
        osc.start(chordStart);
        osc.stop(chordStart + dur + 0.02);
      }
      if (!keepQuietBed) {
        this.silence(2.2);
      }
    },
    fail() {
      if (context?.state !== 'running') return;
      const now = context.currentTime;
      const out = ensureOutput();
      playWoodModalPulse(now, {
        freq: 360,
        overtoneRatio: 2.9,
        duration: 0.03,
        bend: 0.84,
        peak: 0.16,
        cutoff: 2800,
        pan: 0,
        destination: out,
      });
      this.silence(1.5);
    },
    silence(fadeSeconds = 0.2) {
      sessionId++;
      activeLayers.clear();
      for (const id of timers) clear(id);
      timers.clear();
      const now = context?.currentTime ?? 0;
      const fade = Math.max(0.04, Number(fadeSeconds) || 0.2);
      const bus = activeBus;
      activeBus = undefined;
      if (!bus) return;
      if (fade <= 0.12) {
        for (const id of cleanupTimers) clear(id);
        cleanupTimers.clear();
        for (const oldBus of [...fadingBuses]) {
          oldBus.fadeOut(0.04);
          oldBus.disconnect();
        }
        bus.fadeOut(fade);
        const entries = [...playing];
        playing.clear();
        if (entries.length === 0) {
          bus.disconnect();
          return;
        }
        let rem = entries.length;
        const done = () => { if (--rem === 0) bus.disconnect(); };
        for (const entry of entries) {
          const prev = entry.source.onended;
          entry.source.onended = () => { prev?.(); done(); };
          try { entry.source.stop(Math.min(entry.endTime, now + fade + 0.01)); } catch { done(); }
        }
        return;
      }
      fadingBuses.add(bus);
      bus.fadeOut(fade);
      const busEntries = [...playing].filter(e => e.bus === bus);
      if (busEntries.length === 0) {
        const cid = after(() => {
          cleanupTimers.delete(cid);
          bus.disconnect();
        }, Math.round(fade * 1000) + 60);
        cleanupTimers.add(cid);
        return;
      }
      let rem = busEntries.length;
      const done = () => { if (--rem === 0) bus.disconnect(); };
      const capAt = now + fade + 0.03;
      for (const entry of busEntries) {
        const prev = entry.source.onended;
        entry.source.onended = () => { prev?.(); done(); };
        if (entry.endTime > capAt) {
          try { entry.source.stop(capAt); } catch { done(); }
        }
      }
    },
  };
}
