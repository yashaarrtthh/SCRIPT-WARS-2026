/**
 * PortalTab — Distributed Browser Window Transport, Canvas Renderer & UI Controller
 * Uses native BroadcastChannel with localStorage fallback if unavailable.
 */

import {
  PROTOCOL_CHANNEL,
  HEARTBEAT_INTERVAL_MS,
  PEER_STALE_TIMEOUT_MS,
  TRANSFER_TIMEOUT_MS,
  MAX_DT_S,
  BALL_COLORS,
  createPortalEngine,
  computeVerticalOffset,
} from './engine.js';

const STORAGE_FALLBACK_KEY = 'portaltab-fallback-msg-v1';
const MAX_TRAIL_POINTS = 28;
const MAX_LOG_ENTRIES = 90;

/* ---------- Utilities ---------- */
function generateTabId() {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(2);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  }
  return Math.floor(Math.random() * 0xffff).toString(16).padStart(4, '0').toUpperCase();
}

function formatTime(ts = Date.now()) {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function shortId(id) {
  return id ? String(id).replace(/^tab-/, '') : '—';
}

/* ---------- Transport Layer (BroadcastChannel + localStorage fallback) ---------- */
function createTransport(onMessage) {
  let closed = false;
  let seq = 0;

  if (typeof BroadcastChannel === 'function') {
    try {
      const channel = new BroadcastChannel(PROTOCOL_CHANNEL);
      channel.onmessage = (event) => {
        if (!closed && event && event.data) {
          onMessage(event.data);
        }
      };
      return {
        mode: 'BroadcastChannel',
        isFallback: false,
        send(msg) {
          if (closed) return;
          try {
            channel.postMessage(msg);
          } catch {
            // Swallow if channel closed during unload
          }
        },
        close() {
          if (closed) return;
          closed = true;
          try {
            channel.close();
          } catch {
            // ignore
          }
        },
      };
    } catch {
      // Fall through to localStorage fallback
    }
  }

  // Fallback for environments where BroadcastChannel is unavailable
  const handleStorage = (event) => {
    if (closed || event.key !== STORAGE_FALLBACK_KEY || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue);
      if (parsed && parsed.payload) onMessage(parsed.payload);
    } catch {
      // Ignore malformed storage entries
    }
  };

  window.addEventListener('storage', handleStorage);

  return {
    mode: 'localStorage fallback',
    isFallback: true,
    send(msg) {
      if (closed) return;
      seq += 1;
      try {
        localStorage.setItem(
          STORAGE_FALLBACK_KEY,
          JSON.stringify({ nonce: `${Date.now()}-${seq}-${Math.random()}`, payload: msg })
        );
      } catch {
        // Ignore quota / privacy mode failures
      }
    },
    close() {
      if (closed) return;
      closed = true;
      window.removeEventListener('storage', handleStorage);
    },
  };
}

/* ---------- DOM References ---------- */
const els = {
  transportPill: document.getElementById('pt-transport-pill'),
  roleBadge: document.getElementById('pt-role-badge'),
  tabBadge: document.getElementById('pt-tab-badge'),
  connBadge: document.getElementById('pt-conn-badge'),
  connText: document.getElementById('pt-conn-text'),
  fallbackBanner: document.getElementById('pt-fallback-banner'),
  fallbackText: document.getElementById('pt-fallback-text'),
  conflictBanner: document.getElementById('pt-conflict-banner'),

  btnOpenPartner: document.getElementById('btn-open-partner'),
  btnSpawn: document.getElementById('btn-spawn'),
  btnSendPortal: document.getElementById('btn-send-portal'),
  btnRecall: document.getElementById('btn-recall'),
  btnOverlayRecall: document.getElementById('btn-overlay-recall'),
  btnPause: document.getElementById('btn-pause'),
  btnGravity: document.getElementById('btn-gravity'),
  btnFriction: document.getElementById('btn-friction'),
  selectSpeed: document.getElementById('select-speed'),
  selectSlot: document.getElementById('select-slot'),

  ownerSummary: document.getElementById('pt-owner-summary'),
  canvasWrap: document.getElementById('pt-canvas-wrap'),
  canvas: document.getElementById('pt-canvas'),
  edgeLeft: document.getElementById('pt-edge-left'),
  edgeRight: document.getElementById('pt-edge-right'),
  recoveryOverlay: document.getElementById('pt-recovery-overlay'),
  recoveryDetail: document.getElementById('pt-recovery-detail'),

  peerCount: document.getElementById('pt-peer-count'),
  topologyMap: document.getElementById('pt-topology-map'),
  kvPos: document.getElementById('kv-pos'),
  kvSize: document.getElementById('kv-size'),
  kvOffset: document.getElementById('kv-offset'),
  kvRtt: document.getElementById('kv-rtt'),
  kvTransferState: document.getElementById('kv-transfer-state'),
  kvTransfers: document.getElementById('kv-transfers'),
  kvSafety: document.getElementById('kv-safety'),

  btnClearLog: document.getElementById('btn-clear-log'),
  logList: document.getElementById('pt-log-list'),
};

const ctx = els.canvas.getContext('2d');

/* ---------- Instance Identity & Geometry ---------- */
const tabId = `tab-${generateTabId()}`;
const createdAt = Date.now();
const params = new URLSearchParams(window.location.search);
const isPartnerPopup = params.get('partner') === '1';

function readGeometry() {
  const rect = els.canvasWrap.getBoundingClientRect();
  const innerWidth = Math.max(120, Math.round(window.innerWidth || rect.width || 640));
  const innerHeight = Math.max(120, Math.round(window.innerHeight || rect.height || 420));
  const outerWidth = Math.max(innerWidth, Math.round(window.outerWidth || innerWidth));
  const outerHeight = Math.max(innerHeight, Math.round(window.outerHeight || innerHeight));
  // Include top browser chrome height (title bar / tabs / bookmarks) so popups & tabs align accurately
  const chromeTop = Math.max(0, outerHeight - innerHeight);
  return {
    screenX: Number.isFinite(window.screenX) ? window.screenX : window.screenLeft || 0,
    screenY: Number.isFinite(window.screenY) ? window.screenY : window.screenTop || 0,
    innerWidth,
    innerHeight,
    outerWidth,
    outerHeight,
    canvasOffsetX: Math.round(rect.left || 0),
    canvasOffsetY: Math.round(chromeTop + (rect.top || 0)),
    canvasWidth: Math.max(120, Math.round(rect.width || 640)),
    canvasHeight: Math.max(120, Math.round(rect.height || 400)),
  };
}

/* ---------- State ---------- */
const engine = createPortalEngine({
  tabId,
  createdAt,
  geometry: readGeometry(),
  slotMode: 'auto',
  startWithBall: !isPartnerPopup, // Opened partner yields ball immediately to parent window
  transferTimeoutMs: TRANSFER_TIMEOUT_MS,
  peerStaleTimeoutMs: PEER_STALE_TIMEOUT_MS,
});

const ui = {
  paused: false,
  gravityEnabled: false,
  frictionEnabled: false,
  speedScale: 1,
  colorIndex: 0,
  trail: [],
  iceParticles: [],
  lastIceTrailAt: 0,
  ripples: [], // { x, y, r, maxR, alpha, color }
  wallFlashes: { left: 0, right: 0, top: 0, bottom: 0 },
  drag: null, // { active, startX, startY, curX, curY }
  lastGeoSignature: '',
  lastFrameTime: performance.now(),
  byeSent: false,
  logCount: 0,
  connectionLogActive: false,
  topologySignature: '',
};

let transport = null;
let rafId = 0;
let heartbeatTimer = 0;
let lastUiSync = 0;

/* ---------- Logging ---------- */
const IMPORTANT_EVENTS = Object.freeze({
  HELLO: { title: 'Connected', detail: 'Partner window linked', tone: 'hello', connection: 'up' },
  HELLO_ACK: { title: 'Connected', detail: 'Partner window linked', tone: 'hello', connection: 'up' },
  BALL_OFFER: { title: 'Ball sent', detail: 'Motion handed to the partner window', tone: 'offer' },
  BALL_RECEIVED: { title: 'Ball received', detail: 'Motion arrived from the partner window', tone: 'ack' },
  PEER_BYE: { title: 'Connection lost', detail: 'Partner window closed', tone: 'err', connection: 'down' },
  PEER_EXPIRED: { title: 'Connection lost', detail: 'Partner window stopped responding', tone: 'err', connection: 'down' },
  ROLLBACK: { title: 'Transfer recovered', detail: 'The ball returned safely', tone: 'warn' },
});

function appendLog(tag) {
  const event = IMPORTANT_EVENTS[tag];
  if (!event) return;
  if (event.connection === 'up') {
    if (engine.getLivePeers().length === 0 || ui.connectionLogActive) return;
    ui.connectionLogActive = true;
  } else if (event.connection === 'down') {
    if (!ui.connectionLogActive) return;
    ui.connectionLogActive = false;
  }

  if (ui.logCount === 0) {
    els.logList.textContent = '';
  }
  ui.logCount += 1;

  const item = document.createElement('div');
  item.className = `pt-log-item pt-log-item--${event.tone}`;

  const timeEl = document.createElement('span');
  timeEl.className = 'pt-log-item__time';
  timeEl.textContent = formatTime();

  const bodyEl = document.createElement('div');
  bodyEl.className = 'pt-log-item__body';

  const tagEl = document.createElement('span');
  tagEl.className = 'pt-log-item__tag';
  tagEl.textContent = event.title;

  const txtEl = document.createElement('span');
  txtEl.textContent = event.detail;

  bodyEl.append(tagEl, txtEl);
  item.append(timeEl, bodyEl);
  els.logList.prepend(item);

  while (els.logList.children.length > MAX_LOG_ENTRIES) {
    els.logList.lastElementChild.remove();
  }
}

function emitMessages(messages) {
  if (!messages || messages.length === 0) return;
  for (const msg of messages) {
    transport.send(msg);
  }
}

function emitEvents(events) {
  if (!events || events.length === 0) return;
  for (const ev of events) {
    appendLog(ev.kind, ev.detail);
  }
}

function spawnRipple(x, y, color = '#76ddf5', maxR = 96) {
  ui.ripples.push({ x, y, r: 10, maxR, alpha: 0.9, color });
}

function spawnIceBurst(x, y, count = 10) {
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.28;
    const speed = 26 + Math.random() * 62;
    ui.iceParticles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      age: 0,
      lifetime: 420 + Math.random() * 360,
      radius: 1 + Math.random() * 1.8,
    });
  }
  if (ui.iceParticles.length > 42) {
    ui.iceParticles.splice(0, ui.iceParticles.length - 42);
  }
}

function spawnIceTrailShard(ball, now) {
  const speed = Math.hypot(ball.vx, ball.vy);
  if (ui.paused || speed < 140 || now - ui.lastIceTrailAt < 260) return;

  const angle = Math.atan2(ball.vy, ball.vx) + Math.PI + (Math.random() - 0.5) * 0.8;
  const shardSpeed = 24 + Math.random() * 30;
  ui.iceParticles.push({
    x: ball.x - (ball.vx / speed) * ball.radius * 0.72,
    y: ball.y - (ball.vy / speed) * ball.radius * 0.72,
    vx: Math.cos(angle) * shardSpeed,
    vy: Math.sin(angle) * shardSpeed,
    age: 0,
    lifetime: 360 + Math.random() * 260,
    radius: 1 + Math.random() * 1.4,
  });
  if (ui.iceParticles.length > 42) ui.iceParticles.shift();
  ui.lastIceTrailAt = now;
}

/* ---------- Canvas Sizing (DPR-Aware) ---------- */
function resizeCanvas() {
  const rect = els.canvasWrap.getBoundingClientRect();
  const w = Math.max(120, Math.round(rect.width));
  const h = Math.max(120, Math.round(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  if (els.canvas.width !== Math.round(w * dpr) || els.canvas.height !== Math.round(h * dpr)) {
    els.canvas.width = Math.round(w * dpr);
    els.canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  engine.setGeometry(readGeometry());

  // Clamp ball inside resized arena cleanly
  const b = engine.state.ball;
  if (b) {
    b.x = Math.min(Math.max(b.x, b.radius), Math.max(b.radius, w - b.radius));
    b.y = Math.min(Math.max(b.y, b.radius), Math.max(b.radius, h - b.radius));
  }
}

function checkGeometryChange(forceBroadcast = false) {
  const geo = readGeometry();
  const sig = `${Math.round(geo.screenX)},${Math.round(geo.screenY)},${geo.innerWidth},${geo.innerHeight},${geo.canvasOffsetY},${geo.canvasWidth},${geo.canvasHeight}`;
  engine.setGeometry(geo);
  if (forceBroadcast || sig !== ui.lastGeoSignature) {
    ui.lastGeoSignature = sig;
    if (!forceBroadcast) {
      transport.send(engine.createHeartbeatMessage(Date.now()));
    }
    return true;
  }
  return false;
}

/* ---------- Transport Boot ---------- */
transport = createTransport((msg) => {
  const result = engine.handleMessage(msg, Date.now());
  if (result.ignored) return;

  emitMessages(result.messages);
  emitEvents(result.events);

  if (result.entry) {
    ui.trail = [];
    spawnRipple(result.entry.x, result.entry.y, '#76ddf5', 110);
    spawnIceBurst(result.entry.x, result.entry.y, 14);
  }

  syncUI(true);
});

els.transportPill.textContent = transport.mode;
els.tabBadge.textContent = `TAB #${shortId(tabId)}`;

if (transport.isFallback) {
  els.fallbackBanner.hidden = false;
  els.fallbackText.textContent =
    'BroadcastChannel is unavailable in this browser context. Running in localStorage storage-event fallback mode — open both windows on the same origin.';
  appendLog('FALLBACK', 'BroadcastChannel unavailable; switched to localStorage relay');
}

/* ---------- Controls ---------- */
function nextBallColor() {
  const color = BALL_COLORS[ui.colorIndex % BALL_COLORS.length];
  ui.colorIndex += 1;
  return color;
}

function launchBallTowardPortal() {
  const { leftPeer, rightPeer } = engine.getNeighbors();
  const targetEdge = rightPeer ? 'right' : leftPeer ? 'left' : null;
  if (!targetEdge) return;

  const w = engine.state.geometry.canvasWidth;
  const h = engine.state.geometry.canvasHeight;
  const speed = 560;
  const vx = targetEdge === 'right' ? speed : -speed;
  const vy = (Math.random() - 0.5) * 220;

  if (engine.state.ownership === 'LOCAL' && engine.state.ball) {
    engine.state.ball.vx = vx;
    engine.state.ball.vy = vy;
    appendLog('LAUNCH', `Aimed ball toward ${targetEdge} portal (vx=${Math.round(vx)}, vy=${Math.round(vy)})`);
  } else {
    const res = engine.spawnOrRecallBall({
      x: targetEdge === 'right' ? w * 0.35 : w * 0.65,
      y: h * (0.35 + Math.random() * 0.3),
      vx,
      vy,
      color: nextBallColor(),
      reason: 'portal-launch',
      now: Date.now(),
    });
    ui.trail = [];
    emitMessages(res.messages);
    emitEvents(res.events);
    spawnRipple(res.ball.x, res.ball.y, '#76ddf5', 90);
    spawnIceBurst(res.ball.x, res.ball.y, 8);
  }
  syncUI(true);
}

function handleSpawnOrRecall(reason = 'spawn') {
  const w = engine.state.geometry.canvasWidth;
  const h = engine.state.geometry.canvasHeight;
  const { rightPeer, leftPeer } = engine.getNeighbors();
  const dir = rightPeer ? 1 : leftPeer ? -1 : Math.random() < 0.5 ? 1 : -1;
  const angle = (Math.random() - 0.5) * 0.9;
  const speed = 420 + Math.random() * 140;

  const res = engine.spawnOrRecallBall({
    x: w * 0.5,
    y: h * 0.5,
    vx: Math.cos(angle) * speed * dir,
    vy: Math.sin(angle) * speed,
    color: nextBallColor(),
    reason,
    now: Date.now(),
  });
  ui.trail = [];
  emitMessages(res.messages);
  emitEvents(res.events);
  spawnRipple(res.ball.x, res.ball.y, '#76ddf5', 95);
  spawnIceBurst(res.ball.x, res.ball.y, 10);
  syncUI(true);
}

els.btnOpenPartner.addEventListener('click', () => {
  const w = Math.max(460, Math.min(720, Math.round(window.outerWidth || 620)));
  const h = Math.max(480, Math.min(780, Math.round(window.outerHeight || 620)));
  const availW = window.screen?.availWidth || 1440;
  const availL = window.screen?.availLeft || 0;
  const curX = window.screenX || 0;
  const curY = window.screenY || 0;

  // Position side-by-side cleanly: prefer right side, otherwise left side
  let targetX = curX + w + 12;
  if (targetX + w > availL + availW) {
    targetX = Math.max(availL, curX - w - 12);
  }
  const targetY = Math.max(0, curY);

  const url = new URL(window.location.href);
  url.searchParams.set('partner', '1');

  const features = `popup=yes,width=${w},height=${h},left=${Math.round(targetX)},top=${Math.round(targetY)}`;
  const win = window.open(url.toString(), `portaltab-${Date.now()}`, features);
  if (!win) {
    appendLog('WINDOW', 'Popup blocked by browser — open this page URL in a second window/tab manually.');
  } else {
    appendLog('WINDOW', `Opened partner window at (${Math.round(targetX)}, ${Math.round(targetY)})`);
  }
});

els.btnSpawn.addEventListener('click', () => handleSpawnOrRecall('spawn'));
els.btnRecall.addEventListener('click', () => handleSpawnOrRecall('recall'));
els.btnOverlayRecall.addEventListener('click', () => handleSpawnOrRecall('recall'));
els.btnSendPortal.addEventListener('click', launchBallTowardPortal);

els.btnPause.addEventListener('click', () => {
  ui.paused = !ui.paused;
  els.btnPause.textContent = ui.paused ? 'Resume' : 'Pause';
  els.btnPause.classList.toggle('is-active', ui.paused);
  els.btnPause.setAttribute('aria-pressed', String(ui.paused));
});

els.btnGravity.addEventListener('click', () => {
  ui.gravityEnabled = !ui.gravityEnabled;
  els.btnGravity.textContent = `Gravity: ${ui.gravityEnabled ? 'On' : 'Off'}`;
  els.btnGravity.classList.toggle('is-active', ui.gravityEnabled);
  els.btnGravity.setAttribute('aria-pressed', String(ui.gravityEnabled));
});

els.btnFriction.addEventListener('click', () => {
  ui.frictionEnabled = !ui.frictionEnabled;
  els.btnFriction.textContent = `Friction: ${ui.frictionEnabled ? 'On' : 'Off'}`;
  els.btnFriction.classList.toggle('is-active', ui.frictionEnabled);
  els.btnFriction.setAttribute('aria-pressed', String(ui.frictionEnabled));
});

els.selectSpeed.addEventListener('change', () => {
  ui.speedScale = Number(els.selectSpeed.value) || 1;
});

els.selectSlot.addEventListener('change', () => {
  const mode = els.selectSlot.value;
  const msgs = engine.setSlotMode(mode);
  emitMessages(msgs);
  appendLog('LAYOUT', `Slot mode set to "${mode}"`);
  syncUI(true);
});

els.btnClearLog.addEventListener('click', () => {
  ui.logCount = 0;
  els.logList.textContent = '';
  const empty = document.createElement('div');
  empty.className = 'pt-log-empty';
  empty.textContent = 'Log cleared';
  els.logList.appendChild(empty);
});

/* ---------- Drag-and-Flick Interaction ---------- */
function canvasPoint(event) {
  const rect = els.canvas.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
}

els.canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  const pt = canvasPoint(event);
  els.canvas.setPointerCapture(event.pointerId);
  ui.drag = {
    pointerId: event.pointerId,
    startX: pt.x,
    startY: pt.y,
    curX: pt.x,
    curY: pt.y,
  };
});

els.canvas.addEventListener('pointermove', (event) => {
  if (!ui.drag || event.pointerId !== ui.drag.pointerId) return;
  const pt = canvasPoint(event);
  ui.drag.curX = pt.x;
  ui.drag.curY = pt.y;
});

function finishDrag(event) {
  if (!ui.drag || event.pointerId !== ui.drag.pointerId) return;
  const { startX, startY, curX, curY } = ui.drag;
  ui.drag = null;

  const dx = startX - curX; // Slingshot pullback direction
  const dy = startY - curY;
  const dist = Math.hypot(dx, dy);

  if (dist < 10) return; // Ignore tiny clicks

  const vx = dx * 5.2;
  const vy = dy * 5.2;
  const res = engine.spawnOrRecallBall({
    x: startX,
    y: startY,
    vx,
    vy,
    color: engine.state.ball?.color || nextBallColor(),
    reason: 'flick',
    now: Date.now(),
  });
  ui.trail = [];
  emitMessages(res.messages);
  emitEvents(res.events);
  spawnRipple(res.ball.x, res.ball.y, '#76ddf5', 72);
  spawnIceBurst(res.ball.x, res.ball.y, 8);
  syncUI(true);
}

els.canvas.addEventListener('pointerup', finishDrag);
els.canvas.addEventListener('pointercancel', () => {
  ui.drag = null;
});

/* ---------- UI Sync ---------- */
function renderTopology(neighbors) {
  const { ordered, selfIndex } = neighbors;
  const signature = [
    ordered.map((node) => [
      node.tabId,
      Math.round(node.geometry.screenX),
      Math.round(node.geometry.screenY),
      node.geometry.canvasWidth,
      node.geometry.canvasHeight,
    ].join(':')).join('|'),
    selfIndex,
    engine.state.ownership,
    engine.state.ownerId,
    engine.state.peerDisconnectedWithBall,
  ].join(';');
  if (signature === ui.topologySignature) return;
  ui.topologySignature = signature;
  els.topologyMap.textContent = '';

  if (ordered.length <= 1) {
    const empty = document.createElement('div');
    empty.className = 'pt-topo-empty';
    empty.textContent = 'Open a partner window to link portals';
    els.topologyMap.appendChild(empty);
    return;
  }

  const gapPct = 4;
  const padPct = 5;
  const count = ordered.length;
  const totalGap = gapPct * (count - 1);
  const slotW = (100 - padPct * 2 - totalGap) / count;

  // Compute subtle vertical shift preview based on relative screenY
  const ys = ordered.map((n) => n.geometry.screenY + n.geometry.canvasOffsetY);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanY = Math.max(1, maxY - minY);

  ordered.forEach((node, i) => {
    const isSelf = i === selfIndex;
    const hasBall =
      (isSelf && (engine.state.ownership === 'LOCAL' || engine.state.ownership === 'OFFERING')) ||
      (!isSelf && engine.state.ownerId === node.tabId && !engine.state.peerDisconnectedWithBall);

    const box = document.createElement('div');
    box.className =
      'pt-topo-window ' +
      (isSelf ? 'pt-topo-window--self' : 'pt-topo-window--peer') +
      (hasBall ? ' pt-topo-window--has-ball' : '');

    box.style.left = `${padPct + i * (slotW + gapPct)}%`;
    box.style.width = `${slotW}%`;

    // Reflect relative vertical alignment gently within 92px container
    const normY = maxY === minY ? 0.5 : (ys[i] - minY) / spanY;
    const centerPx = 46 + (normY - 0.5) * 20;
    box.style.top = `${centerPx}px`;

    const lbl = document.createElement('span');
    lbl.textContent = isSelf ? 'YOU' : 'PARTNER';
    box.appendChild(lbl);

    const sub = document.createElement('span');
    sub.style.opacity = '0.7';
    sub.style.fontSize = '9px';
    sub.textContent = `${node.geometry.canvasWidth}×${node.geometry.canvasHeight}`;
    box.appendChild(sub);

    if (hasBall) {
      const dot = document.createElement('span');
      dot.className = 'pt-topo-ball-dot';
      box.appendChild(dot);
    }

    els.topologyMap.appendChild(box);
  });
}

function syncUI(force = false) {
  const now = performance.now();
  if (!force && now - lastUiSync < 140) return;
  lastUiSync = now;

  const s = engine.state;
  const peers = engine.getLivePeers();
  const neighbors = engine.getNeighbors();
  const { leftPeer, rightPeer, role, slotConflict } = neighbors;

  // Header badges
  els.roleBadge.textContent = role;
  els.roleBadge.className =
    'sw-badge ' +
    (role === 'LEFT'
      ? 'sw-badge--cyan'
      : role === 'RIGHT'
        ? 'sw-badge--violet'
        : role === 'MIDDLE'
          ? 'sw-badge--ok'
          : '');

  let connClass = 'sw-badge--warn';
  let connText = 'WAITING FOR PEER';
  let pulse = false;

  if (s.peerDisconnectedWithBall) {
    connClass = 'sw-badge--err';
    connText = 'PEER LOST · BALL REMOTE';
    pulse = true;
  } else if (s.ownership === 'OFFERING') {
    connClass = 'sw-badge--violet';
    connText = 'OFFERING BALL…';
    pulse = true;
  } else if (peers.length > 0) {
    connClass = 'sw-badge--ok';
    connText = `LINKED · ${peers.length + 1} WINDOWS`;
  }

  els.connBadge.className = `sw-badge ${connClass}`;
  els.connText.textContent = connText;
  const dot = els.connBadge.querySelector('.pt-status-dot');
  if (dot) dot.classList.toggle('pt-status-dot--pulse', pulse);

  els.conflictBanner.hidden = !slotConflict;

  // Portal edge CSS highlights
  els.edgeLeft.classList.toggle('is-active', Boolean(leftPeer));
  els.edgeRight.classList.toggle('is-active', Boolean(rightPeer));

  // Buttons & Recovery UI
  els.btnSendPortal.disabled = !leftPeer && !rightPeer;
  els.btnRecall.classList.toggle('pt-btn--recall-alert', s.peerDisconnectedWithBall);
  els.recoveryOverlay.hidden = !s.peerDisconnectedWithBall;
  if (s.peerDisconnectedWithBall) {
    els.recoveryDetail.textContent = `Peer #${shortId(s.lastLostPeerId)} disconnected while owning the ball (epoch ${s.epoch}). Click Recall to safely reclaim ownership with epoch ${s.epoch + 1}.`;
  }

  // Owner line
  const ownerLabel = s.ownership === 'OFFERING'
    ? 'Crossing to the partner window'
    : s.ownership === 'REMOTE'
      ? 'In the partner window'
      : s.ownership === 'LOCAL'
        ? 'In this window'
        : 'No ball in motion';
  els.ownerSummary.textContent = ownerLabel;

  // Sidebar telemetry
  els.peerCount.textContent = `${peers.length + 1} ${peers.length + 1 === 1 ? 'window' : 'windows'}`;
  els.kvPos.textContent = `${Math.round(s.geometry.screenX)}, ${Math.round(s.geometry.screenY)}`;
  els.kvSize.textContent = `${s.geometry.canvasWidth} × ${s.geometry.canvasHeight}`;

  const primaryPeer = rightPeer || leftPeer;
  if (primaryPeer) {
    const dy = computeVerticalOffset(s.geometry, primaryPeer.geometry);
    els.kvOffset.textContent = `ΔY ${dy >= 0 ? '+' : ''}${dy}px`;
  } else {
    els.kvOffset.textContent = '—';
  }

  els.kvRtt.textContent = s.stats.lastRttMs !== null ? `${s.stats.lastRttMs} ms` : '—';
  const transferState = s.peerDisconnectedWithBall
    ? 'lost'
    : s.ownership === 'OFFERING'
      ? 'moving'
      : s.ownership === 'REMOTE'
        ? 'remote'
        : s.ownership === 'LOCAL'
          ? 'local'
          : 'ready';
  for (const state of ['lost', 'moving', 'remote', 'local', 'ready']) {
    els.kvTransferState.classList.toggle(`is-transfer-${state}`, state === transferState);
  }
  els.kvTransferState.textContent = {
    lost: 'Partner disconnected',
    moving: 'Crossing to partner',
    remote: 'In partner window',
    local: 'In this window',
    ready: 'Ready to send',
  }[transferState];
  els.kvTransfers.textContent = `${s.stats.sent} sent · ${s.stats.received} received`;
  els.kvSafety.textContent = `${s.stats.rollbacks} rb / ${s.stats.deduped} dup`;

  renderTopology(neighbors);
}

/* ---------- Canvas Rendering ---------- */
function drawPortalBeams(w, h, neighbors, t) {
  const { leftPeer, rightPeer } = neighbors;
  const sGeo = engine.state.geometry;

  const drawBeam = (edge, peer, color) => {
    const isLeft = edge === 'left';
    const x = isLeft ? 0 : w;
    const grad = ctx.createLinearGradient(x, 0, isLeft ? 36 : w - 36, 0);
    grad.addColorStop(0, isLeft ? 'rgba(34, 211, 238, 0.36)' : 'rgba(167, 139, 250, 0.36)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(isLeft ? 0 : w - 36, 0, 36, h);

    // Animated traveling chevrons along active portal edge
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    const step = 44;
    const phase = (t * 0.045) % step;
    for (let y = phase; y < h; y += step) {
      const alpha = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 0.004 + y * 0.03));
      ctx.globalAlpha = alpha;
      const dir = isLeft ? -1 : 1;
      const cx = isLeft ? 14 : w - 14;
      ctx.beginPath();
      ctx.moveTo(cx - dir * 4, y - 7);
      ctx.lineTo(cx + dir * 4, y);
      ctx.lineTo(cx - dir * 4, y + 7);
      ctx.stroke();
    }
    ctx.restore();

    // Portal target pill
    const dy = computeVerticalOffset(sGeo, peer.geometry);
    const label = `${isLeft ? '◄' : '►'} #${shortId(peer.tabId)}  ΔY ${dy >= 0 ? '+' : ''}${dy}px`;
    ctx.save();
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const tw = ctx.measureText(label).width + 14;
    const lx = isLeft ? 16 : w - tw - 16;
    const ly = 14;
    ctx.fillStyle = 'rgba(11, 14, 20, 0.82)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(lx, ly, tw, 22, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.fillText(label, lx + 7, ly + 11.5);
    ctx.restore();
  };

  if (leftPeer) drawBeam('left', leftPeer, '#76ddf5');
  if (rightPeer) drawBeam('right', rightPeer, '#45e6b0');
}

function drawWallFlashes(w, h) {
  const f = ui.wallFlashes;
  if (f.left > 0.01) {
    ctx.fillStyle = `rgba(238, 242, 247, ${f.left * 0.25})`;
    ctx.fillRect(0, 0, 4, h);
  }
  if (f.right > 0.01) {
    ctx.fillStyle = `rgba(238, 242, 247, ${f.right * 0.25})`;
    ctx.fillRect(w - 4, 0, 4, h);
  }
  if (f.top > 0.01) {
    ctx.fillStyle = `rgba(238, 242, 247, ${f.top * 0.25})`;
    ctx.fillRect(0, 0, w, 4);
  }
  if (f.bottom > 0.01) {
    ctx.fillStyle = `rgba(238, 242, 247, ${f.bottom * 0.25})`;
    ctx.fillRect(0, h - 4, w, 4);
  }
}

function drawGrid(w, h) {
  ctx.strokeStyle = 'rgba(41, 52, 73, 0.35)';
  ctx.lineWidth = 1;
  const step = 48;
  ctx.beginPath();
  for (let x = step; x < w; x += step) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
  }
  for (let y = step; y < h; y += step) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
  }
  ctx.stroke();
}

function drawRemoteRadar(w, h, t) {
  const cx = w * 0.5;
  const cy = h * 0.5;
  const pulseR = 40 + ((t * 0.04) % 44);
  const pulseAlpha = Math.max(0, 1 - (pulseR - 40) / 44) * 0.35;

  ctx.save();
  ctx.strokeStyle = `rgba(118, 221, 245, ${pulseAlpha})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(118, 221, 245, 0.45)';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 34, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = 'rgba(234, 247, 255, 0.88)';
  ctx.font = '600 11.5px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const owner = engine.state.ownerId ? `#${shortId(engine.state.ownerId)}` : 'PEER';
  ctx.fillText(`SNOWBALL IN ${owner}`, cx, cy - 6);

  ctx.fillStyle = 'rgba(162, 198, 211, 0.78)';
  ctx.font = '500 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`epoch ${engine.state.epoch} · awaiting return`, cx, cy + 12);
  ctx.restore();
}

function drawBallAndTrail(ball, isOffering, t) {
  if (ui.trail.length > 1) {
    const first = ui.trail[0];
    const last = ui.trail[ui.trail.length - 1];
    const trail = ctx.createLinearGradient(first.x, first.y, last.x, last.y);
    trail.addColorStop(0, 'rgba(118, 221, 245, 0)');
    trail.addColorStop(1, 'rgba(234, 247, 255, 0.68)');
    ctx.save();
    ctx.globalAlpha = isOffering ? 0.35 : 0.72;
    ctx.strokeStyle = trail;
    ctx.lineWidth = Math.max(2, ball.radius * 0.28);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < ui.trail.length; i += 1) {
      ctx.lineTo(ui.trail[i].x, ui.trail[i].y);
    }
    ctx.lineTo(ball.x, ball.y);
    ctx.stroke();
    ctx.restore();
  }

  for (let i = 0; i < ui.trail.length; i += 1) {
    const pt = ui.trail[i];
    const ratio = (i + 1) / ui.trail.length;
    ctx.save();
    ctx.globalAlpha = ratio * (isOffering ? 0.16 : 0.28);
    ctx.fillStyle = '#b9f1ff';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, Math.max(1.2, ball.radius * ratio * 0.34), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const glowR = ball.radius * (isOffering ? 2.9 + 0.45 * Math.sin(t * 0.018) : 2.5);
  const glow = ctx.createRadialGradient(ball.x, ball.y, ball.radius * 0.2, ball.x, ball.y, glowR);
  glow.addColorStop(0, 'rgba(234, 247, 255, 0.78)');
  glow.addColorStop(0.3, 'rgba(118, 221, 245, 0.32)');
  glow.addColorStop(0.62, 'rgba(69, 230, 176, 0.1)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, glowR, 0, Math.PI * 2);
  ctx.fill();

  const core = ctx.createRadialGradient(
    ball.x - ball.radius * 0.38,
    ball.y - ball.radius * 0.42,
    ball.radius * 0.06,
    ball.x,
    ball.y,
    ball.radius
  );
  core.addColorStop(0, '#ffffff');
  core.addColorStop(0.22, 'rgba(234, 247, 255, 0.96)');
  core.addColorStop(0.58, '#76ddf5');
  core.addColorStop(1, '#0b2030');

  ctx.save();
  ctx.globalAlpha = isOffering ? 0.82 : 0.96;
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, ball.radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, ball.radius * 0.96, 0, Math.PI * 2);
  ctx.clip();
  ctx.globalAlpha *= 0.36;
  ctx.strokeStyle = 'rgba(234, 247, 255, 0.86)';
  ctx.lineWidth = Math.max(0.7, ball.radius * 0.055);
  ctx.beginPath();
  ctx.moveTo(ball.x - ball.radius * 0.82, ball.y - ball.radius * 0.1);
  ctx.lineTo(ball.x - ball.radius * 0.12, ball.y - ball.radius * 0.7);
  ctx.lineTo(ball.x + ball.radius * 0.72, ball.y - ball.radius * 0.16);
  ctx.moveTo(ball.x - ball.radius * 0.52, ball.y + ball.radius * 0.68);
  ctx.lineTo(ball.x + ball.radius * 0.04, ball.y + ball.radius * 0.08);
  ctx.lineTo(ball.x + ball.radius * 0.7, ball.y + ball.radius * 0.7);
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = 'rgba(234, 247, 255, 0.82)';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.beginPath();
  ctx.arc(ball.x - ball.radius * 0.34, ball.y - ball.radius * 0.39, Math.max(1, ball.radius * 0.11), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  for (let i = 0; i < 4; i += 1) {
    const angle = t * 0.0012 + (Math.PI * 2 * i) / 4;
    const orbit = ball.radius * (1.24 + 0.08 * Math.sin(t * 0.002 + i));
    ctx.save();
    ctx.globalAlpha = 0.34 + 0.2 * Math.sin(t * 0.004 + i);
    ctx.fillStyle = i % 2 ? '#eaf7ff' : '#76ddf5';
    ctx.beginPath();
    ctx.arc(ball.x + Math.cos(angle) * orbit, ball.y + Math.sin(angle) * orbit, i % 2 ? 1.2 : 1.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawDragAim() {
  if (!ui.drag) return;
  const { startX, startY, curX, curY } = ui.drag;
  const dx = startX - curX;
  const dy = startY - curY;
  const dist = Math.hypot(dx, dy);

  ctx.save();
  ctx.strokeStyle = 'rgba(118, 221, 245, 0.8)';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(startX + dx, startY + dy);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = 'rgba(118, 221, 245, 0.2)';
  ctx.strokeStyle = '#76ddf5';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(startX, startY, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (dist >= 10) {
    ctx.fillStyle = '#eef2f7';
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(`v=${Math.round(dist * 5.2)} px/s`, startX + 18, startY - 12);
  }
  ctx.restore();
}

function drawRipples(dt) {
  for (let i = ui.ripples.length - 1; i >= 0; i -= 1) {
    const rip = ui.ripples[i];
    rip.r += 240 * dt;
    rip.alpha = Math.max(0, 1 - rip.r / rip.maxR);
    if (rip.alpha <= 0.02) {
      ui.ripples.splice(i, 1);
      continue;
    }
    ctx.save();
    ctx.strokeStyle = rip.color;
    ctx.globalAlpha = rip.alpha * 0.8;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(rip.x, rip.y, rip.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

function drawIceParticles(dt) {
  for (let i = ui.iceParticles.length - 1; i >= 0; i -= 1) {
    const particle = ui.iceParticles[i];
    particle.age += dt * 1000;
    if (particle.age >= particle.lifetime) {
      ui.iceParticles.splice(i, 1);
      continue;
    }

    particle.x += particle.vx * dt;
    particle.y += particle.vy * dt;
    particle.vx *= 0.985;
    particle.vy = particle.vy * 0.985 + 9 * dt;
    const fade = 1 - particle.age / particle.lifetime;

    ctx.save();
    ctx.globalAlpha = fade * 0.82;
    ctx.fillStyle = '#b9f1ff';
    ctx.shadowColor = 'rgba(118, 221, 245, 0.7)';
    ctx.shadowBlur = 5;
    ctx.beginPath();
    ctx.moveTo(particle.x, particle.y - particle.radius);
    ctx.lineTo(particle.x + particle.radius * 0.65, particle.y);
    ctx.lineTo(particle.x, particle.y + particle.radius);
    ctx.lineTo(particle.x - particle.radius * 0.65, particle.y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

/* ---------- Main Animation Loop ---------- */
function frame(ts) {
  const rawDt = (ts - ui.lastFrameTime) / 1000;
  ui.lastFrameTime = ts;
  const dt = Math.max(0, Math.min(rawDt, MAX_DT_S));
  const now = Date.now();

  const w = engine.state.geometry.canvasWidth;
  const h = engine.state.geometry.canvasHeight;

  // Step physics or timers even when paused (so stale peer & ACK timeouts stay live!)
  if (!ui.paused) {
    const stepRes = engine.stepSimulation({
      dt,
      now,
      gravityEnabled: ui.gravityEnabled,
      frictionEnabled: ui.frictionEnabled,
      speedScale: ui.speedScale,
    });

    emitMessages(stepRes.messages);
    emitEvents(stepRes.events);

    for (const edge of stepRes.bouncedEdges) {
      ui.wallFlashes[edge] = 1;
    }

    if (stepRes.portalExit) {
      spawnRipple(
        stepRes.portalExit.ball.x,
        stepRes.portalExit.ball.y,
        '#76ddf5',
        115
      );
      spawnIceBurst(stepRes.portalExit.ball.x, stepRes.portalExit.ball.y, 10);
      syncUI(true);
    }

    if (stepRes.handoffStarted || stepRes.events.length > 0) {
      syncUI(true);
    }
  } else {
    const timerRes = engine.tickTimers(now, dt * 1000);
    emitMessages(timerRes.messages);
    emitEvents(timerRes.events);
    if (timerRes.events.length > 0) syncUI(true);
  }

  // Track ball trail
  if (engine.state.ownership === 'LOCAL' && engine.state.ball) {
    ui.trail.push({ x: engine.state.ball.x, y: engine.state.ball.y });
    if (ui.trail.length > MAX_TRAIL_POINTS) ui.trail.shift();
    spawnIceTrailShard(engine.state.ball, ts);
  } else if (engine.state.ownership === 'REMOTE') {
    ui.trail = [];
  }

  // Decay wall flashes
  for (const edge of ['left', 'right', 'top', 'bottom']) {
    ui.wallFlashes[edge] = Math.max(0, ui.wallFlashes[edge] - dt * 3.8);
  }

  // Render scene
  ctx.clearRect(0, 0, w, h);
  drawGrid(w, h);

  const neighbors = engine.getNeighbors();
  drawPortalBeams(w, h, neighbors, ts);
  drawWallFlashes(w, h);
  drawRipples(dt);
  drawIceParticles(dt);

  if (engine.state.ball && (engine.state.ownership === 'LOCAL' || engine.state.ownership === 'OFFERING')) {
    drawBallAndTrail(engine.state.ball, engine.state.ownership === 'OFFERING', ts);
  } else if (engine.state.ownership === 'REMOTE' && !engine.state.peerDisconnectedWithBall) {
    drawRemoteRadar(w, h, ts);
  }

  drawDragAim();

  syncUI(false);
  rafId = requestAnimationFrame(frame);
}

/* ---------- Lifecycle & Heartbeat ---------- */
function sendByeOnce() {
  if (ui.byeSent) return;
  ui.byeSent = true;
  transport.send(engine.createByeMessage(Date.now()));
  window.clearInterval(heartbeatTimer);
  cancelAnimationFrame(rafId);
  transport.close();
}

window.addEventListener('pagehide', sendByeOnce);
window.addEventListener('beforeunload', sendByeOnce);
window.addEventListener('resize', () => {
  resizeCanvas();
  checkGeometryChange(false);
  syncUI(true);
});

const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resizeCanvas()) : null;
if (resizeObserver) resizeObserver.observe(els.canvasWrap);

function mountSuiteNav(activeId) {
  const mount = document.getElementById('sw-nav');
  if (!mount) return;
  const inSuite = /\/challenge-[1-5](\/|$)/.test(window.location.pathname || '');
  if (!inSuite) {
    document.documentElement.style.setProperty('--nav-height', '0px');
    mount.remove();
    return;
  }
  const items = [
    { id: 'home', label: 'Dashboard', href: '../index.html', pts: '' },
    { id: '5', label: 'GateCraft', href: '../challenge-5/index.html', pts: '400' },
    { id: '4', label: 'LogStream', href: '../challenge-4/index.html', pts: '200' },
    { id: '3', label: 'PortalTab', href: '../challenge-3/index.html', pts: '200' },
    { id: '1', label: 'CadenceLock', href: '../challenge-1/index.html', pts: '100' },
    { id: '2', label: 'PixelReplay', href: '../challenge-2/index.html', pts: '100' },
  ];
  const nav = document.createElement('nav');
  nav.className = 'sw-nav';
  nav.setAttribute('aria-label', 'Script Wars 2026 Navigation');
  const brand = document.createElement('a');
  brand.className = 'sw-nav__brand';
  brand.href = '../index.html';
  const mark = document.createElement('span');
  mark.className = 'sw-nav__mark';
  mark.textContent = 'SW';
  const brandText = document.createElement('span');
  brandText.textContent = 'Script Wars 2026';
  brand.append(mark, brandText);
  const links = document.createElement('div');
  links.className = 'sw-nav__links';
  for (const item of items) {
    const a = document.createElement('a');
    a.className = 'sw-nav__link' + (activeId === item.id ? ' is-active' : '');
    a.href = item.href;
    if (activeId === item.id) a.setAttribute('aria-current', 'page');
    const lbl = document.createElement('span');
    lbl.textContent = item.label;
    a.appendChild(lbl);
    if (item.pts) {
      const pts = document.createElement('span');
      pts.className = 'sw-nav__pts';
      pts.textContent = item.pts;
      a.appendChild(pts);
    }
    links.appendChild(a);
  }
  const meta = document.createElement('div');
  meta.className = 'sw-nav__meta';
  const dot = document.createElement('span');
  dot.className = 'sw-nav__dot';
  dot.setAttribute('aria-hidden', 'true');
  const txt = document.createElement('span');
  txt.textContent = '1000 PTS SUITE';
  meta.append(dot, txt);
  nav.append(brand, links, meta);
  mount.replaceWith(nav);
}

mountSuiteNav('3');
resizeCanvas();
checkGeometryChange(true);

// Announce presence immediately
transport.send(engine.createHelloMessage(Date.now()));
appendLog('HELLO', `Online as #${shortId(tabId)} on ${transport.mode}${isPartnerPopup ? ' (partner window)' : ''}`);

// Periodic heartbeat + geometry change detection every 400ms
heartbeatTimer = window.setInterval(() => {
  checkGeometryChange(true);
  transport.send(engine.createHeartbeatMessage(Date.now()));
}, HEARTBEAT_INTERVAL_MS);

syncUI(true);
ui.lastFrameTime = performance.now();
rafId = requestAnimationFrame(frame);
