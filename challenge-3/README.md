# Challenge 3 — PortalTab (200 PTS)

Distributed two-window browser ball physics over native `BroadcastChannel` with window geometry tracking, vertical coordinate translation, velocity preservation, atomic ACK handoff, and disconnect recovery.

## Files
- [index.html](index.html) — Arena header, interactive physics canvas, portal edge glow indicators, recovery overlay, topology/geometry inspector, and live protocol log.
- [styles.css](styles.css) — Self-contained dark portal theme (works standalone or inside the Mission Control suite).
- [engine.js](engine.js) — Pure ES6 physics step (`stepPhysics`), `translateBallToReceiver`, `resolvePortalNeighbors`, and `createPortalEngine` handoff state machine with zero DOM references.
- [app.js](app.js) — `BroadcastChannel` (`PROTOCOL_CHANNEL = 'script-wars-portaltab-v1'`) transport with `localStorage` fallback, `readGeometry()`, `requestAnimationFrame` renderer, heartbeat loop, and `mountSuiteNav()`.
- [tests.mjs](tests.mjs) — Engine unit tests (`node:test`).
- [tests.dom.mjs](tests.dom.mjs) — Two-window live `app.js` integration test over a shared `BroadcastChannel` bus.

---

## Technical Architecture & Deep-Dive Answers

### 1. Ownership Consistency, Duplicate Prevention & Timeout Rollback
**Relevant symbols:** `createPortalEngine()`, `state.ownership` (`'LOCAL' | 'OFFERING' | 'REMOTE'`), `state.epoch`, `state.pendingTransfer`, `state.seenTransfers`, `initiateHandoff()`, `handleMessage()`, `rollbackPendingTransfer()`, `resolveOwnershipConflict()`

- Only the window in `state.ownership === 'LOCAL'` simulates and renders the ball.
- When `stepPhysics()` returns `portalExit`, `initiateHandoff()` increments `state.epoch`, generates a unique `transferId` (`\${tabId}-e\${nextEpoch}-\${transferSeq}`), snapshots the ball, transitions to `'OFFERING'`, and transmits `BALL_OFFER`.
- On the receiver, `handleMessage()` validates `isValidBallOffer(msg)`, checks `state.seenTransfers.has(msg.transferId)` to deduplicate retransmissions (`state.stats.deduped += 1`), enforces `msg.epoch > state.epoch`, accepts ownership (`'LOCAL'`), and replies with `BALL_ACK`.
- On receiving `BALL_ACK`, the sender transitions to `'REMOTE'` and sets `state.ball = null`. If `BALL_ACK` does not arrive within `TRANSFER_TIMEOUT_MS` (`500` ms), `tickTimers()` executes `rollbackPendingTransfer('ack_timeout')`, restoring `'LOCAL'` ownership with an inward-bounced ball and emitting `BALL_CANCEL` so the receiver drops any late-accepted duplicate. Simultaneous split-brain claims are deterministically resolved via `resolveOwnershipConflict()` (highest `epoch`, then earliest `createdAt`, then lexical `tabId`).

### 2. Window Geometry Sync & Vertical Coordinate Translation
**Relevant symbols:** `readGeometry()`, `normalizeGeometry()`, `orderNodes()`, `resolvePortalNeighbors()`, `translateBallToReceiver()`, `computeVerticalOffset()`

- Every `HEARTBEAT_INTERVAL_MS` (`400` ms) and on `resize` / geometry change, `readGeometry()` captures `screenX`, `screenY`, `innerWidth`, `innerHeight`, `outerWidth`, `outerHeight`, and `canvasOffsetY` (accounting for browser top chrome `outerHeight - innerHeight` + `canvasWrap.getBoundingClientRect().top`).
- `orderNodes(selfNode, peers)` sorts live instances spatially by `slotMode` override (`'left' | 'auto' | 'right'`) and `geometry.screenX`, allowing `resolvePortalNeighbors()` to assign `leftPeer` and `rightPeer`.
- When crossing a portal edge, `translateBallToReceiver()` converts the ball's vertical position to global screen coordinates (`senderScreenY = sg.screenY + sg.canvasOffsetY + ball.y`), maps it into the receiver's canvas (`rawReceiverY = senderScreenY - (rg.screenY + rg.canvasOffsetY)`), clamps within `[r + 1, rg.canvasHeight - r - 1]`, and preserves exact `(vx, vy)`, `radius`, `color`, and `id`.

---

## Checkpoint Mapping

| Checkpoint | Implementation | Verification Evidence |
| --- | --- | --- |
| Same-origin two-window communication | `createTransport()` using `BroadcastChannel(PROTOCOL_CHANNEL)` | `tests.dom.mjs` two-instance bus test |
| Window discovery & peer heartbeat | `HELLO` / `HELLO_ACK` / `HEARTBEAT` (`400` ms) | `tests.mjs` + `tests.dom.mjs` (`#pt-peer-count === '1'`) |
| Window geometry tracking & portal ordering | `readGeometry()`, `orderNodes()`, `resolvePortalNeighbors()` | `tests.mjs` screenX & slotMode tests |
| Smooth ball physics & delta clamping | `stepPhysics()`, `MAX_DT_S = 0.05` | `tests.mjs` dt clamp & wall bounce tests |
| Side-to-side portal detection & cross-window handoff | `portalExit`, `BALL_OFFER`, `BALL_ACK`, `translateBallToReceiver()` | `tests.mjs` + `tests.dom.mjs` (`1 sent / 0 recv` ↔ `0 sent / 1 recv`) |
| Duplicate transfer prevention & rollback | `transferId`, `epoch`, `seenTransfers`, `rollbackPendingTransfer()`, `BALL_CANCEL` | `tests.mjs` dedup & timeout rollback tests |
| Peer disconnection detection & recovery | `PEER_STALE_TIMEOUT_MS` (`1500` ms), `BYE` on `pagehide`/`beforeunload`, `spawnOrRecallBall()` | `tests.mjs` + `tests.dom.mjs` recovery overlay test |

---

## Manual Two-Window Browser Testing Procedure

1. Serve the repository over HTTP (never `file://`):
   ```bash
   python3 -m http.server 8000
   ```
2. Open `http://localhost:8000/challenge-3/index.html` in Chrome, Brave, or Safari (Window A).
3. Click **Open Partner Window** (or open `http://localhost:8000/challenge-3/index.html` in a second browser window Window B on the same origin) and position Window A on the left and Window B on the right.
4. **Verify Discovery & Portal Edges:** Confirm both windows show `1` connected peer, Window A shows a glowing cyan right edge, and Window B shows a glowing violet left edge. *(If macOS tiles/clamps both windows at identical `screenX`, set Window A to `Force Left` and Window B to `Force Right` in the slot selector.)*
5. **Verify Bidirectional Handoff & Velocity/Y Translation:** Click **Send Through Portal** (or drag-flick the ball toward the glowing portal edge). Confirm the ball exits Window A, enters Window B at matching vertical height and velocity, and **never appears in both windows simultaneously**. Drag Window B vertically higher/lower by ~120px and verify the ball crosses at the adjusted screen-aligned Y height.
6. **Verify Disconnect Handling:** Close Window B while it holds the ball. Within `<= 1.5s` (immediately on `pagehide`), confirm Window A shows the disconnected peer recovery overlay and clicking **Recall Ball** spawns a local ball cleanly.
7. **Verify Console:** Open DevTools Console on both windows and confirm zero uncaught errors and zero failed asset requests.

---

## Test Commands & Actual Output

```bash
node --test challenge-3/tests.mjs challenge-3/tests.dom.mjs
```

Observed output (Node v24.18.0):
- `tests 8`, `pass 8`, `fail 0`, `skipped 0`:
  - `7/7` engine tests in [tests.mjs](tests.mjs)
  - `1/1` two-window `app.js` DOM + `BroadcastChannel` integration test in [tests.dom.mjs](tests.dom.mjs)

## Known Limitations
- True OS-level window geometry (`window.screenX`/`screenY`) cannot be measured in Node; `tests.dom.mjs` verifies the live `app.js` protocol with simulated window coordinates, so physical side-by-side window crossing should be verified using the manual two-window procedure above.
- `BroadcastChannel` requires both windows to share the exact same HTTP/HTTPS origin (`http://localhost:8000` is distinct from `http://127.0.0.1:8000`).

## Official README Questions

1. **What is sent on a crossing, and how is Y aligned?** `initiateHandoff()` creates a `BALL_OFFER` with `transferId`, `epoch`, `targetId`, `exitEdge`, a ball snapshot (position, velocity, radius, color and ID), `senderGeometry`, and a timestamp; `makeMessage()` adds protocol and sender identity. `translateBallToReceiver()` maps the sender's canvas Y through screen coordinates and the receiver's `canvasOffsetY`, then clamps to the receiver's playable height while retaining velocity.
2. **How is a duplicate prevented at the edge?** The owner changes from `LOCAL` to `OFFERING`, saves `pendingTransfer`, and stops simulating that ball while waiting for the ACK. The receiver records `transferId` in `seenTransfers` and rejects duplicate offers; an accepted ACK makes the sender `REMOTE` and clears its ball. A timeout rolls ownership back and emits `BALL_CANCEL`.

The official brief requests a genuine screenshot or short recording. No image or recording was present in the supplied repository; add evidence captured from the final deployed page before submission.
