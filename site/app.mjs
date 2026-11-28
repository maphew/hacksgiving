import { mountHeroAvatar } from './avatar.mjs';

const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

const state = {
  manifest: null,
  takes: [],
  filter: 'all',
  selectedId: null,
  mode: 'video',
  castTimer: null,
  castCache: new Map(),
};

const els = {
  cord: document.getElementById('khipu-cord'),
  takesList: document.getElementById('takes-list'),
  archiveCount: document.getElementById('archive-count'),
  filterBtns: [...document.querySelectorAll('.filter-btn')],
  modeBtns: [...document.querySelectorAll('.tab-btn')],
  trayHeading: document.getElementById('tray-heading'),
  trayMeta: document.getElementById('tray-meta'),
  assetActions: document.getElementById('asset-actions'),
  viewport: document.getElementById('viewport'),
  takeTitle: document.getElementById('take-title'),
  takeSummary: document.getElementById('take-summary'),
  takeHighlights: document.getElementById('take-highlights'),
  telemetryHeading: document.getElementById('telemetry-heading'),
  metricSprite: document.getElementById('metric-sprite'),
  metricConnector: document.getElementById('metric-connector'),
  metricBead: document.getElementById('metric-bead'),
  metricClub: document.getElementById('metric-club'),
  lightbox: document.getElementById('lightbox'),
  lightboxImg: document.getElementById('lightbox-img'),
  lightboxCaption: document.getElementById('lightbox-caption'),
  lightboxClose: document.getElementById('lightbox-close'),
};

function stopCastPlayback() {
  if (state.castTimer) {
    clearInterval(state.castTimer);
    state.castTimer = null;
  }
}

function getFilteredTakes() {
  if (state.filter === 'all') return state.takes;
  return state.takes.filter(t => t.kind === state.filter);
}

function getSelectedTake() {
  return state.takes.find(t => t.id === state.selectedId) || state.takes[0] || null;
}

function defaultModeForTake(take) {
  if (!take) return 'stills';
  if (take.media?.mp4Url) return 'video';
  if (take.media?.cast) return 'cast';
  if (take.media?.stills?.length) return 'stills';
  return 'beats';
}

function modeAvailable(take, mode) {
  if (!take) return false;
  if (mode === 'video') return Boolean(take.media?.mp4Url);
  if (mode === 'cast') return Boolean(take.media?.cast);
  if (mode === 'stills') return Boolean(take.media?.stills?.length || take.media?.poster);
  if (mode === 'beats') return Boolean(take.beats?.length || take.narration?.length);
  return false;
}

function openLightbox(src, caption = '') {
  if (!src) return;
  els.lightboxImg.src = src;
  els.lightboxImg.alt = caption || 'Zoomed demo capture';
  els.lightboxCaption.textContent = caption;
  els.lightbox.hidden = false;
  els.lightboxClose.focus();
}

function closeLightbox() {
  els.lightbox.hidden = true;
  els.lightboxImg.src = '';
}

function renderKhipuRail() {
  els.cord.innerHTML = '';
  for (const take of state.takes) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bead-btn';
    btn.dataset.id = take.id;
    btn.dataset.kind = take.kind;
    btn.setAttribute('aria-pressed', String(take.id === state.selectedId));
    btn.title = `${take.title} (${take.kind.toUpperCase()})`;
    btn.textContent = take.shortId || take.id.slice(0, 2).toUpperCase();
    btn.addEventListener('click', () => selectTake(take.id, { updateHash: true }));
    els.cord.appendChild(btn);
  }
}

function renderArchiveList() {
  const visible = getFilteredTakes();
  els.archiveCount.textContent = `${visible.length} ${visible.length === 1 ? 'ITEM' : 'ITEMS'}`;
  els.takesList.innerHTML = '';

  if (visible.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'take-desc mono';
    empty.textContent = 'No captures match this filter yet.';
    els.takesList.appendChild(empty);
    return;
  }

  for (const take of visible) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'take-item';
    item.dataset.id = take.id;
    item.setAttribute('aria-current', String(take.id === state.selectedId));

    const assets = [];
    if (take.media?.mp4Url) assets.push('MP4');
    if (take.media?.cast) assets.push('CAST');
    if (take.media?.vtt) assets.push('VTT');
    if (take.media?.stills?.length) assets.push(`${take.media.stills.length} STILLS`);

    const prefix = take.id === state.selectedId ? '● ' : '○ ';
    const kindLabel = take.kind === 'master' ? 'MASTER' : 'DAILY';

    item.innerHTML = `
      <div class="take-top mono">
        <span class="take-id"></span>
        <span class="take-kind ${take.kind === 'daily' ? 'daily' : ''}">${kindLabel}</span>
      </div>
      <div class="take-desc"></div>
      <div class="take-meta mono">
        <span>${take.date || ''}</span>
        <span>${assets.join(' · ')}</span>
        <span>${take.duration || 'RAW'}</span>
      </div>
    `;
    item.querySelector('.take-id').textContent = `${prefix}${take.shortId ? `TAKE ${take.shortId}` : take.id.toUpperCase()} · ${take.kind === 'master' ? 'STUDIO CUT' : 'SESSION DAILY'}`;
    item.querySelector('.take-desc').textContent = take.tagline || take.title;
    item.addEventListener('click', () => selectTake(take.id, { updateHash: true }));
    els.takesList.appendChild(item);
  }
}

function renderTelemetry(take) {
  if (!take) return;
  els.telemetryHeading.textContent = `// TELEMETRY :: ${take.id.toUpperCase()}`;
  els.metricSprite.textContent = take.sprite || 'local workspace';
  els.metricConnector.textContent = take.connector || 'n/a (local session)';
  els.metricBead.textContent = take.beadId || 'unlinked';
  els.metricClub.textContent = take.swampClubRank || take.testsSummary || 'verified';
}

function renderAssetActions(take) {
  els.assetActions.innerHTML = '';
  const links = [];
  if (take.media?.mp4Url) links.push({ label: 'MP4 ↓', href: take.media.mp4Url, external: true });
  if (take.media?.cast) links.push({ label: '.CAST ↓', href: take.media.cast, external: false });
  if (take.media?.vtt) links.push({ label: '.VTT ↓', href: take.media.vtt, external: false });

  for (const link of links) {
    const a = document.createElement('a');
    a.className = 'asset-link';
    a.href = link.href;
    a.textContent = link.label;
    if (link.external) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    } else {
      a.download = '';
    }
    els.assetActions.appendChild(a);
  }
}

function parseAsciinemaCast(rawText) {
  const lines = rawText.split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) return { header: {}, events: [], duration: 0 };
  const header = JSON.parse(lines[0]);
  const events = [];
  for (let i = 1; i < lines.length; i++) {
    try {
      const tuple = JSON.parse(lines[i]);
      if (Array.isArray(tuple) && tuple[1] === 'o') {
        events.push({
          at: Number(tuple[0]) || 0,
          text: String(tuple[2] || '').replace(ANSI_RE, '').replace(/\r\n/g, '\n'),
        });
      }
    } catch {
      // skip malformed lines
    }
  }
  const duration = events.length ? events[events.length - 1].at : 0;
  return { header, events, duration };
}

async function renderCastPlayer(take) {
  stopCastPlayback();
  els.viewport.innerHTML = `
    <div class="cast-player">
      <pre class="cast-screen" id="cast-screen">Loading ${take.media.cast}...</pre>
      <div class="cast-controls">
        <button type="button" id="cast-play">▶ Play</button>
        <button type="button" id="cast-restart">↺ Restart</button>
        <button type="button" id="cast-speed">1x</button>
        <input type="range" id="cast-scrub" min="0" max="1000" value="1000" aria-label="Terminal cast timeline">
        <span id="cast-time">00:00 / 00:00</span>
      </div>
    </div>
  `;

  const screen = document.getElementById('cast-screen');
  const playBtn = document.getElementById('cast-play');
  const restartBtn = document.getElementById('cast-restart');
  const speedBtn = document.getElementById('cast-speed');
  const scrub = document.getElementById('cast-scrub');
  const timeEl = document.getElementById('cast-time');

  let parsed = state.castCache.get(take.media.cast);
  if (!parsed) {
    try {
      const res = await fetch(take.media.cast);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      parsed = parseAsciinemaCast(await res.text());
      state.castCache.set(take.media.cast, parsed);
    } catch (err) {
      screen.textContent = `Could not load terminal cast (${err.message}).`;
      return;
    }
  }

  const fmt = sec => {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };

  let curSec = parsed.duration;
  let playing = false;
  let speed = 1;

  const paintAt = tSec => {
    curSec = Math.max(0, Math.min(parsed.duration, tSec));
    let out = '';
    for (const ev of parsed.events) {
      if (ev.at <= curSec + 0.001) out += ev.text;
      else break;
    }
    screen.textContent = out || '# Ready to replay terminal cast...';
    screen.scrollTop = screen.scrollHeight;
    const ratio = parsed.duration > 0 ? Math.round((curSec / parsed.duration) * 1000) : 1000;
    scrub.value = String(ratio);
    timeEl.textContent = `${fmt(curSec)} / ${fmt(parsed.duration)}`;
  };

  const pause = () => {
    playing = false;
    stopCastPlayback();
    playBtn.textContent = '▶ Play';
  };

  const start = () => {
    if (curSec >= parsed.duration - 0.05) curSec = 0;
    playing = true;
    playBtn.textContent = '❚❚ Pause';
    let last = performance.now();
    stopCastPlayback();
    state.castTimer = setInterval(() => {
      const now = performance.now();
      const dt = ((now - last) / 1000) * speed;
      last = now;
      if (curSec + dt >= parsed.duration) {
        paintAt(parsed.duration);
        pause();
      } else {
        paintAt(curSec + dt);
      }
    }, 50);
  };

  playBtn.addEventListener('click', () => (playing ? pause() : start()));
  restartBtn.addEventListener('click', () => {
    pause();
    paintAt(0);
    start();
  });
  speedBtn.addEventListener('click', () => {
    speed = speed === 1 ? 2 : speed === 2 ? 4 : 1;
    speedBtn.textContent = `${speed}x`;
  });
  scrub.addEventListener('input', () => {
    pause();
    paintAt((Number(scrub.value) / 1000) * parsed.duration);
  });

  paintAt(parsed.duration);
}

function renderVideoPlayer(take) {
  stopCastPlayback();
  els.viewport.innerHTML = '';

  const video = document.createElement('video');
  video.controls = true;
  video.playsInline = true;
  video.preload = 'metadata';
  if (take.media?.poster) video.poster = take.media.poster;

  const source = document.createElement('source');
  source.src = take.media.mp4Url;
  source.type = 'video/mp4';
  video.appendChild(source);

  if (take.media?.vtt) {
    const track = document.createElement('track');
    track.kind = 'captions';
    track.label = 'English (Seeps Boggin)';
    track.srclang = 'en';
    track.src = take.media.vtt;
    track.default = true;
    video.appendChild(track);
  }

  const note = document.createElement('div');
  note.className = 'video-fallback-note mono';
  note.hidden = true;
  note.innerHTML = `Video stream unreachable right now. You can switch to <strong>TERMINAL_CAST</strong> or <strong>STILLS_SHEET</strong> above, or download directly from <a href="${take.media.mp4Url}" target="_blank" rel="noopener noreferrer">GitHub Releases</a>.`;

  video.addEventListener('error', () => {
    note.hidden = false;
  });

  els.viewport.appendChild(video);
  els.viewport.appendChild(note);
}

function renderStills(take) {
  stopCastPlayback();
  const stills = take.media?.stills?.length
    ? take.media.stills
    : take.media?.poster
      ? [{ src: take.media.poster, caption: `${take.title} contact sheet` }]
      : [];

  const grid = document.createElement('div');
  grid.className = 'stills-grid';

  for (const still of stills) {
    const fig = document.createElement('figure');
    fig.className = 'still-card';
    const img = document.createElement('img');
    img.src = still.src;
    img.alt = still.caption || take.title;
    img.loading = 'lazy';
    const cap = document.createElement('figcaption');
    cap.className = 'mono';
    cap.textContent = still.caption || still.src;
    fig.appendChild(img);
    fig.appendChild(cap);
    fig.addEventListener('click', () => openLightbox(still.src, still.caption || take.title));
    grid.appendChild(fig);
  }

  els.viewport.innerHTML = '';
  els.viewport.appendChild(grid);
}

function renderBeats(take) {
  stopCastPlayback();
  const pane = document.createElement('div');
  pane.className = 'beats-pane';

  const beatsCol = document.createElement('div');
  beatsCol.className = 'beats-col';
  beatsCol.innerHTML = '<h3>// SESSION_BEATS</h3><ul class="beat-list"></ul>';
  const beatUl = beatsCol.querySelector('ul');
  for (const beat of take.beats || []) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="beat-time mono"></span><strong></strong> - <span></span>`;
    li.querySelector('.beat-time').textContent = beat.at || '00:00';
    li.querySelector('strong').textContent = beat.label || '';
    li.querySelector('span:last-child').textContent = beat.detail || '';
    beatUl.appendChild(li);
  }
  pane.appendChild(beatsCol);

  const scriptCol = document.createElement('div');
  scriptCol.className = 'beats-col';
  scriptCol.innerHTML = '<h3>// NARRATION_AND_POST_HOOKS</h3><ul class="beat-list"></ul>';
  const scriptUl = scriptCol.querySelector('ul');
  const lines = take.narration || [];
  if (lines.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'Raw Session Daily: open for narration in post-production.';
    scriptUl.appendChild(li);
  } else {
    for (const line of lines) {
      const li = document.createElement('li');
      li.className = 'quote';
      li.innerHTML = `<span class="beat-time mono"></span><span></span>`;
      li.querySelector('.beat-time').textContent = line.at || 'HOOK';
      li.querySelector('span:last-child').textContent = `"${line.text}"`;
      scriptUl.appendChild(li);
    }
  }
  pane.appendChild(scriptCol);

  els.viewport.innerHTML = '';
  els.viewport.appendChild(pane);
}

function renderViewport(take) {
  if (!take) return;
  if (!modeAvailable(take, state.mode)) {
    state.mode = defaultModeForTake(take);
  }

  for (const btn of els.modeBtns) {
    const mode = btn.dataset.mode;
    const ok = modeAvailable(take, mode);
    btn.disabled = !ok;
    btn.setAttribute('aria-selected', String(mode === state.mode));
  }

  const kindTag = take.kind === 'master' ? 'MASTER_CUT' : 'SESSION_DAILY';
  els.trayHeading.textContent = `// SCREENING_TRAY :: ${take.id.toUpperCase()} · ${kindTag}`;
  els.trayMeta.textContent = [take.resolution, take.duration, take.swampRun ? `RUN ${take.swampRun.slice(0, 8)}` : null]
    .filter(Boolean)
    .join(' · ');

  els.takeTitle.textContent = take.title;
  els.takeSummary.textContent = take.summary;
  els.takeHighlights.innerHTML = '';
  for (const h of take.highlights || []) {
    const li = document.createElement('li');
    li.textContent = h;
    els.takeHighlights.appendChild(li);
  }

  renderAssetActions(take);
  renderTelemetry(take);

  if (state.mode === 'video') renderVideoPlayer(take);
  else if (state.mode === 'cast') renderCastPlayer(take);
  else if (state.mode === 'stills') renderStills(take);
  else renderBeats(take);
}

function selectTake(id, { updateHash = false } = {}) {
  const found = state.takes.find(t => t.id === id);
  if (!found) return;
  state.selectedId = found.id;
  state.mode = defaultModeForTake(found);
  if (updateHash) {
    history.replaceState(null, '', `#take=${encodeURIComponent(found.id)}`);
  }
  renderKhipuRail();
  renderArchiveList();
  renderViewport(found);
}

function bindEvents() {
  for (const btn of els.filterBtns) {
    btn.addEventListener('click', () => {
      state.filter = btn.dataset.filter;
      for (const b of els.filterBtns) {
        b.setAttribute('aria-pressed', String(b === btn));
      }
      renderArchiveList();
    });
  }

  for (const btn of els.modeBtns) {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      state.mode = btn.dataset.mode;
      renderViewport(getSelectedTake());
    });
  }

  for (const fig of document.querySelectorAll('[data-zoom-src]')) {
    fig.addEventListener('click', () => {
      openLightbox(fig.dataset.zoomSrc, fig.dataset.zoomCaption || '');
    });
  }

  els.lightboxClose.addEventListener('click', closeLightbox);
  els.lightbox.addEventListener('click', ev => {
    if (ev.target === els.lightbox) closeLightbox();
  });

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && !els.lightbox.hidden) {
      closeLightbox();
      return;
    }
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
    const list = getFilteredTakes();
    if (!list.length) return;
    const idx = list.findIndex(t => t.id === state.selectedId);
    if (ev.key === 'j' || ev.key === 'ArrowDown') {
      const next = list[(idx + 1 + list.length) % list.length];
      selectTake(next.id, { updateHash: true });
    } else if (ev.key === 'k' || ev.key === 'ArrowUp') {
      const prev = list[(idx - 1 + list.length) % list.length];
      selectTake(prev.id, { updateHash: true });
    }
  });

  for (const btn of document.querySelectorAll('.copy-btn')) {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy || '';
      try {
        await navigator.clipboard.writeText(text);
        const orig = btn.textContent;
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = orig; }, 1400);
      } catch {
        btn.textContent = 'Copy manually';
      }
    });
  }
}

async function init() {
  mountHeroAvatar(
    document.getElementById('hero-avatar-canvas'),
    document.getElementById('hero-avatar-img'),
  );
  bindEvents();

  const res = await fetch('./takes.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Failed to load takes.json (HTTP ${res.status})`);
  state.manifest = await res.json();
  state.takes = Array.isArray(state.manifest.takes) ? state.manifest.takes : [];

  const hashMatch = window.location.hash.match(/take=([^&]+)/);
  const requestedId = hashMatch ? decodeURIComponent(hashMatch[1]) : null;
  const initial = state.takes.find(t => t.id === requestedId)
    || state.takes.find(t => t.featured)
    || state.takes[0];

  if (initial) {
    selectTake(initial.id, { updateHash: false });
  }
}

init().catch(err => {
  els.takeTitle.textContent = 'Failed to load demo archive';
  els.takeSummary.textContent = err.message;
});
