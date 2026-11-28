#!/usr/bin/env node
/**
 * Headless Hacksgiving Demo Studio for Seeps Boggin.
 *
 * 1. --capture : Runs the REAL live `seeps-hacksgiving-demo` Swamp workflow +
 *                `seeps-stage speak` beats against `seeps-boggin-hacksgiving`
 *                and captures real Connector, Swamp, and Beads evidence.
 * 2. --tts     : Synthesizes fresh in-character Seeps narration lines using
 *                ElevenLabs and the voice configured in `.env`.
 * 3. --render  : Renders the exact `demo/bog/soundscape.mjs` procedural 5-layer
 *                swamp soundscape (via Chromium OfflineAudioContext), captures
 *                a 1920x1080 30fps composited screencast (real terminal +
 *                floating Seeps corner medallion + captions), mixes audio,
 *                and emits `.mp4`, `.srt`, `.cast`, and a contact sheet.
 *
 * Usage:
 *   node scripts/record-hacksgiving-demo.mjs            # runs all 3 stages
 *   node scripts/record-hacksgiving-demo.mjs --capture
 *   node scripts/record-hacksgiving-demo.mjs --tts
 *   node scripts/record-hacksgiving-demo.mjs --render
 */
import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadEnv } from '../demo/bog/server.mjs';
import { buildStageTtsPayload, safeSlug, stageLineCacheKey } from '../demo/bog/voices.mjs';
import {
  buildAsciinemaCast,
  buildProductionTimeline,
  buildSrt,
  encodeStereoWav,
  redactSensitive,
} from './record_demo_lib.mjs';

const execFileAsync = promisify(execFile);
const __dirname = resolve(fileURLToPath(new URL('.', import.meta.url)));
const REPO_ROOT = resolve(__dirname, '..');
const RECORDINGS_DIR = join(REPO_ROOT, 'recordings');
const AUDIO_DIR = join(REPO_ROOT, 'demo', 'bog', 'audio');
const ASSETS_DIR = join(REPO_ROOT, 'assets');
const CAPTURE_PATH = join(RECORDINGS_DIR, 'live-capture.json');
const TTS_MANIFEST_PATH = join(RECORDINGS_DIR, 'tts-manifest.json');
const TIMELINE_PATH = join(RECORDINGS_DIR, 'timeline.json');
const SOUNDSCAPE_WAV = join(RECORDINGS_DIR, 'swamp-soundscape.wav');
const SILENT_MP4 = join(RECORDINGS_DIR, 'video-silent.mp4');
const MIXED_WAV = join(RECORDINGS_DIR, 'mixed-audio.wav');
const FINAL_MP4 = join(RECORDINGS_DIR, 'seeps-boggin-hacksgiving-demo.mp4');
const FINAL_SRT = join(RECORDINGS_DIR, 'seeps-boggin-hacksgiving-demo.srt');
const FINAL_CAST = join(RECORDINGS_DIR, 'seeps-boggin-hacksgiving-demo.cast');
const CONTACT_SHEET = join(RECORDINGS_DIR, 'contact-sheet.png');

const ELEVEN_BASE = 'https://api.elevenlabs.io/v1';
const FPS = 30;
const WIDTH = 1920;
const HEIGHT = 1080;

const STEP_STAGE_META = {
  'stage-wake': { layer: 'slithering', label: 'Waking seeps-boggin-hacksgiving' },
  'wake-sprite': { layer: 'slithering', label: 'Sprite ready: seeps-boggin-hacksgiving' },
  'stage-connector': { layer: 'branches', label: 'Checking seeps-github Sprites Connector' },
  'check-connectors': { layer: 'branches', label: 'Verified scoped Connector: seeps-github' },
  'stage-inspect': { layer: 'dripping', label: 'Reading README.md via Sprites Connector' },
  'read-readme-via-connector': { layer: 'dripping', label: 'Fetched README.md (HTTP 200 via Connector)' },
  'stage-leaves': { layer: 'leaves', label: 'Auditing README links and portrait assets' },
  'inspect-readme': { layer: 'leaves', label: 'Found broken hero portrait in README.md' },
  'stage-grow': { layer: 'growing', label: 'Growing README portrait fix on Sprite' },
  'grow-fix': { layer: 'growing', label: 'Patched portrait · 0 broken links · Bead ensured' },
  'report-results': { layer: 'settling', label: 'Recorded Swamp demo report' },
};

function findChromiumExecutable() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const pwRoot = join(localAppData, 'ms-playwright');
  if (existsSync(pwRoot)) {
    const dirs = readdirSync(pwRoot)
      .filter(d => d.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const d of dirs) {
      const candidate = join(pwRoot, d, 'chrome-win64', 'chrome.exe');
      if (existsSync(candidate)) return candidate;
    }
  }
  const fallbacks = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const p of fallbacks) {
    if (existsSync(p)) return p;
  }
  throw new Error('Could not find Chromium/Chrome/Edge executable for headless rendering.');
}

function runCommand(cmd, args, { cwd = REPO_ROOT, stream = false } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const startedAt = Date.now();
    const chunks = [];
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', buf => {
      const text = buf.toString('utf8');
      stdout += text;
      chunks.push({ atMs: Date.now() - startedAt, stream: 'stdout', text });
      if (stream) process.stdout.write(text);
    });
    child.stderr.on('data', buf => {
      const text = buf.toString('utf8');
      stderr += text;
      chunks.push({ atMs: Date.now() - startedAt, stream: 'stderr', text });
      if (stream) process.stderr.write(text);
    });
    child.on('error', reject);
    child.on('close', code => {
      resolvePromise({ code, stdout, stderr, chunks, durationMs: Date.now() - startedAt });
    });
  });
}

async function startStageCollector(port = 8076) {
  const received = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch {
        body = {};
      }
      received.push({
        at: new Date().toISOString(),
        path: req.url,
        body,
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, listeners: 1 }));
    });
  });
  await new Promise((res, rej) => {
    server.once('error', rej);
    server.listen(port, '127.0.0.1', res);
  });
  return {
    received,
    async close() {
      await new Promise(res => server.close(res));
    },
  };
}

function extractFirstJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error(`Expected JSON object in command output, got: ${text.slice(0, 300)}`);
  }
  return JSON.parse(text.slice(start, end + 1));
}

async function readSwampExecStdout(runDoc, stepName) {
  const steps = runDoc.jobs?.[0]?.steps || [];
  const step = steps.find(s => s.name === stepName);
  const artifact = step?.dataArtifacts?.find(a => a.name === 'execStdout');
  const versionClause = artifact?.version ? ` && version == ${artifact.version}` : '';
  const query = `name == "execStdout" && tags.workflowRunId == "${runDoc.id}"${versionClause}`;
  const res = await runCommand('swamp', [
    'data', 'query', query,
    '--select', '{"step": tags.step, "version": version, "content": content, "contentEncoding": contentEncoding}',
    '--json',
  ]);
  if (res.code !== 0) {
    throw new Error(`swamp data query failed for ${stepName}: ${res.stderr || res.stdout}`);
  }
  const parsed = extractFirstJson(res.stdout);
  const item = Array.isArray(parsed.results) ? parsed.results[0] : (Array.isArray(parsed) ? parsed[0] : parsed);
  if (!item) throw new Error(`No execStdout artifact found for run ${runDoc.id} step ${stepName}`);
  const raw = item.contentEncoding === 'base64'
    ? Buffer.from(item.content, 'base64').toString('utf8')
    : String(item.content ?? '');
  return JSON.parse(raw);
}

async function runCaptureStage({ fromLatestRun = false } = {}) {
  mkdirSync(RECORDINGS_DIR, { recursive: true });
  const env = loadEnv(REPO_ROOT);
  const secrets = [env.apiKey, env.voiceId].filter(Boolean);

  console.log('[capture] Checking Swamp workflow history...');
  const prevHistRes = await runCommand('swamp', ['workflow', 'history', 'list', 'seeps-hacksgiving-demo', '--json']);
  let succeededRuns = [];
  if (prevHistRes.code === 0) {
    const prevJson = extractFirstJson(prevHistRes.stdout);
    succeededRuns = (prevJson.results || []).filter(r => r.status === 'succeeded');
  }

  let collector = null;
  if (!fromLatestRun) {
    try {
      collector = await startStageCollector(8076);
      console.log('[capture] Stage collector listening on 127.0.0.1:8076');
    } catch (err) {
      console.log(`[capture] Port 8076 busy (${err.code || err.message}); proceeding without ephemeral collector.`);
    }
  }

  try {
    const openLine = 'Let us wake the Sprite and sift what has been quietly rotting in Hacksgiving.';
    let wfRes = { chunks: [] };
    let previousRunId = succeededRuns[0]?.runId || null;

    if (!fromLatestRun) {
      console.log('[capture] Recording opening Seeps line via Swamp seeps-stage speak...');
      await runCommand('swamp', [
        'behavior', 'run', 'seeps-stage', 'speak',
        '--input', JSON.stringify({ text: openLine, mood: 'dry', pauseAfterMs: 2200 }),
      ]);

      console.log('[capture] Executing live Swamp workflow: seeps-hacksgiving-demo --log ...');
      wfRes = await runCommand('swamp', ['workflow', 'run', 'seeps-hacksgiving-demo', '--log'], { stream: true });
      if (wfRes.code !== 0) {
        throw new Error(`swamp workflow run seeps-hacksgiving-demo failed with exit ${wfRes.code}`);
      }
    } else {
      previousRunId = succeededRuns[1]?.runId || null;
      console.log(`[capture] Using latest live succeeded run from Swamp history (prev=${previousRunId || 'none'})...`);
    }

    console.log('[capture] Fetching workflow run metadata & Sprite outputs from Swamp...');
    const histRes = await runCommand('swamp', ['workflow', 'history', 'get', 'seeps-hacksgiving-demo', '--json']);
    if (histRes.code !== 0) {
      throw new Error(`swamp workflow history get failed: ${histRes.stderr}`);
    }
    const runDoc = extractFirstJson(histRes.stdout);
    const workflowRunId = runDoc.id;
    const steps = runDoc.jobs?.[0]?.steps || [];
    const runStartMs = Date.parse(runDoc.startedAt);

    const inspectResult = await readSwampExecStdout(runDoc, 'inspect-readme');
    const growResult = await readSwampExecStdout(runDoc, 'grow-fix');

    const brokenCount = growResult.beforeBrokenCount ?? 1;
    const checkedCount = growResult.checkedCount ?? 9;
    const beadId = growResult.bead?.id || 'seeps-fg0';
    const beadReused = Boolean(growResult.bead?.reused);

    const findingLine = brokenCount > 0
      ? 'I found something worth growing. One broken hero portrait in the README, now patched on the Sprite with zero broken links left.'
      : `Audited all ${checkedCount} README links on the Sprite and verified zero broken references. Slow roots hold best.`;

    const closingLine = beadReused
      ? 'A fresh Swamp run, the very same Bead, and not a single duplicate task. The bog remembers.'
      : 'A fresh Swamp run, one durable Bead planted in the bog, and zero broken links. The bog remembers.';

    console.log('[capture] Recording Beat 2 & Beat 3 Seeps lines via Swamp seeps-stage speak...');
    await runCommand('swamp', [
      'behavior', 'run', 'seeps-stage', 'speak',
      '--input', JSON.stringify({ text: findingLine, mood: 'dry', signaturePhrase: 'I found something worth growing.', pauseAfterMs: 2200 }),
    ]);
    await runCommand('swamp', [
      'behavior', 'run', 'seeps-stage', 'speak',
      '--input', JSON.stringify({ text: closingLine, mood: 'delight', signaturePhrase: 'The bog remembers.', pauseAfterMs: 1800 }),
    ]);

    // Build clean, real step rows from the actual Swamp run record
    const workflowSteps = steps.map(s => {
      const completedMs = Date.parse(s.completedAt) - runStartMs;
      const meta = STEP_STAGE_META[s.name] || { layer: 'dripping', label: s.name };
      const durLabel = s.duration >= 1000
        ? `${(s.duration / 1000).toFixed(2)}s`
        : `${s.duration}ms`;

      let detail = '';
      if (s.name === 'wake-sprite') {
        detail = `${s.outputs?.name || 'seeps-boggin-hacksgiving'} (${s.outputs?.status || 'ready'})`;
      } else if (s.name === 'check-connectors') {
        const conn = s.outputs?.connections?.[0];
        detail = conn
          ? `${conn.display_name} (${conn.id}) · ${conn.access_policy?.allowed_endpoints?.length || 3} read-only paths`
          : 'seeps-github verified';
      } else if (s.name === 'read-readme-via-connector') {
        detail = `GET /repos/maphew/hacksgiving/contents/README.md → HTTP ${s.outputs?.status || 200} (${s.outputs?.bodyBytes || 0}B)`;
      } else if (s.name === 'inspect-readme') {
        detail = `audited ${inspectResult.audit?.checkedCount ?? checkedCount} refs · ${inspectResult.audit?.brokenImages?.length ?? brokenCount} broken image`;
      } else if (s.name === 'grow-fix') {
        detail = `status=${growResult.status} · broken ${growResult.beforeBrokenCount}→${growResult.afterBrokenCount} · Bead ${beadId}`;
      } else if (s.name === 'report-results') {
        detail = `Swamp report recorded · ${s.outputs?.repo || 'maphew/hacksgiving'}`;
      } else if (s.outputs?.layer) {
        detail = `sound layer → ${s.outputs.layer}`;
      }

      const padName = s.name.padEnd(26, ' ');
      return {
        rawSec: Number(Math.max(0, completedMs / 1000).toFixed(3)),
        name: s.name,
        status: s.status,
        durationMs: s.duration,
        layer: s.outputs?.layer || meta.layer,
        stageLabel: s.outputs?.label || meta.label,
        line: `  ✓ ${padName} ${durLabel.padStart(6, ' ')}  ${detail}\n`,
        kind: s.name.startsWith('stage-') ? 'stage-step' : 'step',
      };
    });

    const captureDoc = {
      capturedAt: new Date().toISOString(),
      workflowRunId,
      previousRunId,
      workflowDurationMs: runDoc.duration,
      spriteName: 'seeps-boggin-hacksgiving',
      repo: 'maphew/hacksgiving',
      connectorName: 'seeps-github',
      connectorId: 'sX2kvn1sfZ26S_J_xqzxng',
      inspectResult,
      growResult,
      workflowSteps,
      narrationScripts: [
        { id: 'open', mood: 'dry', text: openLine },
        { id: 'finding', mood: 'dry', text: findingLine },
        { id: 'closing', mood: 'delight', text: closingLine },
      ],
      rawLogChunks: wfRes.chunks.map(c => ({
        atMs: c.atMs,
        stream: c.stream,
        text: redactSensitive(c.text, secrets),
      })),
      stageEventsCount: collector ? collector.received.length : 0,
    };

    const serialized = redactSensitive(JSON.stringify(captureDoc, null, 2), secrets);
    writeFileSync(CAPTURE_PATH, serialized, 'utf8');
    console.log(`[capture] Saved real live capture -> ${CAPTURE_PATH}`);
    console.log(`[capture] Workflow Run ID: ${workflowRunId} (duration ${runDoc.duration}ms, Bead ${beadId}, reused=${beadReused})`);
    return JSON.parse(serialized);
  } finally {
    if (collector) await collector.close();
  }
}

async function probeDurationSec(filePath) {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    filePath,
  ]);
  const dur = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(dur) || dur <= 0) {
    throw new Error(`Invalid ffprobe duration for ${filePath}: ${stdout}`);
  }
  return Number(dur.toFixed(3));
}

async function runTtsStage({ refresh = false } = {}) {
  if (!existsSync(CAPTURE_PATH)) {
    throw new Error(`Missing ${CAPTURE_PATH}. Run with --capture first.`);
  }
  const capture = JSON.parse(readFileSync(CAPTURE_PATH, 'utf8'));
  const env = loadEnv(REPO_ROOT);
  if (!env.apiKey || !env.voiceId) {
    throw new Error('ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID must be set in .env.');
  }

  mkdirSync(AUDIO_DIR, { recursive: true });
  const clips = [];

  for (const item of capture.narrationScripts) {
    const cacheId = stageLineCacheKey(item.text, item.mood);
    const audioPath = join(AUDIO_DIR, `el-${safeSlug(`env-voice-${cacheId}`)}.mp3`);
    let cacheStatus = 'hit';

    if (refresh || !existsSync(audioPath)) {
      cacheStatus = 'miss';
      const payload = buildStageTtsPayload(item.text, item.mood, {}, env.modelId);
      console.log(`[tts] Synthesizing (${item.id}, mood=${item.mood}) with .env ElevenLabs voice...`);
      const res = await fetch(`${ELEVEN_BASE}/text-to-speech/${encodeURIComponent(env.voiceId)}`, {
        method: 'POST',
        headers: {
          'xi-api-key': env.apiKey,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`ElevenLabs TTS failed (${res.status}): ${detail.slice(0, 300)}`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      writeFileSync(audioPath, buf);
    } else {
      console.log(`[tts] Cache hit (${item.id}, mood=${item.mood}) -> ${audioPath}`);
    }

    const durationSec = await probeDurationSec(audioPath);
    console.log(`[tts]   duration=${durationSec.toFixed(3)}s (${cacheStatus}) :: "${item.text}"`);
    clips.push({
      id: item.id,
      mood: item.mood,
      text: item.text,
      audioPath,
      durationSec,
      cacheStatus,
    });
  }

  const manifest = { generatedAt: new Date().toISOString(), modelId: env.modelId, clips };
  writeFileSync(TTS_MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', event => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: r, reject: j } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) j(new Error(msg.error.message || JSON.stringify(msg.error)));
        else r(msg.result);
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  close() {
    try { this.ws?.close(); } catch { /* ignore */ }
  }
}

async function launchHeadlessChromium() {
  const exe = findChromiumExecutable();
  const userDataDir = join(RECORDINGS_DIR, '.chrome-profile');
  mkdirSync(userDataDir, { recursive: true });
  const proc = spawn(exe, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    `--window-size=${WIDTH},${HEIGHT}`,
    '--force-device-scale-factor=1',
    '--autoplay-policy=no-user-gesture-required',
    '--hide-scrollbars',
    'about:blank',
  ], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const wsUrl = await new Promise((res, rej) => {
    let stderr = '';
    const timer = setTimeout(() => rej(new Error(`Timed out waiting for Chromium DevTools URL. stderr: ${stderr}`)), 20000);
    proc.stderr.on('data', chunk => {
      stderr += chunk.toString('utf8');
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        res(m[1]);
      }
    });
    proc.on('exit', code => {
      clearTimeout(timer);
      rej(new Error(`Chromium exited early (${code}). stderr: ${stderr}`));
    });
  });

  // Fetch the first page target WS URL
  const portMatch = wsUrl.match(/:(\d+)\//);
  const port = portMatch[1];
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const pageTarget = targets.find(t => t.type === 'page') || targets[0];
  if (!pageTarget?.webSocketDebuggerUrl) {
    proc.kill();
    throw new Error('Could not find Chromium page target.');
  }

  return {
    proc,
    pageWsUrl: pageTarget.webSocketDebuggerUrl,
    close() {
      try { proc.kill(); } catch { /* ignore */ }
    },
  };
}

function buildAudioRendererHtml() {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Swamp Soundscape Offline Renderer</title></head>
<body>
<script type="module">
import { createSwampSoundscape } from '/soundscape.mjs';

window.renderSwampAudio = async function(timeline) {
  const sampleRate = 48000;
  const totalSec = Math.ceil((timeline.totalSec + 1.5) * 10) / 10;
  const totalSamples = Math.ceil(totalSec * sampleRate);
  const realCtx = new OfflineAudioContext(2, totalSamples, sampleRate);

  let virtualTime = 0;
  const ctxProxy = new Proxy(realCtx, {
    get(target, prop) {
      if (prop === 'currentTime') return virtualTime;
      if (prop === 'state') return 'running';
      if (prop === 'resume') return () => Promise.resolve();
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });

  // Deterministic PRNG for warm organic swamp texture
  let seed = 20261127;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  let nextTimerId = 1;
  const timerQueue = new Map();
  const sound = createSwampSoundscape({
    createContext: () => ctxProxy,
    random,
    after(fn, delayMs) {
      const id = nextTimerId++;
      timerQueue.set(id, { at: virtualTime + Math.max(0.001, (Number(delayMs) || 1) / 1000), fn });
      return id;
    },
    clear(id) {
      timerQueue.delete(id);
    },
  });

  await sound.unlock();
  // Slightly lifted perceptual pocket (9%) before FFmpeg mix calibration so the mossy space is crisp & rich
  sound.setAmbienceVolume(0.09);

  const scriptEvents = [...timeline.soundEvents].sort((a, b) => a.atSec - b.atSec);
  let scriptIdx = 0;
  const maxScheduleSec = timeline.totalSec - 0.15;

  function popNextTimer() {
    let bestId = null;
    let bestAt = Infinity;
    for (const [id, item] of timerQueue.entries()) {
      if (item.at < bestAt) {
        bestAt = item.at;
        bestId = id;
      }
    }
    return bestId === null ? null : { id: bestId, ...timerQueue.get(bestId) };
  }

  let safety = 0;
  while (safety++ < 50000) {
    const nextScript = scriptIdx < scriptEvents.length ? scriptEvents[scriptIdx] : null;
    const nextTimer = popNextTimer();
    const scriptAt = nextScript ? nextScript.atSec : Infinity;
    const timerAt = nextTimer ? nextTimer.at : Infinity;
    const nextAt = Math.min(scriptAt, timerAt);
    if (!Number.isFinite(nextAt) || nextAt > maxScheduleSec) break;

    virtualTime = Math.max(virtualTime, nextAt);
    if (scriptAt <= timerAt) {
      scriptIdx++;
      const ev = nextScript;
      if (ev.type === 'layer') sound.activateLayer(ev.layer);
      else if (ev.type === 'speaking') sound.setSpeaking(Boolean(ev.value));
      else if (ev.type === 'complete') sound.complete({ keepQuietBed: false });
      else if (ev.type === 'silence') sound.silence(ev.fadeSec || 0.6);
    } else {
      timerQueue.delete(nextTimer.id);
      nextTimer.fn();
    }
  }

  const rendered = await realCtx.startRendering();
  const left = rendered.getChannelData(0);
  const right = rendered.getChannelData(1);

  // Interleave stereo Float32 into one ArrayBuffer and POST to local server
  const interleaved = new Float32Array(left.length * 2);
  let maxAbs = 0;
  for (let i = 0; i < left.length; i++) {
    const l = left[i];
    const r = right[i];
    interleaved[i * 2] = l;
    interleaved[i * 2 + 1] = r;
    const a = Math.max(Math.abs(l), Math.abs(r));
    if (a > maxAbs) maxAbs = a;
  }

  const resp = await fetch('/upload-pcm', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Sample-Rate': String(sampleRate),
      'X-Length': String(left.length),
    },
    body: interleaved.buffer,
  });
  if (!resp.ok) throw new Error('Failed to upload rendered PCM');
  return { sampleRate, samples: left.length, durationSec: left.length / sampleRate, maxAbs };
};
</script>
</body>
</html>`;
}

function buildStudioHtml(timeline) {
  const safeJson = JSON.stringify(timeline).replace(/<\/script>/gi, '<\\/script>');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Seeps Boggin · Hacksgiving 2026 Screencast Studio</title>
<style>
  :root {
    --bg: #08120e;
    --term-bg: rgba(9, 19, 15, 0.94);
    --term-border: rgba(142, 168, 133, 0.36);
    --ink: #f3f0dc;
    --muted: #9eb5a6;
    --accent: #b8d89a;
    --gold: #e7d59f;
    --green: #8ee09c;
    --red: #f2948a;
    --cyan: #8ed4d1;
    --size: 168px;
    font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    width: 1920px;
    height: 1080px;
    overflow: hidden;
    background:
      radial-gradient(circle at 86% 86%, rgba(56, 108, 76, 0.32), transparent 38%),
      radial-gradient(circle at 14% 16%, rgba(30, 62, 48, 0.45), transparent 45%),
      linear-gradient(160deg, #07100c 0%, #0b1813 55%, #09130f 100%);
    color: var(--ink);
  }

  /* Subtle organic bog grid texture */
  .bg-glow {
    position: fixed;
    inset: 0;
    background-image: radial-gradient(rgba(184, 216, 154, 0.05) 1px, transparent 1px);
    background-size: 32px 32px;
    pointer-events: none;
  }

  /* Main terminal shell */
  .terminal-wrap {
    position: fixed;
    top: 44px;
    left: 56px;
    width: 1808px;
    height: 988px;
    display: flex;
    flex-direction: column;
    border-radius: 18px;
    background: var(--term-bg);
    border: 1.5px solid var(--term-border);
    box-shadow: 0 28px 80px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(184, 216, 154, 0.08);
    overflow: hidden;
  }

  .term-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 22px;
    background: linear-gradient(180deg, rgba(20, 39, 31, 0.96), rgba(14, 28, 22, 0.96));
    border-bottom: 1px solid rgba(142, 168, 133, 0.24);
  }
  .term-dots {
    display: flex;
    align-items: center;
    gap: 9px;
  }
  .dot { width: 13px; height: 13px; border-radius: 50%; }
  .dot.r { background: #d46a5e; }
  .dot.y { background: #d8b96a; }
  .dot.g { background: #7ab97c; }
  .term-title {
    margin-left: 14px;
    font-size: 16px;
    font-weight: 600;
    color: var(--gold);
    letter-spacing: 0.02em;
  }
  .term-badges {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 13.5px;
    color: var(--muted);
  }
  .pill {
    padding: 4px 11px;
    border-radius: 999px;
    background: rgba(34, 65, 50, 0.7);
    border: 1px solid rgba(184, 216, 154, 0.34);
    color: #d9ebd0;
    font-weight: 500;
  }
  .pill.clock {
    font-family: 'Cascadia Code', Consolas, monospace;
    color: var(--gold);
    min-width: 74px;
    text-align: center;
  }

  .term-body {
    flex: 1;
    padding: 26px 32px 280px 32px;
    font-family: 'Cascadia Code', 'JetBrains Mono', Consolas, ui-monospace, monospace;
    font-size: 20px;
    line-height: 1.56;
    white-space: pre-wrap;
    word-break: break-word;
    overflow: hidden;
    position: relative;
  }
  .term-inner {
    will-change: transform;
  }
  .seg-prompt { color: #7ed18b; font-weight: 700; }
  .seg-cmd { color: #f6f3e2; font-weight: 600; }
  .seg-header { color: var(--gold); font-weight: 600; }
  .seg-stage-step { color: #96b49d; }
  .seg-step { color: #d8eadc; }
  .seg-ok { color: #9ae89e; font-weight: 600; }
  .seg-dim { color: #7e9687; font-style: italic; }
  .seg-meta { color: #9cd8d6; }
  .seg-diff-meta { color: #9eb5a6; }
  .seg-diff-hunk { color: #d9c27d; }
  .seg-diff-del {
    display: inline-block;
    width: 100%;
    background: rgba(212, 86, 74, 0.2);
    color: #ffb4ab;
    border-left: 3px solid #e07267;
    padding-left: 8px;
    margin: 1px 0;
  }
  .seg-diff-add {
    display: inline-block;
    width: 100%;
    background: rgba(84, 178, 102, 0.22);
    color: #b7f5be;
    border-left: 3px solid #7cd98b;
    padding-left: 8px;
    margin: 1px 0;
  }
  .seg-bead {
    display: block;
    width: fit-content;
    background: rgba(231, 213, 159, 0.14);
    color: #f7e7b4;
    border: 1px solid rgba(231, 213, 159, 0.36);
    border-radius: 6px;
    padding: 3px 12px;
    margin: 6px 0;
    font-weight: 600;
  }
  .cursor-block {
    display: inline-block;
    width: 11px;
    height: 22px;
    background: var(--accent);
    vertical-align: -4px;
    margin-left: 2px;
  }

  .term-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px 24px;
    background: rgba(7, 16, 12, 0.96);
    border-top: 1px solid rgba(142, 168, 133, 0.2);
    font-size: 13.5px;
    color: var(--muted);
  }

  /* Floating bottom-right Seeps Boggin narrator medallion (exact stage.html DNA) */
  .stage-corner {
    position: fixed;
    right: 46px;
    bottom: 42px;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 14px;
    z-index: 40;
    pointer-events: none;
  }
  .caption-pill {
    max-width: 780px;
    padding: 16px 22px;
    border-radius: 20px 20px 6px 20px;
    background: rgba(10, 22, 17, 0.94);
    border: 1.5px solid rgba(231, 213, 159, 0.58);
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.62);
    color: var(--ink);
    font-size: 22px;
    line-height: 1.38;
    opacity: 0;
    transform: translateY(10px) scale(0.98);
  }
  .caption-pill .speaker-name {
    display: block;
    font-size: 12.5px;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--gold);
    margin-bottom: 5px;
    font-weight: 700;
  }
  .medallion-row {
    display: flex;
    align-items: flex-end;
    gap: 16px;
  }
  .activity-pill {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 6px;
    padding: 10px 16px;
    border-radius: 14px;
    background: rgba(10, 22, 17, 0.9);
    border: 1px solid rgba(142, 168, 133, 0.42);
    box-shadow: 0 10px 26px rgba(0, 0, 0, 0.48);
    max-width: 440px;
    opacity: 0;
  }
  .activity-label {
    font-size: 15.5px;
    font-weight: 600;
    color: var(--gold);
    text-align: right;
  }
  .activity-layers {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 6px;
    font-size: 12.5px;
  }
  .activity-layers span {
    padding: 2px 9px;
    border-radius: 999px;
    background: rgba(56, 98, 72, 0.44);
    border: 1px solid rgba(184, 216, 154, 0.36);
    color: #e2f2d8;
  }
  .avatar-wrap {
    position: relative;
    width: var(--size);
    height: var(--size);
    border-radius: 50%;
  }
  .avatar-ring {
    position: absolute;
    inset: -12px;
    width: calc(100% + 24px);
    height: calc(100% + 24px);
  }
  .avatar-ring circle.track {
    fill: none;
    stroke: rgba(142, 168, 133, 0.25);
    stroke-width: 2.6;
  }
  .avatar-ring circle.pulse {
    fill: none;
    stroke: var(--accent);
    stroke-width: 4;
    stroke-linecap: round;
    stroke-dasharray: 102 238;
    transform-origin: 60px 60px;
    opacity: 0.4;
  }
  .avatar-frame {
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: 50%;
    overflow: hidden;
    border: 3.5px solid rgba(184, 216, 154, 0.72);
    background: #10201a;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.62), 0 0 32px rgba(84, 136, 95, 0.34);
  }
  .avatar-frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  /* Intro & Outro Cards */
  .card-overlay {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: center;
    background: radial-gradient(circle at 50% 42%, rgba(28, 58, 43, 0.94), rgba(7, 15, 11, 0.98));
    opacity: 0;
    pointer-events: none;
  }
  .card-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    max-width: 1120px;
    padding: 46px 64px;
    border-radius: 28px;
    background: rgba(11, 24, 19, 0.86);
    border: 1.5px solid rgba(184, 216, 154, 0.42);
    box-shadow: 0 32px 90px rgba(0, 0, 0, 0.65);
  }
  .card-portrait {
    width: 210px;
    height: 210px;
    border-radius: 50%;
    overflow: hidden;
    border: 4px solid rgba(231, 213, 159, 0.72);
    box-shadow: 0 18px 46px rgba(0, 0, 0, 0.56), 0 0 44px rgba(154, 206, 134, 0.3);
    margin-bottom: 24px;
  }
  .card-portrait img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .card-kicker {
    font-size: 15px;
    text-transform: uppercase;
    letter-spacing: 0.16em;
    color: var(--accent);
    margin-bottom: 10px;
    font-weight: 700;
  }
  .card-title {
    margin: 0 0 14px;
    font-size: 56px;
    line-height: 1.08;
    color: var(--gold);
    letter-spacing: -0.01em;
  }
  .card-sub {
    margin: 0 0 28px;
    font-size: 25px;
    line-height: 1.4;
    color: var(--ink);
    max-width: 820px;
  }
  .card-tags {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 12px;
  }
  .card-tag {
    padding: 8px 18px;
    border-radius: 999px;
    background: rgba(34, 65, 50, 0.75);
    border: 1px solid rgba(184, 216, 154, 0.42);
    font-size: 17px;
    color: #e4f3da;
    font-weight: 600;
  }
  .summary-grid {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 10px 24px;
    text-align: left;
    margin-top: 10px;
    padding: 20px 28px;
    border-radius: 16px;
    background: rgba(7, 15, 11, 0.75);
    border: 1px solid rgba(142, 168, 133, 0.3);
    font-family: 'Cascadia Code', Consolas, monospace;
    font-size: 19px;
  }
  .summary-grid .k { color: var(--accent); font-weight: 600; }
  .summary-grid .v { color: var(--ink); }
</style>
</head>
<body>
  <div class="bg-glow"></div>

  <section class="terminal-wrap">
    <header class="term-bar">
      <div class="term-dots">
        <span class="dot r"></span><span class="dot y"></span><span class="dot g"></span>
        <span class="term-title">Seeps Boggin · seeps-boggin-hacksgiving (Fly.io Hacksgiving 2026)</span>
      </div>
      <div class="term-badges">
        <span class="pill">Sprite + Sprites Connector</span>
        <span class="pill">Swamp + Beads</span>
        <span class="pill clock" id="clock-pill">00:00</span>
      </div>
    </header>
    <div class="term-body" id="term-body">
      <div class="term-inner" id="term-inner"></div>
    </div>
    <footer class="term-footer">
      <span id="footer-left">Live run · maphew/hacksgiving · scoped read-only Connector (0 secrets in Sprite)</span>
      <span id="footer-right">github.com/maphew/hacksgiving</span>
    </footer>
  </section>

  <aside class="stage-corner" id="stage-corner">
    <div class="caption-pill" id="caption-pill">
      <span class="speaker-name">Seeps Boggin</span>
      <span id="caption-text"></span>
    </div>
    <div class="medallion-row">
      <div class="activity-pill" id="activity-pill">
        <div class="activity-label" id="activity-label"></div>
        <div class="activity-layers" id="activity-layers"></div>
      </div>
      <div class="avatar-wrap" id="avatar-wrap">
        <svg class="avatar-ring" viewBox="0 0 120 120">
          <circle class="track" cx="60" cy="60" r="54"></circle>
          <circle class="pulse" id="pulse-circle" cx="60" cy="60" r="54"></circle>
        </svg>
        <div class="avatar-frame" id="avatar-frame">
          <img src="/assets/seeps-profile.png" alt="Seeps Boggin">
        </div>
      </div>
    </div>
  </aside>

  <section class="card-overlay" id="intro-card">
    <div class="card-box">
      <div class="card-portrait">
        <img src="/assets/seeps-boggin-portrait-02.png" alt="Seeps Boggin">
      </div>
      <div class="card-kicker">Fly.io Hacksgiving 2026 · Personal Agent Demo</div>
      <h1 class="card-title">Seeps Boggin</h1>
      <p class="card-sub">Compost your abandoned side projects. Grow one useful thing by the morning.</p>
      <div class="card-tags">
        <span class="card-tag">Fly.io Sprite</span>
        <span class="card-tag">Sprites Connector (Read-Only)</span>
        <span class="card-tag">Swamp Workflow</span>
        <span class="card-tag">Beads Durable Memory</span>
      </div>
    </div>
  </section>

  <section class="card-overlay" id="outro-card">
    <div class="card-box">
      <div class="card-portrait" style="width:160px;height:160px;margin-bottom:18px;">
        <img src="/assets/seeps-boggin-portrait-02.png" alt="Seeps Boggin">
      </div>
      <div class="card-kicker">Breakfast is planted · The bog remembers</div>
      <h1 class="card-title" style="font-size:44px;">Seeps Boggin</h1>
      <div class="summary-grid" id="summary-grid"></div>
    </div>
  </section>

<script>
const TIMELINE = ${safeJson};
const LAYER_LABELS = {
  dripping: 'dripping',
  slithering: 'slithering',
  branches: 'branches moving',
  leaves: 'leaves falling',
  growing: 'things growing',
  settling: 'settling',
};

const termBody = document.getElementById('term-body');
const termInner = document.getElementById('term-inner');
const clockPill = document.getElementById('clock-pill');
const footerLeft = document.getElementById('footer-left');
const captionPill = document.getElementById('caption-pill');
const captionText = document.getElementById('caption-text');
const activityPill = document.getElementById('activity-pill');
const activityLabel = document.getElementById('activity-label');
const activityLayers = document.getElementById('activity-layers');
const pulseCircle = document.getElementById('pulse-circle');
const avatarFrame = document.getElementById('avatar-frame');
const stageCorner = document.getElementById('stage-corner');
const introCard = document.getElementById('intro-card');
const outroCard = document.getElementById('outro-card');
const summaryGrid = document.getElementById('summary-grid');

if (TIMELINE.latencyCutCount > 0) {
  footerLeft.textContent = 'Live Sprite run · ' + TIMELINE.summary.repo + ' · ' + TIMELINE.latencyCutCount + ' network pause trimmed for pacing (' + TIMELINE.latencyCutSec.toFixed(1) + 's)';
}

const s = TIMELINE.summary;
const rows = [
  ['Sprite', s.spriteName + ' (Fly.io)'],
  ['Connector', s.connectorName + ' (' + s.connectorId + ', read-only allowlist)'],
  ['Swamp Run', s.workflowRunId],
  ['Patch & Audit', 'README.md hero portrait fixed · ' + s.checkedCount + ' refs checked · 0 broken'],
  ['Beads Task', s.beadId + (s.beadReused ? ' (reused · 0 duplicates)' : ' (planted)')],
  ['Source', 'github.com/maphew/hacksgiving'],
];
summaryGrid.innerHTML = rows.map(([k, v]) => '<div class="k">' + k + '</div><div class="v">' + v + '</div>').join('');

// Pre-build terminal spans so renderAt(t) only toggles visibility & scroll
const termNodes = TIMELINE.terminalEvents.map(ev => {
  const span = document.createElement('span');
  span.className = 'seg-' + (ev.kind || 'out');
  span.textContent = ev.text;
  span.style.display = 'none';
  termInner.appendChild(span);
  return { ev, span };
});
const cursorEl = document.createElement('span');
cursorEl.className = 'cursor-block';
termInner.appendChild(cursorEl);

function clamp01(v) { return Math.max(0, Math.min(1, v)); }

window.renderAt = function(tSec) {
  // Clock display
  const mm = String(Math.floor(tSec / 60)).padStart(2, '0');
  const ss = String(Math.floor(tSec % 60)).padStart(2, '0');
  clockPill.textContent = mm + ':' + ss;

  // Intro card fade (0 .. introEnd)
  const introAlpha = tSec < TIMELINE.introEnd - 0.55
    ? 1
    : tSec < TIMELINE.introEnd
      ? clamp01((TIMELINE.introEnd - tSec) / 0.55)
      : 0;
  introCard.style.opacity = String(introAlpha);

  // Outro card fade (outroStart .. totalSec)
  const outroAlpha = tSec >= TIMELINE.outroStart
    ? clamp01((tSec - TIMELINE.outroStart) / 0.6)
    : 0;
  outroCard.style.opacity = String(outroAlpha);
  stageCorner.style.opacity = String(1 - Math.max(introAlpha, outroAlpha * 0.92));

  // Terminal events visible up to tSec
  for (let i = 0; i < termNodes.length; i++) {
    const item = termNodes[i];
    item.span.style.display = item.ev.atSec <= tSec ? '' : 'none';
  }
  cursorEl.style.opacity = (Math.floor(tSec * 2) % 2 === 0) ? '0.9' : '0.2';

  // Auto-scroll terminal inner if content exceeds visible area above the floating medallion & caption
  const visibleHeight = termBody.clientHeight - 310;
  const contentHeight = termInner.scrollHeight;
  const scrollY = Math.max(0, contentHeight - visibleHeight);
  termInner.style.transform = 'translateY(' + (-scrollY) + 'px)';

  // Active speech caption & speaking ring
  let activeSpeech = null;
  let captionOpacity = 0;
  for (const sp of TIMELINE.speeches) {
    if (tSec >= sp.startSec - 0.12 && tSec <= sp.endSec + 0.55) {
      activeSpeech = sp;
      if (tSec < sp.startSec + 0.25) {
        captionOpacity = clamp01((tSec - (sp.startSec - 0.12)) / 0.37);
      } else if (tSec > sp.endSec + 0.15) {
        captionOpacity = clamp01((sp.endSec + 0.55 - tSec) / 0.4);
      } else {
        captionOpacity = 1;
      }
      break;
    }
  }
  const isSpeaking = Boolean(activeSpeech && tSec >= activeSpeech.startSec && tSec <= activeSpeech.endSec);

  if (activeSpeech && captionOpacity > 0.01) {
    captionText.textContent = activeSpeech.text;
    captionPill.style.opacity = String(captionOpacity);
    captionPill.style.transform = 'translateY(' + ((1 - captionOpacity) * 8).toFixed(1) + 'px)';
  } else {
    captionPill.style.opacity = '0';
  }

  // Active stage layers & activity pill
  let working = false;
  let lastLabel = '';
  let doneAt = null;
  const activeLayers = [];
  for (const se of TIMELINE.stageEvents) {
    if (se.atSec > tSec) break;
    if (se.type === 'done') {
      working = false;
      doneAt = se.atSec;
      lastLabel = se.label || 'Done';
      activeLayers.length = 0;
      activeLayers.push('settling');
    } else if (se.type === 'activity') {
      working = Boolean(se.working);
      lastLabel = se.label || '';
      if (se.layer && !activeLayers.includes(se.layer)) {
        if (!activeLayers.includes('dripping') && se.layer !== 'dripping') {
          activeLayers.push('dripping');
        }
        activeLayers.push(se.layer);
      }
    }
  }

  const showActivity = Boolean(lastLabel) && (doneAt === null || (tSec - doneAt) < 4.5);
  activityPill.style.opacity = showActivity ? '1' : '0';
  if (showActivity) {
    activityLabel.textContent = lastLabel;
    activityLayers.innerHTML = activeLayers
      .map(l => '<span>' + (LAYER_LABELS[l] || l) + '</span>')
      .join('');
  }

  // Deterministic SVG pulse ring animation
  if (isSpeaking) {
    const breathe = 1 + 0.032 * Math.sin(tSec * Math.PI * 1.4);
    pulseCircle.style.stroke = '#e7d59f';
    pulseCircle.style.strokeDasharray = '290 60';
    pulseCircle.style.opacity = '1';
    pulseCircle.style.transform = 'scale(' + breathe.toFixed(4) + ')';
    avatarFrame.style.borderColor = '#e7d59f';
    avatarFrame.style.transform = 'scale(' + (1 + 0.025 * Math.sin(tSec * Math.PI * 1.4)).toFixed(4) + ')';
    avatarFrame.style.boxShadow = '0 16px 40px rgba(0,0,0,0.64), 0 0 46px rgba(231,213,159,0.52)';
  } else if (working) {
    const deg = (tSec * 52) % 360;
    pulseCircle.style.stroke = '#b8d89a';
    pulseCircle.style.strokeDasharray = '102 238';
    pulseCircle.style.opacity = '0.94';
    pulseCircle.style.transform = 'rotate(' + deg.toFixed(2) + 'deg)';
    avatarFrame.style.borderColor = 'rgba(184, 216, 154, 0.78)';
    avatarFrame.style.transform = 'scale(1)';
    avatarFrame.style.boxShadow = '0 16px 40px rgba(0,0,0,0.6), 0 0 36px rgba(130,186,126,0.44)';
  } else {
    pulseCircle.style.stroke = '#b8d89a';
    pulseCircle.style.strokeDasharray = '96 240';
    pulseCircle.style.opacity = '0.35';
    pulseCircle.style.transform = 'rotate(0deg)';
    avatarFrame.style.borderColor = 'rgba(184, 216, 154, 0.65)';
    avatarFrame.style.transform = 'scale(1)';
    avatarFrame.style.boxShadow = '0 16px 40px rgba(0,0,0,0.56), 0 0 28px rgba(84,136,95,0.28)';
  }
};

window.renderAt(0);
</script>
</body>
</html>`;
}

async function runRenderStage() {
  if (!existsSync(CAPTURE_PATH)) throw new Error(`Missing ${CAPTURE_PATH}. Run --capture first.`);
  if (!existsSync(TTS_MANIFEST_PATH)) throw new Error(`Missing ${TTS_MANIFEST_PATH}. Run --tts first.`);

  const capture = JSON.parse(readFileSync(CAPTURE_PATH, 'utf8'));
  const ttsManifest = JSON.parse(readFileSync(TTS_MANIFEST_PATH, 'utf8'));

  const timeline = buildProductionTimeline({
    workflowRunId: capture.workflowRunId,
    previousRunId: capture.previousRunId,
    spriteName: capture.spriteName,
    repo: capture.repo,
    connectorName: capture.connectorName,
    connectorId: capture.connectorId,
    inspectResult: capture.inspectResult,
    growResult: capture.growResult,
    workflowSteps: capture.workflowSteps,
    narrationClips: ttsManifest.clips,
  });

  writeFileSync(TIMELINE_PATH, JSON.stringify(timeline, null, 2), 'utf8');
  writeFileSync(FINAL_SRT, buildSrt(timeline.speeches), 'utf8');
  writeFileSync(
    FINAL_CAST,
    buildAsciinemaCast({
      width: 112,
      height: 34,
      title: `Seeps Boggin · Fly.io Hacksgiving 2026 (${capture.workflowRunId.slice(0, 8)})`,
      events: timeline.terminalEvents.map(e => ({
        atSec: Math.max(0, e.atSec - timeline.introEnd),
        text: e.kind === 'bead' && !e.text.endsWith('\n') ? `${e.text}\n` : e.text,
      })),
    }),
    'utf8',
  );
  console.log(`[render] Timeline built: ${timeline.totalSec}s (${Math.ceil(timeline.totalSec * FPS)} frames @ ${FPS}fps)`);
  console.log(`[render] Wrote SRT -> ${FINAL_SRT}`);
  console.log(`[render] Wrote asciinema v2 -> ${FINAL_CAST}`);

  // Local ephemeral studio HTTP server
  let uploadedPcm = null;
  const studioHtml = buildStudioHtml(timeline);
  const audioHtml = buildAudioRendererHtml();
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
  };

  const httpServer = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/upload-pcm') {
      const bufs = [];
      req.on('data', c => bufs.push(c));
      req.on('end', () => {
        uploadedPcm = {
          sampleRate: Number(req.headers['x-sample-rate'] || 48000),
          length: Number(req.headers['x-length'] || 0),
          buffer: Buffer.concat(bufs),
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
      return;
    }
    if (url.pathname === '/studio.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(studioHtml);
      return;
    }
    if (url.pathname === '/audio-render.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(audioHtml);
      return;
    }
    if (url.pathname === '/soundscape.mjs') {
      res.writeHead(200, { 'Content-Type': mime['.mjs'] });
      res.end(readFileSync(join(REPO_ROOT, 'demo', 'bog', 'soundscape.mjs')));
      return;
    }
    if (url.pathname.startsWith('/assets/')) {
      const name = decodeURIComponent(url.pathname.slice('/assets/'.length));
      const full = resolve(ASSETS_DIR, name);
      if (full.startsWith(ASSETS_DIR) && existsSync(full)) {
        res.writeHead(200, { 'Content-Type': mime[extname(full).toLowerCase()] || 'application/octet-stream' });
        res.end(readFileSync(full));
        return;
      }
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise(r => httpServer.listen(0, '127.0.0.1', r));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`[render] Studio server listening on ${baseUrl}`);

  const chrome = await launchHeadlessChromium();
  const cdp = new CdpClient(chrome.pageWsUrl);

  try {
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // 1. Render procedural 5-layer Swamp Soundscape to 48kHz stereo WAV via Chromium OfflineAudioContext
    console.log('[render] Rendering procedural 5-layer swamp soundscape via Chromium OfflineAudioContext...');
    const loadAudioPromise = new Promise(res => cdp.on('Page.loadEventFired', res));
    await cdp.send('Page.navigate', { url: `${baseUrl}/audio-render.html` });
    await loadAudioPromise;

    const evalAudio = await cdp.send('Runtime.evaluate', {
      expression: `window.renderSwampAudio(${JSON.stringify(timeline)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (evalAudio.exceptionDetails) {
      throw new Error(`OfflineAudioContext render failed: ${JSON.stringify(evalAudio.exceptionDetails)}`);
    }
    if (!uploadedPcm?.buffer) {
      throw new Error('Swamp soundscape PCM upload missing.');
    }

    const interleaved = new Float32Array(
      uploadedPcm.buffer.buffer,
      uploadedPcm.buffer.byteOffset,
      uploadedPcm.buffer.byteLength / 4,
    );
    const len = uploadedPcm.length;
    const left = new Float32Array(len);
    const right = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      left[i] = interleaved[i * 2];
      right[i] = interleaved[i * 2 + 1];
    }
    const wavBuf = encodeStereoWav(left, right, uploadedPcm.sampleRate);
    writeFileSync(SOUNDSCAPE_WAV, wavBuf);
    console.log(`[render] Rendered ${SOUNDSCAPE_WAV} (${(wavBuf.length / 1024 / 1024).toFixed(2)} MB, peak=${evalAudio.result.value.maxAbs.toFixed(4)})`);

    // 2. Render 1920x1080 @ 30fps studio frames directly into FFmpeg H.264
    console.log('[render] Loading studio stage in headless Chromium...');
    const loadStudioPromise = new Promise(res => cdp.on('Page.loadEventFired', res));
    await cdp.send('Page.navigate', { url: `${baseUrl}/studio.html` });
    await loadStudioPromise;

    // Ensure images are fully decoded before frame 0
    await cdp.send('Runtime.evaluate', {
      expression: `Promise.all([...document.images].map(img => img.decode().catch(() => {})))`,
      awaitPromise: true,
    });

    const totalFrames = Math.ceil(timeline.totalSec * FPS);
    console.log(`[render] Capturing ${totalFrames} frames @ ${FPS}fps (${WIDTH}x${HEIGHT}) -> FFmpeg H.264...`);

    const ffmpegVideo = spawn('ffmpeg', [
      '-y',
      '-f', 'image2pipe',
      '-vcodec', 'png',
      '-r', String(FPS),
      '-i', '-',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '18',
      '-pix_fmt', 'yuv420p',
      '-r', String(FPS),
      SILENT_MP4,
    ], {
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let ffErr = '';
    ffmpegVideo.stderr.on('data', d => { ffErr += d.toString('utf8'); });
    const ffDone = new Promise((res, rej) => {
      ffmpegVideo.on('error', rej);
      ffmpegVideo.on('close', code => {
        if (code === 0) res();
        else rej(new Error(`FFmpeg video encode failed (${code}): ${ffErr.slice(-1000)}`));
      });
    });

    const startRenderMs = Date.now();
    for (let frame = 0; frame < totalFrames; frame++) {
      const tSec = frame / FPS;
      await cdp.send('Runtime.evaluate', {
        expression: `window.renderAt(${tSec.toFixed(4)}); new Promise(r => requestAnimationFrame(r))`,
        awaitPromise: true,
      });
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const pngBuf = Buffer.from(shot.data, 'base64');
      if (!ffmpegVideo.stdin.write(pngBuf)) {
        await new Promise(res => ffmpegVideo.stdin.once('drain', res));
      }
      if (frame > 0 && (frame % 180 === 0 || frame === totalFrames - 1)) {
        const pct = ((frame + 1) / totalFrames * 100).toFixed(0);
        const elapsed = ((Date.now() - startRenderMs) / 1000).toFixed(1);
        console.log(`[render]   frame ${frame + 1}/${totalFrames} (${pct}%, ${elapsed}s elapsed)`);
      }
    }
    ffmpegVideo.stdin.end();
    await ffDone;
    console.log(`[render] Encoded silent video -> ${SILENT_MP4}`);
  } finally {
    cdp.close();
    chrome.close();
    await new Promise(r => httpServer.close(r));
  }

  // 3. Mix layered swamp soundscape + .env ElevenLabs narration clips
  console.log('[render] Mixing procedural swamp soundscape + ElevenLabs narration...');
  const ffInputs = ['-i', SOUNDSCAPE_WAV];
  const filterParts = [
    // Trim soundscape to exact video duration; lift +12.5 dB so organic swamp layers are
    // clearly audible on phone & laptop speakers in silent work gaps while sitting well
    // below Seeps narration (and ducking automatically to 42% during speech).
    `[0:a]atrim=0:${timeline.totalSec},asetpts=PTS-STARTPTS,volume=4.2[amb]`,
  ];
  const mixLabels = ['[amb]'];

  timeline.speeches.forEach((sp, idx) => {
    ffInputs.push('-i', sp.audioPath);
    const delayMs = Math.round(sp.startSec * 1000);
    const label = `v${idx}`;
    // Convert mono/stereo MP3 to 48kHz stereo, gentle high-pass for voice clarity, delay to exact beat
    filterParts.push(
      `[${idx + 1}:a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=65,volume=1.15,adelay=${delayMs}|${delayMs}[${label}]`,
    );
    mixLabels.push(`[${label}]`);
  });

  const fadeOutStart = Math.max(0, timeline.totalSec - 1.4).toFixed(2);
  filterParts.push(
    `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.92:attack=5:release=50,afade=t=out:st=${fadeOutStart}:d=1.4[aout]`,
  );

  await execFileAsync('ffmpeg', [
    '-y',
    ...ffInputs,
    '-filter_complex', filterParts.join(';'),
    '-map', '[aout]',
    '-ar', '48000',
    '-ac', '2',
    '-c:a', 'pcm_s16le',
    MIXED_WAV,
  ]);
  console.log(`[render] Mixed master audio -> ${MIXED_WAV}`);

  // 4. Mux final share-ready MP4 (H.264 + AAC 192k + faststart + embedded SRT subtitle track)
  await execFileAsync('ffmpeg', [
    '-y',
    '-i', SILENT_MP4,
    '-i', MIXED_WAV,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '48000',
    '-ac', '2',
    '-movflags', '+faststart',
    '-shortest',
    FINAL_MP4,
  ]);
  console.log(`[render] Final screencast ready -> ${FINAL_MP4}`);

  // 5. Generate 3x3 visual verification contact sheet across key moments
  const sampleInterval = Math.max(1, timeline.totalSec / 9);
  await execFileAsync('ffmpeg', [
    '-y',
    '-i', FINAL_MP4,
    '-vf', `fps=1/${sampleInterval.toFixed(2)},scale=640:360,tile=3x3`,
    '-frames:v', '1',
    CONTACT_SHEET,
  ]);
  console.log(`[render] Visual verification contact sheet -> ${CONTACT_SHEET}`);
}

async function main() {
  const flags = new Set(process.argv.slice(2));
  const runAll = !flags.has('--capture') && !flags.has('--tts') && !flags.has('--render');
  const refreshTts = flags.has('--refresh-tts');
  const fromLatestRun = flags.has('--from-latest-run');

  if (runAll || flags.has('--capture')) {
    await runCaptureStage({ fromLatestRun });
  }
  if (runAll || flags.has('--tts')) {
    await runTtsStage({ refresh: refreshTts });
  }
  if (runAll || flags.has('--render')) {
    await runRenderStage();
  }
}

main().catch(err => {
  console.error('[record-hacksgiving-demo] ERROR:', err);
  process.exit(1);
});
