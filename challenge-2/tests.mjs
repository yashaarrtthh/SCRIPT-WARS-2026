import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CELL_COUNT,
  DEFAULT_PALETTE,
  EMPTY_COLOR,
  GRID_SIZE,
  PixelReplayEngine,
  SCHEMA_VERSION,
  buildReplayFrames,
  cloneGrid,
  countPaintedCells,
  createBlankGrid,
  gridsEqual,
  inBounds,
  interpolateCells,
  interpolateIndices,
  normalizeColor,
  parseColor,
  toCoords,
  toIndex,
  validateState,
} from './engine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pixelHtml = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const pixelApp = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
const pixelCss = fs.readFileSync(path.join(__dirname, '../shared/challenge-theme.css'), 'utf8');

function isEightConnected(points) {
  for (let i = 1; i < points.length; i += 1) {
    const dx = Math.abs(points[i].x - points[i - 1].x);
    const dy = Math.abs(points[i].y - points[i - 1].y);
    if (dx > 1 || dy > 1) return false;
  }
  return true;
}

describe('PixelReplay DOM Grid Contract', () => {
  it('uses a 16×16 CSS grid with delegated pointer input and no canvas element', () => {
    assert.match(pixelHtml, /<div\s+id="pixelGrid"[\s\S]*?role="grid"/);
    assert.doesNotMatch(pixelHtml, /<canvas\b/i);
    assert.match(pixelCss, /grid-template-columns:\s*repeat\(16,\s*minmax\(0,\s*1fr\)\)/);
    assert.match(pixelApp, /for \(let index = 0; index < CELL_COUNT; index \+= 1\)/);
    assert.match(pixelApp, /cell\.dataset\.index = String\(index\)/);
    assert.match(pixelApp, /el\.pixelGrid\.addEventListener\('pointerdown'/);
    assert.doesNotMatch(pixelApp, /getContext\(['"]2d['"]\)|createElement\(['"]canvas['"]\)/);
  });
});

describe('16×16 Grid Constants & Bounds Checking', () => {
  it('defines exact 16×16 = 256 grid constants', () => {
    assert.equal(GRID_SIZE, 16);
    assert.equal(CELL_COUNT, 256);
    assert.equal(EMPTY_COLOR, null);
    assert.ok(DEFAULT_PALETTE.length >= 12);
    assert.equal(createBlankGrid().length, 256);
    assert.equal(countPaintedCells(createBlankGrid()), 0);
  });

  it('validates bounds strictly for integers in [0, 15]', () => {
    assert.equal(inBounds(0, 0), true);
    assert.equal(inBounds(15, 15), true);
    assert.equal(inBounds(7, 12), true);
    assert.equal(inBounds(-1, 0), false);
    assert.equal(inBounds(0, -1), false);
    assert.equal(inBounds(16, 0), false);
    assert.equal(inBounds(0, 16), false);
    assert.equal(inBounds(1.5, 2), false);
    assert.equal(inBounds(NaN, 0), false);
  });

  it('maps bidirectionally between (x, y) and linear index [0..255]', () => {
    assert.equal(toIndex(0, 0), 0);
    assert.equal(toIndex(15, 0), 15);
    assert.equal(toIndex(0, 1), 16);
    assert.equal(toIndex(15, 15), 255);
    assert.equal(toIndex(16, 0), -1);
    assert.equal(toIndex(-1, 5), -1);

    assert.deepEqual(toCoords(0), { x: 0, y: 0 });
    assert.deepEqual(toCoords(255), { x: 15, y: 15 });
    assert.equal(toCoords(-1), null);
    assert.equal(toCoords(256), null);
    assert.equal(toCoords(3.2), null);

    for (let y = 0; y < GRID_SIZE; y += 1) {
      for (let x = 0; x < GRID_SIZE; x += 1) {
        const idx = toIndex(x, y);
        assert.deepEqual(toCoords(idx), { x, y });
      }
    }
  });
});

describe('Color Parsing & Normalization', () => {
  it('normalizes valid hex and empty values', () => {
    assert.deepEqual(parseColor(null), { valid: true, value: null });
    assert.deepEqual(parseColor(''), { valid: true, value: null });
    assert.deepEqual(parseColor('transparent'), { valid: true, value: null });
    assert.equal(normalizeColor('#F0A'), '#ff00aa');
    assert.equal(normalizeColor('#22D3EE'), '#22d3ee');
    assert.equal(normalizeColor('  #abc '), '#aabbcc');
  });

  it('rejects invalid color strings cleanly', () => {
    assert.equal(parseColor('red').valid, false);
    assert.equal(parseColor('#12345').valid, false);
    assert.equal(parseColor('#gggggg').valid, false);
    assert.equal(parseColor(123).valid, false);
    assert.throws(() => normalizeColor('not-a-color'), RangeError);
  });
});

describe('Bresenham Line Interpolation', () => {
  it('handles identical start and end coordinates', () => {
    assert.deepEqual(interpolateCells(5, 8, 5, 8), [{ x: 5, y: 8 }]);
  });

  it('interpolates horizontal lines left-to-right and right-to-left with zero gaps', () => {
    const lr = interpolateCells(2, 4, 8, 4);
    assert.equal(lr.length, 7);
    assert.deepEqual(lr[0], { x: 2, y: 4 });
    assert.deepEqual(lr[lr.length - 1], { x: 8, y: 4 });
    assert.ok(isEightConnected(lr));

    const rl = interpolateCells(10, 4, 3, 4);
    assert.equal(rl.length, 8);
    assert.deepEqual(rl[0], { x: 10, y: 4 });
    assert.deepEqual(rl[rl.length - 1], { x: 3, y: 4 });
    assert.ok(isEightConnected(rl));
  });

  it('interpolates vertical lines top-to-bottom and bottom-to-top with zero gaps', () => {
    const tb = interpolateCells(6, 1, 6, 12);
    assert.equal(tb.length, 12);
    assert.deepEqual(tb[0], { x: 6, y: 1 });
    assert.deepEqual(tb[tb.length - 1], { x: 6, y: 12 });
    assert.ok(isEightConnected(tb));

    const bt = interpolateCells(6, 14, 6, 2);
    assert.equal(bt.length, 13);
    assert.deepEqual(bt[0], { x: 6, y: 14 });
    assert.deepEqual(bt[bt.length - 1], { x: 6, y: 2 });
    assert.ok(isEightConnected(bt));
  });

  it('interpolates 45° diagonals and anti-diagonals with zero gaps', () => {
    const diag = interpolateCells(0, 0, 15, 15);
    assert.equal(diag.length, 16);
    assert.deepEqual(diag[0], { x: 0, y: 0 });
    assert.deepEqual(diag[15], { x: 15, y: 15 });
    assert.ok(isEightConnected(diag));

    const anti = interpolateCells(15, 0, 0, 15);
    assert.equal(anti.length, 16);
    assert.deepEqual(anti[0], { x: 15, y: 0 });
    assert.deepEqual(anti[15], { x: 0, y: 15 });
    assert.ok(isEightConnected(anti));
  });

  it('interpolates shallow and steep arbitrary slopes with 8-connectivity', () => {
    const shallow = interpolateCells(0, 2, 15, 6);
    assert.equal(shallow.length, 16);
    assert.deepEqual(shallow[0], { x: 0, y: 2 });
    assert.deepEqual(shallow[shallow.length - 1], { x: 15, y: 6 });
    assert.ok(isEightConnected(shallow));

    const steep = interpolateCells(3, 1, 7, 15);
    assert.equal(steep.length, 15);
    assert.deepEqual(steep[0], { x: 3, y: 1 });
    assert.deepEqual(steep[steep.length - 1], { x: 7, y: 15 });
    assert.ok(isEightConnected(steep));
  });

  it('clips out-of-bounds points when clip=true', () => {
    const clipped = interpolateCells(-3, 5, 4, 5, { clip: true });
    assert.equal(clipped.length, 5);
    assert.deepEqual(clipped[0], { x: 0, y: 5 });
    assert.deepEqual(clipped[4], { x: 4, y: 5 });

    const indices = interpolateIndices(-2, 0, 2, 0);
    assert.deepEqual(indices, [0, 1, 2]);
  });
});

describe('Transactional Stroke Commits & No-Op Suppression', () => {
  it('commits a 50+ cell multi-segment drag as strictly ONE undo transaction', () => {
    const engine = new PixelReplayEngine();
    engine.beginStroke({ type: 'stroke', color: '#22d3ee' });
    engine.paintLine(0, 0, 15, 0);   // 16 cells
    engine.paintLine(15, 0, 15, 15); // +15 cells
    engine.paintLine(15, 15, 0, 15); // +15 cells
    engine.paintLine(0, 15, 0, 1);   // +14 cells
    // Re-paint an already painted cell to verify deduplication
    engine.paintCell(0, 0);

    const res = engine.commitStroke();
    assert.equal(res.committed, true);
    assert.equal(res.deltaCount, 60);
    assert.equal(engine.history.length, 1);
    assert.equal(engine.cursor, 1);
    assert.equal(countPaintedCells(engine.getGrid()), 60);

    // Single undo must restore entire blank canvas!
    const undoRes = engine.undo();
    assert.equal(undoRes.changed, true);
    assert.equal(engine.cursor, 0);
    assert.equal(countPaintedCells(engine.getGrid()), 0);
  });

  it('suppresses no-op strokes without polluting history or truncating redo stack', () => {
    const engine = new PixelReplayEngine();
    engine.beginStroke({ type: 'stroke', color: '#ff0000' });
    engine.paintCell(2, 2);
    engine.commitStroke();

    engine.beginStroke({ type: 'stroke', color: '#00ff00' });
    engine.paintCell(4, 4);
    engine.commitStroke();

    // Undo once so redo stack has depth 1
    engine.undo();
    assert.equal(engine.getHistoryInfo().redoDepth, 1);

    // 1. Painting same color over existing cell -> no-op
    engine.beginStroke({ type: 'stroke', color: '#ff0000' });
    engine.paintCell(2, 2);
    const noop1 = engine.commitStroke();
    assert.equal(noop1.committed, false);
    assert.equal(noop1.reason, 'noop');
    assert.equal(engine.history.length, 2);
    assert.equal(engine.getHistoryInfo().redoDepth, 1);

    // 2. Erasing already-empty cells -> no-op
    engine.beginStroke({ type: 'erase' });
    engine.paintLine(10, 10, 14, 14);
    const noop2 = engine.commitStroke();
    assert.equal(noop2.committed, false);
    assert.equal(noop2.reason, 'noop');
    assert.equal(engine.getHistoryInfo().redoDepth, 1);

    // 3. Painting a cell then reverting it back within same transaction -> no-op
    engine.beginStroke({ type: 'stroke', color: '#0000ff' });
    engine.paintCell(5, 5, '#0000ff');
    engine.paintCell(5, 5, null);
    const noop3 = engine.commitStroke();
    assert.equal(noop3.committed, false);
    assert.equal(noop3.reason, 'noop');
    assert.equal(engine.getCell(5, 5), null);
    assert.equal(engine.getHistoryInfo().redoDepth, 1);

    // Redo must still work identically
    const redoRes = engine.redo();
    assert.equal(redoRes.changed, true);
    assert.equal(engine.getCell(4, 4), '#00ff00');
  });

  it('cancels an active stroke cleanly without modifying history', () => {
    const engine = new PixelReplayEngine();
    engine.beginStroke({ type: 'stroke', color: '#22d3ee' });
    engine.paintLine(0, 0, 5, 5);
    engine.commitStroke();
    const before = engine.getGrid();

    engine.beginStroke({ type: 'stroke', color: '#f87171' });
    engine.paintLine(0, 0, 10, 0);
    assert.equal(engine.isDrawing, true);
    const cancel = engine.cancelStroke();
    assert.equal(cancel.canceled, true);
    assert.equal(engine.isDrawing, false);
    assert.equal(engine.history.length, 1);
    assert.ok(gridsEqual(engine.getGrid(), before));
  });
});

describe('Undo / Redo / Branching History / Jump-to-Cursor', () => {
  it('restores exact grid states across undo, redo, and overwrite deltas', () => {
    const engine = new PixelReplayEngine();
    const snapshots = [engine.getGrid()];

    // Stroke 1
    engine.beginStroke({ type: 'stroke', color: '#22d3ee' });
    engine.paintLine(1, 1, 5, 1);
    engine.commitStroke();
    snapshots.push(engine.getGrid());

    // Stroke 2 overlaps (3, 1)
    engine.beginStroke({ type: 'stroke', color: '#a78bfa' });
    engine.paintLine(3, 0, 3, 4);
    engine.commitStroke();
    snapshots.push(engine.getGrid());

    // Erase overlaps (3, 1)
    engine.beginStroke({ type: 'erase' });
    engine.paintCell(3, 1);
    engine.commitStroke();
    snapshots.push(engine.getGrid());

    // Undo all the way back
    for (let rev = 2; rev >= 0; rev -= 1) {
      const u = engine.undo();
      assert.equal(u.changed, true);
      assert.ok(gridsEqual(engine.getGrid(), snapshots[rev]));
    }
    assert.equal(engine.undo().changed, false);

    // Redo all the way forward
    for (let rev = 1; rev <= 3; rev += 1) {
      const r = engine.redo();
      assert.equal(r.changed, true);
      assert.ok(gridsEqual(engine.getGrid(), snapshots[rev]));
    }
    assert.equal(engine.redo().changed, false);

    // Jump directly to revision 1, then 3, then 0
    engine.jumpToCursor(1);
    assert.ok(gridsEqual(engine.getGrid(), snapshots[1]));
    engine.jumpToCursor(3);
    assert.ok(gridsEqual(engine.getGrid(), snapshots[3]));
    engine.jumpToCursor(0);
    assert.ok(gridsEqual(engine.getGrid(), snapshots[0]));
  });

  it('strictly truncates redo branch when committing a new edit after undo', () => {
    const engine = new PixelReplayEngine();

    for (let i = 0; i < 4; i += 1) {
      engine.beginStroke({ type: 'stroke', color: DEFAULT_PALETTE[i] });
      engine.paintCell(i, 0);
      engine.commitStroke();
    }
    assert.equal(engine.history.length, 4);

    // Undo 2 entries (cursor at 2, redo depth 2)
    engine.undo();
    engine.undo();
    assert.equal(engine.cursor, 2);
    assert.equal(engine.getHistoryInfo().redoDepth, 2);

    // New edit creates branch and truncates the 2 redo entries
    engine.beginStroke({ type: 'stroke', color: '#34d399' });
    engine.paintCell(15, 15);
    const res = engine.commitStroke();

    assert.equal(res.committed, true);
    assert.equal(res.truncatedCount, 2);
    assert.equal(engine.history.length, 3);
    assert.equal(engine.cursor, 3);
    assert.equal(engine.canRedo(), false);
    assert.equal(engine.getCell(2, 0), null);
    assert.equal(engine.getCell(3, 0), null);
    assert.equal(engine.getCell(15, 15), '#34d399');
  });
});

describe('Clear-as-Transaction', () => {
  it('clears all painted pixels as a single undoable transaction and ignores blank clears', () => {
    const engine = new PixelReplayEngine();

    // Blank clear is a no-op
    const noopClear = engine.clearCanvas();
    assert.equal(noopClear.committed, false);
    assert.equal(noopClear.reason, 'noop');
    assert.equal(engine.history.length, 0);

    // Paint two strokes
    engine.beginStroke({ type: 'stroke', color: '#fbbf24' });
    engine.paintLine(0, 0, 7, 7);
    engine.commitStroke();

    engine.beginStroke({ type: 'stroke', color: '#f87171' });
    engine.paintLine(15, 0, 8, 7);
    engine.commitStroke();

    const beforeClear = engine.getGrid();
    assert.equal(countPaintedCells(beforeClear), 16);

    const clr = engine.clearCanvas();
    assert.equal(clr.committed, true);
    assert.equal(clr.deltaCount, 16);
    assert.equal(clr.entry.type, 'clear');
    assert.equal(countPaintedCells(engine.getGrid()), 0);
    assert.equal(engine.history.length, 3);

    // Single undo restores exact pre-clear artwork
    engine.undo();
    assert.ok(gridsEqual(engine.getGrid(), beforeClear));

    // Redo clears again
    engine.redo();
    assert.equal(countPaintedCells(engine.getGrid()), 0);
  });
});

describe('Replay Timeline Sequencing & Non-Destructive Cancellation', () => {
  it('builds stroke-mode and pixel-mode frames strictly up to current cursor (excluding redo branch)', () => {
    const engine = new PixelReplayEngine();

    // Stroke 1: 3 pixels
    engine.beginStroke({ type: 'stroke', color: '#22d3ee' });
    engine.paintLine(0, 0, 2, 0);
    engine.commitStroke();
    const rev1Grid = engine.getGrid();

    // Stroke 2: 4 pixels
    engine.beginStroke({ type: 'stroke', color: '#a78bfa' });
    engine.paintLine(0, 1, 3, 1);
    engine.commitStroke();
    const rev2Grid = engine.getGrid();

    // Stroke 3 (will sit in redo branch!)
    engine.beginStroke({ type: 'stroke', color: '#f87171' });
    engine.paintCell(15, 15);
    engine.commitStroke();

    // Undo stroke 3 so cursor is at 2
    engine.undo();
    assert.equal(engine.cursor, 2);

    // Stroke mode: frame 0 blank, frame 1 rev1, frame 2 rev2 (no frame 3!)
    const strokeFrames = buildReplayFrames(engine.history, engine.cursor, { mode: 'stroke' });
    assert.equal(strokeFrames.length, 3);
    assert.equal(countPaintedCells(strokeFrames[0].grid), 0);
    assert.ok(gridsEqual(strokeFrames[1].grid, rev1Grid));
    assert.ok(gridsEqual(strokeFrames[2].grid, rev2Grid));

    // Pixel mode: frame 0 blank + 3 px + 4 px = 8 frames
    const pixelFrames = buildReplayFrames(engine.history, engine.cursor, { mode: 'pixel' });
    assert.equal(pixelFrames.length, 8);
    assert.equal(countPaintedCells(pixelFrames[0].grid), 0);
    assert.equal(countPaintedCells(pixelFrames[3].grid), 3);
    assert.ok(gridsEqual(pixelFrames[3].grid, rev1Grid));
    assert.ok(gridsEqual(pixelFrames[7].grid, rev2Grid));
  });

  it('keeps clear frames atomic in pixel mode by default', () => {
    const engine = new PixelReplayEngine();
    engine.beginStroke({ type: 'stroke', color: '#34d399' });
    engine.paintLine(0, 0, 9, 0); // 10 px
    engine.commitStroke();
    engine.clearCanvas();

    const pixelFrames = engine.getReplayFrames({ mode: 'pixel' });
    assert.equal(pixelFrames.length, 12); // blank + 10 pixels + 1 atomic clear
    assert.equal(pixelFrames[11].type, 'clear');
    assert.equal(countPaintedCells(pixelFrames[11].grid), 0);
  });

  it('blocks destructive edits during replay and restores exact pre-replay state on cancel', () => {
    const engine = new PixelReplayEngine();

    engine.beginStroke({ type: 'stroke', color: '#22d3ee' });
    engine.paintLine(2, 2, 10, 2);
    engine.commitStroke();

    engine.beginStroke({ type: 'stroke', color: '#fbbf24' });
    engine.paintLine(5, 5, 5, 12);
    engine.commitStroke();

    // Create a redo entry too so we verify redo branch survives replay cancel
    engine.beginStroke({ type: 'stroke', color: '#f472b6' });
    engine.paintCell(14, 14);
    engine.commitStroke();
    engine.undo();

    const preGrid = cloneGrid(engine.getGrid());
    const preCursor = engine.cursor;
    const preHistoryLen = engine.history.length;

    const entered = engine.enterReplay({ mode: 'stroke' });
    assert.equal(entered.ok, true);
    assert.equal(engine.isReplaying, true);
    assert.equal(countPaintedCells(engine.getDisplayGrid()), 0);

    // Seeking shows intermediate frame while blocking mutations
    const seek = engine.seekReplay(1);
    assert.equal(seek.ok, true);
    assert.equal(countPaintedCells(engine.getDisplayGrid()), 9);

    assert.equal(engine.beginStroke({ color: '#ffffff' }).blocked, true);
    assert.equal(engine.paintCell(0, 0).blocked, true);
    assert.equal(engine.commitStroke().blocked, true);
    assert.equal(engine.clearCanvas().blocked, true);
    assert.equal(engine.undo().blocked, true);
    assert.equal(engine.redo().blocked, true);
    assert.equal(engine.jumpToCursor(0).blocked, true);

    // Stop / Cancel restores exact pre-replay grid, cursor, and full history (including redo!)
    const exited = engine.exitReplay();
    assert.equal(exited.wasReplaying, true);
    assert.equal(engine.isReplaying, false);
    assert.ok(gridsEqual(engine.getGrid(), preGrid));
    assert.ok(gridsEqual(engine.getDisplayGrid(), preGrid));
    assert.equal(engine.cursor, preCursor);
    assert.equal(engine.history.length, preHistoryLen);
    assert.equal(engine.canRedo(), true);
  });
});

describe('Serialization, Schema Validation & Pure Module Separation', () => {
  it('round-trips full state including redo branch and metadata', () => {
    const engine = new PixelReplayEngine();
    engine.beginStroke({ type: 'stroke', color: '#22d3ee' });
    engine.paintLine(0, 0, 4, 4);
    engine.commitStroke();
    engine.beginStroke({ type: 'stroke', color: '#fb923c' });
    engine.paintCell(9, 9);
    engine.commitStroke();
    engine.undo();

    const json = JSON.stringify(
      engine.serializeState({ activeColor: '#fb923c', tool: 'erase', showGrid: false })
    );

    const restored = new PixelReplayEngine();
    const loadRes = restored.loadState(JSON.parse(json));
    assert.equal(loadRes.ok, true);
    assert.equal(loadRes.meta.activeColor, '#fb923c');
    assert.equal(loadRes.meta.tool, 'erase');
    assert.equal(loadRes.meta.showGrid, false);
    assert.ok(gridsEqual(restored.getGrid(), engine.getGrid()));
    assert.equal(restored.cursor, engine.cursor);
    assert.equal(restored.history.length, engine.history.length);
  });

  it('rejects malformed or inconsistent payloads', () => {
    assert.equal(validateState(null).valid, false);
    assert.equal(validateState({ version: 99, gridSize: 16 }).valid, false);
    assert.equal(
      validateState({ version: SCHEMA_VERSION, gridSize: 8, grid: [], history: [], cursor: 0 }).valid,
      false
    );

    // Mismatched grid vs history
    const engine = new PixelReplayEngine();
    engine.beginStroke({ type: 'stroke', color: '#22d3ee' });
    engine.paintCell(1, 1);
    engine.commitStroke();
    const tampered = engine.serializeState();
    tampered.grid[200] = '#ff0000';
    assert.equal(validateState(tampered).valid, false);

    // Out-of-bounds delta index
    const badDelta = engine.serializeState();
    badDelta.history[0].deltas[0].index = 999;
    assert.equal(validateState(badDelta).valid, false);
  });

  it('keeps engine.js completely free of DOM references', () => {
    const src = fs.readFileSync(path.join(__dirname, 'engine.js'), 'utf8');
    assert.equal(/\b(document|window|localStorage|requestAnimationFrame|HTMLElement)\b/.test(src), false);
  });
});
