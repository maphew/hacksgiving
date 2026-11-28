import {
  DEFAULT_AMBIENCE_PCT,
  DEFAULT_NARRATION_PCT,
  LAYER_LABELS,
  createSwampSoundscape,
  mapBehaviorToLayer,
} from './soundscape.mjs';
import { renderSeepsAvatar } from './avatar.mjs';

const params = new URLSearchParams(window.location.search);
const bgParam = params.get('transparent') === '1' ? 'transparent' : (params.get('bg') || 'bog');
document.body.dataset.bg = bgParam;
if (params.get('clean') === '1') document.body.classList.add('clean');
const customSize = Number(params.get('size'));
if (Number.isFinite(customSize) && customSize >= 80 && customSize <= 320) {
  document.documentElement.style.setProperty('--size', `${Math.round(customSize)}px`);
}

const hud = document.querySelector('#hud');
const hideHudBtn = document.querySelector('#hide-hud-btn');
const connStatus = document.querySelector('#conn-status');
const audioBtn = document.querySelector('#audio-btn');
const rehearseBtn = document.querySelector('#rehearse-btn');
const silenceBtn = document.querySelector('#silence-btn');
const ambienceSlider = document.querySelector('#ambience-slider');
const ambienceOut = document.querySelector('#ambience-out');
const narrationSlider = document.querySelector('#narration-slider');
const narrationOut = document.querySelector('#narration-out');
const layersBar = document.querySelector('#layers-bar');
const eventFeed = document.querySelector('#event-feed');

const captionPill = document.querySelector('#caption-pill');
const captionText = document.querySelector('#caption-text');
const activityPill = document.querySelector('#activity-pill');
const activityLabel = document.querySelector('#activity-label');
const activityLayers = document.querySelector('#activity-layers');
const avatarWrap = document.querySelector('#avatar-wrap');
const avatarCanvas = document.querySelector('#avatar-canvas');
const avatarPortrait = document.querySelector('#avatar-portrait');
const audioBadge = document.querySelector('#audio-badge');
const voiceAudio = document.querySelector('#stage-voice');

const soundscape = createSwampSoundscape();

const initAmbience = Number(params.get('ambience'));
const initNarration = Number(params.get('narration'));
ambienceSlider.value = String(
  Number.isFinite(initAmbience) && initAmbience >= 0 && initAmbience <= 100
    ? Math.round(initAmbience)
    : DEFAULT_AMBIENCE_PCT,
);
narrationSlider.value = String(
  Number.isFinite(initNarration) && initNarration >= 0 && initNarration <= 100
    ? Math.round(initNarration)
    : DEFAULT_NARRATION_PCT,
);

let audioEnabled = false;
let hasServerTts = false;
let speaking = false;
let working = false;
let objectUrl = null;
let captionHideTimer = null;
let activityHideTimer = null;
let rehearseTimers = [];

const speechQueue = [];
let drainingSpeech = false;

function syncVolumes() {
  const ambPct = Number(ambienceSlider.value);
  const narPct = Number(narrationSlider.value);
  ambienceOut.textContent = `${ambPct}%`;
  narrationOut.textContent = `${narPct}%`;
  soundscape.setAmbienceVolume(ambPct / 100);
  voiceAudio.volume = Math.max(0, Math.min(1, narPct / 100));
}
syncVolumes();
ambienceSlider.addEventListener('input', syncVolumes);
narrationSlider.addEventListener('input', syncVolumes);

function appendFeed(tag, text, isSpeech = false) {
  if (eventFeed.children.length === 1 && eventFeed.firstElementChild.textContent.startsWith('Waiting for')) {
    eventFeed.innerHTML = '';
  }
  const div = document.createElement('div');
  div.className = 'feed-item';
  const time = new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const tagSpan = document.createElement('span');
  tagSpan.className = 'tag';
  tagSpan.textContent = `[${time}] ${tag} `;
  const msgSpan = document.createElement('span');
  if (isSpeech) msgSpan.className = 'say';
  msgSpan.textContent = text;
  div.append(tagSpan, msgSpan);
  eventFeed.prepend(div);
  while (eventFeed.children.length > 35) eventFeed.lastElementChild.remove();
}

function renderActiveLayers() {
  const active = soundscape.getActiveLayers();
  for (const chip of layersBar.querySelectorAll('[data-layer]')) {
    chip.dataset.active = active.includes(chip.dataset.layer) ? 'true' : 'false';
  }
  activityLayers.innerHTML = '';
  for (const layer of active) {
    const span = document.createElement('span');
    span.textContent = LAYER_LABELS[layer] || layer;
    activityLayers.appendChild(span);
  }
  avatarWrap.dataset.working = working ? 'true' : 'false';
  avatarWrap.dataset.speaking = speaking ? 'true' : 'false';
}

function showActivity(label, keepVisible = true) {
  clearTimeout(activityHideTimer);
  activityLabel.textContent = label;
  activityPill.dataset.visible = 'true';
  renderActiveLayers();
  if (!keepVisible) {
    activityHideTimer = setTimeout(() => {
      activityPill.dataset.visible = 'false';
    }, 5000);
  }
}

function showCaption(text) {
  clearTimeout(captionHideTimer);
  captionText.textContent = text;
  captionPill.dataset.visible = 'true';
}

function hideCaption(delayMs = 900) {
  clearTimeout(captionHideTimer);
  captionHideTimer = setTimeout(() => {
    if (!speaking) captionPill.dataset.visible = 'false';
  }, delayMs);
}

async function unlockAudio() {
  try {
    await soundscape.unlock();
    syncVolumes();
    audioEnabled = true;
    audioBadge.hidden = true;
    audioBtn.textContent = 'Bog Audio Live';
    audioBtn.classList.add('active');
    renderActiveLayers();
    return true;
  } catch (err) {
    appendFeed('audio', `Unlock blocked: ${err.message}`);
    return false;
  }
}

function stopRehearsal() {
  for (const id of rehearseTimers) clearTimeout(id);
  rehearseTimers = [];
}

function silenceAll() {
  stopRehearsal();
  speechQueue.length = 0;
  voiceAudio.pause();
  speaking = false;
  working = false;
  soundscape.setSpeaking(false);
  soundscape.silence(0.35);
  captionPill.dataset.visible = 'false';
  activityPill.dataset.visible = 'false';
  renderActiveLayers();
  appendFeed('stage', 'Silenced.');
}

function revokeUrl() {
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
}

function waitMs(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function playElementToEnd(audioEl) {
  return new Promise(resolve => {
    const cleanup = () => {
      audioEl.removeEventListener('ended', onDone);
      audioEl.removeEventListener('error', onDone);
      audioEl.removeEventListener('pause', onPause);
    };
    const onDone = () => { cleanup(); resolve(); };
    const onPause = () => {
      if (audioEl.ended || audioEl.currentTime === 0) return;
      cleanup();
      resolve();
    };
    audioEl.addEventListener('ended', onDone, { once: true });
    audioEl.addEventListener('error', onDone, { once: true });
    audioEl.addEventListener('pause', onPause, { once: true });
    audioEl.play().catch(() => { cleanup(); resolve(); });
  });
}

async function speakOne(item) {
  const { text, mood = 'dry', pauseAfterMs = 1800, cue } = item;
  if (cue) {
    handleBehaviorEvent({ cue, label: `Seeps · ${mood}`, silentLabel: true });
  }

  speaking = true;
  soundscape.setSpeaking(true);
  showCaption(text);
  renderActiveLayers();
  appendFeed(`seeps (${mood})`, `"${text}"`, true);

  let playedAudio = false;
  if (audioEnabled && hasServerTts) {
    try {
      const res = await fetch('/api/stage/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, mood }),
      });
      if (res.ok) {
        const blob = await res.blob();
        revokeUrl();
        objectUrl = URL.createObjectURL(blob);
        voiceAudio.src = objectUrl;
        syncVolumes();
        await playElementToEnd(voiceAudio);
        playedAudio = true;
      }
    } catch {
      playedAudio = false;
    }
  }

  if (!playedAudio) {
    // Caption-paced fallback when muted or without ElevenLabs key.
    const readMs = Math.max(2000, Math.min(6000, text.length * 55));
    await waitMs(readMs);
  }

  speaking = false;
  soundscape.setSpeaking(false);
  renderActiveLayers();
  hideCaption(700);

  // Enforce a deliberate breathing pause so dialogue never feels like a nonstop stream
  // and the living swamp soundscape fills the gap while work proceeds.
  const gapMs = Math.max(1200, Math.min(12000, Number(pauseAfterMs) || 1800));
  await waitMs(gapMs);
}

async function drainSpeechQueue() {
  if (drainingSpeech) return;
  drainingSpeech = true;
  try {
    while (speechQueue.length > 0) {
      const next = speechQueue.shift();
      await speakOne(next);
    }
  } finally {
    drainingSpeech = false;
  }
}

function enqueueSpeech(item) {
  if (!item?.text) return;
  speechQueue.push(item);
  void drainSpeechQueue();
}

function handleBehaviorEvent(evt) {
  const cue = evt.cue || '';
  const layer = evt.layer || mapBehaviorToLayer(evt.behavior, evt.method, cue);
  const label = evt.label || `${evt.behavior || 'swamp'} · ${evt.method || cue || 'step'}`;

  if (cue === 'done' || evt.type === 'report') {
    working = false;
    if (audioEnabled) soundscape.complete({ keepQuietBed: false });
    if (!evt.silentLabel) {
      showActivity(label, false);
      appendFeed('done', evt.detail ? `${label} — ${evt.detail}` : label);
    }
    renderActiveLayers();
    return;
  }

  if (cue === 'fail') {
    working = false;
    if (audioEnabled) soundscape.fail();
    showActivity(label || 'Stopped: failed', false);
    appendFeed('fail', evt.detail || label);
    renderActiveLayers();
    return;
  }

  if (cue === 'cancel') {
    silenceAll();
    return;
  }

  working = true;
  if (audioEnabled) {
    soundscape.activateLayer(layer);
  }
  if (!evt.silentLabel) {
    showActivity(label, true);
    const meta = [evt.behavior, evt.method].filter(Boolean).join(':');
    appendFeed(meta || layer, `${label} [${LAYER_LABELS[layer] || layer}]`);
  }
  renderActiveLayers();
}

function connectStageStream() {
  const source = new EventSource('/api/stage/stream');
  source.addEventListener('hello', event => {
    const data = JSON.parse(event.data);
    hasServerTts = Boolean(data.hasApiKey);
    connStatus.textContent = hasServerTts
      ? 'Live stream connected · ElevenLabs voice ready (.env)'
      : 'Live stream connected · Caption + procedural swamp mode (no ElevenLabs key)';
  });
  source.addEventListener('behavior', event => {
    handleBehaviorEvent(JSON.parse(event.data));
  });
  source.addEventListener('report', event => {
    handleBehaviorEvent(JSON.parse(event.data));
  });
  source.addEventListener('speak', event => {
    enqueueSpeech(JSON.parse(event.data));
  });
  source.onerror = () => {
    connStatus.textContent = 'Reconnecting to live Swamp event stream…';
  };
}

// Rehearsal showcase: demonstrates layered swamp growth + paced Seeps dialogue with gaps.
const REHEARSAL_BEATS = [
  { atMs: 0, kind: 'behavior', data: { cue: 'sprite', layer: 'slithering', behavior: '@josh/sprites/sprite', method: 'create', label: 'Raising a Fly.io Sprite' } },
  { atMs: 1200, kind: 'speak', data: { text: 'Let us stir up a fresh patch of bog and see what floats.', mood: 'dry', pauseAfterMs: 2600 } },
  { atMs: 5500, kind: 'behavior', data: { cue: 'inspect', layer: 'dripping', behavior: '@josh/sprites/sprite', method: 'exec', label: 'Inspecting repository loose ends' } },
  { atMs: 8800, kind: 'behavior', data: { cue: 'leaves', layer: 'leaves', behavior: '@josh/sprites/sprite', method: 'readFile', label: 'Sifting README and commits' } },
  { atMs: 11200, kind: 'speak', data: { text: 'Mmm. I found something worth growing. Leave the rest to rot.', mood: 'dry', pauseAfterMs: 2800 } },
  { atMs: 16200, kind: 'behavior', data: { cue: 'grow', layer: 'growing', behavior: '@josh/sprites/sprite', method: 'exec', label: 'Growing the fix on the Sprite' } },
  { atMs: 20500, kind: 'behavior', data: { cue: 'branches', layer: 'branches', behavior: '@josh/sprites/sprite', method: 'exec', label: 'Testing the roots' } },
  { atMs: 24200, kind: 'behavior', data: { type: 'report', cue: 'done', layer: 'settling', behavior: '@maphew/seeps-stage', method: 'report', label: 'Breakfast is planted' } },
  { atMs: 25400, kind: 'speak', data: { text: 'Clean roots, green check. The bog remembers.', mood: 'delight', pauseAfterMs: 1800 } },
];

async function runRehearsal() {
  stopRehearsal();
  if (!audioEnabled) await unlockAudio();
  appendFeed('rehearse', 'Starting 28s layered stage rehearsal…');
  for (const beat of REHEARSAL_BEATS) {
    const id = setTimeout(() => {
      if (beat.kind === 'behavior') handleBehaviorEvent(beat.data);
      else enqueueSpeech(beat.data);
    }, beat.atMs);
    rehearseTimers.push(id);
  }
}

audioBtn.onclick = () => void unlockAudio();
avatarWrap.onclick = () => {
  if (!audioEnabled) void unlockAudio();
  else document.body.classList.toggle('clean');
};
hideHudBtn.onclick = () => document.body.classList.add('clean');
silenceBtn.onclick = () => silenceAll();
rehearseBtn.onclick = () => void runRehearsal();

layersBar.addEventListener('click', async event => {
  const btn = event.target.closest('button');
  if (!btn) return;
  if (!audioEnabled) await unlockAudio();
  if (btn.dataset.action === 'done') {
    handleBehaviorEvent({ cue: 'done', label: 'Settling into the bog' });
    return;
  }
  const layer = btn.dataset.layer;
  if (layer) {
    handleBehaviorEvent({
      cue: layer === 'growing' ? 'grow' : (layer === 'slithering' ? 'sprite' : (layer === 'dripping' ? 'inspect' : layer)),
      layer,
      behavior: 'manual-layer',
      method: layer,
      label: `Layer · ${LAYER_LABELS[layer] || layer}`,
    });
  }
});

window.addEventListener('keydown', event => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
  if (event.key === 'h' || event.key === 'H') {
    document.body.classList.toggle('clean');
  }
});

connectStageStream();
renderActiveLayers();

// Live 30fps+ canvas animation loop for the floating Seeps Boggin avatar
if (avatarCanvas && avatarPortrait) {
  const avatarCtx = avatarCanvas.getContext('2d');
  const startMs = performance.now();
  let khipuWeight = 0;
  function tickAvatar(nowMs) {
    const tSec = (nowMs - startMs) / 1000;
    const active = soundscape.getActiveLayers();
    const wantsKhipu = working && (active.includes('leaves') || active.includes('dripping'));
    khipuWeight += ((wantsKhipu ? 1 : 0) - khipuWeight) * 0.08;
    const speechAmp = speaking
      ? Math.max(0.15, Math.min(1, 0.45 + 0.35 * Math.sin(tSec * 14.5) + 0.2 * Math.sin(tSec * 23.1)))
      : 0;
    if (avatarPortrait.complete && avatarPortrait.naturalWidth > 0) {
      renderSeepsAvatar(avatarCtx, {
        portrait: avatarPortrait,
        size: avatarCanvas.width,
        tSec,
        working,
        speaking,
        speechAmp,
        khipuWeight,
        khipuScan: 0.5 + 0.42 * Math.sin(tSec * 0.85),
        selectedBeadIndex: active.includes('growing') ? 1 : -1,
        layer: active[active.length - 1] || '',
      });
    }
    requestAnimationFrame(tickAvatar);
  }
  requestAnimationFrame(tickAvatar);
}
