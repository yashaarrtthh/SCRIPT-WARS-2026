/**
 * PixelReplay — Interactive DOM-grid editor, Pointer Events,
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

// Seasonal tree demo, stored as ordinary undoable strokes on the 16×16 DOM grid.
const DEMO_STROKES = [
  {
    label: 'Evergreen silhouette',
    color: '#285c48',
    cells: [[7,2],[6,3],[7,3],[8,3],[5,4],[6,4],[7,4],[8,4],[9,4],[5,5],[6,5],[7,5],[8,5],[9,5],[4,6],[5,6],[6,6],[7,6],[8,6],[9,6],[10,6],[4,7],[5,7],[6,7],[7,7],[8,7],[9,7],[10,7],[3,8],[4,8],[5,8],[6,8],[7,8],[8,8],[9,8],[10,8],[11,8],[3,9],[4,9],[5,9],[6,9],[7,9],[8,9],[9,9],[10,9],[11,9],[2,10],[3,10],[4,10],[5,10],[6,10],[7,10],[8,10],[9,10],[10,10],[11,10],[12,10],[2,11],[3,11],[4,11],[5,11],[6,11],[7,11],[8,11],[9,11],[10,11],[11,11],[12,11]],
  },
  {
    label: 'Tree top and trunk',
    color: '#8e6548',
    cells: [[7,12],[8,12],[7,13],[8,13]],
  },
  {
    label: 'Golden star',
    color: '#e6b95d',
    cells: [[7,1],[8,1],[6,2],[7,2],[8,2],[9,2]],
  },
  {
    label: 'Warm lights',
    color: '#f0c86c',
    cells: [[7,4],[5,6],[9,6],[6,8],[10,8],[4,10],[8,10],[11,11]],
  },
  {
    label: 'Berry ornaments',
    color: '#a85154',
    cells: [[8,5],[4,7],[7,7],[9,9],[5,10],[10,10]],
  },
  {
    label: 'Snowy ground',
    color: '#dce9df',
    cells: [[4,14],[5,14],[6,14],[7,14],[8,14],[9,14],[10,14],[11,14]],
  },
  {
    label: 'Little gifts',
    color: '#a85154',
    cells: [[2,13],[3,13],[4,13],[2,14],[3,14],[4,14],[11,13],[12,13],[13,13],[11,14],[12,14],[13,14]],
  },
  {
    label: 'Gift ribbons and snowflakes',
    color: '#f2ead8',
    cells: [[3,13],[12,13],[1,3],[2,2],[3,3],[2,4],[13,5],[14,4],[15,5],[14,6],[1,9],[2,8],[3,9],[2,10],[14,10],[13,11],[14,12],[15,11]],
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
  pixelGrid: document.getElementById('pixelGrid'),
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

// ---------- Application State ----------
const engine = new PixelReplayEngine();
const state = {
  tool: 'draw', // 'draw' | 'erase' | 'pick'
  activeColor: DEFAULT_PALETTE[4], // Engineering Cyan
  palette: [...DEFAULT_PALETTE],
  showGrid: true,
  hoverCell: null, // { x, y } | null
  keyboardIndex: 0,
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
const pixelCells = [];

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

function buildPixelGrid() {
  const cells = document.createDocumentFragment();
  for (let index = 0; index < CELL_COUNT; index += 1) {
    const cell = document.createElement('div');
    const x = index % GRID_SIZE;
    const y = Math.floor(index / GRID_SIZE);
    cell.className = 'pr-pixel';
    cell.setAttribute('role', 'gridcell');
    cell.setAttribute('aria-rowindex', String(y + 1));
    cell.setAttribute('aria-colindex', String(x + 1));
    cell.dataset.index = String(index);
    pixelCells.push(cell);
    cells.appendChild(cell);
  }
  el.pixelGrid.replaceChildren(cells);
}

function renderGrid() {
  const displayGrid = engine.getDisplayGrid();
  el.pixelGrid.style.setProperty('--ink-density', String(countPaintedCells(displayGrid) / CELL_COUNT));
  const replay = engine.isReplaying ? engine.getReplayState() : null;
  const changed = new Set(replay?.frame?.changedIndices || []);
  const hoverIndex = state.hoverCell && inBounds(state.hoverCell.x, state.hoverCell.y)
    ? toIndex(state.hoverCell.x, state.hoverCell.y)
    : -1;

  el.pixelGrid.classList.toggle('show-grid', state.showGrid);
  for (let i = 0; i < CELL_COUNT; i += 1) {
    const cell = pixelCells[i];
    const color = displayGrid[i];
    const x = i % GRID_SIZE;
    const y = Math.floor(i / GRID_SIZE);
    cell.style.backgroundColor = color === EMPTY_COLOR
      ? state.showGrid
        ? (x + y) % 2 ? '#c5cdbf' : '#e3e7dd'
        : '#e3e7dd'
      : color;
    cell.classList.toggle('is-painted', color !== EMPTY_COLOR);
    cell.classList.toggle('is-replay-change', changed.has(i));
    cell.classList.toggle('is-hover', i === hoverIndex && !engine.isReplaying);
    cell.classList.toggle('is-keyboard', i === state.keyboardIndex && el.pixelGrid === document.activeElement);
    cell.style.setProperty('--preview-color', state.tool === 'erase' ? '#9a6f66' : state.activeColor);
    cell.setAttribute('aria-label', `Pixel ${x + 1}, ${y + 1}: ${color || 'empty'}`);
  }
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
  showToast(`Loaded Christmas tree (${added} editable strokes). Try Play Replay!`, 'violet', 2800);
}

// ---------- Pointer Events Mapping & Drag Painting ----------
function clientToCell(clientX, clientY) {
  const rect = el.pixelGrid.getBoundingClientRect();
  const cellWidth = rect.width / GRID_SIZE;
  const cellHeight = rect.height / GRID_SIZE;
  return {
    x: Math.floor((clientX - rect.left) / cellWidth),
    y: Math.floor((clientY - rect.top) / cellHeight),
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
    el.pixelGrid.setPointerCapture(e.pointerId);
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
    if (el.pixelGrid.hasPointerCapture(e.pointerId)) {
      el.pixelGrid.releasePointerCapture(e.pointerId);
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
function exportSvg() {
  const grid = engine.isReplaying ? engine.replay.snapshot.grid : engine.getGrid();
  const pixels = [];
  for (let i = 0; i < CELL_COUNT; i += 1) {
    const color = grid[i];
    if (color === EMPTY_COLOR) continue;
    const coords = toCoords(i);
    pixels.push(`<rect x="${coords.x}" y="${coords.y}" width="1" height="1" fill="${color}"/>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">${pixels.join('')}</svg>`;
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pixelreplay-16x16-${Date.now()}.svg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Exported crisp 16×16 SVG artwork.', 'ok', 2200);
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
function paintKeyboardCell() {
  if (engine.isReplaying) return guardReplayEdit();
  const { x, y } = toCoords(state.keyboardIndex);
  if (state.tool === 'pick') {
    pickColorAt(x, y);
    return;
  }
  engine.beginStroke({ type: state.tool === 'erase' ? 'erase' : 'stroke', color: state.activeColor });
  engine.paintCell(x, y);
  const result = engine.commitStroke();
  if (result.committed) {
    el.lastActionMeta.textContent = `${result.entry.label} · 1 transaction`;
    saveToStorage();
  }
  refreshAllUI();
}

function onKeyDown(e) {
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    if (e.target.type !== 'range' && e.target.type !== 'color') return;
  }

  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (e.target === el.pixelGrid) {
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -GRID_SIZE, ArrowDown: GRID_SIZE };
    if (Object.hasOwn(offsets, e.key)) {
      e.preventDefault();
      const next = state.keyboardIndex + offsets[e.key];
      if (next >= 0 && next < CELL_COUNT) {
        state.keyboardIndex = next;
        const { x, y } = toCoords(next);
        state.hoverCell = { x, y };
        updateHoverBadges();
        needsRender = true;
      }
      return;
    }
    if (e.key === 'Enter' || (e.key === ' ' && !engine.isReplaying)) {
      e.preventDefault();
      paintKeyboardCell();
      return;
    }
  }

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
  el.exportPngBtn.addEventListener('click', exportSvg);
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
  el.pixelGrid.addEventListener('pointerdown', onPointerDown);
  el.pixelGrid.addEventListener('pointermove', onPointerMove);
  el.pixelGrid.addEventListener('pointerup', (e) => finishPointerStroke(e, false));
  el.pixelGrid.addEventListener('pointercancel', (e) => finishPointerStroke(e, true));
  el.pixelGrid.addEventListener('lostpointercapture', (e) => finishPointerStroke(e, false));
  el.pixelGrid.addEventListener('pointerleave', onPointerLeave);
  el.pixelGrid.addEventListener('contextmenu', (e) => e.preventDefault());
  el.pixelGrid.addEventListener('focus', () => { needsRender = true; });
  el.pixelGrid.addEventListener('blur', () => { needsRender = true; });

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
      renderGrid();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// ---------- Bootstrap ----------
function init() {
  loadFromStorage();
  buildPixelGrid();
  renderPalette();
  bindEvents();
  refreshAllUI();
  renderGrid();
  startRenderLoop();
}

init();
