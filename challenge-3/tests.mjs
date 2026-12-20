import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MAX_DT_S,
  PEER_STALE_TIMEOUT_MS,
  TRANSFER_TIMEOUT_MS,
  orderNodes,
  resolvePortalNeighbors,
  translateBallToReceiver,
  stepPhysics,
  createPortalEngine,
} from './engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function connectPair(winA, winB, now = 1000) {
  const helloA = winA.createHelloMessage(now);
  const resB = winB.handleMessage(helloA, now);
  for (const m of resB.messages) {
    winA.handleMessage(m, now);
  }
  const helloB = winB.createHelloMessage(now);
  const resA = winA.handleMessage(helloB, now);
  for (const m of resA.messages) {
    winB.handleMessage(m, now);
  }
}

test('PortalTab: peer discovery, spatial ordering by screenX, and manual slotMode override', () => {
  const left = createPortalEngine({
    tabId: 'tab-left',
    createdAt: 100,
    geometry: { screenX: 0, screenY: 100, canvasWidth: 600, canvasHeight: 500 },
    startWithBall: true,
  });
  const right = createPortalEngine({
    tabId: 'tab-right',
    createdAt: 200,
    geometry: { screenX: 620, screenY: 100, canvasWidth: 600, canvasHeight: 500 },
    startWithBall: false,
  });

  connectPair(left, right, 1000);

  const leftNeighbors = left.getNeighbors();
  assert.equal(leftNeighbors.leftPeer, null);
  assert.equal(leftNeighbors.rightPeer?.tabId, 'tab-right');

  const rightNeighbors = right.getNeighbors();
  assert.equal(rightNeighbors.leftPeer?.tabId, 'tab-left');
  assert.equal(rightNeighbors.rightPeer, null);

  // Manual slotMode override works even when screenX is identical
  const ordered = orderNodes(
    { tabId: 'a', createdAt: 1, slotMode: 'right', geometry: { screenX: 0 } },
    [{ tabId: 'b', createdAt: 2, slotMode: 'left', geometry: { screenX: 0 } }],
  );
  assert.deepEqual(ordered.map((n) => n.tabId), ['b', 'a']);

  const neighbors = resolvePortalNeighbors(
    { tabId: 'a', createdAt: 1, slotMode: 'right', geometry: { screenX: 0 } },
    [{ tabId: 'b', createdAt: 2, slotMode: 'left', geometry: { screenX: 0 } }],
  );
  assert.equal(neighbors.leftPeer?.tabId, 'b');
  assert.equal(neighbors.rightPeer, null);
});

test('PortalTab: vertical coordinate translation across mismatched window heights & screenY', () => {
  const res = translateBallToReceiver({
    ball: { id: 'b1', x: 580, y: 200, vx: 420, vy: -115, radius: 18, color: '#22d3ee' },
    exitEdge: 'right',
    senderGeometry: { screenX: 0, screenY: 100, canvasOffsetY: 80, canvasWidth: 600, canvasHeight: 500 },
    receiverGeometry: { screenX: 620, screenY: 150, canvasOffsetY: 80, canvasWidth: 500, canvasHeight: 400 },
  });

  // Sender screen Y = 100 + 80 + 200 = 380; Receiver local Y = 380 - (150 + 80) = 150
  assert.equal(res.entryEdge, 'left');
  assert.equal(res.ball.y, 150);
  assert.equal(res.clamped, false);
  // Exact velocity, radius, color preserved
  assert.equal(res.ball.vx, 420);
  assert.equal(res.ball.vy, -115);
  assert.equal(res.ball.radius, 18);
  assert.equal(res.ball.color, '#22d3ee');

  // Out-of-bounds vertical coordinate clamps safely inside receiver canvas
  const clamped = translateBallToReceiver({
    ball: { id: 'b1', x: 580, y: 490, vx: 300, vy: 10, radius: 18, color: '#22d3ee' },
    exitEdge: 'right',
    senderGeometry: { screenX: 0, screenY: 400, canvasOffsetY: 60, canvasWidth: 600, canvasHeight: 500 },
    receiverGeometry: { screenX: 600, screenY: 50, canvasOffsetY: 60, canvasWidth: 500, canvasHeight: 300 },
  });
  assert.equal(clamped.clamped, true);
  assert.equal(clamped.ball.y, 300 - 18 - 1);
});

test('PortalTab: closed walls bounce while active portal edge triggers portalExit', () => {
  const ball = { id: 'b1', x: 580, y: 200, vx: 500, vy: 0, radius: 18, color: '#22d3ee' };

  // No right peer -> bounces off right wall
  const bounce = stepPhysics({
    ball,
    dt: 0.02,
    width: 600,
    height: 400,
    leftPeer: null,
    rightPeer: null,
  });
  assert.equal(bounce.portalExit, null);
  assert.ok(bounce.bouncedEdges.includes('right'));
  assert.ok(bounce.ball.vx < 0);

  // With right peer -> triggers portalExit on right edge preserving positive vx
  const exit = stepPhysics({
    ball,
    dt: 0.02,
    width: 600,
    height: 400,
    leftPeer: null,
    rightPeer: { tabId: 'tab-right' },
  });
  assert.equal(exit.portalExit?.edge, 'right');
  assert.equal(exit.portalExit?.peerId, 'tab-right');
  assert.equal(exit.portalExit?.ball.vx, 500);
});

test('PortalTab: bidirectional handoff with ACK confirmation and duplicate BALL_OFFER deduplication', () => {
  const left = createPortalEngine({
    tabId: 'tab-left',
    createdAt: 100,
    geometry: { screenX: 0, screenY: 100, canvasOffsetY: 60, canvasWidth: 600, canvasHeight: 500 },
    startWithBall: true,
    initialBall: { x: 580, y: 250, vx: 400, vy: 90, radius: 18, color: '#a78bfa' },
  });
  const right = createPortalEngine({
    tabId: 'tab-right',
    createdAt: 200,
    geometry: { screenX: 600, screenY: 100, canvasOffsetY: 60, canvasWidth: 600, canvasHeight: 500 },
    startWithBall: false,
  });

  connectPair(left, right, 1000);

  // Step left until ball crosses right portal
  const step = left.stepSimulation({ dt: 0.02, now: 1020 });
  assert.equal(step.handoffStarted, true);
  assert.equal(left.state.ownership, 'OFFERING');

  const offer = step.messages.find((m) => m.type === 'BALL_OFFER');
  assert.ok(offer, 'BALL_OFFER must be emitted');

  // Deliver offer to right -> right becomes LOCAL and emits BALL_ACK
  const rightRes = right.handleMessage(offer, 1025);
  assert.equal(right.state.ownership, 'LOCAL');
  assert.equal(right.state.ball.vx, 400);
  assert.equal(right.state.ball.vy, 90);

  const ack = rightRes.messages.find((m) => m.type === 'BALL_ACK');
  assert.ok(ack, 'BALL_ACK must be emitted');

  // Deliver ACK to left -> left becomes REMOTE with null ball (zero duplicates)
  left.handleMessage(ack, 1030);
  assert.equal(left.state.ownership, 'REMOTE');
  assert.equal(left.state.ball, null);

  // Re-delivering duplicate BALL_OFFER must be deduped and NOT spawn a second ball
  const dupRes = right.handleMessage(offer, 1035);
  assert.equal(right.state.stats.deduped, 1);
  assert.equal(dupRes.messages.find((m) => m.type === 'BALL_ACK')?.accepted, true);
});

test('PortalTab: transfer ACK timeout rolls back to LOCAL ownership and emits BALL_CANCEL', () => {
  const left = createPortalEngine({
    tabId: 'tab-left',
    createdAt: 100,
    geometry: { screenX: 0, screenY: 100, canvasWidth: 600, canvasHeight: 500 },
    startWithBall: true,
    initialBall: { x: 580, y: 200, vx: 400, vy: 0, radius: 18 },
  });
  const right = createPortalEngine({
    tabId: 'tab-right',
    createdAt: 200,
    geometry: { screenX: 600, screenY: 100, canvasWidth: 600, canvasHeight: 500 },
    startWithBall: false,
  });

  connectPair(left, right, 1000);

  const step = left.stepSimulation({ dt: 0.02, now: 1020 });
  assert.equal(step.handoffStarted, true);
  assert.equal(left.state.ownership, 'OFFERING');

  // No ACK arrives before TRANSFER_TIMEOUT_MS -> rollback restores LOCAL ball bounced inward
  const timerRes = left.tickTimers(1020 + TRANSFER_TIMEOUT_MS + 10, 16);
  assert.equal(left.state.ownership, 'LOCAL');
  assert.ok(left.state.ball);
  assert.ok(left.state.ball.vx < 0, 'rolled back ball should bounce inward');
  assert.equal(left.state.stats.rollbacks, 1);
  assert.ok(timerRes.messages.some((m) => m.type === 'BALL_CANCEL'));
});

test('PortalTab: peer heartbeat expiry and BYE detect disconnection cleanly', () => {
  const left = createPortalEngine({
    tabId: 'tab-left',
    createdAt: 100,
    geometry: { screenX: 0, screenY: 100, canvasWidth: 600, canvasHeight: 500 },
    startWithBall: false,
  });
  const right = createPortalEngine({
    tabId: 'tab-right',
    createdAt: 200,
    geometry: { screenX: 600, screenY: 100, canvasWidth: 600, canvasHeight: 500 },
    startWithBall: true,
  });

  connectPair(left, right, 1000);
  assert.equal(left.getLivePeers().length, 1);

  // Stale heartbeat expiry while peer held the ball
  const expired = left.tickTimers(1000 + PEER_STALE_TIMEOUT_MS + 50, 16);
  assert.equal(left.getLivePeers().length, 0);
  assert.equal(left.state.peerDisconnectedWithBall, true);
  assert.ok(expired.events.some((e) => e.kind === 'PEER_EXPIRED' && e.hadBall));

  // Reconnect and test explicit BYE
  connectPair(left, right, 3000);
  assert.equal(left.getLivePeers().length, 1);
  const byeRes = left.handleMessage(right.createByeMessage(3010), 3010);
  assert.equal(left.getLivePeers().length, 0);
  assert.ok(byeRes.events.some((e) => e.kind === 'PEER_BYE'));
});

test('PortalTab: clamps huge dt to MAX_DT_S and keeps engine.js free of DOM references', () => {
  const ball = { id: 'b1', x: 100, y: 200, vx: 200, vy: 0, radius: 18, color: '#22d3ee' };
  const res = stepPhysics({
    ball,
    dt: 5.0, // Huge frame pause
    width: 600,
    height: 400,
  });
  // Max advance is 200 * MAX_DT_S = 10px
  assert.equal(res.ball.x, 100 + 200 * MAX_DT_S);

  const src = fs.readFileSync(path.join(__dirname, 'engine.js'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  assert.equal(/\b(document|window|HTMLElement|localStorage|BroadcastChannel)\b/.test(src), false);
});
