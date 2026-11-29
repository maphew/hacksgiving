#!/usr/bin/env node
/**
 * Post-production Daily-to-Master Screencast Studio for Seeps Boggin.
 *
 * Promotes lightweight Session Dailies (`recordings/dailies/<slug>/daily.json`
 * + `.cast` + stills) into full narrated 1920x1080 @ 30fps studio Master Cuts
 * (`recordings/seeps-boggin-hacksgiving-demo-takeNN.mp4`) with ElevenLabs
 * Seeps Boggin narration, 5-layer procedural swamp soundscape, animated avatar
 * + khipu cord, composited still insets, `.srt`/`.vtt` captions, and 3x3
 * contact sheets.
 *
 * Usage:
 *   node scripts/render-daily-master.mjs --all-missing --publish-site
 *   node scripts/render-daily-master.mjs --daily daily-hacksgiving-56a --publish-site
 *   node scripts/render-daily-master.mjs --all-missing --dry-run
 */
import { createServer } from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadEnv } from '../demo/bog/server.mjs';
import { buildStageTtsPayload, safeSlug, stageLineCacheKey } from '../demo/bog/voices.mjs';
import {
  buildAsciinemaCast,
  buildSrt,
  computePcmEnvelope,
  encodeStereoWav,
  formatTakeTag,
  resolveNextTakeNumber,
} from './record_demo_lib.mjs';
import {
  DAILY_STUDIO_DEFAULTS,
  buildDailyMasterTakeEntry,
  buildDailyMasterTimeline,
  buildDailyNarrationScripts,
  findDailiesWithoutMasters,
  linkDailyToMaster,
  parseAsciinemaCast,
} from './daily_master_lib.mjs';
import { srtToVtt, upsertTakeEntry } from './site_lib.mjs';

const execFileAsync = promisify(execFile);
const __dirname = resolve(fileURLToPath(new URL('.', import.meta.url)));
const REPO_ROOT = resolve(__dirname, '..');
const RECORDINGS_DIR = join(REPO_ROOT, 'recordings');
const DAILIES_DIR = join(RECORDINGS_DIR, 'dailies');
const AUDIO_DIR = join(REPO_ROOT, 'demo', 'bog', 'audio');
const ASSETS_DIR = join(REPO_ROOT, 'assets');
const SITE_DIR = join(REPO_ROOT, 'site');
const SITE_MEDIA_DIR = join(SITE_DIR, 'media');
const TAKES_PATH = join(SITE_DIR, 'takes.json');

const ELEVEN_BASE = 'https://api.elevenlabs.io/v1';
const FPS = 30;
const WIDTH = 1920;
const HEIGHT = 1080;
const REPO_URL = 'https://github.com/maphew/hacksgiving';
const RELEASE_TAG = 'demo-takes';

function parseCliArgs(argv) {
  const opts = {
    allMissing: false,
    daily: '',
    requestedTake: null,
    publishSite: false,
    dryRun: false,
    overwrite: false,
    refreshTts: false,
    introSec: DAILY_STUDIO_DEFAULTS.introSec,
    fontSize: DAILY_STUDIO_DEFAULTS.fontSize,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--all-missing') opts.allMissing = true;
    else if (arg === '--publish-site') opts.publishSite = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--overwrite') opts.overwrite = true;
    else if (arg === '--refresh-tts') opts.refreshTts = true;
    else if (arg === '--daily' && argv[i + 1]) opts.daily = argv[++i];
    else if (arg === '--take' && argv[i + 1]) opts.requestedTake = Number(argv[++i]);
    else if (arg === '--intro-sec' && argv[i + 1]) opts.introSec = Number(argv[++i]);
    else if (arg === '--font-size' && argv[i + 1]) opts.fontSize = Number(argv[++i]);
  }
  return opts;
}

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

async function launchHeadlessChromium({ width = WIDTH, height = HEIGHT } = {}) {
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
    `--window-size=${width},${height}`,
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

async function extractAudioEnvelope(filePath, fps = FPS) {
  const sampleRate = 16000;
  return new Promise((resolvePromise, reject) => {
    const proc = spawn('ffmpeg', [
      '-v', 'error',
      '-i', filePath,
      '-ac', '1',
      '-ar', String(sampleRate),
      '-f', 's16le',
      '-',
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let err = '';
    proc.stdout.on('data', c => chunks.push(c));
    proc.stderr.on('data', c => { err += c.toString('utf8'); });
    proc.on('error', reject);
    proc.on('close', code => {
      if (code !== 0) {
        reject(new Error(`ffmpeg PCM decode failed (${code}) for ${filePath}: ${err}`));
        return;
      }
      const pcm = Buffer.concat(chunks);
      resolvePromise(computePcmEnvelope(pcm, { sampleRate, fps }));
    });
  });
}

async function synthesizeNarration(scripts, { refresh = false } = {}) {
  const env = loadEnv(REPO_ROOT);
  if (!env.apiKey || !env.voiceId) {
    throw new Error('ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID must be set in .env.');
  }
  mkdirSync(AUDIO_DIR, { recursive: true });
  const clips = [];

  for (const item of scripts) {
    const cacheId = stageLineCacheKey(item.text, item.mood);
    const audioPath = join(AUDIO_DIR, `el-${safeSlug(`env-voice-${cacheId}`)}.mp3`);
    let cacheStatus = 'hit';

    if (refresh || !existsSync(audioPath)) {
      cacheStatus = 'miss';
      const payload = buildStageTtsPayload(item.text, item.mood, {}, env.modelId);
      console.log(`[daily-master:tts] Synthesizing (${item.id}, mood=${item.mood})...`);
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
      console.log(`[daily-master:tts] Cache hit (${item.id}, mood=${item.mood})`);
    }

    const durationSec = await probeDurationSec(audioPath);
    const envelope = await extractAudioEnvelope(audioPath, FPS);
    console.log(`[daily-master:tts]   ${durationSec.toFixed(2)}s (${cacheStatus}) :: "${item.text}"`);
    clips.push({
      id: item.id,
      mood: item.mood,
      text: item.text,
      audioPath,
      durationSec,
      envelope,
      envelopeFps: FPS,
      cacheStatus,
    });
  }
  return clips;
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

  let seed = 20261129 + (timeline.takeNumber || 1) * 97;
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
    clear(id) { timerQueue.delete(id); },
  });

  await sound.unlock();
  sound.setAmbienceVolume(0.09);

  const scriptEvents = [...timeline.soundEvents].sort((a, b) => a.atSec - b.atSec);
  let scriptIdx = 0;
  const maxScheduleSec = timeline.totalSec - 0.15;

  function popNextTimer() {
    let bestId = null;
    let bestAt = Infinity;
    for (const [id, item] of timerQueue.entries()) {
      if (item.at < bestAt) { bestAt = item.at; bestId = id; }
    }
    return bestId === null ? null : { id: bestId, ...timerQueue.get(bestId) };
  }

  let safety = 0;
  while (safety++ < 60000) {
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

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildDailyStudioHtml(timeline, { heroStillRoute = null } = {}) {
  const safeJson = JSON.stringify(timeline).replace(/<\/script>/gi, '<\\/script>');
  const opts = timeline.studioOptions || DAILY_STUDIO_DEFAULTS;
  const fontSize = opts.fontSize || 30;
  const captionSize = opts.captionSize || 32;
  const avatarSize = opts.avatarSize || 224;
  const canvasPx = avatarSize * 2;
  const s = timeline.summary;
  const tagsHtml = (s.beatTags && s.beatTags.length ? s.beatTags : [s.sourceDailyShortId, s.beadId, 'Terminal Cast', 'Swamp Soundscape'])
    .map(t => `<span class="card-tag">${escapeHtml(t)}</span>`)
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Seeps Boggin · Session Master Take ${s.takeNumber}</title>
<style>
  :root {
    --bg: #08120e;
    --term-bg: rgba(9, 19, 15, 0.95);
    --term-border: rgba(142, 168, 133, 0.42);
    --ink: #f5f2e0;
    --muted: #a9c1b2;
    --accent: #b8d89a;
    --gold: #ecd99f;
    --green: #8ee09c;
    --red: #f2948a;
    --cyan: #94dedb;
    --size: ${avatarSize}px;
    --term-font: ${fontSize}px;
    --caption-font: ${captionSize}px;
    font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    width: 1920px;
    height: 1080px;
    overflow: hidden;
    background:
      radial-gradient(circle at 86% 86%, rgba(56, 108, 76, 0.34), transparent 38%),
      radial-gradient(circle at 14% 16%, rgba(30, 62, 48, 0.46), transparent 45%),
      linear-gradient(160deg, #07100c 0%, #0b1813 55%, #09130f 100%);
    color: var(--ink);
  }
  .bg-glow {
    position: fixed;
    inset: 0;
    background-image: radial-gradient(rgba(184, 216, 154, 0.05) 1px, transparent 1px);
    background-size: 32px 32px;
    pointer-events: none;
  }
  .terminal-wrap {
    position: fixed;
    top: 22px;
    left: 28px;
    width: 1864px;
    height: 1036px;
    display: flex;
    flex-direction: column;
    border-radius: 18px;
    background: var(--term-bg);
    border: 2px solid var(--term-border);
    box-shadow: 0 28px 80px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(184, 216, 154, 0.09);
    overflow: hidden;
  }
  .term-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 24px;
    background: linear-gradient(180deg, rgba(22, 43, 34, 0.98), rgba(14, 29, 23, 0.98));
    border-bottom: 1.5px solid rgba(142, 168, 133, 0.28);
  }
  .term-dots { display: flex; align-items: center; gap: 10px; }
  .dot { width: 15px; height: 15px; border-radius: 50%; }
  .dot.r { background: #d46a5e; }
  .dot.y { background: #d8b96a; }
  .dot.g { background: #7ab97c; }
  .term-title {
    margin-left: 14px;
    font-size: 22px;
    font-weight: 700;
    color: var(--gold);
  }
  .term-badges { display: flex; align-items: center; gap: 10px; font-size: 18px; }
  .pill {
    padding: 5px 14px;
    border-radius: 999px;
    background: rgba(34, 65, 50, 0.78);
    border: 1.5px solid rgba(184, 216, 154, 0.4);
    color: #e4f3da;
    font-weight: 600;
  }
  .pill.cyan {
    background: rgba(20, 62, 72, 0.78);
    border-color: rgba(148, 222, 219, 0.5);
    color: #c9f6f4;
  }
  .pill.clock {
    font-family: 'Cascadia Code', Consolas, monospace;
    color: var(--gold);
    min-width: 88px;
    text-align: center;
  }
  .term-body {
    flex: 1;
    padding: 24px 32px 440px 32px;
    font-family: 'Cascadia Code', 'JetBrains Mono', Consolas, ui-monospace, monospace;
    font-size: var(--term-font);
    line-height: 1.44;
    white-space: pre-wrap;
    word-break: break-word;
    overflow: hidden;
    position: relative;
  }
  .term-inner { will-change: transform; }
  .seg-prompt { color: #84df92; font-weight: 700; }
  .seg-cmd { color: #fbf8e8; font-weight: 700; }
  .seg-header { color: var(--gold); font-weight: 700; }
  .seg-step { color: #e2f2e5; }
  .seg-ok { color: #9ff0a4; font-weight: 700; }
  .seg-dim { color: #8da898; font-style: italic; }
  .seg-meta { color: #a3e4e2; }
  .seg-diff-del {
    display: inline-block;
    width: 100%;
    background: rgba(212, 86, 74, 0.24);
    color: #ffc2ba;
    border-left: 5px solid #e6766a;
    padding: 2px 10px;
    margin: 2px 0;
    font-weight: 600;
  }
  .seg-diff-add {
    display: inline-block;
    width: 100%;
    background: rgba(84, 178, 102, 0.26);
    color: #c4f8ca;
    border-left: 5px solid #7fe08f;
    padding: 2px 10px;
    margin: 2px 0;
    font-weight: 600;
  }
  .seg-bead {
    display: block;
    width: fit-content;
    background: rgba(236, 217, 159, 0.18);
    color: #fff0be;
    border: 1.5px solid rgba(236, 217, 159, 0.48);
    border-radius: 8px;
    padding: 4px 14px;
    margin: 6px 0;
    font-weight: 700;
  }
  .cursor-block {
    display: inline-block;
    width: 15px;
    height: 30px;
    background: var(--accent);
    vertical-align: -5px;
    margin-left: 4px;
  }
  .term-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 11px 24px;
    background: rgba(7, 16, 12, 0.98);
    border-top: 1.5px solid rgba(142, 168, 133, 0.24);
    font-size: 18px;
    font-weight: 500;
    color: var(--muted);
  }
  .browser-inset {
    position: fixed;
    top: 96px;
    right: 48px;
    width: 840px;
    max-height: 590px;
    border-radius: 16px;
    background: rgba(11, 23, 18, 0.98);
    border: 2px solid rgba(236, 217, 159, 0.72);
    box-shadow: 0 26px 70px rgba(0, 0, 0, 0.8), 0 0 36px rgba(184, 216, 154, 0.22);
    overflow: hidden;
    z-index: 36;
    opacity: 0;
    transform: translateY(-12px) scale(0.96);
    pointer-events: none;
  }
  .browser-inset.portrait-inset {
    width: 390px;
    max-height: 620px;
  }
  .browser-chrome {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
    background: linear-gradient(180deg, #1b3128, #12231c);
    border-bottom: 1px solid rgba(142, 168, 133, 0.34);
  }
  .b-dots { display: flex; gap: 6px; }
  .b-dot { width: 10px; height: 10px; border-radius: 50%; }
  .b-dot.r { background: #d46a5e; }
  .b-dot.y { background: #d8b96a; }
  .b-dot.g { background: #7ab97c; }
  .b-url {
    flex: 1;
    padding: 4px 12px;
    border-radius: 8px;
    background: rgba(7, 15, 12, 0.85);
    border: 1px solid rgba(142, 168, 133, 0.28);
    font-family: 'Cascadia Code', Consolas, monospace;
    font-size: 15px;
    color: var(--gold);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .b-badge {
    padding: 3px 10px;
    border-radius: 999px;
    background: rgba(34, 175, 195, 0.24);
    border: 1px solid rgba(148, 222, 219, 0.52);
    color: #c8f7f5;
    font-size: 13px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .browser-inset img {
    width: 100%;
    max-height: 525px;
    object-fit: cover;
    object-position: top;
    display: block;
    background: #0a1410;
  }
  .inset-caption {
    padding: 8px 14px;
    font-size: 15px;
    color: #d9ece0;
    background: rgba(7, 16, 12, 0.96);
    border-top: 1px solid rgba(142, 168, 133, 0.24);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .stage-corner {
    position: fixed;
    right: 42px;
    bottom: 38px;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 14px;
    z-index: 40;
    pointer-events: none;
  }
  .caption-pill {
    max-width: 1180px;
    padding: 18px 26px;
    border-radius: 22px 22px 6px 22px;
    background: rgba(8, 19, 15, 0.96);
    border: 2px solid rgba(236, 217, 159, 0.72);
    box-shadow: 0 18px 46px rgba(0, 0, 0, 0.72);
    color: #fbf8e8;
    font-size: var(--caption-font);
    font-weight: 600;
    line-height: 1.32;
    opacity: 0;
    transform: translateY(10px) scale(0.98);
  }
  .caption-pill .speaker-name {
    display: block;
    font-size: 16px;
    text-transform: uppercase;
    letter-spacing: 0.11em;
    color: var(--gold);
    margin-bottom: 5px;
    font-weight: 800;
  }
  .medallion-row { display: flex; align-items: flex-end; gap: 18px; }
  .activity-pill {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 7px;
    padding: 12px 18px;
    border-radius: 14px;
    background: rgba(9, 20, 16, 0.94);
    border: 1.5px solid rgba(142, 168, 133, 0.48);
    box-shadow: 0 12px 28px rgba(0, 0, 0, 0.56);
    max-width: 560px;
    opacity: 0;
  }
  .activity-label { font-size: 21px; font-weight: 700; color: var(--gold); text-align: right; }
  .activity-layers { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; font-size: 16px; }
  .activity-layers span {
    padding: 3px 11px;
    border-radius: 999px;
    background: rgba(56, 98, 72, 0.5);
    border: 1px solid rgba(184, 216, 154, 0.42);
    color: #e6f5dc;
    font-weight: 600;
  }
  .activity-layers span.khipu-chip {
    background: rgba(196, 143, 71, 0.34);
    border-color: rgba(236, 217, 159, 0.7);
    color: #fff0be;
  }
  .avatar-wrap { position: relative; width: var(--size); height: var(--size); border-radius: 50%; }
  .avatar-ring { position: absolute; inset: -14px; width: calc(100% + 28px); height: calc(100% + 28px); }
  .avatar-ring circle.track { fill: none; stroke: rgba(142, 168, 133, 0.28); stroke-width: 2.8; }
  .avatar-ring circle.pulse {
    fill: none;
    stroke: var(--accent);
    stroke-width: 4.4;
    stroke-linecap: round;
    stroke-dasharray: 102 238;
    transform-origin: 60px 60px;
    opacity: 0.45;
  }
  .avatar-frame {
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: 50%;
    overflow: hidden;
    border: 4px solid rgba(184, 216, 154, 0.78);
    background: #10201a;
    box-shadow: 0 18px 46px rgba(0, 0, 0, 0.68), 0 0 36px rgba(84, 136, 95, 0.38);
  }
  .avatar-frame canvas { width: 100%; height: 100%; display: block; }
  .card-overlay {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: center;
    background: radial-gradient(circle at 50% 42%, rgba(28, 58, 43, 0.96), rgba(7, 15, 11, 0.99));
    opacity: 0;
    pointer-events: none;
  }
  .card-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    max-width: 1520px;
    width: 92%;
    padding: 42px 58px;
    border-radius: 30px;
    background: rgba(10, 22, 17, 0.92);
    border: 2px solid rgba(184, 216, 154, 0.48);
    box-shadow: 0 34px 96px rgba(0, 0, 0, 0.72);
  }
  .card-portrait {
    width: 236px;
    height: 236px;
    border-radius: 50%;
    overflow: hidden;
    border: 5px solid rgba(236, 217, 159, 0.8);
    box-shadow: 0 20px 52px rgba(0, 0, 0, 0.6), 0 0 48px rgba(154, 206, 134, 0.36);
    margin-bottom: 22px;
  }
  .card-portrait canvas { width: 100%; height: 100%; display: block; }
  .card-kicker {
    font-size: 21px;
    text-transform: uppercase;
    letter-spacing: 0.14em;
    color: var(--accent);
    margin-bottom: 10px;
    font-weight: 800;
  }
  .card-title { margin: 0 0 14px; font-size: 62px; line-height: 1.08; color: var(--gold); max-width: 1320px; }
  .card-sub { margin: 0 0 26px; font-size: 28px; line-height: 1.36; color: var(--ink); max-width: 1180px; }
  .card-tags { display: flex; flex-wrap: wrap; justify-content: center; gap: 14px; }
  .card-tag {
    padding: 10px 22px;
    border-radius: 999px;
    background: rgba(34, 65, 50, 0.82);
    border: 1.5px solid rgba(184, 216, 154, 0.48);
    font-size: 22px;
    color: #e8f6df;
    font-weight: 700;
  }
  .outro-layout { display: flex; align-items: center; gap: 34px; width: 100%; margin-top: 10px; }
  .summary-grid {
    flex: 1;
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 11px 24px;
    text-align: left;
    padding: 22px 28px;
    border-radius: 18px;
    background: rgba(7, 15, 11, 0.82);
    border: 1.5px solid rgba(142, 168, 133, 0.36);
    font-family: 'Cascadia Code', Consolas, monospace;
    font-size: 23px;
    line-height: 1.36;
  }
  .summary-grid .k { color: var(--accent); font-weight: 700; }
  .summary-grid .v { color: var(--ink); font-weight: 500; }
  .preview-card {
    width: 390px;
    flex-shrink: 0;
    padding: 14px;
    border-radius: 18px;
    background: rgba(12, 26, 20, 0.94);
    border: 2px solid rgba(236, 217, 159, 0.56);
    text-align: center;
  }
  .preview-card img {
    width: 100%;
    aspect-ratio: 16 / 10;
    object-fit: cover;
    object-position: top;
    border-radius: 10px;
    border: 1.5px solid rgba(184, 216, 154, 0.45);
    display: block;
  }
  .preview-caption { margin-top: 10px; font-size: 16px; color: var(--gold); font-weight: 700; line-height: 1.3; }
  .repo-banner {
    margin-top: 22px;
    padding: 14px 36px;
    border-radius: 999px;
    background: linear-gradient(90deg, rgba(38, 74, 55, 0.92), rgba(26, 52, 39, 0.92));
    border: 2.5px solid rgba(236, 217, 159, 0.82);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55), 0 0 28px rgba(236, 217, 159, 0.25);
    font-family: 'Cascadia Code', Consolas, monospace;
    font-size: 34px;
    font-weight: 800;
    color: #fff4c8;
  }
</style>
</head>
<body>
  <div class="bg-glow"></div>
  <img id="portrait-src" src="/assets/seeps-boggin-portrait-02.png" alt="Seeps Boggin" hidden>

  <section class="terminal-wrap">
    <header class="term-bar">
      <div class="term-dots">
        <span class="dot r"></span><span class="dot y"></span><span class="dot g"></span>
        <span class="term-title">Seeps Boggin · Master Take ${String(s.takeNumber).padStart(2, '0')} · ${escapeHtml(s.beadId)}</span>
      </div>
      <div class="term-badges">
        <span class="pill cyan">Cut from ${escapeHtml(s.sourceDailyShortId)}</span>
        <span class="pill">Beads Khipu</span>
        <span class="pill clock" id="clock-pill">00:00</span>
      </div>
    </header>
    <div class="term-body" id="term-body">
      <div class="term-inner" id="term-inner"></div>
    </div>
    <footer class="term-footer">
      <span>Post-Production Session Master · ${escapeHtml(s.sourceDailyId)} · ${escapeHtml(s.date)}</span>
      <span>${escapeHtml(s.repoUrl)}</span>
    </footer>
  </section>

  <aside class="browser-inset" id="browser-inset">
    <div class="browser-chrome">
      <div class="b-dots"><span class="b-dot r"></span><span class="b-dot y"></span><span class="b-dot g"></span></div>
      <div class="b-url" id="inset-url"></div>
      <span class="b-badge">SESSION STILL</span>
    </div>
    <img id="inset-img" src="" alt="Captured session still">
    <div class="inset-caption" id="inset-caption"></div>
  </aside>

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
          <canvas id="avatar-canvas" width="${canvasPx}" height="${canvasPx}"></canvas>
        </div>
      </div>
    </div>
  </aside>

  <section class="card-overlay" id="intro-card">
    <div class="card-box">
      <div class="card-portrait">
        <canvas id="intro-avatar-canvas" width="472" height="472"></canvas>
      </div>
      <div class="card-kicker">Fly.io Hacksgiving 2026 · Session Master · Take ${String(s.takeNumber).padStart(2, '0')} (${escapeHtml(s.sourceDailyShortId)})</div>
      <h1 class="card-title">${escapeHtml(s.title)}</h1>
      <p class="card-sub">${escapeHtml(s.tagline.length > 165 ? `${s.tagline.slice(0, 162)}...` : s.tagline)}</p>
      <div class="card-tags">${tagsHtml}</div>
    </div>
  </section>

  <section class="card-overlay" id="outro-card">
    <div class="card-box">
      <div class="card-kicker">Master Cut Sealed · The bog remembers</div>
      <h1 class="card-title" style="font-size:48px;margin-bottom:8px;">Take ${String(s.takeNumber).padStart(2, '0')} - ${escapeHtml(s.title)}</h1>
      <div class="outro-layout">
        <div class="summary-grid" id="summary-grid"></div>
        ${heroStillRoute ? `
        <div class="preview-card">
          <img src="${escapeHtml(heroStillRoute)}" alt="Session capture preview">
          <div class="preview-caption">Cut from ${escapeHtml(s.sourceDailyShortId)} · ${escapeHtml(s.beadId)}</div>
        </div>` : ''}
      </div>
      <div class="repo-banner">${escapeHtml(s.repoUrl)}</div>
    </div>
  </section>

<script type="module">
import { renderSeepsAvatar, sampleSpeechEnvelope } from '/avatar.mjs';

const TIMELINE = ${safeJson};
const LAYER_LABELS = {
  dripping: 'dripping',
  slithering: 'slithering',
  branches: 'branches moving',
  leaves: 'khipu & leaves',
  growing: 'things growing',
  settling: 'settling',
};

const portraitImg = document.getElementById('portrait-src');
const avatarCanvas = document.getElementById('avatar-canvas');
const avatarCtx = avatarCanvas.getContext('2d');
const introAvatarCanvas = document.getElementById('intro-avatar-canvas');
const introAvatarCtx = introAvatarCanvas.getContext('2d');

const termBody = document.getElementById('term-body');
const termInner = document.getElementById('term-inner');
const clockPill = document.getElementById('clock-pill');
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
const browserInset = document.getElementById('browser-inset');
const insetUrl = document.getElementById('inset-url');
const insetImg = document.getElementById('inset-img');
const insetCaption = document.getElementById('inset-caption');

const preloadedInsets = {};
for (const ev of (TIMELINE.insetEvents || [])) {
  const img = new Image();
  img.src = ev.src;
  preloadedInsets[ev.id] = img;
}
window.waitAllAssets = () => Promise.all([
  ...[...document.images].map(img => img.decode().catch(() => {})),
  ...Object.values(preloadedInsets).map(img => img.decode().catch(() => {})),
]);

const s = TIMELINE.summary;
const rows = [
  ['Master Cut', s.takeTag + ' (1920x1080 @ 30fps)'],
  ['Source Daily', s.sourceDailyShortId + ' · ' + s.sourceDailyId],
  ['Bead Acted', s.beadId + ' (' + s.date + ')'],
  ['Session Beats', s.beatsCount + ' structured beats · ' + s.stillsCount + ' still(s)'],
  ['Verification', s.testsSummary],
  ['Audio Mix', 'ElevenLabs Seeps voice + 5-layer swamp ambience'],
];
summaryGrid.innerHTML = rows.map(([k, v]) => '<div class="k">' + k + '</div><div class="v">' + v + '</div>').join('');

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
let currentInsetId = '';

window.renderAt = function(tSec) {
  const mm = String(Math.floor(tSec / 60)).padStart(2, '0');
  const ss = String(Math.floor(tSec % 60)).padStart(2, '0');
  clockPill.textContent = mm + ':' + ss;

  const introAlpha = tSec < TIMELINE.introEnd - 0.65
    ? 1
    : tSec < TIMELINE.introEnd
      ? clamp01((TIMELINE.introEnd - tSec) / 0.65)
      : 0;
  introCard.style.opacity = String(introAlpha);

  if (introAlpha > 0.01 && portraitImg.complete) {
    renderSeepsAvatar(introAvatarCtx, {
      portrait: portraitImg,
      size: introAvatarCanvas.width,
      tSec,
      working: true,
      speaking: false,
      speechAmp: 0,
      khipuWeight: tSec > 1.8 ? clamp01((tSec - 1.8) / 1.1) * 0.72 : 0,
      khipuScan: 0.25 + 0.5 * clamp01((tSec - 1.8) / 2.2),
      selectedBeadIndex: -1,
      layer: 'growing',
    });
  }

  const outroAlpha = tSec >= TIMELINE.outroStart
    ? clamp01((tSec - TIMELINE.outroStart) / 0.65)
    : 0;
  outroCard.style.opacity = String(outroAlpha);
  stageCorner.style.opacity = String(1 - Math.max(introAlpha, outroAlpha * 0.94));

  let activeInset = null;
  let insetAlpha = 0;
  for (const ev of (TIMELINE.insetEvents || [])) {
    if (tSec >= ev.startSec && tSec <= ev.endSec) {
      activeInset = ev;
      if (tSec < ev.startSec + 0.35) insetAlpha = clamp01((tSec - ev.startSec) / 0.35);
      else if (tSec > ev.endSec - 0.45) insetAlpha = clamp01((ev.endSec - tSec) / 0.45);
      else insetAlpha = 1;
      break;
    }
  }
  const effectiveInsetAlpha = insetAlpha * (1 - Math.max(introAlpha, outroAlpha));
  if (activeInset && effectiveInsetAlpha > 0.01) {
    if (currentInsetId !== activeInset.id) {
      currentInsetId = activeInset.id;
      insetUrl.textContent = activeInset.url;
      insetCaption.textContent = activeInset.title;
      insetImg.src = activeInset.src;
      const pre = preloadedInsets[activeInset.id];
      const isPortrait = pre && pre.naturalHeight > pre.naturalWidth * 1.15;
      browserInset.classList.toggle('portrait-inset', Boolean(isPortrait));
    }
    browserInset.style.opacity = String(effectiveInsetAlpha);
    browserInset.style.transform = 'translateY(' + ((1 - effectiveInsetAlpha) * -12).toFixed(1) + 'px) scale(' + (0.96 + effectiveInsetAlpha * 0.04).toFixed(3) + ')';
  } else {
    browserInset.style.opacity = '0';
  }

  for (let i = 0; i < termNodes.length; i++) {
    const item = termNodes[i];
    item.span.style.display = item.ev.atSec <= tSec ? '' : 'none';
  }
  cursorEl.style.opacity = (Math.floor(tSec * 2) % 2 === 0) ? '0.92' : '0.2';

  const visibleHeight = termBody.clientHeight - 445;
  const contentHeight = termInner.scrollHeight;
  const scrollY = Math.max(0, contentHeight - visibleHeight);
  termInner.style.transform = 'translateY(' + (-scrollY) + 'px)';

  let activeSpeech = null;
  let captionOpacity = 0;
  for (const sp of TIMELINE.speeches) {
    if (tSec >= sp.startSec - 0.12 && tSec <= sp.endSec + 0.5) {
      activeSpeech = sp;
      if (tSec < sp.startSec + 0.22) captionOpacity = clamp01((tSec - (sp.startSec - 0.12)) / 0.34);
      else if (tSec > sp.endSec + 0.12) captionOpacity = clamp01((sp.endSec + 0.5 - tSec) / 0.38);
      else captionOpacity = 1;
      break;
    }
  }
  const isSpeaking = Boolean(activeSpeech && tSec >= activeSpeech.startSec && tSec <= activeSpeech.endSec);
  const speechAmp = isSpeaking ? sampleSpeechEnvelope(activeSpeech, tSec) : 0;

  if (activeSpeech && captionOpacity > 0.01) {
    captionText.textContent = activeSpeech.text;
    captionPill.style.opacity = String(captionOpacity);
    captionPill.style.transform = 'translateY(' + ((1 - captionOpacity) * 8).toFixed(1) + 'px)';
  } else {
    captionPill.style.opacity = '0';
  }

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
        if (!activeLayers.includes('dripping') && se.layer !== 'dripping') activeLayers.push('dripping');
        activeLayers.push(se.layer);
      }
    }
  }

  let khipuWeight = 0;
  let khipuScan = 0;
  let selectedBeadIndex = -1;
  for (const ke of (TIMELINE.khipuEvents || [])) {
    if (tSec >= ke.startSec - 0.1 && tSec <= ke.endSec + 0.7) {
      if (tSec < ke.startSec + 0.65) khipuWeight = clamp01((tSec - ke.startSec) / 0.65);
      else if (tSec > ke.endSec) khipuWeight = clamp01(1 - (tSec - ke.endSec) / 0.7);
      else khipuWeight = 1;
      const scanSpan = Math.max(1.0, ke.lockSec - ke.startSec);
      const rawScan = clamp01((tSec - ke.startSec) / scanSpan);
      const targetPos = (ke.selectedBeadIndex ?? 1) / 5;
      khipuScan = rawScan < 0.75
        ? 0.08 + (rawScan / 0.75) * 0.84
        : 0.92 + (targetPos - 0.92) * ((rawScan - 0.75) / 0.25);
      if (tSec >= ke.lockSec - 0.3) selectedBeadIndex = ke.selectedBeadIndex ?? 1;
      break;
    }
  }

  const showActivity = Boolean(lastLabel) && (doneAt === null || (tSec - doneAt) < 5.0);
  activityPill.style.opacity = showActivity ? '1' : '0';
  if (showActivity) {
    activityLabel.textContent = khipuWeight > 0.35
      ? (selectedBeadIndex >= 0 ? 'Khipu locked · ' + s.beadId : 'Leafing through khipu (Beads)...')
      : lastLabel;
    const chips = activeLayers.map(l => '<span>' + (LAYER_LABELS[l] || l) + '</span>');
    if (khipuWeight > 0.25) chips.push('<span class="khipu-chip">khipu beads</span>');
    activityLayers.innerHTML = chips.join('');
  }

  if (portraitImg.complete) {
    renderSeepsAvatar(avatarCtx, {
      portrait: portraitImg,
      size: avatarCanvas.width,
      tSec,
      working,
      speaking: isSpeaking,
      speechAmp,
      khipuWeight,
      khipuScan,
      selectedBeadIndex,
      layer: activeLayers[activeLayers.length - 1] || '',
    });
  }

  if (isSpeaking) {
    const scaleRing = 1 + 0.048 * speechAmp;
    pulseCircle.style.stroke = '#ecd99f';
    pulseCircle.style.strokeDasharray = Math.round(240 + 85 * speechAmp) + ' ' + Math.round(100 - 85 * speechAmp);
    pulseCircle.style.opacity = '1';
    pulseCircle.style.transform = 'scale(' + scaleRing.toFixed(4) + ')';
    avatarFrame.style.borderColor = '#ecd99f';
    avatarFrame.style.transform = 'scale(' + (1 + 0.032 * speechAmp).toFixed(4) + ')';
    avatarFrame.style.boxShadow = '0 18px 46px rgba(0,0,0,0.68), 0 0 ' + Math.round(36 + 28 * speechAmp) + 'px rgba(236,217,159,0.65)';
  } else if (khipuWeight > 0.25) {
    const deg = (tSec * 40) % 360;
    pulseCircle.style.stroke = '#e5be6a';
    pulseCircle.style.strokeDasharray = '150 190';
    pulseCircle.style.opacity = '0.96';
    pulseCircle.style.transform = 'rotate(' + deg.toFixed(2) + 'deg)';
    avatarFrame.style.borderColor = '#e5be6a';
    avatarFrame.style.transform = 'scale(1.015)';
    avatarFrame.style.boxShadow = '0 18px 46px rgba(0,0,0,0.65), 0 0 42px rgba(229,190,106,0.48)';
  } else if (working) {
    const deg = (tSec * 52) % 360;
    pulseCircle.style.stroke = '#b8d89a';
    pulseCircle.style.strokeDasharray = '102 238';
    pulseCircle.style.opacity = '0.94';
    pulseCircle.style.transform = 'rotate(' + deg.toFixed(2) + 'deg)';
    avatarFrame.style.borderColor = 'rgba(184, 216, 154, 0.8)';
    avatarFrame.style.transform = 'scale(1)';
    avatarFrame.style.boxShadow = '0 18px 46px rgba(0,0,0,0.62), 0 0 38px rgba(130,186,126,0.45)';
  } else {
    pulseCircle.style.stroke = '#b8d89a';
    pulseCircle.style.strokeDasharray = '96 240';
    pulseCircle.style.opacity = '0.38';
    pulseCircle.style.transform = 'rotate(0deg)';
    avatarFrame.style.borderColor = 'rgba(184, 216, 154, 0.68)';
    avatarFrame.style.transform = 'scale(1)';
    avatarFrame.style.boxShadow = '0 18px 46px rgba(0,0,0,0.58), 0 0 28px rgba(84,136,95,0.28)';
  }
};

window.renderAt(0);
</script>
</body>
</html>`;
}

async function renderOneDaily({ item, takeNumber, opts }) {
  const { slug, dailyDir, dailyJsonPath, daily, manifestEntry } = item;
  const takeTag = formatTakeTag(takeNumber);
  const finalMp4 = join(RECORDINGS_DIR, `seeps-boggin-hacksgiving-demo-${takeTag}.mp4`);
  const finalSrt = join(RECORDINGS_DIR, `seeps-boggin-hacksgiving-demo-${takeTag}.srt`);
  const finalCast = join(RECORDINGS_DIR, `seeps-boggin-hacksgiving-demo-${takeTag}.cast`);
  const contactSheet = join(RECORDINGS_DIR, `${takeTag}-contact-sheet.png`);
  const avatarStrip = join(RECORDINGS_DIR, `${takeTag}-avatar-strip.png`);
  const timelinePath = join(RECORDINGS_DIR, `${takeTag}-timeline.json`);
  const soundscapeWav = join(RECORDINGS_DIR, `${takeTag}-soundscape.wav`);
  const silentMp4 = join(RECORDINGS_DIR, `${takeTag}-silent.mp4`);
  const mixedWav = join(RECORDINGS_DIR, `${takeTag}-mixed.wav`);

  if (!opts.overwrite && existsSync(finalMp4)) {
    throw new Error(`Refusing to overwrite existing master: ${finalMp4} (pass --overwrite or omit --take).`);
  }

  console.log(`\n=== Cutting Master ${takeTag} from ${manifestEntry?.shortId || slug} (${daily.beadId || slug}) ===`);

  const castFile = daily.files?.cast ? join(dailyDir, daily.files.cast) : null;
  const castParsed = castFile && existsSync(castFile)
    ? parseAsciinemaCast(readFileSync(castFile, 'utf8'))
    : { header: {}, events: [], durationSec: 0 };

  const stills = [];
  for (const [idx, s] of (daily.files?.stills || []).entries()) {
    const abs = join(dailyDir, s.file);
    if (!existsSync(abs)) continue;
    stills.push({
      file: s.file,
      absPath: abs,
      route: `/stills/${idx}${extname(s.file).toLowerCase() || '.png'}`,
      caption: s.caption || s.file,
      urlLabel: `recordings/dailies/${slug}/${s.file}`,
    });
  }

  const env = loadEnv(REPO_ROOT);
  const scripts = buildDailyNarrationScripts(daily, {
    literalSecrets: [env.apiKey, env.voiceId].filter(Boolean),
  });
  const narrationClips = await synthesizeNarration(scripts, { refresh: opts.refreshTts });

  const timeline = buildDailyMasterTimeline({
    takeNumber,
    daily,
    dailyEntry: manifestEntry,
    castEvents: castParsed.events,
    narrationClips,
    stills,
    repoUrl: REPO_URL,
    options: { introSec: opts.introSec, fontSize: opts.fontSize },
  });

  writeFileSync(timelinePath, JSON.stringify(timeline, null, 2), 'utf8');
  const srtText = buildSrt(timeline.speeches);
  writeFileSync(finalSrt, srtText, 'utf8');
  writeFileSync(
    finalCast,
    buildAsciinemaCast({
      width: 96,
      height: 30,
      title: `Seeps Boggin · Master Take ${takeNumber} (${slug})`,
      events: timeline.terminalEvents.map(e => ({
        atSec: Math.max(0, e.atSec - timeline.introEnd),
        text: e.text,
      })),
    }),
    'utf8',
  );

  const totalFrames = Math.ceil(timeline.totalSec * FPS);
  console.log(`[daily-master:render] ${takeTag}: ${timeline.totalSec}s (${totalFrames} frames @ ${FPS}fps, ${stills.length} still inset(s))`);

  let uploadedPcm = null;
  const studioHtml = buildDailyStudioHtml(timeline, { heroStillRoute: stills[0]?.route || null });
  const audioHtml = buildAudioRendererHtml();
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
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
      res.writeHead(200, { 'Content-Type': mime['.html'] });
      res.end(studioHtml);
      return;
    }
    if (url.pathname === '/audio-render.html') {
      res.writeHead(200, { 'Content-Type': mime['.html'] });
      res.end(audioHtml);
      return;
    }
    if (url.pathname === '/soundscape.mjs') {
      res.writeHead(200, { 'Content-Type': mime['.mjs'] });
      res.end(readFileSync(join(REPO_ROOT, 'demo', 'bog', 'soundscape.mjs')));
      return;
    }
    if (url.pathname === '/avatar.mjs') {
      res.writeHead(200, { 'Content-Type': mime['.mjs'] });
      res.end(readFileSync(join(REPO_ROOT, 'demo', 'bog', 'avatar.mjs')));
      return;
    }
    if (url.pathname.startsWith('/stills/')) {
      const hit = stills.find(st => st.route === url.pathname);
      if (hit && existsSync(hit.absPath)) {
        res.writeHead(200, { 'Content-Type': mime[extname(hit.absPath).toLowerCase()] || 'image/png' });
        res.end(readFileSync(hit.absPath));
        return;
      }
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

    const loadAudio = new Promise(res => cdp.on('Page.loadEventFired', res));
    await cdp.send('Page.navigate', { url: `${baseUrl}/audio-render.html` });
    await loadAudio;

    const evalAudio = await cdp.send('Runtime.evaluate', {
      expression: `window.renderSwampAudio(${JSON.stringify(timeline)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (evalAudio.exceptionDetails) {
      throw new Error(`OfflineAudioContext render failed: ${JSON.stringify(evalAudio.exceptionDetails)}`);
    }
    if (!uploadedPcm?.buffer) throw new Error('Swamp soundscape PCM upload missing.');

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
    writeFileSync(soundscapeWav, wavBuf);

    const loadStudio = new Promise(res => cdp.on('Page.loadEventFired', res));
    await cdp.send('Page.navigate', { url: `${baseUrl}/studio.html` });
    await loadStudio;
    await cdp.send('Runtime.evaluate', {
      expression: 'window.waitAllAssets ? window.waitAllAssets() : Promise.resolve()',
      awaitPromise: true,
    });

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
      silentMp4,
    ], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    let ffErr = '';
    ffmpegVideo.stderr.on('data', d => { ffErr += d.toString('utf8'); });
    const ffDone = new Promise((res, rej) => {
      ffmpegVideo.on('error', rej);
      ffmpegVideo.on('close', code => {
        if (code === 0) res();
        else rej(new Error(`FFmpeg video encode failed (${code}): ${ffErr.slice(-1000)}`));
      });
    });

    const t0 = Date.now();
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
      if (frame > 0 && (frame % 300 === 0 || frame === totalFrames - 1)) {
        const pct = ((frame + 1) / totalFrames * 100).toFixed(0);
        console.log(`[daily-master:render]   ${takeTag} frame ${frame + 1}/${totalFrames} (${pct}%, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      }
    }
    ffmpegVideo.stdin.end();
    await ffDone;
  } finally {
    cdp.close();
    chrome.close();
    await new Promise(r => httpServer.close(r));
  }

  // Audio mix (swamp soundscape + ElevenLabs clips)
  const ffInputs = ['-i', soundscapeWav];
  const filterParts = [`[0:a]atrim=0:${timeline.totalSec},asetpts=PTS-STARTPTS,volume=4.2[amb]`];
  const mixLabels = ['[amb]'];

  timeline.speeches.forEach((sp, idx) => {
    ffInputs.push('-i', sp.audioPath);
    const delayMs = Math.round(sp.startSec * 1000);
    const label = `v${idx}`;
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
    mixedWav,
  ]);

  await execFileAsync('ffmpeg', [
    '-y',
    '-i', silentMp4,
    '-i', mixedWav,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '48000',
    '-ac', '2',
    '-movflags', '+faststart',
    '-shortest',
    finalMp4,
  ]);
  console.log(`[daily-master:render] Ready -> ${finalMp4}`);

  // 3x3 visual verification contact sheet across key moments
  const sheetTimes = [
    2.2,
    Number((timeline.speeches[0].startSec + 1.5).toFixed(2)),
    Number((timeline.insetEvents[0]?.startSec ? timeline.insetEvents[0].startSec + 1.4 : timeline.speeches[0].endSec).toFixed(2)),
    Number((timeline.khipuEvents[0].startSec + 0.8).toFixed(2)),
    Number((timeline.khipuEvents[0].lockSec + 0.1).toFixed(2)),
    Number((timeline.speeches[1].startSec + 2.0).toFixed(2)),
    Number((timeline.insetEvents[2]?.startSec ? timeline.insetEvents[2].startSec + 1.2 : timeline.speeches[2].startSec + 0.6).toFixed(2)),
    Number((timeline.speeches[2].startSec + 2.2).toFixed(2)),
    Number(Math.min(timeline.totalSec - 1.0, timeline.outroStart + 2.0).toFixed(2)),
  ];
  const sheetInputs = [];
  const sheetFilters = [];
  sheetTimes.forEach((ts, i) => {
    sheetInputs.push('-ss', String(Math.max(0, Math.min(timeline.totalSec - 0.2, ts))), '-i', finalMp4);
    sheetFilters.push(`[${i}:v]scale=640:360[s${i}]`);
  });
  sheetFilters.push('[s0][s1][s2]hstack=inputs=3[r0]');
  sheetFilters.push('[s3][s4][s5]hstack=inputs=3[r1]');
  sheetFilters.push('[s6][s7][s8]hstack=inputs=3[r2]');
  sheetFilters.push('[r0][r1][r2]vstack=inputs=3[out]');
  await execFileAsync('ffmpeg', [
    '-y',
    ...sheetInputs,
    '-filter_complex', sheetFilters.join(';'),
    '-map', '[out]',
    '-frames:v', '1',
    contactSheet,
  ]);

  // 4-panel avatar close-up strip
  const probeTimes = [
    timeline.speeches[0].startSec + 1.2,
    timeline.khipuEvents[0].startSec + 0.8,
    timeline.khipuEvents[0].lockSec + 0.1,
    timeline.speeches[2].startSec + 1.4,
  ];
  const cropArgs = [];
  const cropFilters = [];
  probeTimes.forEach((ts, i) => {
    cropArgs.push('-ss', String(Math.max(0, Math.min(timeline.totalSec - 0.2, ts)).toFixed(2)), '-i', finalMp4);
    cropFilters.push(`[${i}:v]crop=300:300:1600:760,scale=260:260[c${i}]`);
  });
  cropFilters.push('[c0][c1][c2][c3]hstack=inputs=4[out]');
  await execFileAsync('ffmpeg', [
    '-y',
    ...cropArgs,
    '-filter_complex', cropFilters.join(';'),
    '-map', '[out]',
    '-frames:v', '1',
    avatarStrip,
  ]);
  console.log(`[daily-master:render] Contact sheet -> ${contactSheet}`);

  // Update daily.json with completed master pointer
  const updatedDaily = {
    ...daily,
    masterId: takeTag,
    files: {
      ...(daily.files || {}),
      mp4: `../../${basename(finalMp4)}`,
    },
  };
  writeFileSync(dailyJsonPath, `${JSON.stringify(updatedDaily, null, 2)}\n`, 'utf8');

  if (opts.publishSite && existsSync(TAKES_PATH)) {
    mkdirSync(SITE_MEDIA_DIR, { recursive: true });
    const sitePosterRel = `media/${takeTag}-contact-sheet.png`;
    const siteCastRel = `media/${takeTag}.cast`;
    const siteVttRel = `media/${takeTag}.vtt`;
    copyFileSync(contactSheet, join(SITE_DIR, sitePosterRel));
    copyFileSync(finalCast, join(SITE_DIR, siteCastRel));
    writeFileSync(join(SITE_DIR, siteVttRel), srtToVtt(srtText), 'utf8');

    const siteStills = [];
    for (const st of stills) {
      const siteFileName = st.file.startsWith(slug) ? st.file : `${slug}-${st.file}`;
      const siteRel = `media/${siteFileName}`;
      if (!existsSync(join(SITE_DIR, siteRel))) {
        copyFileSync(st.absPath, join(SITE_DIR, siteRel));
      }
      siteStills.push({ src: siteRel, caption: st.caption });
    }

    const mp4Url = `${REPO_URL}/releases/download/${RELEASE_TAG}/${basename(finalMp4)}`;
    const manifest = JSON.parse(readFileSync(TAKES_PATH, 'utf8'));
    const masterEntry = buildDailyMasterTakeEntry({
      takeNumber,
      daily: updatedDaily,
      dailyEntry: manifestEntry,
      timeline,
      mp4Url,
      siteMedia: {
        poster: sitePosterRel,
        cast: siteCastRel,
        vtt: siteVttRel,
        stills: siteStills,
      },
      featured: false,
    });

    const withMaster = upsertTakeEntry(manifest, masterEntry);
    const linked = linkDailyToMaster(withMaster, slug, takeTag);
    writeFileSync(TAKES_PATH, `${JSON.stringify(linked, null, 2)}\n`, 'utf8');
    console.log(`[daily-master:site] Published ${takeTag} and linked ${slug} <-> ${takeTag} in ${TAKES_PATH}`);
  }

  return { takeTag, finalMp4, contactSheet, slug };
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const manifest = existsSync(TAKES_PATH) ? JSON.parse(readFileSync(TAKES_PATH, 'utf8')) : null;

  let targets = [];
  if (opts.daily) {
    const dailyDir = join(DAILIES_DIR, opts.daily);
    const jsonPath = join(dailyDir, 'daily.json');
    if (!existsSync(jsonPath)) {
      throw new Error(`Daily not found: ${jsonPath}`);
    }
    const daily = JSON.parse(readFileSync(jsonPath, 'utf8'));
    const manifestEntry = (manifest?.takes || []).find(t => t.id === (daily.slug || opts.daily)) || null;
    targets = [{ slug: daily.slug || opts.daily, dailyDir, dailyJsonPath: jsonPath, daily, manifestEntry }];
  } else {
    targets = findDailiesWithoutMasters({ dailiesDir: DAILIES_DIR, manifest });
  }

  if (targets.length === 0) {
    console.log('[daily-master] All Session Dailies already have Master Cuts. Nothing to render.');
    return;
  }

  const existingFiles = existsSync(RECORDINGS_DIR) ? readdirSync(RECORDINGS_DIR) : [];
  let nextTake = resolveNextTakeNumber(existingFiles, opts.requestedTake);

  if (opts.dryRun) {
    console.log(`[daily-master] Dry run: ${targets.length} Session Daily(s) without Master Cuts:`);
    for (const item of targets) {
      console.log(`  - ${item.manifestEntry?.shortId || item.slug} (${item.slug}) -> ${formatTakeTag(nextTake++)}`);
    }
    return;
  }

  const outputs = [];
  for (const item of targets) {
    const res = await renderOneDaily({ item, takeNumber: nextTake, opts });
    outputs.push(res);
    nextTake += 1;
  }

  console.log('\n=== Daily-to-Master Summary ===');
  for (const out of outputs) {
    console.log(`  ✓ ${out.slug} -> ${out.takeTag} (${out.finalMp4})`);
  }
}

main().catch(err => {
  console.error('[render-daily-master] ERROR:', err);
  process.exit(1);
});
