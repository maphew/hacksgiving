import { createBogSound, createCue, isActive, stages } from './cue.mjs';
import {
  BOG_LINES,
  LOCAL_VOICES,
  MAX_LINE_CHARS,
  PREMADE_VOICES,
  lineCacheId,
  normalizeLineText,
  safeSlug,
} from './voices.mjs';

const panel = document.querySelector('#cue');
const stage = document.querySelector('#stage');
const buttons = Object.fromEntries(Array.from(panel.querySelectorAll('[data-action]'), button => [button.dataset.action, button]));
const sound = createBogSound();
const cue = createCue({
  sound,
  timeout: 0,
  render(state) {
    panel.dataset.state = state;
    if (stage.textContent !== stages[state]) stage.textContent = stages[state];
    buttons.start.disabled = isActive(state);
    buttons.advance.disabled = state !== 'reading';
    for (const action of ['finish', 'fail', 'cancel']) buttons[action].disabled = !isActive(state);
  },
});

const ambience = document.querySelector('#ambience');
const ambienceVolume = document.querySelector('#ambience-volume');
const ambienceVolumeOut = document.querySelector('#ambience-volume-out');
const seepsVolume = document.querySelector('#seeps-volume');
const seepsVolumeOut = document.querySelector('#seeps-volume-out');
const soundStatus = document.querySelector('#sound-status');

function syncAmbienceVolume() {
  const pct = Number(ambienceVolume?.value ?? 60);
  if (ambienceVolumeOut) ambienceVolumeOut.textContent = `${pct}%`;
  sound.setVolume(pct / 100);
}

syncAmbienceVolume();
ambienceVolume?.addEventListener('input', syncAmbienceVolume);

async function ensureSoundReady() {
  if (!ambience.checked) return false;
  try {
    await sound.unlock();
    syncAmbienceVolume();
    soundStatus.textContent = '';
    cue.enable(true);
    return true;
  } catch {
    ambience.checked = false;
    cue.enable(false);
    soundStatus.textContent = 'Audio unavailable. The visual cue still works.';
    return false;
  }
}

cue.enable(ambience.checked);

buttons.start.onclick = () => {
  cue.start();
  void ensureSoundReady();
};
buttons.advance.onclick = () => {
  if (ambience.checked) void ensureSoundReady().then(() => cue.advance());
  else cue.advance();
};
buttons.finish.onclick = () => {
  if (ambience.checked) void ensureSoundReady().then(() => cue.complete());
  else cue.complete();
};
buttons.fail.onclick = () => {
  if (ambience.checked) void ensureSoundReady().then(() => cue.fail());
  else cue.fail();
};
buttons.cancel.onclick = () => {
  if (ambience.checked) void ensureSoundReady().then(() => cue.cancel());
  else cue.cancel();
};

ambience.onchange = async () => {
  soundStatus.textContent = '';
  if (!ambience.checked) { cue.enable(false); return; }
  await ensureSoundReady();
};

const matrixHead = document.querySelector('#voice-matrix-head');
const matrixBody = document.querySelector('#voice-matrix-body');
const nowPlayingLabel = document.querySelector('#now-playing-label');
const refreshBtn = document.querySelector('#refresh-btn');
const voice = document.querySelector('#voice');
const voiceStatus = document.querySelector('#voice-status');
const communityPanel = document.querySelector('#community-panel');
const communityQuery = document.querySelector('#community-query');
const communitySearchBtn = document.querySelector('#community-search');
const communityChips = document.querySelector('#community-chips');
const communityResults = document.querySelector('#community-results');
const communityPick = document.querySelector('#community-pick');
const communityStatus = document.querySelector('#community-status');

let serverMode = false;
let hasApiKey = false;
let maxLineChars = MAX_LINE_CHARS;
let linesMap = BOG_LINES;
let premadeVoices = [...PREMADE_VOICES];
let localVoices = [...LOCAL_VOICES];
let communityVoices = [];
let activeCommunityVoice = null;
let cachedMap = {};
let objectUrl;
let activePlayback = null;
const pendingCells = new Set();
const lineTexts = Object.fromEntries(Object.entries(BOG_LINES).map(([k, v]) => [k, v.text]));
const rowRefs = new Map();

for (const event of ['play', 'pause', 'ended', 'emptied', 'error']) {
  voice.addEventListener(event, () => cue.speak(!voice.paused && !voice.ended && !voice.error));
}

function syncSeepsVolume() {
  const pct = Number(seepsVolume?.value ?? 85);
  if (seepsVolumeOut) seepsVolumeOut.textContent = `${pct}%`;
  voice.volume = Math.max(0, Math.min(1, pct / 100));
}

syncSeepsVolume();
seepsVolume?.addEventListener('input', syncSeepsVolume);

function revokeObjectUrl() {
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
  }
}

function allVoices() {
  return [
    ...premadeVoices,
    ...(activeCommunityVoice ? [activeCommunityVoice] : []),
    ...localVoices,
  ];
}

function voiceKey(v) {
  if (v.group === 'local') return `local:${v.slug}`;
  if (v.group === 'community') return `community:${v.voiceId}`;
  return `premade:${v.slug}`;
}

function voiceCachePrefix(v) {
  if (v.group === 'community') return `community-${safeSlug(v.voiceId)}`;
  return v.slug;
}

function voiceTag(v) {
  if (v.slug === 'env-voice') return '.env';
  if (v.group === 'local') return 'Local';
  if (v.group === 'community') return 'Community';
  return 'Premade';
}

function shortVoiceName(v) {
  if (v.slug === 'env-voice') return 'Selected';
  return v.name;
}

function isLineEdited(lineKey) {
  const def = normalizeLineText(linesMap[lineKey]?.text || '');
  const cur = normalizeLineText(lineTexts[lineKey] || '');
  return Boolean(cur) && cur !== def;
}

function isCellCached(v, lineKey) {
  if (v.group === 'local') {
    const supported = (v.lines || ['prompt', 'reply']).includes(lineKey);
    return supported && !isLineEdited(lineKey);
  }
  const cacheId = lineCacheId(lineKey, lineTexts[lineKey]);
  const prefix = voiceCachePrefix(v);
  return Boolean(cachedMap[prefix]?.has(cacheId));
}

function isCellSupported(v, lineKey) {
  if (v.group !== 'local') return true;
  return (v.lines || ['prompt', 'reply']).includes(lineKey) && !isLineEdited(lineKey);
}

function markCached(v, cacheId) {
  const prefix = voiceCachePrefix(v);
  if (!cachedMap[prefix]) cachedMap[prefix] = new Set();
  cachedMap[prefix].add(cacheId);
}

function updateNowPlayingBar() {
  if (!activePlayback) {
    nowPlayingLabel.textContent = 'Select a cell above to play or fetch a sample';
    voice.setAttribute('aria-label', 'Selected voice audition');
    refreshBtn.hidden = true;
    return;
  }
  const { voiceName, lineLabel, isEdited, isSample, voiceObj } = activePlayback;
  const suffix = isSample ? 'Voice sample' : (isEdited ? `${lineLabel} (edited)` : lineLabel);
  const label = `${voiceName} · ${suffix}`;
  nowPlayingLabel.textContent = label;
  voice.setAttribute('aria-label', label);
  refreshBtn.hidden = isSample || voiceObj.group === 'local' || !serverMode || !hasApiKey;
  refreshBtn.disabled = Boolean(
    activePlayback.lineKey && pendingCells.has(`${voiceKey(voiceObj)}:${activePlayback.lineKey}`),
  );
}

function renderCell(td, v, lineKey) {
  td.innerHTML = '';
  const vKey = voiceKey(v);
  const cellKey = `${vKey}:${lineKey}`;
  const line = linesMap[lineKey];
  const rawText = lineTexts[lineKey] ?? '';
  const normalized = normalizeLineText(rawText);

  if (!isCellSupported(v, lineKey)) {
    const span = document.createElement('span');
    span.className = 'cell-na';
    span.textContent = '—';
    span.title = v.group === 'local' && isLineEdited(lineKey)
      ? 'Local Windows WAVs only support the default text'
      : 'Local Windows WAVs only include Breakfast prompt and The bog remembers';
    td.appendChild(span);
    return;
  }

  const cached = isCellCached(v, lineKey);
  const pending = pendingCells.has(cellKey);
  const cacheId = v.group === 'local' ? lineKey : lineCacheId(lineKey, normalized);
  const isActiveCell = Boolean(
    activePlayback &&
    !activePlayback.isSample &&
    voiceKey(activePlayback.voiceObj) === vKey &&
    activePlayback.lineKey === lineKey &&
    activePlayback.cacheId === cacheId,
  );

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cell-btn';
  btn.dataset.kind = cached ? 'play' : 'fetch';
  btn.dataset.active = isActiveCell ? 'true' : 'false';
  btn.disabled = pending || !normalized;
  if (pending) {
    btn.textContent = '…';
  } else if (cached) {
    btn.textContent = '▶';
  } else {
    btn.textContent = 'Fetch';
  }
  const actionLabel = cached ? 'Play' : 'Fetch';
  btn.title = `${actionLabel} ${v.name} · ${line.label}`;
  btn.setAttribute('aria-label', `${actionLabel} ${v.name} · ${line.label}`);
  btn.onclick = () => triggerCell(v, lineKey, false);
  td.appendChild(btn);
}

function updateRowCells(lineKey) {
  const ref = rowRefs.get(lineKey);
  if (!ref) return;
  const text = lineTexts[lineKey] ?? '';
  const normalized = normalizeLineText(text);
  ref.counter.textContent = `${text.length}/${maxLineChars}`;
  ref.resetBtn.hidden = normalized === normalizeLineText(linesMap[lineKey]?.text || '');
  const voices = allVoices();
  voices.forEach((v, idx) => {
    const td = ref.cells[idx];
    if (td) renderCell(td, v, lineKey);
  });
}

function updateAllCells() {
  for (const lineKey of Object.keys(linesMap)) {
    updateRowCells(lineKey);
  }
  updateNowPlayingBar();
}

function renderMatrix() {
  const voices = allVoices();
  matrixHead.innerHTML = '';
  const headRow = document.createElement('tr');

  const lineTh = document.createElement('th');
  lineTh.className = 'line-col';
  lineTh.scope = 'col';
  lineTh.textContent = 'Line (editable, max 140 chars)';
  headRow.appendChild(lineTh);

  for (const v of voices) {
    const th = document.createElement('th');
    th.className = 'voice-col';
    th.scope = 'col';
    th.title = v.description || v.note || v.name;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'voice-col-name';
    nameSpan.textContent = shortVoiceName(v);
    th.appendChild(nameSpan);

    const tagSpan = document.createElement('span');
    tagSpan.className = 'voice-col-tag';
    tagSpan.textContent = voiceTag(v);
    th.appendChild(tagSpan);

    if (v.previewUrl) {
      const sampleBtn = document.createElement('button');
      sampleBtn.type = 'button';
      sampleBtn.className = 'sample-link';
      sampleBtn.textContent = 'Sample';
      sampleBtn.title = `Play ElevenLabs preview for ${v.name}`;
      sampleBtn.onclick = () => playSample(v);
      th.appendChild(sampleBtn);
    }

    headRow.appendChild(th);
  }
  matrixHead.appendChild(headRow);

  matrixBody.innerHTML = '';
  rowRefs.clear();

  for (const [lineKey, line] of Object.entries(linesMap)) {
    const tr = document.createElement('tr');

    const lineTd = document.createElement('td');
    const label = document.createElement('label');
    label.className = 'line-label';
    const inputId = `line-text-${lineKey}`;
    label.htmlFor = inputId;
    label.textContent = line.label;

    const textarea = document.createElement('textarea');
    textarea.id = inputId;
    textarea.className = 'line-input';
    textarea.rows = 2;
    textarea.maxLength = maxLineChars;
    textarea.value = lineTexts[lineKey] ?? line.text;

    const meta = document.createElement('div');
    meta.className = 'line-meta';
    const counter = document.createElement('span');
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'line-reset';
    resetBtn.textContent = 'Reset';
    resetBtn.onclick = () => {
      lineTexts[lineKey] = line.text;
      textarea.value = line.text;
      updateRowCells(lineKey);
    };
    meta.append(counter, resetBtn);

    textarea.addEventListener('input', () => {
      lineTexts[lineKey] = textarea.value;
      updateRowCells(lineKey);
    });

    lineTd.append(label, textarea, meta);
    tr.appendChild(lineTd);

    const cells = [];
    for (const v of voices) {
      const td = document.createElement('td');
      td.className = 'cell';
      tr.appendChild(td);
      cells.push(td);
    }

    rowRefs.set(lineKey, { textarea, counter, resetBtn, cells });
    matrixBody.appendChild(tr);
    updateRowCells(lineKey);
  }

  updateNowPlayingBar();
}

async function triggerCell(v, lineKey, refresh = false, textOverride) {
  const line = linesMap[lineKey];
  if (!v || !line) return;

  const rawText = textOverride !== undefined ? textOverride : (lineTexts[lineKey] ?? line.text);
  const normalized = normalizeLineText(rawText);
  if (!normalized) {
    voiceStatus.textContent = 'Enter some text for this line before fetching.';
    return;
  }
  if (normalized.length > maxLineChars) {
    voiceStatus.textContent = `Line text must be ${maxLineChars} characters or fewer.`;
    return;
  }

  voice.pause();
  cue.speak(false);

  const edited = normalized !== normalizeLineText(line.text);
  const vKey = voiceKey(v);
  const cellKey = `${vKey}:${lineKey}`;

  if (v.group === 'local') {
    if (!isCellSupported(v, lineKey)) return;
    revokeObjectUrl();
    voice.src = `audio/${v.slug}-${lineKey}.wav`;
    activePlayback = {
      voiceObj: v,
      voiceName: v.name,
      lineKey,
      lineLabel: line.label,
      cacheId: lineKey,
      text: line.text,
      isEdited: false,
      isSample: false,
    };
    updateAllCells();
    voiceStatus.textContent = `Playing local Windows clip (${v.name} · ${line.label}).`;
    try {
      await voice.play();
    } catch {
      voiceStatus.textContent = 'Clip unavailable. Run scripts/New-BogAuditions.ps1 and refresh.';
    }
    return;
  }

  const cacheId = lineCacheId(lineKey, normalized);

  if (!serverMode) {
    revokeObjectUrl();
    const prefix = voiceCachePrefix(v);
    voice.src = prefix ? `audio/el-${prefix}-${cacheId}.mp3` : (v.previewUrl || '');
    activePlayback = {
      voiceObj: v,
      voiceName: v.name,
      lineKey,
      lineLabel: line.label,
      cacheId,
      text: normalized,
      isEdited: edited,
      isSample: false,
    };
    updateAllCells();
    voiceStatus.textContent = 'Static mode: playing cached clip if present. Run ./run.ps1 or node demo/bog/server.mjs for live ElevenLabs fetching.';
    try {
      await voice.play();
    } catch {
      voiceStatus.textContent = 'No cached clip found. Run ./run.ps1 (or node demo/bog/server.mjs) with ELEVENLABS_API_KEY in .env.';
    }
    return;
  }

  pendingCells.add(cellKey);
  updateRowCells(lineKey);
  updateNowPlayingBar();
  voiceStatus.textContent = refresh
    ? `Generating fresh ElevenLabs take (${v.name} · ${line.label})...`
    : (isCellCached(v, lineKey)
      ? `Loading cached read (${v.name} · ${line.label})...`
      : `Fetching via ElevenLabs (${v.name} · ${line.label})...`);

  try {
    const res = await fetch('/api/audition', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        voiceSlug: v.slug,
        voiceId: v.voiceId,
        publicOwnerId: v.publicOwnerId,
        voiceName: v.name,
        lineKey,
        text: normalized,
        refresh,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      voiceStatus.textContent = err.error || `Fetch failed (HTTP ${res.status}).`;
      return;
    }
    const cacheHeader = res.headers.get('X-Bog-Cache');
    const resolvedCacheId = res.headers.get('X-Bog-Cache-Id') || cacheId;
    const blob = await res.blob();
    revokeObjectUrl();
    objectUrl = URL.createObjectURL(blob);
    voice.src = objectUrl;
    markCached(v, resolvedCacheId);
    activePlayback = {
      voiceObj: v,
      voiceName: v.name,
      lineKey,
      lineLabel: line.label,
      cacheId: resolvedCacheId,
      text: normalized,
      isEdited: edited,
      isSample: false,
    };
    voiceStatus.textContent = cacheHeader === 'hit'
      ? `Playing cached read (${v.name} · ${line.label}).`
      : `Fetched via ElevenLabs (${v.name} · ${line.label}) and cached locally.`;
    await voice.play();
  } catch (err) {
    voiceStatus.textContent = `Audition error: ${err.message}`;
  } finally {
    pendingCells.delete(cellKey);
    updateAllCells();
  }
}

async function playSample(v) {
  if (!v?.previewUrl) return;
  voice.pause();
  cue.speak(false);
  revokeObjectUrl();
  voice.src = v.previewUrl;
  activePlayback = {
    voiceObj: v,
    voiceName: v.name,
    lineKey: null,
    lineLabel: 'Voice sample',
    cacheId: null,
    text: '',
    isEdited: false,
    isSample: true,
  };
  updateAllCells();
  voiceStatus.textContent = `Playing ElevenLabs voice sample (${v.name})...`;
  try {
    await voice.play();
  } catch {
    voiceStatus.textContent = 'Could not play ElevenLabs preview sample (network or browser autoplay blocked).';
  }
}

async function searchCommunity(query) {
  if (!serverMode || !hasApiKey) return;
  communityStatus.textContent = `Searching ElevenLabs Community Library for "${query}"...`;
  communitySearchBtn.disabled = true;
  try {
    const res = await fetch(`/api/community?q=${encodeURIComponent(query)}`);
    const data = await res.json().catch(() => ({ error: `HTTP ${res.status}`, voices: [] }));
    if (!res.ok) {
      communityStatus.textContent = data.error || `Community search failed (HTTP ${res.status}).`;
      return;
    }
    communityVoices = data.voices || [];
    if (communityVoices.length === 0) {
      communityStatus.textContent = `No community voices matched "${query}". Try gravelly, weathered, or Grandpa Georg.`;
      return;
    }
    communityPick.innerHTML = '';
    for (const item of communityVoices) {
      const option = document.createElement('option');
      option.value = item.voiceId;
      option.textContent = item.note ? `${item.name} · ${item.note}` : item.name;
      communityPick.appendChild(option);
    }
    activeCommunityVoice = communityVoices[0];
    communityPick.value = activeCommunityVoice.voiceId;
    communityResults.hidden = false;
    renderMatrix();
    communityStatus.textContent = `Loaded ${communityVoices.length} community voice(s) for "${query}". Pick one above to switch the Community column in the matrix.`;
  } catch (err) {
    communityStatus.textContent = `Community search error: ${err.message}`;
  } finally {
    communitySearchBtn.disabled = false;
  }
}

async function initVoices() {
  try {
    const res = await fetch('/api/config');
    if (res.ok) {
      const cfg = await res.json();
      serverMode = true;
      hasApiKey = Boolean(cfg.hasApiKey);
      maxLineChars = Number(cfg.maxLineChars) || MAX_LINE_CHARS;
      linesMap = cfg.lines || BOG_LINES;
      premadeVoices = cfg.premadeVoices || [...PREMADE_VOICES];
      localVoices = cfg.localVoices || [...LOCAL_VOICES];
      cachedMap = Object.fromEntries(
        Object.entries(cfg.cached || {}).map(([k, list]) => [k, new Set(list)]),
      );

      if (cfg.communityEnabled) {
        communityPanel.hidden = false;
        communityChips.innerHTML = '';
        for (const term of cfg.communityQueries || []) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.textContent = term;
          chip.onclick = () => {
            communityQuery.value = term;
            searchCommunity(term);
          };
          communityChips.appendChild(chip);
        }
        communityStatus.textContent = 'Pick a tag or search above to add a community voice column to the matrix.';
      }
    }
  } catch {
    serverMode = false;
  }

  renderMatrix();
  await initLocalRunner();
}

const localForm = document.querySelector('#local-form');
const localPrereqs = document.querySelector('#local-prereqs');
const repoPathInput = document.querySelector('#repo-path');
const localPromptInput = document.querySelector('#local-prompt');
const localRunBtn = document.querySelector('#local-run-btn');
const localCancelBtn = document.querySelector('#local-cancel-btn');
const localReplayBtn = document.querySelector('#local-replay-btn');
const localStatus = document.querySelector('#local-status');
const localResult = document.querySelector('#local-result');
const localOutcome = document.querySelector('#local-outcome');
const localMeta = document.querySelector('#local-meta');
const localRationale = document.querySelector('#local-rationale');
const localTaskTitle = document.querySelector('#local-task-title');
const localQuestion = document.querySelector('#local-question');
const localTaskDesc = document.querySelector('#local-task-desc');

let localAbort;

function renderLocalResult(result) {
  const { runId, reused, scan, bead } = result;
  const sig = scan.signals || {};
  localOutcome.textContent = reused
    ? `The bog remembers: reused Bead ${bead.id} (${bead.status})`
    : `Planted Bead ${bead.id} (${bead.status})`;

  const rows = [
    ['Repository', `${scan.repoName} (${scan.branch} @ ${scan.headSha})`],
    ['Path', scan.repoPath],
    ['Swamp run ID', runId || '(recorded in Swamp)'],
    ['Bead ID', `${bead.id} (${bead.status})`],
    ['Category', scan.category],
    ['Replay ref', bead.externalRef || scan.task?.externalRef || ''],
    ['Signals', `${sig.readmeStubs?.length ?? 0} README stub(s), ${sig.dirtyCount ?? 0} uncommitted, ${sig.stashCount ?? 0} stash(es), ${sig.unmergedBranchCount ?? 0} unmerged branch(es), ${sig.markerCount ?? 0} TODO/FIXME`],
  ];
  localMeta.innerHTML = '';
  for (const [label, value] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    localMeta.append(dt, dd);
  }

  localRationale.textContent = scan.rationale || '';
  localTaskTitle.textContent = bead.title || scan.task?.title || '';
  localTaskDesc.textContent = scan.task?.description || '';

  if (scan.questionOutcome && scan.questionOutcome !== 'not-needed') {
    localQuestion.hidden = false;
    localQuestion.textContent = `Question (${scan.questionOutcome}): ${scan.skippedAction || ''}`;
  } else {
    localQuestion.hidden = true;
    localQuestion.textContent = '';
  }

  localResult.hidden = false;
  localReplayBtn.hidden = false;
}

async function initLocalRunner() {
  if (!serverMode) {
    localPrereqs.textContent = 'Static preview mode: launch with ./run.ps1 or node demo/bog/server.mjs to run against a local repository.';
    localRunBtn.disabled = true;
    return;
  }
  try {
    const res = await fetch('/api/local/status');
    const data = await res.json();
    localPrereqs.textContent = data.message || (data.ready ? 'Ready for local Swamp + Beads runs.' : 'Prerequisites incomplete.');
  } catch {
    localPrereqs.textContent = 'Could not reach /api/local/status.';
  }
}

async function runLocalCompost() {
  const repoPath = repoPathInput.value.trim();
  if (!repoPath) {
    localStatus.textContent = 'Enter a local Git repository path first.';
    repoPathInput.focus();
    return;
  }
  const prompt = localPromptInput.value.trim();

  localAbort?.abort();
  localAbort = new AbortController();
  localRunBtn.disabled = true;
  localReplayBtn.disabled = true;
  localCancelBtn.disabled = false;
  localStatus.textContent = 'Starting local Swamp workflow...';
  cue.start();
  void ensureSoundReady();

  try {
    const res = await fetch('/api/local/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoPath, prompt }),
      signal: localAbort.signal,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      cue.fail();
      localStatus.textContent = err.error || `Local run failed (HTTP ${res.status}).`;
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;

    const handleFrame = (frame) => {
      let eventName = 'message';
      const dataLines = [];
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length === 0) return;
      const payload = JSON.parse(dataLines.join('\n'));
      if (eventName === 'stage') {
        if (payload.state === 'planting') cue.advance();
        localStatus.textContent = payload.message || '';
      } else if (eventName === 'done') {
        finished = true;
        cue.complete();
        renderLocalResult(payload);
        localStatus.textContent = payload.reused
          ? `Done: Swamp run ${payload.runId || ''} reused Bead ${payload.bead.id}.`
          : `Done: Swamp run ${payload.runId || ''} planted Bead ${payload.bead.id}.`;
      } else if (eventName === 'error') {
        finished = true;
        cue.fail();
        localStatus.textContent = payload.error || 'Local Seeps run failed.';
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep;
      while ((sep = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        if (frame.trim()) handleFrame(frame);
      }
    }
    if (buffer.trim()) handleFrame(buffer);
    if (!finished && !localAbort.signal.aborted) {
      cue.fail();
      localStatus.textContent = 'Run ended unexpectedly before returning a result.';
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      cue.cancel();
      localStatus.textContent = 'Run cancelled.';
    } else {
      cue.fail();
      localStatus.textContent = `Local run error: ${err.message}`;
    }
  } finally {
    localAbort = undefined;
    localRunBtn.disabled = false;
    localReplayBtn.disabled = false;
    localCancelBtn.disabled = true;
  }
}

localForm.addEventListener('submit', event => {
  event.preventDefault();
  runLocalCompost();
});
localReplayBtn.onclick = () => runLocalCompost();
localCancelBtn.onclick = () => {
  localAbort?.abort();
};

refreshBtn.onclick = () => {
  if (!activePlayback || activePlayback.isSample || !activePlayback.lineKey) return;
  triggerCell(activePlayback.voiceObj, activePlayback.lineKey, true, activePlayback.text);
};
communityPick.onchange = () => {
  activeCommunityVoice = communityVoices.find(item => item.voiceId === communityPick.value) || null;
  renderMatrix();
};
communitySearchBtn.onclick = () => searchCommunity(communityQuery.value.trim() || 'gravelly');
communityQuery.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    searchCommunity(communityQuery.value.trim() || 'gravelly');
  }
});

initVoices();

window.addEventListener('pagehide', () => {
  localAbort?.abort();
  cue.cancel();
  cue.enable(false);
  ambience.checked = false;
  voice.pause();
  revokeObjectUrl();
});
