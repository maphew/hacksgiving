import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildAsciinemaCast,
  buildProductionTimeline,
  buildSrt,
  compressStepGaps,
  encodeStereoWav,
  formatSrtTime,
  redactSensitive,
} from './record_demo_lib.mjs';

test('redactSensitive strips API keys, tokens, and literal secrets', () => {
  const input = 'key=sk_1234567890abcdefghijklmno Bearer eyJhbGciOiJIUzI1NiJ9.abcdef ELEVENLABS_API_KEY=foo_secret_bar';
  const out = redactSensitive(input, ['my-custom-voice-secret-123']);
  assert.doesNotMatch(out, /sk_12345/);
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
    width: 100,
    height: 30,
    title: 'Test Cast',
    events: [
      { atSec: 0.5, text: '$ hello\n' },
      { atSec: 0.4, text: 'world\n' },
    ],
  });
  const lines = cast.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines[0].version, 2);
  assert.equal(lines[0].width, 100);
  assert.deepEqual(lines[1], [0.5, 'o', '$ hello\r\n']);
  assert.deepEqual(lines[2], [0.5, 'o', 'world\r\n']);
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

test('buildProductionTimeline prevents overlapping speech and schedules all sound layers + completion drop', () => {
  const timeline = buildProductionTimeline({
    workflowRunId: 'aaaa1111-2222-3333-4444-555566667777',
    previousRunId: '12c04fe9-ad6c-4961-853a-0584b524756f',
    inspectResult: { readmeSha: '820ca932cbbc69d50fc80fcd67e45ff34cd01d9b' },
    growResult: {
      readmeSha: '820ca932cbbc69d50fc80fcd67e45ff34cd01d9b',
      replaced: ['assets/Seeps%20Boggin%20in%20a%20wider%20swamp%20frame.png'],
      replacement: 'assets/seeps-boggin-portrait-02.png',
      beforeBrokenCount: 1,
      afterBrokenCount: 0,
      checkedCount: 9,
      diff: '--- a/README.md\n+++ b/README.md\n-old\n+new\n',
      bead: { id: 'seeps-fg0', status: 'open', title: 'Fix portrait', reused: true },
    },
    workflowSteps: [
      { rawSec: 0.1, name: 'wake-sprite', layer: 'slithering', stageLabel: 'Waking Sprite', line: '  ✓ wake-sprite\n' },
      { rawSec: 2.2, name: 'check-connectors', layer: 'branches', stageLabel: 'Checking Connector', line: '  ✓ check-connectors\n' },
      { rawSec: 15.0, name: 'read-readme', layer: 'dripping', stageLabel: 'Reading README', line: '  ✓ read-readme\n' },
      { rawSec: 17.5, name: 'inspect-readme', layer: 'leaves', stageLabel: 'Auditing README', line: '  ✓ inspect-readme\n' },
      { rawSec: 20.5, name: 'grow-fix', layer: 'growing', stageLabel: 'Growing fix', line: '  ✓ grow-fix\n' },
    ],
    narrationClips: [
      { id: 'open', text: 'Waking the Sprite.', mood: 'dry', audioPath: 'a.mp3', durationSec: 3.5 },
      { id: 'find', text: 'I found something worth growing.', mood: 'dry', audioPath: 'b.mp3', durationSec: 4.2 },
      { id: 'close', text: 'The bog remembers.', mood: 'delight', audioPath: 'c.mp3', durationSec: 3.1 },
    ],
  });

  assert.equal(timeline.speeches.length, 3);
  for (let i = 1; i < timeline.speeches.length; i++) {
    assert.ok(
      timeline.speeches[i].startSec > timeline.speeches[i - 1].endSec + 0.5,
      'speech clips never overlap',
    );
  }
  assert.ok(timeline.soundEvents.some(e => e.type === 'complete'), 'schedules settling completion drop');
  assert.equal(timeline.latencyCutCount, 1);
  assert.ok(timeline.totalSec > timeline.speeches[2].endSec + 3);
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
