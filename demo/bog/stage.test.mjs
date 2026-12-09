import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import {
  ACTIVE_LAYERS,
  DEFAULT_AMBIENCE_PCT,
  DEFAULT_NARRATION_PCT,
  ambienceLevelToGain,
  createSwampSoundscape,
  mapBehaviorToLayer,
} from './soundscape.mjs';
import { createApp, parseSwampOutputPath } from './server.mjs';
import { MAX_STAGE_LINE_CHARS, buildStageTtsPayload, stageLineCacheKey } from './voices.mjs';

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
      return { length, getChannelData: () => new Float32Array(length) };
    },
    createBufferSource() {
      const src = { ...nodeBase(), start() {}, stop() { this.onended?.(); } };
      created.buffers.push(src);
      return src;
    },
    createOscillator() {
      const osc = {
        ...nodeBase(),
        type: 'sine',
        frequency: param(440),
        start() {},
        stop() { this.onended?.(); },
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

test('swamp soundscape defaults to 7% ambience / 25% narration, layers all 5 organic voices, and ducks gently under speech', async () => {
  assert.ok(DEFAULT_AMBIENCE_PCT >= 5 && DEFAULT_AMBIENCE_PCT <= 8);
  assert.equal(DEFAULT_NARRATION_PCT, 25);
  assert.ok(ambienceLevelToGain(0.07) > 0.15 && ambienceLevelToGain(0.07) < 0.35);
  assert.equal(ambienceLevelToGain(0), 0);

  const { ctx, created } = fakeAudioContext();
  let seed = 1337;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const timers = new Map();
  let nextId = 1;
  const sound = createSwampSoundscape({
    createContext: () => ctx,
    random,
    after(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, due: ctx.currentTime + ms / 1000 });
      return id;
    },
    clear(id) { timers.delete(id); },
  });

  await sound.unlock();
  assert.equal(sound.isUnlocked(), true);

  for (const layer of ACTIVE_LAYERS) {
    sound.activateLayer(layer);
  }
  assert.deepEqual(sound.getActiveLayers().sort(), [...ACTIVE_LAYERS].sort());
  assert.equal(timers.size, 5, 'each of the 5 organic layers runs its own stochastic loop');
  assert.equal(created.buffers.length, 0, 'zero static noise buffers used');
  assert.equal(created.delays.length, 3, 'all layers share one 3-tap mossy reflection space');

  // Re-activating an existing layer adds an arrival moment without duplicating timers.
  const beforeRe = created.oscillators.length;
  assert.equal(sound.activateLayer('growing'), false);
  assert.equal(timers.size, 5);
  assert.ok(created.oscillators.length > beforeRe, 're-activation still plays a fresh arrival moment');

  // Speech ducks gently to ~0.42 instead of slamming to 0, then restores to 1.0.
  sound.setSpeaking(true);
  const duckGain = created.gains[0];
  assert.ok(duckGain.gain.events.some(e => e[0] === 'lin' && Math.abs(e[1] - 0.42) < 0.01));
  sound.setSpeaking(false);
  assert.ok(duckGain.gain.events.some(e => e[0] === 'lin' && e[1] === 1));

  // Pump several stochastic ticks across all 5 layers.
  for (let i = 0; i < 15; i++) {
    const [k, item] = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
    timers.delete(k);
    ctx.currentTime = item.due;
    item.fn();
  }
  assert.equal(created.buffers.length, 0);

  sound.complete();
  assert.deepEqual(sound.getActiveLayers(), [], 'completion clears active layer loops');
  assert.ok(timers.size <= 1, 'only the gentle fade-tail bus disconnect timer remains');
  for (const [k, item] of [...timers.entries()]) {
    timers.delete(k);
    item.fn();
  }
  assert.ok(created.delays.every(d => !d.connected), 'mossy space disconnects after gentle fade finishes');
});

test('mapBehaviorToLayer and parseSwampOutputPath route Swamp behaviors cleanly without echoing seeps-stage', () => {
  assert.equal(mapBehaviorToLayer('@josh/sprites/sprite', 'create', ''), 'slithering');
  assert.equal(mapBehaviorToLayer('@josh/sprites/sprite', 'gatewayList', ''), 'branches');
  assert.equal(mapBehaviorToLayer('@josh/sprites/sprite', 'readFile', ''), 'leaves');
  assert.equal(mapBehaviorToLayer('@maphew/bd', 'ensureLocalCompost', ''), 'growing');
  assert.equal(mapBehaviorToLayer('@maphew/seeps-local', 'scan', ''), 'dripping');

  assert.deepEqual(
    parseSwampOutputPath('@josh\\sprites\\sprite\\create\\abc.yaml'),
    { behavior: '@josh/sprites/sprite', method: 'create', file: 'abc.yaml' },
  );
  assert.equal(parseSwampOutputPath('@maphew/seeps-stage/emit/abc.yaml'), null);
  assert.equal(parseSwampOutputPath('ignore.txt'), null);
});

test('buildStageTtsPayload handles mood presets, v3 tags, caching keys, and character bounds', () => {
  const keyA = stageLineCacheKey('The bog remembers.', 'dry');
  const keyB = stageLineCacheKey('  The bog   remembers. ', 'dry');
  const keyC = stageLineCacheKey('The bog remembers.', 'delight');
  assert.equal(keyA, keyB);
  assert.notEqual(keyA, keyC);

  const v3 = buildStageTtsPayload('Slow roots hold best.', 'delight', {}, 'eleven_v3');
  assert.match(v3.text, /^\[warmly/);
  assert.equal(v3.voice_settings.stability, 0.32);

  assert.throws(() => buildStageTtsPayload(' ', 'dry'));
  assert.throws(() => buildStageTtsPayload('x'.repeat(MAX_STAGE_LINE_CHARS + 1), 'dry'));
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

test('stage server serves /stage + /assets safely, broadcasts SSE events & speech, and caches stage TTS', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bog-stage-root-'));
  const demoDir = join(tempRoot, 'demo', 'bog');
  const assetsDir = join(tempRoot, 'assets');
  mkdirSync(demoDir, { recursive: true });
  mkdirSync(assetsDir, { recursive: true });
  writeFileSync(join(demoDir, 'stage.html'), '<h1>Stage</h1>');
  writeFileSync(join(assetsDir, 'seeps-profile.png'), Buffer.from('PNG'));
  writeFileSync(join(tempRoot, '.env'), 'ELEVENLABS_API_KEY=secret');

  try {
    let ttsCalls = 0;
    const app = createApp({
      demoDir,
      repoRoot: tempRoot,
      env: { apiKey: 'stage-secret-key', voiceId: 'myEnvVoice1234', modelId: 'eleven_multilingual_v2' },
      fetchImpl: async (url, init) => {
        assert.equal(init.headers['xi-api-key'], 'stage-secret-key');
        assert.ok(url.includes('/text-to-speech/myEnvVoice1234'));
        ttsCalls++;
        return new Response(Buffer.from('ID3-stage-mp3'), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
      },
    });

    const stagePage = await invoke(app, 'GET', '/stage');
    assert.equal(stagePage.status, 200);
    assert.match(stagePage.text(), /Stage/);

    const avatar = await invoke(app, 'GET', '/assets/seeps-profile.png');
    assert.equal(avatar.status, 200);
    assert.equal(avatar.headers['content-type'], 'image/png');

    const assetTraversal = await invoke(app, 'GET', '/assets/..%2F.env');
    assert.ok(assetTraversal.status === 403 || assetTraversal.status === 404);

    // Connect a mock SSE listener.
    const sseReq = new EventEmitter();
    sseReq.method = 'GET';
    sseReq.url = '/api/stage/stream';
    const sseChunks = [];
    const sseRes = {
      writeHead() {},
      write(chunk) { sseChunks.push(String(chunk)); },
      end() {},
    };
    await app(sseReq, sseRes);
    assert.match(sseChunks.join(''), /event: hello/);

    const evRes = await invoke(app, 'POST', '/api/stage/event', {
      cue: 'sprite',
      behavior: '@josh/sprites/sprite',
      method: 'create',
      label: 'Raising Sprite',
    });
    assert.equal(evRes.status, 200);
    assert.equal(evRes.json().listeners, 1);
    assert.equal(evRes.json().event.layer, 'slithering');

    const spRes = await invoke(app, 'POST', '/api/stage/speak', {
      text: 'The bog remembers what grew here.',
      mood: 'delight',
      pauseAfterMs: 2200,
    });
    assert.equal(spRes.status, 200);
    assert.equal(spRes.json().speech.mood, 'delight');

    const allSse = sseChunks.join('');
    assert.match(allSse, /event: behavior[\s\S]*"layer":"slithering"/);
    assert.match(allSse, /event: speak[\s\S]*"The bog remembers what grew here\."/);
    sseReq.emit('close');

    // Stage TTS synthesizes and caches generated lines without leaking secrets.
    const tts1 = await invoke(app, 'POST', '/api/stage/tts', { text: 'Slow roots hold best.', mood: 'dry' });
    assert.equal(tts1.status, 200);
    assert.equal(tts1.headers['x-bog-cache'], 'miss');
    assert.equal(ttsCalls, 1);

    const tts2 = await invoke(app, 'POST', '/api/stage/tts', { text: 'Slow roots hold best.', mood: 'dry' });
    assert.equal(tts2.status, 200);
    assert.equal(tts2.headers['x-bog-cache'], 'hit');
    assert.equal(ttsCalls, 1);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('demo server rejects directory URLs, malformed percent-encoding, and unexpected errors without crashing', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'bog-err-root-'));
  const demoDir = join(tempRoot, 'demo', 'bog');
  const audioDir = join(demoDir, 'audio');
  const assetsDir = join(tempRoot, 'assets');
  mkdirSync(audioDir, { recursive: true });
  mkdirSync(join(assetsDir, 'nested'), { recursive: true });
  writeFileSync(join(demoDir, 'index.html'), '<h1>Bog</h1>');
  writeFileSync(join(demoDir, 'stage.html'), '<h1>Stage</h1>');

  const app = createApp({
    demoDir,
    repoRoot: tempRoot,
    env: { apiKey: '', voiceId: '', modelId: 'eleven_multilingual_v2' },
  });

  try {
    // Directory paths return 404 instead of throwing EISDIR.
    for (const path of ['/audio', '/audio/', '/assets/', '/assets/nested', '/assets/nested/', '/stage.html/extra']) {
      const res = await invoke(app, 'GET', path);
      assert.equal(res.status, 404, `expected 404 for ${path}, got ${res.status}`);
    }

    // Malformed percent-encoding and null bytes return 400 instead of throwing URIError / ERR_INVALID_ARG_VALUE.
    for (const path of ['/%ZZ', '/%E0%A4%A', '/assets/%', '/%00']) {
      const res = await invoke(app, 'GET', path);
      assert.equal(res.status, 400, `expected 400 for ${path}, got ${res.status}`);
    }

    // HEAD returns 200 with no body.
    const headRes = await invoke(app, 'HEAD', '/stage');
    assert.equal(headRes.status, 200);
    assert.equal(headRes.text(), '');

    // Unexpected internal errors return 500 rather than escaping as unhandled rejections.
    const brokenApp = createApp({
      demoDir: join(tempRoot, 'demo', 'bog'),
      repoRoot: tempRoot,
      env: null, // triggers TypeError inside /api/config
    });
    const errRes = await invoke(brokenApp, 'GET', '/api/config');
    assert.equal(errRes.status, 500);

    // End-to-end live HTTP server survives directory and malformed requests and keeps serving.
    const server = createServer(app);
    await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
    const { port } = server.address();
    try {
      const base = `http://127.0.0.1:${port}`;
      assert.equal((await fetch(`${base}/audio`)).status, 404);
      assert.equal((await fetch(`${base}/assets/`)).status, 404);
      assert.equal((await fetch(`${base}/%E0%A4%A`)).status, 400);
      const ok = await fetch(`${base}/stage`);
      assert.equal(ok.status, 200);
      assert.match(await ok.text(), /Stage/);
    } finally {
      await new Promise(resolveClose => server.close(resolveClose));
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});
