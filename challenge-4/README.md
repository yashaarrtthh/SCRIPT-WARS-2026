# Challenge 4 — LogStream 50K (200 PTS)

High-throughput pure-vanilla virtualized log viewer initialized with 50,000 structured records and streaming 25 logs/sec under a hard `<= 60` `.log-row` DOM ceiling.

## Files
- [index.html](index.html) — Telemetry header, filter/search toolbar, virtualized scroll viewport, and selected-log detail inspector.
- [styles.css](styles.css) — Self-contained dark monospace log console styles (works standalone or inside the Mission Control suite).
- [engine.js](engine.js) — Pure ES6 data generator, `LogStore`, search/regex compiler, safe highlight splitter, and `computeVisibleWindow` virtualization math.
- [app.js](app.js) — Pooled `.log-row` virtualizer (`LogStreamApp`), 25 logs/sec stream batcher (`onStreamTick`), `requestAnimationFrame` coalescing, safe DOM `<mark>` highlighting, and `mountSuiteNav()`.
- [tests.mjs](tests.mjs) — Engine unit tests (`node:test`).
- [tests.dom.mjs](tests.dom.mjs) — Full DOM integration test suite booting `app.js`.

---

## Generator Module and Brief Status
This checkout has no separate `generator.js`; `generateInitialLogs()`, `generateLogRecord()`, `createRng()`, and `formatTimestamp()` currently live in [engine.js](engine.js). They generate deterministic 50,000-record structured logs (`{ id, ts, tsStr, level, service, message }`) and support the 25 logs/sec stream.

The official challenge brief and starter bundle are not included in this checkout. Whether the competition requires a separate `generator.js` file, a particular export API, or the provided starter implementation cannot be confirmed from the available source. This implementation should not be treated as proof of compliance with a separate-file requirement.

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

## Checkpoint Mapping

| Checkpoint | Implementation | Verification Evidence |
| --- | --- | --- |
| 50,000 initial structured records | `generateInitialLogs(50_000)` + `LogStore` | `tests.mjs` (<150ms budget) + `tests.dom.mjs` (`50,000`) |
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
  - `10/10` engine tests in [tests.mjs](tests.mjs)
  - `1/1` DOM integration test in [tests.dom.mjs](tests.dom.mjs) (verifying `<= 60` `.log-row` DOM nodes across boot, `5000px` resize, streaming, search, level filters, and scroll)

## Known Limitations
- The required shape/API of an official `generator.js` is unknown because the competition brief and starter bundle are not in this checkout.
- On very small viewports (`420px` height, `28px` rows), `15` visible + `12` overscan = `27` `.log-row` nodes are mounted; at `5000px` height the pool caps strictly at `60`.

## Official README Questions

1. **How is the row limit maintained at tall viewports/zoom?** `computeVisibleWindow()` calculates the window from `scrollTop`, viewport height and fixed `ROW_HEIGHT`, then clamps its `rowCount` to `MAX_DOM_ROWS` (60). `LogStreamApp` reuses a preallocated pool of 60 row elements. Zoom changes CSS viewport measurements, but the explicit cap still holds. The Node integration test exercises a 5000px viewport; the live browser QA verifies boot/search counts, not every zoom level.
2. **How do streaming and filtered match navigation behave?** Scroll handling consumes `programmaticScroll` before interpreting a scroll event as user intent, so app-driven jumps do not pause tail-following. Match navigation operates on `matchFilteredPositions` in the current filtered view and uses `computeScrollTopForIndex()` through `jumpToFilteredIndex()` to position the row. The 25/s stream is batched into a render frame.

The brief refers to a provided `generator.js`, but that starter file/API is absent from this checkout; current generation is in `engine.js`. Compatibility with the organizer's starter generator cannot be established without that file. The official brief requests a genuine screenshot or short recording; none was present in the supplied repository, so capture and add evidence from the deployed page.
