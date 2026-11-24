import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCue } from './cue.mjs';

function fixture() {
  let stage;
  let water = false;
  let twigs = 0;
  let drops = 0;
  const pending = new Set();
  const cue = createCue({
    render: state => { stage = state; },
    sound: {
      startWater() { water = true; },
      silence() { water = false; },
      twig() { twigs++; },
      drop() { drops++; },
    },
    after(callback) { pending.add(callback); return callback; },
    clear(callback) { pending.delete(callback); },
  });
  return { cue, pending, state: () => ({ stage, water, twigs, drops }) };
}

test('the full visual sequence works without enabling sound', () => {
  const { cue, state } = fixture();
  assert.equal(state().stage, 'idle');
  cue.start();
  assert.equal(state().stage, 'reading');
  cue.advance();
  assert.equal(state().stage, 'planting');
  cue.complete();
  assert.deepEqual(state(), { stage: 'done', water: false, twigs: 0, drops: 0 });
});

test('with sound, repeated events do not repeat a twig or completion drop', () => {
  const { cue, pending, state } = fixture();
  cue.enable(true);
  cue.start();
  cue.start();
  assert.equal(pending.size, 1);
  assert.equal(state().water, true);
  cue.advance();
  cue.advance();
  cue.complete();
  cue.complete();
  assert.deepEqual(state(), { stage: 'done', water: false, twigs: 1, drops: 1 });
  assert.equal(pending.size, 0);
});

test('speech silences ambience and one-shots; it resumes only while busy', () => {
  const { cue, state } = fixture();
  cue.enable(true);
  cue.start();
  cue.speak(true);
  cue.advance();
  assert.deepEqual(state(), { stage: 'planting', water: false, twigs: 0, drops: 0 });
  cue.speak(false);
  assert.equal(state().water, true);
  cue.speak(true);
  cue.complete();
  cue.speak(false);
  assert.deepEqual(state(), { stage: 'done', water: false, twigs: 0, drops: 0 });
});

test('failure, cancellation and timeout all stop ambience without a drop', () => {
  const { cue, pending, state } = fixture();
  cue.enable(true);
  for (const [end, expected] of [[cue.fail, 'failed'], [cue.cancel, 'cancelled'], [() => [...pending][0](), 'timeout']]) {
    cue.start();
    assert.equal(state().water, true);
    end();
    assert.deepEqual(state(), { stage: expected, water: false, twigs: 0, drops: 0 });
    assert.equal(pending.size, 0);
  }
});

test('a stale timeout cannot stop a replay, and muting takes effect mid-run', () => {
  const { cue, pending, state } = fixture();
  cue.enable(true);
  cue.start();
  const [stale] = pending;
  cue.cancel();
  cue.start();
  stale();
  assert.deepEqual(state(), { stage: 'reading', water: true, twigs: 0, drops: 0 });
  cue.enable(false);
  assert.equal(state().water, false);
});
