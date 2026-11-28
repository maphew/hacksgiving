/**
 * Pure helpers for the Seeps Boggin GitHub Pages demo archive (site/takes.json)
 * and the Session Dailies post-production workflow.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { redactSensitive } from './record_demo_lib.mjs';

/**
 * Converts SubRip (.srt) subtitles to WebVTT (.vtt) for native HTML5 <track> captions.
 */
export function srtToVtt(srtText) {
  const normalized = String(srtText ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) return 'WEBVTT\n';
  const converted = normalized.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4',
  );
  return `WEBVTT\n\n${converted}\n`;
}

/**
 * Validates site/takes.json schema and optionally checks that all local relative
 * media paths exist inside siteDir.
 */
export function validateTakesManifest(manifest, { siteDir = null } = {}) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object') {
    return ['Manifest must be a JSON object.'];
  }
  if (manifest.schemaVersion !== 1) {
    errors.push(`Unsupported schemaVersion: ${manifest.schemaVersion}`);
  }
  if (!manifest.project?.name || !manifest.project?.repoUrl) {
    errors.push('Missing required project.name or project.repoUrl.');
  }
  if (!Array.isArray(manifest.takes) || manifest.takes.length === 0) {
    errors.push('Manifest must contain at least one entry in takes[].');
    return errors;
  }

  const seenIds = new Set();
  for (const [idx, take] of manifest.takes.entries()) {
    const label = `takes[${idx}] (${take?.id || 'missing-id'})`;
    if (!take || typeof take !== 'object') {
      errors.push(`${label} must be an object.`);
      continue;
    }
    if (!take.id || typeof take.id !== 'string') {
      errors.push(`${label} missing string id.`);
    } else if (seenIds.has(take.id)) {
      errors.push(`Duplicate take id: ${take.id}`);
    } else {
      seenIds.add(take.id);
    }
    if (!['master', 'daily'].includes(take.kind)) {
      errors.push(`${label} invalid kind "${take.kind}" (expected "master" or "daily").`);
    }
    if (!take.title || !take.summary) {
      errors.push(`${label} missing title or summary.`);
    }
    if (!take.media || typeof take.media !== 'object') {
      errors.push(`${label} missing media object.`);
      continue;
    }

    if (siteDir) {
      const localPaths = [];
      if (take.media.poster && !/^https?:\/\//i.test(take.media.poster)) {
        localPaths.push(take.media.poster);
      }
      if (take.media.cast && !/^https?:\/\//i.test(take.media.cast)) {
        localPaths.push(take.media.cast);
      }
      if (take.media.vtt && !/^https?:\/\//i.test(take.media.vtt)) {
        localPaths.push(take.media.vtt);
      }
      for (const still of take.media.stills || []) {
        if (still?.src && !/^https?:\/\//i.test(still.src)) {
          localPaths.push(still.src);
        }
      }
      for (const rel of localPaths) {
        const abs = join(siteDir, rel);
        if (!existsSync(abs)) {
          errors.push(`${label} missing local media asset: ${rel}`);
        }
      }
    }
  }
  return errors;
}

/**
 * Idempotently inserts or updates a Take/Daily in a manifest without creating duplicates.
 * New entries are inserted right after any featured master takes (or at index 0 if featured).
 */
export function upsertTakeEntry(manifest, entry) {
  if (!entry?.id) throw new Error('Take entry requires an id.');
  const nextTakes = Array.isArray(manifest.takes) ? [...manifest.takes] : [];
  const existingIdx = nextTakes.findIndex(t => t.id === entry.id);
  if (existingIdx >= 0) {
    nextTakes[existingIdx] = entry;
  } else if (entry.featured) {
    nextTakes.unshift(entry);
  } else {
    const firstNonFeatured = nextTakes.findIndex(t => !t.featured);
    if (firstNonFeatured === -1) nextTakes.push(entry);
    else nextTakes.splice(firstNonFeatured, 0, entry);
  }
  return { ...manifest, takes: nextTakes };
}

/**
 * Builds a redacted Session Daily beat sheet (`daily.json`) suitable for post-production.
 */
export function buildDailyBeatSheet({
  slug,
  beadId = '',
  title,
  summary = '',
  date = new Date().toISOString().slice(0, 10),
  beats = [],
  narrationHooks = [],
  files = {},
  literalSecrets = [],
} = {}) {
  if (!slug || !title) {
    throw new Error('buildDailyBeatSheet requires slug and title.');
  }
  const clean = text => redactSensitive(String(text ?? ''), literalSecrets);
  return {
    schemaVersion: 1,
    kind: 'session-daily',
    slug: clean(slug),
    date: clean(date),
    beadId: clean(beadId),
    title: clean(title),
    summary: clean(summary),
    beats: beats.map(b => ({
      at: clean(b.at || '00:00'),
      label: clean(b.label || ''),
      detail: clean(b.detail || ''),
    })),
    narrationHooks: narrationHooks.map(h => clean(h)),
    files: {
      cast: files.cast ? clean(files.cast) : null,
      stills: (files.stills || []).map(s => ({
        file: clean(s.file || s.src || ''),
        caption: clean(s.caption || ''),
      })),
      mp4: files.mp4 ? clean(files.mp4) : null,
    },
  };
}
