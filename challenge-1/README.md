# Challenge 1 — CadenceLock (100 PTS)

Deterministic keystroke-dynamics authentication using `performance.now()` dwell and flight intervals, 3-attempt enrollment, strict input-integrity guards, and live Canvas match visualization.

## Files
- [index.html](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-1/index.html) — Enrollment/verification studio, security diagnostics strip, tolerance slider, Canvas match chart, and per-key vector table.
- [styles.css](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-1/styles.css) — Self-contained dark biometric console styles (works standalone or inside the Mission Control suite).
- [engine.js](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-1/engine.js) — Pure ES6 timing recorder, FIFO rollover matcher, `buildProfile()`, `scoreSample()`, `reevaluateVerdict()`, and profile JSON serialization with zero DOM references.
- [app.js](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-1/app.js) — High-resolution `keydown`/`keyup` capture, `paste`/`drop` blockers, `localStorage` persistence (`sw2026:cadencelock:v1`), Canvas chart renderer, and `mountSuiteNav()`.
- [tests.mjs](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-1/tests.mjs) — Engine unit tests (`node:test`).
- [tests.dom.mjs](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-1/tests.dom.mjs) — Full DOM event + timing integration test booting `app.js`.

---

## Technical Architecture & Deep-Dive Answers

### 1. Deterministic Rhythm Profile & Safe Similarity Scoring
**Relevant symbols:** `buildProfile()`, `scoreSample()`, `reevaluateVerdict()`, `mean()`, `stdDev()`, `MIN_STD_FLOOR_MS`, `REQUIRED_ENROLLMENT_SAMPLES = 3`

- `buildProfile(samples, passphrase)` aggregates the 3 enrollment samples (`REQUIRED_ENROLLMENT_SAMPLES = 3`), computing per-index `dwellMean[]`, `dwellStd[]`, `flightMean[]`, `flightStd[]`, `normalizedRhythm[]`, `totalDurationMean`, and `totalDurationStd`.
- `scoreSample(sample, profile, threshold)` computes a deterministic `0–100` percentage score without ever producing `NaN`:
  - **Text & Length Verification:** Rejects mismatched passphrase text (`textMatch: false` → `verdict: 'DENIED'`) and safely penalizes mismatched lengths (`empty`, shorter, or longer vectors) via `overlapCount = Math.min(expectedLen, actualLen)` and `lengthRatio`.
  - **Zero-Variance Guard:** Every `stdDev` is floored with `Math.max(std, MIN_STD_FLOOR_MS)` before computing normalized distance / z-score components (`dwellScore`, `flightScore`, `rhythmScore`), eliminating divide-by-zero `NaN`s when enrollment samples have identical timings.
  - **Live Threshold Re-evaluation:** Adjusting `#threshold-slider` calls `reevaluateVerdict(attempt, newThreshold)` deterministically without re-typing.

### 2. High-Resolution Capture, Paste/Repeat Guards & Backspace Synchronization
**Relevant symbols:** `createSampleRecorder()`, `recordKeyDown()`, `recordKeyUp()`, `syncInputValue()`, `recordSecurityBlock()`, `recorder.activeKeys`, `recorder.entries`

- **Timestamps & Rollover FIFO:** `recordKeyDown()` and `recordKeyUp()` capture `performance.now()` timestamps (`downAt`, `upAt`, `dwellMs`, `flightMs`) and track pressed keys by normalized key token in `recorder.activeKeys` (a FIFO queue per key so fast multi-key typing rollover pairs each `keyup` to the right `keydown`).
- **Paste & Repeat Guards:** `paste` and `drop` events call `e.preventDefault()` and `recordSecurityBlock()`, incrementing `securityBlocks.paste` / `securityBlocks.drop` (`#diag-paste`, `#diag-drop`). `recordKeyDown()` and `recordKeyUp()` reject any event where `event.repeat === true` and increment `repeatBlocked` (`#diag-repeat`).
- **Backspace Synchronization:** `syncInputValue(recorder, actualValue)` reconciles `recorder.entries` with the input's actual value on every `input` event: trailing deletions (`Backspace` at end) pop cleanly from `recorder.entries` and increment `backspaceCount`, while complex mid-string edits or multi-character desyncs increment `desyncResets` and reset the recorder cleanly so character indices and timing arrays never drift out of sync.

---

## Official Checkpoint Mapping

| Checkpoint | Implementation | Verification Evidence |
| --- | --- | --- |
| 3-attempt enrollment | `REQUIRED_ENROLLMENT_SAMPLES = 3`, `buildProfile()` | `tests.mjs` + `tests.dom.mjs` (`ENROLLMENT · 1/3` → `VERIFICATION`) |
| `performance.now()` dwell & flight capture | `recordKeyDown()`, `recordKeyUp()`, `finalizeSample()` | `tests.mjs` + `tests.dom.mjs` |
| Deterministic similarity scoring & length/NaN safety | `scoreSample()`, `MIN_STD_FLOOR_MS` | `tests.mjs` (empty, shorter, longer, zero-variance) |
| Configurable tolerance slider | `#threshold-slider` + `reevaluateVerdict()` | `tests.mjs` + `tests.dom.mjs` |
| Paste, drop, repeat-key & Backspace correctness | `recordSecurityBlock()`, `event.repeat`, `syncInputValue()` | `tests.mjs` + `tests.dom.mjs` |
| LocalStorage persistence & match visualization | `saveToStorage()`, `loadFromStorage()`, `drawChart()` | `tests.dom.mjs` (`sw2026:cadencelock:v1`) |

---

## Test Commands & Actual Output

```bash
node --test challenge-1/tests.mjs challenge-1/tests.dom.mjs
```

Observed output (Node v24.18.0):
- `tests 16`, `pass 16`, `fail 0`, `skipped 0`:
  - `15/15` engine tests in [tests.mjs](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-1/tests.mjs)
  - `1/1` DOM keystroke/event integration test in [tests.dom.mjs](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-1/tests.dom.mjs)

## Known Limitations
- Browser-specific IME composition events and mobile soft-keyboard `key === 'Unidentified'` vary by OS/browser; `syncInputValue()` guards against buffer/timing desync by resetting cleanly when `entries.length` diverges from `input.value.length`.
