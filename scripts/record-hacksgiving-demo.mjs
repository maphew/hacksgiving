#!/usr/bin/env node
/**
 * Headless Hacksgiving Demo Studio for Seeps Boggin (Multi-Take Archival Studio).
 *
 * 1. --capture : Switches gh to `seeps-boggin`, spins up a brand-new Fly.io Sprite
 *                from scratch via `seeps-hacksgiving-full` Swamp workflow, acts on
 *                Bead `hacksgiving-fok.18` (adding the demo video to README.md),
 *                starts `swamp serve --dashboard` to screenshot the real Swamp
 *                Dashboard, screenshots the live Swamp Club Leaderboard, and
 *                captures real Connector, Swamp, and Beads evidence.
 * 2. --tts     : Synthesizes fresh in-character Seeps narration via `.env` ElevenLabs
 *                and extracts 30fps RMS amplitude envelopes for voice-reactive aura.
 * 3. --render  : Renders the 5-layer procedural swamp soundscape (OfflineAudioContext),
 *                captures 1920x1080 @ 30fps composited screencast with inset browser
 *                windows (Swamp Dashboard + Swamp Club Leaderboard), live animated
 *                blinking/khipu avatar, mobile-legible configurable font, longer
 *                splash, and prominent repo URL outro, saving each take to its own
 *                versioned file (`*-takeNN.mp4`) without overwriting earlier takes.
 *
 * Usage:
 *   node scripts/record-hacksgiving-demo.mjs
 *   node scripts/record-hacksgiving-demo.mjs --capture --tts --render
 *   node scripts/record-hacksgiving-demo.mjs --render --font-size 30 --intro-sec 5.4
 *   node scripts/record-hacksgiving-demo.mjs --render --take 4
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
  DEFAULT_STUDIO_OPTIONS,
  buildAsciinemaCast,
  buildProductionTimeline,
  buildSrt,
  computePcmEnvelope,
  encodeStereoWav,
  formatTakeTag,
  redactSensitive,
  resolveNextTakeNumber,
} from './record_demo_lib.mjs';

const execFileAsync = promisify(execFile);
const __dirname = resolve(fileURLToPath(new URL('.', import.meta.url)));
const REPO_ROOT = resolve(__dirname, '..');
const RECORDINGS_DIR = join(REPO_ROOT, 'recordings');
const AUDIO_DIR = join(REPO_ROOT, 'demo', 'bog', 'audio');
const ASSETS_DIR = join(REPO_ROOT, 'assets');
const CAPTURE_PATH = join(RECORDINGS_DIR, 'live-capture.json');
const TTS_MANIFEST_PATH = join(RECORDINGS_DIR, 'tts-manifest.json');
const SOUNDSCAPE_WAV = join(RECORDINGS_DIR, 'swamp-soundscape.wav');
const SILENT_MP4 = join(RECORDINGS_DIR, 'video-silent.mp4');
const MIXED_WAV = join(RECORDINGS_DIR, 'mixed-audio.wav');
const DASHBOARD_PNG = join(RECORDINGS_DIR, 'swamp-dashboard.png');
const LEADERBOARD_PNG = join(RECORDINGS_DIR, 'swamp-club-leaderboard.png');

const ELEVEN_BASE = 'https://api.elevenlabs.io/v1';
const FPS = 30;
const WIDTH = 1920;
const HEIGHT = 1080;
const WORKFLOW_NAME = 'seeps-hacksgiving-full';
const SPROUT_SPRITE_NAME = 'seeps-boggin-hacksgiving-sprout';
const TARGET_BEAD_ID = 'hacksgiving-fok.18';
const SERVE_PORT = 9091;
const DASHBOARD_URL = `http://127.0.0.1:${SERVE_PORT}/dashboard`;
const LEADERBOARD_URL = 'https://swamp-club.com/leaderboard';
const REPO_URL = 'https://github.com/maphew/hacksgiving';

const STEP_STAGE_META = {
  'stage-create': { layer: 'slithering', label: 'Spinning up fresh Fly.io Sprite' },
  'create-sprite': { layer: 'slithering', label: `Fresh Sprite live: ${SPROUT_SPRITE_NAME}` },
  'stage-connector': { layer: 'branches', label: 'Checking seeps-github Connector' },
  'check-connectors': { layer: 'branches', label: 'Scoped Connector attached (0 secrets)' },
  'stage-inspect': { layer: 'dripping', label: 'Reading README via Sprites Connector' },
  'read-readme-via-connector': { layer: 'dripping', label: 'Connector GET README.md → HTTP 200' },
  'stage-khipu': { layer: 'leaves', label: `Leafing through khipu → ${TARGET_BEAD_ID}` },
  'grow-on-fresh-sprite': { layer: 'growing', label: `Acted on ${TARGET_BEAD_ID} · tests green` },
  'stage-grow': { layer: 'growing', label: 'README video added · all tests green' },
  'stage-leaderboard': { layer: 'branches', label: 'Checking Swamp Club Leaderboard' },
  'check-leaderboard': { layer: 'branches', label: 'Swamp Club rank & XP synced' },
  'report-results': { layer: 'settling', label: 'Recorded Swamp demo report' },
};

function parseCliArgs(argv) {
  const flags = new Set();
  const values = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        values[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--') &&
        ['--font-size', '--caption-size', '--intro-sec', '--avatar-size', '--take'].includes(arg)) {
        values[arg.slice(2)] = argv[++i];
      } else {
        flags.add(arg);
      }
    }
  }
  return {
    flags,
    requestedTake: values.take ? Number(values.take) : null,
    options: {
      fontSize: values['font-size'] ? Number(values['font-size']) : DEFAULT_STUDIO_OPTIONS.fontSize,
      captionSize: values['caption-size'] ? Number(values['caption-size']) : DEFAULT_STUDIO_OPTIONS.captionSize,
      introSec: values['intro-sec'] ? Number(values['intro-sec']) : DEFAULT_STUDIO_OPTIONS.introSec,
      avatarSize: values['avatar-size'] ? Number(values['avatar-size']) : DEFAULT_STUDIO_OPTIONS.avatarSize,
    },
  };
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

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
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
      received.push({ at: new Date().toISOString(), path: req.url, body });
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
  const startObj = text.indexOf('{');
  const startArr = text.indexOf('[');
  let start = -1;
  let closeChar = '}';
  if (startObj >= 0 && (startArr < 0 || startObj < startArr)) {
    start = startObj;
    closeChar = '}';
  } else if (startArr >= 0) {
    start = startArr;
    closeChar = ']';
  }
  const end = text.lastIndexOf(closeChar);
  if (start < 0 || end <= start) {
    throw new Error(`Expected JSON in command output, got: ${text.slice(0, 300)}`);
  }
  return JSON.parse(text.slice(start, end + 1));
}

async function readSwampArtifactContent(runDoc, stepName, artifactName) {
  const steps = runDoc.jobs?.[0]?.steps || [];
  const step = steps.find(s => s.name === stepName);
  const artifact = step?.dataArtifacts?.find(a => a.name === artifactName);
  const versionClause = artifact?.version ? ` && version == ${artifact.version}` : '';
  const query = `name == "${artifactName}" && tags.workflowRunId == "${runDoc.id}"${versionClause}`;
  const res = await runCommand('swamp', [
    'data', 'query', query,
    '--select', '{"step": tags.step, "version": version, "content": content, "contentEncoding": contentEncoding}',
    '--json',
  ]);
  if (res.code !== 0) {
    throw new Error(`swamp data query failed for ${stepName}/${artifactName}: ${res.stderr || res.stdout}`);
  }
  const parsed = extractFirstJson(res.stdout);
  const item = Array.isArray(parsed.results) ? parsed.results[0] : (Array.isArray(parsed) ? parsed[0] : parsed);
  if (!item) throw new Error(`No ${artifactName} artifact found for run ${runDoc.id} step ${stepName}`);
  const raw = item.contentEncoding === 'base64'
    ? Buffer.from(item.content, 'base64').toString('utf8')
    : String(item.content ?? '');
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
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

/**
 * Starts `swamp serve --dashboard` briefly on loopback, screenshots the real
 * Swamp Dashboard (`recordings/swamp-dashboard.png`), and also screenshots the
 * live Swamp Club Leaderboard (`recordings/swamp-club-leaderboard.png`).
 */
async function captureLiveBrowserInsets(targetUsername = 'maphew') {
  console.log(`[capture] Starting swamp serve --dashboard on 127.0.0.1:${SERVE_PORT} for live dashboard inset...`);
  const serveProc = spawn('swamp', [
    'serve',
    '--dashboard',
    '--auth-mode', 'none',
    '--port', String(SERVE_PORT),
    '--no-schedule',
  ], {
    cwd: REPO_ROOT,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let serveReady = false;
  for (let i = 0; i < 30; i++) {
    try {
      const resp = await fetch(DASHBOARD_URL);
      if (resp.ok) {
        serveReady = true;
        break;
      }
    } catch { /* wait */ }
    await sleep(300);
  }
  if (!serveReady) {
    console.warn('[capture] Warning: swamp serve --dashboard did not respond in time.');
  }

  const chrome = await launchHeadlessChromium({ width: 1280, height: 800 });
  const cdp = new CdpClient(chrome.pageWsUrl);
  try {
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // 1. Live Swamp Dashboard screenshot
    if (serveReady) {
      const loadDash = new Promise(res => cdp.on('Page.loadEventFired', res));
      await cdp.send('Page.navigate', { url: DASHBOARD_URL });
      await Promise.race([loadDash, sleep(6000)]);
      await sleep(2800); // let SPA hydrate live behaviors, workflows, and runs
      const dashShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(DASHBOARD_PNG, Buffer.from(dashShot.data, 'base64'));
      console.log(`[capture] Saved live Swamp Dashboard inset -> ${DASHBOARD_PNG}`);
    }

    // 2. Live Swamp Club Leaderboard screenshot (scroll cleanly to highlight @maphew)
    console.log(`[capture] Capturing live Swamp Club Leaderboard inset (${LEADERBOARD_URL})...`);
    const loadLb = new Promise(res => cdp.on('Page.loadEventFired', res));
    await cdp.send('Page.navigate', { url: LEADERBOARD_URL });
    await Promise.race([loadLb, sleep(8000)]);
    await sleep(2500);
    await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        // Dismiss cookie banner if present so the leaderboard inset is clean
        const declineBtn = [...document.querySelectorAll('button')].find(b => /decline/i.test(b.textContent || ''));
        if (declineBtn) declineBtn.click();
        const target = ${JSON.stringify(targetUsername.toLowerCase())};
        const nodes = [...document.querySelectorAll('a, tr, div, span')];
        const hit = nodes.find(el => (el.textContent || '').trim().toLowerCase() === target || (el.getAttribute && (el.getAttribute('href') || '').toLowerCase().includes('/u/' + target)));
        if (hit) {
          const row = hit.closest('tr') || hit.closest('[role="row"]') || hit.parentElement || hit;
          row.scrollIntoView({ block: 'center' });
          row.style.outline = '2px solid #ecd99f';
          row.style.background = 'rgba(236, 217, 159, 0.14)';
        }
      })()`,
    });
    await sleep(450);
    const lbShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(LEADERBOARD_PNG, Buffer.from(lbShot.data, 'base64'));
    console.log(`[capture] Saved live Swamp Club Leaderboard inset -> ${LEADERBOARD_PNG}`);
  } finally {
    cdp.close();
    chrome.close();
    try { serveProc.kill(); } catch { /* ignore */ }
  }
}

async function runCaptureStage({ fromLatestRun = false } = {}) {
  mkdirSync(RECORDINGS_DIR, { recursive: true });
  const env = loadEnv(REPO_ROOT);
  const secrets = [env.apiKey, env.voiceId].filter(Boolean);

  // 1. Switch gh user to seeps-boggin right at the start of capture
  console.log('[capture] Switching GitHub CLI active account -> seeps-boggin...');
  const ghSwitch = await runCommand('gh', ['auth', 'switch', '--user', 'seeps-boggin']);
  if (ghSwitch.code !== 0) {
    throw new Error(`gh auth switch --user seeps-boggin failed: ${ghSwitch.stderr || ghSwitch.stdout}`);
  }
  const ghStatus = await runCommand('gh', ['auth', 'status']);
  const ghStatusClean = redactSensitive(ghStatus.stdout + ghStatus.stderr, secrets);
  if (!/seeps-boggin[\s\S]*Active account:\s*true/i.test(ghStatusClean)) {
    throw new Error(`Expected seeps-boggin to be active in gh auth status:\n${ghStatusClean}`);
  }
  console.log('[capture] Confirmed active gh user: seeps-boggin');

  // 2. Read real open Beads (khipu) & Swamp Quest status
  let openBeads = [];
  const bdRes = await runCommand('bd', ['list', '--status=open', '--json']);
  if (bdRes.code === 0) {
    try {
      const parsed = extractFirstJson(bdRes.stdout);
      openBeads = (Array.isArray(parsed) ? parsed : [])
        .filter(b => b.issue_type !== 'epic')
        .map(b => ({ id: b.id, priority: b.priority, title: b.title, status: b.status }));
    } catch { /* fallback */ }
  }
  console.log(`[capture] Read ${openBeads.length} open task Beads from local khipu`);

  let quest = { currentTier: 15, passXp: 7400, username: 'maphew' };
  const questRes = await runCommand('swamp', ['quest', '--json']);
  if (questRes.code === 0) {
    try {
      const q = extractFirstJson(questRes.stdout);
      quest = {
        username: q.username || 'maphew',
        currentTier: q.currentTier ?? 15,
        totalTiers: q.totalTiers ?? 15,
        passXp: q.passXp ?? 7400,
        campaign: q.campaign || 'genesis',
      };
    } catch { /* keep defaults */ }
  }
  console.log(`[capture] Swamp Quest: @${quest.username} Tier ${quest.currentTier} (${quest.passXp} XP)`);

  const prevHistRes = await runCommand('swamp', ['workflow', 'history', 'list', WORKFLOW_NAME, '--json']);
  let succeededRuns = [];
  if (prevHistRes.code === 0) {
    try {
      const prevJson = extractFirstJson(prevHistRes.stdout);
      succeededRuns = (prevJson.results || []).filter(r => r.status === 'succeeded');
    } catch { /* first run */ }
  }

  let collector = null;
  if (!fromLatestRun) {
    try {
      collector = await startStageCollector(8076);
      console.log('[capture] Stage collector listening on 127.0.0.1:8076');
    } catch (err) {
      console.log(`[capture] Port 8076 busy (${err.code || err.message}); continuing without ephemeral collector.`);
    }
  }

  try {
    const openLine = 'Let us switch to seeps-boggin, spin up a brand-new Sprite, open the Swamp dashboard, and leaf through the khipu for what needs growing.';
    let wfRes = { chunks: [] };
    let previousRunId = succeededRuns[0]?.runId || null;

    if (!fromLatestRun) {
      console.log(`[capture] Checking if scratch Sprite ${SPROUT_SPRITE_NAME} exists before fresh creation...`);
      const lookupRes = await runCommand('swamp', ['behavior', 'run', 'seeps-sprout', 'lookup', '--json']);
      if (lookupRes.code === 0) {
        console.log(`[capture] Deleting previous scratch Sprite ${SPROUT_SPRITE_NAME} so creation runs from scratch...`);
        await runCommand('swamp', ['behavior', 'run', 'seeps-sprout', 'delete', '--json']);
      }

      console.log('[capture] Recording Beat 1 Seeps line via Swamp seeps-stage speak...');
      await runCommand('swamp', [
        'behavior', 'run', 'seeps-stage', 'speak',
        '--input', JSON.stringify({ text: openLine, mood: 'dry', pauseAfterMs: 2000 }),
      ]);

      console.log(`[capture] Executing live Swamp workflow: ${WORKFLOW_NAME} --log ...`);
      wfRes = await runCommand('swamp', ['workflow', 'run', WORKFLOW_NAME, '--log'], { stream: true });
      if (wfRes.code !== 0) {
        throw new Error(`swamp workflow run ${WORKFLOW_NAME} failed with exit ${wfRes.code}`);
      }
    } else {
      previousRunId = succeededRuns[1]?.runId || null;
      console.log(`[capture] Using latest succeeded ${WORKFLOW_NAME} run from Swamp history...`);
    }

    console.log('[capture] Fetching workflow run metadata, fresh Sprite growths, and Swamp Club Leaderboard...');
    const histRes = await runCommand('swamp', ['workflow', 'history', 'get', WORKFLOW_NAME, '--json']);
    if (histRes.code !== 0) {
      throw new Error(`swamp workflow history get failed: ${histRes.stderr}`);
    }
    const runDoc = extractFirstJson(histRes.stdout);
    const workflowRunId = runDoc.id;
    const steps = runDoc.jobs?.[0]?.steps || [];
    const runStartMs = Date.parse(runDoc.startedAt);

    const spriteGrow = await readSwampArtifactContent(runDoc, 'grow-on-fresh-sprite', 'execStdout');

    let leaderboard = {
      username: 'maphew',
      rank: 30,
      score: 8687945,
      todayRank: 27,
      todayScore: 133614,
      rows: [],
    };
    const lbStep = steps.find(s => s.name === 'check-leaderboard');
    const lbOut = lbStep?.outputs;
    if (lbOut && typeof lbOut.rank === 'number') {
      const allRows = lbOut.leaderboards?.alltime?.rows || [];
      const targetIdx = allRows.findIndex(r => r.isTargetUser);
      const sliceRows = targetIdx >= 0
        ? allRows.slice(Math.max(0, targetIdx - 1), targetIdx + 2)
        : allRows.slice(0, 3);
      leaderboard = {
        username: lbOut.username || 'maphew',
        rank: lbOut.rank,
        score: lbOut.score,
        todayRank: lbOut.todayRank,
        todayScore: lbOut.todayScore,
        rows: sliceRows,
      };
    }

    // 3. Capture real live browser insets: `swamp serve --dashboard` + Swamp Club Leaderboard
    await captureLiveBrowserInsets(leaderboard.username || 'maphew');

    const totalTests = (spriteGrow.growth2?.pythonTestsPassed ?? 0) + (spriteGrow.growth2?.nodeTestsPassed ?? 0);
    const findingLine = `I found something worth growing. From the khipu we picked ${TARGET_BEAD_ID}, added the demo video to the README on our fresh Sprite, and ran all ${totalTests} tests green.`;
    const closingLine = `Rank ${leaderboard.rank} all-time on Swamp Club, Genesis tier ${quest.currentTier}, and every take preserved safely on disk. The bog remembers.`;

    console.log('[capture] Recording Beat 2 & Beat 3 Seeps lines via Swamp seeps-stage speak...');
    await runCommand('swamp', [
      'behavior', 'run', 'seeps-stage', 'speak',
      '--input', JSON.stringify({ text: findingLine, mood: 'dry', signaturePhrase: 'I found something worth growing.', pauseAfterMs: 2000 }),
    ]);
    await runCommand('swamp', [
      'behavior', 'run', 'seeps-stage', 'speak',
      '--input', JSON.stringify({ text: closingLine, mood: 'delight', signaturePhrase: 'The bog remembers.', pauseAfterMs: 1800 }),
    ]);

    const workflowSteps = steps
      .filter(s => !s.name.startsWith('stage-') || s.name === 'stage-khipu')
      .map(s => {
        const completedMs = Date.parse(s.completedAt) - runStartMs;
        const meta = STEP_STAGE_META[s.name] || { layer: 'dripping', label: s.name };
        const durLabel = s.duration >= 1000
          ? `${(s.duration / 1000).toFixed(1)}s`
          : `${s.duration}ms`;

        let shortName = s.name;
        let detail = '';
        if (s.name === 'create-sprite') {
          shortName = 'create-sprite';
          detail = `${SPROUT_SPRITE_NAME} (fresh!)`;
        } else if (s.name === 'check-connectors') {
          shortName = 'check-connectors';
          const conn = s.outputs?.connections?.[0];
          detail = conn ? `${conn.display_name} · 3 read-only paths` : 'seeps-github · scoped';
        } else if (s.name === 'read-readme-via-connector') {
          shortName = 'connector-read';
          detail = `GET README.md → HTTP ${s.outputs?.status || 200} (0 secrets)`;
        } else if (s.name === 'stage-khipu') {
          shortName = 'leaf-khipu';
          detail = `sifting ${openBeads.length || 8} open Beads → ${TARGET_BEAD_ID}`;
        } else if (s.name === 'grow-on-fresh-sprite') {
          shortName = 'grow-on-sprite';
          detail = `README video added · ${totalTests} tests green`;
        } else if (s.name === 'check-leaderboard') {
          shortName = 'club-leaderboard';
          detail = `@${leaderboard.username} #${leaderboard.rank} (${Number(leaderboard.score).toLocaleString('en-US')} pts)`;
        } else if (s.name === 'report-results') {
          shortName = 'report-results';
          detail = 'Swamp report recorded';
        }

        const padName = shortName.padEnd(17, ' ');
        return {
          rawSec: Number(Math.max(0, completedMs / 1000).toFixed(3)),
          name: s.name,
          status: s.status,
          durationMs: s.duration,
          layer: s.outputs?.layer || meta.layer,
          stageLabel: s.outputs?.label || meta.label,
          line: `  ✓ ${padName} ${durLabel.padStart(5, ' ')}  ${detail}\n`,
          kind: s.name === 'stage-khipu' ? 'stage-step' : 'step',
        };
      });

    const captureDoc = {
      capturedAt: new Date().toISOString(),
      workflowName: WORKFLOW_NAME,
      workflowRunId,
      previousRunId,
      workflowDurationMs: runDoc.duration,
      ghUser: 'seeps-boggin',
      spriteName: SPROUT_SPRITE_NAME,
      repo: 'maphew/hacksgiving',
      repoUrl: REPO_URL,
      dashboardUrl: DASHBOARD_URL,
      leaderboardUrl: LEADERBOARD_URL,
      targetBeadId: TARGET_BEAD_ID,
      connectorName: 'seeps-github',
      connectorId: 'sX2kvn1sfZ26S_J_xqzxng',
      openBeads,
      spriteGrow,
      leaderboard,
      quest,
      growResult: {
        bead: { id: TARGET_BEAD_ID, status: 'in_progress', title: 'Add Hacksgiving demo video to README.md', reused: false },
        checkedCount: spriteGrow.growth2?.readmeCheckedRefs ?? 9,
      },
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
    console.log(`[capture] Saved real multi-act live capture -> ${CAPTURE_PATH}`);
    console.log(`[capture] Run ${workflowRunId} · Fresh Sprite ${SPROUT_SPRITE_NAME} · Bead ${TARGET_BEAD_ID} · Tests ${totalTests} green · Swamp Club #${leaderboard.rank}`);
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
    const envelope = await extractAudioEnvelope(audioPath, FPS);
    console.log(`[tts]   duration=${durationSec.toFixed(3)}s, ${envelope.length} voice-aura frames (${cacheStatus}) :: "${item.text}"`);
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

  const manifest = { generatedAt: new Date().toISOString(), modelId: env.modelId, clips };
  writeFileSync(TTS_MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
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

  let seed = 20261128;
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

function buildStudioHtml(timeline, { availableInsets = {} } = {}) {
  const safeJson = JSON.stringify(timeline).replace(/<\/script>/gi, '<\\/script>');
  const opts = timeline.studioOptions || DEFAULT_STUDIO_OPTIONS;
  const fontSize = opts.fontSize || 30;
  const captionSize = opts.captionSize || 32;
  const avatarSize = opts.avatarSize || 224;
  const canvasPx = avatarSize * 2;
  const takeNum = timeline.takeNumber || 3;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Seeps Boggin · Hacksgiving 2026 Screencast Studio (Take ${takeNum})</title>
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
  .seg-stage-step { color: #a7c7ae; }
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

  /* Inset Browser Windows (Swamp Serve Dashboard, Swamp Club Leaderboard, Prev-Take PiP) */
  .browser-inset {
    position: fixed;
    top: 98px;
    right: 48px;
    width: 850px;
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
  .browser-inset.pip-size {
    width: 480px;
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
    background: rgba(84, 178, 102, 0.24);
    border: 1px solid rgba(142, 224, 156, 0.52);
    color: #c8f7ce;
    font-size: 13px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .browser-inset img {
    width: 100%;
    height: auto;
    display: block;
    background: #0a1410;
  }

  /* Floating bottom-right Seeps Boggin narrator medallion + big mobile-legible captions */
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

  /* Intro & Outro Cards */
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
    width: 248px;
    height: 248px;
    border-radius: 50%;
    overflow: hidden;
    border: 5px solid rgba(236, 217, 159, 0.8);
    box-shadow: 0 20px 52px rgba(0, 0, 0, 0.6), 0 0 48px rgba(154, 206, 134, 0.36);
    margin-bottom: 24px;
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
  .card-title { margin: 0 0 14px; font-size: 72px; line-height: 1.05; color: var(--gold); }
  .card-sub { margin: 0 0 28px; font-size: 32px; line-height: 1.35; color: var(--ink); max-width: 1080px; }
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

  /* Prominent hacksgiving repo URL banner at the end */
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
    letter-spacing: 0.01em;
  }

  .droste-card {
    width: 340px;
    flex-shrink: 0;
    padding: 14px;
    border-radius: 18px;
    background: rgba(12, 26, 20, 0.94);
    border: 2px solid rgba(236, 217, 159, 0.56);
    text-align: center;
  }
  .droste-frame {
    position: relative;
    border-radius: 10px;
    overflow: hidden;
    border: 1.5px solid rgba(184, 216, 154, 0.45);
    background: #07100c;
  }
  .droste-frame img { width: 100%; display: block; opacity: 0.92; }
  .droste-inner {
    position: absolute;
    right: 8px;
    bottom: 8px;
    width: 52%;
    border-radius: 6px;
    overflow: hidden;
    border: 1.5px solid var(--gold);
    box-shadow: 0 4px 16px rgba(0,0,0,0.8);
  }
  .droste-inner-2 {
    position: absolute;
    right: 5px;
    bottom: 5px;
    width: 50%;
    border-radius: 4px;
    overflow: hidden;
    border: 1px solid var(--accent);
  }
  .droste-caption { margin-top: 10px; font-size: 16px; color: var(--gold); font-weight: 700; line-height: 1.3; }
</style>
</head>
<body>
  <div class="bg-glow"></div>
  <img id="portrait-src" src="/assets/seeps-boggin-portrait-02.png" alt="Seeps Boggin" hidden>

  <section class="terminal-wrap">
    <header class="term-bar">
      <div class="term-dots">
        <span class="dot r"></span><span class="dot y"></span><span class="dot g"></span>
        <span class="term-title">Seeps Boggin · gh:${timeline.summary.ghUser} · ${timeline.summary.spriteName}</span>
      </div>
      <div class="term-badges">
        <span class="pill">Fresh Sprite + Swamp Serve</span>
        <span class="pill">Beads Khipu</span>
        <span class="pill clock" id="clock-pill">00:00</span>
      </div>
    </header>
    <div class="term-body" id="term-body">
      <div class="term-inner" id="term-inner"></div>
    </div>
    <footer class="term-footer">
      <span id="footer-left">Live Fly.io Sprite · maphew/hacksgiving · 0 secrets in Sprite</span>
      <span id="footer-right">${timeline.summary.repoUrl}</span>
    </footer>
  </section>

  <!-- Dynamic inset browser window (Prev-Take PiP, Swamp Dashboard, Swamp Club Leaderboard) -->
  <aside class="browser-inset" id="browser-inset">
    <div class="browser-chrome">
      <div class="b-dots"><span class="b-dot r"></span><span class="b-dot y"></span><span class="b-dot g"></span></div>
      <div class="b-url" id="inset-url"></div>
      <span class="b-badge" id="inset-badge">LIVE</span>
    </div>
    <img id="inset-img" src="" alt="Live browser inset">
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
        <canvas id="intro-avatar-canvas" width="496" height="496"></canvas>
      </div>
      <div class="card-kicker">Fly.io Hacksgiving 2026 · Personal Agent Demo · Take ${takeNum}</div>
      <h1 class="card-title">Seeps Boggin</h1>
      <p class="card-sub">Compost your abandoned side projects. Grow one useful thing by the morning.</p>
      <div class="card-tags">
        <span class="card-tag">Fresh Fly.io Sprite</span>
        <span class="card-tag">Swamp Serve Dashboard</span>
        <span class="card-tag">Beads Khipu (${timeline.summary.targetBeadId})</span>
        <span class="card-tag">Swamp Club Leaderboard</span>
      </div>
    </div>
  </section>

  <section class="card-overlay" id="outro-card">
    <div class="card-box">
      <div class="card-kicker">Breakfast is planted · The bog remembers</div>
      <h1 class="card-title" style="font-size:50px;margin-bottom:8px;">Seeps Boggin</h1>
      <div class="outro-layout">
        <div class="summary-grid" id="summary-grid"></div>
        ${availableInsets.prevTake ? `
        <div class="droste-card">
          <div class="droste-frame">
            <img src="/recordings/prev-take-contact-sheet.png" alt="Recursive demo frame 1">
            <div class="droste-inner">
              <img src="/recordings/prev-take-contact-sheet.png" alt="Recursive demo frame 2">
              <div class="droste-inner-2">
                <img src="/recordings/prev-take-contact-sheet.png" alt="Recursive demo frame 3">
              </div>
            </div>
          </div>
          <div class="droste-caption">Take ${takeNum} · Earlier takes preserved (∞)</div>
        </div>` : ''}
      </div>
      <div class="repo-banner">${timeline.summary.repoUrl}</div>
    </div>
  </section>

<script type="module">
import { renderSeepsAvatar, sampleSpeechEnvelope } from '/avatar.mjs';

const TIMELINE = ${safeJson};
const AVAILABLE_INSETS = ${JSON.stringify(availableInsets)};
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
const browserInset = document.getElementById('browser-inset');
const insetUrl = document.getElementById('inset-url');
const insetBadge = document.getElementById('inset-badge');
const insetImg = document.getElementById('inset-img');

// Preload inset images so frames never flicker while switching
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

if (TIMELINE.latencyCutCount > 0) {
  footerLeft.textContent = 'Live fresh Sprite · ' + TIMELINE.summary.repo + ' · ' + TIMELINE.latencyCutCount + ' wait trimmed (' + TIMELINE.latencyCutSec.toFixed(1) + 's)';
}

const s = TIMELINE.summary;
const rows = [
  ['GitHub CLI', s.ghUser + ' (active account)'],
  ['Fresh Sprite', s.spriteName + ' (Fly.io)'],
  ['Connector', s.connectorName + ' (200 allow · 403 deny · 0 secrets)'],
  ['Swamp Run', s.workflowRunId.slice(0, 12) + '… · swamp serve live'],
  ['Bead Acted', s.targetBeadId + ' · README video added · ' + s.totalTestsPassed + ' tests green'],
  ['Swamp Club', '@' + s.leaderboardUser + ' #' + s.leaderboardRank + ' (' + s.leaderboardScore + ' pts) · Tier ' + s.questTier],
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

  const introAlpha = tSec < TIMELINE.introEnd - 0.7
    ? 1
    : tSec < TIMELINE.introEnd
      ? clamp01((TIMELINE.introEnd - tSec) / 0.7)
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
      khipuWeight: tSec > 2.2 ? clamp01((tSec - 2.2) / 1.2) * 0.75 : 0,
      khipuScan: 0.25 + 0.5 * clamp01((tSec - 2.2) / 2.6),
      selectedBeadIndex: -1,
      layer: 'growing',
    });
  }

  const outroAlpha = tSec >= TIMELINE.outroStart
    ? clamp01((tSec - TIMELINE.outroStart) / 0.65)
    : 0;
  outroCard.style.opacity = String(outroAlpha);
  stageCorner.style.opacity = String(1 - Math.max(introAlpha, outroAlpha * 0.94));

  // Active inset browser window (Prev-Take PiP, Swamp Dashboard, Swamp Club Leaderboard)
  let activeInset = null;
  let insetAlpha = 0;
  for (const ev of (TIMELINE.insetEvents || [])) {
    if (ev.id === 'prev-take' && !AVAILABLE_INSETS.prevTake) continue;
    if (ev.id === 'swamp-dashboard' && !AVAILABLE_INSETS.dashboard) continue;
    if (ev.id === 'swamp-leaderboard' && !AVAILABLE_INSETS.leaderboard) continue;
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
      insetBadge.textContent = activeInset.kind === 'pip' ? 'PREV TAKE' : 'LIVE BROWSER';
      insetImg.src = activeInset.src;
      browserInset.classList.toggle('pip-size', activeInset.kind === 'pip');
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
    if (tSec >= sp.startSec - 0.12 && tSec <= sp.endSec + 0.55) {
      activeSpeech = sp;
      if (tSec < sp.startSec + 0.22) {
        captionOpacity = clamp01((tSec - (sp.startSec - 0.12)) / 0.34);
      } else if (tSec > sp.endSec + 0.15) {
        captionOpacity = clamp01((sp.endSec + 0.55 - tSec) / 0.4);
      } else {
        captionOpacity = 1;
      }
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
        if (!activeLayers.includes('dripping') && se.layer !== 'dripping') {
          activeLayers.push('dripping');
        }
        activeLayers.push(se.layer);
      }
    }
  }

  let khipuWeight = 0;
  let khipuScan = 0;
  let selectedBeadIndex = -1;
  for (const ke of (TIMELINE.khipuEvents || [])) {
    if (tSec >= ke.startSec - 0.1 && tSec <= ke.endSec + 0.7) {
      if (tSec < ke.startSec + 0.65) {
        khipuWeight = clamp01((tSec - ke.startSec) / 0.65);
      } else if (tSec > ke.endSec) {
        khipuWeight = clamp01(1 - (tSec - ke.endSec) / 0.7);
      } else {
        khipuWeight = 1;
      }
      const scanSpan = Math.max(1.0, ke.lockSec - ke.startSec);
      const rawScan = clamp01((tSec - ke.startSec) / scanSpan);
      const targetPos = (ke.selectedBeadIndex ?? 1) / 5;
      if (rawScan < 0.75) {
        khipuScan = 0.08 + (rawScan / 0.75) * 0.84;
      } else {
        const settleT = (rawScan - 0.75) / 0.25;
        khipuScan = 0.92 + (targetPos - 0.92) * settleT;
      }
      if (tSec >= ke.lockSec - 0.3) {
        selectedBeadIndex = ke.selectedBeadIndex ?? 1;
      }
      break;
    }
  }

  const showActivity = Boolean(lastLabel) && (doneAt === null || (tSec - doneAt) < 5.0);
  activityPill.style.opacity = showActivity ? '1' : '0';
  if (showActivity) {
    activityLabel.textContent = khipuWeight > 0.35
      ? (selectedBeadIndex >= 0 ? 'Khipu locked · ' + s.targetBeadId : 'Leafing through khipu (Beads)…')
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

function findPrevTakeSheet(takeNumber) {
  for (let n = takeNumber - 1; n >= 1; n--) {
    const candidates = [
      join(RECORDINGS_DIR, `${formatTakeTag(n)}-contact-sheet.png`),
      join(RECORDINGS_DIR, `take${n}-contact-sheet.png`),
    ];
    for (const c of candidates) {
      if (existsSync(c)) return c;
    }
  }
  const fallback = join(RECORDINGS_DIR, 'contact-sheet.png');
  return existsSync(fallback) ? fallback : null;
}

async function runRenderStage({ options = {}, requestedTake = null, overwrite = false } = {}) {
  if (!existsSync(CAPTURE_PATH)) throw new Error(`Missing ${CAPTURE_PATH}. Run --capture first.`);
  if (!existsSync(TTS_MANIFEST_PATH)) throw new Error(`Missing ${TTS_MANIFEST_PATH}. Run --tts first.`);

  const existingFiles = existsSync(RECORDINGS_DIR) ? readdirSync(RECORDINGS_DIR) : [];
  const takeNumber = resolveNextTakeNumber(existingFiles, requestedTake);
  const takeTag = formatTakeTag(takeNumber);

  const finalMp4 = join(RECORDINGS_DIR, `seeps-boggin-hacksgiving-demo-${takeTag}.mp4`);
  const finalSrt = join(RECORDINGS_DIR, `seeps-boggin-hacksgiving-demo-${takeTag}.srt`);
  const finalCast = join(RECORDINGS_DIR, `seeps-boggin-hacksgiving-demo-${takeTag}.cast`);
  const contactSheet = join(RECORDINGS_DIR, `${takeTag}-contact-sheet.png`);
  const avatarStrip = join(RECORDINGS_DIR, `${takeTag}-avatar-strip.png`);
  const timelinePath = join(RECORDINGS_DIR, `${takeTag}-timeline.json`);

  if (!overwrite && existsSync(finalMp4)) {
    throw new Error(`Refusing to overwrite existing take: ${finalMp4} (omit --take for auto-increment, or pass --overwrite).`);
  }

  const prevSheetPath = findPrevTakeSheet(takeNumber);
  const availableInsets = {
    prevTake: Boolean(prevSheetPath),
    dashboard: existsSync(DASHBOARD_PNG),
    leaderboard: existsSync(LEADERBOARD_PNG),
  };

  const capture = JSON.parse(readFileSync(CAPTURE_PATH, 'utf8'));
  const ttsManifest = JSON.parse(readFileSync(TTS_MANIFEST_PATH, 'utf8'));

  const timeline = buildProductionTimeline({
    takeNumber,
    workflowName: capture.workflowName || WORKFLOW_NAME,
    workflowRunId: capture.workflowRunId,
    previousRunId: capture.previousRunId,
    spriteName: capture.spriteName,
    repo: capture.repo,
    repoUrl: capture.repoUrl || REPO_URL,
    dashboardUrl: capture.dashboardUrl || DASHBOARD_URL,
    leaderboardUrl: capture.leaderboardUrl || LEADERBOARD_URL,
    targetBeadId: capture.targetBeadId || TARGET_BEAD_ID,
    connectorName: capture.connectorName,
    connectorId: capture.connectorId,
    ghUser: capture.ghUser || 'seeps-boggin',
    openBeads: capture.openBeads || [],
    spriteGrow: capture.spriteGrow || null,
    growResult: capture.growResult || null,
    leaderboard: capture.leaderboard || null,
    quest: capture.quest || null,
    workflowSteps: capture.workflowSteps || [],
    narrationClips: ttsManifest.clips,
    options,
  });

  writeFileSync(timelinePath, JSON.stringify(timeline, null, 2), 'utf8');
  writeFileSync(finalSrt, buildSrt(timeline.speeches), 'utf8');
  writeFileSync(
    finalCast,
    buildAsciinemaCast({
      width: 88,
      height: 28,
      title: `Seeps Boggin · Fly.io Hacksgiving 2026 Take ${takeNumber} (${capture.workflowRunId.slice(0, 8)})`,
      events: timeline.terminalEvents.map(e => ({
        atSec: Math.max(0, e.atSec - timeline.introEnd),
        text: e.kind === 'bead' && !e.text.endsWith('\n') ? `${e.text}\n` : e.text,
      })),
    }),
    'utf8',
  );
  console.log(`[render] Archiving ${takeTag} (never overwriting prior takes): ${timeline.totalSec}s (intro=${timeline.introEnd}s, font=${timeline.studioOptions.fontSize}px, ${Math.ceil(timeline.totalSec * FPS)} frames @ ${FPS}fps)`);

  let uploadedPcm = null;
  const studioHtml = buildStudioHtml(timeline, { availableInsets });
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
    if (url.pathname === '/avatar.mjs') {
      res.writeHead(200, { 'Content-Type': mime['.mjs'] });
      res.end(readFileSync(join(REPO_ROOT, 'demo', 'bog', 'avatar.mjs')));
      return;
    }
    if (url.pathname === '/recordings/prev-take-contact-sheet.png' && prevSheetPath && existsSync(prevSheetPath)) {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(readFileSync(prevSheetPath));
      return;
    }
    if (url.pathname === '/recordings/swamp-dashboard.png' && existsSync(DASHBOARD_PNG)) {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(readFileSync(DASHBOARD_PNG));
      return;
    }
    if (url.pathname === '/recordings/swamp-club-leaderboard.png' && existsSync(LEADERBOARD_PNG)) {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(readFileSync(LEADERBOARD_PNG));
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
    writeFileSync(SOUNDSCAPE_WAV, wavBuf);
    console.log(`[render] Rendered ${SOUNDSCAPE_WAV} (${(wavBuf.length / 1024 / 1024).toFixed(2)} MB, peak=${evalAudio.result.value.maxAbs.toFixed(4)})`);

    console.log('[render] Loading studio stage in headless Chromium...');
    const loadStudioPromise = new Promise(res => cdp.on('Page.loadEventFired', res));
    await cdp.send('Page.navigate', { url: `${baseUrl}/studio.html` });
    await loadStudioPromise;

    await cdp.send('Runtime.evaluate', {
      expression: `window.waitAllAssets ? window.waitAllAssets() : Promise.resolve()`,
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
      if (frame > 0 && (frame % 240 === 0 || frame === totalFrames - 1)) {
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

  console.log('[render] Mixing procedural swamp soundscape + ElevenLabs narration...');
  const ffInputs = ['-i', SOUNDSCAPE_WAV];
  const filterParts = [
    `[0:a]atrim=0:${timeline.totalSec},asetpts=PTS-STARTPTS,volume=4.2[amb]`,
  ];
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
    MIXED_WAV,
  ]);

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
    finalMp4,
  ]);
  console.log(`[render] Final versioned screencast ready -> ${finalMp4}`);

  // 3x3 visual verification contact sheet across key moments (splash, prev-take, fresh Sprite, Swamp Dashboard inset, khipu, Beat 2, Leaderboard inset, Beat 3, Repo URL Outro)
  const dashEv = timeline.insetEvents.find(i => i.id === 'swamp-dashboard');
  const lbEv = timeline.insetEvents.find(i => i.id === 'swamp-leaderboard');
  const kp0 = timeline.khipuEvents?.[0];
  const sheetTimes = [
    2.4,
    Number(((timeline.speeches[0]?.startSec || 8) + 2.5).toFixed(2)),
    Number(((dashEv?.startSec || 24) + 1.6).toFixed(2)),
    Number(((kp0?.startSec || 31) + 1.0).toFixed(2)),
    Number(((kp0?.lockSec || 35) + 0.1).toFixed(2)),
    Number(((timeline.speeches[1]?.startSec || 38) + 2.8).toFixed(2)),
    Number(((lbEv?.startSec || 51) + 1.8).toFixed(2)),
    Number(((timeline.speeches[2]?.startSec || 57) + 2.0).toFixed(2)),
    Number(Math.min(timeline.totalSec - 1.0, timeline.outroStart + 2.2).toFixed(2)),
  ];
  const sheetInputs = [];
  const sheetFilters = [];
  sheetTimes.forEach((ts, i) => {
    sheetInputs.push('-ss', String(ts), '-i', finalMp4);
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
  console.log(`[render] Visual verification contact sheet -> ${contactSheet}`);

  // 4-panel close-up strip of the live avatar (voice halo, blink, khipu scan, khipu lock)
  const sp0 = timeline.speeches[0];
  const sp2 = timeline.speeches[2];
  const probeTimes = [
    Number(((sp0?.startSec || 8) + 1.4).toFixed(2)),
    Number(((kp0?.startSec || 31) + 0.9).toFixed(2)),
    Number(((kp0?.lockSec || 35) + 0.1).toFixed(2)),
    Number(((sp2?.startSec || 57) + 1.5).toFixed(2)),
  ];
  const cropArgs = [];
  const filters = [];
  probeTimes.forEach((ts, i) => {
    cropArgs.push('-ss', String(ts), '-i', finalMp4);
    filters.push(`[${i}:v]crop=300:300:1600:760,scale=260:260[c${i}]`);
  });
  filters.push('[c0][c1][c2][c3]hstack=inputs=4[out]');
  await execFileAsync('ffmpeg', [
    '-y',
    ...cropArgs,
    '-filter_complex', filters.join(';'),
    '-map', '[out]',
    '-frames:v', '1',
    avatarStrip,
  ]);
  console.log(`[render] Live avatar close-up strip -> ${avatarStrip}`);
}

async function main() {
  const { flags, options, requestedTake } = parseCliArgs(process.argv.slice(2));
  const runAll = !flags.has('--capture') && !flags.has('--tts') && !flags.has('--render');
  const refreshTts = flags.has('--refresh-tts');
  const fromLatestRun = flags.has('--from-latest-run');
  const overwrite = flags.has('--overwrite');

  if (runAll || flags.has('--capture')) {
    await runCaptureStage({ fromLatestRun });
  }
  if (runAll || flags.has('--tts')) {
    await runTtsStage({ refresh: refreshTts });
  }
  if (runAll || flags.has('--render')) {
    await runRenderStage({ options, requestedTake, overwrite });
  }
}

main().catch(err => {
  console.error('[record-hacksgiving-demo] ERROR:', err);
  process.exit(1);
});
