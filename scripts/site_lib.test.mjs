import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildDailyBeatSheet,
  nextDailyShortId,
  partitionTakes,
  srtToVtt,
  upsertTakeEntry,
  validateTakesManifest,
} from './site_lib.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const SITE_DIR = join(REPO_ROOT, 'site');

test('srtToVtt converts SubRip timestamps to WebVTT format', () => {
  const srt = [
    '1',
    '00:00:07,270 --> 00:00:17,394',
    'Seeps Boggin: The bog remembers.',
    '',
  ].join('\r\n');
  const vtt = srtToVtt(srt);
  assert.match(vtt, /^WEBVTT\n\n1\n00:00:07\.270 --> 00:00:17\.394\nSeeps Boggin: The bog remembers\.\n$/);
});

test('site/takes.json passes schema validation, assets exist, and strings are partitioned newest-first', () => {
  const manifest = JSON.parse(readFileSync(join(SITE_DIR, 'takes.json'), 'utf8'));
  const errors = validateTakesManifest(manifest, { siteDir: SITE_DIR });
  assert.deepEqual(errors, []);

  // Masters appear together newest-first, followed by Dailies newest-first (no interleaving).
  const firstDailyIdx = manifest.takes.findIndex(t => t.kind === 'daily');
  if (firstDailyIdx !== -1) {
    for (let i = firstDailyIdx; i < manifest.takes.length; i++) {
      assert.equal(manifest.takes[i].kind, 'daily', `takes[${i}] should not interleave master after daily`);
    }
  }
  const { masters, dailies } = partitionTakes(manifest.takes);
  const masterNums = masters.map(t => Number.parseInt(t.shortId, 10));
  assert.ok(masterNums.length >= 3, 'expected at least 3 Master Cuts');
  for (let i = 1; i < masterNums.length; i++) {
    assert.ok(masterNums[i - 1] > masterNums[i], 'masters must be ordered newest-first');
  }
  assert.deepEqual(masters.slice(-3).map(t => t.shortId), ['03', '02', '01']);
  assert.ok(dailies.length >= 1);
  assert.equal(dailies[dailies.length - 1].shortId, 'D1');

  const ids = new Set(manifest.takes.map(t => t.id));
  for (const t of manifest.takes) {
    if (t.masterId) assert.ok(ids.has(t.masterId), `broken masterId ${t.masterId} on ${t.id}`);
    if (t.sourceDailyId) assert.ok(ids.has(t.sourceDailyId), `broken sourceDailyId ${t.sourceDailyId} on ${t.id}`);
  }
});

test('upsertTakeEntry keeps masters and dailies on separate newest-first strings without duplicates', () => {
  const base = {
    schemaVersion: 1,
    project: { name: 'Seeps', repoUrl: 'https://github.com/maphew/hacksgiving' },
    takes: [
      { id: 'take03', shortId: '03', kind: 'master', featured: true, title: 'Take 3', summary: 's', media: {} },
      { id: 'take02', shortId: '02', kind: 'master', featured: false, title: 'Take 2', summary: 's', media: {} },
    ],
  };
  const d1 = { id: 'daily-1', shortId: 'D1', kind: 'daily', featured: false, title: 'Daily 1', summary: 'd', media: {} };
  const once = upsertTakeEntry(base, d1);
  assert.deepEqual(once.takes.map(t => t.id), ['take03', 'take02', 'daily-1']);

  const d2 = { id: 'daily-2', shortId: 'D2', kind: 'daily', featured: false, title: 'Daily 2', summary: 'd2', media: {} };
  const withTwoDailies = upsertTakeEntry(once, d2);
  assert.deepEqual(withTwoDailies.takes.map(t => t.id), ['take03', 'take02', 'daily-2', 'daily-1']);

  const take04 = { id: 'take04', shortId: '04', kind: 'master', featured: true, title: 'Take 4', summary: 's4', media: {} };
  const withNewMaster = upsertTakeEntry(withTwoDailies, take04);
  assert.deepEqual(withNewMaster.takes.map(t => t.id), ['take04', 'take03', 'take02', 'daily-2', 'daily-1']);

  const updatedD1 = upsertTakeEntry(withNewMaster, { ...d1, title: 'Daily 1 Updated' });
  assert.equal(updatedD1.takes.length, 5);
  assert.equal(updatedD1.takes[4].title, 'Daily 1 Updated');
});

test('nextDailyShortId assigns sequential daily labels and preserves existing ones', () => {
  const empty = { takes: [{ id: 'take03', shortId: '03', kind: 'master' }] };
  assert.equal(nextDailyShortId(empty, 'daily-a'), 'D1');

  const withOne = {
    takes: [
      { id: 'take03', shortId: '03', kind: 'master' },
      { id: 'daily-a', shortId: 'D1', kind: 'daily' },
    ],
  };
  assert.equal(nextDailyShortId(withOne, 'daily-a'), 'D1');
  assert.equal(nextDailyShortId(withOne, 'daily-b'), 'D2');
});

test('buildDailyBeatSheet redacts sensitive tokens from post-production metadata', () => {
  const sheet = buildDailyBeatSheet({
    slug: 'daily-hacksgiving-56a',
    beadId: 'hacksgiving-56a',
    title: 'Build site with ELEVENLABS_API_KEY=sk_live_secretvalue1234567890',
    summary: 'Verified Bearer supersecrettokenvalue12345678',
    beats: [{ at: '00:02', label: 'Deploy', detail: 'ghp_abcdefghijklmnopqrstuvwxyz123456' }],
    narrationHooks: ['Clean hook without secrets'],
  });
  const serialized = JSON.stringify(sheet);
  assert.doesNotMatch(serialized, /sk_live_secretvalue/);
  assert.doesNotMatch(serialized, /supersecrettokenvalue/);
  assert.doesNotMatch(serialized, /ghp_abcdefghijklmnopqrstuvwxyz/);
  assert.match(serialized, /\[REDACTED\]/);
});
