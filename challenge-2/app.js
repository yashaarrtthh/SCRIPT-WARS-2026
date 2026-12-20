/**
 * PixelReplay — Interactive UI, High-DPI Canvas Renderer, Pointer Events,
 * Persistence, Export/Import & Replay Playback Controller
 */

import {
  CELL_COUNT,
  DEFAULT_PALETTE,
  EMPTY_COLOR,
  GRID_SIZE,
  PixelReplayEngine,
  SPEED_OPTIONS,
  countPaintedCells,
  inBounds,
  normalizeColor,
  toCoords,
  toIndex,
} from './engine.js';

const STORAGE_KEY = 'sw2026_pixelreplay_v1';
const BASE_FRAME_MS_STROKE = 520;
const BASE_FRAME_MS_PIXEL = 90;
const CLEAR_FRAME_PAUSE_MS = 320;
const PNG_EXPORT_SIZE = 512;

// Curated demo sprite (retro cyan/violet rocket) committed as distinct undoable strokes.
const DEMO_STROKES = [
  {
    label: 'Rocket hull',
    color: '#e2e8f0',
    cells: [
      [7, 2], [8, 2],
      [6, 3], [7, 3], [8, 3], [9, 3],
      [6, 4], [7, 4], [8, 4], [9, 4],
      [5, 5], [6, 5], [7, 5], [8, 5], [9, 5], [10, 5],
      [5, 6], [6, 6], [7, 6], [8, 6], [9, 6], [10, 6],
      [5, 7], [6, 7], [7, 7], [8, 7], [9, 7], [10, 7],
      [5, 8], [6, 8], [7, 8], [8, 8], [9, 8], [10, 8],
      [5, 9], [6, 9], [7, 9], [8, 9], [9, 9], [10, 9],
      [6, 10], [7, 10], [8, 10], [9, 10],
    ],
  },
  {
    label: 'Nose cone',
    color: '#f87171',
    cells: [
      [7, 1], [8, 1],
      [7, 2], [8, 2],
      [6, 3], [9, 3],
    ],
  },
  {
    label: 'Side fins',
    color: '#a78bfa',
    cells: [
      [4, 8], [4, 9], [3, 9], [3, 10], [4, 10], [5, 10],
      [11, 8], [11, 9], [12, 9], [12, 10], [11, 10], [10, 10],
    ],
  },
  {
    label: 'Viewport glass',
    color: '#22d3ee',
    cells: [
      [7, 5], [8, 5],
      [7, 6], [8, 6],
    ],
  },
  {
    label: 'Panel trim',
    color: '#334155',
    cells: [
      [6, 10], [7, 10], [8, 10], [9, 10],
      [6, 11], [9, 11],
      [7, 11], [8, 11],
    ],
  },
  {
    label: 'Thruster flame',
    color: '#fb923c',
    cells: [
      [6, 12], [7, 12], [8, 12], [9, 12],
      [7, 13], [8, 13],
    ],
  },
  {
    label: 'Exhaust core',
    color: '#fbbf24',
    cells: [
      [7, 12], [8, 12],
      [7, 13], [8, 13],
      [7, 14],
    ],
  },
  {
    label: 'Stars',
    color: '#34d399',
    cells: [
      [2, 2], [13, 3], [1, 6], [14, 7], [2, 13], [13, 12],
    ],
  },
];

// ---------- DOM References ----------
const el = {
  statusBadge: document.getElementById('statusBadge'),
  paintedBadge: document.getElementById('paintedBadge'),
  cursorBadge: document.getElementById('cursorBadge'),
  storageBadge: document.getElementById('storageBadge'),
  activeToolBadge: document.getElementById('activeToolBadge'),

  toolDraw: document.getElementById('toolDraw'),
  toolErase: document.getElementById('toolErase'),
  toolPick: document.getElementById('toolPick'),
  customColorInput: document.getElementById('customColorInput'),
  activeColorHex: document.getElementById('activeColorHex'),
  paletteGrid: document.getElementById('paletteGrid'),

  toggleGridBtn: document.getElementById('toggleGridBtn'),
  clearCanvasBtn: document.getElementById('clearCanvasBtn'),
  loadDemoBtn: document.getElementById('loadDemoBtn'),
  exportPngBtn: document.getElementById('exportPngBtn'),
  exportJsonBtn: document.getElementById('exportJsonBtn'),
  importJsonBtn: document.getElementById('importJsonBtn'),
  importFileInput: document.getElementById('importFileInput'),

  canvasFrame: document.getElementById('canvasFrame'),
  canvas: document.getElementById('pixelCanvas'),
  replayBanner: document.getElementById('replayBanner'),
  replayBannerText: document.getElementById('replayBannerText'),
  hoverCoordBadge: document.getElementById('hoverCoordBadge'),
  hoverColorBadge: document.getElementById('hoverColorBadge'),
  strokeHint: document.getElementById('strokeHint'),
  lastActionMeta: document.getElementById('lastActionMeta'),

  branchStateBadge: document.getElementById('branchStateBadge'),
  undoDepthVal: document.getElementById('undoDepthVal'),
  redoDepthVal: document.getElementById('redoDepthVal'),
  totalStrokesVal: document.getElementById('totalStrokesVal'),
  undoBtn: document.getElementById('undoBtn'),
  redoBtn: document.getElementById('redoBtn'),
  branchNotice: document.getElementById('branchNotice'),
  branchNoticeText: document.getElementById('branchNoticeText'),
  historyTimeline: document.getElementById('historyTimeline'),

  replayDeck: document.getElementById('replayDeck'),
  replayStatusBadge: document.getElementById('replayStatusBadge'),
  replayPlayBtn: document.getElementById('replayPlayBtn'),
  replayStepBackBtn: document.getElementById('replayStepBackBtn'),
  replayStepFwdBtn: document.getElementById('replayStepFwdBtn'),
  replayStopBtn: document.getElementById('replayStopBtn'),
  replayScrubber: document.getElementById('replayScrubber'),
  replaySpeedReadout: document.getElementById('replaySpeedReadout'),
  replayFrameCounter: document.getElementById('replayFrameCounter'),
  replayFrameLabel: document.getElementById('replayFrameLabel'),
  replayProgressPct: document.getElementById('replayProgressPct'),

  toast: document.getElementById('toast'),
};

const ctx = el.canvas.getContext('2d');

// ---------- Application State ----------
const engine = new PixelReplayEngine();
const state = {
  tool: 'draw', // 'draw' | 'erase' | 'pick'
  activeColor: DEFAULT_PALETTE[4], // Engineering Cyan
  palette: [...DEFAULT_PALETTE],
  showGrid: true,
  hoverCell: null, // { x, y } | null
  activePointerId: null,
  lastCell: null, // { x, y } | null
  storageAvailable: true,

  // Replay playback controller
  replayMode: 'stroke', // 'stroke' | 'pixel'
  replaySpeed: 1,
  replayPlaying: false,
  rafId: null,
  lastTickTs: 0,
  elapsedMs: 0,
};

let toastTimer = null;
let needsRender = true;
let canvasCssSize = 512;
let canvasDpr = 1;

// ---------- Toast Helper ----------
function showToast(message, tone = 'info', durationMs = 2600) {
  el.toast.textContent = message;
  el.toast.className = 'pr-toast is-visible';
  if (tone === 'warn') el.toast.classList.add('pr-toast--warn');
  else if (tone === 'ok') el.toast.classList.add('pr-toast--ok');
  else if (tone === 'violet') el.toast.classList.add('pr-toast--violet');
  else if (tone === 'err') el.toast.classList.add('pr-toast--err');

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.classList.remove('is-visible');
  }, durationMs);
}

// ---------- Persistence ----------
function saveToStorage() {
  if (!state.storageAvailable) return;
  try {
    const payload = engine.serializeState({
      activeColor: state.activeColor,
      tool: state.tool,
      showGrid: state.showGrid,
      palette: state.palette,
    });
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    el.storageBadge.textContent = 'Saved';
    el.storageBadge.className = 'sw-badge sw-badge--ok';
  } catch {
    state.storageAvailable = false;
    el.storageBadge.textContent = 'Memory Only';
    el.storageBadge.className = 'sw-badge sw-badge--warn';
  }
}

function loadFromStorage() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      el.storageBadge.textContent = 'Ready';
      return false;
    }
    const parsed = JSON.parse(raw);
    const result = engine.loadState(parsed);
    if (!result.ok) {
      el.storageBadge.textContent = 'Reset (Bad Data)';
      el.storageBadge.className = 'sw-badge sw-badge--warn';
      showToast(`Saved data was invalid and skipped: ${result.error}`, 'warn', 3600);
      return false;
    }
    state.activeColor = result.meta.activeColor;
    state.tool = result.meta.tool;
    state.showGrid = result.meta.showGrid;
    state.palette = result.meta.palette;
    el.storageBadge.textContent = 'Restored';
    el.storageBadge.className = 'sw-badge sw-badge--ok';
    return true;
  } catch {
    state.storageAvailable = false;
    el.storageBadge.textContent = 'Memory Only';
    el.storageBadge.className = 'sw-badge sw-badge--warn';
    return false;
  }
}

// ---------- Canvas Sizing & High-DPI Rendering ----------
function syncCanvasResolution() {
  const rect = el.canvasFrame.getBoundingClientRect();
  const cssSize = Math.max(128, Math.floor(rect.width));
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  if (cssSize === canvasCssSize && dpr === canvasDpr && el.canvas.width === Math.round(cssSize * dpr)) {
    return;
  }
  canvasCssSize = cssSize;
  canvasDpr = dpr;
  el.canvas.width = Math.round(cssSize * dpr);
  el.canvas.height = Math.round(cssSize * dpr);
  needsRender = true;
}

function drawCheckerboard(cellPx, totalPx) {
  ctx.fillStyle = '#0f141f';
  ctx.fillRect(0, 0, totalPx, totalPx);

  ctx.fillStyle = '#151c2b';
  const sub = cellPx / 2;
  for (let y = 0; y < GRID_SIZE * 2; y += 1) {
    for (let x = 0; x < GRID_SIZE * 2; x += 1) {
      if ((x + y) % 2 === 1) {
        ctx.fillRect(x * sub, y * sub, sub, sub);
      }
    }
  }
}

function renderCanvas() {
  syncCanvasResolution();
  const totalPx = el.canvas.width;
  const cellPx = totalPx / GRID_SIZE;

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // 1. Transparency checkerboard
  drawCheckerboard(cellPx, totalPx);

  // 2. Pixels (live grid or replay frame)
  const displayGrid = engine.getDisplayGrid();
  for (let i = 0; i < CELL_COUNT; i += 1) {
    const color = displayGrid[i];
    if (color === EMPTY_COLOR) continue;
    const x = i % GRID_SIZE;
    const y = Math.floor(i / GRID_SIZE);
    ctx.fillStyle = color;
    ctx.fillRect(
      Math.floor(x * cellPx),
      Math.floor(y * cellPx),
      Math.ceil(cellPx),
      Math.ceil(cellPx)
    );
  }

  // 3. Subtle gridlines toggle
  if (state.showGrid) {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = Math.max(1, canvasDpr * 0.75);
    ctx.beginPath();
    for (let g = 1; g < GRID_SIZE; g += 1) {
      const pos = Math.round(g * cellPx) + 0.5;
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, totalPx);
      ctx.moveTo(0, pos);
      ctx.lineTo(totalPx, pos);
    }
    ctx.stroke();

    // Subtle 4x4 major engineering guide lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.beginPath();
    for (let g = 4; g < GRID_SIZE; g += 4) {
      const pos = Math.round(g * cellPx) + 0.5;
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, totalPx);
      ctx.moveTo(0, pos);
      ctx.lineTo(totalPx, pos);
    }
    ctx.stroke();
  }

  // 4. Replay changed-pixel highlights
  if (engine.isReplaying) {
    const replay = engine.getReplayState();
    const changed = replay?.frame?.changedIndices || [];
    if (changed.length > 0) {
      ctx.strokeStyle = '#a78bfa';
      ctx.lineWidth = Math.max(2, canvasDpr * 1.6);
      for (const idx of changed) {
        const coords = toCoords(idx);
        const rx = coords.x * cellPx;
        const ry = coords.y * cellPx;
        ctx.strokeRect(rx + 1, ry + 1, cellPx - 2, cellPx - 2);
      }
    }
  } else if (state.hoverCell && inBounds(state.hoverCell.x, state.hoverCell.y)) {
    // 5. Hover preview ghost & crisp reticle
    const { x, y } = state.hoverCell;
    const rx = x * cellPx;
    const ry = y * cellPx;

    if (state.tool === 'draw') {
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = state.activeColor;
      ctx.fillRect(rx, ry, cellPx, cellPx);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.5, canvasDpr * 1.25);
      ctx.strokeRect(rx + 1, ry + 1, cellPx - 2, cellPx - 2);
    } else if (state.tool === 'erase') {
      ctx.fillStyle = 'rgba(248, 113, 113, 0.25)';
      ctx.fillRect(rx, ry, cellPx, cellPx);
      ctx.strokeStyle = '#f87171';
      ctx.lineWidth = Math.max(1.5, canvasDpr * 1.25);
      ctx.strokeRect(rx + 1, ry + 1, cellPx - 2, cellPx - 2);
    } else if (state.tool === 'pick') {
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = Math.max(2, canvasDpr * 1.5);
      ctx.strokeRect(rx + 1, ry + 1, cellPx - 2, cellPx - 2);
    }
  }

  ctx.restore();
  needsRender = false;
}

// ---------- UI Sync ----------
function renderPalette() {
  el.paletteGrid.textContent = '';
  for (const hex of state.palette) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pr-swatch';
    btn.style.backgroundColor = hex;
    btn.dataset.color = hex;
    btn.title = hex.toUpperCase();
    btn.setAttribute('aria-label', `Select color ${hex.toUpperCase()}`);
    if (hex.toLowerCase() === state.activeColor.toLowerCase()) {
      btn.classList.add('is-active');
      btn.setAttribute('aria-pressed', 'true');
    } else {
      btn.setAttribute('aria-pressed', 'false');
    }
    btn.addEventListener('click', () => {
      setActiveColor(hex, true);
    });
    el.paletteGrid.appendChild(btn);
  }
}

function updateColorUI() {
  el.customColorInput.value = state.activeColor;
  el.activeColorHex.textContent = state.activeColor.toUpperCase();
  const swatches = el.paletteGrid.querySelectorAll('.pr-swatch');
  for (const sw of swatches) {
    const active = sw.dataset.color.toLowerCase() === state.activeColor.toLowerCase();
    sw.classList.toggle('is-active', active);
    sw.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function updateToolUI() {
  const buttons = [
    [el.toolDraw, 'draw'],
    [el.toolErase, 'erase'],
    [el.toolPick, 'pick'],
  ];
  for (const [btn, tool] of buttons) {
    const active = state.tool === tool;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
    btn.disabled = engine.isReplaying;
  }

  el.activeToolBadge.textContent = state.tool.toUpperCase();
  el.canvasFrame.classList.remove('tool-draw', 'tool-erase', 'tool-pick');
  el.canvasFrame.classList.add(`tool-${state.tool}`);
}

function updateHoverBadges() {
  if (!state.hoverCell || !inBounds(state.hoverCell.x, state.hoverCell.y)) {
    el.hoverCoordBadge.textContent = '— , —';
    el.hoverColorBadge.textContent = 'Empty';
    el.hoverColorBadge.style.borderColor = '';
    return;
  }
  const { x, y } = state.hoverCell;
  const displayGrid = engine.getDisplayGrid();
  const color = displayGrid[toIndex(x, y)];
  el.hoverCoordBadge.textContent = `X:${x}  Y:${y}`;
  el.hoverColorBadge.textContent = color ? color.toUpperCase() : 'Empty';
  el.hoverColorBadge.style.borderColor = color || '';
}

function renderHistoryTimeline() {
  const info = engine.getHistoryInfo();
  const locked = engine.isReplaying;

  el.undoDepthVal.textContent = String(info.undoDepth);
  el.redoDepthVal.textContent = String(info.redoDepth);
  el.totalStrokesVal.textContent = String(info.total);
  el.cursorBadge.textContent = `Rev ${info.cursor} / ${info.total}`;

  el.undoBtn.disabled = !info.canUndo;
  el.redoBtn.disabled = !info.canRedo;

  if (info.redoDepth > 0) {
    el.branchStateBadge.textContent = `BRANCH (-${info.redoDepth})`;
    el.branchStateBadge.className = 'sw-badge sw-badge--warn sw-mono';
    el.branchNotice.classList.add('is-visible');
    el.branchNoticeText.textContent = `Editing now will discard ${info.redoDepth} redo ${info.redoDepth === 1 ? 'entry' : 'entries'}.`;
  } else {
    el.branchStateBadge.textContent = 'HEAD';
    el.branchStateBadge.className = 'sw-badge sw-badge--ok sw-mono';
    el.branchNotice.classList.remove('is-visible');
  }

  el.historyTimeline.textContent = '';

  // Revision 0: Blank canvas anchor
  const rootBtn = document.createElement('button');
  rootBtn.type = 'button';
  rootBtn.className = 'pr-timeline-item' + (info.cursor === 0 ? ' is-current' : '');
  rootBtn.disabled = locked;
  rootBtn.setAttribute('role', 'listitem');
  rootBtn.innerHTML = `
    <span class="pr-timeline-item__idx">#0</span>
    <span class="pr-timeline-item__swatch" aria-hidden="true"></span>
    <span class="pr-timeline-item__body">
      <span class="pr-timeline-item__label">Blank Canvas</span>
      <span class="pr-timeline-item__meta">Initial empty 16×16 matrix</span>
    </span>
    <span class="pr-timeline-item__badge">${info.cursor === 0 ? 'CUR' : '0 px'}</span>
  `;
  rootBtn.addEventListener('click', () => handleJumpToCursor(0));
  el.historyTimeline.appendChild(rootBtn);

  // Committed entries #1..#N
  for (let i = 0; i < info.entries.length; i += 1) {
    const entry = info.entries[i];
    const rev = i + 1;
    const isCurrent = rev === info.cursor;
    const isRedo = rev > info.cursor;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pr-timeline-item';
    if (isCurrent) btn.classList.add('is-current');
    if (isRedo) btn.classList.add('is-redo');
    btn.disabled = locked;
    btn.setAttribute('role', 'listitem');

    const idxSpan = document.createElement('span');
    idxSpan.className = 'pr-timeline-item__idx';
    idxSpan.textContent = `#${rev}`;

    const swatch = document.createElement('span');
    swatch.className = 'pr-timeline-item__swatch';
    swatch.setAttribute('aria-hidden', 'true');
    if (entry.type === 'stroke' && entry.color) {
      swatch.style.background = entry.color;
    } else if (entry.type === 'clear') {
      swatch.style.background = 'linear-gradient(135deg, #f87171 50%, #0f172a 50%)';
    }

    const body = document.createElement('span');
    body.className = 'pr-timeline-item__body';

    const label = document.createElement('span');
    label.className = 'pr-timeline-item__label';
    label.textContent = entry.label;

    const meta = document.createElement('span');
    meta.className = 'pr-timeline-item__meta';
    const typeLabel =
      entry.type === 'clear' ? 'Clear transaction' : entry.type === 'erase' ? 'Erase stroke' : 'Brush stroke';
    meta.textContent = isRedo ? `${typeLabel} · redo branch` : typeLabel;

    body.append(label, meta);

    const badge = document.createElement('span');
    badge.className = 'pr-timeline-item__badge';
    badge.textContent = isCurrent
      ? 'CUR'
      : isRedo
        ? 'REDO'
        : `${entry.deltas.length} px`;

    btn.append(idxSpan, swatch, body, badge);
    btn.addEventListener('click', () => handleJumpToCursor(rev));
    el.historyTimeline.appendChild(btn);
  }

  // Keep active entry scrolled into view
  const activeItem = el.historyTimeline.querySelector('.is-current');
  if (activeItem) {
    activeItem.scrollIntoView({ block: 'nearest' });
  }
}

function updateReplayUI() {
  const active = engine.isReplaying;
  const rs = engine.getReplayState();
  const hasHistory = engine.cursor > 0;

  el.replayDeck.classList.toggle('is-active', active);
  el.canvasFrame.classList.toggle('is-replaying', active);
  el.replayBanner.classList.toggle('pr-hidden', !active);

  // Destructive actions guarded while replaying
  el.clearCanvasBtn.disabled = active;
  el.loadDemoBtn.disabled = active;
  el.importJsonBtn.disabled = active;

  // Mode pills
  document.querySelectorAll('[data-replay-mode]').forEach((btn) => {
    const isSel = btn.dataset.replayMode === state.replayMode;
    btn.classList.toggle('is-active', isSel);
    btn.setAttribute('aria-pressed', isSel ? 'true' : 'false');
  });

  // Speed pills
  document.querySelectorAll('[data-speed]').forEach((btn) => {
    const isSel = Number(btn.dataset.speed) === state.replaySpeed;
    btn.classList.toggle('is-active', isSel);
    btn.setAttribute('aria-pressed', isSel ? 'true' : 'false');
  });
  el.replaySpeedReadout.textContent = `${state.replaySpeed}×`;

  if (!active || !rs) {
    el.replayStatusBadge.textContent = hasHistory ? 'Ready' : 'No Strokes';
    el.replayStatusBadge.className = 'sw-badge sw-badge--violet sw-mono';
    el.replayPlayBtn.textContent = '▶ Play Replay';
    el.replayPlayBtn.disabled = !hasHistory;
    el.replayStepBackBtn.disabled = true;
    el.replayStepFwdBtn.disabled = true;
    el.replayStopBtn.disabled = true;
    el.replayScrubber.disabled = true;
    el.replayScrubber.min = '0';
    el.replayScrubber.max = '0';
    el.replayScrubber.value = '0';
    el.replayFrameCounter.textContent = '0 / 0';
    el.replayProgressPct.textContent = '0%';
    el.replayFrameLabel.textContent = hasHistory
      ? `Ready to replay ${engine.cursor} committed ${engine.cursor === 1 ? 'entry' : 'entries'} (${state.replayMode} mode).`
      : 'Draw at least one stroke (or Load Demo Sprite) to unlock animated replay.';
    return;
  }

  const maxIdx = Math.max(0, rs.frameCount - 1);
  const pct = maxIdx === 0 ? 100 : Math.round((rs.frameIndex / maxIdx) * 100);

  el.replayStatusBadge.textContent = state.replayPlaying ? 'Playing' : rs.isEnd ? 'Finished' : 'Paused';
  el.replayPlayBtn.disabled = false;
  el.replayPlayBtn.textContent = state.replayPlaying
    ? '⏸ Pause'
    : rs.isEnd
      ? '↻ Replay Again'
      : '▶ Resume';
  el.replayStepBackBtn.disabled = rs.isStart;
  el.replayStepFwdBtn.disabled = rs.isEnd;
  el.replayStopBtn.disabled = false;
  el.replayScrubber.disabled = false;
  el.replayScrubber.min = '0';
  el.replayScrubber.max = String(maxIdx);
  el.replayScrubber.value = String(rs.frameIndex);
  el.replayFrameCounter.textContent = `${rs.frameIndex} / ${maxIdx}`;
  el.replayProgressPct.textContent = `${pct}%`;
  el.replayFrameLabel.textContent = rs.frame.label;
  el.replayBannerText.textContent = state.replayPlaying
    ? `Replaying ${rs.frameIndex}/${maxIdx} · Editing Locked`
    : `Replay Paused ${rs.frameIndex}/${maxIdx} · Stop to Edit`;
}

function updateHeaderStats() {
  const displayGrid = engine.getDisplayGrid();
  const painted = countPaintedCells(displayGrid);
  el.paintedBadge.textContent = `${painted} / ${CELL_COUNT} px`;

  if (engine.isReplaying) {
    el.statusBadge.textContent = state.replayPlaying ? 'Replaying' : 'Replay Paused';
    el.statusBadge.className = 'sw-badge sw-badge--violet';
  } else if (engine.isDrawing) {
    el.statusBadge.textContent = 'Drawing';
    el.statusBadge.className = 'sw-badge sw-badge--cyan';
  } else {
    el.statusBadge.textContent = 'Ready';
    el.statusBadge.className = 'sw-badge sw-badge--ok';
  }

  el.toggleGridBtn.classList.toggle('is-active', state.showGrid);
  el.toggleGridBtn.setAttribute('aria-pressed', state.showGrid ? 'true' : 'false');
}

function refreshAllUI() {
  updateToolUI();
  updateColorUI();
  updateHeaderStats();
  updateHoverBadges();
  renderHistoryTimeline();
  updateReplayUI();
  needsRender = true;
}

// ---------- Editing Actions ----------
function setTool(tool) {
  if (engine.isReplaying) {
    guardReplayEdit();
    return;
  }
  state.tool = tool;
  updateToolUI();
  saveToStorage();
  needsRender = true;
}

function setActiveColor(hex, switchToDraw = false) {
  try {
    const normalized = normalizeColor(hex);
    if (!normalized) return;
    state.activeColor = normalized;
    if (switchToDraw && state.tool !== 'draw' && !engine.isReplaying) {
      state.tool = 'draw';
      updateToolUI();
    }
    updateColorUI();
    saveToStorage();
    needsRender = true;
  } catch {
    showToast('Invalid hex color value.', 'err');
  }
}

function guardReplayEdit() {
  showToast('Replay is active — click "Stop / Restore" to resume editing.', 'violet', 2400);
  el.replayStopBtn.focus({ preventScroll: true });
}

function pickColorAt(x, y) {
  if (!inBounds(x, y)) return;
  const color = engine.getCell(x, y);
  if (color === EMPTY_COLOR) {
    showToast(`Cell (${x}, ${y}) is empty — nothing to pick.`, 'warn', 1800);
    return;
  }
  setActiveColor(color, true);
  showToast(`Picked ${color.toUpperCase()} from (${x}, ${y}).`, 'ok', 1600);
}

function handleUndo() {
  if (engine.isReplaying) return guardReplayEdit();
  const res = engine.undo();
  if (!res.changed) return;
  el.lastActionMeta.textContent = `Undid: ${res.entry.label}`;
  saveToStorage();
  refreshAllUI();
}

function handleRedo() {
  if (engine.isReplaying) return guardReplayEdit();
  const res = engine.redo();
  if (!res.changed) return;
  el.lastActionMeta.textContent = `Redid: ${res.entry.label}`;
  saveToStorage();
  refreshAllUI();
}

function handleJumpToCursor(target) {
  if (engine.isReplaying) return guardReplayEdit();
  const res = engine.jumpToCursor(target);
  if (!res.changed) return;
  el.lastActionMeta.textContent = `Jumped to Rev ${res.cursor}`;
  saveToStorage();
  refreshAllUI();
}

function handleClear() {
  if (engine.isReplaying) return guardReplayEdit();
  const res = engine.clearCanvas();
  if (!res.committed) {
    showToast('Canvas is already blank (no-op not added to history).', 'info', 2000);
    return;
  }
  if (res.truncatedCount > 0) {
    showToast(`Cleared ${res.deltaCount} px · discarded ${res.truncatedCount} redo entries.`, 'warn');
  } else {
    showToast(`Cleared ${res.deltaCount} px (1 undoable transaction).`, 'ok', 2000);
  }
  el.lastActionMeta.textContent = res.entry.label;
  saveToStorage();
  refreshAllUI();
}

function handleLoadDemo() {
  if (engine.isReplaying) return guardReplayEdit();
  // Start from blank cleanly if canvas has strokes, recorded as undoable clear
  if (countPaintedCells(engine.getGrid()) > 0) {
    engine.clearCanvas({ label: 'Clear before demo' });
  }
  let added = 0;
  for (const stroke of DEMO_STROKES) {
    engine.beginStroke({ type: 'stroke', color: stroke.color });
    for (const [x, y] of stroke.cells) {
      engine.paintCell(x, y);
    }
    const commit = engine.commitStroke({ label: stroke.label });
    if (commit.committed) added += 1;
  }
  el.lastActionMeta.textContent = `Loaded demo sprite (${added} strokes)`;
  saveToStorage();
  refreshAllUI();
  showToast(`Loaded demo rocket (${added} strokes). Try Play Replay!`, 'violet', 2800);
}

// ---------- Pointer Events Mapping & Drag Painting ----------
function clientToCell(clientX, clientY) {
  const rect = el.canvas.getBoundingClientRect();
  const cellCss = rect.width / GRID_SIZE;
  return {
    x: Math.floor((clientX - rect.left) / cellCss),
    y: Math.floor((clientY - rect.top) / cellCss),
  };
}

function onPointerDown(e) {
  // Primary mouse button only; touch/stylus always report 0 or -1
  if (e.pointerType === 'mouse' && e.button !== 0) return;

  const cell = clientToCell(e.clientX, e.clientY);
  state.hoverCell = inBounds(cell.x, cell.y) ? cell : null;
  updateHoverBadges();

  if (engine.isReplaying) {
    guardReplayEdit();
    return;
  }

  // Alt+click or Eyedropper picks color directly without creating a transaction
  if (e.altKey || state.tool === 'pick') {
    if (inBounds(cell.x, cell.y)) {
      pickColorAt(cell.x, cell.y);
    }
    return;
  }

  // Prevent extra touch finger from interrupting active stroke
  if (state.activePointerId !== null) return;

  e.preventDefault();
  try {
    el.canvas.setPointerCapture(e.pointerId);
  } catch {
    // Defensive for synthetic pointer events without active capture state
  }

  state.activePointerId = e.pointerId;
  state.lastCell = cell;
  el.canvasFrame.classList.add('is-drawing');

  engine.beginStroke({
    type: state.tool === 'erase' ? 'erase' : 'stroke',
    color: state.activeColor,
  });

  if (inBounds(cell.x, cell.y)) {
    engine.paintCell(cell.x, cell.y);
  }
  updateHeaderStats();
  needsRender = true;
}

function onPointerMove(e) {
  const cell = clientToCell(e.clientX, e.clientY);
  state.hoverCell = inBounds(cell.x, cell.y) ? cell : null;
  updateHoverBadges();
  needsRender = true;

  if (state.activePointerId !== e.pointerId || !engine.isDrawing) {
    return;
  }

  e.preventDefault();
  if (state.lastCell) {
    // Bresenham line interpolation guarantees zero gaps on fast drags
    engine.paintLine(state.lastCell.x, state.lastCell.y, cell.x, cell.y);
  } else if (inBounds(cell.x, cell.y)) {
    engine.paintCell(cell.x, cell.y);
  }
  state.lastCell = cell;
  updateHeaderStats();
}

function finishPointerStroke(e, cancel = false) {
  if (state.activePointerId !== e.pointerId) return;

  try {
    if (el.canvas.hasPointerCapture(e.pointerId)) {
      el.canvas.releasePointerCapture(e.pointerId);
    }
  } catch {
    // Ignore release error on lost capture
  }

  state.activePointerId = null;
  state.lastCell = null;
  el.canvasFrame.classList.remove('is-drawing');

  if (cancel) {
    const res = engine.cancelStroke();
    if (res.canceled && res.restoredCount > 0) {
      showToast('Stroke canceled — canvas restored.', 'warn', 1800);
    }
    refreshAllUI();
    return;
  }

  const res = engine.commitStroke();
  if (res.committed) {
    el.lastActionMeta.textContent = `${res.entry.label} · 1 transaction`;
    if (res.truncatedCount > 0) {
      showToast(
        `New branch created — discarded ${res.truncatedCount} redo ${res.truncatedCount === 1 ? 'entry' : 'entries'}.`,
        'warn',
        2600
      );
    }
    saveToStorage();
  } else if (res.reason === 'noop') {
    el.lastActionMeta.textContent = 'No-op stroke suppressed';
  }
  refreshAllUI();
}

function onPointerLeave() {
  if (state.activePointerId === null) {
    state.hoverCell = null;
    updateHoverBadges();
    needsRender = true;
  }
}

// ---------- Replay Controller ----------
function cancelReplayRaf() {
  if (state.rafId !== null) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
}

function currentFrameDurationMs() {
  const rs = engine.getReplayState();
  if (!rs) return BASE_FRAME_MS_STROKE;
  let base = state.replayMode === 'pixel' ? BASE_FRAME_MS_PIXEL : BASE_FRAME_MS_STROKE;
  if (state.replayMode === 'pixel' && rs.frame.type === 'clear') {
    base = CLEAR_FRAME_PAUSE_MS;
  }
  return Math.max(20, base / state.replaySpeed);
}

function replayTick(ts) {
  if (!state.replayPlaying || !engine.isReplaying) {
    cancelReplayRaf();
    return;
  }

  if (state.lastTickTs === 0) {
    state.lastTickTs = ts;
  }
  const dt = ts - state.lastTickTs;
  state.lastTickTs = ts;
  state.elapsedMs += dt;

  const duration = currentFrameDurationMs();
  if (state.elapsedMs >= duration) {
    state.elapsedMs = 0;
    const step = engine.stepReplay(1);
    needsRender = true;
    updateHeaderStats();
    updateReplayUI();

    if (step.isEnd) {
      state.replayPlaying = false;
      cancelReplayRaf();
      updateHeaderStats();
      updateReplayUI();
      showToast('Replay finished. Scrub freely or click Stop / Restore.', 'violet', 2400);
      return;
    }
  }

  state.rafId = requestAnimationFrame(replayTick);
}

function startReplayPlayback() {
  if (engine.cursor === 0) {
    showToast('Nothing to replay yet — paint a stroke first.', 'warn', 2000);
    return;
  }

  if (!engine.isReplaying) {
    engine.enterReplay({ mode: state.replayMode });
    state.replayPlaying = true;
    state.lastTickTs = 0;
    state.elapsedMs = 0;
    refreshAllUI();
    state.rafId = requestAnimationFrame(replayTick);
    return;
  }

  // Toggle play/pause
  if (state.replayPlaying) {
    state.replayPlaying = false;
    cancelReplayRaf();
    updateHeaderStats();
    updateReplayUI();
  } else {
    const rs = engine.getReplayState();
    if (rs && rs.isEnd) {
      engine.seekReplay(0);
    }
    state.replayPlaying = true;
    state.lastTickTs = 0;
    state.elapsedMs = 0;
    updateHeaderStats();
    updateReplayUI();
    needsRender = true;
    state.rafId = requestAnimationFrame(replayTick);
  }
}

function stopAndRestoreReplay() {
  if (!engine.isReplaying) return;
  state.replayPlaying = false;
  cancelReplayRaf();
  engine.exitReplay();
  refreshAllUI();
  showToast('Replay stopped — exact pre-replay canvas restored.', 'ok', 2200);
}

function switchReplayMode(mode) {
  if (mode !== 'stroke' && mode !== 'pixel') return;
  if (state.replayMode === mode) return;
  state.replayMode = mode;

  if (engine.isReplaying) {
    const prevPlaying = state.replayPlaying;
    const prevState = engine.getReplayState();
    const prevPct =
      prevState.frameCount > 1 ? prevState.frameIndex / (prevState.frameCount - 1) : 0;

    // Rebuilds frames cleanly while preserving the original pre-replay snapshot
    engine.enterReplay({ mode });
    const nextState = engine.getReplayState();
    const targetFrame = Math.round(prevPct * Math.max(0, nextState.frameCount - 1));
    engine.seekReplay(targetFrame);
    state.elapsedMs = 0;
    state.lastTickTs = 0;
    state.replayPlaying = prevPlaying && targetFrame < nextState.frameCount - 1;
    if (!state.replayPlaying) cancelReplayRaf();
  }

  refreshAllUI();
}

function setReplaySpeed(speed) {
  if (!SPEED_OPTIONS.includes(speed)) return;
  state.replaySpeed = speed;
  state.elapsedMs = 0;
  updateReplayUI();
}

// ---------- Export / Import ----------
function exportPng() {
  const offscreen = document.createElement('canvas');
  offscreen.width = PNG_EXPORT_SIZE;
  offscreen.height = PNG_EXPORT_SIZE;
  const octx = offscreen.getContext('2d');
  octx.imageSmoothingEnabled = false;

  const grid = engine.isReplaying ? engine.replay.snapshot.grid : engine.getGrid();
  const cellPx = PNG_EXPORT_SIZE / GRID_SIZE;
  for (let i = 0; i < CELL_COUNT; i += 1) {
    const color = grid[i];
    if (color === EMPTY_COLOR) continue;
    const coords = toCoords(i);
    octx.fillStyle = color;
    octx.fillRect(coords.x * cellPx, coords.y * cellPx, cellPx, cellPx);
  }

  offscreen.toBlob((blob) => {
    if (!blob) {
      showToast('Failed to encode PNG.', 'err');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pixelreplay-16x16-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Exported crisp 512×512 PNG (transparent background).', 'ok', 2200);
  }, 'image/png');
}

function exportJson() {
  const data = engine.serializeState({
    activeColor: state.activeColor,
    tool: state.tool,
    showGrid: state.showGrid,
    palette: state.palette,
  });
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pixelreplay-history-${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Exported full history & grid JSON.', 'ok', 2200);
}

function handleImportFile(file) {
  if (!file) return;
  if (engine.isReplaying) {
    guardReplayEdit();
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      const res = engine.loadState(parsed);
      if (!res.ok) {
        showToast(`Import rejected: ${res.error}`, 'err', 3600);
        return;
      }
      state.activeColor = res.meta.activeColor;
      state.tool = res.meta.tool;
      state.showGrid = res.meta.showGrid;
      state.palette = res.meta.palette;
      renderPalette();
      saveToStorage();
      refreshAllUI();
      showToast(`Imported ${engine.history.length} history entries cleanly.`, 'ok', 2400);
    } catch {
      showToast('Import failed — file is not valid JSON.', 'err', 3200);
    }
  };
  reader.readAsText(file);
}

// ---------- Keyboard Shortcuts ----------
function onKeyDown(e) {
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    if (e.target.type !== 'range' && e.target.type !== 'color') return;
  }

  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (mod && key === 'z') {
    e.preventDefault();
    if (e.shiftKey) handleRedo();
    else handleUndo();
    return;
  }
  if (mod && key === 'y') {
    e.preventDefault();
    handleRedo();
    return;
  }

  if (e.key === 'Escape') {
    if (engine.isReplaying) {
      e.preventDefault();
      stopAndRestoreReplay();
    } else if (engine.isDrawing) {
      e.preventDefault();
      state.activePointerId = null;
      state.lastCell = null;
      el.canvasFrame.classList.remove('is-drawing');
      engine.cancelStroke();
      refreshAllUI();
      showToast('Stroke canceled.', 'warn', 1600);
    }
    return;
  }

  if (e.key === ' ' && engine.isReplaying) {
    e.preventDefault();
    startReplayPlayback();
    return;
  }

  if (mod || e.altKey) return;

  if (key === 'b') {
    setTool('draw');
  } else if (key === 'e') {
    setTool('erase');
  } else if (key === 'i') {
    setTool('pick');
  } else if (key === 'g') {
    state.showGrid = !state.showGrid;
    saveToStorage();
    updateHeaderStats();
    needsRender = true;
  }
}

// ---------- Event Wiring ----------
function bindEvents() {
  el.toolDraw.addEventListener('click', () => setTool('draw'));
  el.toolErase.addEventListener('click', () => setTool('erase'));
  el.toolPick.addEventListener('click', () => setTool('pick'));

  el.customColorInput.addEventListener('input', (e) => {
    setActiveColor(e.target.value, true);
  });

  el.toggleGridBtn.addEventListener('click', () => {
    state.showGrid = !state.showGrid;
    saveToStorage();
    updateHeaderStats();
    needsRender = true;
  });

  el.clearCanvasBtn.addEventListener('click', handleClear);
  el.loadDemoBtn.addEventListener('click', handleLoadDemo);
  el.exportPngBtn.addEventListener('click', exportPng);
  el.exportJsonBtn.addEventListener('click', exportJson);

  el.importJsonBtn.addEventListener('click', () => {
    if (engine.isReplaying) return guardReplayEdit();
    el.importFileInput.value = '';
    el.importFileInput.click();
  });
  el.importFileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    handleImportFile(file);
  });

  el.undoBtn.addEventListener('click', handleUndo);
  el.redoBtn.addEventListener('click', handleRedo);

  // Canvas Pointer Events
  el.canvas.addEventListener('pointerdown', onPointerDown);
  el.canvas.addEventListener('pointermove', onPointerMove);
  el.canvas.addEventListener('pointerup', (e) => finishPointerStroke(e, false));
  el.canvas.addEventListener('pointercancel', (e) => finishPointerStroke(e, true));
  el.canvas.addEventListener('lostpointercapture', (e) => finishPointerStroke(e, false));
  el.canvas.addEventListener('pointerleave', onPointerLeave);
  el.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // Replay controls
  el.replayPlayBtn.addEventListener('click', startReplayPlayback);
  el.replayStopBtn.addEventListener('click', stopAndRestoreReplay);
  el.replayStepBackBtn.addEventListener('click', () => {
    if (!engine.isReplaying) return;
    state.replayPlaying = false;
    cancelReplayRaf();
    engine.stepReplay(-1);
    updateHeaderStats();
    updateReplayUI();
    needsRender = true;
  });
  el.replayStepFwdBtn.addEventListener('click', () => {
    if (!engine.isReplaying) return;
    state.replayPlaying = false;
    cancelReplayRaf();
    engine.stepReplay(1);
    updateHeaderStats();
    updateReplayUI();
    needsRender = true;
  });

  el.replayScrubber.addEventListener('input', (e) => {
    if (!engine.isReplaying) return;
    state.replayPlaying = false;
    cancelReplayRaf();
    engine.seekReplay(Number(e.target.value));
    updateHeaderStats();
    updateReplayUI();
    needsRender = true;
  });

  document.querySelectorAll('[data-replay-mode]').forEach((btn) => {
    btn.addEventListener('click', () => switchReplayMode(btn.dataset.replayMode));
  });

  document.querySelectorAll('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => setReplaySpeed(Number(btn.dataset.speed)));
  });

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', () => {
    needsRender = true;
  });
}

// ---------- Render Loop (Dirty-checked) ----------
function startRenderLoop() {
  const frame = () => {
    if (needsRender) {
      renderCanvas();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// ---------- Bootstrap ----------
function init() {
  loadFromStorage();
  renderPalette();
  bindEvents();
  refreshAllUI();
  renderCanvas();
  startRenderLoop();
}

init();
