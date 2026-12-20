# Challenge 5 — GateCraft (400 PTS)

Interactive pure-vanilla digital logic circuit editor and double-buffered tick simulator.

## Files
- [index.html](index.html) — Studio layout, palette, SVG wire layer, node layer, inspector, and JSON import/export modal.
- [styles.css](styles.css) — Self-contained dark theme styling (works standalone or inside the Mission Control suite).
- [engine.js](engine.js) — Pure ES6 logic simulation engine (`CircuitEngine`, `NODE_DEFS`, `validateCircuitSchema`, `PRESETS`) with zero DOM references.
- [app.js](app.js) — Interactive canvas controller, Bezier SVG wiring, node dragging, playback loop, `localStorage` persistence (`gatecraft.v1.circuit`, `gatecraft.v1.prefs`), and `mountSuiteNav()`.
- [tests.mjs](tests.mjs) — Engine unit tests (`node:test`).
- [tests.dom.mjs](tests.dom.mjs) — DOM + UI integration tests booting `app.js`.

---

## Technical Architecture & Deep-Dive Answers

### 1. Double-Buffered Simulation & Feedback Safety (Zero Recursion)
**Relevant symbols:** `CircuitEngine`, `createBuffer()`, `this.currentState`, `this.nextState`, `CircuitEngine.prototype.tick()`, `NODE_DEFS[node.type].evaluate(nextIn, node)`, `this._computeSignature()`, `this.oscillating`

- Each buffer created by `createBuffer()` holds three isolated `Map`s: `outputs`, `inputs`, and `wireValues`.
- During `CircuitEngine.prototype.tick()`, the engine executes three strictly separated phases without any recursive traversal:
  1. **Phase 1 (Read `currentState`, Write `nextState`):** Iterates every node in `this.nodes.values()`. For each `inPin` of `NODE_DEFS[node.type].inputs`, it looks up `driverWireId = this.inputDriverMap.get(pinKey(node.id, inPin))` and reads `curr.outputs.get(wire.from.nodeId)?.[wire.from.pin]` (strictly from `curr = this.currentState`). It evaluates `nextOut = def.evaluate(nextIn, node)` and stores results in `next.inputs` and `next.outputs`.
  2. **Phase 2 (Propagate Wire Display):** Updates `next.wireValues` from `next.outputs` for every wire in `this.wires.values()`.
  3. **Phase 3 (Atomic Buffer Swap):** Swaps references `this.currentState = next; this.nextState = curr;`, increments `this.tickCount`, and updates `this.lastChangedCount`.
- Because nodes never read outputs produced earlier in the same tick and never recurse into upstream drivers, feedback topologies—such as the cross-coupled NOR `sr-latch` preset (`sr-or-top` → `sr-not-q` → `sr-or-bot` → `sr-not-qb` → `sr-or-top`) and the 3-inverter `ring-oscillator` preset—execute deterministically in `O(V + E)` per tick with constant call-stack depth (`1`). Oscillation cycles are tracked over a bounded window (`OSCILLATION_HISTORY_LIMIT = 16`) via `_computeSignature()` to set `this.oscillating`.

### 2. Graph Integrity, Deletion Cleanup & Strict JSON Validation
**Relevant symbols:** `getPinDirection()`, `CircuitEngine.prototype.validateWire()`, `CircuitEngine.prototype.addWire()`, `CircuitEngine.prototype.deleteNode()`, `CircuitEngine.prototype.deleteWire()`, `validateCircuitSchema()`, `CircuitEngine.prototype.importData()`

- **Wiring Rules (`validateWire`):** Rejects `MISSING_NODE`, `OUTPUT_TO_OUTPUT`, `INPUT_TO_INPUT`, `REVERSED_DIRECTION`, `INVALID_PIN` (via `getPinDirection(nodeType, pinName)`), direct same-node `SELF_LOOP`, `DUPLICATE_WIRE`, and `INPUT_ALREADY_DRIVEN` (enforced in `O(1)` using `this.inputDriverMap` keyed by `pinKey(toNodeId, toPin)`). Multi-node feedback cycles remain permitted.
- **Deletion Cleanup (`deleteNode` / `deleteWire`):** `deleteNode(nodeId)` collects all wires where `wire.from.nodeId === nodeId || wire.to.nodeId === nodeId`, calls `deleteWire(wireId)` to remove them from `this.wires`, `this.inputDriverMap`, `currentState.wireValues`, and `nextState.wireValues`, and removes the node's state from both buffers—freeing previously driven input pins for rewiring.
- **Strict Import Validation (`validateCircuitSchema` & `importData`):** Checks JSON syntax, plain-object structure, `SCHEMA_ID` (`"gatecraft-circuit"`), `SCHEMA_VERSION` (`1`), finite coordinates, valid `NODE_TYPES` (`INPUT`, `OUTPUT`, `AND`, `OR`, `NOT`, `XOR`), unique node/wire IDs, valid pin directions, no self-loops, no dangling wire endpoints, and no duplicate drivers on an input pin. `importData()` builds nodes and wires in a staging `CircuitEngine`; only after every wire succeeds does it swap the staged state into the active engine.

---

## Checkpoint Mapping

| Checkpoint | Implementation | Verification Evidence |
| --- | --- | --- |
| Gates (`AND`, `OR`, `NOT`, `XOR`) + Toggle `INPUT` + LED `OUTPUT` | `NODE_DEFS` in `engine.js`; `appendNodeElement` in `app.js` | `tests.mjs` truth table test + `tests.dom.mjs` |
| Functional wiring + invalid connection prevention | `validateWire`, `addWire`, `attemptWireConnection`, `startWiring` | `tests.mjs` invalid wiring test + `tests.dom.mjs` |
| Double-buffered simulation (zero recursion) | `CircuitEngine.tick()` + `currentState`/`nextState` | `tests.mjs` 3-stage tick propagation test |
| SR-Latch feedback behavior + oscillation safety | `PRESETS['sr-latch']`, `PRESETS['ring-oscillator']`, `settle()` | `tests.mjs` SR-Latch & 250-tick tests + `tests.dom.mjs` |
| Node & wire deletion cleanup | `deleteNode`, `deleteWire`, `deleteNodeById`, `deleteWireById` | `tests.mjs` deletion test + `tests.dom.mjs` |
| Play / Pause / Single-Step / Reset / Clear | `startPlayback`, `pausePlayback`, `executeSingleTick`, `resetStates` | `tests.dom.mjs` Play/Pause/Step tests |
| Circuit presets | `PRESETS` (`half-adder`, `full-adder`, `sr-latch`, `ring-oscillator`, `mux-2to1`) | `tests.mjs` preset evaluation test |
| JSON import/export with strict schema validation | `exportJSON`, `importJSON`, `validateCircuitSchema`, `applyImportJson` | `tests.mjs` schema rejection + `tests.dom.mjs` modal test |
| LocalStorage persistence | `saveCircuitNow`, `scheduleSave`, `restoreCircuitOrDefault` | `tests.dom.mjs` storage verification |

---

## Test Commands & Actual Output

```bash
node --test challenge-5/tests.mjs challenge-5/tests.dom.mjs
```

Observed output (Node v24.18.0):
- `tests 11`, `pass 11`, `fail 0`, `skipped 0` (`99.03 ms`):
  - `9/9` engine unit tests in [tests.mjs](tests.mjs)
  - `2/2` DOM integration & standalone boot tests in [tests.dom.mjs](tests.dom.mjs)

## Known Limitations
- Automated DOM tests run in a lightweight Node DOM/SVG harness (`tests.dom.mjs`); real-browser pointer-drag pixel geometry should also be spot-checked in `qa-browser.html` or directly at `challenge-5/index.html`.
- `localStorage` persistence degrades gracefully to in-memory state if storage quota is exceeded or disabled.

## Official README Questions

1. **Two ticks of the SR-Latch:** `CircuitEngine.tick()` reads every node's inputs from `currentState`, computes into `nextState`, updates wire signals from the new outputs, then swaps the buffers. The first tick evaluates the latch from the prior S/R and feedback values; the second reads the first tick's settled outputs. Writing directly into live wire values would make later gates observe earlier gates' new values in the same pass, making feedback results depend on node iteration order instead of a coherent tick.
2. **Deleting a gate and importing IDs:** `deleteNode()` finds every incident wire and removes them via `deleteWire()`, clearing `wires`, `inputDriverMap`, both buffers' wire values, and the deleted node's buffer entries. Import validates and builds a temporary engine before replacing the current circuit, so any failed wire leaves the existing circuit unchanged. After success, `_idSeq` and `_wireSeq` are advanced; ID generation also checks existing maps before accepting an ID.

The official brief requests a genuine screenshot or short recording. No image or recording was present in the supplied repository; add evidence captured from the final deployed page before submission.
