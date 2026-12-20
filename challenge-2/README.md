# Challenge 2 — PixelReplay (100 PTS)

Interactive 16×16 pixel editor with gapless Pointer Events drag painting, transactional undo/redo, branching history, and non-destructive animated replay.

## Files
- [index.html](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-2/index.html) — 16×16 canvas workspace, tool palette, color swatches, branching history timeline, and replay deck.
- [styles.css](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-2/styles.css) — Pixel studio layout using `../shared/styles.css` tokens.
- [engine.js](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-2/engine.js) — Pure ES6 `PixelReplayEngine`, `interpolateCells`, `buildReplayFrames`, and `validateState` with zero DOM references.
- [app.js](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-2/app.js) — Pointer Events capture (`onPointerDown`, `onPointerMove`, `finishPointerStroke`), high-DPI `<canvas>` renderer, `requestAnimationFrame` replay loop (`replayTick`), PNG/JSON export, and `localStorage` persistence (`sw2026_pixelreplay_v1`).
- [tests.mjs](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-2/tests.mjs) — Automated `node:test` verification suite (23 tests across 8 suites).

---

## Technical Architecture & Deep-Dive Answers

### 1. Transactional Drag Painting & Branching Undo/Redo Architecture
**Relevant symbols:** `PixelReplayEngine.beginStroke()`, `PixelReplayEngine.paintLine()`, `PixelReplayEngine.commitStroke()`, `PixelReplayEngine.cancelStroke()`, `this.activeStroke`, `this.history`, `this.cursor`, `interpolateCells()`, `onPointerDown()`, `onPointerMove()`, `finishPointerStroke()`

- **One Complete Drag = One Undo Step:** On `pointerdown`, `onPointerDown()` acquires `setPointerCapture(e.pointerId)` and calls `engine.beginStroke()`, initializing `this.activeStroke = { type, color, baseValues: new Map(), touchedOrder: [] }`. While dragging (`onPointerMove`), `engine.paintLine(prevX, prevY, nextX, nextY)` uses integer Bresenham interpolation (`interpolateCells`) and `paintCell()` records each cell's original `baseValues.get(idx)` the first time it is touched.
- **No-Op Suppression & Branching Truncation:** On `pointerup`, `commitStroke()` compares each touched cell's final `this.grid[idx]` against `baseValues.get(idx)`. If zero cells changed (`deltas.length === 0`), the transaction is discarded without mutating `this.history` or `this.cursor`. Otherwise, if `this.cursor < this.history.length`, `this.history.length = this.cursor` truncates the obsolete redo branch before pushing the frozen delta entry (`freezeEntry`), then advances `this.cursor`.
- **Gapless Pointer Handling:** `onPointerMove()` interpolates from the previous cell to the current cell across fast pointer movements so no cells are skipped; `pointercancel` / `lostpointercapture` routes through `finishPointerStroke(e, true)` to commit or cleanly abort.

### 2. Non-Destructive Animated Replay & Exact Cancel Restoration
**Relevant symbols:** `buildReplayFrames()`, `PixelReplayEngine.startReplay()`, `PixelReplayEngine.exitReplay()`, `this.replay`, `startReplayPlayback()`, `stopAndRestoreReplay()`, `replayTick()`, `guardReplayEdit()`

- **Non-Destructive Reconstruction:** `buildReplayFrames(this.history, this.cursor, { mode })` clones a blank 256-cell grid (`createBlankGrid()`) and replays committed entries `0 .. this.cursor - 1` (strictly excluding any redo tail after `this.cursor`) in either `'stroke'` or `'pixel'` mode without mutating `this.grid`, `this.history`, or `this.cursor`.
- **Edit Guard & Exact Cancellation:** While `engine.isReplaying` is `true`, `getDisplayGrid()` returns the active replay frame (`this.replay.frames[this.replay.frameIndex].grid`), and all mutating engine methods (`beginStroke`, `paintCell`, `paintLine`, `commitStroke`, `clear`, `undo`, `redo`) return `{ ok: false, blocked: true, reason: 'replaying' }` (and `guardReplayEdit()` alerts the user). Calling `stopAndRestoreReplay()` → `engine.exitReplay()` cancels the `requestAnimationFrame` loop (`cancelReplayRaf()`) and sets `this.replay = null`, immediately restoring the exact pre-replay `this.grid`, `this.cursor`, and redo stack.

---

## Official Checkpoint Mapping

| Checkpoint | Implementation | Verification Evidence |
| --- | --- | --- |
| 16×16 interactive grid | `GRID_SIZE = 16`, `CELL_COUNT = 256`, `renderCanvas()` | `tests.mjs` bounds & mapping tests |
| Gapless drag painting (Pointer Events) | `onPointerDown`, `onPointerMove`, `interpolateCells()` | `tests.mjs` Bresenham 8-connectivity tests |
| Palette, Eraser, Eyedropper, Custom Color & Clear | `DEFAULT_PALETTE`, `setTool()`, `pickColorAt()`, `handleClear()` | `tests.mjs` clear-as-transaction test |
| Transactional undo/redo + branching history | `beginStroke()`, `commitStroke()`, `undo()`, `redo()`, `jumpToCursor()` | `tests.mjs` 60-cell single-undo, no-op, & branch tests |
| Animated replay + speed (`0.5×`–`4×`) + exact cancel | `buildReplayFrames()`, `SPEED_OPTIONS`, `replayTick()`, `exitReplay()` | `tests.mjs` frame & cancel restoration tests |
| LocalStorage persistence & PNG/JSON export | `saveToStorage()`, `loadFromStorage()`, `exportPng()`, `validateState()` | `tests.mjs` schema round-trip & validation tests |

---

## Test Commands & Actual Output

```bash
node --test challenge-2/tests.mjs
```

Observed output (Node v24.18.0):
- `tests 23`, `suites 8`, `pass 23`, `fail 0`, `skipped 0` (`82.80 ms`) in [tests.mjs](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-2/tests.mjs).

## Known Limitations
- Because `challenge-2/index.html` links `../shared/styles.css` and `../shared/nav.js` (preserved untouched per mission protocol), `PixelReplay` is designed to be served from the repository root (`SCRIPT-WARS-2026/`).
- Automated verification covers all 23 engine/algorithm/validation unit tests in `node --test`; real pointer/touch drags and PNG file download dialogs should be spot-checked in a browser.
