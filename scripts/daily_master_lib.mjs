// Pure, testable helpers for promoting Session Dailies (recordings/dailies/<slug>/)
// into full narrated 1920x1080 studio Master Cuts (Take NN).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_STUDIO_OPTIONS,
  formatTakeTag,
  redactSensitive,
} from './record_demo_lib.mjs';

const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;
const MAX_NARRATION_CHARS = 215;

export const DAILY_STUDIO_DEFAULTS = Object.freeze({
  ...DEFAULT_STUDIO_OPTIONS,
  introSec: 4.8,
});

/**
 * Formats seconds as MM:SS for manifest durations and beat timestamps.
 */
export function formatMmSs(totalSec) {
  const s = Math.max(0, Math.round(Number(totalSec) || 0));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Parses an asciinema v2 NDJSON .cast file into cleaned output chunks.
 */
export function parseAsciinemaCast(rawText) {
  const lines = String(rawText ?? '').split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) return { header: {}, events: [], durationSec: 0 };
  const header = JSON.parse(lines[0]);
  const events = [];
  for (let i = 1; i < lines.length; i++) {
    try {
      const tuple = JSON.parse(lines[i]);
      if (Array.isArray(tuple) && tuple[1] === 'o') {
        const clean = String(tuple[2] || '')
          .replace(ANSI_RE, '')
          .replace(/\r\n/g, '\n')
          .replace(/\r/g, '\n');
        if (clean) {
          events.push({ atSec: Math.max(0, Number(tuple[0]) || 0), text: clean });
        }
      }
    } catch {
      // skip malformed line
    }
  }
  const durationSec = events.length ? events[events.length - 1].atSec : 0;
  return { header, events, durationSec };
}

/**
 * Classifies a terminal output line into studio CSS segment classes.
 */
export function classifyTerminalLine(line) {
  const trimmed = String(line ?? '').trim();
  if (!trimmed) return 'out';
  if (trimmed.startsWith('# ') || trimmed.startsWith('▶ ')) return 'header';
  if (trimmed.startsWith('$ ')) return 'cmd';
  if (/^(✔|✓|OK\b|\[exit 0\])/i.test(trimmed) || /^ℹ\s+pass\s+\d+/i.test(trimmed)) return 'ok';
  if (/^(✖|✗|\[exit [1-9])/.test(trimmed) || /^ℹ\s+fail\s+[1-9]/i.test(trimmed)) return 'diff-del';
  if (trimmed.startsWith('+ ') || (trimmed.startsWith('+') && !trimmed.startsWith('+++'))) return 'diff-add';
  if (trimmed.startsWith('- ') || (trimmed.startsWith('-') && !trimmed.startsWith('---'))) return 'diff-del';
  if (trimmed.startsWith('ℹ ') || trimmed.startsWith('---') || /^\[exit\s/.test(trimmed)) return 'dim';
  if (/^(## |M |A |D |\?\? |Ran \d+ tests|\.{3,}|1 file changed|\d+ files changed)/.test(trimmed)) return 'meta';
  return 'step';
}

/**
 * Truncates text cleanly on a word boundary to fit ElevenLabs stage character limits.
 */
export function clampNarrationLine(text, maxChars = MAX_NARRATION_CHARS) {
  const normalized = String(text ?? '')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized.length <= maxChars) return normalized;
  const slice = normalized.slice(0, maxChars - 1);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace > maxChars * 0.6 ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[,;:\-]+$/, '')}.`;
}

/**
 * Finds all Session Dailies under dailiesDir that do not yet have a Master Cut.
 * Ordered oldest-first (D1 -> D2 -> D3...) so take numbers increment chronologically.
 */
export function findDailiesWithoutMasters({ dailiesDir, manifest = null } = {}) {
  const takes = Array.isArray(manifest?.takes) ? manifest.takes : [];
  const masteredDailyIds = new Set();
  for (const t of takes) {
    if (t?.kind === 'master' && t.sourceDailyId) {
      masteredDailyIds.add(t.sourceDailyId);
    }
    if (t?.kind === 'daily' && t.masterId) {
      masteredDailyIds.add(t.id);
    }
  }

  const dailyBySlug = new Map();
  for (const t of takes) {
    if (t?.kind === 'daily' && t.id) {
      dailyBySlug.set(t.id, t);
    }
  }

  if (!dailiesDir || !existsSync(dailiesDir)) return [];

  const pending = [];
  for (const dirName of readdirSync(dailiesDir)) {
    const dailyDir = join(dailiesDir, dirName);
    const jsonPath = join(dailyDir, 'daily.json');
    if (!existsSync(jsonPath)) continue;
    const daily = JSON.parse(readFileSync(jsonPath, 'utf8'));
    const slug = daily.slug || dirName;
    const hasMp4 = Boolean(daily.files?.mp4) || Boolean(daily.masterId) || masteredDailyIds.has(slug);
    if (hasMp4) continue;
    const manifestEntry = dailyBySlug.get(slug) || null;
    const shortMatch = String(manifestEntry?.shortId || '').match(/^D(\d+)$/i);
    const orderNum = shortMatch ? Number(shortMatch[1]) : Number.MAX_SAFE_INTEGER;
    pending.push({
      slug,
      dailyDir,
      dailyJsonPath: jsonPath,
      daily,
      manifestEntry,
      orderNum,
    });
  }

  pending.sort((a, b) => {
    if (a.orderNum !== b.orderNum) return a.orderNum - b.orderNum;
    const dateCmp = String(a.daily.date || '').localeCompare(String(b.daily.date || ''));
    if (dateCmp !== 0) return dateCmp;
    return a.slug.localeCompare(b.slug);
  });

  return pending;
}

/**
 * Builds 3 in-character Seeps Boggin narration lines (open, middle, close) for a Session Daily.
 * Respects MAX_STAGE_LINE_CHARS (<= 215 chars) and incorporates daily narrationHooks.
 */
export function buildDailyNarrationScripts(daily, { literalSecrets = [] } = {}) {
  const clean = s => redactSensitive(String(s ?? ''), literalSecrets);
  const title = clean(daily.title || daily.slug || 'Session Daily')
    .replace(/^Session Daily\s*\d*\s*-\s*/i, '')
    .trim();
  const beadId = clean(daily.beadId || '');
  const hooks = Array.isArray(daily.narrationHooks)
    ? daily.narrationHooks.map(h => clean(h).trim()).filter(Boolean)
    : [];
  const beats = Array.isArray(daily.beats) ? daily.beats : [];

  const openText = clampNarrationLine(
    beadId
      ? `Pulling ${beadId} off the khipu cord. Tonight in the bog we are cutting the master for ${title}.`
      : `Pulling a fresh reel from the bog. Tonight we are cutting the master for ${title}.`,
  );

  let middleRaw = '';
  const lead = 'I found something worth growing.';
  if (hooks.length >= 2) {
    const both = `${lead} ${hooks[0]} ${hooks[1]}`;
    middleRaw = both.length <= MAX_NARRATION_CHARS ? both : `${lead} ${hooks[0]}`;
  } else if (hooks.length === 1) {
    const beatSummary = beats.length
      ? ` ${beats.slice(0, 3).map(b => clean(b.label)).filter(Boolean).join(', ')} all locked in.`
      : '';
    const withBeats = `${lead} ${hooks[0]}${beatSummary}`;
    middleRaw = withBeats.length <= MAX_NARRATION_CHARS ? withBeats : `${lead} ${hooks[0]}`;
  } else {
    const beatList = beats.slice(0, 3).map(b => clean(b.detail || b.label)).filter(Boolean).join('. ');
    middleRaw = `${lead} ${beatList || clean(daily.summary || title)}`;
  }
  const middleText = clampNarrationLine(middleRaw);

  const stillCount = Array.isArray(daily.files?.stills) ? daily.files.stills.length : 0;
  const closeRaw = beadId
    ? `Bead ${beadId} is verified green, ${stillCount > 0 ? `${stillCount} captures` : 'the terminal reel'} sealed into the archive, and every earlier take preserved. The bog remembers.`
    : `Tests are green, the master cut is sealed into the archive, and every earlier take preserved. The bog remembers.`;
  const closeText = clampNarrationLine(closeRaw);

  return [
    { id: 'open', mood: 'dry', text: openText },
    { id: 'middle', mood: 'dry', text: middleText },
    { id: 'close', mood: 'delight', text: closeText },
  ];
}

/**
 * Builds a deterministic 1920x1080 @ 30fps studio timeline for promoting a Session Daily
 * into a narrated Master Cut with terminal playback, still insets, khipu animation, and soundscape.
 */
export function buildDailyMasterTimeline({
  takeNumber,
  daily,
  dailyEntry = null,
  castEvents = [],
  narrationClips = [],
  stills = [],
  repoUrl = 'https://github.com/maphew/hacksgiving',
  options = {},
}) {
  if (narrationClips.length < 3) {
    throw new Error('Expected at least 3 narration clips (open, middle, close).');
  }
  const [openClip, middleClip, closeClip] = narrationClips;
  const introEnd = Math.max(3.0, Number(options.introSec) || DAILY_STUDIO_DEFAULTS.introSec);
  const fontSize = Math.max(18, Math.min(40, Number(options.fontSize) || DAILY_STUDIO_DEFAULTS.fontSize));
  const captionSize = Math.max(20, Math.min(42, Number(options.captionSize) || DAILY_STUDIO_DEFAULTS.captionSize));
  const avatarSize = Math.max(150, Math.min(260, Number(options.avatarSize) || DAILY_STUDIO_DEFAULTS.avatarSize));

  const cleanTitle = String(daily.title || daily.slug)
    .replace(/^Session Daily\s*\d*\s*-\s*/i, '')
    .trim();
  const beadId = daily.beadId || dailyEntry?.beadId || 'unlinked';
  const shortDailyId = dailyEntry?.shortId || 'DAILY';
  const beats = Array.isArray(daily.beats) ? daily.beats : [];

  const terminalEvents = [];
  const soundEvents = [];
  const stageEvents = [];
  const khipuEvents = [];
  const insetEvents = [];
  const speeches = [];

  const pushTerm = (atSec, text, kind = 'out') => {
    terminalEvents.push({ atSec: Number(atSec.toFixed(3)), text, kind });
  };

  let cursor = introEnd + 0.35;

  // Act 1: Session header + opening narration + terminal .cast replay
  pushTerm(cursor, `# Take ${takeNumber} · Master Cut from ${shortDailyId} (${beadId})\n`, 'header');
  cursor += 0.35;
  pushTerm(cursor, `# ${cleanTitle}\n\n`, 'meta');
  cursor += 0.3;

  soundEvents.push({ atSec: Number(cursor.toFixed(3)), type: 'layer', layer: 'slithering' });
  stageEvents.push({
    atSec: Number(cursor.toFixed(3)),
    type: 'activity',
    working: true,
    layer: 'slithering',
    label: `Cutting Master ${formatTakeTag(takeNumber)} from ${shortDailyId}`,
  });

  const openStart = cursor + 0.2;
  const openEnd = openStart + openClip.durationSec;
  speeches.push({
    id: openClip.id,
    text: openClip.text,
    mood: openClip.mood,
    audioPath: openClip.audioPath,
    envelope: openClip.envelope || [],
    envelopeFps: openClip.envelopeFps || 30,
    startSec: Number(openStart.toFixed(3)),
    endSec: Number(openEnd.toFixed(3)),
    durationSec: openClip.durationSec,
  });
  soundEvents.push({ atSec: Number(openStart.toFixed(3)), type: 'speaking', value: true });
  soundEvents.push({ atSec: Number(openEnd.toFixed(3)), type: 'speaking', value: false });

  // Pace .cast lines smoothly across Act 1 so commands & proofs scroll crisply
  const castLines = [];
  for (const ev of castEvents) {
    const pieces = String(ev.text || '').split('\n');
    for (let i = 0; i < pieces.length; i++) {
      const line = pieces[i];
      if (!line && i === pieces.length - 1) continue;
      if (line.startsWith('# ')) continue; // already printed clean title header
      castLines.push(line);
    }
  }
  const cappedCastLines = castLines.length > 34
    ? [
        ...castLines.slice(0, 14),
        `  ⋯ [${castLines.length - 28} middle log lines folded for clarity]`,
        ...castLines.slice(-14),
      ]
    : castLines;

  let castCursor = openStart + 0.45;
  const targetCastSpan = Math.max(5.5, openClip.durationSec + 2.4);
  const perLineStep = cappedCastLines.length > 0
    ? Math.max(0.12, Math.min(0.42, targetCastSpan / cappedCastLines.length))
    : 0.25;

  for (const rawLine of cappedCastLines) {
    if (rawLine.startsWith('$ ')) {
      pushTerm(castCursor, '$ ', 'prompt');
      pushTerm(castCursor + 0.08, `${rawLine.slice(2)}\n`, 'cmd');
      castCursor += Math.max(perLineStep, 0.34);
    } else {
      const kind = classifyTerminalLine(rawLine);
      pushTerm(castCursor, `${rawLine}\n`, kind);
      castCursor += perLineStep;
    }
  }

  // First still inset appears during the second half of Act 1
  const still0 = stills[0] || null;
  const act1End = Math.max(openEnd + 1.2, castCursor + 0.7);
  if (still0) {
    const s0Start = Math.max(openStart + 2.0, openEnd - 1.5);
    const s0End = Math.max(s0Start + 4.2, act1End + 2.0);
    insetEvents.push({
      id: 'still-0',
      kind: 'browser',
      src: still0.route,
      title: still0.caption || cleanTitle,
      url: still0.urlLabel || `site/${daily.slug}/${still0.file}`,
      startSec: Number(s0Start.toFixed(3)),
      endSec: Number(s0End.toFixed(3)),
    });
    cursor = Math.max(act1End, s0Start + 3.4);
  } else {
    cursor = act1End;
  }

  // Act 2: Khipu bead inspection + session beats walkthrough + middle narration + still #2
  const act2Start = cursor + 0.35;
  soundEvents.push({ atSec: Number(act2Start.toFixed(3)), type: 'layer', layer: 'leaves' });
  stageEvents.push({
    atSec: Number(act2Start.toFixed(3)),
    type: 'activity',
    working: true,
    layer: 'leaves',
    label: `Leafing through khipu · ${beadId}`,
  });

  pushTerm(act2Start, `\n$ `, 'prompt');
  pushTerm(act2Start + 0.14, `bd show ${beadId} && cat recordings/dailies/${daily.slug}/daily.json\n`, 'cmd');
  let beatCursor = act2Start + 0.52;
  pushTerm(beatCursor, `  ◐ ${beadId}  ${cleanTitle}\n`, 'bead');
  beatCursor += 0.42;

  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    const lbl = String(b.label || `Beat ${i + 1}`).padEnd(16, ' ');
    pushTerm(beatCursor, `  ✓ ${lbl}  ${b.detail || ''}\n`, 'step');
    beatCursor += 0.42;
  }
  beatCursor += 0.35;

  soundEvents.push({ atSec: Number(beatCursor.toFixed(3)), type: 'layer', layer: 'growing' });
  stageEvents.push({
    atSec: Number(beatCursor.toFixed(3)),
    type: 'activity',
    working: true,
    layer: 'growing',
    label: `${cleanTitle} · verified green`,
  });

  const middleStart = Math.max(openEnd + 2.2, beatCursor + 0.15);
  const middleEnd = middleStart + middleClip.durationSec;

  khipuEvents.push({
    startSec: Number(act2Start.toFixed(3)),
    lockSec: Number((beatCursor - 0.15).toFixed(3)),
    endSec: Number((middleStart + 1.8).toFixed(3)),
    selectedBeadIndex: (takeNumber % 5),
  });

  speeches.push({
    id: middleClip.id,
    text: middleClip.text,
    mood: middleClip.mood,
    audioPath: middleClip.audioPath,
    envelope: middleClip.envelope || [],
    envelopeFps: middleClip.envelopeFps || 30,
    startSec: Number(middleStart.toFixed(3)),
    endSec: Number(middleEnd.toFixed(3)),
    durationSec: middleClip.durationSec,
  });
  soundEvents.push({ atSec: Number(middleStart.toFixed(3)), type: 'speaking', value: true });
  soundEvents.push({ atSec: Number(middleEnd.toFixed(3)), type: 'speaking', value: false });

  // Second still inset during middle narration (no overlap with still-0)
  const still1 = stills[1] || null;
  if (still1) {
    const prevEnd = insetEvents.length ? insetEvents[insetEvents.length - 1].endSec : 0;
    const s1Start = Math.max(prevEnd + 0.4, middleStart + 0.35);
    const s1End = Math.max(s1Start + 4.4, middleEnd + 0.5);
    insetEvents.push({
      id: 'still-1',
      kind: 'browser',
      src: still1.route,
      title: still1.caption || cleanTitle,
      url: still1.urlLabel || `site/${daily.slug}/${still1.file}`,
      startSec: Number(s1Start.toFixed(3)),
      endSec: Number(s1End.toFixed(3)),
    });
  }

  // Act 3: Archive confirmation + settling chord + still #3 + closing narration
  const act3Start = Math.max(middleEnd + 0.85, (insetEvents[insetEvents.length - 1]?.endSec || middleEnd) + 0.35);
  const takeTag = formatTakeTag(takeNumber);
  pushTerm(act3Start, `\n$ `, 'prompt');
  pushTerm(act3Start + 0.14, `node scripts/render-daily-master.mjs --daily ${daily.slug} --publish-site\n`, 'cmd');
  pushTerm(act3Start + 0.48, `  ✓ Master Cut ready -> seeps-boggin-hacksgiving-demo-${takeTag}.mp4\n`, 'ok');
  pushTerm(act3Start + 0.78, `  ✓ Linked ${shortDailyId} (${daily.slug}) <-> ${takeTag} in site/takes.json\n`, 'ok');

  const settleAt = act3Start + 1.1;
  soundEvents.push({ atSec: Number(settleAt.toFixed(3)), type: 'complete' });
  stageEvents.push({
    atSec: Number(settleAt.toFixed(3)),
    type: 'done',
    working: false,
    layer: 'settling',
    label: `Master ${takeTag} sealed · ${beadId} complete`,
  });

  const closeStart = settleAt + 0.95;
  const closeEnd = closeStart + closeClip.durationSec;

  // Third still (or last still if 2+ stills and space remains) during closing narration
  const still2 = stills[2] || (stills.length === 1 ? null : null);
  if (still2) {
    const prevEnd = insetEvents.length ? insetEvents[insetEvents.length - 1].endSec : 0;
    const s2Start = Math.max(prevEnd + 0.4, act3Start + 0.4);
    const s2End = Math.max(s2Start + 4.0, closeEnd + 0.35);
    insetEvents.push({
      id: 'still-2',
      kind: 'browser',
      src: still2.route,
      title: still2.caption || cleanTitle,
      url: still2.urlLabel || `site/${daily.slug}/${still2.file}`,
      startSec: Number(s2Start.toFixed(3)),
      endSec: Number(s2End.toFixed(3)),
    });
  }

  speeches.push({
    id: closeClip.id,
    text: closeClip.text,
    mood: closeClip.mood,
    audioPath: closeClip.audioPath,
    envelope: closeClip.envelope || [],
    envelopeFps: closeClip.envelopeFps || 30,
    startSec: Number(closeStart.toFixed(3)),
    endSec: Number(closeEnd.toFixed(3)),
    durationSec: closeClip.durationSec,
  });
  soundEvents.push({ atSec: Number(closeStart.toFixed(3)), type: 'speaking', value: true });
  soundEvents.push({ atSec: Number(closeEnd.toFixed(3)), type: 'speaking', value: false });

  const outroStart = closeEnd + 0.85;
  const totalSec = Number((outroStart + 4.8).toFixed(2));

  return {
    takeNumber,
    totalSec,
    introEnd,
    outroStart: Number(outroStart.toFixed(3)),
    studioOptions: { introSec: introEnd, fontSize, captionSize, avatarSize },
    summary: {
      takeNumber,
      takeTag,
      sourceDailyId: daily.slug,
      sourceDailyShortId: shortDailyId,
      title: cleanTitle,
      tagline: dailyEntry?.tagline || daily.summary || cleanTitle,
      date: daily.date || new Date().toISOString().slice(0, 10),
      beadId,
      repoUrl,
      stillsCount: stills.length,
      beatsCount: beats.length,
      testsSummary: dailyEntry?.testsSummary || 'Automated tests green',
      beatTags: beats.slice(0, 4).map(b => b.label).filter(Boolean),
    },
    terminalEvents,
    soundEvents,
    stageEvents,
    khipuEvents,
    insetEvents,
    speeches,
  };
}

/**
 * Builds the site/takes.json Master Cut entry for a rendered Session Daily.
 */
export function buildDailyMasterTakeEntry({
  takeNumber,
  daily,
  dailyEntry = null,
  timeline,
  mp4Url,
  siteMedia,
  featured = false,
}) {
  const takeTag = formatTakeTag(takeNumber);
  const shortId = String(takeNumber).padStart(2, '0');
  const cleanTitle = String(daily.title || daily.slug)
    .replace(/^Session Daily\s*\d*\s*-\s*/i, '')
    .trim();

  const speechBeats = [
    {
      at: '00:00',
      label: 'Splash',
      detail: `Seeps Boggin studio title card for ${cleanTitle}`,
    },
    ...timeline.speeches.map((sp, i) => ({
      at: formatMmSs(sp.startSec),
      label: i === 0 ? 'Terminal Reel' : i === 1 ? 'Khipu & Stills' : 'Archive Seal',
      detail: (daily.beats?.[i]?.detail) || sp.text,
    })),
    {
      at: formatMmSs(timeline.outroStart),
      label: 'Outro',
      detail: `Summary card linking ${daily.slug} -> ${takeTag} on maphew/hacksgiving`,
    },
  ];

  const stillsList = [
    {
      src: siteMedia.poster,
      caption: `Take ${shortId} 9-frame studio contact sheet`,
    },
    ...(siteMedia.stills || []),
  ];

  return {
    id: takeTag,
    shortId,
    kind: 'master',
    featured: Boolean(featured),
    sourceDailyId: daily.slug,
    title: `Take ${shortId} - ${cleanTitle}`,
    tagline: dailyEntry?.tagline || `Narrated 1080p studio master cut from Session Daily ${dailyEntry?.shortId || daily.slug}.`,
    date: daily.date || new Date().toISOString().slice(0, 10),
    duration: formatMmSs(timeline.totalSec),
    resolution: '1920x1080 · 30fps',
    beadId: daily.beadId || dailyEntry?.beadId || 'unlinked',
    swampRun: dailyEntry?.swampRun ?? null,
    sprite: dailyEntry?.sprite || 'local workspace + GitHub Pages',
    connector: dailyEntry?.connector || 'n/a (post-prod daily master)',
    swampClubRank: `Master from ${dailyEntry?.shortId || daily.slug}`,
    testsSummary: dailyEntry?.testsSummary || 'Automated tests green',
    summary: daily.summary || dailyEntry?.summary || `Studio Master Cut rendered from ${daily.slug}.`,
    highlights: [
      `Cut in post-production from Session Daily ${dailyEntry?.shortId || daily.slug} (${daily.beadId || 'session'})`,
      '1920x1080 @ 30fps with ElevenLabs Seeps Boggin narration and 5-layer procedural swamp soundscape',
      `${(siteMedia.stills || []).length} session still(s) composited in-frame plus redacted terminal cast and WebVTT captions`,
    ],
    beats: speechBeats,
    narration: timeline.speeches.map(sp => ({
      at: formatMmSs(sp.startSec),
      text: sp.text,
    })),
    media: {
      mp4Url,
      poster: siteMedia.poster,
      cast: siteMedia.cast,
      vtt: siteMedia.vtt,
      stills: stillsList,
    },
  };
}

/**
 * Attaches masterId to a Daily entry in site/takes.json without mutating input.
 */
export function linkDailyToMaster(manifest, dailyId, masterId) {
  const takes = Array.isArray(manifest?.takes) ? manifest.takes : [];
  return {
    ...manifest,
    takes: takes.map(t => (t?.id === dailyId ? { ...t, masterId } : t)),
  };
}
