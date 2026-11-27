import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BOG_LINES,
  COMMUNITY_QUERIES,
  DEFAULT_MODEL_ID,
  LOCAL_VOICES,
  MAX_LINE_CHARS,
  PREMADE_VOICES,
  buildTtsPayload,
  lineCacheId,
  normalizeLineText,
  parseDotEnv,
  safeSlug,
} from './voices.mjs';
import {
  DEFAULT_PROMPT,
  checkLocalPrerequisites,
  runLocalSeeps,
} from '../../scripts/seeps-local.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const VALID_VOICE_ID = /^[A-Za-z0-9_-]{8,64}$/;
const ELEVEN_BASE = 'https://api.elevenlabs.io/v1';

export function loadEnv(repoRoot, processEnv = process.env) {
  const envPath = join(repoRoot, '.env');
  const fileEnv = existsSync(envPath) ? parseDotEnv(readFileSync(envPath, 'utf8')) : {};
  return {
    apiKey: (processEnv.ELEVENLABS_API_KEY || fileEnv.ELEVENLABS_API_KEY || '').trim(),
    voiceId: (processEnv.ELEVENLABS_VOICE_ID || fileEnv.ELEVENLABS_VOICE_ID || '').trim(),
    modelId: (processEnv.ELEVENLABS_MODEL_ID || fileEnv.ELEVENLABS_MODEL_ID || DEFAULT_MODEL_ID).trim() || DEFAULT_MODEL_ID,
  };
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(payload);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 16_384) throw Object.assign(new Error('Request body too large'), { status: 413 });
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

async function parseErrorDetail(response) {
  const text = await response.text().catch(() => '');
  try {
    const parsed = JSON.parse(text);
    return parsed?.detail?.message || parsed?.detail?.status || (typeof parsed?.detail === 'string' ? parsed.detail : '') || text;
  } catch {
    return text;
  }
}

export function createApp({
  demoDir,
  repoRoot = resolve(demoDir, '../..'),
  env = loadEnv(repoRoot),
  fetchImpl = fetch,
  localPrereqs = checkLocalPrerequisites,
  runLocal = runLocalSeeps,
} = {}) {
  const audioDir = join(demoDir, 'audio');
  const premadeBySlug = new Map(PREMADE_VOICES.map(v => [v.slug, v]));

  function getCachedPath(cacheKey) {
    return join(audioDir, `el-${safeSlug(cacheKey)}.mp3`);
  }

  function listCachedMap() {
    const map = {};
    for (const v of PREMADE_VOICES) {
      map[v.slug] = [];
    }
    if (env.voiceId) {
      map['env-voice'] = [];
    }
    if (!existsSync(audioDir)) return map;

    const lineKeys = Object.keys(BOG_LINES).sort((a, b) => b.length - a.length);
    const cacheIdPattern = new RegExp(`^((?:${lineKeys.join('|')})(?:-t[0-9a-f]{8})?)$`);
    const knownPrefixes = Object.keys(map);

    for (const entry of readdirSync(audioDir)) {
      if (!entry.startsWith('el-') || !entry.endsWith('.mp3')) continue;
      const stem = entry.slice(3, -4);
      let matched = false;
      for (const prefix of knownPrefixes) {
        const head = `${prefix}-`;
        if (stem.startsWith(head)) {
          const rest = stem.slice(head.length);
          if (cacheIdPattern.test(rest)) {
            map[prefix].push(rest);
          }
          matched = true;
          break;
        }
      }
      if (!matched && stem.startsWith('community-')) {
        const rest = stem.slice('community-'.length);
        for (const lineKey of lineKeys) {
          const marker = new RegExp(`^([a-z0-9_-]+)-(${lineKey}(?:-t[0-9a-f]{8})?)$`);
          const m = rest.match(marker);
          if (m) {
            const communityKey = `community-${m[1]}`;
            map[communityKey] ??= [];
            map[communityKey].push(m[2]);
            break;
          }
        }
      }
    }
    return map;
  }

  async function synthesize(voiceId, payload) {
    return fetchImpl(`${ELEVEN_BASE}/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: 'POST',
      headers: {
        'xi-api-key': env.apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify(payload),
    });
  }

  async function handleCommunity(reqUrl, res) {
    if (!env.apiKey) {
      return sendJson(res, 403, {
        enabled: false,
        error: 'Add ELEVENLABS_API_KEY to .env to enable ElevenLabs Community Voice Library auditions.',
      });
    }
    const query = (reqUrl.searchParams.get('q') || '').trim() || 'gravelly';
    const params = new URLSearchParams({
      search: query,
      page_size: '12',
      language: 'en',
    });
    try {
      const response = await fetchImpl(`${ELEVEN_BASE}/shared-voices?${params}`, {
        headers: { 'xi-api-key': env.apiKey, Accept: 'application/json' },
      });
      if (!response.ok) {
        const detail = await parseErrorDetail(response);
        const hint = response.status === 401
          ? 'Check ELEVENLABS_API_KEY in .env.'
          : response.status === 402 || response.status === 403
            ? 'Your ElevenLabs plan may restrict API access to the Community Voice Library.'
            : 'ElevenLabs returned an error.';
        return sendJson(res, response.status, {
          enabled: true,
          error: `${hint}${detail ? ` (${detail})` : ''}`,
          voices: [],
        });
      }
      const data = await response.json();
      const voices = (data.voices || []).map(v => ({
        voiceId: v.voice_id,
        publicOwnerId: v.public_owner_id || '',
        name: v.name || 'Unnamed voice',
        note: [v.descriptive, v.age, v.accent, v.category].filter(Boolean).join(' · ') || 'Community voice',
        description: v.description || '',
        previewUrl: v.preview_url || '',
        group: 'community',
      }));
      return sendJson(res, 200, { enabled: true, query, voices });
    } catch (err) {
      return sendJson(res, 502, { enabled: true, error: `Could not reach ElevenLabs: ${err.message}`, voices: [] });
    }
  }

  async function handleAudition(req, res) {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.status || 400, { error: 'Invalid JSON request.' });
    }

    const { voiceSlug, voiceId: rawVoiceId, publicOwnerId, lineKey, text, refresh } = body;
    if (!BOG_LINES[lineKey]) {
      return sendJson(res, 400, { error: 'Unknown audition line.' });
    }
    const hasCustomText = text !== undefined && text !== null;
    const customText = hasCustomText ? normalizeLineText(text) : '';
    if (hasCustomText && !customText) {
      return sendJson(res, 400, { error: 'Line text cannot be empty.' });
    }
    if (customText.length > MAX_LINE_CHARS) {
      return sendJson(res, 400, { error: `Line text must be ${MAX_LINE_CHARS} characters or fewer.` });
    }

    let resolvedId = '';
    let voiceMeta = {};
    let cachePrefix = '';

    if (voiceSlug === 'env-voice') {
      if (!env.voiceId) return sendJson(res, 400, { error: 'ELEVENLABS_VOICE_ID is not set in .env.' });
      resolvedId = env.voiceId;
      cachePrefix = 'env-voice';
    } else if (voiceSlug && premadeBySlug.has(voiceSlug)) {
      voiceMeta = premadeBySlug.get(voiceSlug);
      resolvedId = voiceMeta.id;
      cachePrefix = voiceSlug;
    } else if (rawVoiceId && VALID_VOICE_ID.test(rawVoiceId)) {
      if (!env.apiKey) {
        return sendJson(res, 403, { error: 'Add ELEVENLABS_API_KEY to .env to audition community voices.' });
      }
      resolvedId = rawVoiceId;
      cachePrefix = `community-${rawVoiceId}`;
    } else {
      return sendJson(res, 400, { error: 'Unknown or invalid voice selection.' });
    }

    const cacheId = lineCacheId(lineKey, customText);
    const cachePath = getCachedPath(`${cachePrefix}-${cacheId}`);
    if (!refresh && existsSync(cachePath)) {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'X-Bog-Cache': 'hit', 'X-Bog-Cache-Id': cacheId });
      return res.end(readFileSync(cachePath));
    }

    if (!env.apiKey) {
      return sendJson(res, 401, {
        error: 'Add ELEVENLABS_API_KEY to .env to synthesize live bog lines with ElevenLabs premade voices.',
      });
    }

    const payload = buildTtsPayload(lineKey, voiceMeta, env.modelId, customText);
    try {
      let response = await synthesize(resolvedId, payload);
      if (response.status === 404 && publicOwnerId && VALID_VOICE_ID.test(publicOwnerId)) {
        // Community voice may need to be added to the account before TTS synthesis.
        const addRes = await fetchImpl(
          `${ELEVEN_BASE}/voices/add/${encodeURIComponent(publicOwnerId)}/${encodeURIComponent(resolvedId)}`,
          {
            method: 'POST',
            headers: { 'xi-api-key': env.apiKey, 'Content-Type': 'application/json' },
            body: JSON.stringify({ new_name: safeSlug(body.voiceName || `bog-${resolvedId}`) }),
          },
        );
        if (addRes.ok) {
          response = await synthesize(resolvedId, payload);
        }
      }

      if (!response.ok) {
        const detail = await parseErrorDetail(response);
        const tierHint = (response.status === 402 || response.status === 403) && cachePrefix.startsWith('community-')
          ? 'Community voice TTS requires a paid ElevenLabs plan; use "Sample" to hear its preview.'
          : 'ElevenLabs synthesis failed.';
        return sendJson(res, response.status, { error: `${tierHint}${detail ? ` (${detail})` : ''}` });
      }

      const audioBuffer = Buffer.from(await response.arrayBuffer());
      mkdirSync(audioDir, { recursive: true });
      writeFileSync(cachePath, audioBuffer);
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'X-Bog-Cache': 'miss', 'X-Bog-Cache-Id': cacheId });
      return res.end(audioBuffer);
    } catch (err) {
      return sendJson(res, 502, { error: `Could not reach ElevenLabs: ${err.message}` });
    }
  }

  function handleStatic(reqUrl, res) {
    const pathname = reqUrl.pathname === '/' ? '/index.html' : decodeURIComponent(reqUrl.pathname);
    const rel = normalize(pathname).replace(/^([/\\])+/, '');
    const fullPath = resolve(demoDir, rel);
    const rootWithSep = resolve(demoDir) + (process.platform === 'win32' ? '\\' : '/');
    if (fullPath !== resolve(demoDir) && !fullPath.startsWith(rootWithSep)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    if (!existsSync(fullPath)) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = extname(fullPath).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    if (ext === '.html' || ext === '.mjs' || ext === '.js' || ext === '.css') {
      headers['Cache-Control'] = 'no-store';
    }
    res.writeHead(200, headers);
    return res.end(readFileSync(fullPath));
  }

  async function handleLocalStatus(res) {
    try {
      const status = await localPrereqs({ swampRoot: repoRoot });
      return sendJson(res, 200, { ...status, defaultPrompt: DEFAULT_PROMPT });
    } catch (err) {
      return sendJson(res, 500, { ready: false, message: `Could not check local prerequisites: ${err.message}` });
    }
  }

  async function handleLocalRun(req, res) {
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, err.status || 400, { error: 'Invalid JSON request.' });
    }

    const repoPath = String(body.repoPath ?? '').trim();
    if (!repoPath) {
      return sendJson(res, 400, { error: 'Enter a path to a local git repository.' });
    }
    const prompt = String(body.prompt ?? '').trim() || DEFAULT_PROMPT;
    const questionTimeoutSeconds = body.questionTimeoutSeconds === undefined
      ? 15
      : Number(body.questionTimeoutSeconds);

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });

    let closed = false;
    const controller = new AbortController();
    const writeEvent = (event, data) => {
      if (closed) return;
      const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      if (typeof res.write === 'function') res.write(chunk);
    };

    if (typeof req.on === 'function') {
      req.on('close', () => {
        if (!closed) {
          closed = true;
          controller.abort();
        }
      });
    }

    try {
      const result = await runLocal({
        repoPath,
        prompt,
        questionTimeoutSeconds,
        swampRoot: repoRoot,
        signal: controller.signal,
        onStage(stage) {
          writeEvent('stage', stage);
        },
      });
      writeEvent('done', result);
    } catch (err) {
      if (!controller.signal.aborted) {
        writeEvent('error', { error: err?.message || 'Local Seeps run failed.' });
      }
    } finally {
      closed = true;
      res.end();
    }
  }

  return async function handler(req, res) {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'GET' && reqUrl.pathname === '/api/config') {
      const premadeVoices = PREMADE_VOICES.map(({ slug, name, note, group, previewUrl }) => ({
        slug,
        name,
        note,
        group,
        previewUrl: previewUrl || '',
      }));
      if (env.voiceId) {
        premadeVoices.unshift({
          slug: 'env-voice',
          name: 'Selected (.env voice)',
          note: 'Configured via ELEVENLABS_VOICE_ID',
          group: 'premade',
          previewUrl: '',
        });
      }
      return sendJson(res, 200, {
        hasApiKey: Boolean(env.apiKey),
        communityEnabled: Boolean(env.apiKey),
        modelId: env.modelId,
        maxLineChars: MAX_LINE_CHARS,
        lines: BOG_LINES,
        premadeVoices,
        localVoices: LOCAL_VOICES,
        communityQueries: COMMUNITY_QUERIES,
        cached: listCachedMap(),
      });
    }
    if (req.method === 'GET' && reqUrl.pathname === '/api/local/status') {
      return handleLocalStatus(res);
    }
    if (req.method === 'POST' && reqUrl.pathname === '/api/local/run') {
      return handleLocalRun(req, res);
    }
    if (req.method === 'GET' && reqUrl.pathname === '/api/community') {
      return handleCommunity(reqUrl, res);
    }
    if (req.method === 'POST' && reqUrl.pathname === '/api/audition') {
      return handleAudition(req, res);
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      return handleStatic(reqUrl, res);
    }
    res.writeHead(405);
    res.end('Method not allowed');
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const portIndex = args.indexOf('--port');
  const port = Number(portIndex >= 0 ? args[portIndex + 1] : process.env.PORT || 8076);
  const openBrowser = args.includes('--open');
  const demoDir = resolve(fileURLToPath(new URL('.', import.meta.url)));
  const repoRoot = resolve(demoDir, '../..');
  const env = loadEnv(repoRoot);
  const server = createServer(createApp({ demoDir, repoRoot, env }));
  server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}/`;
    const mode = env.apiKey ? 'ElevenLabs key detected (.env): premade + community enabled' : 'no ELEVENLABS_API_KEY in .env: premade previews & local clips only';
    console.log(`Seeps Boggin rehearsal listening at ${url} (${mode})`);
    if (openBrowser) {
      if (process.platform === 'win32') execFile('cmd', ['/c', 'start', '', url]);
      else if (process.platform === 'darwin') execFile('open', [url]);
      else execFile('xdg-open', [url]);
    }
  });
}
