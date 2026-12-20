# SCRIPT WARS 2026 — Engineering Command Suite

A competition-grade collection of five pure-vanilla web engineering applications built with **HTML5, CSS3, and ES6+ JavaScript**—zero frameworks, zero build steps, zero external runtime dependencies.

---

## Repository Structure

```text
SCRIPT-WARS-2026/
├── index.html          # Mission Control dashboard & suite launcher
├── README.md           # Architecture, algorithms, testing & setup docs
├── shared/
│   ├── styles.css      # Unified dark engineering design tokens & primitives
│   └── nav.js          # Shared sticky navigation bar across all challenges
├── challenge-1/        # CadenceLock (100 pts) — Keystroke Dynamics Auth
├── challenge-2/        # PixelReplay (100 pts) — 16×16 Transactional Pixel Studio
├── challenge-3/        # PortalTab   (200 pts) — Cross-Window BroadcastChannel Physics
├── challenge-4/        # LogStream 50K (200 pts) — Virtualized 50K Log Streamer
└── challenge-5/        # GateCraft   (400 pts) — Double-Buffered Digital Logic Simulator
```

Each challenge follows a strict separation of concerns:
- `engine.js` — Pure ES6 module containing algorithms, state machines, and validation with **zero DOM references** (tested directly in Node.js).
- `app.js` — Browser UI and interaction; PixelReplay uses a DOM CSS Grid, while the other challenges use DOM, SVG, or Canvas where their briefs allow it.
- `index.html` & `styles.css` — Semantic markup and responsive layout built on `shared/styles.css`.
- `tests.mjs` — Automated `node:test` + `node:assert/strict` verification suite.

## Interface & Motion

Mission Control and the five labs each have a distinct visual language: biometric instrumentation, a pixel-art studio,
spatial portals, a dense observability terminal, and a circuit workbench. The shared `motion.css` and `nav.js` provide
progressive section reveals, pointer-only cursor/spotlight and magnetic interactions, and native cross-page view
transitions where supported. Touch and keyboard use remain functional without hover effects; `prefers-reduced-motion`
disables the motion layer and shortens decorative transitions.

---

## Challenges & Core Engineering

### 1. GateCraft (`challenge-5/` — 400 pts)
Interactive digital logic simulator with safe feedback-loop execution.
- **Gates & I/O:** `AND`, `OR`, `NOT`, `XOR`, Toggle `INPUT`, and `OUTPUT` LED nodes.
- **Double-Buffered Simulation Engine (`CircuitEngine.tick`):** Reads all inputs strictly from `currentState`, evaluates every node into `nextState` with **zero recursion**, updates wire states, and atomically swaps buffers. Prevents stack overflows and partial-tick tearing on feedback circuits.
- **Feedback & SR-Latch:** Cross-coupled NOR (`OR` + `NOT`) SR-Latch preset supports Set, Hold, Reset, and Invalid states; 3-stage Ring Oscillator preset runs continuously with cycle oscillation detection.
- **Wiring & Graph Integrity:** Enforces output-to-input direction, single driver per input pin, no direct same-node self-loops, and no duplicate wires. Deleting a node cleans up all attached wires and frees driven input pins.
- **Controls & I/O:** Play/Pause with clock speed control, Single-Step, Reset, Clear, 5 built-in presets (`half-adder`, `full-adder`, `sr-latch`, `ring-oscillator`, `mux-2to1`), strict `validateCircuitSchema` JSON import/export, and `localStorage` persistence.

### 2. LogStream 50K (`challenge-4/` — 200 pts)
High-throughput virtualized log viewer built for deterministic constant-time rendering.
- **50,000 Initial Records + Live Stream:** Generates 50,000 structured UTC logs (`id`, `ts`, `tsStr`, `level`, `service`, `message`) and ingests 25 new logs/sec via batched `requestAnimationFrame` updates.
- **Hard 60-Row DOM Invariant (`computeVisibleWindow`):** Uses a pooled set of fixed-height `.log-row` DOM nodes and explicitly clamps `endIndex - startIndex <= 60` (`MAX_DOM_ROWS = 60`) regardless of viewport height, scrolling, filtering, or streaming.
- **Search, Highlighting & Navigation:** Safe case-insensitive literal and `try/catch`-guarded regex search, Next/Previous match wrap-around with virtual scroll jumping, level filters (`DEBUG`, `INFO`, `WARN`, `ERROR`), and XSS-safe `<mark>` highlighting constructed via DOM text nodes (no `innerHTML`).
- **Tail Mode:** Auto-scrolls to newest logs when following tail; automatically pauses when the user scrolls up and provides explicit Pause/Resume controls.

### 3. PortalTab (`challenge-3/` — 200 pts)
Distributed two-window ball physics coordinated over native `BroadcastChannel` (`script-wars-portaltab-v1`).
- **Peer Discovery & Heartbeat:** Unique `tabId` instances exchange `HELLO`, `HELLO_ACK`, periodic `HEARTBEAT` (400 ms), and `BYE` on `pagehide`/`beforeunload`, with stale peer expiration (`1500 ms`).
- **Geometry & Spatial Ordering:** Syncs `screenX`, `screenY`, `canvasOffsetY`, `canvasWidth`, `canvasHeight` to determine left/right portal neighbors (with manual `Auto / Left / Right` slot override for single-monitor OS window clamping).
- **Atomic Handoff Protocol:** Uses a `LOCAL` / `OFFERING` / `REMOTE` ownership state machine with monotonic `epoch`, unique `transferId`, `BALL_OFFER` -> `BALL_ACK` confirmation, `seenTransfers` deduplication, and `500 ms` timeout rollback (`BALL_CANCEL`) so balls are never duplicated or lost.
- **Coordinate & Velocity Preservation:** `translateBallToReceiver` preserves exact `(vx, vy)`, radius, and color while mapping vertical screen-space coordinates into the receiver canvas with safe boundary clamping.

### 4. CadenceLock (`challenge-1/` — 100 pts)
Keystroke-dynamics biometric authentication using high-resolution `performance.now()` timestamps.
- **3-Attempt Enrollment:** Captures dwell times (`keyup - keydown`) with FIFO rollover tracking and inter-key flight latencies across 3 samples to build a statistical profile (per-index mean & standard deviation, plus total duration).
- **Deterministic Matching:** Computes normalized dwell, flight, and rhythm similarity scores (`0–100%`) without `NaN` or crashes on zero-variance profiles or mismatched sample lengths (empty, shorter, longer).
- **Input Integrity Guards:** Blocks `paste` and `drop` events, ignores `event.repeat === true` with live diagnostic counters, and keeps timing arrays synchronized across `Backspace` edits.
- **Verification & Visualization:** Live-adjustable tolerance threshold slider, `localStorage` persistence, attempt history, and DPR-aware Canvas visualization comparing enrolled `±σ` bands against candidate keystrokes.

### 5. PixelReplay (`challenge-2/` — 100 pts)
16×16 DOM CSS Grid pixel editor with exactly 256 interactive cells, transactional history, and non-destructive replay.
- **Gapless Drag Painting:** Pointer Events (`pointerdown`, `pointermove`, `pointerup`, `pointercancel`) with `setPointerCapture` and integer Bresenham line interpolation (`interpolateCells`) ensure zero gaps during fast drags.
- **Transactional Undo/Redo & Branching:** One complete drag stroke commits as strictly **one** history entry of compact pixel deltas (`[{ index, prev, next }]`); no-op strokes are suppressed. Editing after an undo cleanly truncates the redo branch.
- **Animated Replay:** Reconstructs the artwork from blank canvas up to the current history cursor in `Stroke` or `Pixel` mode at `0.5×`, `1×`, `2×`, or `4×` speed. Canceling/stopping replay immediately restores the exact pre-replay grid and redo stack.
- **Tools & Export:** Draw, Eraser, Eyedropper, 16-color palette, custom `<input type="color">`, Clear (as 1 undoable transaction), 512×512 PNG export, JSON export/import, and `localStorage` persistence.

---

## Running Locally

Because the applications use native ES modules (`<script type="module">`) and same-origin `BroadcastChannel`, serve the repository over HTTP from the project root:

```bash
python3 -m http.server 8000
```

Then open:
- **Dashboard:** `http://localhost:8000/index.html`
- **GateCraft:** `http://localhost:8000/challenge-5/index.html`
- **LogStream 50K:** `http://localhost:8000/challenge-4/index.html`
- **PortalTab:** `http://localhost:8000/challenge-3/index.html` (click **Open Partner Window** for two-window handoff)
- **CadenceLock:** `http://localhost:8000/challenge-1/index.html`
- **PixelReplay:** `http://localhost:8000/challenge-2/index.html`

---

## Automated Verification

Run all five engine and DOM integration `node --test` suites (Node.js v24.18.0):

```bash
node --test \
  challenge-1/tests.mjs challenge-1/tests.dom.mjs \
  challenge-2/tests.mjs \
  challenge-3/tests.mjs challenge-3/tests.dom.mjs \
  challenge-4/tests.mjs challenge-4/tests.dom.mjs \
  challenge-5/tests.mjs challenge-5/tests.dom.mjs
```

**Latest Results (71 / 71 passing):**
- `challenge-5` (GateCraft): **12 / 12 passed** (10 engine + 2 DOM/standalone)
- `challenge-4` (LogStream 50K): **11 / 11 passed** (10 engine + 1 DOM with `<= 60` `.log-row` check)
- `challenge-3` (PortalTab): **8 / 8 passed** (7 engine + 1 two-window `BroadcastChannel` DOM integration)
- `challenge-1` (CadenceLock): **16 / 16 passed** (15 engine + 1 DOM keystroke/guard integration)
- `challenge-2` (PixelReplay): **24 / 24 passed** (engine, transactional/replay, and DOM-grid contract)

In addition, open `http://localhost:8000/qa-browser.html` in a real browser to execute live same-origin `<iframe>` + `BroadcastChannel` + zero-console-error checks across all five applications. The updated browser QA suite verifies **15 checks**, including the exact 256-cell PixelReplay grid.

Each challenge also has its own standalone technical README:
- [challenge-5/README.md](challenge-5/README.md)
- [challenge-4/README.md](challenge-4/README.md)
- [challenge-3/README.md](challenge-3/README.md)
- [challenge-1/README.md](challenge-1/README.md)
- [challenge-2/README.md](challenge-2/README.md)

## Known Limitations
- **LogStream `generator.js`:** This checkout has no separate `challenge-4/generator.js`; deterministic generation is implemented in `challenge-4/engine.js`. The official brief/starter bundle is not included here, so any requirement for a separate `generator.js` remains unverified.
- **Official submission criteria:** No official challenge briefs, screenshot specifications, or submission checklist are included in this checkout. The README checkpoint mappings describe the implementation and tests, not verified organizer wording.
- **Browser verification:** The bundled `qa-browser.html` suite passed **15/15** in a real browser on 2026-12-20. The five challenge pages were also checked at phone, tablet, and desktop viewport sizes.
- `PortalTab` requires two windows/tabs on the same origin (`http://localhost` or deployed HTTPS origin) and cannot run `BroadcastChannel` over `file://`.
