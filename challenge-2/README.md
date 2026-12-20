# Challenge 2 — PixelReplay (100 PTS)

An accessible 16×16 pixel studio with gapless pointer painting, transactional undo/redo, branching history, and non-destructive animated replay.

## Files
- [index.html](index.html) — 16×16 DOM-grid workspace, tool palette, color swatches, branching history timeline, and replay controls.
- [styles.css](styles.css) and [../shared/challenge-theme.css](../shared/challenge-theme.css) — Studio layout and shared challenge identity.
- [engine.js](engine.js) — Pure ES6 `PixelReplayEngine`, `interpolateCells`, `buildReplayFrames`, and `validateState` with zero DOM references.
- [app.js](app.js) — 256-cell DOM grid, parent-level Pointer Events, `requestAnimationFrame` replay, SVG/JSON export, and `localStorage` persistence (`sw2026_pixelreplay_v1`).
- [tests.mjs](tests.mjs) — Engine tests plus a DOM-grid implementation contract.

---

## Technical Architecture & Deep-Dive Answers

The board is a CSS Grid with exactly 256 `role="gridcell"` elements, each carrying a `data-index`. Pointer listeners are delegated to the parent grid. Rendering updates cell styles and accessible labels; PixelReplay creates no Canvas element or Canvas context.

### 1. Transactional Drag Painting & Branching Undo/Redo Architecture
**Relevant symbols:** `PixelReplayEngine.beginStroke()`, `PixelReplayEngine.paintLine()`, `PixelReplayEngine.commitStroke()`, `PixelReplayEngine.cancelStroke()`, `this.activeStroke`, `this.history`, `this.cursor`, `interpolateCells()`, `onPointerDown()`, `onPointerMove()`, `finishPointerStroke()`

- **One Complete Drag = One Undo Step:** On `pointerdown`, `onPointerDown()` acquires `setPointerCapture(e.pointerId)` and calls `engine.beginStroke()`, initializing `this.activeStroke = { type, color, baseValues: new Map(), touchedOrder: [] }`. While dragging (`onPointerMove`), `engine.paintLine(prevX, prevY, nextX, nextY)` uses integer Bresenham interpolation (`interpolateCells`) and `paintCell()` records each cell's original `baseValues.get(idx)` the first time it is touched.
- **No-Op Suppression & Branching Truncation:** On `pointerup`, `commitStroke()` compares each touched cell's final `this.grid[idx]` against `baseValues.get(idx)`. If zero cells changed (`deltas.length === 0`), the transaction is discarded without mutating `this.history` or `this.cursor`. Otherwise, if `this.cursor < this.history.length`, `this.history.length = this.cursor` truncates the obsolete redo branch before pushing the frozen delta entry (`freezeEntry`), then advances `this.cursor`.
- **Gapless Pointer Handling:** `onPointerMove()` interpolates from the previous cell to the current cell across fast pointer movements so no cells are skipped; `pointercancel` / `lostpointercapture` routes through `finishPointerStroke(e, true)` to cancel cleanly. Arrow keys move the focused selection; Enter/Space paints one undoable cell.

### 2. Non-Destructive Animated Replay & Exact Cancel Restoration
**Relevant symbols:** `buildReplayFrames()`, `PixelReplayEngine.startReplay()`, `PixelReplayEngine.exitReplay()`, `this.replay`, `startReplayPlayback()`, `stopAndRestoreReplay()`, `replayTick()`, `guardReplayEdit()`

- **Non-Destructive Reconstruction:** `buildReplayFrames(this.history, this.cursor, { mode })` clones a blank 256-cell grid (`createBlankGrid()`) and replays committed entries `0 .. this.cursor - 1` (strictly excluding any redo tail after `this.cursor`) in either `'stroke'` or `'pixel'` mode without mutating `this.grid`, `this.history`, or `this.cursor`.
- **Edit Guard & Exact Cancellation:** While `engine.isReplaying` is `true`, `getDisplayGrid()` returns the active replay frame (`this.replay.frames[this.replay.frameIndex].grid`), and all mutating engine methods (`beginStroke`, `paintCell`, `paintLine`, `commitStroke`, `clear`, `undo`, `redo`) return `{ ok: false, blocked: true, reason: 'replaying' }` (and `guardReplayEdit()` alerts the user). Calling `stopAndRestoreReplay()` → `engine.exitReplay()` cancels the `requestAnimationFrame` loop (`cancelReplayRaf()`) and sets `this.replay = null`, immediately restoring the exact pre-replay `this.grid`, `this.cursor`, and redo stack.

---

## Official README Questions

1. **What does a five-cell drag record?** `PixelReplayEngine.commitStroke()` emits one history entry containing `deltas` shaped `{ index, prev, next }`. `activeStroke.baseValues` stores the original color on first touch, and `touchedOrder` ensures each index is recorded once. Returning to the same cell changes only its final grid value, not `prev`.
2. **What drives replay, and what if speed/Clear changes?** `buildReplayFrames(this.history, this.cursor, { mode })` derives frames from the committed history up to the cursor; it is not a second mutable undo stack. `setReplaySpeed()` changes the playback rate and resets elapsed frame time without rewriting history. Clear is disabled while replaying, and `handleClear()` also invokes the replay edit guard.

The official brief requests a genuine screenshot or short recording. No image or recording was present in the supplied repository; add evidence captured from the final deployed page before submission.

## Checkpoint Mapping

| Checkpoint | Implementation | Verification Evidence |
| --- | --- | --- |
| 16×16 interactive DOM CSS Grid | `GRID_SIZE = 16`, `CELL_COUNT = 256`, `buildPixelGrid()`, `renderGrid()` | `tests.mjs` contract + browser QA (256 cells, 16 columns) |
| Gapless drag painting (Pointer Events) | `onPointerDown`, `onPointerMove`, `interpolateCells()` | `tests.mjs` Bresenham 8-connectivity tests |
| Palette, Eraser, Eyedropper, Custom Color & Clear | `DEFAULT_PALETTE`, `setTool()`, `pickColorAt()`, `handleClear()` | `tests.mjs` clear-as-transaction test |
| Transactional undo/redo + branching history | `beginStroke()`, `commitStroke()`, `undo()`, `redo()`, `jumpToCursor()` | `tests.mjs` 60-cell single-undo, no-op, & branch tests |
| Animated replay + speed (`0.5×`–`4×`) + exact cancel | `buildReplayFrames()`, `SPEED_OPTIONS`, `replayTick()`, `exitReplay()` | `tests.mjs` frame & cancel restoration tests |
| LocalStorage persistence & SVG/JSON export | `saveToStorage()`, `loadFromStorage()`, `exportSvg()`, `validateState()` | `tests.mjs` schema round-trip & validation tests |

---

## Test Commands & Actual Output

```bash
node --test challenge-2/tests.mjs
```

Run the repository-wide command shown in the root README for the current result. The latest full regression run is recorded in the release report.

## Known Limitations
- PNG export was replaced with Canvas-free SVG export to keep drawing and rendering DOM-only. Test the SVG download in the target browser before submission.
