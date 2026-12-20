/**
 * LogStream 50K — UI, Pooled DOM Virtualizer & Live Streaming Controller
 * Zero frameworks | Zero innerHTML | Hard invariant: <= 60 .log-row elements in DOM
 */

import {
  DEFAULT_OVERSCAN,
  DEFAULT_ROW_HEIGHT,
  INITIAL_LOG_COUNT,
  LEVELS,
  LogStore,
  MAX_DOM_ROWS,
  STREAM_RATE_PER_SEC,
  computeScrollTopForIndex,
  computeVisibleWindow,
  createRng,
  generateInitialLogs,
  generateLogRecord,
  splitHighlightSegments,
} from './engine.js';

const ROW_HEIGHT = DEFAULT_ROW_HEIGHT;
const OVERSCAN = DEFAULT_OVERSCAN;
const STREAM_TICK_MS = 100;
const MAX_ACCUM_SECONDS = 0.5;
const RATE_WINDOW_MS = 2000;
const SEARCH_DEBOUNCE_MS = 60;

const numFmt = new Intl.NumberFormat('en-US');

function $(id) {
  return document.getElementById(id);
}

/**
 * Extracts `HH:MM:SS.mmm` from ISO-8601 `YYYY-MM-DDTHH:MM:SS.mmmZ`.
 */
function shortTime(tsStr) {
  return tsStr.length >= 23 ? tsStr.slice(11, 23) : tsStr;
}

/**
 * Safely renders text with `<mark class="log-mark">` highlights using ONLY
 * DOM text nodes and createElement — zero innerHTML usage.
 */
function renderHighlightedCell(target, text, compiled, shouldHighlight) {
  if (!shouldHighlight || !compiled || !compiled.active || !compiled.valid) {
    target.textContent = text;
    return;
  }

  const segments = splitHighlightSegments(text, compiled);
  if (segments.length === 1 && !segments[0].match) {
    target.textContent = text;
    return;
  }

  const frag = document.createDocumentFragment();
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.match) {
      const mark = document.createElement('mark');
      mark.className = 'log-mark';
      mark.textContent = seg.text;
      frag.appendChild(mark);
    } else {
      frag.appendChild(document.createTextNode(seg.text));
    }
  }
  target.replaceChildren(frag);
}

/**
 * Creates a reusable pooled `.log-row` DOM slot object.
 */
function createRowSlot(slotIndex, onSelect) {
  const row = document.createElement('div');
  row.className = 'log-row';
  row.setAttribute('role', 'row');
  row.dataset.slot = String(slotIndex);

  const idxCell = document.createElement('span');
  idxCell.className = 'log-cell log-cell--idx';
  idxCell.setAttribute('role', 'cell');

  const tsCell = document.createElement('span');
  tsCell.className = 'log-cell log-cell--ts';
  tsCell.setAttribute('role', 'cell');

  const lvlCell = document.createElement('span');
  lvlCell.className = 'log-cell log-cell--level';
  lvlCell.setAttribute('role', 'cell');

  const svcCell = document.createElement('span');
  svcCell.className = 'log-cell log-cell--service';
  svcCell.setAttribute('role', 'cell');

  const msgCell = document.createElement('span');
  msgCell.className = 'log-cell log-cell--msg';
  msgCell.setAttribute('role', 'cell');

  row.append(idxCell, tsCell, lvlCell, svcCell, msgCell);

  const slot = {
    row,
    idxCell,
    tsCell,
    lvlCell,
    svcCell,
    msgCell,
    recordId: -1,
    filteredPos: -1,
    cacheKey: '',
  };

  row.addEventListener('click', () => {
    if (slot.filteredPos >= 0) {
      onSelect(slot.filteredPos);
    }
  });

  return slot;
}

class LogStreamApp {
  constructor() {
    // Elements
    this.viewport = $('log-viewport');
    this.spacer = $('log-spacer');
    this.poolEl = $('log-pool');
    this.emptyEl = $('log-empty');
    this.emptyTextEl = $('log-empty-text');
    this.tailPill = $('tail-pill');
    this.tailPillText = $('tail-pill-text');

    this.metricTotal = $('metric-total');
    this.metricFiltered = $('metric-filtered');
    this.metricDom = $('metric-dom');
    this.metricDomWrap = $('metric-dom-wrap');
    this.metricRate = $('metric-rate');
    this.metricRateWrap = $('metric-rate-wrap');
    this.metricRender = $('metric-render');
    this.streamPulse = $('stream-pulse');

    this.searchInput = $('search-input');
    this.searchClear = $('search-clear');
    this.regexToggle = $('regex-toggle');
    this.matchCountEl = $('match-count');
    this.btnPrevMatch = $('btn-prev-match');
    this.btnNextMatch = $('btn-next-match');
    this.filterMatchesOnly = $('filter-matches-only');
    this.searchErrorEl = $('search-error');

    this.btnAllLevels = $('btn-all-levels');
    this.btnStreamToggle = $('btn-stream-toggle');
    this.btnAutoScrollToggle = $('btn-autoscroll-toggle');
    this.btnJumpTop = $('btn-jump-top');
    this.btnJumpBottom = $('btn-jump-bottom');
    this.btnResetFilters = $('btn-reset-filters');

    this.inspectorEl = $('log-inspector');
    this.inspectorMetaEl = $('inspector-meta');
    this.inspectorMsgEl = $('inspector-msg');
    this.btnCopyLog = $('btn-copy-log');
    this.btnCloseInspector = $('btn-close-inspector');

    this.levelPills = new Map();
    this.levelCountEls = new Map();
    for (const lvl of LEVELS) {
      const pill = document.querySelector(`.ls-level-pill[data-level="${lvl}"]`);
      if (pill) this.levelPills.set(lvl, pill);
      const countEl = $(`count-${lvl}`);
      if (countEl) this.levelCountEls.set(lvl, countEl);
    }

    // Generate deterministic 50,000 initial logs
    const t0 = performance.now();
    const initialLogs = generateInitialLogs(INITIAL_LOG_COUNT);
    this.store = new LogStore(initialLogs);
    this.lastRenderMs = performance.now() - t0;

    // Live stream generator state
    this.streamRng = createRng(0x51a7_2026);
    this.nextLogId = this.store.lastId + 1;
    this.streamEnabled = true;
    this.streamTimer = null;
    this.lastTickTs = performance.now();
    this.fractionalLogs = 0;
    this.pendingBatch = [];
    this.rateSamples = []; // { ts, count }

    // Scroll & render coalescing state
    this.autoScroll = true;
    this.unseenWhilePaused = 0;
    this.programmaticScrollTop = null;
    this.rafId = 0;
    this.needsRender = false;
    this.selectedLogId = -1;
    this.isRegexMode = false;
    this.searchDebounceTimer = 0;

    // Pre-allocate strictly MAX_DOM_ROWS (60) reusable row slots
    this.pool = [];
    this.mountedCount = 0;
    this.onRowSelect = (filteredPos) => this.selectRow(filteredPos);
    for (let i = 0; i < MAX_DOM_ROWS; i++) {
      this.pool.push(createRowSlot(i, this.onRowSelect));
    }

    this.bindEvents();
    this.syncLevelUI();
    this.syncStreamUI();
    this.syncAutoScrollUI();
    this.syncSearchUI();
    this.updateTelemetry(0, false);

    // Initial render & snap to live tail bottom
    this.spacer.style.height = `${this.store.filteredCount * ROW_HEIGHT}px`;
    this.scrollToBottomProgrammatic();
    this.renderFrame();

    // Start live 25 logs/sec stream
    this.startStream();
  }

  bindEvents() {
    // Scroll handler coalesced via rAF
    this.viewport.addEventListener(
      'scroll',
      () => {
        if (this.programmaticScrollTop !== null) {
          const expectedTop = this.programmaticScrollTop;
          this.programmaticScrollTop = null;
          if (Math.abs(this.viewport.scrollTop - expectedTop) <= 1) {
            this.scheduleRender();
            return;
          }
        }
        const distFromBottom =
          this.viewport.scrollHeight - this.viewport.clientHeight - this.viewport.scrollTop;

        if (distFromBottom > ROW_HEIGHT * 1.5 && this.autoScroll) {
          this.autoScroll = false;
          this.syncAutoScrollUI();
        } else if (distFromBottom <= 8 && !this.autoScroll) {
          this.autoScroll = true;
          this.unseenWhilePaused = 0;
          this.syncAutoScrollUI();
        }
        this.scheduleRender();
      },
      { passive: true },
    );

    // ResizeObserver for crisp container resize recalculation
    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver(() => {
        this.scheduleRender();
      });
      this.resizeObserver.observe(this.viewport);
    }
    window.addEventListener('resize', () => this.scheduleRender(), { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.stopStream();
        if (this.pendingBatch.length > 0) this.renderFrame();
      } else if (this.streamEnabled) {
        this.startStream();
      }
    });
    window.addEventListener('pagehide', () => {
      this.stopStream();
      this.resizeObserver?.disconnect();
      clearTimeout(this.searchDebounceTimer);
      if (this.rafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
    }, { once: true });

    // Search controls
    this.searchInput.addEventListener('input', () => {
      this.searchClear.hidden = this.searchInput.value.length === 0;
      clearTimeout(this.searchDebounceTimer);
      this.searchDebounceTimer = setTimeout(() => {
        this.applySearch(false);
      }, SEARCH_DEBOUNCE_MS);
    });

    this.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(this.searchDebounceTimer);
        if (this.store.compiledQuery.query !== this.searchInput.value) {
          this.applySearch(true);
        } else {
          this.stepMatch(e.shiftKey ? -1 : 1);
        }
      } else if (e.key === 'Escape') {
        this.searchInput.blur();
      }
    });

    this.searchClear.addEventListener('click', () => {
      this.searchInput.value = '';
      this.searchClear.hidden = true;
      clearTimeout(this.searchDebounceTimer);
      this.applySearch(false);
      this.searchInput.focus();
    });

    this.regexToggle.addEventListener('click', () => {
      this.isRegexMode = !this.isRegexMode;
      this.regexToggle.classList.toggle('is-active', this.isRegexMode);
      this.regexToggle.setAttribute('aria-pressed', String(this.isRegexMode));
      clearTimeout(this.searchDebounceTimer);
      this.applySearch(true);
    });

    this.filterMatchesOnly.addEventListener('change', () => {
      this.store.setFilterMatchesOnly(this.filterMatchesOnly.checked);
      this.unseenWhilePaused = 0;
      this.syncSearchUI();
      this.renderFrame();
      if (this.store.activeMatchFilteredPos >= 0) {
        this.jumpToFilteredIndex(this.store.activeMatchFilteredPos, 'center', true);
      }
    });

    this.btnPrevMatch.addEventListener('click', () => this.stepMatch(-1));
    this.btnNextMatch.addEventListener('click', () => this.stepMatch(1));

    // Level filter pills
    for (const [lvl, pill] of this.levelPills.entries()) {
      pill.addEventListener('click', () => {
        this.store.toggleLevel(lvl);
        this.syncLevelUI();
        this.syncSearchUI();
        if (this.autoScroll) {
          this.spacer.style.height = `${this.store.filteredCount * ROW_HEIGHT}px`;
          this.scrollToBottomProgrammatic();
        }
        this.renderFrame();
      });
    }

    this.btnAllLevels.addEventListener('click', () => {
      if (this.store.enableAllLevels()) {
        this.syncLevelUI();
        this.syncSearchUI();
        if (this.autoScroll) {
          this.spacer.style.height = `${this.store.filteredCount * ROW_HEIGHT}px`;
          this.scrollToBottomProgrammatic();
        }
        this.renderFrame();
      }
    });

    this.btnResetFilters.addEventListener('click', () => {
      this.searchInput.value = '';
      this.searchClear.hidden = true;
      this.isRegexMode = false;
      this.regexToggle.classList.remove('is-active');
      this.regexToggle.setAttribute('aria-pressed', 'false');
      this.filterMatchesOnly.checked = false;
      this.store.setFilterMatchesOnly(false);
      this.store.enableAllLevels();
      this.store.setSearch('', false);
      this.syncLevelUI();
      this.syncSearchUI();
      this.spacer.style.height = `${this.store.filteredCount * ROW_HEIGHT}px`;
      if (this.autoScroll) {
        this.scrollToBottomProgrammatic();
      }
      this.renderFrame();
    });

    // Stream & scroll buttons
    this.btnStreamToggle.addEventListener('click', () => this.toggleStream());
    this.btnAutoScrollToggle.addEventListener('click', () => {
      this.autoScroll = !this.autoScroll;
      if (this.autoScroll) {
        this.unseenWhilePaused = 0;
        this.scrollToBottomProgrammatic();
      }
      this.syncAutoScrollUI();
      this.scheduleRender();
    });

    this.btnJumpTop.addEventListener('click', () => this.jumpToTop());
    this.btnJumpBottom.addEventListener('click', () => this.jumpToBottom());
    this.tailPill.addEventListener('click', () => this.jumpToBottom());

    // Inspector controls
    this.btnCloseInspector.addEventListener('click', () => this.closeInspector());
    this.btnCopyLog.addEventListener('click', () => this.copySelectedLog());

    // Global keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      const target = e.target;
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target && target.isContentEditable);

      if (e.key === 'F3') {
        e.preventDefault();
        this.stepMatch(e.shiftKey ? -1 : 1);
        return;
      }

      if (e.key === 'Escape') {
        if (!this.inspectorEl.hidden) {
          this.closeInspector();
        }
        return;
      }

      if (inInput) return;

      if (e.key === '/') {
        e.preventDefault();
        this.searchInput.focus();
        this.searchInput.select();
      } else if (e.key === 'Home') {
        e.preventDefault();
        this.jumpToTop();
      } else if (e.key === 'End') {
        e.preventDefault();
        this.jumpToBottom();
      } else if (e.key === ' ' && !(target instanceof HTMLButtonElement)) {
        e.preventDefault();
        this.toggleStream();
      }
    });
  }

  startStream() {
    if (this.streamTimer !== null || document.visibilityState === 'hidden') return;
    this.lastTickTs = performance.now();
    this.streamTimer = setInterval(() => this.onStreamTick(), STREAM_TICK_MS);
  }

  stopStream() {
    if (this.streamTimer !== null) {
      clearInterval(this.streamTimer);
      this.streamTimer = null;
    }
    this.fractionalLogs = 0;
  }

  toggleStream() {
    this.streamEnabled = !this.streamEnabled;
    if (this.streamEnabled) {
      this.rateSamples.length = 0;
      this.startStream();
    } else {
      this.stopStream();
    }
    this.syncStreamUI();
    this.updateTelemetry(this.mountedCount, false);
  }

  onStreamTick() {
    if (!this.streamEnabled) return;
    const now = performance.now();
    const dtSec = Math.min(MAX_ACCUM_SECONDS, Math.max(0, (now - this.lastTickTs) / 1000));
    this.lastTickTs = now;

    this.fractionalLogs += dtSec * STREAM_RATE_PER_SEC;
    const count = Math.floor(this.fractionalLogs);
    if (count <= 0) return;
    this.fractionalLogs -= count;

    const wallNow = Date.now();
    const baseTs = Math.max(this.store.lastTs + 1, wallNow - Math.round((count * 1000) / STREAM_RATE_PER_SEC));
    for (let i = 0; i < count; i++) {
      const ts = baseTs + Math.round((i * 1000) / STREAM_RATE_PER_SEC);
      this.pendingBatch.push(generateLogRecord(this.nextLogId++, ts, this.streamRng));
    }

    this.rateSamples.push({ ts: now, count });
    this.pruneRateSamples(now);
    this.scheduleRender();
  }

  pruneRateSamples(now) {
    const cutoff = now - RATE_WINDOW_MS;
    while (this.rateSamples.length > 0 && this.rateSamples[0].ts < cutoff) {
      this.rateSamples.shift();
    }
  }

  computeIngestRate() {
    if (!this.streamEnabled) return 0;
    const now = performance.now();
    this.pruneRateSamples(now);
    if (this.rateSamples.length === 0) return STREAM_RATE_PER_SEC;
    let sum = 0;
    for (let i = 0; i < this.rateSamples.length; i++) {
      sum += this.rateSamples[i].count;
    }
    const span = Math.max(250, now - this.rateSamples[0].ts + STREAM_TICK_MS);
    return (sum * 1000) / span;
  }

  scheduleRender() {
    this.needsRender = true;
    if (this.rafId !== 0) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = 0;
      if (this.needsRender) {
        this.needsRender = false;
        this.renderFrame();
      }
    });
  }

  applySearch(jumpToFirst) {
    const query = this.searchInput.value;
    const compiled = this.store.setSearch(query, this.isRegexMode);
    this.syncSearchUI();
    this.syncLevelUI();

    if (jumpToFirst && compiled.active && compiled.valid && this.store.activeMatchFilteredPos >= 0) {
      this.jumpToFilteredIndex(this.store.activeMatchFilteredPos, 'center', true);
    } else if (this.autoScroll && this.store.filterMatchesOnly) {
      this.spacer.style.height = `${this.store.filteredCount * ROW_HEIGHT}px`;
      this.scrollToBottomProgrammatic();
    }

    this.renderFrame();
  }

  stepMatch(direction) {
    if (this.store.matchCount === 0) return;
    const target = direction >= 0 ? this.store.nextMatch() : this.store.prevMatch();
    this.syncSearchUI();
    if (target.filteredPos >= 0) {
      this.jumpToFilteredIndex(target.filteredPos, 'center', true);
    }
    this.renderFrame();
  }

  jumpToFilteredIndex(filteredPos, align = 'center', pauseTail = false) {
    const total = this.store.filteredCount;
    if (total === 0) return;

    if (pauseTail && this.autoScroll) {
      this.autoScroll = false;
      this.syncAutoScrollUI();
    }

    this.spacer.style.height = `${total * ROW_HEIGHT}px`;
    const targetScroll = computeScrollTopForIndex(
      filteredPos,
      this.viewport.clientHeight,
      ROW_HEIGHT,
      total,
      align,
    );
    this.setProgrammaticScrollTop(targetScroll);
  }

  jumpToTop() {
    this.autoScroll = false;
    this.syncAutoScrollUI();
    this.setProgrammaticScrollTop(0);
    this.scheduleRender();
  }

  jumpToBottom() {
    this.autoScroll = true;
    this.unseenWhilePaused = 0;
    this.syncAutoScrollUI();
    this.spacer.style.height = `${this.store.filteredCount * ROW_HEIGHT}px`;
    this.scrollToBottomProgrammatic();
    this.scheduleRender();
  }

  scrollToBottomProgrammatic() {
    const totalHeight = this.store.filteredCount * ROW_HEIGHT;
    const maxScroll = Math.max(0, totalHeight - this.viewport.clientHeight);
    this.setProgrammaticScrollTop(maxScroll);
  }

  setProgrammaticScrollTop(scrollTop) {
    const target = Math.max(0, scrollTop);
    if (Math.abs(this.viewport.scrollTop - target) <= 0.5) {
      this.programmaticScrollTop = null;
      return;
    }
    this.programmaticScrollTop = target;
    this.viewport.scrollTop = target;
  }

  /**
   * Core render pass: flushes any pending stream batch, computes the strictly clamped
   * visible window (<= 60 rows), recycles pooled DOM nodes, and updates telemetry.
   */
  renderFrame() {
    const t0 = performance.now();

    // 1. Flush any batched live log arrivals atomically
    let batchFlushed = false;
    if (this.pendingBatch.length > 0) {
      const batch = this.pendingBatch;
      this.pendingBatch = [];
      const res = this.store.appendBatch(batch);
      batchFlushed = true;
      if (
        res.pruned > 0 &&
        this.selectedLogId >= 0 &&
        this.store.logs.length > 0 &&
        this.selectedLogId < this.store.logs[0].id
      ) {
        this.closeInspector();
      }

      if (!this.autoScroll && res.filteredAppended > 0) {
        this.unseenWhilePaused += res.filteredAppended;
      }
      if (this.store.compiledQuery.active && this.store.compiledQuery.valid && res.matchesAppended > 0) {
        this.syncSearchUI();
      }
      this.syncLevelCounts();
      this.syncAutoScrollUI();
    }

    // 2. Compute strictly clamped virtual window (HARD INVARIANT: rowCount <= 60)
    const totalFiltered = this.store.filteredCount;
    const viewportHeight = this.viewport.clientHeight;
    const totalHeight = totalFiltered * ROW_HEIGHT;

    if (this.spacer.style.height !== `${totalHeight}px`) {
      this.spacer.style.height = `${totalHeight}px`;
    }

    if (batchFlushed && this.autoScroll) {
      this.scrollToBottomProgrammatic();
    }

    const win = computeVisibleWindow(
      totalFiltered,
      this.viewport.scrollTop,
      viewportHeight,
      ROW_HEIGHT,
      OVERSCAN,
    );

    // Explicitly clamp again at the DOM boundary as defense in depth
    const renderCount = Math.min(MAX_DOM_ROWS, Math.max(0, win.rowCount));

    // 3. Position pooled container with GPU-friendly translate3d
    this.poolEl.style.transform = `translate3d(0, ${win.offsetY}px, 0)`;

    // 4. Grow or shrink mounted pool nodes only by delta (never clearing pool)
    while (this.mountedCount < renderCount) {
      this.poolEl.appendChild(this.pool[this.mountedCount].row);
      this.mountedCount++;
    }
    while (this.mountedCount > renderCount) {
      this.mountedCount--;
      const slot = this.pool[this.mountedCount];
      slot.row.remove();
      slot.recordId = -1;
      slot.filteredPos = -1;
      slot.cacheKey = '';
    }

    // 5. Populate visible slots using recycled DOM nodes + slot render cache
    const compiled = this.store.compiledQuery;
    const hasQuery = compiled.active && compiled.valid;
    const searchVer = this.store.searchVersion;
    const activeMatchPos = this.store.activeMatchFilteredPos;

    for (let i = 0; i < renderCount; i++) {
      const fPos = win.startIndex + i;
      const rec = this.store.getFilteredRecord(fPos);
      if (!rec) continue;

      const slot = this.pool[i];
      const isMatch = hasQuery && this.store.isMatchAtFilteredPos(fPos);
      const isActiveMatch = isMatch && fPos === activeMatchPos;
      const isSelected = rec.id === this.selectedLogId;
      const isAlt = (fPos & 1) === 1;

      slot.filteredPos = fPos;

      const cacheKey = `${rec.id}|${searchVer}|${isMatch ? 1 : 0}|${isActiveMatch ? 1 : 0}|${isSelected ? 1 : 0}|${isAlt ? 1 : 0}`;
      if (slot.cacheKey === cacheKey) continue;
      slot.cacheKey = cacheKey;
      slot.recordId = rec.id;

      // Update row classes cleanly
      slot.row.className =
        `log-row level-${rec.level}` +
        (isAlt ? ' is-alt' : '') +
        (isMatch ? ' is-match' : '') +
        (isActiveMatch ? ' is-active-match' : '') +
        (isSelected ? ' is-selected' : '');
      slot.row.setAttribute('aria-rowindex', String(fPos + 1));

      slot.idxCell.textContent = `#${rec.id}`;
      slot.tsCell.textContent = shortTime(rec.tsStr);
      slot.tsCell.title = rec.tsStr;
      slot.lvlCell.textContent = rec.level;

      renderHighlightedCell(slot.svcCell, rec.service, compiled, isMatch);
      renderHighlightedCell(slot.msgCell, rec.message, compiled, isMatch);
    }

    // 6. Empty state overlay
    if (totalFiltered === 0) {
      this.emptyEl.hidden = false;
      this.emptyTextEl.textContent =
        this.store.filterMatchesOnly && hasQuery
          ? 'No logs match the current search and level filters.'
          : 'No log levels enabled. Enable a level filter to view logs.';
    } else {
      this.emptyEl.hidden = true;
    }

    // 7. Record exact render time & update live telemetry strip
    this.lastRenderMs = performance.now() - t0;
    this.updateTelemetry(this.mountedCount, win.clamped);
  }

  updateTelemetry(domRowCount, isClamped) {
    this.metricTotal.textContent = numFmt.format(this.store.totalCount);
    this.metricFiltered.textContent = numFmt.format(this.store.filteredCount);

    // Report exact live DOM count inside the pool (hard-bounded <= 60)
    const liveDomCount = Math.min(MAX_DOM_ROWS, domRowCount);
    this.metricDom.textContent = `${liveDomCount} / ${MAX_DOM_ROWS} .log-row`;
    this.metricDomWrap.classList.toggle('is-clamped', Boolean(isClamped));

    if (this.streamEnabled) {
      this.metricRate.textContent = `${this.computeIngestRate().toFixed(1)} /s`;
      this.metricRateWrap.classList.remove('is-paused');
    } else {
      this.metricRate.textContent = 'PAUSED';
      this.metricRateWrap.classList.add('is-paused');
    }

    this.metricRender.textContent = `${this.lastRenderMs.toFixed(2)} ms`;
  }

  syncLevelCounts() {
    const counts = this.store.getLevelCounts();
    for (const lvl of LEVELS) {
      const el = this.levelCountEls.get(lvl);
      if (el) el.textContent = numFmt.format(counts[lvl]);
    }
  }

  syncLevelUI() {
    this.syncLevelCounts();
    for (const lvl of LEVELS) {
      const pill = this.levelPills.get(lvl);
      if (!pill) continue;
      const enabled = this.store.isLevelEnabled(lvl);
      pill.classList.toggle('is-active', enabled);
      pill.setAttribute('aria-pressed', String(enabled));
    }
  }

  syncSearchUI() {
    const compiled = this.store.compiledQuery;
    const isInvalid = !compiled.valid;

    this.searchInput.classList.toggle('is-invalid', isInvalid);
    this.searchErrorEl.hidden = !isInvalid;
    this.searchErrorEl.textContent = isInvalid ? `Regex error: ${compiled.error}` : '';

    const count = this.store.matchCount;
    const active = this.store.activeMatchIndex;

    if (isInvalid) {
      this.matchCountEl.textContent = 'Invalid regex';
      this.matchCountEl.className = 'ls-match-count is-error';
    } else if (!compiled.active) {
      this.matchCountEl.textContent = '0 matches';
      this.matchCountEl.className = 'ls-match-count is-zero';
    } else if (count === 0) {
      this.matchCountEl.textContent = '0 / 0';
      this.matchCountEl.className = 'ls-match-count is-zero';
    } else {
      this.matchCountEl.textContent = `${numFmt.format(active + 1)} / ${numFmt.format(count)}`;
      this.matchCountEl.className = 'ls-match-count';
    }

    const disableNav = count === 0 || isInvalid;
    this.btnPrevMatch.disabled = disableNav;
    this.btnNextMatch.disabled = disableNav;
  }

  syncStreamUI() {
    this.streamPulse.classList.toggle('is-paused', !this.streamEnabled);
    this.btnStreamToggle.textContent = this.streamEnabled ? 'Pause Stream' : 'Resume Stream';
    this.btnStreamToggle.setAttribute('aria-pressed', String(this.streamEnabled));
    this.btnStreamToggle.classList.toggle('sw-btn--ok', this.streamEnabled);
    this.btnStreamToggle.classList.toggle('sw-btn--primary', !this.streamEnabled);
  }

  syncAutoScrollUI() {
    this.btnAutoScrollToggle.textContent = this.autoScroll ? 'Tail: ON' : 'Tail: PAUSED';
    this.btnAutoScrollToggle.setAttribute('aria-pressed', String(this.autoScroll));
    this.btnAutoScrollToggle.classList.toggle('sw-btn--primary', this.autoScroll);

    if (!this.autoScroll && this.unseenWhilePaused > 0) {
      this.tailPill.hidden = false;
      this.tailPillText.textContent = `${numFmt.format(this.unseenWhilePaused)} new logs`;
    } else {
      this.tailPill.hidden = true;
    }
  }

  selectRow(filteredPos) {
    const rec = this.store.getFilteredRecord(filteredPos);
    if (!rec) return;

    this.selectedLogId = rec.id;
    this.selectedRecord = rec;

    const metaFrag = document.createDocumentFragment();
    const idBadge = document.createElement('span');
    idBadge.className = 'sw-badge sw-badge--cyan';
    idBadge.textContent = `#${rec.id}`;

    const lvlBadge = document.createElement('span');
    const badgeClass =
      rec.level === 'ERROR'
        ? 'sw-badge--err'
        : rec.level === 'WARN'
          ? 'sw-badge--warn'
          : rec.level === 'INFO'
            ? 'sw-badge--cyan'
            : '';
    lvlBadge.className = `sw-badge ${badgeClass}`.trim();
    lvlBadge.textContent = rec.level;

    const svcBadge = document.createElement('span');
    svcBadge.className = 'sw-badge sw-badge--violet';
    svcBadge.textContent = rec.service;

    const tsSpan = document.createElement('span');
    tsSpan.textContent = rec.tsStr;

    metaFrag.append(idBadge, lvlBadge, svcBadge, tsSpan);
    this.inspectorMetaEl.replaceChildren(metaFrag);
    this.inspectorMsgEl.textContent = rec.message;
    this.inspectorEl.hidden = false;
    this.btnCopyLog.textContent = 'Copy JSON';

    this.scheduleRender();
  }

  closeInspector() {
    this.selectedLogId = -1;
    this.selectedRecord = null;
    this.inspectorEl.hidden = true;
    this.scheduleRender();
  }

  copySelectedLog() {
    if (!this.selectedRecord) return;
    const payload = JSON.stringify(this.selectedRecord, null, 2);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard
        .writeText(payload)
        .then(() => {
          this.btnCopyLog.textContent = 'Copied!';
          setTimeout(() => {
            this.btnCopyLog.textContent = 'Copy JSON';
          }, 1200);
        })
        .catch(() => {
          this.btnCopyLog.textContent = 'Copy failed';
        });
    } else {
      this.btnCopyLog.textContent = 'Unavailable';
    }
  }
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

// Boot on DOM ready
function boot() {
  mountSuiteNav('4');
  window.__logStreamApp = new LogStreamApp();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
