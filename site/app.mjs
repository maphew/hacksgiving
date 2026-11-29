import { mountHeroAvatar } from './avatar.mjs';

const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

const state = {
  manifest: null,
  takes: [],
  masters: [],
  dailies: [],
  filter: 'all',
  selectedId: null,
  mode: 'video',
  castTimer: null,
  castCache: new Map(),
  lastFocusedBeforeLightbox: null,
};

const els = {
  cordMasters: document.getElementById('khipu-cord-masters'),
  cordDailies: document.getElementById('khipu-cord-dailies'),
  colDailies: document.getElementById('khipu-col-dailies'),
  heroArchiveStat: document.getElementById('hero-archive-stat'),
  takesList: document.getElementById('takes-list'),
  archiveCount: document.getElementById('archive-count'),
  filterBtns: [...document.querySelectorAll('.filter-btn')],
  modeBtns: [...document.querySelectorAll('.tab-btn')],
  navLinks: [...document.querySelectorAll('.nav-links a[href^="#"]')],
  trayHeading: document.getElementById('tray-heading'),
  trayMeta: document.getElementById('tray-meta'),
  assetActions: document.getElementById('asset-actions'),
  viewport: document.getElementById('viewport'),
  takeTitle: document.getElementById('take-title'),
  takeSummary: document.getElementById('take-summary'),
  takeHighlights: document.getElementById('take-highlights'),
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

function partitionTakes(takes) {
  const masters = [];
  const dailies = [];
  for (const t of takes) {
    if (t?.kind === 'daily') dailies.push(t);
    else if (t) masters.push(t);
  }
  return { masters, dailies };
}

function formatTakeLabel(take) {
  if (!take) return '';
  if (take.kind === 'daily') {
    return take.shortId ? `DAILY ${take.shortId}` : take.id.toUpperCase();
  }
  return take.shortId ? `TAKE ${take.shortId}` : take.id.toUpperCase();
}

function getFilteredTakes() {
  if (state.filter === 'master') return state.masters;
  if (state.filter === 'daily') return state.dailies;
  return [...state.masters, ...state.dailies];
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

function mediaBadgeInfo(take) {
  if (take.media?.mp4Url) return { cls: 'video', label: '▶ VIDEO' };
  if (take.media?.cast) return { cls: 'cast', label: '>_ CAST' };
  return { cls: 'stills', label: '▦ STILLS' };
}

function openLightbox(src, caption = '') {
  if (!src) return;
  state.lastFocusedBeforeLightbox = document.activeElement;
  els.lightboxImg.src = src;
  els.lightboxImg.alt = caption || 'Zoomed demo capture';
  els.lightboxCaption.textContent = caption;
  els.lightbox.hidden = false;
  els.lightboxClose.focus();
}

function closeLightbox() {
  els.lightbox.hidden = true;
  els.lightboxImg.src = '';
  if (state.lastFocusedBeforeLightbox && typeof state.lastFocusedBeforeLightbox.focus === 'function') {
    state.lastFocusedBeforeLightbox.focus();
  }
  state.lastFocusedBeforeLightbox = null;
}

function renderHeroStats() {
  if (!els.heroArchiveStat) return;
  const masterCount = state.masters.length;
  const videoCount = state.masters.filter(t => Boolean(t.media?.mp4Url)).length;
  const dailyCount = state.dailies.length;
  const mLabel = `${masterCount} ${masterCount === 1 ? 'Master' : 'Masters'} (${videoCount} MP4)`;
  const dLabel = `${dailyCount} ${dailyCount === 1 ? 'Daily' : 'Dailies'}`;
  els.heroArchiveStat.textContent = `${mLabel} · ${dLabel}`;
}

function renderCordString(container, list) {
  if (!container) return;
  container.innerHTML = '';
  for (const take of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bead-btn';
    btn.dataset.id = take.id;
    btn.dataset.kind = take.kind;
    if (take.media?.mp4Url) btn.dataset.hasVideo = 'true';
    btn.setAttribute('aria-pressed', String(take.id === state.selectedId));
    const mediaTag = take.media?.mp4Url ? 'MP4 Video' : take.media?.cast ? 'Terminal Cast' : 'Archival Stills';
    btn.title = `${formatTakeLabel(take)}: ${take.title} (${mediaTag})`;
    btn.textContent = take.shortId || take.id.slice(0, 2).toUpperCase();
    btn.addEventListener('click', () => selectTake(take.id, { updateHash: true }));
    container.appendChild(btn);
  }
}

function renderKhipuRail() {
  renderCordString(els.cordMasters, state.masters);
  if (els.colDailies) {
    els.colDailies.hidden = state.dailies.length === 0;
  }
  renderCordString(els.cordDailies, state.dailies);
}

function createTakeCard(take) {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'take-item';
  item.dataset.id = take.id;
  item.dataset.kind = take.kind;
  item.setAttribute('aria-current', String(take.id === state.selectedId));

  const assets = [];
  if (take.media?.mp4Url) assets.push('MP4');
  if (take.media?.cast) assets.push('CAST');
  if (take.media?.vtt) assets.push('VTT');
  const stillCount = take.media?.stills?.length || 0;
  if (stillCount > 0) assets.push(`${stillCount} ${stillCount === 1 ? 'STILL' : 'STILLS'}`);
  if (take.kind === 'daily' && take.masterId) {
    const m = state.takes.find(t => t.id === take.masterId);
    assets.push(`MASTER ${m?.shortId || take.masterId}`);
  }

  const prefix = take.id === state.selectedId ? '● ' : '○ ';
  const badge = mediaBadgeInfo(take);

  item.innerHTML = `
    <div class="take-top mono">
      <span class="take-id"></span>
      <span class="media-pill ${badge.cls}">${badge.label}</span>
    </div>
    <div class="take-desc"></div>
    <div class="take-meta mono">
      <span>${take.date || ''}</span>
      <span>${assets.join(' · ')}</span>
      <span>${take.duration || 'RAW'}</span>
    </div>
  `;
  item.querySelector('.take-id').textContent = `${prefix}${formatTakeLabel(take)}`;
  item.querySelector('.take-desc').textContent = take.tagline || take.title;
  item.addEventListener('click', () => selectTake(take.id, { updateHash: true }));
  return item;
}

function renderArchiveGroup(title, kind, list) {
  const group = document.createElement('div');
  group.className = `string-group string-${kind}`;

  const head = document.createElement('div');
  head.className = 'string-head mono';
  const countLabel = `${list.length} · NEWEST FIRST`;
  head.innerHTML = `<span class="string-title"></span><span class="string-count"></span>`;
  head.querySelector('.string-title').textContent = title;
  head.querySelector('.string-count').textContent = countLabel;
  group.appendChild(head);

  const stack = document.createElement('div');
  stack.className = 'string-items';
  for (const take of list) {
    stack.appendChild(createTakeCard(take));
  }
  group.appendChild(stack);
  return group;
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

  if (state.filter === 'all') {
    if (state.masters.length) {
      els.takesList.appendChild(renderArchiveGroup('// MASTER_CUTS', 'master', state.masters));
    }
    if (state.dailies.length) {
      els.takesList.appendChild(renderArchiveGroup('// SESSION_DAILIES', 'daily', state.dailies));
    }
  } else if (state.filter === 'master') {
    els.takesList.appendChild(renderArchiveGroup('// MASTER_CUTS', 'master', state.masters));
  } else {
    els.takesList.appendChild(renderArchiveGroup('// SESSION_DAILIES', 'daily', state.dailies));
  }
}

function renderTelemetry(take) {
  if (!take) return;
  els.metricSprite.textContent = take.sprite || 'local workspace';
  els.metricConnector.textContent = take.connector || 'n/a (local session)';
  els.metricBead.textContent = take.beadId || 'unlinked';
  els.metricClub.textContent = take.swampClubRank || take.testsSummary || 'verified';
}

function renderAssetActions(take) {
  els.assetActions.innerHTML = '';

  if (take.kind === 'daily' && take.masterId) {
    const master = state.takes.find(t => t.id === take.masterId);
    if (master) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'asset-link master-jump';
      btn.textContent = `▶ ${formatTakeLabel(master)}`;
      btn.title = `Jump to Master Cut: ${master.title}`;
      btn.addEventListener('click', () => selectTake(master.id, { updateHash: true }));
      els.assetActions.appendChild(btn);
    }
  } else if (take.kind === 'master' && take.sourceDailyId) {
    const daily = state.takes.find(t => t.id === take.sourceDailyId);
    if (daily) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'asset-link daily-jump';
      btn.textContent = `SOURCE ${daily.shortId || 'DAILY'} ↗`;
      btn.title = `Inspect source Session Daily: ${daily.title}`;
      btn.addEventListener('click', () => selectTake(daily.id, { updateHash: true }));
      els.assetActions.appendChild(btn);
    }
  }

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

  const showFallback = () => {
    note.hidden = false;
  };
  video.addEventListener('error', showFallback);
  source.addEventListener('error', showFallback);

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
  grid.className = stills.length === 1 ? 'stills-grid single' : 'stills-grid';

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
  els.trayHeading.textContent = `// SCREENING_TRAY :: ${formatTakeLabel(take)} · ${kindTag}`;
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

function readTakeFromHash() {
  const hashMatch = window.location.hash.match(/take=([^&]+)/);
  return hashMatch ? decodeURIComponent(hashMatch[1]) : null;
}

function bindScrollSpy() {
  const sections = els.navLinks
    .map(link => {
      const id = link.getAttribute('href')?.slice(1);
      const section = id ? document.getElementById(id) : null;
      return section ? { link, section } : null;
    })
    .filter(Boolean);

  if (!sections.length) return;

  const setActive = targetLink => {
    for (const { link } of sections) {
      link.classList.toggle('active', link === targetLink);
    }
  };

  for (const { link } of sections) {
    link.addEventListener('click', () => setActive(link));
  }

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      entries => {
        const visible = entries
          .filter(e => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible.length) {
          const match = sections.find(s => s.section === visible[0].target);
          if (match) setActive(match.link);
        }
      },
      { rootMargin: '-18% 0px -65% 0px', threshold: [0.1, 0.4] },
    );
    for (const { section } of sections) observer.observe(section);
  }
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

  window.addEventListener('hashchange', () => {
    const requestedId = readTakeFromHash();
    if (requestedId && requestedId !== state.selectedId) {
      selectTake(requestedId, { updateHash: false });
    }
  });

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && !els.lightbox.hidden) {
      closeLightbox();
      return;
    }
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;

    const inTakeControls = Boolean(
      ev.target instanceof Element && ev.target.closest('.takes-rack, .khipu-rail'),
    );
    const isNext = ev.key === 'j' || (ev.key === 'ArrowDown' && inTakeControls);
    const isPrev = ev.key === 'k' || (ev.key === 'ArrowUp' && inTakeControls);
    if (!isNext && !isPrev) return;

    const list = getFilteredTakes();
    if (!list.length) return;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') ev.preventDefault();
    const idx = list.findIndex(t => t.id === state.selectedId);
    const baseIdx = idx >= 0 ? idx : 0;
    const next = isNext
      ? list[(baseIdx + 1) % list.length]
      : list[(baseIdx - 1 + list.length) % list.length];
    selectTake(next.id, { updateHash: true });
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

  bindScrollSpy();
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
  const rawTakes = Array.isArray(state.manifest.takes) ? state.manifest.takes : [];
  const { masters, dailies } = partitionTakes(rawTakes);
  state.masters = masters;
  state.dailies = dailies;
  state.takes = [...masters, ...dailies];

  renderHeroStats();

  const requestedId = readTakeFromHash();
  const initial = state.takes.find(t => t.id === requestedId)
    || state.masters.find(t => t.featured)
    || state.masters[0]
    || state.takes[0];

  if (initial) {
    selectTake(initial.id, { updateHash: false });
  }
}

init().catch(err => {
  els.takeTitle.textContent = 'Failed to load demo archive';
  els.takeSummary.textContent = err.message;
});
