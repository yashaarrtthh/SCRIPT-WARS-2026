/**
 * CadenceLock — Pure Keystroke Dynamics Engine
 * Zero DOM dependencies | Deterministic scoring | Safe against NaN & desync
 */

export const DEFAULT_PASSPHRASE = 'script wars 2026';
export const REQUIRED_ENROLLMENT_SAMPLES = 3;
export const DEFAULT_THRESHOLD = 72;
export const MIN_THRESHOLD = 40;
export const MAX_THRESHOLD = 98;
export const PROFILE_SCHEMA_VERSION = 1;
export const ALGORITHM_ID = 'cadencelock-v1';

// Statistical floors ensure zero-variance profiles behave smoothly without NaN/Infinity
const DWELL_SIGMA_MIN_MS = 18;
const DWELL_SIGMA_REL = 0.16;
const DWELL_MAE_FLOOR_MS = 55;

const FLIGHT_SIGMA_MIN_MS = 28;
const FLIGHT_SIGMA_REL = 0.18;
const FLIGHT_MAE_FLOOR_MS = 85;

const RHYTHM_SIGMA_MIN = 0.025;
const RHYTHM_MAE_FLOOR = 0.035;

const KERNEL_SCALE = 1.9;
const MAX_REASONABLE_MS = 5000;
const FALLBACK_DWELL_MS = 90;

/**
 * Clamp a numeric value safely into [min, max].
 */
export function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/**
 * Coerce a value to a finite number with fallback.
 */
export function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Round to fixed decimal places safely.
 */
export function round(value, decimals = 1) {
  const factor = 10 ** decimals;
  return Math.round(safeNumber(value, 0) * factor) / factor;
}

/**
 * Arithmetic mean returning 0 for empty or non-numeric arrays.
 */
export function mean(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = Number(values[i]);
    if (Number.isFinite(v)) {
      sum += v;
      count += 1;
    }
  }
  return count === 0 ? 0 : sum / count;
}

/**
 * Population standard deviation returning 0 for empty or length-1 arrays.
 */
export function stdDev(values, precomputedMean = undefined) {
  if (!Array.isArray(values) || values.length <= 1) return 0;
  const mu = precomputedMean === undefined ? mean(values) : safeNumber(precomputedMean, 0);
  let sumSq = 0;
  let count = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = Number(values[i]);
    if (Number.isFinite(v)) {
      const d = v - mu;
      sumSq += d * d;
      count += 1;
    }
  }
  return count <= 1 ? 0 : Math.sqrt(sumSq / count);
}

/**
 * Median of numeric array returning 0 for empty input.
 */
export function median(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const clean = values.map((v) => Number(v)).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return 0;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 0 ? (clean[mid - 1] + clean[mid]) / 2 : clean[mid];
}

/**
 * Normalize a non-negative timing vector to sum to 1 (duration-invariant rhythm profile).
 */
export function normalizeVector(values) {
  if (!Array.isArray(values) || values.length === 0) return [];
  const clean = values.map((v) => Math.max(0, safeNumber(v, 0)));
  const total = clean.reduce((acc, v) => acc + v, 0);
  if (total <= 0) {
    return clean.map(() => 0);
  }
  return clean.map((v) => v / total);
}

/**
 * Create a clean diagnostic counters object.
 */
export function createDiagnostics() {
  return {
    repeatsIgnored: 0,
    pastesBlocked: 0,
    dropsBlocked: 0,
    backspacesHandled: 0,
    desyncResets: 0,
    nonCharIgnored: 0,
  };
}

/**
 * Create a stateful keystroke sample recorder whose events array
 * stays strictly aligned with its character buffer (`events.length === text.length`).
 */
export function createSampleRecorder() {
  return {
    text: '',
    events: [],
    pendingByCode: Object.create(null),
    diagnostics: createDiagnostics(),
    lastDownTime: null,
    lastUpTime: null,
    lastDwell: null,
    lastFlight: null,
  };
}

/**
 * Clear the active typing buffer & timing events while optionally preserving diagnostics.
 */
export function resetRecorder(recorder, preserveDiagnostics = true) {
  recorder.text = '';
  recorder.events = [];
  recorder.pendingByCode = Object.create(null);
  recorder.lastDownTime = null;
  recorder.lastUpTime = null;
  recorder.lastDwell = null;
  recorder.lastFlight = null;
  if (!preserveDiagnostics) {
    recorder.diagnostics = createDiagnostics();
  }
  return recorder;
}

/**
 * Remove the last pending index reference pointing at `targetIndex` for a given key code.
 */
function removePendingIndex(pendingByCode, targetIndex) {
  for (const code of Object.keys(pendingByCode)) {
    const queue = pendingByCode[code];
    const pos = queue.indexOf(targetIndex);
    if (pos !== -1) {
      queue.splice(pos, 1);
      if (queue.length === 0) {
        delete pendingByCode[code];
      }
    }
  }
}

/**
 * Safely pop the last recorded character & timing event (tail Backspace).
 */
export function applyTailBackspace(recorder) {
  if (recorder.events.length === 0) {
    return { removed: false, index: -1 };
  }
  const removedIndex = recorder.events.length - 1;
  recorder.events.pop();
  recorder.text = recorder.text.slice(0, removedIndex);
  removePendingIndex(recorder.pendingByCode, removedIndex);
  recorder.diagnostics.backspacesHandled += 1;

  if (recorder.events.length > 0) {
    const tail = recorder.events[recorder.events.length - 1];
    recorder.lastDownTime = tail.downTime;
    recorder.lastUpTime = tail.upTime;
    recorder.lastDwell = tail.dwell;
    if (recorder.events.length > 1) {
      const prev = recorder.events[recorder.events.length - 2];
      recorder.lastFlight = Math.max(0, tail.downTime - prev.downTime);
    } else {
      recorder.lastFlight = null;
    }
  } else {
    recorder.lastDownTime = null;
    recorder.lastUpTime = null;
    recorder.lastDwell = null;
    recorder.lastFlight = null;
  }

  return { removed: true, index: removedIndex };
}

/**
 * Handle a keydown event strictly enforcing repeat rejection, modifier filtering,
 * Backspace alignment, and safe mid-string edit resets.
 */
export function recordKeyDown(recorder, evt) {
  const {
    key = '',
    code = '',
    time = 0,
    repeat = false,
    ctrlKey = false,
    metaKey = false,
    altKey = false,
    selectionStart,
    selectionEnd,
    currentValue,
  } = evt || {};

  if (repeat === true) {
    recorder.diagnostics.repeatsIgnored += 1;
    return { accepted: false, action: 'ignore', reason: 'repeat' };
  }

  // Allow Enter / Tab to propagate as control signals without recording characters
  if (key === 'Enter' || key === 'Tab' || key === 'Escape') {
    return { accepted: false, action: 'control', reason: key.toLowerCase() };
  }

  // Ignore modifier shortcuts (Ctrl+V, Cmd+A, etc.)
  if (ctrlKey || metaKey || altKey) {
    recorder.diagnostics.nonCharIgnored += 1;
    return { accepted: false, action: 'ignore', reason: 'modifier' };
  }

  const hasSelectionBounds =
    typeof selectionStart === 'number' &&
    typeof selectionEnd === 'number' &&
    typeof currentValue === 'string';

  if (key === 'Backspace') {
    if (
      hasSelectionBounds &&
      (selectionStart !== selectionEnd || selectionStart !== currentValue.length)
    ) {
      resetRecorder(recorder, true);
      recorder.diagnostics.desyncResets += 1;
      return { accepted: false, action: 'reset', reason: 'mid-string-backspace' };
    }
    const res = applyTailBackspace(recorder);
    return { accepted: res.removed, action: 'backspace', removedIndex: res.index };
  }

  if (key === 'Delete') {
    if (
      hasSelectionBounds &&
      (selectionStart !== selectionEnd || selectionStart < currentValue.length)
    ) {
      resetRecorder(recorder, true);
      recorder.diagnostics.desyncResets += 1;
      return { accepted: false, action: 'reset', reason: 'delete-edit' };
    }
    return { accepted: false, action: 'ignore', reason: 'delete-noop' };
  }

  // Printable single character
  if (typeof key === 'string' && key.length === 1) {
    if (
      hasSelectionBounds &&
      (selectionStart !== selectionEnd || selectionStart !== currentValue.length)
    ) {
      resetRecorder(recorder, true);
      recorder.diagnostics.desyncResets += 1;
      return { accepted: false, action: 'reset', reason: 'mid-string-insert' };
    }

    const downTime = safeNumber(time, 0);
    const keyCode = code || key;
    const index = recorder.events.length;
    const prevDown = index > 0 ? recorder.events[index - 1].downTime : null;
    const flight = prevDown !== null ? clamp(downTime - prevDown, 0, MAX_REASONABLE_MS) : null;

    recorder.events.push({
      key,
      code: keyCode,
      index,
      downTime,
      upTime: null,
      dwell: null,
    });
    recorder.text += key;

    if (!recorder.pendingByCode[keyCode]) {
      recorder.pendingByCode[keyCode] = [];
    }
    recorder.pendingByCode[keyCode].push(index);

    recorder.lastDownTime = downTime;
    recorder.lastFlight = flight;

    return { accepted: true, action: 'char', index, key, flight };
  }

  recorder.diagnostics.nonCharIgnored += 1;
  return { accepted: false, action: 'ignore', reason: 'non-printable' };
}

/**
 * Handle a keyup event strictly ignoring repeats and matching pending key FIFO queues
 * so overlapping rollover presses stay aligned.
 */
export function recordKeyUp(recorder, evt) {
  const { key = '', code = '', time = 0, repeat = false } = evt || {};

  if (repeat === true) {
    recorder.diagnostics.repeatsIgnored += 1;
    return { accepted: false, action: 'ignore', reason: 'repeat' };
  }

  const keyCode = code || key;
  const queue = recorder.pendingByCode[keyCode];
  if (!queue || queue.length === 0) {
    return { accepted: false, action: 'ignore', reason: 'unmatched-keyup' };
  }

  const index = queue.shift();
  if (queue.length === 0) {
    delete recorder.pendingByCode[keyCode];
  }

  if (index < 0 || index >= recorder.events.length) {
    return { accepted: false, action: 'ignore', reason: 'stale-index' };
  }

  const upTime = safeNumber(time, 0);
  const ev = recorder.events[index];
  ev.upTime = Math.max(ev.downTime, upTime);
  ev.dwell = clamp(ev.upTime - ev.downTime, 0, MAX_REASONABLE_MS);

  recorder.lastUpTime = ev.upTime;
  recorder.lastDwell = ev.dwell;

  return { accepted: true, action: 'keyup', index, dwell: ev.dwell };
}

/**
 * Reconcile recorder buffer against the actual DOM input value to guarantee
 * `recorder.events.length === recorder.text.length` even after IME or autofill events.
 */
export function syncInputValue(recorder, actualValue) {
  const value = typeof actualValue === 'string' ? actualValue : '';
  if (value === recorder.text) {
    return { synced: true, action: 'none' };
  }

  // Handle pure tail deletion (e.g., mobile/OS backspace that bypassed keydown)
  if (recorder.text.startsWith(value) && value.length < recorder.text.length) {
    const diff = recorder.text.length - value.length;
    for (let i = 0; i < diff; i += 1) {
      applyTailBackspace(recorder);
    }
    return { synced: true, action: 'tail-trim', removed: diff };
  }

  // Otherwise buffer diverged (selection replace, autofill, IME commit) — safe reset
  resetRecorder(recorder, true);
  recorder.diagnostics.desyncResets += 1;
  return { synced: false, action: 'reset' };
}

/**
 * Record blocked paste / drop security events.
 */
export function recordSecurityBlock(recorder, kind) {
  if (kind === 'paste') {
    recorder.diagnostics.pastesBlocked += 1;
  } else if (kind === 'drop') {
    recorder.diagnostics.dropsBlocked += 1;
  }
}

/**
 * Finalize a recorded sample into clean, aligned timing vectors with zero nulls/NaNs.
 */
export function finalizeSample(recorder, fallbackEndTime = null) {
  const events = recorder.events;
  const n = events.length;

  // Estimate fallback dwell from already-completed keyups in this sample
  const completedDwells = events
    .map((e) => e.dwell)
    .filter((d) => typeof d === 'number' && Number.isFinite(d) && d >= 0);
  const sampleFallbackDwell =
    completedDwells.length > 0 ? clamp(median(completedDwells), 10, 400) : FALLBACK_DWELL_MS;

  const dwell = [];
  const resolvedUp = [];

  for (let i = 0; i < n; i += 1) {
    const ev = events[i];
    if (typeof ev.dwell === 'number' && Number.isFinite(ev.dwell)) {
      const d = clamp(ev.dwell, 0, MAX_REASONABLE_MS);
      dwell.push(round(d, 2));
      resolvedUp.push(ev.downTime + d);
    } else if (typeof fallbackEndTime === 'number' && Number.isFinite(fallbackEndTime)) {
      const raw = clamp(fallbackEndTime - ev.downTime, 0, 600);
      const d = raw > 0 ? raw : sampleFallbackDwell;
      dwell.push(round(d, 2));
      resolvedUp.push(ev.downTime + d);
    } else {
      dwell.push(round(sampleFallbackDwell, 2));
      resolvedUp.push(ev.downTime + sampleFallbackDwell);
    }
  }

  const flight = [];
  const flightUD = [];
  for (let i = 0; i < n - 1; i += 1) {
    const dd = clamp(events[i + 1].downTime - events[i].downTime, 0, MAX_REASONABLE_MS);
    const ud = clamp(events[i + 1].downTime - resolvedUp[i], -MAX_REASONABLE_MS, MAX_REASONABLE_MS);
    flight.push(round(dd, 2));
    flightUD.push(round(ud, 2));
  }

  let totalDuration = 0;
  if (n === 1) {
    totalDuration = dwell[0];
  } else if (n >= 2) {
    const lastEnd = Math.max(...resolvedUp);
    totalDuration = clamp(lastEnd - events[0].downTime, 0, MAX_REASONABLE_MS * n);
  }

  const rhythm = normalizeVector([...dwell, ...flight]);

  return {
    text: recorder.text,
    length: n,
    dwell,
    flight,
    flightUD,
    rhythm,
    totalDuration: round(totalDuration, 2),
    recordedAt: new Date().toISOString(),
    diagnostics: { ...recorder.diagnostics },
  };
}

/**
 * Helper to construct a normalized sample directly from raw timing arrays (useful for tests & imports).
 */
export function createSampleFromTimings({
  text = '',
  dwell = [],
  flight = undefined,
  flightDD = undefined,
  flightUD = undefined,
  totalDuration = undefined,
  recordedAt = undefined,
} = {}) {
  const safeText = typeof text === 'string' ? text : '';
  const cleanDwell = Array.isArray(dwell)
    ? dwell.map((v) => round(clamp(safeNumber(v, 0), 0, MAX_REASONABLE_MS), 2))
    : [];
  const srcFlight = Array.isArray(flight) ? flight : Array.isArray(flightDD) ? flightDD : [];
  const cleanFlight = srcFlight.map((v) => round(clamp(safeNumber(v, 0), 0, MAX_REASONABLE_MS), 2));
  const cleanFlightUD = Array.isArray(flightUD)
    ? flightUD.map((v) => round(clamp(safeNumber(v, 0), -MAX_REASONABLE_MS, MAX_REASONABLE_MS), 2))
    : cleanFlight.map((dd, i) => round(dd - (cleanDwell[i] ?? 0), 2));

  const computedTotal =
    typeof totalDuration === 'number' && Number.isFinite(totalDuration)
      ? Math.max(0, totalDuration)
      : cleanFlight.reduce((a, b) => a + b, 0) +
        (cleanDwell.length > 0 ? cleanDwell[cleanDwell.length - 1] : 0);

  return {
    text: safeText,
    length: safeText.length,
    dwell: cleanDwell,
    flight: cleanFlight,
    flightUD: cleanFlightUD,
    rhythm: normalizeVector([...cleanDwell, ...cleanFlight]),
    totalDuration: round(computedTotal, 2),
    recordedAt: recordedAt || new Date().toISOString(),
    diagnostics: createDiagnostics(),
  };
}

/**
 * Aggregate enrollment samples into a statistical rhythm profile.
 * Requires matching passphrase and at least 1 valid sample (3 recommended).
 */
export function buildProfile(passphrase, samples, options = {}) {
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new Error('Passphrase must be a non-empty string.');
  }
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Error('At least one enrollment sample is required.');
  }

  const expectedLen = passphrase.length;
  const matching = samples.filter(
    (s) =>
      s &&
      typeof s.text === 'string' &&
      s.text === passphrase &&
      Array.isArray(s.dwell) &&
      s.dwell.length === expectedLen &&
      Array.isArray(s.flight) &&
      s.flight.length === Math.max(0, expectedLen - 1)
  );

  if (matching.length === 0) {
    throw new Error('No enrollment samples match the target passphrase and expected length.');
  }

  const dwellMean = [];
  const dwellStd = [];
  for (let i = 0; i < expectedLen; i += 1) {
    const col = matching.map((s) => Math.max(0, safeNumber(s.dwell[i], 0)));
    const mu = mean(col);
    dwellMean.push(round(mu, 2));
    dwellStd.push(round(stdDev(col, mu), 2));
  }

  const flightLen = Math.max(0, expectedLen - 1);
  const flightMean = [];
  const flightStd = [];
  const flightUDMean = [];
  const flightUDStd = [];
  for (let i = 0; i < flightLen; i += 1) {
    const colDD = matching.map((s) => Math.max(0, safeNumber(s.flight[i], 0)));
    const muDD = mean(colDD);
    flightMean.push(round(muDD, 2));
    flightStd.push(round(stdDev(colDD, muDD), 2));

    const colUD = matching.map((s) =>
      Array.isArray(s.flightUD) && i < s.flightUD.length
        ? safeNumber(s.flightUD[i], 0)
        : safeNumber(s.flight[i], 0) - safeNumber(s.dwell[i], 0)
    );
    const muUD = mean(colUD);
    flightUDMean.push(round(muUD, 2));
    flightUDStd.push(round(stdDev(colUD, muUD), 2));
  }

  const rhythmVectors = matching.map((s) =>
    normalizeVector([
      ...s.dwell.map((v) => Math.max(0, safeNumber(v, 0))),
      ...s.flight.map((v) => Math.max(0, safeNumber(v, 0))),
    ])
  );
  const rhythmLen = expectedLen + flightLen;
  const rhythmMean = [];
  const rhythmStd = [];
  for (let i = 0; i < rhythmLen; i += 1) {
    const col = rhythmVectors.map((rv) => safeNumber(rv[i], 0));
    const mu = mean(col);
    rhythmMean.push(round(mu, 5));
    rhythmStd.push(round(stdDev(col, mu), 5));
  }

  const durations = matching.map((s) => {
    if (typeof s.totalDuration === 'number' && Number.isFinite(s.totalDuration)) {
      return Math.max(0, s.totalDuration);
    }
    return (
      s.flight.reduce((a, b) => a + Math.max(0, safeNumber(b, 0)), 0) +
      Math.max(0, safeNumber(s.dwell[s.dwell.length - 1], 0))
    );
  });
  const totalMean = mean(durations);
  const totalStd = stdDev(durations, totalMean);

  // Measure enrollment tightness (consistency 0..100 based on avg coefficient of variation)
  const cvValues = [];
  for (let i = 0; i < expectedLen; i += 1) {
    if (dwellMean[i] > 1) cvValues.push(dwellStd[i] / dwellMean[i]);
  }
  for (let i = 0; i < flightLen; i += 1) {
    if (flightMean[i] > 1) cvValues.push(flightStd[i] / flightMean[i]);
  }
  const avgCv = cvValues.length > 0 ? mean(cvValues) : 0;
  const consistency = round(clamp(100 * Math.exp(-avgCv * 1.4), 0, 100), 1);

  return {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    algorithm: ALGORITHM_ID,
    passphrase,
    length: expectedLen,
    sampleCount: matching.length,
    createdAt: options.createdAt || new Date().toISOString(),
    dwell: { mean: dwellMean, std: dwellStd },
    flight: { mean: flightMean, std: flightStd },
    flightUD: { mean: flightUDMean, std: flightUDStd },
    rhythm: { mean: rhythmMean, std: rhythmStd },
    totalDuration: { mean: round(totalMean, 2), std: round(totalStd, 2) },
    consistency,
  };
}

/**
 * Smooth, bounded similarity kernel in [0, 100].
 */
function similarityFromDistance(distance) {
  const d = Math.max(0, safeNumber(distance, 0));
  return 100 * Math.exp(-0.5 * (d / KERNEL_SCALE) ** 2);
}

/**
 * Evaluate a single element against enrolled (mean, std) with zero-variance & NaN safety.
 */
function scoreElement(candidateVal, meanVal, stdVal, sigmaMin, sigmaRel, maeFloor) {
  const cand = safeNumber(candidateVal, 0);
  const mu = safeNumber(meanVal, 0);
  const sd = Math.max(0, safeNumber(stdVal, 0));
  const absDiff = Math.abs(cand - mu);
  const sigmaEff = Math.max(sd, sigmaMin, Math.abs(mu) * sigmaRel);
  const zScore = absDiff / sigmaEff;
  const relDiff = absDiff / Math.max(Math.abs(mu), maeFloor);
  const effDist = 0.65 * zScore + 0.35 * (relDiff / 0.28);
  const similarity = similarityFromDistance(effDist);

  return {
    absDiff: round(absDiff, 2),
    zScore: round(zScore, 2),
    similarity: round(clamp(similarity, 0, 100), 1),
    sigmaEff: round(sigmaEff, 2),
  };
}

/**
 * Re-evaluate verdict deterministically when tolerance threshold changes.
 */
export function reevaluateVerdict(result, threshold) {
  if (!result || typeof result !== 'object') {
    return null;
  }
  const safeThreshold = round(clamp(safeNumber(threshold, DEFAULT_THRESHOLD), MIN_THRESHOLD, MAX_THRESHOLD), 1);
  const score = round(clamp(safeNumber(result.score, 0), 0, 100), 1);
  const textMatch = Boolean(result.textMatch);
  const lengthMatch = Boolean(result.lengthMatch);
  const granted = textMatch && lengthMatch && score >= safeThreshold;

  let reason = result.reason;
  if (!lengthMatch) {
    reason = result.reason || 'Input length does not match enrolled passphrase.';
  } else if (!textMatch) {
    reason = 'Passphrase characters do not match enrolled profile.';
  } else if (granted) {
    reason = `Cadence match ${score.toFixed(1)}% meets threshold ${safeThreshold.toFixed(1)}%.`;
  } else {
    reason = `Cadence match ${score.toFixed(1)}% is below threshold ${safeThreshold.toFixed(1)}%.`;
  }

  return {
    ...result,
    score,
    threshold: safeThreshold,
    verdict: granted ? 'GRANTED' : 'DENIED',
    reason,
  };
}

/**
 * Deterministic biometric similarity scorer.
 * ALWAYS returns finite numeric fields (never NaN/Infinity) for any candidate input.
 */
export function scoreSample(profile, candidate, threshold = DEFAULT_THRESHOLD) {
  const safeThreshold = round(clamp(safeNumber(threshold, DEFAULT_THRESHOLD), MIN_THRESHOLD, MAX_THRESHOLD), 1);

  if (!profile || typeof profile !== 'object' || typeof profile.passphrase !== 'string') {
    return {
      score: 0,
      verdict: 'DENIED',
      threshold: safeThreshold,
      dwellScore: 0,
      flightScore: 0,
      rhythmScore: 0,
      totalDurationMs: 0,
      enrolledDurationMs: 0,
      textMatch: false,
      lengthMatch: false,
      reason: 'No valid enrolled profile available.',
      details: [],
      metrics: { dwellMAE: 0, flightMAE: 0, dwellMeanZ: 0, flightMeanZ: 0, rhythmMAE: 0 },
      evaluatedAt: new Date().toISOString(),
    };
  }

  const enrolledPass = profile.passphrase;
  const enrolledLen = enrolledPass.length;
  const candText = candidate && typeof candidate.text === 'string' ? candidate.text : '';
  const candDwell = candidate && Array.isArray(candidate.dwell) ? candidate.dwell : [];
  const candFlight = candidate && Array.isArray(candidate.flight) ? candidate.flight : [];
  const candLen = Math.max(candText.length, candDwell.length);

  const enrolledDurationMs = round(safeNumber(profile.totalDuration?.mean, 0), 1);
  const totalDurationMs = round(
    safeNumber(
      candidate?.totalDuration,
      candFlight.reduce((a, b) => a + Math.max(0, safeNumber(b, 0)), 0) +
        (candDwell.length > 0 ? Math.max(0, safeNumber(candDwell[candDwell.length - 1], 0)) : 0)
    ),
    1
  );

  // Empty candidate guard
  if (candText.length === 0 && candDwell.length === 0) {
    return {
      score: 0,
      verdict: 'DENIED',
      threshold: safeThreshold,
      dwellScore: 0,
      flightScore: 0,
      rhythmScore: 0,
      totalDurationMs: 0,
      enrolledDurationMs,
      textMatch: false,
      lengthMatch: false,
      reason: 'Empty verification sample rejected.',
      details: [],
      metrics: { dwellMAE: 0, flightMAE: 0, dwellMeanZ: 0, flightMeanZ: 0, rhythmMAE: 0 },
      evaluatedAt: new Date().toISOString(),
    };
  }

  const lengthMatch =
    candText.length === enrolledLen &&
    candDwell.length === enrolledLen &&
    candFlight.length === Math.max(0, enrolledLen - 1);
  const textMatch = candText === enrolledPass;

  const pDwellMean = Array.isArray(profile.dwell?.mean) ? profile.dwell.mean : [];
  const pDwellStd = Array.isArray(profile.dwell?.std) ? profile.dwell.std : [];
  const pFlightMean = Array.isArray(profile.flight?.mean) ? profile.flight.mean : [];
  const pFlightStd = Array.isArray(profile.flight?.std) ? profile.flight.std : [];
  const pRhythmMean = Array.isArray(profile.rhythm?.mean) ? profile.rhythm.mean : [];
  const pRhythmStd = Array.isArray(profile.rhythm?.std) ? profile.rhythm.std : [];

  const dwellOverlap = Math.min(enrolledLen, candDwell.length, pDwellMean.length);
  const flightOverlap = Math.min(Math.max(0, enrolledLen - 1), candFlight.length, pFlightMean.length);

  const dwellSims = [];
  const dwellAbsErrs = [];
  const dwellZs = [];
  const flightSims = [];
  const flightAbsErrs = [];
  const flightZs = [];
  const details = [];

  for (let i = 0; i < enrolledLen; i += 1) {
    const hasCandDwell = i < candDwell.length;
    const dMu = safeNumber(pDwellMean[i], 0);
    const dSd = safeNumber(pDwellStd[i], 0);
    const dCand = hasCandDwell ? Math.max(0, safeNumber(candDwell[i], 0)) : null;

    let dEval = null;
    if (hasCandDwell && i < pDwellMean.length) {
      dEval = scoreElement(dCand, dMu, dSd, DWELL_SIGMA_MIN_MS, DWELL_SIGMA_REL, DWELL_MAE_FLOOR_MS);
      dwellSims.push(dEval.similarity);
      dwellAbsErrs.push(dEval.absDiff);
      dwellZs.push(dEval.zScore);
    }

    let fEntry = null;
    if (i < enrolledLen - 1) {
      const hasCandFlight = i < candFlight.length;
      const fMu = safeNumber(pFlightMean[i], 0);
      const fSd = safeNumber(pFlightStd[i], 0);
      const fCand = hasCandFlight ? Math.max(0, safeNumber(candFlight[i], 0)) : null;
      let fEval = null;
      if (hasCandFlight && i < pFlightMean.length) {
        fEval = scoreElement(fCand, fMu, fSd, FLIGHT_SIGMA_MIN_MS, FLIGHT_SIGMA_REL, FLIGHT_MAE_FLOOR_MS);
        flightSims.push(fEval.similarity);
        flightAbsErrs.push(fEval.absDiff);
        flightZs.push(fEval.zScore);
      }
      fEntry = {
        pair: `${enrolledPass[i]}→${enrolledPass[i + 1]}`,
        candidate: fCand !== null ? round(fCand, 1) : null,
        mean: round(fMu, 1),
        std: round(fSd, 1),
        zScore: fEval ? fEval.zScore : null,
        similarity: fEval ? fEval.similarity : 0,
        delta: fCand !== null ? round(fCand - fMu, 1) : null,
      };
    }

    details.push({
      index: i,
      char: enrolledPass[i],
      expectedChar: enrolledPass[i],
      typedChar: i < candText.length ? candText[i] : '',
      charMatch: i < candText.length && candText[i] === enrolledPass[i],
      dwell: {
        candidate: dCand !== null ? round(dCand, 1) : null,
        mean: round(dMu, 1),
        std: round(dSd, 1),
        zScore: dEval ? dEval.zScore : null,
        similarity: dEval ? dEval.similarity : 0,
        delta: dCand !== null ? round(dCand - dMu, 1) : null,
      },
      flight: fEntry,
    });
  }

  let dwellScore = dwellOverlap > 0 ? mean(dwellSims) : 0;
  let flightScore = enrolledLen <= 1 ? dwellScore : flightOverlap > 0 ? mean(flightSims) : 0;

  // Normalized rhythm shape comparison (handles proportional typing speed changes gracefully)
  let rhythmScore = 0;
  let rhythmMAE = 0;
  if (lengthMatch && pRhythmMean.length === enrolledLen + Math.max(0, enrolledLen - 1)) {
    const candRhythm = normalizeVector([
      ...candDwell.map((v) => Math.max(0, safeNumber(v, 0))),
      ...candFlight.map((v) => Math.max(0, safeNumber(v, 0))),
    ]);
    const rSims = [];
    const rErrs = [];
    for (let i = 0; i < candRhythm.length; i += 1) {
      const rEval = scoreElement(
        candRhythm[i],
        pRhythmMean[i],
        pRhythmStd[i] ?? 0,
        RHYTHM_SIGMA_MIN,
        0.15,
        RHYTHM_MAE_FLOOR
      );
      rSims.push(rEval.similarity);
      rErrs.push(rEval.absDiff);
    }
    rhythmScore = mean(rSims);
    rhythmMAE = mean(rErrs);
  } else {
    rhythmScore = lengthMatch ? 0 : Math.min(dwellScore, flightScore) * 0.5;
    rhythmMAE = 0;
  }

  // Blend dwell, flight, and rhythm
  let composite = 0.38 * dwellScore + 0.42 * flightScore + 0.20 * rhythmScore;

  // Apply strict penalties for length / text mismatch
  let reason = '';
  if (!lengthMatch) {
    const maxLen = Math.max(enrolledLen, candLen, 1);
    const minLen = Math.min(enrolledLen, candLen);
    const ratio = minLen / maxLen;
    composite *= ratio * 0.45;
    dwellScore *= ratio;
    flightScore *= ratio;
    rhythmScore *= ratio;
    reason = `Length mismatch: expected ${enrolledLen} chars, received ${candText.length} chars (timings: ${candDwell.length}).`;
  } else if (!textMatch) {
    const matchingChars = details.filter((d) => d.charMatch).length;
    const charRatio = matchingChars / Math.max(enrolledLen, 1);
    composite *= 0.2 * charRatio;
    reason = 'Passphrase characters do not match enrolled profile.';
  }

  const finalScore = round(clamp(composite, 0, 100), 1);
  dwellScore = round(clamp(dwellScore, 0, 100), 1);
  flightScore = round(clamp(flightScore, 0, 100), 1);
  rhythmScore = round(clamp(rhythmScore, 0, 100), 1);

  const granted = textMatch && lengthMatch && finalScore >= safeThreshold;
  if (lengthMatch && textMatch) {
    reason = granted
      ? `Cadence match ${finalScore.toFixed(1)}% meets threshold ${safeThreshold.toFixed(1)}%.`
      : `Cadence match ${finalScore.toFixed(1)}% is below threshold ${safeThreshold.toFixed(1)}%.`;
  }

  return {
    score: finalScore,
    verdict: granted ? 'GRANTED' : 'DENIED',
    threshold: safeThreshold,
    dwellScore,
    flightScore,
    rhythmScore,
    totalDurationMs,
    enrolledDurationMs,
    textMatch,
    lengthMatch,
    reason,
    details,
    metrics: {
      dwellMAE: round(mean(dwellAbsErrs), 1),
      flightMAE: round(mean(flightAbsErrs), 1),
      dwellMeanZ: round(mean(dwellZs), 2),
      flightMeanZ: round(mean(flightZs), 2),
      rhythmMAE: round(rhythmMAE, 4),
    },
    evaluatedAt: new Date().toISOString(),
  };
}

/**
 * Validate a decoded JSON profile object strictly.
 */
export function validateProfile(obj) {
  const errors = [];
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { valid: false, errors: ['Profile must be a JSON object.'], profile: null };
  }

  if (obj.schemaVersion !== PROFILE_SCHEMA_VERSION) {
    errors.push(`Unsupported schemaVersion (expected ${PROFILE_SCHEMA_VERSION}).`);
  }
  if (typeof obj.passphrase !== 'string' || obj.passphrase.length === 0) {
    errors.push('passphrase must be a non-empty string.');
  }

  const len = typeof obj.passphrase === 'string' ? obj.passphrase.length : -1;
  if (obj.length !== len) {
    errors.push('length does not match passphrase length.');
  }
  if (!Number.isInteger(obj.sampleCount) || obj.sampleCount < 1) {
    errors.push('sampleCount must be a positive integer.');
  }

  const validateStatsPair = (pair, name, expectedLength, allowNegativeMean = false) => {
    if (!pair || typeof pair !== 'object') {
      errors.push(`${name} stats object is required.`);
      return;
    }
    if (!Array.isArray(pair.mean) || pair.mean.length !== expectedLength) {
      errors.push(`${name}.mean must be an array of length ${expectedLength}.`);
    } else if (
      pair.mean.some((v) => typeof v !== 'number' || !Number.isFinite(v) || (!allowNegativeMean && v < 0))
    ) {
      errors.push(`${name}.mean contains invalid numeric entries.`);
    }
    if (!Array.isArray(pair.std) || pair.std.length !== expectedLength) {
      errors.push(`${name}.std must be an array of length ${expectedLength}.`);
    } else if (pair.std.some((v) => typeof v !== 'number' || !Number.isFinite(v) || v < 0)) {
      errors.push(`${name}.std contains invalid numeric entries.`);
    }
  };

  if (len > 0) {
    const flightLen = Math.max(0, len - 1);
    validateStatsPair(obj.dwell, 'dwell', len, false);
    validateStatsPair(obj.flight, 'flight', flightLen, false);
    if (obj.flightUD) {
      validateStatsPair(obj.flightUD, 'flightUD', flightLen, true);
    }
    validateStatsPair(obj.rhythm, 'rhythm', len + flightLen, false);
  }

  if (
    !obj.totalDuration ||
    typeof obj.totalDuration.mean !== 'number' ||
    !Number.isFinite(obj.totalDuration.mean) ||
    obj.totalDuration.mean < 0 ||
    typeof obj.totalDuration.std !== 'number' ||
    !Number.isFinite(obj.totalDuration.std) ||
    obj.totalDuration.std < 0
  ) {
    errors.push('totalDuration must contain finite non-negative mean and std.');
  }

  if (errors.length > 0) {
    return { valid: false, errors, profile: null };
  }

  return { valid: true, errors: [], profile: obj };
}

/**
 * Serialize a profile into formatted JSON.
 */
export function serializeProfile(profile) {
  const check = validateProfile(profile);
  if (!check.valid) {
    throw new Error(`Cannot serialize invalid profile: ${check.errors.join(' ')}`);
  }
  return JSON.stringify(profile, null, 2);
}

/**
 * Parse and validate a JSON string into a profile object.
 */
export function parseProfileJSON(jsonText) {
  if (typeof jsonText !== 'string' || jsonText.trim().length === 0) {
    return { valid: false, errors: ['JSON input is empty.'], profile: null };
  }
  try {
    const parsed = JSON.parse(jsonText);
    return validateProfile(parsed);
  } catch (err) {
    return { valid: false, errors: [`Invalid JSON: ${err.message}`], profile: null };
  }
}
