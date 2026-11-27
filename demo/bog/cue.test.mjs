import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createBogSound, createCue } from './cue.mjs';
import { createApp } from './server.mjs';
import { MAX_LINE_CHARS, buildTtsPayload, lineCacheId, parseDotEnv } from './voices.mjs';

function fixture() {
  let stage;
  let water = false;
  let waterMode = null;
  let lastFade;
  let twigs = 0;
  let drops = 0;
  let fails = 0;
  let cancels = 0;
  const pending = new Set();
  const cue = createCue({
    render: state => { stage = state; },
    sound: {
      startWater(mode = 'reading') { water = true; waterMode = mode; },
      silence(fade) { water = false; waterMode = null; lastFade = fade; },
      twig() { twigs++; },
      drop() { drops++; },
      fail() { fails++; },
      cancel() { cancels++; },
    },
    after(callback) { pending.add(callback); return callback; },
    clear(callback) { pending.delete(callback); },
  });
  return {
    cue,
    pending,
    state: () => ({ stage, water, twigs, drops }),
    extra: () => ({ waterMode, lastFade, fails, cancels }),
  };
}

test('the full visual sequence works without enabling sound', () => {
  const { cue, state } = fixture();
  assert.equal(state().stage, 'idle');
  cue.start();
  assert.equal(state().stage, 'reading');
  cue.advance();
  assert.equal(state().stage, 'planting');
  cue.complete();
  assert.deepEqual(state(), { stage: 'done', water: false, twigs: 0, drops: 0 });
});

test('with sound, repeated events do not repeat a twig or completion drop, and Plant shifts ambience mode', () => {
  const { cue, pending, state, extra } = fixture();
  cue.enable(true);
  cue.start();
  cue.start();
  assert.equal(pending.size, 1);
  assert.equal(state().water, true);
  assert.equal(extra().waterMode, 'reading');
  cue.advance();
  cue.advance();
  assert.equal(extra().waterMode, 'planting');
  cue.complete();
  cue.complete();
  assert.deepEqual(state(), { stage: 'done', water: false, twigs: 1, drops: 1 });
  assert.ok(extra().lastFade >= 1, 'completion fades ambience gently instead of cutting abruptly');
  assert.equal(pending.size, 0);
});

test('speech silences ambience and one-shots; it resumes only while busy', () => {
  const { cue, state } = fixture();
  cue.enable(true);
  cue.start();
  cue.speak(true);
  cue.advance();
  assert.deepEqual(state(), { stage: 'planting', water: false, twigs: 0, drops: 0 });
  cue.speak(false);
  assert.equal(state().water, true);
  cue.speak(true);
  cue.complete();
  cue.speak(false);
  assert.deepEqual(state(), { stage: 'done', water: false, twigs: 0, drops: 0 });
});

test('failure, cancellation and timeout fade ambience gently without a drop, and play fail/cancel cues', () => {
  const { cue, pending, state, extra } = fixture();
  cue.enable(true);
  for (const [end, expected] of [[cue.fail, 'failed'], [cue.cancel, 'cancelled'], [() => [...pending][0](), 'timeout']]) {
    cue.start();
    assert.equal(state().water, true);
    end();
    assert.deepEqual(state(), { stage: expected, water: false, twigs: 0, drops: 0 });
    assert.ok(extra().lastFade >= 1, `${expected} should fade ambience gently`);
    assert.equal(pending.size, 0);
  }
  assert.equal(extra().fails, 1);
  assert.equal(extra().cancels, 1);
});

test('a stale timeout cannot stop a replay, and muting takes effect mid-run', () => {
  const { cue, pending, state } = fixture();
  cue.enable(true);
  cue.start();
  const [stale] = pending;
  cue.cancel();
  cue.start();
  stale();
  assert.deepEqual(state(), { stage: 'reading', water: true, twigs: 0, drops: 0 });
  cue.enable(false);
  assert.equal(state().water, false);
});

test('timeout: 0 lets active ambience loop without auto-stopping', () => {
  let stage;
  let water = false;
  const pending = new Set();
  const cue = createCue({
    timeout: 0,
    render: state => { stage = state; },
    sound: { startWater() { water = true; }, silence() { water = false; }, twig() {}, drop() {} },
    after(cb) { pending.add(cb); return cb; },
    clear(cb) { pending.delete(cb); },
  });
  cue.enable(true);
  cue.start();
  assert.equal(stage, 'reading');
  assert.equal(water, true);
  assert.equal(pending.size, 0);
  cue.advance();
  assert.equal(stage, 'planting');
  assert.equal(water, true);
  assert.equal(pending.size, 0);
});

function fakeAudioContext() {
  const created = { oscillators: [], buffers: [], filters: [], delays: [], gains: [], panners: [] };
  const param = (initial = 0) => ({
    value: initial,
    events: [],
    setValueAtTime(v, t) { this.value = v; this.events.push(['set', v, t]); },
    linearRampToValueAtTime(v, t) { this.value = v; this.events.push(['lin', v, t]); },
    exponentialRampToValueAtTime(v, t) { this.value = v; this.events.push(['exp', v, t]); },
    cancelScheduledValues(t) { this.events.push(['cancel', t]); },
  });
  const nodeBase = () => ({
    connected: true,
    connect(target) { return target; },
    disconnect() { this.connected = false; },
  });
  const ctx = {
    state: 'suspended',
    sampleRate: 48_000,
    currentTime: 0,
    destination: nodeBase(),
    async resume() { this.state = 'running'; },
    createBuffer(channels, length) {
      const data = new Float32Array(length);
      return { length, getChannelData: () => data };
    },
    createBufferSource() {
      const src = {
        ...nodeBase(),
        loop: false,
        started: false,
        stopped: false,
        start() { this.started = true; },
        stop() { this.stopped = true; this.onended?.(); },
      };
      created.buffers.push(src);
      return src;
    },
    createOscillator() {
      const osc = {
        ...nodeBase(),
        type: 'sine',
        frequency: param(440),
        started: false,
        stopped: false,
        start() { this.started = true; },
        stop() { this.stopped = true; this.onended?.(); },
      };
      created.oscillators.push(osc);
      return osc;
    },
    createBiquadFilter() {
      const filter = { ...nodeBase(), type: 'lowpass', frequency: param(350), Q: param(1) };
      created.filters.push(filter);
      return filter;
    },
    createDelay(maxDelayTime = 1) {
      const delay = { ...nodeBase(), maxDelayTime, delayTime: param(0) };
      created.delays.push(delay);
      return delay;
    },
    createGain() {
      const gain = { ...nodeBase(), gain: param(1) };
      created.gains.push(gain);
      return gain;
    },
    createStereoPanner() {
      const panner = { ...nodeBase(), pan: param(0) };
      created.panners.push(panner);
      return panner;
    },
  };
  return { ctx, created };
}

test('createBogSound plays quiet water while reading, adds living growth on planting, and loops cleanly', async () => {
  const { ctx, created } = fakeAudioContext();
  // Deterministic LCG so the test is reproducible while exercising real stochastic spread.
  let seed = 42;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const timers = new Map();
  const delays = [];
  let nextId = 1;
  const sound = createBogSound({
    createContext: () => ctx,
    random,
    after(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, due: ctx.currentTime + ms / 1000 });
      delays.push(ms);
      return id;
    },
    clear(id) { timers.delete(id); },
  });

  await sound.unlock();
  sound.startWater('reading');
  sound.startWater('reading'); // Idempotent while active.

  assert.equal(created.buffers.length, 0, 'ambience must not use a static noise buffer bed');
  assert.equal(created.delays.length, 3, 'mossy space uses three damped reflection taps');
  assert.equal(timers.size, 1, 'reading mode starts only the quiet water stream');

  // Master ambience bus ramps to a genuinely quiet level (< 0.5).
  const ambienceMaster = created.gains.find(g => g.gain.events.some(e => e[0] === 'lin' && e[1] > 0 && e[1] <= 0.5));
  assert.ok(ambienceMaster, 'expected quiet ambience master gain ramp <= 0.5');

  // Volume slider updates top-level output gain smoothly.
  sound.setVolume(0.25);
  assert.ok(created.gains[0].gain.events.some(e => e[0] === 'lin' && e[1] > 0 && e[1] < 0.5));
  sound.setVolume(0.6);

  // Run reading water loop for several events.
  for (let i = 0; i < 8; i++) {
    const [nextIdKey, nextTimer] = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
    timers.delete(nextIdKey);
    ctx.currentTime = nextTimer.due;
    nextTimer.fn();
  }
  const readingOscs = created.oscillators.length;
  assert.ok(readingOscs >= 6, 'expected stochastic upward-chirping water droplets while reading');
  assert.equal(
    created.oscillators.filter(o => o.frequency.events.length === 2 && o.frequency.events[1][1] < o.frequency.events[0][1] * 1.02).length,
    0,
    'reading mode should not emit verdant growth blooms yet',
  );

  // Transition to planting mode: growth + verdant streams awaken alongside the water loop.
  sound.startWater('planting');
  sound.startWater('planting'); // Idempotent once growing.
  assert.equal(timers.size, 3, 'planting adds botanical growth and verdant breath loops');

  for (let i = 0; i < 20; i++) {
    const [nextIdKey, nextTimer] = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
    timers.delete(nextIdKey);
    ctx.currentTime = nextTimer.due;
    nextTimer.fn();
  }

  assert.equal(created.buffers.length, 0, 'no noise buffers created during active ambience');
  const plantingOscs = created.oscillators.slice(readingOscs);
  const slowBlooms = plantingOscs.filter(o => {
    const events = o.frequency.events;
    return events.length === 2 && events[1][1] > events[0][1] && events[1][1] < events[0][1] * 1.02;
  });
  assert.ok(slowBlooms.length >= 3, 'planting mode should emit gentle upward-blooming verdant harmonics');

  // Transient browser audio suspension should not kill the stochastic loops.
  const beforeSuspend = timers.size;
  ctx.state = 'suspended';
  const [suspKey, suspTimer] = [...timers.entries()][0];
  timers.delete(suspKey);
  ctx.currentTime = suspTimer.due;
  suspTimer.fn();
  assert.equal(timers.size, beforeSuspend, 'suspended context reschedules instead of stopping the loop');
  ctx.state = 'running';

  assert.ok(new Set(delays.map(d => Math.round(d))).size >= 10, 'expected non-uniform stochastic delays');

  const countBeforeSilence = created.oscillators.length;
  sound.silence();
  assert.equal(timers.size, 0, 'silence cancels all pending stochastic timers');
  assert.ok(created.delays.every(d => !d.connected), 'mossy space nodes disconnect after silence fade');
  assert.equal(created.oscillators.length, countBeforeSilence);
});

test('twig, drop, fail, and cancel emit distinct zero-static cues with gentle ambience fade', async () => {
  const { ctx, created } = fakeAudioContext();
  let seed = 7;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const sound = createBogSound({ createContext: () => ctx, random });
  await sound.unlock();

  sound.twig();
  assert.equal(created.buffers.length, 0, 'twig uses woody modal resonance instead of white noise');
  assert.ok(created.oscillators.length >= 10, 'twig emits woody scrape grains, root settle, and sprout lift');
  const maxTwigGain = Math.max(
    ...created.gains.flatMap(g => g.gain.events.filter(e => e[0] === 'lin').map(e => e[1])),
  );
  assert.ok(maxTwigGain >= 0.1, `expected momentarily louder twig cue, got peak ${maxTwigGain}`);

  const beforeDrop = created.oscillators.length;
  sound.drop();
  const dropOscs = created.oscillators.slice(beforeDrop);
  assert.equal(dropOscs.length, 5, 'drop emits primary chirp, surface ripple, and 3-note verdant dew bloom');
  const [, f0] = dropOscs[0].frequency.events[0];
  const [, fFinal] = dropOscs[0].frequency.events.at(-1);
  assert.ok(fFinal > f0 * 1.8, 'completion drop chirps upward like a real water cavity');

  const beforeFail = created.oscillators.length;
  sound.fail();
  const failOscs = created.oscillators.slice(beforeFail);
  assert.equal(failOscs.length, 6, 'fail emits dry stick cracks, damp thud, and descending hollow sigh');
  assert.ok(
    failOscs.some(o => o.frequency.events.length >= 2 && o.frequency.events[1][1] < o.frequency.events[0][1] * 0.7),
    'fail includes downward pitch drop',
  );

  const beforeCancel = created.oscillators.length;
  sound.cancel();
  const cancelOscs = created.oscillators.slice(beforeCancel);
  assert.equal(cancelOscs.length, 6, 'cancel emits wooden set-down double knock, receding ripple, and stillness tail');
  assert.equal(created.buffers.length, 0, 'none of the terminal cues use static noise buffers');
});

test('parseDotEnv and buildTtsPayload handle quotes, comments, and expressive v3 tags', () => {
  const parsed = parseDotEnv('# comment\nELEVENLABS_API_KEY="sk-test"\nELEVENLABS_VOICE_ID=\'abc12345\'\nEMPTY=\n');
  assert.deepEqual(parsed, { ELEVENLABS_API_KEY: 'sk-test', ELEVENLABS_VOICE_ID: 'abc12345', EMPTY: '' });

  const v2 = buildTtsPayload('reply-delight', { stability: 0.42 }, 'eleven_multilingual_v2');
  assert.equal(v2.text, 'The bog remembers.');
  assert.equal(v2.voice_settings.stability, 0.32);
  assert.equal(v2.voice_settings.style, 0.25);

  const v3 = buildTtsPayload('reply', { stability: 0.42 }, 'eleven_v3');
  assert.match(v3.text, /^\[dryly/);
  assert.equal(v3.model_id, 'eleven_v3');

  assert.equal(lineCacheId('reply', 'The bog remembers.'), 'reply');
  assert.equal(lineCacheId('reply', '  The bog   remembers. '), 'reply');
  const customId = lineCacheId('reply', 'The bog remembers breakfast.');
  assert.match(customId, /^reply-t[0-9a-f]{8}$/);
  assert.equal(buildTtsPayload('reply', { stability: 0.42 }, 'eleven_v3', 'The bog remembers breakfast.').text, 'The bog remembers breakfast.');
  assert.throws(() => buildTtsPayload('reply', {}, 'eleven_multilingual_v2', 'x'.repeat(MAX_LINE_CHARS + 1)));
});

async function invoke(app, method, url, body) {
  const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = Readable.from(payload);
  req.method = method;
  req.url = url;
  let status = 200;
  let headers = {};
  const chunks = [];
  const res = {
    writeHead(code, hdrs = {}) {
      status = code;
      headers = Object.fromEntries(Object.entries(hdrs).map(([k, v]) => [k.toLowerCase(), v]));
    },
    write(data) {
      if (data !== undefined) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
    },
    end(data) {
      if (data !== undefined) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
    },
  };
  await app(req, res);
  const buffer = Buffer.concat(chunks);
  return {
    status,
    headers,
    text: () => buffer.toString('utf8'),
    json: () => JSON.parse(buffer.toString('utf8')),
  };
}

test('server keeps keys server-side, gates community voices on API key, and caches auditions', async () => {
  const tempDemo = mkdtempSync(join(tmpdir(), 'bog-demo-'));
  try {
    // 1. Without an API key: premade list works, community is disabled, no secret leaked.
    const noKeyApp = createApp({
      demoDir: tempDemo,
      env: { apiKey: '', voiceId: '', modelId: 'eleven_multilingual_v2' },
    });
    const noKeyCfg = (await invoke(noKeyApp, 'GET', '/api/config')).json();
    assert.equal(noKeyCfg.hasApiKey, false);
    assert.equal(noKeyCfg.communityEnabled, false);
    assert.deepEqual(noKeyCfg.premadeVoices.map(v => v.slug), ['callum', 'lily', 'bill']);

    const commRes = await invoke(noKeyApp, 'GET', '/api/community?q=gravelly');
    assert.equal(commRes.status, 403);

    const travRes = await invoke(noKeyApp, 'GET', '/..%2F..%2F.env');
    assert.ok(travRes.status === 403 || travRes.status === 404);

    // 2. With an API key: community search works, audition synthesizes + caches, no key/raw ID leaked.
    let ttsCalls = 0;
    const mockFetch = async (url, init) => {
      assert.equal(init.headers['xi-api-key'], 'secret-key-never-expose');
      if (url.includes('/shared-voices')) {
        return new Response(JSON.stringify({
          voices: [{
            voice_id: 'comm12345678',
            public_owner_id: 'owner12345678',
            name: 'Grandpa Georg',
            descriptive: 'crackly',
            age: 'old',
            preview_url: 'https://example.test/georg.mp3',
          }],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/text-to-speech/')) {
        ttsCalls++;
        return new Response(Buffer.from('ID3-fake-mp3'), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const keyedApp = createApp({
      demoDir: tempDemo,
      env: { apiKey: 'secret-key-never-expose', voiceId: 'privateVoice9999', modelId: 'eleven_multilingual_v2' },
      fetchImpl: mockFetch,
    });

    const cfgRes = await invoke(keyedApp, 'GET', '/api/config');
    const cfgText = cfgRes.text();
    assert.ok(!cfgText.includes('secret-key-never-expose'), 'API key must never appear in /api/config');
    assert.ok(!cfgText.includes('privateVoice9999'), 'raw ELEVENLABS_VOICE_ID must stay server-side');
    const cfg = JSON.parse(cfgText);
    assert.equal(cfg.communityEnabled, true);
    assert.equal(cfg.premadeVoices[0].slug, 'env-voice');

    const comm = (await invoke(keyedApp, 'GET', '/api/community?q=Grandpa%20Georg')).json();
    assert.equal(comm.enabled, true);
    assert.equal(comm.voices[0].name, 'Grandpa Georg');

    const first = await invoke(keyedApp, 'POST', '/api/audition', { voiceSlug: 'callum', lineKey: 'reply' });
    assert.equal(first.status, 200);
    assert.equal(first.headers['x-bog-cache'], 'miss');
    assert.equal(ttsCalls, 1);

    const second = await invoke(keyedApp, 'POST', '/api/audition', { voiceSlug: 'callum', lineKey: 'reply' });
    assert.equal(second.status, 200);
    assert.equal(second.headers['x-bog-cache'], 'hit');
    assert.equal(second.headers['x-bog-cache-id'], 'reply');
    assert.equal(ttsCalls, 1, 'second read should come from disk cache');

    const emptyText = await invoke(keyedApp, 'POST', '/api/audition', { voiceSlug: 'callum', lineKey: 'reply', text: '   ' });
    assert.equal(emptyText.status, 400);

    const longText = await invoke(keyedApp, 'POST', '/api/audition', {
      voiceSlug: 'callum',
      lineKey: 'reply',
      text: 'a'.repeat(MAX_LINE_CHARS + 1),
    });
    assert.equal(longText.status, 400);

    const customLine = 'The bog remembers what you planted.';
    const customFirst = await invoke(keyedApp, 'POST', '/api/audition', {
      voiceSlug: 'callum',
      lineKey: 'reply',
      text: customLine,
    });
    assert.equal(customFirst.status, 200);
    assert.equal(customFirst.headers['x-bog-cache'], 'miss');
    assert.equal(customFirst.headers['x-bog-cache-id'], lineCacheId('reply', customLine));
    assert.equal(ttsCalls, 2, 'edited text should synthesize separately from default cache');

    const customSecond = await invoke(keyedApp, 'POST', '/api/audition', {
      voiceSlug: 'callum',
      lineKey: 'reply',
      text: `  ${customLine}  `,
    });
    assert.equal(customSecond.status, 200);
    assert.equal(customSecond.headers['x-bog-cache'], 'hit');
    assert.equal(ttsCalls, 2, 'normalized edited text should hit hash-keyed cache');

    const defaultStillCached = await invoke(keyedApp, 'POST', '/api/audition', { voiceSlug: 'callum', lineKey: 'reply' });
    assert.equal(defaultStillCached.status, 200);
    assert.equal(defaultStillCached.headers['x-bog-cache'], 'hit');
    assert.equal(ttsCalls, 2, 'default clip remains intact after custom text synthesis');

    const cfgAfter = (await invoke(keyedApp, 'GET', '/api/config')).json();
    assert.equal(cfgAfter.maxLineChars, MAX_LINE_CHARS);
    assert.ok(cfgAfter.cached.callum.includes('reply'));
    assert.ok(cfgAfter.cached.callum.includes(lineCacheId('reply', customLine)));
  } finally {
    rmSync(tempDemo, { recursive: true, force: true });
  }
});

test('local repo endpoints report prerequisites, validate path, and stream SSE stages', async () => {
  const tempDemo = mkdtempSync(join(tmpdir(), 'bog-local-'));
  try {
    const app = createApp({
      demoDir: tempDemo,
      env: { apiKey: '', voiceId: '', modelId: 'eleven_multilingual_v2' },
      localPrereqs: async () => ({
        ready: true,
        git: true,
        bd: true,
        swamp: true,
        swampAuth: { authenticated: true, username: 'tester' },
        message: 'Ready: git, bd, and Swamp signed in as tester.',
      }),
      runLocal: async ({ repoPath, onStage }) => {
        if (repoPath === 'bad') throw new Error('Target repository does not have Beads initialized');
        onStage({ state: 'reading', message: 'Scanning repo...' });
        onStage({ state: 'planting', message: 'Planting Bead...' });
        return {
          runId: 'run-123',
          reused: false,
          scan: { repoPath, repoName: 'demo/repo', branch: 'main', headSha: 'abc1234', category: 'readme-stub', rationale: 'Found stub.', signals: {}, task: { title: 'Finish stub', description: 'Details', externalRef: 'seeps:local:demo-repo:readme-stub:try:v1' } },
          bead: { id: 'demo-1', title: 'Finish stub', status: 'open', externalRef: 'seeps:local:demo-repo:readme-stub:try:v1' },
        };
      },
    });

    const statusRes = await invoke(app, 'GET', '/api/local/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.json().ready, true);

    const missingPath = await invoke(app, 'POST', '/api/local/run', { repoPath: '   ' });
    assert.equal(missingPath.status, 400);

    const runRes = await invoke(app, 'POST', '/api/local/run', { repoPath: '/tmp/my-repo', prompt: 'Compost it' });
    assert.equal(runRes.status, 200);
    assert.match(runRes.headers['content-type'], /text\/event-stream/);
    const body = runRes.text();
    assert.match(body, /event: stage[\s\S]*"state":"reading"/);
    assert.match(body, /event: stage[\s\S]*"state":"planting"/);
    assert.match(body, /event: done[\s\S]*"id":"demo-1"/);

    const errRes = await invoke(app, 'POST', '/api/local/run', { repoPath: 'bad' });
    assert.equal(errRes.status, 200);
    assert.match(errRes.text(), /event: error[\s\S]*Beads initialized/);
  } finally {
    rmSync(tempDemo, { recursive: true, force: true });
  }
});
