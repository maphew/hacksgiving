import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  buildDailyMasterTakeEntry,
  buildDailyMasterTimeline,
  buildDailyNarrationScripts,
  clampNarrationLine,
  classifyTerminalLine,
  findDailiesWithoutMasters,
  formatMmSs,
  linkDailyToMaster,
  parseAsciinemaCast,
} from './daily_master_lib.mjs';

test('parseAsciinemaCast extracts header, output events, ANSI-stripped text, and duration', () => {
  const raw = [
    JSON.stringify({ version: 2, width: 100, height: 30, title: 'Daily' }),
    JSON.stringify([0.25, 'o', '\x1b[32m$ node --test\r\n\x1b[0m']),
    JSON.stringify([1.4, 'o', '✔ all green\r\n']),
    JSON.stringify([2.0, 'i', 'ignored input']),
  ].join('\n');

  const parsed = parseAsciinemaCast(raw);
  assert.equal(parsed.header.version, 2);
  assert.equal(parsed.events.length, 2);
  assert.equal(parsed.events[0].text, '$ node --test\n');
  assert.equal(parsed.durationSec, 1.4);
});

test('classifyTerminalLine categorizes prompts, passes, failures, diffs, and metadata', () => {
  assert.equal(classifyTerminalLine('$ git status'), 'cmd');
  assert.equal(classifyTerminalLine('# Header'), 'header');
  assert.equal(classifyTerminalLine('✔ 13 pass'), 'ok');
  assert.equal(classifyTerminalLine('[exit 0]'), 'ok');
  assert.equal(classifyTerminalLine('✖ 1 fail'), 'diff-del');
  assert.equal(classifyTerminalLine('+ added line'), 'diff-add');
  assert.equal(classifyTerminalLine('ℹ tests 13'), 'dim');
  assert.equal(classifyTerminalLine('Ran 6 tests in 0.04s'), 'meta');
});

test('clampNarrationLine removes em dashes and respects 215 char limit cleanly', () => {
  const long = 'Word '.repeat(60) + '— trailing';
  const clamped = clampNarrationLine(long, 120);
  assert.ok(clamped.length <= 120);
  assert.doesNotMatch(clamped, /\u2014/);
  assert.ok(clamped.endsWith('.'));
});

test('findDailiesWithoutMasters returns only unmastered dailies ordered D1 -> D2 -> D3', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dailies-test-'));
  try {
    const mkDaily = (slug, date, mp4 = null, masterId = undefined) => {
      const d = join(dir, slug);
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'daily.json'), JSON.stringify({
        schemaVersion: 1,
        kind: 'session-daily',
        slug,
        date,
        title: slug,
        files: { cast: `${slug}.cast`, stills: [], mp4 },
        ...(masterId ? { masterId } : {}),
      }));
    };
    mkDaily('daily-a', '2026-11-28', null);
    mkDaily('daily-b', '2026-11-29', null);
    mkDaily('daily-c', '2026-11-29', '../../take04.mp4');
    mkDaily('daily-d', '2026-11-29', null);

    const manifest = {
      takes: [
        { id: 'take03', shortId: '03', kind: 'master', sourceDailyId: 'daily-d' },
        { id: 'daily-b', shortId: 'D2', kind: 'daily' },
        { id: 'daily-a', shortId: 'D1', kind: 'daily' },
        { id: 'daily-c', shortId: 'D3', kind: 'daily' },
        { id: 'daily-d', shortId: 'D4', kind: 'daily' },
      ],
    };

    const missing = findDailiesWithoutMasters({ dailiesDir: dir, manifest });
    assert.deepEqual(missing.map(m => m.slug), ['daily-a', 'daily-b']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('buildDailyNarrationScripts generates 3 bounded lines incorporating hooks and redacting secrets', () => {
  const scripts = buildDailyNarrationScripts({
    slug: 'daily-hacksgiving-56a',
    beadId: 'hacksgiving-56a',
    title: 'Session Daily 01 - Bioluminescent Terminal GitHub Page',
    summary: 'Built site with ghp_secret1234567890123456789012',
    narrationHooks: [
      'Swamp Club black iron meets wet bog glass.',
      'Capture dailies now, cut the episode in post.',
    ],
    beats: [{ at: '00:00', label: 'Themes', detail: 'Selected theme' }],
    files: { stills: [{ file: 'a.png', caption: 'A' }] },
  });

  assert.equal(scripts.length, 3);
  for (const s of scripts) {
    assert.ok(s.text.length > 10 && s.text.length <= 215, `Line too long: ${s.text.length}`);
    assert.doesNotMatch(s.text, /ghp_secret/);
    assert.doesNotMatch(s.text, /\u2014/);
  }
  assert.match(scripts[1].text, /Swamp Club black iron/);
  assert.match(scripts[2].text, /The bog remembers\./);
});

test('buildDailyMasterTimeline and buildDailyMasterTakeEntry produce non-overlapping speeches, insets, and linked manifest entry', () => {
  const daily = {
    slug: 'daily-hacksgiving-56a',
    date: '2026-11-28',
    beadId: 'hacksgiving-56a',
    title: 'Session Daily 01 - Bioluminescent Terminal GitHub Page',
    summary: 'Built the static archive site.',
    beats: [
      { at: '00:00', label: 'Themes', detail: 'Picked Bioluminescent Terminal' },
      { at: '00:04', label: 'Dailies', detail: 'Added capture-daily.mjs' },
      { at: '00:08', label: 'Tests', detail: 'All unit tests green' },
    ],
    narrationHooks: ['Swamp Club black iron meets wet bog glass.'],
    files: { cast: 'daily-hacksgiving-56a.cast', stills: [{ file: 'a.png', caption: 'Hero' }], mp4: null },
  };
  const timeline = buildDailyMasterTimeline({
    takeNumber: 4,
    daily,
    dailyEntry: { shortId: 'D1', tagline: 'Built Bioluminescent Terminal showcase.' },
    castEvents: [
      { atSec: 0.25, text: '# Daily\n' },
      { atSec: 0.65, text: '$ node --test\n' },
      { atSec: 1.0, text: '✔ 12 pass\n[exit 0]\n' },
    ],
    narrationClips: [
      { id: 'open', mood: 'dry', text: 'Opening line.', audioPath: 'open.mp3', durationSec: 4.5, envelope: [0.3, 0.8] },
      { id: 'middle', mood: 'dry', text: 'Middle line.', audioPath: 'mid.mp3', durationSec: 5.0, envelope: [0.4, 0.9] },
      { id: 'close', mood: 'delight', text: 'The bog remembers.', audioPath: 'close.mp3', durationSec: 4.2, envelope: [0.2, 0.7] },
    ],
    stills: [
      { file: 'a.png', route: '/stills/0.png', caption: 'Desktop hero', urlLabel: 'site/hero' },
      { file: 'b.png', route: '/stills/1.png', caption: 'Cast player', urlLabel: 'site/cast' },
      { file: 'c.png', route: '/stills/2.png', caption: 'Mobile view', urlLabel: 'site/mobile' },
    ],
  });

  assert.equal(timeline.takeNumber, 4);
  assert.equal(timeline.speeches.length, 3);
  for (let i = 1; i < timeline.speeches.length; i++) {
    assert.ok(timeline.speeches[i].startSec > timeline.speeches[i - 1].endSec + 0.4, 'speeches must not overlap');
  }
  assert.equal(timeline.insetEvents.length, 3);
  for (let i = 1; i < timeline.insetEvents.length; i++) {
    assert.ok(timeline.insetEvents[i].startSec >= timeline.insetEvents[i - 1].endSec, 'insets must not overlap');
  }
  assert.equal(timeline.khipuEvents.length, 1);
  assert.ok(timeline.soundEvents.some(e => e.type === 'complete'));

  const entry = buildDailyMasterTakeEntry({
    takeNumber: 4,
    daily,
    dailyEntry: { shortId: 'D1', tagline: 'Built Bioluminescent Terminal showcase.' },
    timeline,
    mp4Url: 'https://example.com/take04.mp4',
    siteMedia: {
      poster: 'media/take04-contact-sheet.png',
      cast: 'media/take04.cast',
      vtt: 'media/take04.vtt',
      stills: [{ src: 'media/daily-hacksgiving-56a-a.png', caption: 'Desktop hero' }],
    },
  });

  assert.equal(entry.id, 'take04');
  assert.equal(entry.shortId, '04');
  assert.equal(entry.kind, 'master');
  assert.equal(entry.sourceDailyId, 'daily-hacksgiving-56a');
  assert.equal(entry.duration, formatMmSs(timeline.totalSec));
  assert.equal(entry.narration.length, 3);

  const linked = linkDailyToMaster({ takes: [{ id: 'daily-hacksgiving-56a', kind: 'daily' }] }, 'daily-hacksgiving-56a', 'take04');
  assert.equal(linked.takes[0].masterId, 'take04');
});
