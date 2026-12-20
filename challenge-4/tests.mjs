import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import {
  DEFAULT_OVERSCAN,
  DEFAULT_ROW_HEIGHT,
  INITIAL_LOG_COUNT,
  LEVELS,
  LogStore,
  MAX_DOM_ROWS,
  SERVICES,
  compileSearchQuery,
  computeScrollTopForIndex,
  computeVisibleWindow,
  createRng,
  formatTimestamp,
  generateInitialLogs,
  generateLogRecord,
  recordMatchesSearch,
  splitHighlightSegments,
  stepMatchIndex,
} from './engine.js';

describe('LogStream 50K — Engine', () => {
  it('formats UTC ISO-8601 timestamps identically to Date.toISOString across day boundaries', () => {
    const samples = [
      Date.UTC(2026, 0, 1, 0, 0, 0, 0),
      Date.UTC(2026, 11, 20, 11, 22, 15, 7),
      Date.UTC(2026, 11, 20, 23, 59, 59, 999),
      Date.UTC(2026, 11, 21, 0, 0, 0, 12),
      Date.UTC(2024, 1, 29, 12, 34, 56, 789), // leap day
      Date.UTC(2024, 2, 1, 0, 0, 0, 0),
    ];

    for (const ts of samples) {
      assert.equal(formatTimestamp(ts), new Date(ts).toISOString(), `Mismatch for ts=${ts}`);
    }
  });

  it('generates 50,000 deterministic structured log records rapidly (<150ms budget)', () => {
    const t0 = performance.now();
    const logs = generateInitialLogs(INITIAL_LOG_COUNT);
    const elapsedMs = performance.now() - t0;

    assert.equal(logs.length, 50_000);
    assert.ok(elapsedMs < 150, `Expected <150ms generation, got ${elapsedMs.toFixed(2)}ms`);

    const seenLevels = new Set();
    const seenServices = new Set();

    let prevId = 0;
    let prevTs = -Infinity;
    for (let i = 0; i < logs.length; i++) {
      const rec = logs[i];
      if (i % 500 === 0 || i === logs.length - 1) {
        assert.equal(typeof rec.id, 'number');
        assert.equal(typeof rec.ts, 'number');
        assert.equal(typeof rec.tsStr, 'string');
        assert.match(rec.tsStr, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        assert.ok(LEVELS.includes(rec.level));
        assert.ok(SERVICES.includes(rec.service));
        assert.ok(rec.message.length > 0);
      }
      assert.equal(rec.id, prevId + 1);
      assert.ok(rec.ts >= prevTs);
      prevId = rec.id;
      prevTs = rec.ts;
      seenLevels.add(rec.level);
      seenServices.add(rec.service);
    }

    assert.equal(seenLevels.size, 4, 'All 4 log levels should be represented');
    assert.equal(seenServices.size, SERVICES.length, 'All services should be represented');

    // Deterministic repeatability with same seed
    const secondRun = generateInitialLogs(100, { seed: 42 });
    const thirdRun = generateInitialLogs(100, { seed: 42 });
    assert.deepEqual(secondRun, thirdRun);
  });

  it('filters 50,000 logs accurately by level and maintains exact level counts', () => {
    const logs = generateInitialLogs(INITIAL_LOG_COUNT);
    const store = new LogStore(logs);

    assert.equal(store.totalCount, 50_000);
    assert.equal(store.filteredCount, 50_000);

    const counts = store.getLevelCounts();
    assert.equal(counts.DEBUG + counts.INFO + counts.WARN + counts.ERROR, 50_000);
    assert.ok(counts.ERROR > 1000 && counts.INFO > 10000);

    // Filter to ERROR only
    store.setLevelEnabled('DEBUG', false);
    store.setLevelEnabled('INFO', false);
    store.setLevelEnabled('WARN', false);
    assert.equal(store.filteredCount, counts.ERROR);
    for (let i = 0; i < store.filteredCount; i++) {
      assert.equal(store.getFilteredRecord(i).level, 'ERROR');
    }

    // Add WARN back
    store.toggleLevel('WARN');
    assert.equal(store.filteredCount, counts.ERROR + counts.WARN);

    // Disable all levels -> 0 filtered
    store.setLevelEnabled('WARN', false);
    store.setLevelEnabled('ERROR', false);
    assert.equal(store.filteredCount, 0);
    assert.equal(store.getFilteredRecord(0), null);

    // Enable all again
    store.enableAllLevels();
    assert.equal(store.filteredCount, 50_000);
  });

  it('compiles search queries safely and handles invalid regex without throwing', () => {
    const empty = compileSearchQuery('');
    assert.equal(empty.active, false);
    assert.equal(empty.valid, true);

    const literal = compileSearchQuery('TIMEOUT', false);
    assert.equal(literal.active, true);
    assert.equal(literal.valid, true);
    assert.equal(literal.lowerQuery, 'timeout');

    const validRe = compileSearchQuery('HTTP 50[0-9]', true);
    assert.equal(validRe.active, true);
    assert.equal(validRe.valid, true);
    assert.equal(validRe.error, null);

    const invalidCases = ['[unclosed', '(abc', '*invalid', '\\'];
    for (const bad of invalidCases) {
      const compiled = compileSearchQuery(bad, true);
      assert.equal(compiled.active, false);
      assert.equal(compiled.valid, false);
      assert.equal(typeof compiled.error, 'string');
      assert.ok(compiled.error.length > 0);
    }

    const store = new LogStore(generateInitialLogs(1000));
    assert.doesNotThrow(() => store.setSearch('[broken(', true));
    assert.equal(store.matchCount, 0);
    assert.equal(store.activeMatchIndex, -1);
  });

  it('matches search across message, service, level, tsStr, and #id', () => {
    const sample = {
      id: 4242,
      ts: Date.UTC(2026, 11, 20, 11, 22, 15, 123),
      tsStr: '2026-12-20T11:22:15.123Z',
      level: 'ERROR',
      service: 'billing-core',
      message: 'HTTP 502 upstream failure code=ETIMEDOUT',
    };

    assert.equal(recordMatchesSearch(sample, compileSearchQuery('etimedout')), true);
    assert.equal(recordMatchesSearch(sample, compileSearchQuery('BILLING-CORE')), true);
    assert.equal(recordMatchesSearch(sample, compileSearchQuery('error')), true);
    assert.equal(recordMatchesSearch(sample, compileSearchQuery('11:22:15.123')), true);
    assert.equal(recordMatchesSearch(sample, compileSearchQuery('#4242')), true);
    assert.equal(recordMatchesSearch(sample, compileSearchQuery('nonexistent-xyz')), false);
    assert.equal(recordMatchesSearch(sample, compileSearchQuery('HTTP\\s+50[0-3]', true)), true);
  });

  it('splits highlight segments safely with exact reconstruction and zero-width regex guard', () => {
    const text = 'HTTP 502 timeout on /v2/orders — retry timeout <img src=x onerror=alert(1)>';
    const literal = compileSearchQuery('TIMEOUT', false);
    const segs = splitHighlightSegments(text, literal);

    const rebuilt = segs.map((s) => s.text).join('');
    assert.equal(rebuilt, text);
    assert.equal(segs.filter((s) => s.match).length, 2);
    assert.equal(segs.filter((s) => s.match)[0].text, 'timeout');

    // XSS payload must remain plain text segment, never transformed
    const xssQuery = compileSearchQuery('<img src=x onerror=alert(1)>', false);
    const xssSegs = splitHighlightSegments(text, xssQuery);
    assert.equal(xssSegs.map((s) => s.text).join(''), text);
    assert.equal(xssSegs.find((s) => s.match).text, '<img src=x onerror=alert(1)>');

    // Regex mode with multiple matches
    const reQuery = compileSearchQuery('50[0-9]|timeout', true);
    const reSegs = splitHighlightSegments(text, reQuery);
    assert.equal(reSegs.map((s) => s.text).join(''), text);
    assert.deepEqual(
      reSegs.filter((s) => s.match).map((s) => s.text),
      ['502', 'timeout', 'timeout'],
    );

    // Zero-width regex must terminate cleanly without hanging
    const zeroWidth = compileSearchQuery('^|$|(?=t)|a*', true);
    const zwSegs = splitHighlightSegments('timeout test', zeroWidth);
    assert.equal(zwSegs.map((s) => s.text).join(''), 'timeout test');

    // Invalid regex returns single non-match segment
    const bad = compileSearchQuery('[bad', true);
    assert.deepEqual(splitHighlightSegments('hello', bad), [{ text: 'hello', match: false }]);
    assert.deepEqual(splitHighlightSegments('', literal), []);
  });

  it('navigates matches with exact wrap-around for next and previous', () => {
    assert.equal(stepMatchIndex(-1, 0, 1), -1);
    assert.equal(stepMatchIndex(0, 0, -1), -1);
    assert.equal(stepMatchIndex(-1, 5, 1), 0);
    assert.equal(stepMatchIndex(-1, 5, -1), 4);
    assert.equal(stepMatchIndex(0, 5, 1), 1);
    assert.equal(stepMatchIndex(4, 5, 1), 0);
    assert.equal(stepMatchIndex(0, 5, -1), 4);
    assert.equal(stepMatchIndex(2, 5, -1), 1);

    const store = new LogStore(generateInitialLogs(5000));
    store.setSearch('HTTP 502', false);
    assert.ok(store.matchCount > 5, 'Should find multiple HTTP 502 matches');
    assert.equal(store.activeMatchIndex, 0);

    const prevWrap = store.prevMatch();
    assert.equal(prevWrap.matchIndex, store.matchCount - 1);
    assert.equal(prevWrap.filteredPos, store.matchFilteredPositions[store.matchCount - 1]);

    const nextWrap = store.nextMatch();
    assert.equal(nextWrap.matchIndex, 0);
    assert.equal(nextWrap.filteredPos, store.matchFilteredPositions[0]);

    const second = store.nextMatch();
    assert.equal(second.matchIndex, 1);
    assert.ok(second.filteredPos > nextWrap.filteredPos);
  });

  it('enforces HARD INVARIANT: computeVisibleWindow rowCount <= 60 across extreme cases', () => {
    assert.equal(MAX_DOM_ROWS, 60);

    // Zero rows
    const emptyWin = computeVisibleWindow(0, 0, 800, 28, 6);
    assert.equal(emptyWin.rowCount, 0);
    assert.equal(emptyWin.startIndex, 0);
    assert.equal(emptyWin.endIndex, 0);
    assert.equal(emptyWin.totalHeight, 0);
    assert.equal(emptyWin.offsetY, 0);

    // Zero / negative viewport heights
    for (const vh of [0, -1, -500]) {
      const w = computeVisibleWindow(50_000, 500, vh, 28, 6);
      assert.equal(w.rowCount, 0);
      assert.ok(w.rowCount <= MAX_DOM_ROWS);
    }

    // Normal & extreme huge viewports (including 4000px, 5000px, 100000px)
    const viewports = [10, 120, 400, 720, 1080, 1600, 2000, 4000, 5000, 100_000];
    const scrollPositions = [-500, 0, 280, 50_000, 700_000, 1_399_000, 99_999_999, NaN];

    for (const vh of viewports) {
      for (const st of scrollPositions) {
        const w = computeVisibleWindow(50_000, st, vh, DEFAULT_ROW_HEIGHT, DEFAULT_OVERSCAN);
        assert.ok(
          w.rowCount >= 0 && w.rowCount <= MAX_DOM_ROWS,
          `Invariant violated! vh=${vh}, st=${st}, rowCount=${w.rowCount}`,
        );
        assert.equal(w.endIndex - w.startIndex, w.rowCount);
        assert.equal(w.offsetY, w.startIndex * DEFAULT_ROW_HEIGHT);
        assert.equal(w.totalHeight, 50_000 * DEFAULT_ROW_HEIGHT);
        assert.ok(w.startIndex >= 0 && w.endIndex <= 50_000);
      }
    }

    // Verify huge 5000px viewport is explicitly clamped to 60 and anchored at scroll edge
    const hugeStart = computeVisibleWindow(50_000, 0, 5000, 28, 6);
    assert.equal(hugeStart.rowCount, 60);
    assert.equal(hugeStart.clamped, true);
    assert.equal(hugeStart.startIndex, 0);
    assert.equal(hugeStart.endIndex, 60);

    const hugeEnd = computeVisibleWindow(50_000, 9_999_999, 5000, 28, 6);
    assert.equal(hugeEnd.rowCount, 60);
    assert.equal(hugeEnd.clamped, true);
    assert.equal(hugeEnd.endIndex, 50_000);
    assert.equal(hugeEnd.startIndex, 49_940);

    // Small dataset (<= 60 rows) with huge viewport still safe
    const small = computeVisibleWindow(18, 0, 5000, 28, 6);
    assert.equal(small.rowCount, 18);
    assert.equal(small.startIndex, 0);
    assert.equal(small.endIndex, 18);
  });

  it('computes scrollTop alignment accurately and clamps to bounds', () => {
    const total = 50_000;
    const vh = 560; // 20 rows tall
    const rh = 28;
    const maxScroll = total * rh - vh;

    assert.equal(computeScrollTopForIndex(0, vh, rh, total, 'center'), 0);
    assert.equal(computeScrollTopForIndex(total - 1, vh, rh, total, 'center'), maxScroll);
    assert.equal(computeScrollTopForIndex(100, vh, rh, total, 'start'), 100 * rh);
    assert.equal(computeScrollTopForIndex(100, vh, rh, total, 'center'), 100 * rh - (vh - rh) / 2);
    assert.equal(computeScrollTopForIndex(100, vh, rh, total, 'end'), 100 * rh + rh - vh);
  });

  it('appends live streaming batches incrementally with zero index drift', () => {
    const initial = generateInitialLogs(2000, { seed: 7 });
    const store = new LogStore(initial);

    // Activate level filter + search query before streaming
    store.setLevelEnabled('DEBUG', false);
    store.setSearch('timeout', false);

    const rng = createRng(99);
    let nextId = store.lastId + 1;
    let ts = store.lastTs + 40;

    // Simulate 50 streaming ticks of 25 logs/sec (1,250 appended logs)
    for (let tick = 0; tick < 50; tick++) {
      const batch = [];
      for (let j = 0; j < 25; j++) {
        batch.push(generateLogRecord(nextId++, ts, rng));
        ts += 40;
      }
      store.appendBatch(batch);
    }

    assert.equal(store.totalCount, 3250);

    // Compare incrementally maintained indices against a full fresh rebuild
    const incrementalFiltered = [...store.filteredIndices];
    const incrementalMatches = [...store.matchFilteredPositions];
    const incrementalCounts = store.getLevelCounts();

    store.rebuildFilteredIndex();
    assert.deepEqual(incrementalFiltered, store.filteredIndices);
    assert.deepEqual(incrementalMatches, store.matchFilteredPositions);
    assert.deepEqual(incrementalCounts, store.getLevelCounts());

    // Also test filterMatchesOnly mode with incremental appends
    store.setFilterMatchesOnly(true);
    const onlyBefore = store.filteredCount;
    assert.equal(onlyBefore, store.matchCount);

    const matchBatch = [
      {
        id: nextId++,
        ts: ts + 40,
        tsStr: formatTimestamp(ts + 40),
        level: 'ERROR',
        service: 'api-gateway',
        message: 'synthetic timeout test record',
      },
      {
        id: nextId++,
        ts: ts + 80,
        tsStr: formatTimestamp(ts + 80),
        level: 'DEBUG', // filtered out by level mask even though text matches
        service: 'api-gateway',
        message: 'synthetic timeout debug ignored',
      },
      {
        id: nextId++,
        ts: ts + 120,
        tsStr: formatTimestamp(ts + 120),
        level: 'INFO',
        service: 'api-gateway',
        message: 'normal healthy request',
      },
    ];
    const appendRes = store.appendBatch(matchBatch);
    assert.equal(appendRes.appended, 3);
    assert.equal(appendRes.filteredAppended, 1);
    assert.equal(appendRes.matchesAppended, 1);
    assert.equal(store.filteredCount, onlyBefore + 1);
    assert.equal(store.matchCount, onlyBefore + 1);
  });
});
