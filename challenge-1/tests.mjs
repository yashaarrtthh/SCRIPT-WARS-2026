/**
 * CadenceLock — Automated Unit Tests (node:test)
 * Run with: node --test challenge-1/tests.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_PASSPHRASE,
  DEFAULT_THRESHOLD,
  buildProfile,
  createSampleFromTimings,
  createSampleRecorder,
  finalizeSample,
  mean,
  parseProfileJSON,
  recordKeyDown,
  recordKeyUp,
  recordSecurityBlock,
  reevaluateVerdict,
  scoreSample,
  serializeProfile,
  stdDev,
  syncInputValue,
  validateProfile,
} from './engine.js';

function assertFiniteScoreResult(result) {
  assert.ok(Number.isFinite(result.score), `score should be finite, got ${result.score}`);
  assert.ok(Number.isFinite(result.dwellScore), `dwellScore should be finite, got ${result.dwellScore}`);
  assert.ok(Number.isFinite(result.flightScore), `flightScore should be finite, got ${result.flightScore}`);
  assert.ok(Number.isFinite(result.rhythmScore), `rhythmScore should be finite, got ${result.rhythmScore}`);
  assert.ok(result.score >= 0 && result.score <= 100, `score out of range: ${result.score}`);
  assert.ok(result.verdict === 'GRANTED' || result.verdict === 'DENIED');
  assert.ok(Array.isArray(result.details));
  assert.ok(Number.isFinite(result.metrics.dwellMAE));
  assert.ok(Number.isFinite(result.metrics.flightMAE));
  assert.ok(Number.isFinite(result.metrics.dwellMeanZ));
  assert.ok(Number.isFinite(result.metrics.flightMeanZ));
  assert.ok(Number.isFinite(result.metrics.rhythmMAE));
}

function makeThreeEnrollmentSamples(passphrase = 'cadence') {
  const s1 = createSampleFromTimings({
    text: passphrase,
    dwell: [80, 95, 70, 100, 85, 90, 75],
    flight: [120, 150, 110, 180, 130, 140],
  });
  const s2 = createSampleFromTimings({
    text: passphrase,
    dwell: [86, 91, 74, 104, 81, 94, 79],
    flight: [126, 144, 116, 174, 136, 146],
  });
  const s3 = createSampleFromTimings({
    text: passphrase,
    dwell: [83, 99, 68, 96, 89, 86, 71],
    flight: [114, 156, 104, 186, 124, 134],
  });
  return [s1, s2, s3];
}

test('stats helpers compute mean and stdDev safely', () => {
  assert.equal(mean([]), 0);
  assert.equal(stdDev([]), 0);
  assert.equal(stdDev([42]), 0);
  assert.equal(mean([10, 20, 30]), 20);
  const sd = stdDev([10, 20, 30]);
  assert.ok(Math.abs(sd - Math.sqrt(200 / 3)) < 1e-6);
});

test('buildProfile aggregates 3 samples accurately', () => {
  const samples = makeThreeEnrollmentSamples('cadence');
  const profile = buildProfile('cadence', samples);

  assert.equal(profile.passphrase, 'cadence');
  assert.equal(profile.length, 7);
  assert.equal(profile.sampleCount, 3);
  assert.equal(profile.dwell.mean.length, 7);
  assert.equal(profile.dwell.std.length, 7);
  assert.equal(profile.flight.mean.length, 6);
  assert.equal(profile.flight.std.length, 6);
  assert.equal(profile.flightUD.mean.length, 6);
  assert.equal(profile.rhythm.mean.length, 13);

  // Check exact first dwell mean: (80+86+83)/3 = 83
  assert.equal(profile.dwell.mean[0], 83);
  assert.ok(profile.dwell.std[0] > 2 && profile.dwell.std[0] < 3);

  // Check exact first flight mean: (120+126+114)/3 = 120
  assert.equal(profile.flight.mean[0], 120);
  assert.ok(profile.flight.std[0] > 4.5 && profile.flight.std[0] < 5.5);

  // Normalized rhythm mean vector should sum very close to 1.0
  const rhythmSum = profile.rhythm.mean.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(rhythmSum - 1.0) < 0.01, `expected rhythm sum ~1, got ${rhythmSum}`);

  // High consistency for tight enrollment
  assert.ok(profile.consistency > 80, `expected high consistency, got ${profile.consistency}`);
});

test('buildProfile throws on mismatched or empty sample inputs', () => {
  assert.throws(() => buildProfile('', []), /non-empty/);
  assert.throws(() => buildProfile('abc', []), /At least one/);
  const bad = createSampleFromTimings({ text: 'xyz', dwell: [80, 80, 80], flight: [120, 120] });
  assert.throws(() => buildProfile('abc', [bad]), /No enrollment samples match/);
});

test('identical sample to enrolled mean scores 100% GRANTED', () => {
  const profile = buildProfile('cadence', makeThreeEnrollmentSamples('cadence'));
  const identical = createSampleFromTimings({
    text: 'cadence',
    dwell: profile.dwell.mean,
    flight: profile.flight.mean,
  });

  const res = scoreSample(profile, identical, DEFAULT_THRESHOLD);
  assertFiniteScoreResult(res);
  assert.equal(res.score, 100);
  assert.equal(res.dwellScore, 100);
  assert.equal(res.flightScore, 100);
  assert.equal(res.rhythmScore, 100);
  assert.equal(res.textMatch, true);
  assert.equal(res.lengthMatch, true);
  assert.equal(res.verdict, 'GRANTED');
  assert.equal(res.details.length, 7);
});

test('mildly jittered sample passes default tolerance threshold', () => {
  const profile = buildProfile('cadence', makeThreeEnrollmentSamples('cadence'));
  const jittered = createSampleFromTimings({
    text: 'cadence',
    dwell: profile.dwell.mean.map((v, i) => v + (i % 2 === 0 ? 8 : -7)),
    flight: profile.flight.mean.map((v, i) => v + (i % 2 === 0 ? -12 : 10)),
  });

  const res = scoreSample(profile, jittered, DEFAULT_THRESHOLD);
  assertFiniteScoreResult(res);
  assert.ok(res.score >= DEFAULT_THRESHOLD, `expected jittered score >= ${DEFAULT_THRESHOLD}, got ${res.score}`);
  assert.equal(res.verdict, 'GRANTED');
});

test('impostor timing (significantly slower & different rhythm) is DENIED', () => {
  const profile = buildProfile('cadence', makeThreeEnrollmentSamples('cadence'));
  const impostor = createSampleFromTimings({
    text: 'cadence',
    dwell: [175, 210, 140, 220, 190, 185, 165],
    flight: [290, 340, 240, 410, 260, 320],
  });

  const res = scoreSample(profile, impostor, DEFAULT_THRESHOLD);
  assertFiniteScoreResult(res);
  assert.equal(res.textMatch, true);
  assert.equal(res.lengthMatch, true);
  assert.ok(res.score < 50, `expected impostor score < 50, got ${res.score}`);
  assert.equal(res.verdict, 'DENIED');
});

test('mismatched passphrase text with identical timings is strictly DENIED', () => {
  const profile = buildProfile('cadence', makeThreeEnrollmentSamples('cadence'));
  const wrongText = createSampleFromTimings({
    text: 'cadencX',
    dwell: profile.dwell.mean,
    flight: profile.flight.mean,
  });

  const res = scoreSample(profile, wrongText, 40);
  assertFiniteScoreResult(res);
  assert.equal(res.lengthMatch, true);
  assert.equal(res.textMatch, false);
  assert.ok(res.score <= 25, `expected strict penalty <= 25, got ${res.score}`);
  assert.equal(res.verdict, 'DENIED');
});

test('mismatched sample lengths (empty, shorter, longer) never produce NaN or crash', () => {
  const profile = buildProfile('cadence', makeThreeEnrollmentSamples('cadence'));

  const emptySample = createSampleFromTimings({ text: '', dwell: [], flight: [] });
  const emptyRes = scoreSample(profile, emptySample, DEFAULT_THRESHOLD);
  assertFiniteScoreResult(emptyRes);
  assert.equal(emptyRes.score, 0);
  assert.equal(emptyRes.lengthMatch, false);
  assert.equal(emptyRes.verdict, 'DENIED');

  const shorterSample = createSampleFromTimings({
    text: 'cad',
    dwell: [83, 95, 71],
    flight: [120, 150],
  });
  const shortRes = scoreSample(profile, shorterSample, DEFAULT_THRESHOLD);
  assertFiniteScoreResult(shortRes);
  assert.equal(shortRes.lengthMatch, false);
  assert.equal(shortRes.verdict, 'DENIED');

  const longerSample = createSampleFromTimings({
    text: 'cadence-extra',
    dwell: [83, 95, 71, 100, 85, 90, 75, 80, 80, 80, 80, 80, 80],
    flight: [120, 150, 110, 180, 130, 140, 120, 120, 120, 120, 120, 120],
  });
  const longRes = scoreSample(profile, longerSample, DEFAULT_THRESHOLD);
  assertFiniteScoreResult(longRes);
  assert.equal(longRes.lengthMatch, false);
  assert.equal(longRes.verdict, 'DENIED');

  // Null/malformed candidate & profile guards
  assertFiniteScoreResult(scoreSample(profile, null, DEFAULT_THRESHOLD));
  assertFiniteScoreResult(scoreSample(null, emptySample, DEFAULT_THRESHOLD));
});

test('zero-variance enrolled profile handles exact match, jitter, and outlier without NaN', () => {
  const identical = createSampleFromTimings({
    text: 'zero',
    dwell: [90, 90, 90, 90],
    flight: [130, 130, 130],
  });
  const profile = buildProfile('zero', [identical, identical, identical]);

  assert.deepEqual(profile.dwell.std, [0, 0, 0, 0]);
  assert.deepEqual(profile.flight.std, [0, 0, 0]);

  const exactRes = scoreSample(profile, identical, DEFAULT_THRESHOLD);
  assertFiniteScoreResult(exactRes);
  assert.equal(exactRes.score, 100);
  assert.equal(exactRes.verdict, 'GRANTED');

  const mildJitter = createSampleFromTimings({
    text: 'zero',
    dwell: [98, 84, 96, 85],
    flight: [140, 122, 138],
  });
  const jitterRes = scoreSample(profile, mildJitter, DEFAULT_THRESHOLD);
  assertFiniteScoreResult(jitterRes);
  assert.equal(jitterRes.verdict, 'GRANTED');

  const hugeOutlier = createSampleFromTimings({
    text: 'zero',
    dwell: [260, 260, 260, 260],
    flight: [360, 360, 360],
  });
  const outlierRes = scoreSample(profile, hugeOutlier, DEFAULT_THRESHOLD);
  assertFiniteScoreResult(outlierRes);
  assert.equal(outlierRes.verdict, 'DENIED');
});

test('repeat-key rejection ignores repeated keydown/keyup events and logs counter', () => {
  const rec = createSampleRecorder();
  recordKeyDown(rec, { key: 'a', code: 'KeyA', time: 100, repeat: false });
  const r1 = recordKeyDown(rec, { key: 'a', code: 'KeyA', time: 500, repeat: true });
  const r2 = recordKeyDown(rec, { key: 'a', code: 'KeyA', time: 550, repeat: true });
  const r3 = recordKeyUp(rec, { key: 'a', code: 'KeyA', time: 600, repeat: true });
  recordKeyUp(rec, { key: 'a', code: 'KeyA', time: 610, repeat: false });

  assert.equal(r1.accepted, false);
  assert.equal(r1.reason, 'repeat');
  assert.equal(r2.accepted, false);
  assert.equal(r3.accepted, false);
  assert.equal(rec.text, 'a');
  assert.equal(rec.events.length, 1);
  assert.equal(rec.diagnostics.repeatsIgnored, 3);
});

test('Backspace synchronization keeps buffer & timing arrays strictly aligned', () => {
  const rec = createSampleRecorder();

  // Type "abX"
  recordKeyDown(rec, { key: 'a', code: 'KeyA', time: 0, selectionStart: 0, selectionEnd: 0, currentValue: '' });
  recordKeyUp(rec, { key: 'a', code: 'KeyA', time: 80 });
  recordKeyDown(rec, { key: 'b', code: 'KeyB', time: 150, selectionStart: 1, selectionEnd: 1, currentValue: 'a' });
  recordKeyUp(rec, { key: 'b', code: 'KeyB', time: 230 });
  recordKeyDown(rec, { key: 'X', code: 'KeyX', time: 300, selectionStart: 2, selectionEnd: 2, currentValue: 'ab' });
  recordKeyUp(rec, { key: 'X', code: 'KeyX', time: 390 });

  // Tail backspace deletes "X"
  const bs = recordKeyDown(rec, {
    key: 'Backspace',
    code: 'Backspace',
    time: 480,
    selectionStart: 3,
    selectionEnd: 3,
    currentValue: 'abX',
  });
  assert.equal(bs.action, 'backspace');
  assert.equal(rec.text, 'ab');
  assert.equal(rec.events.length, 2);
  assert.equal(rec.diagnostics.backspacesHandled, 1);

  // Type "c" after backspace
  recordKeyDown(rec, { key: 'c', code: 'KeyC', time: 600, selectionStart: 2, selectionEnd: 2, currentValue: 'ab' });
  recordKeyUp(rec, { key: 'c', code: 'KeyC', time: 690 });

  const sample = finalizeSample(rec);
  assert.equal(sample.text, 'abc');
  assert.equal(sample.dwell.length, 3);
  assert.equal(sample.flight.length, 2);
  assert.equal(sample.flight[0], 150);
  assert.equal(sample.flight[1], 450); // down('c') 600 - down('b') 150

  // Mid-string backspace triggers safe reset to avoid desync
  const mid = recordKeyDown(rec, {
    key: 'Backspace',
    code: 'Backspace',
    time: 750,
    selectionStart: 1,
    selectionEnd: 1,
    currentValue: 'abc',
  });
  assert.equal(mid.action, 'reset');
  assert.equal(rec.text, '');
  assert.equal(rec.events.length, 0);
  assert.equal(rec.diagnostics.desyncResets, 1);

  // syncInputValue handles tail trim and divergence safely
  recordKeyDown(rec, { key: 'q', code: 'KeyQ', time: 1000 });
  recordKeyUp(rec, { key: 'q', code: 'KeyQ', time: 1070 });
  recordKeyDown(rec, { key: 'w', code: 'KeyW', time: 1150 });
  recordKeyUp(rec, { key: 'w', code: 'KeyW', time: 1230 });
  const trimRes = syncInputValue(rec, 'q');
  assert.equal(trimRes.action, 'tail-trim');
  assert.equal(rec.text, 'q');
  assert.equal(rec.events.length, 1);

  const divergeRes = syncInputValue(rec, 'autofilled-value');
  assert.equal(divergeRes.action, 'reset');
  assert.equal(rec.text, '');
  assert.equal(rec.events.length, 0);
  assert.equal(rec.diagnostics.desyncResets, 2);
});

test('fast rollover FIFO keyup preserves exact dwell intervals for repeated keys', () => {
  const rec = createSampleRecorder();
  recordKeyDown(rec, { key: 's', code: 'KeyS', time: 100 });
  recordKeyDown(rec, { key: 's', code: 'KeyS', time: 140 });
  recordKeyUp(rec, { key: 's', code: 'KeyS', time: 190 }); // closes first 's' (dwell 90)
  recordKeyUp(rec, { key: 's', code: 'KeyS', time: 260 }); // closes second 's' (dwell 120)

  const sample = finalizeSample(rec);
  assert.equal(sample.text, 'ss');
  assert.deepEqual(sample.dwell, [90, 120]);
  assert.deepEqual(sample.flight, [40]);
  assert.deepEqual(sample.flightUD, [-50]); // rollover overlap!
});

test('tolerance threshold deterministically toggles verdict via reevaluateVerdict', () => {
  const profile = buildProfile('cadence', makeThreeEnrollmentSamples('cadence'));
  const moderate = createSampleFromTimings({
    text: 'cadence',
    dwell: profile.dwell.mean.map((v) => v + 22),
    flight: profile.flight.mean.map((v) => v + 32),
  });

  const base = scoreSample(profile, moderate, 72);
  assertFiniteScoreResult(base);
  assert.ok(base.score > 45 && base.score < 95, `expected mid-range score, got ${base.score}`);

  const lenient = reevaluateVerdict(base, Math.max(40, Math.floor(base.score - 5)));
  const strict = reevaluateVerdict(base, Math.min(98, Math.ceil(base.score + 5)));
  assert.equal(lenient.verdict, 'GRANTED');
  assert.equal(strict.verdict, 'DENIED');

  // Text mismatch can NEVER be granted by lowering threshold
  const badText = scoreSample(
    profile,
    createSampleFromTimings({ text: 'WRONG!!', dwell: profile.dwell.mean, flight: profile.flight.mean }),
    40
  );
  assert.equal(reevaluateVerdict(badText, 40).verdict, 'DENIED');
});

test('security block counters increment for paste and drop events', () => {
  const rec = createSampleRecorder();
  recordSecurityBlock(rec, 'paste');
  recordSecurityBlock(rec, 'paste');
  recordSecurityBlock(rec, 'drop');
  assert.equal(rec.diagnostics.pastesBlocked, 2);
  assert.equal(rec.diagnostics.dropsBlocked, 1);
});

test('profile JSON serialization and validation round-trip cleanly and reject tampering', () => {
  const profile = buildProfile(DEFAULT_PASSPHRASE, [
    createSampleFromTimings({
      text: DEFAULT_PASSPHRASE,
      dwell: Array(DEFAULT_PASSPHRASE.length).fill(85),
      flight: Array(DEFAULT_PASSPHRASE.length - 1).fill(130),
    }),
    createSampleFromTimings({
      text: DEFAULT_PASSPHRASE,
      dwell: Array(DEFAULT_PASSPHRASE.length).fill(90),
      flight: Array(DEFAULT_PASSPHRASE.length - 1).fill(140),
    }),
    createSampleFromTimings({
      text: DEFAULT_PASSPHRASE,
      dwell: Array(DEFAULT_PASSPHRASE.length).fill(80),
      flight: Array(DEFAULT_PASSPHRASE.length - 1).fill(120),
    }),
  ]);

  const json = serializeProfile(profile);
  const parsed = parseProfileJSON(json);
  assert.equal(parsed.valid, true);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.profile.passphrase, DEFAULT_PASSPHRASE);

  // Reject bad JSON and tampered profiles
  assert.equal(parseProfileJSON('{bad json').valid, false);
  assert.equal(parseProfileJSON('').valid, false);

  const tampered = JSON.parse(json);
  tampered.dwell.std[0] = -5;
  assert.equal(validateProfile(tampered).valid, false);

  const wrongLen = JSON.parse(json);
  wrongLen.flight.mean.pop();
  assert.equal(validateProfile(wrongLen).valid, false);
});
