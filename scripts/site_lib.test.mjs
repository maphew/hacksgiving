import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildDailyBeatSheet,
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

test('site/takes.json passes schema validation and all local media files exist', () => {
  const manifest = JSON.parse(readFileSync(join(SITE_DIR, 'takes.json'), 'utf8'));
  const errors = validateTakesManifest(manifest, { siteDir: SITE_DIR });
  assert.deepEqual(errors, []);
});

test('upsertTakeEntry updates existing entries in place without creating duplicates', () => {
  const base = {
    schemaVersion: 1,
    project: { name: 'Seeps', repoUrl: 'https://github.com/maphew/hacksgiving' },
    takes: [
      { id: 'take03', kind: 'master', featured: true, title: 'Take 3', summary: 's', media: {} },
      { id: 'take02', kind: 'master', featured: false, title: 'Take 2', summary: 's', media: {} },
    ],
  };
  const daily = { id: 'daily-56a', kind: 'daily', featured: false, title: 'Daily 1', summary: 'd', media: {} };
  const once = upsertTakeEntry(base, daily);
  assert.equal(once.takes.length, 3);
  assert.equal(once.takes[1].id, 'daily-56a');

  const twice = upsertTakeEntry(once, { ...daily, title: 'Daily 1 Updated' });
  assert.equal(twice.takes.length, 3);
  assert.equal(twice.takes[1].title, 'Daily 1 Updated');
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
