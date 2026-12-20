# Challenge 4 — LogStream 50K (200 PTS)

High-throughput pure-vanilla virtualized log viewer initialized with 50,000 structured records and streaming 25 logs/sec under a hard `<= 60` `.log-row` DOM ceiling.

## Files
- [index.html](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-4/index.html) — Telemetry header, filter/search toolbar, virtualized scroll viewport, and selected-log detail inspector.
- [styles.css](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-4/styles.css) — Self-contained dark monospace log console styles (works standalone or inside the Mission Control suite).
- [engine.js](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-4/engine.js) — Pure ES6 data generator, `LogStore`, search/regex compiler, safe highlight splitter, and `computeVisibleWindow` virtualization math.
- [app.js](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-4/app.js) — Pooled `.log-row` virtualizer (`LogStreamApp`), 25 Hz stream batcher (`onStreamTick`), `requestAnimationFrame` coalescing, safe DOM `<mark>` highlighting, and `mountSuiteNav()`.
- [tests.mjs](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-4/tests.mjs) — Engine unit tests (`node:test`).
- [tests.dom.mjs](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-4/tests.dom.mjs) — Full DOM integration test suite booting `app.js`.

---

## Notice on Official `generator.js`
> [!IMPORTANT]
> **Official `generator.js` Not Present in Starter Workspace:** During repository inspection, `challenge-4/` was empty (`0` files). No official `generator.js` file was provided anywhere in the repository. Consequently, `generateInitialLogs()`, `generateLogRecord()`, `createRng()`, and `formatTimestamp()` in [engine.js](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-4/engine.js) implement a deterministic 50,000-record structured log generator (`{ id, ts, tsStr, level, service, message }`) and 25 logs/sec live producer (`STREAM_RATE_PER_SEC = 25`). If an external `generator.js` is supplied at judging time, `generateLogRecord` / `generateInitialLogs` can be swapped cleanly at the `LogStore` boundary without altering virtualization or filtering.

---

## Technical Architecture & Deep-Dive Answers

### 1. Fixed-Height Virtualization & Hard 60-Row DOM Invariant
**Relevant symbols:** `MAX_DOM_ROWS = 60`, `DEFAULT_ROW_HEIGHT = 28`, `DEFAULT_OVERSCAN = 6`, `computeVisibleWindow()`, `LogStreamApp.pool`, `LogStreamApp.renderFrame()`, `this.poolEl`, `this.spacer`

- Total scroll height is maintained by `this.spacer.style.height = \`\${totalFiltered * ROW_HEIGHT}px\`` (`ROW_HEIGHT = 28`).
- `computeVisibleWindow(totalRows, scrollTop, viewportHeight, rowHeight, overscan)` computes `startIndex` and `endIndex` for the visible slice plus `overscan`, then **hard-clamps** `rowCount = Math.min(MAX_DOM_ROWS, endIndex - startIndex)`. Even on a `5000px`-tall viewport, `rowCount` never exceeds `60`.
- In `LogStreamApp`'s constructor, `this.pool` pre-allocates strictly `MAX_DOM_ROWS` (`60`) reusable `.log-row` slots via `createRowSlot()`. During `renderFrame()`, `this.poolEl.style.transform = \`translate3d(0, \${win.offsetY}px, 0)\`` positions the pooled window in GPU compositing space, and each slot checks `slot.cacheKey` before updating `textContent` / classes—eliminating DOM creation/destruction churn during scrolling and 25/s streaming.

### 2. Streaming Batching, Search Indexing & XSS-Safe Highlighting
**Relevant symbols:** `STREAM_RATE_PER_SEC = 25`, `LogStreamApp.onStreamTick()`, `this.pendingBatch`, `LogStore.prototype.appendBatch()`, `compileSearchQuery()`, `splitHighlightSegments()`, `renderHighlightedCell()`, `LogStore.prototype.nextMatch()`, `LogStore.prototype.prevMatch()`

- **25 Hz Streaming Coalescing:** `onStreamTick()` runs every `STREAM_TICK_MS = 100` ms, accumulates fractional arrivals (`dtSec * STREAM_RATE_PER_SEC`), pushes new records into `this.pendingBatch`, and schedules a single `requestAnimationFrame` via `scheduleRender()`. `renderFrame()` flushes `pendingBatch` atomically through `store.appendBatch(batch)`, incrementally updating `levelCounts`, `filteredIndices`, and `matchFilteredPositions` without rescanning all 50,000 logs.
- **Safe Search & Highlighting:** `compileSearchQuery(query, isRegex)` wraps `new RegExp` in `try/catch` so invalid regex patterns surface `#search-error` without throwing. `splitHighlightSegments(text, compiled)` splits matched spans with a zero-width-advance guard, and `renderHighlightedCell()` builds `<mark class="log-mark">` elements using `document.createTextNode()` and `replaceChildren()`—zero `innerHTML` anywhere in `challenge-4`.
- **Next / Previous Match & Auto-Scroll:** `nextMatch()` and `prevMatch()` wrap around `this.matchFilteredPositions`, compute target `scrollTop` via `computeScrollTopForIndex()`, pause `this.autoScroll` when inspecting matches, and resume tail-following automatically when scrolled back to the bottom (`distFromBottom <= 8`) or via `#btn-jump-bottom`.

---

## Official Checkpoint Mapping

| Checkpoint | Implementation | Verification Evidence |
| --- | --- | --- |
| 50,000 initial structured records | `generateInitialLogs(50_000)` + `LogStore` | `tests.mjs` (<70ms generation) + `tests.dom.mjs` (`50,000`) |
| 25 incoming logs/sec streaming | `onStreamTick()` (`STREAM_RATE_PER_SEC = 25`) + `appendBatch()` | `tests.mjs` + `tests.dom.mjs` (`50,025` after 1000ms) |
| Fixed-height virtualization & `<= 60` `.log-row` invariant | `computeVisibleWindow()`, `MAX_DOM_ROWS = 60`, `this.pool` | `tests.mjs` + `tests.dom.mjs` (tested at `5000px` height) |
| Search & safe `<mark>` highlighting | `compileSearchQuery()`, `splitHighlightSegments()`, `renderHighlightedCell()` | `tests.mjs` + `tests.dom.mjs` (zero `innerHTML`) |
| Level filters (`DEBUG`/`INFO`/`WARN`/`ERROR`) | `LogStore.toggleLevel()`, `levelCounts` | `tests.mjs` + `tests.dom.mjs` |
| Next / Previous match navigation | `nextMatch()`, `prevMatch()`, `computeScrollTopForIndex()` | `tests.mjs` + `tests.dom.mjs` |
| Auto-scroll tail & pause/resume | `this.autoScroll`, `#btn-autoscroll-toggle`, `#btn-stream-toggle` | `tests.dom.mjs` scroll pause & jump-bottom test |

---

## Test Commands & Actual Output

```bash
node --test challenge-4/tests.mjs challenge-4/tests.dom.mjs
```

Observed output (Node v24.18.0):
- `tests 11`, `pass 11`, `fail 0`, `skipped 0`:
  - `10/10` engine tests in [tests.mjs](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-4/tests.mjs)
  - `1/1` DOM integration test in [tests.dom.mjs](file:///Users/yash.aarrtthh/SCRIPT-WARS-2026/challenge-4/tests.dom.mjs) (verifying `<= 60` `.log-row` DOM nodes across boot, `5000px` resize, streaming, search, level filters, and scroll)

## Known Limitations
- Built-in generator substitutes for the unprovided `generator.js` (documented above).
- On very small viewports (`420px` height, `28px` rows), `15` visible + `12` overscan = `27` `.log-row` nodes are mounted; at `5000px` height the pool caps strictly at `60`.
