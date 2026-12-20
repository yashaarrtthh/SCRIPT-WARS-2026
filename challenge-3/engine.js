/**
 * PortalTab — Pure Protocol, Geometry, Physics & Handoff State Machine
 * Pure ES6+ module with zero DOM/browser API dependencies.
 */

export const PROTOCOL_CHANNEL = 'script-wars-portaltab-v1';
export const PROTOCOL_VERSION = 1;

export const HEARTBEAT_INTERVAL_MS = 400;
export const PEER_STALE_TIMEOUT_MS = 1500;
export const TRANSFER_TIMEOUT_MS = 500;
export const HANDOFF_COOLDOWN_MS = 90;
export const MAX_DT_S = 0.05;
export const MAX_SEEN_TRANSFERS = 128;

export const GRAVITY_PX_S2 = 540;
export const FRICTION_PER_FRAME = 0.997;
export const FLOOR_RESTITUTION = 0.94;
export const WALL_RESTITUTION = 1.0;

export const DEFAULT_BALL_RADIUS = 18;
export const DEFAULT_BALL_COLOR = '#22d3ee';
export const MIN_SPEED = 140;
export const MAX_SPEED = 1450;

export const BALL_COLORS = Object.freeze([
  '#22d3ee', // cyan
  '#a78bfa', // violet
  '#34d399', // emerald
  '#38bdf8', // sky
  '#fbbf24', // amber
]);

/**
 * Clamp a number cleanly between min and max.
 */
export function clamp(value, min, max) {
  if (min > max) return (min + max) / 2;
  return Math.min(max, Math.max(min, value));
}

/**
 * Normalize window/canvas geometry record into safe finite numbers.
 */
export function normalizeGeometry(geo = {}) {
  const innerWidth = Math.max(120, Number.isFinite(geo.innerWidth) ? geo.innerWidth : 640);
  const innerHeight = Math.max(120, Number.isFinite(geo.innerHeight) ? geo.innerHeight : 420);
  const canvasWidth = Math.max(120, Number.isFinite(geo.canvasWidth) ? geo.canvasWidth : innerWidth);
  const canvasHeight = Math.max(120, Number.isFinite(geo.canvasHeight) ? geo.canvasHeight : innerHeight);
  return {
    screenX: Number.isFinite(geo.screenX) ? geo.screenX : 0,
    screenY: Number.isFinite(geo.screenY) ? geo.screenY : 0,
    innerWidth,
    innerHeight,
    outerWidth: Math.max(innerWidth, Number.isFinite(geo.outerWidth) ? geo.outerWidth : innerWidth),
    outerHeight: Math.max(innerHeight, Number.isFinite(geo.outerHeight) ? geo.outerHeight : innerHeight),
    canvasOffsetX: Number.isFinite(geo.canvasOffsetX) ? geo.canvasOffsetX : 0,
    canvasOffsetY: Number.isFinite(geo.canvasOffsetY) ? geo.canvasOffsetY : 0,
    canvasWidth,
    canvasHeight,
  };
}

/**
 * Normalize slot override mode.
 */
export function normalizeSlotMode(mode) {
  if (mode === 'left' || mode === 'right' || mode === 'auto') return mode;
  return 'auto';
}

function slotRank(mode) {
  if (mode === 'left') return -1;
  if (mode === 'right') return 1;
  return 0;
}

/**
 * Compute strict total ordering across self and all live peers.
 * Both windows are guaranteed to agree on relative left/right order:
 *   1. Manual slotMode ('left' < 'auto' < 'right')
 *   2. screenX ascending
 *   3. Horizontal center (screenX + innerWidth / 2) ascending
 *   4. Lexicographical tabId tie-break
 */
export function orderNodes(selfNode, peers) {
  const nodes = [selfNode, ...peers];
  nodes.sort((a, b) => {
    const rankDiff = slotRank(normalizeSlotMode(a.slotMode)) - slotRank(normalizeSlotMode(b.slotMode));
    if (rankDiff !== 0) return rankDiff;

    const ga = normalizeGeometry(a.geometry);
    const gb = normalizeGeometry(b.geometry);

    const xDiff = ga.screenX - gb.screenX;
    if (Math.abs(xDiff) > 0.5) return xDiff;

    const ca = ga.screenX + ga.innerWidth / 2;
    const cb = gb.screenX + gb.innerWidth / 2;
    const centerDiff = ca - cb;
    if (Math.abs(centerDiff) > 0.5) return centerDiff;

    return String(a.tabId).localeCompare(String(b.tabId));
  });
  return nodes;
}

/**
 * Resolve immediate left/right portal neighbors and conflict status for self.
 */
export function resolvePortalNeighbors(selfNode, peers) {
  if (!peers || peers.length === 0) {
    return {
      leftPeer: null,
      rightPeer: null,
      ordered: [selfNode],
      selfIndex: 0,
      role: 'SOLO',
      slotConflict: false,
    };
  }

  const ordered = orderNodes(selfNode, peers);
  const selfIndex = ordered.findIndex((n) => n.tabId === selfNode.tabId);
  const leftPeer = selfIndex > 0 ? ordered[selfIndex - 1] : null;
  const rightPeer = selfIndex < ordered.length - 1 ? ordered[selfIndex + 1] : null;

  let role = 'SOLO';
  if (leftPeer && rightPeer) role = 'MIDDLE';
  else if (rightPeer) role = 'LEFT';
  else if (leftPeer) role = 'RIGHT';

  const selfMode = normalizeSlotMode(selfNode.slotMode);
  const slotConflict =
    selfMode !== 'auto' && peers.some((p) => normalizeSlotMode(p.slotMode) === selfMode);

  return {
    leftPeer,
    rightPeer,
    ordered,
    selfIndex,
    role,
    slotConflict,
  };
}

/**
 * Compute vertical offset in screen pixels between two canvases' top edges.
 * Positive means peer's canvas top is lower on screen than self's canvas top.
 */
export function computeVerticalOffset(selfGeo, peerGeo) {
  const s = normalizeGeometry(selfGeo);
  const p = normalizeGeometry(peerGeo);
  const selfTop = s.screenY + s.canvasOffsetY;
  const peerTop = p.screenY + p.canvasOffsetY;
  return Math.round(peerTop - selfTop);
}

/**
 * Create a ball snapshot with clamped safe speed.
 */
export function createBall({
  x = 200,
  y = 180,
  vx = 380,
  vy = -170,
  radius = DEFAULT_BALL_RADIUS,
  color = DEFAULT_BALL_COLOR,
  id = 'ball-1',
} = {}) {
  const clamped = clampVelocity(vx, vy, MAX_SPEED);
  return {
    id,
    x: Number.isFinite(x) ? x : 200,
    y: Number.isFinite(y) ? y : 180,
    vx: clamped.vx,
    vy: clamped.vy,
    radius: Math.max(8, Math.min(48, Number.isFinite(radius) ? radius : DEFAULT_BALL_RADIUS)),
    color: typeof color === 'string' && color.length > 0 ? color : DEFAULT_BALL_COLOR,
  };
}

/**
 * Clamp velocity vector magnitude to maxSpeed while preserving angle.
 */
export function clampVelocity(vx, vy, maxSpeed = MAX_SPEED) {
  const safeVx = Number.isFinite(vx) ? vx : 0;
  const safeVy = Number.isFinite(vy) ? vy : 0;
  const speed = Math.hypot(safeVx, safeVy);
  if (speed > maxSpeed && speed > 0) {
    const scale = maxSpeed / speed;
    return { vx: safeVx * scale, vy: safeVy * scale };
  }
  return { vx: safeVx, vy: safeVy };
}

/**
 * Translate a ball from sender's screen/canvas space into receiver's canvas space.
 * Preserves exact velocity (vx, vy), radius, color, and id.
 * Maps vertical position using screenY + canvasOffsetY and clamps safely inside receiver height.
 */
export function translateBallToReceiver({
  ball,
  exitEdge,
  senderGeometry,
  receiverGeometry,
  entryInset = 2,
}) {
  const sg = normalizeGeometry(senderGeometry);
  const rg = normalizeGeometry(receiverGeometry);
  const r = ball.radius;

  // Global screen-space Y coordinate of ball center in sender
  const senderScreenY = sg.screenY + sg.canvasOffsetY + ball.y;
  // Convert to receiver canvas-local Y coordinate
  const rawReceiverY = senderScreenY - (rg.screenY + rg.canvasOffsetY);

  const minY = r + 1;
  const maxY = Math.max(minY, rg.canvasHeight - r - 1);
  const receiverY = clamp(rawReceiverY, minY, maxY);

  // Opposite edge of exitEdge is the entry edge
  const entryEdge = exitEdge === 'right' ? 'left' : 'right';
  const safeInset = Math.max(1, entryInset);
  const minX = r + safeInset;
  const maxX = Math.max(minX, rg.canvasWidth - r - safeInset);

  const receiverX =
    entryEdge === 'left'
      ? Math.min(minX, rg.canvasWidth / 2)
      : Math.max(maxX, rg.canvasWidth / 2);

  return {
    ball: {
      id: ball.id,
      x: receiverX,
      y: receiverY,
      vx: ball.vx,
      vy: ball.vy,
      radius: r,
      color: ball.color,
    },
    entryEdge,
    rawReceiverY,
    clamped: rawReceiverY < minY || rawReceiverY > maxY,
    senderScreenY,
  };
}

/**
 * Advance ball physics by dt seconds (clamped to MAX_DT_S).
 * Handles wall bounces on closed edges and detects portal exit on active edges.
 *
 * Returns:
 *   { ball, bouncedEdges: string[], portalExit: null | { edge, peerId, ball } }
 */
export function stepPhysics({
  ball,
  dt,
  width,
  height,
  leftPeer = null,
  rightPeer = null,
  gravityEnabled = false,
  gravity = GRAVITY_PX_S2,
  frictionEnabled = false,
  frictionPerFrame = FRICTION_PER_FRAME,
  speedScale = 1,
  handoffCooldownMs = 0,
}) {
  if (!ball) {
    return { ball: null, bouncedEdges: [], portalExit: null };
  }

  const clampedDt = clamp(Number.isFinite(dt) ? dt : 0, 0, MAX_DT_S);
  const effectiveDt = clampedDt * Math.max(0.1, Math.min(4, Number.isFinite(speedScale) ? speedScale : 1));
  const w = Math.max(ball.radius * 2 + 4, width);
  const h = Math.max(ball.radius * 2 + 4, height);
  const r = ball.radius;

  let { x, y, vx, vy } = ball;
  const bouncedEdges = [];

  if (gravityEnabled) {
    vy += gravity * effectiveDt;
  }

  if (frictionEnabled) {
    const damp = Math.pow(frictionPerFrame, effectiveDt * 60);
    vx *= damp;
    vy *= damp;
  }

  const clampedVel = clampVelocity(vx, vy, MAX_SPEED);
  vx = clampedVel.vx;
  vy = clampedVel.vy;

  x += vx * effectiveDt;
  y += vy * effectiveDt;

  // Top wall (always closed)
  if (y - r <= 0) {
    y = r;
    vy = Math.abs(vy) * (gravityEnabled ? FLOOR_RESTITUTION : WALL_RESTITUTION);
    bouncedEdges.push('top');
  }

  // Bottom wall (always closed)
  if (y + r >= h) {
    y = h - r;
    vy = -Math.abs(vy) * (gravityEnabled ? FLOOR_RESTITUTION : WALL_RESTITUTION);
    if (gravityEnabled && Math.abs(vy) < 18) {
      vy = 0;
    }
    bouncedEdges.push('bottom');
  }

  // Left wall or Left Portal
  if (x - r <= 0) {
    if (leftPeer && vx < 0 && handoffCooldownMs <= 0) {
      const exitBall = { ...ball, x: r, y: clamp(y, r, h - r), vx, vy };
      return {
        ball: exitBall,
        bouncedEdges,
        portalExit: { edge: 'left', peerId: leftPeer.tabId, ball: exitBall },
      };
    }
    x = r;
    vx = Math.abs(vx) * WALL_RESTITUTION;
    bouncedEdges.push('left');
  }

  // Right wall or Right Portal
  if (x + r >= w) {
    if (rightPeer && vx > 0 && handoffCooldownMs <= 0) {
      const exitBall = { ...ball, x: w - r, y: clamp(y, r, h - r), vx, vy };
      return {
        ball: exitBall,
        bouncedEdges,
        portalExit: { edge: 'right', peerId: rightPeer.tabId, ball: exitBall },
      };
    }
    x = w - r;
    vx = -Math.abs(vx) * WALL_RESTITUTION;
    bouncedEdges.push('right');
  }

  return {
    ball: { ...ball, x, y, vx, vy },
    bouncedEdges,
    portalExit: null,
  };
}

/**
 * Resolve ownership winner deterministically when two nodes both claim a ball.
 * Returns winning tabId.
 * Order of precedence:
 *   1. Higher epoch wins
 *   2. Earlier createdAt wins
 *   3. Lexicographically smaller tabId wins
 */
export function resolveOwnershipConflict(a, b) {
  const epochA = Number.isFinite(a.epoch) ? a.epoch : 0;
  const epochB = Number.isFinite(b.epoch) ? b.epoch : 0;
  if (epochA !== epochB) return epochA > epochB ? a.tabId : b.tabId;

  const createdA = Number.isFinite(a.createdAt) ? a.createdAt : Infinity;
  const createdB = Number.isFinite(b.createdAt) ? b.createdAt : Infinity;
  if (createdA !== createdB) return createdA < createdB ? a.tabId : b.tabId;

  return String(a.tabId).localeCompare(String(b.tabId)) <= 0 ? a.tabId : b.tabId;
}

/**
 * Validate incoming BALL_OFFER payload.
 */
export function isValidBallOffer(msg) {
  if (!msg || msg.type !== 'BALL_OFFER') return false;
  if (typeof msg.transferId !== 'string' || msg.transferId.length === 0) return false;
  if (typeof msg.fromId !== 'string' || msg.fromId.length === 0) return false;
  if (typeof msg.targetId !== 'string' || msg.targetId.length === 0) return false;
  if (!Number.isInteger(msg.epoch) || msg.epoch < 1) return false;
  if (msg.exitEdge !== 'left' && msg.exitEdge !== 'right') return false;
  const b = msg.ball;
  if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return false;
  if (!Number.isFinite(b.vx) || !Number.isFinite(b.vy)) return false;
  if (!Number.isFinite(b.radius) || b.radius <= 0) return false;
  return true;
}

/**
 * Validate peer heartbeat/hello base message.
 */
export function isValidPeerMessage(msg) {
  return Boolean(
    msg &&
      typeof msg === 'object' &&
      typeof msg.type === 'string' &&
      typeof msg.fromId === 'string' &&
      msg.fromId.length > 0 &&
      msg.protocol === PROTOCOL_CHANNEL
  );
}

/**
 * Pure deterministic PortalTab state machine.
 * All methods return `{ messages: Array<object>, events: Array<object>, ... }`
 * so transport (BroadcastChannel / tests) stays cleanly decoupled from logic.
 */
export function createPortalEngine({
  tabId,
  createdAt = 0,
  geometry = {},
  slotMode = 'auto',
  startWithBall = true,
  transferTimeoutMs = TRANSFER_TIMEOUT_MS,
  peerStaleTimeoutMs = PEER_STALE_TIMEOUT_MS,
  handoffCooldownMs = HANDOFF_COOLDOWN_MS,
  maxSeenTransfers = MAX_SEEN_TRANSFERS,
  initialBall = null,
} = {}) {
  if (!tabId || typeof tabId !== 'string') {
    throw new Error('tabId is required');
  }

  let transferSeq = 0;

  const state = {
    tabId,
    createdAt,
    geometry: normalizeGeometry(geometry),
    slotMode: normalizeSlotMode(slotMode),
    peers: new Map(), // tabId -> { tabId, createdAt, geometry, slotMode, ownership, ownerId, epoch, lastSeen, label }
    ownership: startWithBall ? 'LOCAL' : 'REMOTE', // 'LOCAL' | 'OFFERING' | 'REMOTE'
    ownerId: startWithBall ? tabId : null,
    epoch: startWithBall ? 1 : 0,
    ball: startWithBall
      ? createBall(
          initialBall || {
            x: normalizeGeometry(geometry).canvasWidth * 0.45,
            y: normalizeGeometry(geometry).canvasHeight * 0.45,
            vx: 360,
            vy: -165,
            radius: DEFAULT_BALL_RADIUS,
            color: DEFAULT_BALL_COLOR,
            id: `ball-${tabId}-1`,
          }
        )
      : null,
    pendingTransfer: null, // { transferId, epoch, targetId, exitEdge, startedAt, ballSnapshot }
    lastAcceptedTransferId: null,
    seenTransfers: new Map(), // transferId -> { outcome, epoch, entryEdge, ts }
    seenOrder: [],
    handoffCooldownMs: 0,
    peerDisconnectedWithBall: false,
    lastLostPeerId: null,
    stats: {
      sent: 0,
      received: 0,
      rollbacks: 0,
      deduped: 0,
      rejected: 0,
      lastRttMs: null,
    },
  };

  function recordSeen(transferId, info) {
    if (!state.seenTransfers.has(transferId)) {
      state.seenOrder.push(transferId);
      while (state.seenOrder.length > maxSeenTransfers) {
        const oldest = state.seenOrder.shift();
        state.seenTransfers.delete(oldest);
      }
    }
    state.seenTransfers.set(transferId, info);
  }

  function selfDescriptor() {
    return {
      tabId: state.tabId,
      createdAt: state.createdAt,
      geometry: state.geometry,
      slotMode: state.slotMode,
      ownership: state.ownership,
      ownerId: state.ownerId,
      epoch: state.epoch,
    };
  }

  function makeMessage(type, payload = {}) {
    return {
      protocol: PROTOCOL_CHANNEL,
      version: PROTOCOL_VERSION,
      type,
      fromId: state.tabId,
      ts: Date.now(),
      ...payload,
    };
  }

  function makeHelloPayload() {
    return {
      createdAt: state.createdAt,
      geometry: { ...state.geometry },
      slotMode: state.slotMode,
      ownership: state.ownership,
      ownerId: state.ownerId,
      epoch: state.epoch,
    };
  }

  function upsertPeer(msg, now) {
    const existing = state.peers.get(msg.fromId);
    const peer = {
      tabId: msg.fromId,
      createdAt: Number.isFinite(msg.createdAt) ? msg.createdAt : existing?.createdAt ?? now,
      geometry: msg.geometry ? normalizeGeometry(msg.geometry) : existing?.geometry ?? normalizeGeometry({}),
      slotMode: msg.slotMode ? normalizeSlotMode(msg.slotMode) : existing?.slotMode ?? 'auto',
      ownership: msg.ownership ?? existing?.ownership ?? 'REMOTE',
      ownerId: msg.ownerId !== undefined ? msg.ownerId : existing?.ownerId ?? null,
      epoch: Number.isFinite(msg.epoch) ? msg.epoch : existing?.epoch ?? 0,
      lastSeen: now,
    };
    state.peers.set(msg.fromId, peer);
    return { peer, isNew: !existing };
  }

  function getLivePeers() {
    return Array.from(state.peers.values());
  }

  function getNeighbors() {
    return resolvePortalNeighbors(selfDescriptor(), getLivePeers());
  }

  function reconcileConflictWithPeer(peer, events) {
    const selfClaimsBall = state.ownership === 'LOCAL' || state.ownership === 'OFFERING';
    const peerClaimsBall = peer.ownership === 'LOCAL' || peer.ownership === 'OFFERING';

    if (selfClaimsBall && peerClaimsBall) {
      const winner = resolveOwnershipConflict(selfDescriptor(), peer);
      if (winner !== state.tabId) {
        // Yield cleanly to avoid duplicate balls
        state.ownership = 'REMOTE';
        state.ownerId = peer.tabId;
        state.epoch = Math.max(state.epoch, peer.epoch);
        state.ball = null;
        state.pendingTransfer = null;
        state.peerDisconnectedWithBall = false;
        events.push({
          kind: 'YIELD_CONFLICT',
          detail: `Yielded ball ownership to ${peer.tabId} (epoch ${peer.epoch})`,
        });
      } else if (peer.epoch > state.epoch) {
        state.epoch = peer.epoch;
      }
    } else if (state.ownership === 'REMOTE' && peerClaimsBall) {
      if (peer.epoch >= state.epoch) {
        state.ownerId = peer.tabId;
        state.epoch = peer.epoch;
        state.peerDisconnectedWithBall = false;
      }
    } else if (state.ownership === 'REMOTE' && !peerClaimsBall && peer.ownerId && peer.ownerId !== state.tabId) {
      if (peer.epoch > state.epoch && state.peers.has(peer.ownerId)) {
        state.ownerId = peer.ownerId;
        state.epoch = peer.epoch;
      }
    }
  }

  function removePeer(peerId, reason, events) {
    const removed = state.peers.get(peerId);
    if (!removed) return false;
    state.peers.delete(peerId);

    const peerHeldBall =
      state.ownership === 'REMOTE' &&
      (state.ownerId === peerId || (state.peers.size === 0 && !state.ball));

    if (state.ownership === 'OFFERING' && state.pendingTransfer?.targetId === peerId) {
      // Immediately rollback transfer if target disappeared mid-flight
      rollbackPendingTransfer(reason === 'bye' ? 'peer_bye' : 'peer_stale', events);
    } else if (peerHeldBall) {
      state.peerDisconnectedWithBall = true;
      state.lastLostPeerId = peerId;
    }

    events.push({
      kind: reason === 'bye' ? 'PEER_BYE' : 'PEER_EXPIRED',
      peerId,
      hadBall: peerHeldBall,
      detail:
        reason === 'bye'
          ? `Peer ${peerId} closed${peerHeldBall ? ' while holding the ball' : ''}`
          : `Peer ${peerId} heartbeat timed out${peerHeldBall ? ' while holding the ball' : ''}`,
    });
    return true;
  }

  function rollbackPendingTransfer(reason, events, now = Date.now()) {
    const pending = state.pendingTransfer;
    if (!pending) return [];

    const snap = pending.ballSnapshot;
    const w = state.geometry.canvasWidth;
    const h = state.geometry.canvasHeight;
    const r = snap.radius;
    const bouncedVx = pending.exitEdge === 'right' ? -Math.abs(snap.vx) : Math.abs(snap.vx);
    const safeX =
      pending.exitEdge === 'right'
        ? Math.max(r + 1, w - r - 2)
        : Math.min(w - r - 1, r + 2);

    state.ball = {
      ...snap,
      x: clamp(safeX, r, Math.max(r, w - r)),
      y: clamp(snap.y, r, Math.max(r, h - r)),
      vx: bouncedVx,
    };
    state.ownership = 'LOCAL';
    state.ownerId = state.tabId;
    state.pendingTransfer = null;
    state.handoffCooldownMs = handoffCooldownMs;
    state.peerDisconnectedWithBall = false;
    state.stats.rollbacks += 1;

    recordSeen(pending.transferId, {
      outcome: 'rolled_back',
      epoch: pending.epoch,
      ts: now,
    });

    events.push({
      kind: 'ROLLBACK',
      transferId: pending.transferId,
      epoch: pending.epoch,
      reason,
      detail: `Transfer ${pending.transferId} rolled back (${reason}); local ownership restored`,
    });

    // Notify peer to drop in case BALL_OFFER arrived right before timeout/rollback
    return [
      makeMessage('BALL_CANCEL', {
        transferId: pending.transferId,
        epoch: pending.epoch,
        targetId: pending.targetId,
        reason,
      }),
    ];
  }

  return {
    state,

    setGeometry(geo) {
      state.geometry = normalizeGeometry(geo);
    },

    setSlotMode(mode) {
      state.slotMode = normalizeSlotMode(mode);
      return [makeMessage('HEARTBEAT', makeHelloPayload())];
    },

    createHelloMessage(now = Date.now()) {
      return { ...makeMessage('HELLO', makeHelloPayload()), ts: now };
    },

    createHeartbeatMessage(now = Date.now()) {
      return { ...makeMessage('HEARTBEAT', makeHelloPayload()), ts: now };
    },

    createByeMessage(now = Date.now()) {
      return {
        ...makeMessage('BYE', {
          ownerId: state.ownerId,
          ownership: state.ownership,
          epoch: state.epoch,
        }),
        ts: now,
      };
    },

    getLivePeers,
    getNeighbors,

    /**
     * Initiate a ball handoff to targetId over exitEdge.
     */
    initiateHandoff(ball, exitEdge, targetId, now = Date.now()) {
      if (state.ownership !== 'LOCAL' || !ball) {
        return { messages: [], events: [], started: false };
      }
      if (!state.peers.has(targetId)) {
        return { messages: [], events: [], started: false };
      }
      if (exitEdge !== 'left' && exitEdge !== 'right') {
        return { messages: [], events: [], started: false };
      }

      transferSeq += 1;
      const nextEpoch = state.epoch + 1;
      const transferId = `${state.tabId}-e${nextEpoch}-${transferSeq}`;
      const snapshot = { ...ball };

      state.epoch = nextEpoch;
      state.ownership = 'OFFERING';
      state.pendingTransfer = {
        transferId,
        epoch: nextEpoch,
        targetId,
        exitEdge,
        startedAt: now,
        ballSnapshot: snapshot,
      };
      // Hold ball snapshot locally (not simulated while awaiting ACK)
      state.ball = snapshot;

      const offerMsg = {
        ...makeMessage('BALL_OFFER', {
          transferId,
          epoch: nextEpoch,
          targetId,
          exitEdge,
          ball: snapshot,
          senderGeometry: { ...state.geometry },
        }),
        ts: now,
      };

      return {
        started: true,
        transferId,
        epoch: nextEpoch,
        messages: [offerMsg],
        events: [
          {
            kind: 'BALL_OFFER',
            transferId,
            epoch: nextEpoch,
            targetId,
            exitEdge,
            detail: `Offering ball to ${targetId} via ${exitEdge} (e${nextEpoch}, vx=${Math.round(ball.vx)}, vy=${Math.round(ball.vy)})`,
          },
        ],
      };
    },

    /**
     * Advance timers: transfer ACK timeout, stale peer heartbeat expiry, cooldown.
     */
    tickTimers(now = Date.now(), elapsedMs = 0) {
      const messages = [];
      const events = [];

      if (elapsedMs > 0 && state.handoffCooldownMs > 0) {
        state.handoffCooldownMs = Math.max(0, state.handoffCooldownMs - elapsedMs);
      }

      // Check pending BALL_OFFER timeout -> rollback ownership to LOCAL
      if (state.ownership === 'OFFERING' && state.pendingTransfer) {
        if (now - state.pendingTransfer.startedAt >= transferTimeoutMs) {
          messages.push(...rollbackPendingTransfer('ack_timeout', events, now));
        }
      }

      // Expire stale peers
      const staleIds = [];
      for (const [id, peer] of state.peers.entries()) {
        if (now - peer.lastSeen >= peerStaleTimeoutMs) {
          staleIds.push(id);
        }
      }
      for (const id of staleIds) {
        removePeer(id, 'stale', events);
      }

      return { messages, events };
    },

    /**
     * Step simulation physics when ball is LOCAL.
     * If ball crosses an active portal edge, atomically transitions to OFFERING and emits BALL_OFFER.
     */
    stepSimulation({
      dt,
      now = Date.now(),
      gravityEnabled = false,
      frictionEnabled = false,
      speedScale = 1,
    }) {
      const elapsedMs = clamp(Number.isFinite(dt) ? dt : 0, 0, MAX_DT_S) * 1000;
      const timerRes = this.tickTimers(now, elapsedMs);

      if (state.ownership !== 'LOCAL' || !state.ball) {
        return {
          messages: timerRes.messages,
          events: timerRes.events,
          bouncedEdges: [],
          portalExit: null,
          handoffStarted: false,
        };
      }

      const { leftPeer, rightPeer } = getNeighbors();
      const phys = stepPhysics({
        ball: state.ball,
        dt,
        width: state.geometry.canvasWidth,
        height: state.geometry.canvasHeight,
        leftPeer,
        rightPeer,
        gravityEnabled,
        frictionEnabled,
        speedScale,
        handoffCooldownMs: state.handoffCooldownMs,
      });

      if (phys.portalExit) {
        const handoff = this.initiateHandoff(
          phys.portalExit.ball,
          phys.portalExit.edge,
          phys.portalExit.peerId,
          now
        );
        return {
          messages: [...timerRes.messages, ...handoff.messages],
          events: [...timerRes.events, ...handoff.events],
          bouncedEdges: phys.bouncedEdges,
          portalExit: phys.portalExit,
          handoffStarted: handoff.started,
        };
      }

      state.ball = phys.ball;
      return {
        messages: timerRes.messages,
        events: timerRes.events,
        bouncedEdges: phys.bouncedEdges,
        portalExit: null,
        handoffStarted: false,
      };
    },

    /**
     * Explicitly spawn/relaunch or recall a ball locally with a higher epoch.
     * Emits BALL_CLAIMED so any connected peer cleanly transitions to REMOTE.
     */
    spawnOrRecallBall({
      x,
      y,
      vx,
      vy,
      radius = DEFAULT_BALL_RADIUS,
      color = DEFAULT_BALL_COLOR,
      reason = 'spawn',
      now = Date.now(),
    } = {}) {
      let maxEpoch = state.epoch;
      for (const peer of state.peers.values()) {
        if (peer.epoch > maxEpoch) maxEpoch = peer.epoch;
      }

      const nextEpoch = maxEpoch + 1;
      const w = state.geometry.canvasWidth;
      const h = state.geometry.canvasHeight;
      const ball = createBall({
        x: Number.isFinite(x) ? clamp(x, radius + 2, Math.max(radius + 2, w - radius - 2)) : w * 0.5,
        y: Number.isFinite(y) ? clamp(y, radius + 2, Math.max(radius + 2, h - radius - 2)) : h * 0.5,
        vx: Number.isFinite(vx) ? vx : 380,
        vy: Number.isFinite(vy) ? vy : -160,
        radius,
        color,
        id: `ball-${state.tabId}-e${nextEpoch}`,
      });

      state.ownership = 'LOCAL';
      state.ownerId = state.tabId;
      state.epoch = nextEpoch;
      state.ball = ball;
      state.pendingTransfer = null;
      state.peerDisconnectedWithBall = false;
      state.lastLostPeerId = null;
      state.handoffCooldownMs = handoffCooldownMs;

      return {
        ball,
        messages: [
          {
            ...makeMessage('BALL_CLAIMED', {
              epoch: nextEpoch,
              ownerId: state.tabId,
              reason,
            }),
            ts: now,
          },
        ],
        events: [
          {
            kind: reason === 'recall' ? 'BALL_RECALLED' : 'BALL_SPAWNED',
            epoch: nextEpoch,
            detail:
              reason === 'recall'
                ? `Recalled ball locally (e${nextEpoch})`
                : `Spawned ball locally (e${nextEpoch}, vx=${Math.round(ball.vx)}, vy=${Math.round(ball.vy)})`,
          },
        ],
      };
    },

    /**
     * Handle any incoming protocol message.
     * Guarantees idempotency, epoch monotonicity, and zero duplicate balls.
     */
    handleMessage(msg, now = Date.now()) {
      const messages = [];
      const events = [];

      if (!isValidPeerMessage(msg)) {
        return { messages, events, ignored: true };
      }

      // Never process our own broadcasts
      if (msg.fromId === state.tabId) {
        return { messages, events, ignored: true };
      }

      switch (msg.type) {
        case 'HELLO': {
          const { peer, isNew } = upsertPeer(msg, now);
          reconcileConflictWithPeer(peer, events);
          messages.push({ ...makeMessage('HELLO_ACK', makeHelloPayload()), ts: now });
          events.push({
            kind: 'HELLO',
            peerId: peer.tabId,
            detail: `${isNew ? 'Discovered' : 'Refreshed'} peer ${peer.tabId} (${Math.round(peer.geometry.screenX)}, ${Math.round(peer.geometry.screenY)})`,
          });
          return { messages, events, entry: null };
        }

        case 'HELLO_ACK': {
          const { peer, isNew } = upsertPeer(msg, now);
          reconcileConflictWithPeer(peer, events);
          events.push({
            kind: 'HELLO_ACK',
            peerId: peer.tabId,
            detail: `${isNew ? 'Linked with' : 'Synced'} peer ${peer.tabId}`,
          });
          return { messages, events, entry: null };
        }

        case 'HEARTBEAT': {
          const { peer, isNew } = upsertPeer(msg, now);
          reconcileConflictWithPeer(peer, events);
          if (isNew) {
            events.push({
              kind: 'HELLO',
              peerId: peer.tabId,
              detail: `Discovered peer ${peer.tabId} via heartbeat`,
            });
          }
          return { messages, events, entry: null };
        }

        case 'BYE': {
          removePeer(msg.fromId, 'bye', events);
          return { messages, events, entry: null };
        }

        case 'BALL_CLAIMED': {
          const { peer } = upsertPeer(msg, now);
          const claimedEpoch = Number.isInteger(msg.epoch) ? msg.epoch : 0;
          if (claimedEpoch > state.epoch || (claimedEpoch === state.epoch && msg.fromId < state.tabId)) {
            state.ownership = 'REMOTE';
            state.ownerId = peer.tabId;
            state.epoch = claimedEpoch;
            state.ball = null;
            state.pendingTransfer = null;
            state.peerDisconnectedWithBall = false;
            state.lastLostPeerId = null;
            events.push({
              kind: 'BALL_CLAIMED',
              peerId: peer.tabId,
              epoch: claimedEpoch,
              detail: `Peer ${peer.tabId} claimed ball (e${claimedEpoch}${msg.reason ? `, ${msg.reason}` : ''})`,
            });
          }
          return { messages, events, entry: null };
        }

        case 'BALL_OFFER': {
          if (!isValidBallOffer(msg)) {
            state.stats.rejected += 1;
            return { messages, events, ignored: true };
          }
          if (msg.targetId !== state.tabId) {
            return { messages, events, ignored: true };
          }

          upsertPeer(
            {
              fromId: msg.fromId,
              geometry: msg.senderGeometry,
              epoch: msg.epoch,
              ownership: 'OFFERING',
              ownerId: msg.fromId,
            },
            now
          );

          // Deduplicate repeated transferId (never spawn a second ball)
          if (state.seenTransfers.has(msg.transferId)) {
            const prev = state.seenTransfers.get(msg.transferId);
            state.stats.deduped += 1;
            const accepted = prev.outcome === 'accepted';
            messages.push({
              ...makeMessage('BALL_ACK', {
                transferId: msg.transferId,
                epoch: msg.epoch,
                targetId: msg.fromId,
                accepted,
                duplicate: true,
                entryEdge: prev.entryEdge ?? null,
                reason: accepted ? 'duplicate_accepted' : 'duplicate_rejected',
              }),
              ts: now,
            });
            events.push({
              kind: 'DEDUPED',
              transferId: msg.transferId,
              epoch: msg.epoch,
              detail: `Deduplicated BALL_OFFER ${msg.transferId} (re-sent ACK=${accepted})`,
            });
            return { messages, events, entry: null };
          }

          // Enforce monotonic epoch check (must be strictly greater than our current epoch)
          if (msg.epoch <= state.epoch) {
            state.stats.rejected += 1;
            recordSeen(msg.transferId, { outcome: 'rejected_stale', epoch: msg.epoch, ts: now });
            messages.push({
              ...makeMessage('BALL_ACK', {
                transferId: msg.transferId,
                epoch: msg.epoch,
                targetId: msg.fromId,
                accepted: false,
                reason: 'stale_epoch',
              }),
              ts: now,
            });
            events.push({
              kind: 'REJECTED',
              transferId: msg.transferId,
              epoch: msg.epoch,
              detail: `Rejected stale BALL_OFFER ${msg.transferId} (e${msg.epoch} <= e${state.epoch})`,
            });
            return { messages, events, entry: null };
          }

          // Translate vertical coordinate & preserve velocity/radius/color
          const translated = translateBallToReceiver({
            ball: msg.ball,
            exitEdge: msg.exitEdge,
            senderGeometry: msg.senderGeometry,
            receiverGeometry: state.geometry,
          });

          // Commit atomic local ownership
          state.ownership = 'LOCAL';
          state.ownerId = state.tabId;
          state.epoch = msg.epoch;
          state.ball = translated.ball;
          state.pendingTransfer = null;
          state.lastAcceptedTransferId = msg.transferId;
          state.handoffCooldownMs = handoffCooldownMs;
          state.peerDisconnectedWithBall = false;
          state.lastLostPeerId = null;
          state.stats.received += 1;

          recordSeen(msg.transferId, {
            outcome: 'accepted',
            epoch: msg.epoch,
            entryEdge: translated.entryEdge,
            ts: now,
          });

          messages.push({
            ...makeMessage('BALL_ACK', {
              transferId: msg.transferId,
              epoch: msg.epoch,
              targetId: msg.fromId,
              accepted: true,
              entryEdge: translated.entryEdge,
              receiverY: Math.round(translated.ball.y),
              clamped: translated.clamped,
            }),
            ts: now,
          });

          events.push({
            kind: 'BALL_RECEIVED',
            transferId: msg.transferId,
            epoch: msg.epoch,
            entryEdge: translated.entryEdge,
            detail: `Accepted ball from ${msg.fromId} on ${translated.entryEdge} (e${msg.epoch}, y=${Math.round(translated.ball.y)}${translated.clamped ? ' clamped' : ''})`,
          });

          return {
            messages,
            events,
            entry: {
              edge: translated.entryEdge,
              x: translated.ball.x,
              y: translated.ball.y,
              color: translated.ball.color,
            },
          };
        }

        case 'BALL_ACK': {
          if (msg.targetId !== state.tabId) {
            return { messages, events, ignored: true };
          }

          const pending = state.pendingTransfer;
          if (!pending || pending.transferId !== msg.transferId) {
            // Late or duplicate ACK after rollback/completion — safely ignore
            state.stats.deduped += 1;
            events.push({
              kind: 'ACK_IGNORED',
              transferId: msg.transferId,
              detail: `Ignored stale/duplicate BALL_ACK ${msg.transferId}`,
            });
            return { messages, events, entry: null };
          }

          const rttMs = Math.max(0, Math.round(now - pending.startedAt));
          state.stats.lastRttMs = rttMs;

          if (msg.accepted) {
            state.ownership = 'REMOTE';
            state.ownerId = msg.fromId;
            state.ball = null;
            state.pendingTransfer = null;
            state.peerDisconnectedWithBall = false;
            state.stats.sent += 1;

            recordSeen(pending.transferId, {
              outcome: 'acked',
              epoch: pending.epoch,
              ts: now,
            });

            events.push({
              kind: 'BALL_ACK',
              transferId: msg.transferId,
              epoch: pending.epoch,
              rttMs,
              detail: `ACK confirmed by ${msg.fromId} (e${pending.epoch}, ${rttMs}ms RTT)`,
            });
          } else {
            // Receiver explicitly rejected — rollback immediately
            messages.push(...rollbackPendingTransfer(msg.reason || 'rejected', events, now));
          }

          return { messages, events, entry: null };
        }

        case 'BALL_CANCEL': {
          if (msg.targetId !== state.tabId) {
            return { messages, events, ignored: true };
          }
          // If sender rolled back a transfer we had just accepted, yield immediately to prevent duplicates
          if (state.lastAcceptedTransferId === msg.transferId && state.ownership === 'LOCAL') {
            state.ownership = 'REMOTE';
            state.ownerId = msg.fromId;
            state.ball = null;
            state.lastAcceptedTransferId = null;
            events.push({
              kind: 'BALL_CANCEL',
              transferId: msg.transferId,
              detail: `Canceled transfer ${msg.transferId} per sender rollback (${msg.reason || 'timeout'})`,
            });
          }
          return { messages, events, entry: null };
        }

        default:
          return { messages, events, ignored: true };
      }
    },
  };
}
