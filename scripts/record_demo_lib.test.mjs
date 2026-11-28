import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_STUDIO_OPTIONS,
  buildAsciinemaCast,
  buildProductionTimeline,
  buildSrt,
  compressStepGaps,
  computePcmEnvelope,
  encodeStereoWav,
  formatSrtTime,
  redactSensitive,
} from './record_demo_lib.mjs';

test('redactSensitive strips API keys, tokens, gho tokens, and literal secrets', () => {
  const input = 'key=sk_1234567890abcdefghijklmno tok=gho_abcdefghijklmnopqrstuvwx Bearer eyJhbGciOiJIUzI1NiJ9.abcdef ELEVENLABS_API_KEY=foo_secret_bar';
  const out = redactSensitive(input, ['my-custom-voice-secret-123']);
  assert.doesNotMatch(out, /sk_12345/);
  assert.doesNotMatch(out, /gho_abc/);
  assert.doesNotMatch(out, /eyJhbGci/);
  assert.doesNotMatch(out, /foo_secret_bar/);
  assert.equal(redactSensitive('voice my-custom-voice-secret-123 ok', ['my-custom-voice-secret-123']), 'voice [REDACTED] ok');
});

test('formatSrtTime and buildSrt emit valid SRT timestamps and cues', () => {
  assert.equal(formatSrtTime(0), '00:00:00,000');
  assert.equal(formatSrtTime(65.432), '00:01:05,432');
  const srt = buildSrt([
    { startSec: 2.5, endSec: 5.75, text: 'I found something worth growing.' },
    { startSec: 12.1, endSec: 14.9, text: 'The bog remembers.' },
  ]);
  assert.match(srt, /1\n00:00:02,500 --> 00:00:05,750\nSeeps Boggin: I found something worth growing\./);
  assert.match(srt, /2\n00:00:12,100 --> 00:00:14,900\nSeeps Boggin: The bog remembers\./);
});

test('buildAsciinemaCast produces valid v2 NDJSON with monotonic timestamps and CRLF newlines', () => {
  const cast = buildAsciinemaCast({
    width: 88,
    height: 28,
    title: 'Test Cast',
    events: [
      { atSec: 0.5, text: '$ hello\n' },
      { atSec: 0.4, text: 'world\n' },
    ],
  });
  const lines = cast.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines[0].version, 2);
  assert.equal(lines[0].width, 88);
  assert.deepEqual(lines[1], [0.5, 'o', '$ hello\r\n']);
  assert.deepEqual(lines[2], [0.5, 'o', 'world\r\n']);
});

test('computePcmEnvelope extracts normalized 30fps amplitude envelopes for lip-sync', () => {
  const sampleRate = 16000;
  const fps = 30;
  const totalSamples = sampleRate; // 1.0s
  const buf = Buffer.alloc(totalSamples * 2);
  // First 0.3s silent, middle 0.4s loud sine wave, last 0.3s silent
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const amp = (t >= 0.3 && t <= 0.7) ? Math.sin(2 * Math.PI * 220 * t) * 0.7 : 0;
    buf.writeInt16LE(Math.round(amp * 32767), i * 2);
  }
  const env = computePcmEnvelope(buf, { sampleRate, fps });
  assert.equal(env.length, 30);
  assert.ok(env[2] < 0.05, 'silent start stays near 0');
  assert.ok(env[15] > 0.75, 'voiced middle rises near 1');
  assert.ok(env[28] < 0.15, 'silent tail decays back down');
});

test('compressStepGaps trims only long pauses and reports totals accurately', () => {
  const { items, cutCount, totalCutSec } = compressStepGaps([
    { rawSec: 0, name: 'a' },
    { rawSec: 1.5, name: 'b' },
    { rawSec: 14.5, name: 'c' },
    { rawSec: 16.0, name: 'd' },
  ], { maxGapSec: 4, targetGapSec: 2.5 });
  assert.equal(cutCount, 1);
  assert.equal(totalCutSec, 10.5);
  assert.equal(items[1].atSec, 1.5);
  assert.equal(items[2].atSec, 4.0);
  assert.equal(items[3].atSec, 5.5);
});

test('buildProductionTimeline schedules longer splash, gh switch, khipu, multi-growth, leaderboard, and non-overlapping speech', () => {
  const timeline = buildProductionTimeline({
    workflowRunId: 'aaaa1111-2222-3333-4444-555566667777',
    previousRunId: '12c04fe9-ad6c-4961-853a-0584b524756f',
    ghUser: 'seeps-boggin',
    spriteName: 'seeps-boggin-hacksgiving-sprout',
    openBeads: [
      { id: 'hacksgiving-fok.7', priority: 1, title: 'Publish judge code and record demo' },
    ],
    spriteGrow: {
      connector: { readmeStatus: 200, rateLimitStatus: 403 },
      growth1: {
        brokenFiles: ['demo/bog/stage.html', 'docs/Dev-notes.md', 'scripts/sprite-hacksgiving-grow.py'],
        patchedFiles: ['demo/bog/stage.html', 'docs/Dev-notes.md', 'scripts/sprite-hacksgiving-grow.py'],
      },
      growth2: {
        readmeCheckedRefs: 9,
        readmeBrokenRefs: [],
        pythonTestsPassed: 5,
        nodeTestsPassed: 12,
      },
    },
    leaderboard: {
      username: 'maphew',
      rank: 30,
      score: 8686299,
      todayRank: 27,
      todayScore: 131968,
    },
    quest: { currentTier: 15, passXp: 7400 },
    workflowSteps: [
      { rawSec: 0.1, name: 'create-sprite', layer: 'slithering', stageLabel: 'Spinning up fresh Sprite', line: '  ✓ create-sprite\n' },
      { rawSec: 2.2, name: 'check-connectors', layer: 'branches', stageLabel: 'Checking Connector', line: '  ✓ check-connectors\n' },
      { rawSec: 15.0, name: 'read-readme-via-connector', layer: 'dripping', stageLabel: 'Reading README', line: '  ✓ read-readme\n' },
      { rawSec: 16.5, name: 'stage-khipu', layer: 'leaves', stageLabel: 'Leafing through khipu', line: '  ✓ stage-khipu\n' },
      { rawSec: 19.5, name: 'grow-on-fresh-sprite', layer: 'growing', stageLabel: 'Growing fixes', line: '  ✓ grow-on-fresh-sprite\n' },
    ],
    narrationClips: [
      { id: 'open', text: 'Spinning up a fresh Sprite.', mood: 'dry', audioPath: 'a.mp3', durationSec: 4.5, envelope: [0.2, 0.8] },
      { id: 'find', text: 'I found something worth growing.', mood: 'dry', audioPath: 'b.mp3', durationSec: 5.2, envelope: [0.3, 0.9] },
      { id: 'close', text: 'The bog remembers.', mood: 'delight', audioPath: 'c.mp3', durationSec: 4.1, envelope: [0.4, 0.7] },
    ],
    options: { introSec: 5.6, fontSize: 32 },
  });

  assert.equal(timeline.introEnd, 5.6);
  assert.equal(timeline.studioOptions.fontSize, 32);
  assert.ok(DEFAULT_STUDIO_OPTIONS.introSec >= 5.0, 'default splash is at least 5 seconds');
  assert.ok(DEFAULT_STUDIO_OPTIONS.fontSize >= 28, 'default font is mobile-legible');

  const allTerm = timeline.terminalEvents.map(e => e.text).join('');
  assert.match(allTerm, /gh auth switch --user seeps-boggin/);
  assert.match(allTerm, /Growth #1/);
  assert.match(allTerm, /Growth #2/);
  assert.match(allTerm, /Swamp Club · @maphew/);
  assert.match(allTerm, /record-hacksgiving-demo\.mjs/);

  assert.equal(timeline.speeches.length, 3);
  for (let i = 1; i < timeline.speeches.length; i++) {
    assert.ok(
      timeline.speeches[i].startSec > timeline.speeches[i - 1].endSec + 0.5,
      'speech clips never overlap',
    );
  }
  assert.equal(timeline.khipuEvents.length, 1);
  assert.equal(timeline.pipEvents.length, 1);
  assert.ok(timeline.soundEvents.some(e => e.type === 'complete'), 'schedules settling completion drop');
  assert.equal(timeline.latencyCutCount, 1);
  assert.ok(timeline.totalSec > timeline.speeches[2].endSec + 4);
});

test('encodeStereoWav writes a valid 48kHz 16-bit stereo RIFF/WAVE header and samples', () => {
  const left = new Float32Array([0, 0.5, -0.5, 1]);
  const right = new Float32Array([0, -0.5, 0.5, -1]);
  const wav = encodeStereoWav(left, right, 48000);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt16LE(22), 2);
  assert.equal(wav.readUInt32LE(24), 48000);
  assert.equal(wav.length, 44 + 4 * 4);
});
