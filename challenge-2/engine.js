/**
 * PixelReplay — Pure State, History, Diff, Interpolation & Replay Engine
 * Zero DOM dependencies. Runs identically in browsers and Node.js.
 */

export const GRID_SIZE = 16;
export const CELL_COUNT = GRID_SIZE * GRID_SIZE; // 256
export const EMPTY_COLOR = null;
export const SCHEMA_VERSION = 1;
export const SPEED_OPTIONS = Object.freeze([0.5, 1, 2, 4]);

export const DEFAULT_PALETTE = Object.freeze([
  '#0f172a', // Slate Void
  '#334155', // Steel
  '#94a3b8', // Titanium
  '#f8fafc', // Pure White
  '#22d3ee', // Engineering Cyan
  '#0284c7', // Telemetry Blue
  '#6366f1', // Indigo Core
  '#a78bfa', // Signal Violet
  '#f472b6', // Magenta Probe
  '#f87171', // Alert Red
  '#fb923c', // Amber Flare
  '#fbbf24', // Caution Gold
  '#34d399', // Nominal Green
  '#10b981', // Emerald Rail
  '#84cc16', // Lime Pulse
  '#7c2d12', // Copper Ground
]);

const HEX_3_RE = /^#([0-9a-f]{3})$/i;
const HEX_6_RE = /^#([0-9a-f]{6})$/i;

/**
 * Returns true if (x, y) is an integer coordinate inside the 16x16 grid.
 */
export function inBounds(x, y) {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 0 &&
    x < GRID_SIZE &&
    y >= 0 &&
    y < GRID_SIZE
  );
}

/**
 * Converts (x, y) coordinates to a linear cell index [0..255], or -1 if out of bounds.
 */
export function toIndex(x, y) {
  return inBounds(x, y) ? y * GRID_SIZE + x : -1;
}

/**
 * Converts a linear cell index [0..255] to { x, y }, or null if out of bounds.
 */
export function toCoords(index) {
  if (!Number.isInteger(index) || index < 0 || index >= CELL_COUNT) {
    return null;
  }
  return {
    x: index % GRID_SIZE,
    y: Math.floor(index / GRID_SIZE),
  };
}

/**
 * Strictly parses a cell color value.
 * null / '' / 'transparent' represent an empty cell (value: null).
 * Valid #rgb or #rrggbb strings normalize to lowercase #rrggbb.
 */
export function parseColor(input) {
  if (input === null || input === undefined || input === '' || input === 'transparent') {
    return { valid: true, value: null };
  }
  if (typeof input !== 'string') {
    return { valid: false, value: null };
  }
  const trimmed = input.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'transparent') {
    return { valid: true, value: null };
  }
  const m6 = HEX_6_RE.exec(trimmed);
  if (m6) {
    return { valid: true, value: `#${m6[1].toLowerCase()}` };
  }
  const m3 = HEX_3_RE.exec(trimmed);
  if (m3) {
    const [r, g, b] = m3[1].toLowerCase().split('');
    return { valid: true, value: `#${r}${r}${g}${g}${b}${b}` };
  }
  return { valid: false, value: null };
}

/**
 * Normalizes a color to lowercase #rrggbb or null. Throws RangeError if invalid.
 */
export function normalizeColor(input) {
  const parsed = parseColor(input);
  if (!parsed.valid) {
    throw new RangeError(`Invalid pixel color: ${String(input)}`);
  }
  return parsed.value;
}

/**
 * Creates a fresh blank 16x16 grid filled with EMPTY_COLOR (null).
 */
export function createBlankGrid() {
  return new Array(CELL_COUNT).fill(EMPTY_COLOR);
}

/**
 * Returns a shallow copy of a grid array.
 */
export function cloneGrid(grid) {
  return grid.slice(0, CELL_COUNT);
}

/**
 * Exact element-wise comparison between two grids.
 */
export function gridsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== CELL_COUNT || b.length !== CELL_COUNT) {
    return false;
  }
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Counts non-empty cells in a grid.
 */
export function countPaintedCells(grid) {
  let count = 0;
  for (let i = 0; i < CELL_COUNT; i += 1) {
    if (grid[i] !== EMPTY_COLOR) count += 1;
  }
  return count;
}

/**
 * Classic integer Bresenham line interpolation between (x0, y0) and (x1, y1).
 * Guarantees 8-connected continuity (zero gaps) and includes both endpoints.
 * Pass `{ clip: true }` to keep only cells inside the 16x16 grid bounds.
 */
export function interpolateCells(x0, y0, x1, y1, options = {}) {
  const { clip = false } = options;
  let cx = Math.trunc(x0);
  let cy = Math.trunc(y0);
  const tx = Math.trunc(x1);
  const ty = Math.trunc(y1);

  if (![cx, cy, tx, ty].every(Number.isFinite)) {
    return [];
  }

  const points = [];
  const dx = Math.abs(tx - cx);
  const dy = Math.abs(ty - cy);
  const sx = cx < tx ? 1 : -1;
  const sy = cy < ty ? 1 : -1;
  let err = dx - dy;

  while (true) {
    if (!clip || inBounds(cx, cy)) {
      points.push({ x: cx, y: cy });
    }
    if (cx === tx && cy === ty) break;
    const e2 = err * 2;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }

  return points;
}

/**
 * Convenience helper returning clipped linear indices along a Bresenham segment.
 */
export function interpolateIndices(x0, y0, x1, y1) {
  return interpolateCells(x0, y0, x1, y1, { clip: true }).map((pt) => toIndex(pt.x, pt.y));
}

function freezeEntry(entry) {
  const frozenDeltas = entry.deltas.map((d) =>
    Object.freeze({ index: d.index, prev: d.prev, next: d.next })
  );
  return Object.freeze({
    id: entry.id,
    type: entry.type,
    color: entry.color,
    label: entry.label,
    timestamp: entry.timestamp,
    deltas: Object.freeze(frozenDeltas),
  });
}

function formatEntryLabel(type, deltaCount) {
  const noun = deltaCount === 1 ? 'px' : 'px';
  if (type === 'clear') return `Clear canvas (${deltaCount} ${noun})`;
  if (type === 'erase') return `Erase (${deltaCount} ${noun})`;
  return `Stroke (${deltaCount} ${noun})`;
}

/**
 * Pure replay frame builder reconstructing frames from a blank 16x16 canvas
 * up to the specified cursor index. Never mutates input history.
 *
 * @param {Array} history
 * @param {number} upToCursor
 * @param {{ mode?: 'stroke' | 'pixel', atomicClear?: boolean }} options
 */
export function buildReplayFrames(history, upToCursor, options = {}) {
  const mode = options.mode === 'pixel' ? 'pixel' : 'stroke';
  const atomicClear = options.atomicClear !== false;
  const limit = Math.max(0, Math.min(upToCursor, history.length));
  const working = createBlankGrid();

  const rawFrames = [
    {
      frameIndex: 0,
      entryIndex: -1,
      entryId: null,
      type: 'init',
      color: null,
      label: 'Blank Canvas',
      changedIndices: Object.freeze([]),
      deltaCount: 0,
      grid: Object.freeze(cloneGrid(working)),
    },
  ];

  for (let i = 0; i < limit; i += 1) {
    const entry = history[i];
    if (!entry || !Array.isArray(entry.deltas) || entry.deltas.length === 0) continue;

    if (mode === 'stroke' || (entry.type === 'clear' && atomicClear)) {
      const changed = [];
      for (const delta of entry.deltas) {
        working[delta.index] = delta.next;
        changed.push(delta.index);
      }
      rawFrames.push({
        frameIndex: rawFrames.length,
        entryIndex: i,
        entryId: entry.id,
        type: entry.type,
        color: entry.color,
        label: entry.label || formatEntryLabel(entry.type, changed.length),
        changedIndices: Object.freeze(changed),
        deltaCount: changed.length,
        grid: Object.freeze(cloneGrid(working)),
      });
    } else {
      const stepTotal = entry.deltas.length;
      for (let d = 0; d < stepTotal; d += 1) {
        const delta = entry.deltas[d];
        working[delta.index] = delta.next;
        const coords = toCoords(delta.index);
        const verb = entry.type === 'erase' ? 'Erase' : entry.type === 'clear' ? 'Clear' : 'Paint';
        rawFrames.push({
          frameIndex: rawFrames.length,
          entryIndex: i,
          entryId: entry.id,
          type: entry.type,
          color: delta.next,
          label: `${verb} (${coords.x}, ${coords.y}) · ${d + 1}/${stepTotal}`,
          changedIndices: Object.freeze([delta.index]),
          deltaCount: 1,
          grid: Object.freeze(cloneGrid(working)),
        });
      }
    }
  }

  return Object.freeze(rawFrames);
}

/**
 * Validates and normalizes an arbitrary JSON state payload.
 * Returns { valid: true, state } or { valid: false, error }.
 */
export function validateState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'State must be a JSON object.' };
  }
  if (raw.version !== SCHEMA_VERSION) {
    return { valid: false, error: `Unsupported schema version: ${String(raw.version)}` };
  }
  if (raw.gridSize !== GRID_SIZE) {
    return { valid: false, error: `Unsupported gridSize: ${String(raw.gridSize)}` };
  }
  if (!Array.isArray(raw.grid) || raw.grid.length !== CELL_COUNT) {
    return { valid: false, error: `Grid must contain exactly ${CELL_COUNT} cells.` };
  }

  const normalizedGrid = new Array(CELL_COUNT);
  for (let i = 0; i < CELL_COUNT; i += 1) {
    const parsed = parseColor(raw.grid[i]);
    if (!parsed.valid) {
      return { valid: false, error: `Invalid color at grid index ${i}.` };
    }
    normalizedGrid[i] = parsed.value;
  }

  if (!Array.isArray(raw.history)) {
    return { valid: false, error: 'History must be an array.' };
  }

  const normalizedHistory = [];
  let maxId = 0;
  for (let i = 0; i < raw.history.length; i += 1) {
    const entry = raw.history[i];
    if (!entry || typeof entry !== 'object') {
      return { valid: false, error: `Invalid history entry at index ${i}.` };
    }
    const type = entry.type;
    if (type !== 'stroke' && type !== 'erase' && type !== 'clear') {
      return { valid: false, error: `Invalid history entry type at index ${i}.` };
    }
    const id = Number.isInteger(entry.id) && entry.id > 0 ? entry.id : i + 1;
    if (id > maxId) maxId = id;

    const colorParsed = parseColor(entry.color);
    if (!colorParsed.valid) {
      return { valid: false, error: `Invalid history entry color at index ${i}.` };
    }
    if (!Array.isArray(entry.deltas) || entry.deltas.length === 0) {
      return { valid: false, error: `History entry at index ${i} must have non-empty deltas.` };
    }

    const deltas = [];
    const seen = new Set();
    for (let d = 0; d < entry.deltas.length; d += 1) {
      const delta = entry.deltas[d];
      if (!delta || typeof delta !== 'object') {
        return { valid: false, error: `Invalid delta at history[${i}].deltas[${d}].` };
      }
      if (!Number.isInteger(delta.index) || delta.index < 0 || delta.index >= CELL_COUNT) {
        return { valid: false, error: `Out-of-bounds cell index at history[${i}].deltas[${d}].` };
      }
      if (seen.has(delta.index)) {
        return { valid: false, error: `Duplicate delta index ${delta.index} at history[${i}].` };
      }
      seen.add(delta.index);
      const prevParsed = parseColor(delta.prev);
      const nextParsed = parseColor(delta.next);
      if (!prevParsed.valid || !nextParsed.valid) {
        return { valid: false, error: `Invalid delta color at history[${i}].deltas[${d}].` };
      }
      if (prevParsed.value === nextParsed.value) {
        return { valid: false, error: `No-op delta at history[${i}].deltas[${d}].` };
      }
      deltas.push({ index: delta.index, prev: prevParsed.value, next: nextParsed.value });
    }

    normalizedHistory.push(
      freezeEntry({
        id,
        type,
        color: colorParsed.value,
        label:
          typeof entry.label === 'string' && entry.label.trim().length > 0
            ? entry.label.trim()
            : formatEntryLabel(type, deltas.length),
        timestamp: Number.isFinite(entry.timestamp) ? entry.timestamp : 0,
        deltas,
      })
    );
  }

  if (
    !Number.isInteger(raw.cursor) ||
    raw.cursor < 0 ||
    raw.cursor > normalizedHistory.length
  ) {
    return {
      valid: false,
      error: `Cursor ${String(raw.cursor)} out of range [0..${normalizedHistory.length}].`,
    };
  }

  // Verify history integrity: replaying deltas from blank must match grid exactly.
  const reconstructed = createBlankGrid();
  for (let i = 0; i < normalizedHistory.length; i += 1) {
    const entry = normalizedHistory[i];
    if (i < raw.cursor) {
      for (const delta of entry.deltas) {
        if (reconstructed[delta.index] !== delta.prev) {
          return {
            valid: false,
            error: `History delta mismatch at entry ${i}, cell ${delta.index}.`,
          };
        }
        reconstructed[delta.index] = delta.next;
      }
    }
  }
  if (!gridsEqual(reconstructed, normalizedGrid)) {
    return {
      valid: false,
      error: 'Grid state does not match history reconstructed up to cursor.',
    };
  }

  const activeColorParsed = parseColor(raw.activeColor);
  const activeColor =
    activeColorParsed.valid && activeColorParsed.value !== null
      ? activeColorParsed.value
      : DEFAULT_PALETTE[4];

  const tool =
    raw.tool === 'draw' || raw.tool === 'erase' || raw.tool === 'pick' ? raw.tool : 'draw';
  const showGrid = typeof raw.showGrid === 'boolean' ? raw.showGrid : true;

  let palette = [...DEFAULT_PALETTE];
  if (Array.isArray(raw.palette) && raw.palette.length > 0 && raw.palette.length <= 32) {
    const validPalette = [];
    for (const c of raw.palette) {
      const p = parseColor(c);
      if (p.valid && p.value !== null) validPalette.push(p.value);
    }
    if (validPalette.length > 0) palette = validPalette;
  }

  const nextId =
    Number.isInteger(raw.nextId) && raw.nextId > maxId ? raw.nextId : maxId + 1;

  return {
    valid: true,
    state: {
      version: SCHEMA_VERSION,
      gridSize: GRID_SIZE,
      grid: normalizedGrid,
      history: normalizedHistory,
      cursor: raw.cursor,
      nextId,
      activeColor,
      tool,
      showGrid,
      palette,
    },
  };
}

/**
 * Transactional pixel grid and branching history engine.
 */
export class PixelReplayEngine {
  constructor(initialState = null) {
    this.grid = createBlankGrid();
    this.history = [];
    this.cursor = 0;
    this.nextId = 1;
    this.activeStroke = null;
    this.replay = null;

    if (initialState) {
      this.loadState(initialState);
    }
  }

  get isReplaying() {
    return this.replay !== null;
  }

  get isDrawing() {
    return this.activeStroke !== null;
  }

  /**
   * Returns a safe snapshot of the live grid.
   */
  getGrid() {
    return cloneGrid(this.grid);
  }

  /**
   * Returns the current color at (x, y), or null if empty / out of bounds.
   */
  getCell(x, y) {
    const idx = toIndex(x, y);
    return idx === -1 ? EMPTY_COLOR : this.grid[idx];
  }

  /**
   * Returns the color currently shown on screen (replay frame if replaying, live grid otherwise).
   */
  getDisplayGrid() {
    if (this.replay) {
      return cloneGrid(this.replay.frames[this.replay.frameIndex].grid);
    }
    return cloneGrid(this.grid);
  }

  /**
   * Starts a transactional stroke or erase operation.
   * No history entry is created until commitStroke() finds >= 1 net changed cell.
   */
  beginStroke(options = {}) {
    if (this.isReplaying) {
      return { ok: false, blocked: true, reason: 'replaying' };
    }
    if (this.activeStroke) {
      this.cancelStroke();
    }
    const type = options.type === 'erase' ? 'erase' : 'stroke';
    const color = type === 'erase' ? EMPTY_COLOR : normalizeColor(options.color);
    if (type === 'stroke' && color === EMPTY_COLOR) {
      // Treating empty color draw as erase keeps deltas semantically accurate.
      this.activeStroke = {
        type: 'erase',
        color: EMPTY_COLOR,
        baseValues: new Map(),
        touchedOrder: [],
        lastChanged: [],
      };
    } else {
      this.activeStroke = {
        type,
        color,
        baseValues: new Map(),
        touchedOrder: [],
        lastChanged: [],
      };
    }
    return { ok: true, type: this.activeStroke.type, color: this.activeStroke.color };
  }

  /**
   * Paints a single cell inside the active stroke transaction.
   * Returns the list of affected indices (0 or 1).
   */
  paintCell(x, y, overrideColor) {
    if (this.isReplaying) {
      return { ok: false, blocked: true, reason: 'replaying', changed: [] };
    }
    if (!this.activeStroke) {
      return { ok: false, reason: 'no-active-stroke', changed: [] };
    }
    const idx = toIndex(x, y);
    if (idx === -1) {
      return { ok: true, outOfBounds: true, changed: [] };
    }

    const stroke = this.activeStroke;
    const nextColor =
      overrideColor !== undefined ? normalizeColor(overrideColor) : stroke.color;

    if (!stroke.baseValues.has(idx)) {
      stroke.baseValues.set(idx, this.grid[idx]);
      stroke.touchedOrder.push(idx);
    }

    if (this.grid[idx] === nextColor) {
      return { ok: true, changed: [] };
    }

    this.grid[idx] = nextColor;
    stroke.lastChanged = [idx];
    return { ok: true, changed: [idx] };
  }

  /**
   * Paints a Bresenham-interpolated line between (x0, y0) and (x1, y1)
   * inside the active stroke transaction. Zero gaps even on fast drags.
   */
  paintLine(x0, y0, x1, y1, overrideColor) {
    if (this.isReplaying) {
      return { ok: false, blocked: true, reason: 'replaying', changed: [] };
    }
    if (!this.activeStroke) {
      return { ok: false, reason: 'no-active-stroke', changed: [] };
    }
    const points = interpolateCells(x0, y0, x1, y1, { clip: true });
    const changed = [];
    for (const pt of points) {
      const res = this.paintCell(pt.x, pt.y, overrideColor);
      if (res.changed.length > 0) changed.push(...res.changed);
    }
    return { ok: true, points, changed };
  }

  /**
   * Commits the active transaction as strictly ONE history entry containing
   * compact deltas [{ index, prev, next }].
   * Suppresses no-op strokes (zero net changes) without truncating redo history.
   */
  commitStroke(options = {}) {
    if (this.isReplaying) {
      return { ok: false, blocked: true, reason: 'replaying', committed: false };
    }
    if (!this.activeStroke) {
      return { ok: false, reason: 'no-active-stroke', committed: false };
    }

    const stroke = this.activeStroke;
    this.activeStroke = null;

    const deltas = [];
    for (const idx of stroke.touchedOrder) {
      const prev = stroke.baseValues.get(idx);
      const next = this.grid[idx];
      if (prev !== next) {
        deltas.push({ index: idx, prev, next });
      }
    }

    if (deltas.length === 0) {
      return {
        ok: true,
        committed: false,
        reason: 'noop',
        entry: null,
        truncatedCount: 0,
      };
    }

    const truncatedCount = this._truncateRedoIfBranched();
    const entry = freezeEntry({
      id: this.nextId++,
      type: stroke.type,
      color: stroke.color,
      label:
        typeof options.label === 'string' && options.label.trim()
          ? options.label.trim()
          : formatEntryLabel(stroke.type, deltas.length),
      timestamp: Number.isFinite(options.timestamp) ? options.timestamp : Date.now(),
      deltas,
    });

    this.history.push(entry);
    this.cursor = this.history.length;

    return {
      ok: true,
      committed: true,
      entry,
      deltaCount: deltas.length,
      truncatedCount,
    };
  }

  /**
   * Cancels the in-progress stroke and restores every modified cell to pre-stroke color.
   * Never mutates history or redo stack.
   */
  cancelStroke() {
    if (!this.activeStroke) {
      return { ok: true, canceled: false, restoredCount: 0 };
    }
    const stroke = this.activeStroke;
    this.activeStroke = null;

    let restoredCount = 0;
    for (const [idx, prev] of stroke.baseValues.entries()) {
      if (this.grid[idx] !== prev) {
        this.grid[idx] = prev;
        restoredCount += 1;
      }
    }
    return { ok: true, canceled: true, restoredCount };
  }

  /**
   * Returns indices currently altered by the active (uncommitted) stroke.
   */
  getActiveStrokeIndices() {
    if (!this.activeStroke) return [];
    const active = [];
    for (const idx of this.activeStroke.touchedOrder) {
      if (this.grid[idx] !== this.activeStroke.baseValues.get(idx)) {
        active.push(idx);
      }
    }
    return active;
  }

  /**
   * Clears all painted cells as ONE undoable transaction.
   * Clearing an already-blank canvas is a no-op and does not pollute history.
   */
  clearCanvas(options = {}) {
    if (this.isReplaying) {
      return { ok: false, blocked: true, reason: 'replaying', committed: false };
    }
    if (this.activeStroke) {
      this.cancelStroke();
    }

    const deltas = [];
    for (let i = 0; i < CELL_COUNT; i += 1) {
      if (this.grid[i] !== EMPTY_COLOR) {
        deltas.push({ index: i, prev: this.grid[i], next: EMPTY_COLOR });
        this.grid[i] = EMPTY_COLOR;
      }
    }

    if (deltas.length === 0) {
      return {
        ok: true,
        committed: false,
        reason: 'noop',
        entry: null,
        truncatedCount: 0,
      };
    }

    const truncatedCount = this._truncateRedoIfBranched();
    const entry = freezeEntry({
      id: this.nextId++,
      type: 'clear',
      color: null,
      label:
        typeof options.label === 'string' && options.label.trim()
          ? options.label.trim()
          : formatEntryLabel('clear', deltas.length),
      timestamp: Number.isFinite(options.timestamp) ? options.timestamp : Date.now(),
      deltas,
    });

    this.history.push(entry);
    this.cursor = this.history.length;

    return {
      ok: true,
      committed: true,
      entry,
      deltaCount: deltas.length,
      truncatedCount,
    };
  }

  /**
   * Undoes the entry immediately before cursor.
   */
  undo() {
    if (this.isReplaying) {
      return { ok: false, blocked: true, reason: 'replaying', changed: false };
    }
    if (this.activeStroke) {
      this.cancelStroke();
    }
    if (this.cursor <= 0) {
      return { ok: true, changed: false, entry: null, cursor: this.cursor };
    }

    const entry = this.history[this.cursor - 1];
    for (let i = entry.deltas.length - 1; i >= 0; i -= 1) {
      const delta = entry.deltas[i];
      this.grid[delta.index] = delta.prev;
    }
    this.cursor -= 1;

    return { ok: true, changed: true, entry, cursor: this.cursor };
  }

  /**
   * Redoes the entry immediately after cursor.
   */
  redo() {
    if (this.isReplaying) {
      return { ok: false, blocked: true, reason: 'replaying', changed: false };
    }
    if (this.activeStroke) {
      this.cancelStroke();
    }
    if (this.cursor >= this.history.length) {
      return { ok: true, changed: false, entry: null, cursor: this.cursor };
    }

    const entry = this.history[this.cursor];
    for (let i = 0; i < entry.deltas.length; i += 1) {
      const delta = entry.deltas[i];
      this.grid[delta.index] = delta.next;
    }
    this.cursor += 1;

    return { ok: true, changed: true, entry, cursor: this.cursor };
  }

  /**
   * Jumps directly to any revision cursor in [0..history.length].
   */
  jumpToCursor(targetCursor) {
    if (this.isReplaying) {
      return { ok: false, blocked: true, reason: 'replaying', changed: false };
    }
    if (!Number.isInteger(targetCursor)) {
      return { ok: false, reason: 'invalid-cursor', changed: false };
    }
    if (this.activeStroke) {
      this.cancelStroke();
    }
    const clamped = Math.max(0, Math.min(targetCursor, this.history.length));
    if (clamped === this.cursor) {
      return { ok: true, changed: false, cursor: this.cursor, steps: 0 };
    }

    let steps = 0;
    while (this.cursor > clamped) {
      const entry = this.history[this.cursor - 1];
      for (let i = entry.deltas.length - 1; i >= 0; i -= 1) {
        const d = entry.deltas[i];
        this.grid[d.index] = d.prev;
      }
      this.cursor -= 1;
      steps += 1;
    }
    while (this.cursor < clamped) {
      const entry = this.history[this.cursor];
      for (let i = 0; i < entry.deltas.length; i += 1) {
        const d = entry.deltas[i];
        this.grid[d.index] = d.next;
      }
      this.cursor += 1;
      steps += 1;
    }

    return { ok: true, changed: true, cursor: this.cursor, steps };
  }

  canUndo() {
    return !this.isReplaying && this.cursor > 0;
  }

  canRedo() {
    return !this.isReplaying && this.cursor < this.history.length;
  }

  /**
   * Returns a read-only summary of the branching history stack.
   */
  getHistoryInfo() {
    return {
      cursor: this.cursor,
      total: this.history.length,
      undoDepth: this.cursor,
      redoDepth: this.history.length - this.cursor,
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
      entries: this.history.slice(),
    };
  }

  /**
   * Builds replay frames up to the current cursor without entering replay mode.
   */
  getReplayFrames(options = {}) {
    const upTo =
      Number.isInteger(options.upToCursor) ? options.upToCursor : this.cursor;
    return buildReplayFrames(this.history, upTo, options);
  }

  /**
   * Enters Replay mode, capturing the exact pre-replay snapshot so Stop/Cancel
   * always restores the canvas, cursor, and history cleanly.
   */
  enterReplay(options = {}) {
    if (this.activeStroke) {
      this.cancelStroke();
    }
    const mode = options.mode === 'pixel' ? 'pixel' : 'stroke';
    const frames = buildReplayFrames(this.history, this.cursor, { mode });
    const snapshot = this.replay
      ? this.replay.snapshot
      : {
          grid: cloneGrid(this.grid),
          cursor: this.cursor,
          historyLength: this.history.length,
        };

    this.replay = {
      mode,
      frames,
      frameIndex: 0,
      snapshot,
    };

    return {
      ok: true,
      mode,
      frameCount: frames.length,
      frameIndex: 0,
      frame: frames[0],
    };
  }

  /**
   * Moves the replay playback head to frameIndex without mutating live state.
   */
  seekReplay(frameIndex) {
    if (!this.replay) {
      return { ok: false, reason: 'not-replaying', frame: null };
    }
    const clamped = Math.max(0, Math.min(Math.trunc(frameIndex), this.replay.frames.length - 1));
    this.replay.frameIndex = clamped;
    return {
      ok: true,
      frameIndex: clamped,
      frameCount: this.replay.frames.length,
      frame: this.replay.frames[clamped],
      isEnd: clamped === this.replay.frames.length - 1,
    };
  }

  /**
   * Advances or rewinds replay by delta frames.
   */
  stepReplay(delta = 1) {
    if (!this.replay) {
      return { ok: false, reason: 'not-replaying', frame: null };
    }
    return this.seekReplay(this.replay.frameIndex + delta);
  }

  /**
   * Returns current replay state or null if inactive.
   */
  getReplayState() {
    if (!this.replay) return null;
    const { mode, frames, frameIndex } = this.replay;
    return {
      mode,
      frameIndex,
      frameCount: frames.length,
      frame: frames[frameIndex],
      isStart: frameIndex === 0,
      isEnd: frameIndex === frames.length - 1,
    };
  }

  /**
   * Stops/cancels replay and guarantees exact restoration of pre-replay grid & cursor.
   */
  exitReplay() {
    if (!this.replay) {
      return { ok: true, wasReplaying: false, grid: this.getGrid(), cursor: this.cursor };
    }
    const { snapshot } = this.replay;
    this.replay = null;
    this.grid = cloneGrid(snapshot.grid);
    this.cursor = snapshot.cursor;
    return {
      ok: true,
      wasReplaying: true,
      grid: cloneGrid(this.grid),
      cursor: this.cursor,
    };
  }

  /**
   * Serializes engine state plus optional UI preferences into a plain JSON object.
   */
  serializeState(meta = {}) {
    const activeColorParsed = parseColor(meta.activeColor);
    const activeColor =
      activeColorParsed.valid && activeColorParsed.value !== null
        ? activeColorParsed.value
        : DEFAULT_PALETTE[4];
    const tool =
      meta.tool === 'draw' || meta.tool === 'erase' || meta.tool === 'pick' ? meta.tool : 'draw';
    const showGrid = typeof meta.showGrid === 'boolean' ? meta.showGrid : true;
    const palette = Array.isArray(meta.palette) ? meta.palette.slice() : [...DEFAULT_PALETTE];

    // If replaying, always serialize the untouched pre-replay live snapshot.
    const liveGrid = this.replay ? cloneGrid(this.replay.snapshot.grid) : cloneGrid(this.grid);
    const liveCursor = this.replay ? this.replay.snapshot.cursor : this.cursor;

    return {
      version: SCHEMA_VERSION,
      gridSize: GRID_SIZE,
      grid: liveGrid,
      history: this.history.map((entry) => ({
        id: entry.id,
        type: entry.type,
        color: entry.color,
        label: entry.label,
        timestamp: entry.timestamp,
        deltas: entry.deltas.map((d) => ({ index: d.index, prev: d.prev, next: d.next })),
      })),
      cursor: liveCursor,
      nextId: this.nextId,
      activeColor,
      tool,
      showGrid,
      palette,
    };
  }

  /**
   * Validates and loads a serialized state payload atomically.
   */
  loadState(raw) {
    if (this.isReplaying) {
      return { ok: false, blocked: true, reason: 'replaying', error: 'Cannot load while replaying.' };
    }
    const result = validateState(raw);
    if (!result.valid) {
      return { ok: false, error: result.error };
    }
    const s = result.state;
    this.activeStroke = null;
    this.grid = cloneGrid(s.grid);
    this.history = s.history.slice();
    this.cursor = s.cursor;
    this.nextId = s.nextId;
    return {
      ok: true,
      meta: {
        activeColor: s.activeColor,
        tool: s.tool,
        showGrid: s.showGrid,
        palette: s.palette,
      },
    };
  }

  _truncateRedoIfBranched() {
    if (this.cursor < this.history.length) {
      const removed = this.history.length - this.cursor;
      this.history.length = this.cursor;
      return removed;
    }
    return 0;
  }
}
