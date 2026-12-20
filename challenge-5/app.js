/**
 * GateCraft — Interactive Circuit Canvas & Studio Controller
 * Pure Vanilla ES6+ Module | Zero external dependencies.
 */

import {
  CircuitEngine,
  NODE_DEFS,
  getPinDirection,
  getPreset,
  listPresets,
  validateCircuitSchema,
} from './engine.js?v=3';

const SVG_NS = 'http://www.w3.org/2000/svg';
const STORAGE_KEY_CIRCUIT = 'gatecraft.v1.circuit';
const STORAGE_KEY_PREFS = 'gatecraft.v1.prefs';
const GRID_SIZE = 20;
const NODE_H = 76;
const GATE_W = 132;
const IO_W = 116;

// ---------- Static ANSI Gate Symbols ----------
const GATE_SVGS = Object.freeze({
  AND: `<svg viewBox="0 0 64 36" width="54" height="30" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 6 H30 A12 12 0 0 1 30 30 H12 Z" fill="rgba(34,211,238,0.08)"/>
    <line x1="2" y1="12" x2="12" y2="12"/>
    <line x1="2" y1="24" x2="12" y2="24"/>
    <line x1="42" y1="18" x2="60" y2="18"/>
  </svg>`,
  OR: `<svg viewBox="0 0 64 36" width="54" height="30" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M10 6 Q20 18 10 30 Q32 30 44 18 Q32 6 10 6 Z" fill="rgba(167,139,250,0.09)"/>
    <line x1="2" y1="12" x2="14" y2="12"/>
    <line x1="2" y1="24" x2="14" y2="24"/>
    <line x1="44" y1="18" x2="60" y2="18"/>
  </svg>`,
  NOT: `<svg viewBox="0 0 64 36" width="54" height="30" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M14 6 L40 18 L14 30 Z" fill="rgba(244,114,182,0.09)"/>
    <circle cx="44.5" cy="18" r="4" fill="#111724"/>
    <line x1="2" y1="18" x2="14" y2="18"/>
    <line x1="48.5" y1="18" x2="60" y2="18"/>
  </svg>`,
  XOR: `<svg viewBox="0 0 64 36" width="54" height="30" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M8 6 Q18 18 8 30"/>
    <path d="M14 6 Q24 18 14 30 Q34 30 46 18 Q34 6 14 6 Z" fill="rgba(56,189,248,0.09)"/>
    <line x1="2" y1="12" x2="11" y2="12"/>
    <line x1="2" y1="24" x2="11" y2="24"/>
    <line x1="46" y1="18" x2="60" y2="18"/>
  </svg>`,
  INPUT: `<svg viewBox="0 0 44 26" width="32" height="20" fill="none" stroke="currentColor" stroke-width="2.2">
    <rect x="4" y="4" width="32" height="18" rx="9" fill="rgba(52,211,153,0.12)"/>
    <circle cx="27" cy="13" r="5" fill="currentColor" stroke="none"/>
    <line x1="36" y1="13" x2="43" y2="13"/>
  </svg>`,
  OUTPUT: `<svg viewBox="0 0 44 26" width="32" height="20" fill="none" stroke="currentColor" stroke-width="2.2">
    <line x1="1" y1="13" x2="11" y2="13"/>
    <circle cx="22" cy="13" r="9" fill="rgba(251,191,36,0.16)"/>
    <circle cx="22" cy="13" r="4" fill="currentColor" stroke="none"/>
  </svg>`,
});

const PALETTE_META = Object.freeze({
  INPUT: { name: 'Toggle', meta: 'Sets a 0 or 1 signal', accent: 'var(--gc-io-in)' },
  OUTPUT: { name: 'LED', meta: 'Shows the output signal', accent: 'var(--gc-io-out)' },
  AND: { name: 'AND', meta: 'Both inputs must be 1', accent: 'var(--gc-gate-and)' },
  OR: { name: 'OR', meta: 'Either input can be 1', accent: 'var(--gc-gate-or)' },
  NOT: { name: 'NOT', meta: 'Flips its input signal', accent: 'var(--gc-gate-not)' },
  XOR: { name: 'XOR', meta: '1 when inputs differ', accent: 'var(--gc-gate-xor)' },
});

const COMPONENT_GUIDANCE = Object.freeze({
  INPUT: 'A switch that supplies a 0 or 1 signal to the circuit.',
  OUTPUT: 'A small lamp that lights when its input receives a 1.',
  AND: 'Outputs 1 only when both inputs are 1.',
  OR: 'Outputs 1 when either input is 1.',
  NOT: 'Flips its input: 0 becomes 1, and 1 becomes 0.',
  XOR: 'Outputs 1 when its two inputs are different.',
});

// ---------- Geometry Helpers (Single Source of Truth) ----------
function getNodeWidth(type) {
  return type === 'INPUT' || type === 'OUTPUT' ? IO_W : GATE_W;
}

function getPinLocalY(type, side, pinName) {
  const def = NODE_DEFS[type];
  const pins = side === 'input' ? def.inputs : def.outputs;
  if (pins.length <= 1) {
    return NODE_H / 2;
  }
  const idx = pins.indexOf(pinName);
  return idx === 0 ? 22 : NODE_H - 22;
}

function getPinCoords(node, side, pinName) {
  const w = getNodeWidth(node.type);
  return {
    x: side === 'input' ? node.x : node.x + w,
    y: node.y + getPinLocalY(node.type, side, pinName),
  };
}

function buildWireBezier(p1, p2) {
  const dx = p2.x - p1.x;
  let cpOffset;
  if (dx >= 40) {
    cpOffset = Math.min(Math.max(dx * 0.45, 48), 180);
  } else {
    // Graceful loop-back curve for feedback wires (e.g. SR-Latch / Ring Oscillator)
    cpOffset = Math.min(Math.max(96, Math.abs(dx) * 0.35 + 64), 210);
  }
  const c1x = p1.x + cpOffset;
  const c1y = p1.y;
  const c2x = p2.x - cpOffset;
  const c2y = p2.y;
  return {
    d: `M ${p1.x} ${p1.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`,
    // Cubic Bezier midpoint at t = 0.5
    midX: 0.125 * p1.x + 0.375 * c1x + 0.375 * c2x + 0.125 * p2.x,
    midY: 0.125 * p1.y + 0.375 * c1y + 0.375 * c2y + 0.125 * p2.y,
  };
}

function snapValue(v, enabled) {
  return enabled ? Math.round(v / GRID_SIZE) * GRID_SIZE : Math.round(v);
}

// ---------- App State ----------
const engine = new CircuitEngine();

const ui = {
  isPlaying: false,
  clockHz: 4,
  timerId: null,
  snapToGrid: true,
  selectedNodeId: null,
  selectedWireId: null,
  activePresetId: null,
  wiring: null, // { nodeId, pin, dir, pointerX, pointerY, dragMode, startTime }
  dragging: null, // { nodeId, pointerId, offsetX, offsetY, startX, startY, moved }
  editingLabelNodeId: null,
  saveTimerId: null,
  spawnOffset: 0,
  jsonTab: 'export',
  jsonPreviewTimer: null,
  guideProgress: 0,
  inspectorSelectionKey: '',
  inspectorSignalValue: '',
  inspectorAnimationTimer: null,
};

// ---------- DOM References ----------
const el = {
  circuitName: document.getElementById('gc-circuit-name'),
  simStatus: document.getElementById('gc-sim-status'),
  simStatusText: document.getElementById('gc-sim-status-text'),
  btnPlay: document.getElementById('btn-play'),
  btnPlayIcon: document.getElementById('btn-play-icon'),
  btnPlayLabel: document.getElementById('btn-play-label'),
  btnStep: document.getElementById('btn-step'),
  btnReset: document.getElementById('btn-reset'),
  clockSpeed: document.getElementById('clock-speed'),
  clockSpeedVal: document.getElementById('clock-speed-val'),
  presetSelect: document.getElementById('preset-select'),
  btnJson: document.getElementById('btn-json'),
  btnClear: document.getElementById('btn-clear'),
  paletteIo: document.getElementById('palette-io'),
  paletteGates: document.getElementById('palette-gates'),
  guideFeedback: document.getElementById('gc-guide-feedback'),
  guideSteps: document.getElementById('gc-guide-steps'),
  guideToggle: document.getElementById('gc-guide-toggle'),
  guideStepEls: [
    document.getElementById('gc-guide-add'),
    document.getElementById('gc-guide-connect'),
    document.getElementById('gc-guide-run'),
  ],
  canvasWrap: document.getElementById('canvas-wrap'),
  canvas: document.getElementById('canvas'),
  wireEdges: document.getElementById('wire-edges'),
  wirePreview: document.getElementById('wire-preview'),
  nodeLayer: document.getElementById('node-layer'),
  wireDeleteBtn: document.getElementById('wire-delete-btn'),
  emptyState: document.getElementById('empty-state'),
  btnEmptyPreset: document.getElementById('btn-empty-preset'),
  wireBanner: document.getElementById('wire-banner'),
  wireBannerText: document.getElementById('wire-banner-text'),
  btnCancelWire: document.getElementById('btn-cancel-wire'),
  btnSnap: document.getElementById('btn-snap'),
  btnRecenter: document.getElementById('btn-recenter'),
  inspectorKind: document.getElementById('inspector-kind'),
  inspectorBody: document.getElementById('inspector-body'),
  statTick: document.getElementById('stat-tick'),
  statNodes: document.getElementById('stat-nodes'),
  statWires: document.getElementById('stat-wires'),
  statDelta: document.getElementById('stat-delta'),
  statSave: document.getElementById('stat-save'),
  statHint: document.getElementById('stat-hint'),
  jsonModal: document.getElementById('json-modal'),
  btnJsonClose: document.getElementById('btn-json-close'),
  btnJsonCancel: document.getElementById('btn-json-cancel'),
  tabExport: document.getElementById('tab-export'),
  tabImport: document.getElementById('tab-import'),
  jsonTextarea: document.getElementById('json-textarea'),
  jsonDropzone: document.getElementById('json-dropzone'),
  jsonPreview: document.getElementById('json-preview'),
  jsonPreviewStatus: document.getElementById('json-preview-status'),
  jsonPreviewSummary: document.getElementById('json-preview-summary'),
  jsonPreviewTypes: document.getElementById('json-preview-types'),
  jsonErrors: document.getElementById('json-errors'),
  jsonErrorsList: document.getElementById('json-errors-list'),
  btnJsonCopy: document.getElementById('btn-json-copy'),
  btnJsonDownload: document.getElementById('btn-json-download'),
  inputJsonFile: document.getElementById('input-json-file'),
  btnJsonApply: document.getElementById('btn-json-apply'),
  toasts: document.getElementById('toast-container'),
};

// Cached DOM nodes for surgical updates without thrashing during ticks/drags
const nodeDomMap = new Map();
const wireDomMap = new Map();

// ---------- Utilities ----------
function showToast(message, variant = 'info', duration = 2600) {
  const toast = document.createElement('div');
  toast.className = `gc-toast gc-toast--${variant}`;
  toast.textContent = message;
  el.toasts.appendChild(toast);
  window.setTimeout(() => {
    toast.remove();
  }, duration);
}

function updateGuide(progress = ui.guideProgress, message = '') {
  ui.guideProgress = Math.max(ui.guideProgress, Math.min(3, progress));
  const guidance = [
    'Add a part, connect its pins, then run the circuit.',
    'Good start. Connect an output pin to a compatible input.',
    'Now flip an input switch and step or play the circuit.',
    'Your circuit is live. Keep experimenting with the switches.',
  ];
  el.guideFeedback.textContent = message || guidance[ui.guideProgress];

  el.guideStepEls.forEach((step, index) => {
    step.classList.toggle('is-complete', index < ui.guideProgress);
    step.classList.toggle('is-current', index === ui.guideProgress && ui.guideProgress < 3);
    step.setAttribute('aria-current', index === ui.guideProgress && ui.guideProgress < 3 ? 'step' : 'false');
  });
}

function getCanvasPoint(clientX, clientY) {
  const rect = el.canvas.getBoundingClientRect();
  return {
    x: clientX - rect.left,
    y: clientY - rect.top,
  };
}

function clampToCanvas(x, y, nodeType) {
  const w = getNodeWidth(nodeType);
  const canvasW = el.canvas.clientWidth || 1400;
  const canvasH = el.canvas.clientHeight || 900;
  const maxX = Math.max(0, canvasW - w - 12);
  const maxY = Math.max(0, canvasH - NODE_H - 28);
  return {
    x: Math.max(12, Math.min(maxX, x)),
    y: Math.max(12, Math.min(maxY, y)),
  };
}

// ---------- LocalStorage Persistence ----------
function saveCircuitNow() {
  try {
    localStorage.setItem(STORAGE_KEY_CIRCUIT, engine.exportJSON(false));
    el.statSave.textContent = `Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
    el.statSave.style.color = 'var(--status-ok)';
  } catch (err) {
    el.statSave.textContent = 'Save unavailable';
    el.statSave.style.color = 'var(--status-warn)';
  }
}

function scheduleSave() {
  el.statSave.textContent = 'Saving…';
  el.statSave.style.color = 'var(--text-muted)';
  if (ui.saveTimerId !== null) {
    window.clearTimeout(ui.saveTimerId);
  }
  ui.saveTimerId = window.setTimeout(() => {
    ui.saveTimerId = null;
    saveCircuitNow();
  }, 300);
}

function savePrefs() {
  try {
    localStorage.setItem(
      STORAGE_KEY_PREFS,
      JSON.stringify({ clockHz: ui.clockHz, snapToGrid: ui.snapToGrid })
    );
  } catch {
    // Ignore storage quota/privacy restrictions.
  }
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFS);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.clockHz === 'number' && parsed.clockHz >= 1 && parsed.clockHz <= 20) {
      ui.clockHz = Math.round(parsed.clockHz);
      el.clockSpeed.value = String(ui.clockHz);
      el.clockSpeedVal.textContent = `${ui.clockHz} Hz`;
    }
    if (parsed && typeof parsed.snapToGrid === 'boolean') {
      ui.snapToGrid = parsed.snapToGrid;
      syncSnapButton();
    }
  } catch {
    // Ignore corrupt prefs.
  }
}

function restoreCircuitOrDefault() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CIRCUIT);
    if (raw) {
      const res = engine.importJSON(raw);
      if (res.ok) {
        el.presetSelect.value = '';
        el.statSave.textContent = 'Restored from local storage';
        rebuildCanvas();
        updateAllVisualStates();
        return;
      }
    }
  } catch {
    // Fallback to default preset safely.
  }

  loadPreset('half-adder', { silent: true, settle: true });
  el.statSave.textContent = 'Loaded Half Adder';
}

// ---------- Palette & Preset Setup ----------
function buildPalette() {
  const ioTypes = ['INPUT', 'OUTPUT'];
  const gateTypes = ['AND', 'OR', 'NOT', 'XOR'];

  const createPart = (type) => {
    const meta = PALETTE_META[type];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gc-part';
    btn.draggable = true;
    btn.dataset.type = type;
    btn.style.setProperty('--part-accent', meta.accent);
    btn.title = `Add ${meta.name} node (click or drag onto canvas)`;

    const icon = document.createElement('span');
    icon.className = 'gc-part__icon';
    icon.innerHTML = GATE_SVGS[type];

    const textWrap = document.createElement('span');
    const name = document.createElement('div');
    name.className = 'gc-part__name';
    name.textContent = meta.name;
    const sub = document.createElement('div');
    sub.className = 'gc-part__meta';
    sub.textContent = meta.meta;
    textWrap.append(name, sub);

    btn.append(icon, textWrap);

    btn.addEventListener('click', () => spawnNodeAtSmartSpot(type));
    btn.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('text/gatecraft-type', type);
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'copy';
      }
    });

    return btn;
  };

  ioTypes.forEach((t) => el.paletteIo.appendChild(createPart(t)));
  gateTypes.forEach((t) => el.paletteGates.appendChild(createPart(t)));
}

function buildPresetSelect() {
  for (const preset of listPresets()) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.name;
    el.presetSelect.appendChild(opt);
  }
}

function spawnNodeAtSmartSpot(type, customX = null, customY = null) {
  let x = customX;
  let y = customY;
  if (x === null || y === null) {
    const viewX = el.canvasWrap.scrollLeft + Math.min(260, el.canvasWrap.clientWidth * 0.28);
    const viewY = el.canvasWrap.scrollTop + Math.min(180, el.canvasWrap.clientHeight * 0.26);
    const step = (ui.spawnOffset % 6) * 20;
    ui.spawnOffset += 1;
    x = viewX + step;
    y = viewY + step;
  }

  const snapped = clampToCanvas(
    snapValue(x, ui.snapToGrid),
    snapValue(y, ui.snapToGrid),
    type
  );

  const defaultLabel = type === 'INPUT'
    ? `IN${countNodesOfType('INPUT') + 1}`
    : type === 'OUTPUT'
      ? `LED${countNodesOfType('OUTPUT') + 1}`
      : '';

  const node = engine.addNode(type, { x: snapped.x, y: snapped.y, label: defaultLabel });
  selectNode(node.id);
  appendNodeElement(node);
  updateEmptyState();
  updateStatusBar();
  renderInspector();
  updateGuide(1);
  scheduleSave();
  showToast(`Added ${PALETTE_META[type].name} node`, 'info', 1400);
}

function countNodesOfType(type) {
  let count = 0;
  for (const n of engine.nodes.values()) {
    if (n.type === type) count += 1;
  }
  return count;
}

// ---------- Wire Normalization & Validation ----------
function resolveWireEndpoints(a, b) {
  // Allow user to click either output->input or input->output seamlessly.
  if (a.dir === 'input' && b.dir === 'output') {
    return {
      fromNodeId: b.nodeId,
      fromPin: b.pin,
      toNodeId: a.nodeId,
      toPin: a.pin,
    };
  }
  return {
    fromNodeId: a.nodeId,
    fromPin: a.pin,
    toNodeId: b.nodeId,
    toPin: b.pin,
  };
}

function attemptWireConnection(startEnd, targetEnd) {
  const { fromNodeId, fromPin, toNodeId, toPin } = resolveWireEndpoints(startEnd, targetEnd);
  const res = engine.addWire(fromNodeId, fromPin, toNodeId, toPin);
  if (!res.ok) {
    showToast(res.error, 'err', 3000);
    el.statHint.textContent = res.error;
    el.guideFeedback.textContent = `That connection will not work: ${res.error}`;
    return false;
  }

  appendWireElement(res.wire);
  selectWire(res.wire.id);
  updateAllVisualStates();
  updateGuide(2);
  scheduleSave();
  el.statHint.textContent = 'Wire connected';
  return true;
}

function startWiring(nodeId, pin, dir, dragMode = false) {
  cancelWiring();
  const node = engine.getNode(nodeId);
  if (!node) return;
  const origin = getPinCoords(node, dir, pin);

  ui.wiring = {
    nodeId,
    pin,
    dir,
    pointerX: origin.x,
    pointerY: origin.y,
    dragMode,
    startTime: performance.now(),
  };

  el.wireBanner.hidden = false;
  el.wireBannerText.textContent =
    dir === 'output'
      ? `Connecting ${node.label || node.type}.${pin} → choose an input pin`
      : `Connecting to ${node.label || node.type}.${pin} ← choose an output pin`;

  el.wirePreview.hidden = false;
  el.wirePreview.classList.remove('is-invalid');
  updateWirePreview(origin.x, origin.y, false);
  updatePinHighlightClasses();
}

function cancelWiring() {
  if (!ui.wiring) return;
  ui.wiring = null;
  el.wireBanner.hidden = true;
  el.wirePreview.hidden = true;
  el.wirePreview.setAttribute('d', '');
  el.wirePreview.classList.remove('is-invalid');
  updatePinHighlightClasses();
}

function updateWirePreview(px, py, isInvalid = false) {
  if (!ui.wiring) return;
  const startNode = engine.getNode(ui.wiring.nodeId);
  if (!startNode) return;
  const origin = getPinCoords(startNode, ui.wiring.dir, ui.wiring.pin);
  const p1 = ui.wiring.dir === 'output' ? origin : { x: px, y: py };
  const p2 = ui.wiring.dir === 'output' ? { x: px, y: py } : origin;
  const { d } = buildWireBezier(p1, p2);
  el.wirePreview.setAttribute('d', d);
  el.wirePreview.classList.toggle('is-invalid', isInvalid);
}

function updatePinHighlightClasses() {
  const buttons = el.nodeLayer.querySelectorAll('.gc-pin');
  for (const btn of buttons) {
    btn.classList.remove('is-source', 'is-compatible', 'is-incompatible');
    if (!ui.wiring) continue;

    const nId = btn.dataset.nodeId;
    const pName = btn.dataset.pin;
    const pDir = btn.dataset.dir;

    if (nId === ui.wiring.nodeId && pName === ui.wiring.pin) {
      btn.classList.add('is-source');
      continue;
    }

    const { fromNodeId, fromPin, toNodeId, toPin } = resolveWireEndpoints(
      ui.wiring,
      { nodeId: nId, pin: pName, dir: pDir }
    );
    const check = engine.validateWire(fromNodeId, fromPin, toNodeId, toPin);
    btn.classList.add(check.ok ? 'is-compatible' : 'is-incompatible');
  }
}

// ---------- Rendering: Nodes ----------
function appendNodeElement(node) {
  const def = NODE_DEFS[node.type];
  const card = document.createElement('div');
  card.className = `gc-node ${def.category === 'io' ? 'gc-node--io' : 'gc-node--gate'}`;
  card.dataset.nodeId = node.id;
  card.dataset.type = node.type;
  card.style.transform = `translate3d(${node.x}px, ${node.y}px, 0)`;

  const badge = document.createElement('span');
  badge.className = 'gc-node__badge';
  badge.textContent = def.title;
  card.appendChild(badge);

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'gc-node__delete';
  delBtn.title = `Delete ${def.title} node (Del)`;
  delBtn.setAttribute('aria-label', `Delete ${node.label || def.title} node`);
  delBtn.textContent = '×';
  delBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    deleteNodeById(node.id);
  });
  card.appendChild(delBtn);

  let toggleBtn = null;
  let ledEl = null;
  let ledStateEl = null;

  if (node.type === 'INPUT') {
    toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'gc-toggle';
    toggleBtn.setAttribute('aria-pressed', node.value ? 'true' : 'false');
    const knob = document.createElement('span');
    knob.className = 'gc-toggle__knob';
    const txt = document.createElement('span');
    txt.className = 'gc-toggle__val';
    txt.textContent = node.value ? '1' : '0';
    toggleBtn.append(knob, txt);

    toggleBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const bit = engine.toggleInput(node.id);
      if (!ui.isPlaying) engine.settle(32);
      selectNode(node.id);
      updateAllVisualStates();
      scheduleSave();
      el.statHint.textContent = `${node.label || node.id} toggled to ${bit}`;
    });
    card.appendChild(toggleBtn);
  } else if (node.type === 'OUTPUT') {
    ledEl = document.createElement('div');
    ledEl.className = 'gc-led';
    const bulb = document.createElement('span');
    bulb.className = 'gc-led__bulb';
    ledStateEl = document.createElement('span');
    ledStateEl.className = 'gc-led__state';
    ledStateEl.textContent = '0';
    ledEl.append(bulb, ledStateEl);
    card.appendChild(ledEl);
  } else {
    const sym = document.createElement('div');
    sym.className = 'gc-node__symbol';
    sym.innerHTML = GATE_SVGS[node.type];
    card.appendChild(sym);
  }

  const labelEl = document.createElement('span');
  labelEl.className = 'gc-node__label';
  labelEl.textContent = node.label;
  labelEl.title = 'Double-click to rename';
  labelEl.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    beginLabelEdit(node.id);
  });
  card.appendChild(labelEl);

  // Pins (left = inputs, right = outputs)
  const pinEls = { inputs: {}, outputs: {} };

  const createPin = (pinName, side) => {
    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = `gc-pin gc-pin--${side === 'input' ? 'in' : 'out'}`;
    pinBtn.dataset.nodeId = node.id;
    pinBtn.dataset.pin = pinName;
    pinBtn.dataset.dir = side;
    pinBtn.style.top = `${getPinLocalY(node.type, side, pinName)}px`;
    pinBtn.title = `${side === 'input' ? 'Input' : 'Output'} pin: ${pinName}`;
    pinBtn.setAttribute('aria-label', `${node.label || node.type} ${side} pin ${pinName}`);

    const dot = document.createElement('span');
    dot.className = 'gc-pin__dot';
    pinBtn.appendChild(dot);

    if (def.inputs.length > 1 && side === 'input') {
      const pname = document.createElement('span');
      pname.className = 'gc-pin__name';
      pname.textContent = pinName;
      pinBtn.appendChild(pname);
    }

    pinBtn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();

      if (ui.wiring) {
        // Complete wire on second click
        const startEnd = ui.wiring;
        cancelWiring();
        if (startEnd.nodeId === node.id && startEnd.pin === pinName) {
          return;
        }
        attemptWireConnection(startEnd, { nodeId: node.id, pin: pinName, dir: side });
      } else {
        startWiring(node.id, pinName, side, true);
      }
    });

    pinBtn.addEventListener('pointerup', (e) => {
      if (!ui.wiring || !ui.wiring.dragMode) return;
      const elapsed = performance.now() - ui.wiring.startTime;
      const isSamePin = ui.wiring.nodeId === node.id && ui.wiring.pin === pinName;
      if (isSamePin) {
        // Short click keeps click-to-wire mode active!
        if (elapsed < 320) {
          ui.wiring.dragMode = false;
        } else {
          cancelWiring();
        }
        return;
      }

      e.stopPropagation();
      const startEnd = ui.wiring;
      cancelWiring();
      attemptWireConnection(startEnd, { nodeId: node.id, pin: pinName, dir: side });
    });

    pinBtn.addEventListener('pointerenter', () => {
      if (!ui.wiring) return;
      const { fromNodeId, fromPin, toNodeId, toPin } = resolveWireEndpoints(
        ui.wiring,
        { nodeId: node.id, pin: pinName, dir: side }
      );
      const valid = engine.validateWire(fromNodeId, fromPin, toNodeId, toPin).ok;
      const pinPos = getPinCoords(node, side, pinName);
      updateWirePreview(pinPos.x, pinPos.y, !valid);
    });

    card.appendChild(pinBtn);
    if (side === 'input') pinEls.inputs[pinName] = pinBtn;
    else pinEls.outputs[pinName] = pinBtn;
  };

  for (const inPin of def.inputs) createPin(inPin, 'input');
  for (const outPin of def.outputs) createPin(outPin, 'output');

  // Node dragging
  card.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('.gc-pin, .gc-toggle, .gc-node__delete, .gc-node__label-input')) return;
    if (ui.wiring) {
      cancelWiring();
    }

    selectNode(node.id);
    const pt = getCanvasPoint(e.clientX, e.clientY);
    ui.dragging = {
      nodeId: node.id,
      pointerId: e.pointerId,
      offsetX: pt.x - node.x,
      offsetY: pt.y - node.y,
      startX: node.x,
      startY: node.y,
      moved: false,
    };
    card.classList.add('is-dragging');
    card.setPointerCapture?.(e.pointerId);
    e.stopPropagation();
  });

  card.addEventListener('pointermove', (e) => {
    if (!ui.dragging || ui.dragging.nodeId !== node.id) return;
    const pt = getCanvasPoint(e.clientX, e.clientY);
    const next = clampToCanvas(
      snapValue(pt.x - ui.dragging.offsetX, ui.snapToGrid),
      snapValue(pt.y - ui.dragging.offsetY, ui.snapToGrid),
      node.type
    );
    if (next.x !== node.x || next.y !== node.y) {
      engine.moveNode(node.id, next.x, next.y);
      card.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`;
      ui.dragging.moved = true;
      updateConnectedWires(node.id);
      if (ui.selectedNodeId === node.id) {
        updateInspectorCoords(node);
      }
    }
  });

  const endDrag = (e) => {
    if (!ui.dragging || ui.dragging.nodeId !== node.id) return;
    const { moved } = ui.dragging;
    ui.dragging = null;
    card.classList.remove('is-dragging');
    if (card.hasPointerCapture?.(e.pointerId)) {
      card.releasePointerCapture(e.pointerId);
    }
    if (moved) {
      scheduleSave();
    }
  };

  card.addEventListener('pointerup', endDrag);
  card.addEventListener('pointercancel', endDrag);

  card.addEventListener('dblclick', (e) => {
    if (e.target.closest('.gc-pin, .gc-toggle, .gc-node__delete')) return;
    beginLabelEdit(node.id);
  });

  el.nodeLayer.appendChild(card);
  nodeDomMap.set(node.id, { card, labelEl, toggleBtn, ledEl, ledStateEl, pinEls });
}

function beginLabelEdit(nodeId) {
  const node = engine.getNode(nodeId);
  const entry = nodeDomMap.get(nodeId);
  if (!node || !entry || ui.editingLabelNodeId === nodeId) return;

  ui.editingLabelNodeId = nodeId;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'gc-node__label-input';
  input.maxLength = 40;
  input.value = node.label;
  entry.labelEl.style.visibility = 'hidden';
  entry.card.appendChild(input);
  input.focus();
  input.select();

  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    ui.editingLabelNodeId = null;
    if (commit) {
      engine.renameNode(nodeId, input.value);
      entry.labelEl.textContent = node.label;
      scheduleSave();
      renderInspector();
    }
    input.remove();
    entry.labelEl.style.visibility = '';
  };

  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('pointerdown', (e) => e.stopPropagation());
}

// ---------- Rendering: Wires ----------
function appendWireElement(wire) {
  const g = document.createElementNS(SVG_NS, 'g');
  g.classList.add('gc-wire-group');
  g.dataset.wireId = wire.id;

  const hit = document.createElementNS(SVG_NS, 'path');
  hit.classList.add('gc-wire-hit');

  const base = document.createElementNS(SVG_NS, 'path');
  base.classList.add('gc-wire-base');

  const pulse = document.createElementNS(SVG_NS, 'path');
  pulse.classList.add('gc-wire-pulse');

  g.append(hit, base, pulse);

  g.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (ui.wiring) cancelWiring();
    selectWire(wire.id);
  });

  el.wireEdges.appendChild(g);
  wireDomMap.set(wire.id, { g, hit, base, pulse, midX: 0, midY: 0 });
  updateWireGeometry(wire);
}

function updateWireGeometry(wire) {
  const dom = wireDomMap.get(wire.id);
  const fromNode = engine.getNode(wire.from.nodeId);
  const toNode = engine.getNode(wire.to.nodeId);
  if (!dom || !fromNode || !toNode) return;

  const p1 = getPinCoords(fromNode, 'output', wire.from.pin);
  const p2 = getPinCoords(toNode, 'input', wire.to.pin);
  const { d, midX, midY } = buildWireBezier(p1, p2);

  dom.hit.setAttribute('d', d);
  dom.base.setAttribute('d', d);
  dom.pulse.setAttribute('d', d);
  dom.midX = midX;
  dom.midY = midY;

  if (ui.selectedWireId === wire.id) {
    positionWireDeleteButton(dom);
  }
}

function updateConnectedWires(nodeId) {
  for (const wire of engine.wires.values()) {
    if (wire.from.nodeId === nodeId || wire.to.nodeId === nodeId) {
      updateWireGeometry(wire);
    }
  }
}

function positionWireDeleteButton(dom) {
  el.wireDeleteBtn.style.left = `${dom.midX}px`;
  el.wireDeleteBtn.style.top = `${dom.midY}px`;
  el.wireDeleteBtn.hidden = false;
}

function rebuildCanvas() {
  el.nodeLayer.replaceChildren();
  el.wireEdges.replaceChildren();
  nodeDomMap.clear();
  wireDomMap.clear();
  el.wireDeleteBtn.hidden = true;

  for (const node of engine.nodes.values()) {
    appendNodeElement(node);
  }
  for (const wire of engine.wires.values()) {
    appendWireElement(wire);
  }

  el.circuitName.textContent = engine.name;
  updateEmptyState();
}

function updateEmptyState() {
  el.emptyState.hidden = engine.nodes.size > 0;
}

// ---------- State Sync ----------
function updateAllVisualStates() {
  for (const node of engine.nodes.values()) {
    const entry = nodeDomMap.get(node.id);
    if (!entry) continue;
    const def = NODE_DEFS[node.type];
    const isSelected = ui.selectedNodeId === node.id;
    entry.card.classList.toggle('is-selected', isSelected);

    let isHigh = false;
    if (node.type === 'INPUT') {
      isHigh = node.value === 1;
      entry.toggleBtn.classList.toggle('is-on', isHigh);
      entry.toggleBtn.setAttribute('aria-pressed', isHigh ? 'true' : 'false');
      entry.toggleBtn.querySelector('.gc-toggle__val').textContent = isHigh ? '1' : '0';
    } else if (node.type === 'OUTPUT') {
      isHigh = engine.getNodeInput(node.id, 'in') === 1;
      entry.ledEl.classList.toggle('is-on', isHigh);
      entry.ledStateEl.textContent = isHigh ? '1' : '0';
    } else {
      isHigh = engine.getNodeOutput(node.id, 'out') === 1;
    }

    entry.card.classList.toggle('is-high', isHigh);
    if (entry.labelEl.textContent !== node.label) {
      entry.labelEl.textContent = node.label;
    }

    for (const inPin of def.inputs) {
      entry.pinEls.inputs[inPin]?.classList.toggle('is-high', engine.getNodeInput(node.id, inPin) === 1);
    }
    for (const outPin of def.outputs) {
      entry.pinEls.outputs[outPin]?.classList.toggle('is-high', engine.getNodeOutput(node.id, outPin) === 1);
    }
  }

  for (const wire of engine.wires.values()) {
    const dom = wireDomMap.get(wire.id);
    if (!dom) continue;
    const sig = engine.getWireValue(wire.id);
    dom.g.classList.toggle('is-high', sig === 1);
    dom.g.classList.toggle('is-selected', ui.selectedWireId === wire.id);
  }

  if (ui.selectedWireId && wireDomMap.has(ui.selectedWireId)) {
    positionWireDeleteButton(wireDomMap.get(ui.selectedWireId));
  } else {
    el.wireDeleteBtn.hidden = true;
  }

  updateStatusBar();
  renderInspector();
}

function updateStatusBar() {
  el.circuitName.textContent = engine.name;
  el.statTick.textContent = String(engine.tickCount).padStart(5, '0');
  el.statNodes.textContent = String(engine.nodes.size);
  el.statWires.textContent = String(engine.wires.size);
  el.statDelta.textContent = String(engine.lastChangedCount);

  el.simStatus.classList.remove('is-running', 'is-oscillating');
  if (engine.oscillating && ui.isPlaying) {
    el.simStatus.classList.add('is-running', 'is-oscillating');
    el.simStatusText.textContent = 'OSCILLATING';
  } else if (ui.isPlaying) {
    el.simStatus.classList.add('is-running');
    el.simStatusText.textContent = engine.lastChangedCount === 0 && engine.tickCount > 0 ? 'SETTLED' : 'RUNNING';
  } else if (engine.oscillating) {
    el.simStatus.classList.add('is-oscillating');
    el.simStatusText.textContent = 'OSCILLATING';
  } else {
    el.simStatusText.textContent = 'PAUSED';
  }
}

// ---------- Selection & Deletion ----------
function selectNode(nodeId) {
  ui.selectedNodeId = nodeId;
  ui.selectedWireId = null;
  updateAllVisualStates();
}

function selectWire(wireId) {
  ui.selectedWireId = wireId;
  ui.selectedNodeId = null;
  updateAllVisualStates();
}

function clearSelection() {
  if (ui.selectedNodeId === null && ui.selectedWireId === null) return;
  ui.selectedNodeId = null;
  ui.selectedWireId = null;
  updateAllVisualStates();
}

function deleteNodeById(nodeId) {
  const node = engine.getNode(nodeId);
  if (!node) return;
  const res = engine.deleteNode(nodeId);
  if (!res.ok) return;

  for (const wId of res.removedWires) {
    wireDomMap.get(wId)?.g.remove();
    wireDomMap.delete(wId);
    if (ui.selectedWireId === wId) ui.selectedWireId = null;
  }

  nodeDomMap.get(nodeId)?.card.remove();
  nodeDomMap.delete(nodeId);
  if (ui.selectedNodeId === nodeId) ui.selectedNodeId = null;

  updateEmptyState();
  updateAllVisualStates();
  scheduleSave();

  const wireMsg = res.removedWires.length
    ? ` & ${res.removedWires.length} wire${res.removedWires.length === 1 ? '' : 's'}`
    : '';
  showToast(`Deleted ${node.label || node.type}${wireMsg}`, 'warn', 1800);
}

function deleteWireById(wireId) {
  const res = engine.deleteWire(wireId);
  if (!res.ok) return;
  wireDomMap.get(wireId)?.g.remove();
  wireDomMap.delete(wireId);
  if (ui.selectedWireId === wireId) ui.selectedWireId = null;
  updateAllVisualStates();
  scheduleSave();
  showToast('Wire deleted', 'warn', 1400);
}

function deleteSelected() {
  if (ui.selectedNodeId) {
    deleteNodeById(ui.selectedNodeId);
  } else if (ui.selectedWireId) {
    deleteWireById(ui.selectedWireId);
  }
}

// ---------- Inspector Panel ----------
function updateInspectorCoords(node) {
  const posEl = el.inspectorBody.querySelector('[data-insp="coords"]');
  if (posEl) {
    posEl.textContent = `${Math.round(node.x)}, ${Math.round(node.y)}`;
  }
}

function renderInspector() {
  const body = el.inspectorBody;
  const selectionKey = ui.selectedNodeId && engine.nodes.has(ui.selectedNodeId)
    ? `node:${ui.selectedNodeId}`
    : ui.selectedWireId && engine.wires.has(ui.selectedWireId)
      ? `wire:${ui.selectedWireId}`
      : 'start';

  if (selectionKey !== ui.inspectorSelectionKey) {
    ui.inspectorSelectionKey = selectionKey;
    if (ui.inspectorAnimationTimer !== null) {
      window.clearTimeout(ui.inspectorAnimationTimer);
    }
    body.classList.remove('is-selection-change');
    void body.offsetWidth;
    body.classList.add('is-selection-change');
    ui.inspectorAnimationTimer = window.setTimeout(() => {
      body.classList.remove('is-selection-change');
      ui.inspectorAnimationTimer = null;
    }, 240);
  }

  body.replaceChildren();

  if (ui.selectedNodeId && engine.nodes.has(ui.selectedNodeId)) {
    const node = engine.getNode(ui.selectedNodeId);
    const def = NODE_DEFS[node.type];
    const state = engine.getNodeState(node.id);
    const componentName = PALETTE_META[node.type]?.name || def.title;
    el.inspectorKind.textContent = componentName;

    const heading = document.createElement('h3');
    heading.className = 'gc-inspector__title';
    heading.textContent = node.label || componentName;
    const description = document.createElement('p');
    description.className = 'gc-insp-desc';
    description.textContent = COMPONENT_GUIDANCE[node.type];
    body.append(heading, description);

    if (node.type === 'INPUT') {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'gc-inspector__switch';
      toggle.setAttribute('aria-pressed', node.value ? 'true' : 'false');
      toggle.textContent = `Switch is ${node.value ? '1' : '0'} · change`;
      const signalValue = `${selectionKey}:${node.value}`;
      if (ui.inspectorSignalValue !== signalValue) {
        toggle.classList.add('is-value-changing');
        ui.inspectorSignalValue = signalValue;
      }
      toggle.addEventListener('click', () => {
        engine.toggleInput(node.id);
        if (!ui.isPlaying) engine.settle(32);
        updateAllVisualStates();
        scheduleSave();
      });
      body.appendChild(toggle);
    } else {
      const signal = document.createElement('p');
      signal.className = 'gc-inspector__signal';
      if (node.type === 'OUTPUT') {
        const bit = engine.getNodeInput(node.id, 'in');
        signal.textContent = `Output: ${bit ? '1 · HIGH' : '0 · LOW'}`;
      } else {
        const inputs = def.inputs.map((pin) => `${pin} ${state.inputs[pin]}`).join(' · ');
        const output = engine.getNodeOutput(node.id, 'out');
        signal.textContent = `${inputs}  →  ${output}`;
      }
      if (ui.inspectorSignalValue !== `${selectionKey}:${signal.textContent}`) {
        signal.classList.add('is-value-changing');
        ui.inspectorSignalValue = `${selectionKey}:${signal.textContent}`;
      }
      body.appendChild(signal);
    }

    const rename = document.createElement('details');
    rename.className = 'gc-inspector__disclosure';
    const renameSummary = document.createElement('summary');
    renameSummary.textContent = 'Rename component';
    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.className = 'sw-input gc-insp-input';
    labelInput.maxLength = 40;
    labelInput.value = node.label;
    labelInput.placeholder = 'Optional label';
    labelInput.setAttribute('aria-label', 'Component label');
    labelInput.addEventListener('change', () => {
      engine.renameNode(node.id, labelInput.value);
      const entry = nodeDomMap.get(node.id);
      if (entry) entry.labelEl.textContent = node.label;
      scheduleSave();
      renderInspector();
    });
    rename.append(renameSummary, labelInput);
    body.appendChild(rename);

    if (def.truthTable) {
      const truth = document.createElement('details');
      truth.className = 'gc-inspector__disclosure';
      const truthSummary = document.createElement('summary');
      truthSummary.textContent = 'Show truth table';
      const table = document.createElement('table');
      table.className = 'gc-truth';

      const thead = document.createElement('thead');
      const hr = document.createElement('tr');
      for (const col of [...def.inputs, 'out']) {
        const th = document.createElement('th');
        th.textContent = col;
        hr.appendChild(th);
      }
      thead.appendChild(hr);

      const tbody = document.createElement('tbody');
      for (const row of def.truthTable) {
        const tr = document.createElement('tr');
        const matches = def.inputs.every((pin, idx) => state.inputs[pin] === row[idx]);
        if (matches) tr.classList.add('is-active');
        for (const cell of row) {
          const td = document.createElement('td');
          td.textContent = String(cell);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }

      table.append(thead, tbody);
      truth.append(truthSummary, table);
      body.appendChild(truth);
    }

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'gc-inspector__remove';
    remove.textContent = 'Remove component';
    remove.addEventListener('click', () => deleteNodeById(node.id));
    body.appendChild(remove);
    return;
  }

  if (ui.selectedWireId && engine.wires.has(ui.selectedWireId)) {
    const wire = engine.wires.get(ui.selectedWireId);
    const sig = engine.getWireValue(wire.id);
    const src = engine.getNode(wire.from.nodeId);
    const dst = engine.getNode(wire.to.nodeId);
    el.inspectorKind.textContent = 'Connection';

    const title = document.createElement('h3');
    title.className = 'gc-inspector__title';
    title.textContent = `${src?.label || src?.type}.${wire.from.pin} → ${dst?.label || dst?.type}.${wire.to.pin}`;
    const signal = document.createElement('p');
    signal.className = 'gc-inspector__signal';
    signal.textContent = sig ? 'Signal is 1 · HIGH' : 'Signal is 0 · LOW';
    if (ui.inspectorSignalValue !== `${selectionKey}:${signal.textContent}`) {
      signal.classList.add('is-value-changing');
      ui.inspectorSignalValue = `${selectionKey}:${signal.textContent}`;
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'gc-inspector__remove';
    remove.textContent = 'Remove connection';
    remove.addEventListener('click', () => deleteWireById(wire.id));
    body.append(title, signal, remove);
    return;
  }

  el.inspectorKind.textContent = 'Start here';
  const title = document.createElement('h3');
  title.className = 'gc-inspector__title';
  title.textContent = 'Build a circuit';
  const description = document.createElement('p');
  description.className = 'gc-insp-desc';
  description.textContent = 'Choose a working example, then flip its input switches and watch the outputs change.';
  body.append(title, description);

  for (const [presetId, label] of [
    ['and-logic', 'AND Logic'],
    ['half-adder', 'Half Adder'],
    ['sr-latch', 'SR-Latch'],
  ]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gc-preset-link';
    button.textContent = label;
    button.addEventListener('click', () => loadPreset(presetId, { settle: true }));
    body.appendChild(button);
  }
}

// ---------- Playback Controls ----------
function executeSingleTick() {
  engine.tick();
  updateAllVisualStates();
  updateGuide(3);
}

function startPlayback() {
  if (ui.isPlaying) return;
  ui.isPlaying = true;
  el.btnPlay.classList.add('is-active');
  el.btnPlayIcon.textContent = '⏸';
  el.btnPlayLabel.textContent = 'Pause';
  restartTimer();
  updateStatusBar();
}

function pausePlayback() {
  ui.isPlaying = false;
  if (ui.timerId !== null) {
    window.clearInterval(ui.timerId);
    ui.timerId = null;
  }
  el.btnPlay.classList.remove('is-active');
  el.btnPlayIcon.textContent = '▶';
  el.btnPlayLabel.textContent = 'Play';
  updateStatusBar();
}

function togglePlayback() {
  if (ui.isPlaying) pausePlayback();
  else startPlayback();
}

function restartTimer() {
  if (ui.timerId !== null) {
    window.clearInterval(ui.timerId);
    ui.timerId = null;
  }
  if (!ui.isPlaying) return;
  const ms = Math.max(50, Math.round(1000 / ui.clockHz));
  ui.timerId = window.setInterval(executeSingleTick, ms);
}

// ---------- Presets & Clear ----------
function loadPreset(presetId, { silent = false, settle = false, autoPlay = false } = {}) {
  const preset = getPreset(presetId);
  if (!preset) return;

  cancelWiring();
  pausePlayback();
  const res = engine.importData(preset.data);
  if (!res.ok) {
    showToast(`Failed to load preset: ${res.errors[0]}`, 'err');
    return;
  }

  ui.activePresetId = preset.id;
  ui.selectedNodeId = null;
  ui.selectedWireId = null;
  el.presetSelect.value = preset.id;

  if (settle) {
    engine.settle(12);
  }

  rebuildCanvas();
  updateAllVisualStates();
  scheduleSave();

  if (autoPlay) {
    startPlayback();
  }

  if (!silent) {
    showToast(
      autoPlay ? `Loaded ${preset.name} (running)` : `Loaded ${preset.name}`,
      'ok',
      2200
    );
  }
}

function syncSnapButton() {
  el.btnSnap.classList.toggle('is-active', ui.snapToGrid);
  el.btnSnap.setAttribute('aria-pressed', ui.snapToGrid ? 'true' : 'false');
}

function recenterLayout() {
  if (engine.nodes.size === 0) return;
  let minX = Infinity;
  let minY = Infinity;
  for (const n of engine.nodes.values()) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
  }
  const shiftX = 60 - minX;
  const shiftY = 60 - minY;
  for (const n of engine.nodes.values()) {
    const nextX = snapValue(Math.max(20, n.x + shiftX), ui.snapToGrid);
    const nextY = snapValue(Math.max(20, n.y + shiftY), ui.snapToGrid);
    engine.moveNode(n.id, nextX, nextY);
    const entry = nodeDomMap.get(n.id);
    if (entry) entry.card.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
  }
  for (const wire of engine.wires.values()) {
    updateWireGeometry(wire);
  }
  el.canvasWrap.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
  scheduleSave();
}

// ---------- JSON Import / Export Modal ----------
function openJsonModal(tab = 'export') {
  setJsonTab(tab);
  el.jsonModal.hidden = false;
  el.jsonTextarea.focus();
}

function closeJsonModal() {
  el.jsonModal.hidden = true;
  clearJsonErrors();
}

function clearJsonErrors() {
  el.jsonErrors.hidden = true;
  el.jsonErrorsList.replaceChildren();
}

function showJsonErrors(errors) {
  el.jsonErrorsList.replaceChildren();
  for (const msg of errors) {
    const li = document.createElement('li');
    li.textContent = msg;
    el.jsonErrorsList.appendChild(li);
  }
  el.jsonErrors.hidden = false;
}

function setJsonTab(tab) {
  ui.jsonTab = tab;
  const isExport = tab === 'export';
  document.getElementById('json-panel').dataset.tab = tab;
  el.tabExport.classList.toggle('is-active', isExport);
  el.tabExport.setAttribute('aria-selected', String(isExport));
  el.tabImport.classList.toggle('is-active', !isExport);
  el.tabImport.setAttribute('aria-selected', String(!isExport));

  el.jsonTextarea.readOnly = isExport;
  el.btnJsonCopy.hidden = !isExport;
  el.btnJsonDownload.hidden = !isExport;
  el.jsonDropzone.hidden = isExport;
  el.jsonPreview.hidden = isExport;
  el.btnJsonApply.hidden = isExport;

  clearJsonErrors();
  if (isExport) {
    el.jsonTextarea.value = engine.exportJSON(true);
    el.jsonTextarea.placeholder = '';
  } else {
    el.jsonTextarea.value = '';
    el.jsonTextarea.placeholder = 'Paste a circuit JSON payload here, or drop a .json file…';
    updateJsonPreview();
  }
}

function updateJsonPreview() {
  const raw = el.jsonTextarea.value.trim();
  el.jsonPreviewTypes.replaceChildren();

  if (!raw) {
    el.jsonPreview.dataset.state = 'empty';
    el.jsonPreviewStatus.textContent = 'Waiting for a circuit';
    el.jsonPreviewSummary.textContent = 'Paste JSON or choose a file to see its parts.';
    return;
  }

  const result = validateCircuitSchema(raw, { allowString: true });
  if (!result.ok) {
    el.jsonPreview.dataset.state = 'invalid';
    el.jsonPreviewStatus.textContent = 'Needs a quick check';
    el.jsonPreviewSummary.textContent = 'The circuit preview will appear once the JSON is complete and valid.';
    return;
  }

  const typeNames = {
    INPUT: 'Toggle',
    OUTPUT: 'LED',
    AND: 'AND',
    OR: 'OR',
    NOT: 'NOT',
    XOR: 'XOR',
  };
  const counts = new Map();
  for (const node of result.data.nodes) {
    counts.set(node.type, (counts.get(node.type) || 0) + 1);
  }

  el.jsonPreview.dataset.state = 'valid';
  el.jsonPreviewStatus.textContent = 'Ready to import';
  const name = result.data.name || 'Untitled circuit';
  const nodeLabel = `${result.data.nodes.length} ${result.data.nodes.length === 1 ? 'part' : 'parts'}`;
  const wireLabel = `${result.data.wires.length} ${result.data.wires.length === 1 ? 'connection' : 'connections'}`;
  el.jsonPreviewSummary.textContent = `${name} · ${nodeLabel} · ${wireLabel}`;
  for (const [type, count] of counts) {
    const item = document.createElement('span');
    item.className = 'gc-json-preview__type';
    item.textContent = `${typeNames[type] || type} ×${count}`;
    el.jsonPreviewTypes.appendChild(item);
  }
}

function scheduleJsonPreview() {
  if (ui.jsonPreviewTimer !== null) {
    window.clearTimeout(ui.jsonPreviewTimer);
  }
  ui.jsonPreviewTimer = window.setTimeout(() => {
    ui.jsonPreviewTimer = null;
    updateJsonPreview();
  }, 180);
}

async function loadJsonFile(file) {
  if (!file) return;
  try {
    el.jsonTextarea.value = await file.text();
    clearJsonErrors();
    updateJsonPreview();
    if (el.jsonPreview.dataset.state === 'valid') {
      showToast('Circuit preview ready — check it before importing', 'ok', 2000);
    }
  } catch {
    showJsonErrors(['Could not read this file. Try another JSON file.']);
    showToast('Could not read that circuit file', 'err', 2200);
  }
}

async function copyExportJson() {
  const text = el.jsonTextarea.value;
  try {
    await navigator.clipboard.writeText(text);
    showToast('Circuit JSON copied to clipboard', 'ok', 1800);
  } catch {
    el.jsonTextarea.select();
    showToast('Clipboard blocked — press Ctrl/Cmd+C', 'warn', 2200);
  }
}

function downloadExportJson() {
  const safeName = (engine.name || 'circuit')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') || 'circuit';
  const blob = new Blob([engine.exportJSON(true)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `gatecraft-${safeName}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`Downloaded gatecraft-${safeName}.json`, 'ok', 1800);
}

function applyImportJson() {
  const raw = el.jsonTextarea.value;
  if (!raw.trim()) {
    showJsonErrors(['Input is empty. Paste a circuit JSON payload first.']);
    return;
  }

  const res = engine.importJSON(raw);
  if (!res.ok) {
    showJsonErrors(res.errors);
    showToast(`Import rejected (${res.errors.length} error${res.errors.length === 1 ? '' : 's'})`, 'err', 2600);
    return;
  }

  cancelWiring();
  pausePlayback();
  ui.activePresetId = null;
  ui.selectedNodeId = null;
  ui.selectedWireId = null;
  el.presetSelect.value = '';
  rebuildCanvas();
  updateAllVisualStates();
  scheduleSave();
  closeJsonModal();
  showToast(`Imported "${engine.name}" (${engine.nodes.size} nodes, ${engine.wires.size} wires)`, 'ok', 2400);
}

// ---------- Event Listeners ----------
function bindEvents() {
  el.guideToggle.addEventListener('click', () => {
    const expanded = el.guideToggle.getAttribute('aria-expanded') === 'true';
    el.guideSteps.hidden = expanded;
    el.guideToggle.setAttribute('aria-expanded', String(!expanded));
    el.guideToggle.textContent = expanded ? 'Show guide' : 'Hide guide';
  });

  // Toolbar controls
  el.btnPlay.addEventListener('click', togglePlayback);
  el.btnStep.addEventListener('click', () => {
    if (ui.isPlaying) pausePlayback();
    executeSingleTick();
    el.statHint.textContent = `Stepped to tick ${engine.tickCount}`;
  });
  el.btnReset.addEventListener('click', () => {
    pausePlayback();
    engine.resetStates();
    updateAllVisualStates();
    scheduleSave();
    showToast('Simulation states reset to 0', 'info', 1600);
  });

  el.clockSpeed.addEventListener('input', () => {
    ui.clockHz = Number(el.clockSpeed.value);
    el.clockSpeedVal.textContent = `${ui.clockHz} Hz`;
    if (ui.isPlaying) restartTimer();
    savePrefs();
    renderInspector();
  });

  el.presetSelect.addEventListener('change', () => {
    const id = el.presetSelect.value;
    if (!id) return;
    const isOsc = id === 'ring-oscillator';
    loadPreset(id, { settle: !isOsc, autoPlay: isOsc });
  });

  el.btnClear.addEventListener('click', () => {
    if (engine.nodes.size === 0) return;
    const confirmed = window.confirm(`Clear all ${engine.nodes.size} nodes and ${engine.wires.size} wires?`);
    if (!confirmed) return;
    cancelWiring();
    pausePlayback();
    engine.clear();
    ui.activePresetId = null;
    ui.selectedNodeId = null;
    ui.selectedWireId = null;
    el.presetSelect.value = '';
    rebuildCanvas();
    updateAllVisualStates();
    scheduleSave();
    showToast('Canvas cleared', 'warn', 1600);
  });

  el.btnEmptyPreset.addEventListener('click', () => loadPreset('half-adder', { settle: true }));
  el.btnCancelWire.addEventListener('click', cancelWiring);
  el.wireDeleteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (ui.selectedWireId) deleteWireById(ui.selectedWireId);
  });

  el.btnSnap.addEventListener('click', () => {
    ui.snapToGrid = !ui.snapToGrid;
    syncSnapButton();
    savePrefs();
    showToast(ui.snapToGrid ? 'Snap-to-grid enabled (20px)' : 'Free positioning enabled', 'info', 1400);
  });

  el.btnRecenter.addEventListener('click', recenterLayout);

  // Canvas pointer & drag/drop
  el.canvas.addEventListener('pointermove', (e) => {
    if (!ui.wiring) return;
    const pt = getCanvasPoint(e.clientX, e.clientY);
    ui.wiring.pointerX = pt.x;
    ui.wiring.pointerY = pt.y;
    if (!e.target.closest('.gc-pin')) {
      updateWirePreview(pt.x, pt.y, false);
    }
  });

  el.canvas.addEventListener('pointerup', (e) => {
    if (!ui.wiring) return;
    // Dropping a dragged wire on empty canvas cancels it cleanly.
    if (ui.wiring.dragMode && !e.target.closest('.gc-pin')) {
      const elapsed = performance.now() - ui.wiring.startTime;
      if (elapsed > 260) {
        cancelWiring();
      } else {
        ui.wiring.dragMode = false;
      }
    }
  });

  el.canvas.addEventListener('pointerdown', (e) => {
    if (e.target === el.canvas || e.target === el.wireEdges) {
      if (ui.wiring) {
        cancelWiring();
      } else {
        clearSelection();
      }
    }
  });

  el.canvas.addEventListener('contextmenu', (e) => {
    if (ui.wiring) {
      e.preventDefault();
      cancelWiring();
      el.statHint.textContent = 'Wire cancelled';
    }
  });

  // Palette HTML5 Drag & Drop onto canvas
  el.canvasWrap.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('text/gatecraft-type')) {
      e.preventDefault();
      el.canvasWrap.classList.add('is-drop-active');
    }
  });
  el.canvasWrap.addEventListener('dragleave', (e) => {
    if (e.target === el.canvasWrap) {
      el.canvasWrap.classList.remove('is-drop-active');
    }
  });
  el.canvasWrap.addEventListener('drop', (e) => {
    el.canvasWrap.classList.remove('is-drop-active');
    const type = e.dataTransfer?.getData('text/gatecraft-type');
    if (!type || !NODE_DEFS[type]) return;
    e.preventDefault();
    const pt = getCanvasPoint(e.clientX, e.clientY);
    spawnNodeAtSmartSpot(type, pt.x - getNodeWidth(type) / 2, pt.y - NODE_H / 2);
  });

  // JSON Modal events
  el.btnJson.addEventListener('click', () => openJsonModal('export'));
  el.btnJsonClose.addEventListener('click', closeJsonModal);
  el.btnJsonCancel.addEventListener('click', closeJsonModal);
  el.jsonModal.addEventListener('click', (e) => {
    if (e.target === el.jsonModal) closeJsonModal();
  });
  el.tabExport.addEventListener('click', () => setJsonTab('export'));
  el.tabImport.addEventListener('click', () => setJsonTab('import'));
  el.btnJsonCopy.addEventListener('click', copyExportJson);
  el.btnJsonDownload.addEventListener('click', downloadExportJson);
  el.btnJsonApply.addEventListener('click', applyImportJson);

  el.jsonTextarea.addEventListener('input', scheduleJsonPreview);
  el.jsonDropzone.addEventListener('click', () => el.inputJsonFile.click());
  el.jsonDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    el.jsonDropzone.classList.add('is-dragover');
  });
  el.jsonDropzone.addEventListener('dragleave', (e) => {
    if (e.target === el.jsonDropzone) el.jsonDropzone.classList.remove('is-dragover');
  });
  el.jsonDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    el.jsonDropzone.classList.remove('is-dragover');
    loadJsonFile(e.dataTransfer?.files?.[0]);
  });

  el.inputJsonFile.addEventListener('change', async () => {
    const file = el.inputJsonFile.files?.[0];
    if (!file) return;
    await loadJsonFile(file);
    el.inputJsonFile.value = '';
  });

  // Global Keyboard Shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.key === 'Escape') {
      if (!el.jsonModal.hidden) {
        closeJsonModal();
        return;
      }
      if (ui.wiring) {
        cancelWiring();
        el.statHint.textContent = 'Wire cancelled';
        return;
      }
      clearSelection();
      return;
    }

    if (isTyping || !el.jsonModal.hidden) return;

    if (e.code === 'Space') {
      e.preventDefault();
      togglePlayback();
    } else if (e.key === 's' || e.key === 'S') {
      e.preventDefault();
      if (ui.isPlaying) pausePlayback();
      executeSingleTick();
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      pausePlayback();
      engine.resetStates();
      updateAllVisualStates();
      scheduleSave();
      showToast('Simulation states reset to 0', 'info', 1400);
    } else if (e.key === 'j' || e.key === 'J') {
      e.preventDefault();
      openJsonModal('export');
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (ui.selectedNodeId || ui.selectedWireId) {
        e.preventDefault();
        deleteSelected();
      }
    }
  });
}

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

// ---------- Boot ----------
function init() {
  mountSuiteNav('5');
  buildPalette();
  buildPresetSelect();
  loadPrefs();
  bindEvents();
  restoreCircuitOrDefault();
  updateGuide();
}

init();
