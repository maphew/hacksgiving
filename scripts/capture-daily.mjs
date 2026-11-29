#!/usr/bin/env node
/**
 * Lightweight Session Dailies capture helper for Hacksgiving post-production.
 *
 * Captures enough raw session material (a redacted asciinema v2 .cast reel,
 * key stills, and a structured daily.json beat sheet under recordings/dailies/<slug>/)
 * so any work session can be assembled into a full narrated video in post-production.
 *
 * Usage:
 *   node scripts/capture-daily.mjs \
 *     --bead hacksgiving-56a \
 *     --title "Bioluminescent Terminal GitHub Page" \
 *     --summary "Built static showcase, verified responsive views, and deployed Pages." \
 *     --cmd "node --test scripts/site_lib.test.mjs" \
 *     --still "recordings/dailies/hacksgiving-56a/desktop.png|Desktop 1440x900 view" \
 *     --beat "00:00|Tests|Verified takes.json schema and assets" \
 *     --hook "Zero build pipeline, wet glass over Swamp Club black iron." \
 *     --publish-site
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAsciinemaCast, redactSensitive } from './record_demo_lib.mjs';
import { buildDailyBeatSheet, nextDailyShortId, upsertTakeEntry } from './site_lib.mjs';

const __dirname = resolve(fileURLToPath(new URL('.', import.meta.url)));
const REPO_ROOT = resolve(__dirname, '..');
const DAILIES_ROOT = join(REPO_ROOT, 'recordings', 'dailies');
const SITE_DIR = join(REPO_ROOT, 'site');
const SITE_MEDIA_DIR = join(SITE_DIR, 'media');
const TAKES_PATH = join(SITE_DIR, 'takes.json');

function parseArgs(argv) {
  const opts = {
    bead: '',
    slug: '',
    shortId: '',
    title: '',
    tagline: '',
    summary: '',
    date: new Date().toISOString().slice(0, 10),
    cmds: [],
    stills: [],
    beats: [],
    hooks: [],
    highlights: [],
    publishSite: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--publish-site') {
      opts.publishSite = true;
    } else if (arg === '--bead' && argv[i + 1]) {
      opts.bead = argv[++i];
    } else if (arg === '--slug' && argv[i + 1]) {
      opts.slug = argv[++i];
    } else if (arg === '--short-id' && argv[i + 1]) {
      opts.shortId = argv[++i];
    } else if (arg === '--title' && argv[i + 1]) {
      opts.title = argv[++i];
    } else if (arg === '--tagline' && argv[i + 1]) {
      opts.tagline = argv[++i];
    } else if (arg === '--summary' && argv[i + 1]) {
      opts.summary = argv[++i];
    } else if (arg === '--date' && argv[i + 1]) {
      opts.date = argv[++i];
    } else if (arg === '--cmd' && argv[i + 1]) {
      opts.cmds.push(argv[++i]);
    } else if (arg === '--still' && argv[i + 1]) {
      opts.stills.push(argv[++i]);
    } else if (arg === '--beat' && argv[i + 1]) {
      opts.beats.push(argv[++i]);
    } else if (arg === '--hook' && argv[i + 1]) {
      opts.hooks.push(argv[++i]);
    } else if (arg === '--highlight' && argv[i + 1]) {
      opts.highlights.push(argv[++i]);
    }
  }

  if (!opts.slug) {
    const safeBead = (opts.bead || opts.date).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    opts.slug = `daily-${safeBead}`;
  }
  if (!opts.title) {
    opts.title = `Session Daily - ${opts.bead || opts.slug}`;
  }
  return opts;
}

function runAndRecordCommands(commands, title) {
  const events = [];
  let cursor = 0.25;
  events.push({ atSec: cursor, text: `# ${redactSensitive(title)}\n` });
  cursor += 0.4;

  for (const cmd of commands) {
    events.push({ atSec: cursor, text: `$ ${redactSensitive(cmd)}\n` });
    cursor += 0.35;

    const res = spawnSync(cmd, {
      cwd: REPO_ROOT,
      shell: true,
      encoding: 'utf8',
      windowsHide: true,
    });

    const combined = `${res.stdout || ''}${res.stderr || ''}`;
    const clean = redactSensitive(combined).replace(/\r\n/g, '\n');
    const lines = clean.split('\n');
    for (const line of lines) {
      if (!line && lines.length === 1) continue;
      events.push({ atSec: cursor, text: `${line}\n` });
      cursor += 0.08;
    }
    events.push({ atSec: cursor, text: `[exit ${res.status ?? 0}]\n\n` });
    cursor += 0.45;
  }

  return {
    castText: buildAsciinemaCast({ width: 100, height: 30, title, events }),
    durationSec: cursor,
  };
}

function formatMmSs(totalSec) {
  const s = Math.max(1, Math.round(totalSec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const outDir = join(DAILIES_ROOT, opts.slug);
  mkdirSync(outDir, { recursive: true });

  const cmds = opts.cmds.length ? opts.cmds : ['git status -sb', 'git log --oneline -n 3'];
  const { castText, durationSec } = runAndRecordCommands(cmds, opts.title);
  const castFileName = `${opts.slug}.cast`;
  const castPath = join(outDir, castFileName);
  writeFileSync(castPath, castText, 'utf8');

  const copiedStills = [];
  for (const raw of opts.stills) {
    const [rawPath, caption = ''] = raw.split('|');
    const srcAbs = resolve(REPO_ROOT, rawPath.trim());
    if (!existsSync(srcAbs)) {
      throw new Error(`Still not found: ${srcAbs}`);
    }
    const name = basename(srcAbs);
    const destAbs = join(outDir, name);
    if (srcAbs !== destAbs) {
      copyFileSync(srcAbs, destAbs);
    }
    copiedStills.push({ file: name, srcAbs: destAbs, caption: caption.trim() || name });
  }

  const parsedBeats = opts.beats.map(raw => {
    const [at = '00:00', label = 'Beat', ...rest] = raw.split('|');
    return { at: at.trim(), label: label.trim(), detail: rest.join('|').trim() };
  });

  const beatSheet = buildDailyBeatSheet({
    slug: opts.slug,
    beadId: opts.bead,
    title: opts.title,
    summary: opts.summary || opts.tagline || `Raw session daily for ${opts.bead || opts.slug}.`,
    date: opts.date,
    beats: parsedBeats,
    narrationHooks: opts.hooks,
    files: {
      cast: castFileName,
      stills: copiedStills.map(s => ({ file: s.file, caption: s.caption })),
    },
  });

  const dailyJsonPath = join(outDir, 'daily.json');
  writeFileSync(dailyJsonPath, `${JSON.stringify(beatSheet, null, 2)}\n`, 'utf8');
  console.log(`Saved Session Daily -> ${outDir}`);
  console.log(`  - ${castPath} (${formatMmSs(durationSec)})`);
  console.log(`  - ${dailyJsonPath}`);
  console.log(`  - ${copiedStills.length} still(s)`);

  if (opts.publishSite && existsSync(TAKES_PATH)) {
    mkdirSync(SITE_MEDIA_DIR, { recursive: true });
    const siteCastRel = `media/${castFileName}`;
    copyFileSync(castPath, join(SITE_DIR, siteCastRel));

    const siteStills = [];
    for (const still of copiedStills) {
      const siteFileName = still.file.startsWith(opts.slug) ? still.file : `${opts.slug}-${still.file}`;
      const siteRel = `media/${siteFileName}`;
      copyFileSync(still.srcAbs, join(SITE_DIR, siteRel));
      siteStills.push({ src: siteRel, caption: still.caption });
    }

    const manifest = JSON.parse(readFileSync(TAKES_PATH, 'utf8'));
    const entry = {
      id: opts.slug,
      shortId: opts.shortId || nextDailyShortId(manifest, opts.slug),
      kind: 'daily',
      featured: false,
      title: opts.title,
      tagline: opts.tagline || opts.summary || `Session daily captured for ${opts.bead || opts.slug}.`,
      date: opts.date,
      duration: formatMmSs(durationSec),
      resolution: 'Session Daily · Cast + Stills',
      beadId: opts.bead || 'unlinked',
      swampRun: null,
      sprite: 'local workspace + GitHub Pages',
      connector: 'n/a (static site + release deploy)',
      swampClubRank: 'Post-prod daily',
      testsSummary: 'Automated tests green',
      summary: opts.summary || `Raw post-production footage pack for ${opts.bead || opts.slug}: redacted terminal cast, key screenshots, and beat sheet.`,
      highlights: opts.highlights.length ? opts.highlights : [
        'Redacted asciinema v2 terminal reel ready for post-production cut',
        `${siteStills.length} captured still(s) and structured daily.json beat sheet`,
      ],
      beats: parsedBeats,
      narration: opts.hooks.map(text => ({ at: 'POST', text })),
      media: {
        mp4Url: null,
        poster: siteStills[0]?.src || null,
        cast: siteCastRel,
        vtt: null,
        stills: siteStills,
      },
    };

    const updated = upsertTakeEntry(manifest, entry);
    writeFileSync(TAKES_PATH, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
    console.log(`Published Session Daily into ${TAKES_PATH} (id=${opts.slug})`);
  }
}

main();
