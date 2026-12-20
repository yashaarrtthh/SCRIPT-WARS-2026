/**
 * LogStream 50K — Pure Data, Filter, Search & Virtualization Engine
 * Pure ES module with ZERO DOM references.
 */

export const MAX_DOM_ROWS = 60;
export const INITIAL_LOG_COUNT = 50_000;
export const DEFAULT_ROW_HEIGHT = 32;
export const DEFAULT_OVERSCAN = 6;
export const STREAM_RATE_PER_SEC = 25;
export const MAX_RETAINED_LOGS = 100_000;

const RETAINED_LOG_TARGET = 90_000;

export const LEVELS = Object.freeze(['DEBUG', 'INFO', 'WARN', 'ERROR']);

export const LEVEL_INDEX = Object.freeze({
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
});

const LEVEL_LOWER = Object.freeze(['debug', 'info', 'warn', 'error']);

export const SERVICES = Object.freeze([
  'api-gateway',
  'auth-svc',
  'billing-core',
  'cache-redis',
  'edge-proxy',
  'event-bus',
  'ingest-worker',
  'notify-hub',
  'query-engine',
  'scheduler',
  'search-idx',
  'storage-s3',
]);

// Cumulative probability thresholds for realistic log volume distribution:
// DEBUG: 22%, INFO: 56%, WARN: 15%, ERROR: 7%
const LEVEL_CDF_DEBUG = 0.22;
const LEVEL_CDF_INFO = 0.78;
const LEVEL_CDF_WARN = 0.93;

const TWO_DIGITS = new Array(100);
for (let i = 0; i < 100; i++) {
  TWO_DIGITS[i] = i < 10 ? `0${i}` : `${i}`;
}

const THREE_DIGITS = new Array(1000);
for (let i = 0; i < 1000; i++) {
  THREE_DIGITS[i] = i < 10 ? `00${i}` : i < 100 ? `0${i}` : `${i}`;
}

// Fast UTC day-prefix cache so formatting 50K sequential logs avoids 50K Date allocations.
let cachedDayNumber = -1;
let cachedDayPrefix = '';
const MS_PER_DAY = 86_400_000;

/**
 * Formats an epoch millisecond timestamp as ISO-8601 UTC (`YYYY-MM-DDTHH:MM:SS.mmmZ`).
 * Uses a UTC day cache for high-throughput batch formatting.
 */
export function formatTimestamp(ts) {
  const safeTs = Math.floor(ts);
  const dayNumber = Math.floor(safeTs / MS_PER_DAY);
  if (dayNumber !== cachedDayNumber) {
    cachedDayNumber = dayNumber;
    const d = new Date(dayNumber * MS_PER_DAY);
    const yyyy = d.getUTCFullYear();
    const mm = TWO_DIGITS[d.getUTCMonth() + 1];
    const dd = TWO_DIGITS[d.getUTCDate()];
    cachedDayPrefix = `${yyyy}-${mm}-${dd}T`;
  }
  const msInDay = safeTs - dayNumber * MS_PER_DAY;
  const hh = Math.floor(msInDay / 3_600_000);
  const remH = msInDay - hh * 3_600_000;
  const mi = Math.floor(remH / 60_000);
  const remM = remH - mi * 60_000;
  const ss = Math.floor(remM / 1000);
  const ms = remM - ss * 1000;
  return `${cachedDayPrefix}${TWO_DIGITS[hh]}:${TWO_DIGITS[mi]}:${TWO_DIGITS[ss]}.${THREE_DIGITS[ms]}Z`;
}

/**
 * Deterministic fast xorshift32 PRNG returning floats in [0, 1) and uint32s.
 */
export function createRng(seed = 0x2026_0004) {
  let state = (seed | 0) || 0x9e37_79b9;
  return {
    nextUint() {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return state >>> 0;
    },
    nextFloat() {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4_294_967_296;
    },
    nextInt(max) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return ((state >>> 0) % max) | 0;
    },
  };
}

const ENDPOINTS = Object.freeze([
  '/v2/orders',
  '/v2/sessions',
  '/v2/metrics',
  '/v2/webhooks',
  '/v1/tenants',
  '/v1/invoices',
  '/v1/search',
  '/v1/assets/upload',
  '/internal/healthz',
  '/internal/flush',
]);

const REGIONS = Object.freeze(['us-east-1', 'us-west-2', 'eu-central-1', 'ap-south-1']);
const CACHE_KEYS = Object.freeze(['sess:v4', 'rate:ip', 'cfg:tenant', 'idx:hot', 'acl:role', 'quota:org']);
const ERROR_CODES = Object.freeze([
  'ETIMEDOUT',
  'ECONNRESET',
  'DEADLINE_EXCEEDED',
  'QUORUM_LOST',
  'CHECKSUM_MISMATCH',
  'POOL_EXHAUSTED',
]);

/**
 * Builds a single deterministic structured log record.
 * Shape: { id, ts, tsStr, level, service, message }
 */
export function generateLogRecord(id, ts, rng) {
  const r = rng.nextFloat();
  let levelIdx = 1; // INFO
  if (r < LEVEL_CDF_DEBUG) levelIdx = 0;
  else if (r < LEVEL_CDF_INFO) levelIdx = 1;
  else if (r < LEVEL_CDF_WARN) levelIdx = 2;
  else levelIdx = 3;

  const level = LEVELS[levelIdx];
  const service = SERVICES[rng.nextInt(SERVICES.length)];
  const ep = ENDPOINTS[rng.nextInt(ENDPOINTS.length)];
  const region = REGIONS[rng.nextInt(REGIONS.length)];
  const reqId = 100_000 + rng.nextInt(899_999);
  const shard = rng.nextInt(16);
  const pattern = rng.nextInt(5);

  let message;
  if (levelIdx === 0) {
    // DEBUG
    if (pattern === 0) {
      message = `cache lookup key=${CACHE_KEYS[rng.nextInt(CACHE_KEYS.length)]}:${reqId} hit=${rng.nextInt(2) === 0} ttl=${30 + rng.nextInt(570)}s`;
    } else if (pattern === 1) {
      message = `span started trace=tr-${reqId} shard=${shard} region=${region} op=${ep}`;
    } else if (pattern === 2) {
      message = `pool stats active=${2 + rng.nextInt(28)} idle=${rng.nextInt(16)} waiting=${rng.nextInt(4)}`;
    } else if (pattern === 3) {
      message = `token claims verified req=req-${reqId} scopes=read,write skew=${rng.nextInt(18)}ms`;
    } else {
      message = `batch frame decoded bytes=${256 + rng.nextInt(16_128)} records=${1 + rng.nextInt(64)} shard=${shard}`;
    }
  } else if (levelIdx === 1) {
    // INFO
    if (pattern === 0) {
      const status = rng.nextInt(8) === 0 ? 201 : 200;
      message = `HTTP ${status} GET ${ep} latency=${4 + rng.nextInt(140)}ms req=req-${reqId} region=${region}`;
    } else if (pattern === 1) {
      message = `HTTP 200 POST ${ep} latency=${8 + rng.nextInt(195)}ms bytes=${512 + rng.nextInt(8192)} req=req-${reqId}`;
    } else if (pattern === 2) {
      message = `checkpoint committed shard=${shard} offset=${id * 17} dur=${2 + rng.nextInt(42)}ms`;
    } else if (pattern === 3) {
      message = `worker lease renewed node=w-${10 + rng.nextInt(24)} region=${region} queue=${rng.nextInt(80)}`;
    } else {
      message = `snapshot synced key=${CACHE_KEYS[rng.nextInt(CACHE_KEYS.length)]} items=${50 + rng.nextInt(4500)} latency=${11 + rng.nextInt(90)}ms`;
    }
  } else if (levelIdx === 2) {
    // WARN
    if (pattern === 0) {
      message = `slow query detected op=${ep} latency=${420 + rng.nextInt(1800)}ms threshold=400ms req=req-${reqId}`;
    } else if (pattern === 1) {
      message = `retry scheduled attempt=${1 + rng.nextInt(4)}/5 backoff=${120 + rng.nextInt(900)}ms shard=${shard} req=req-${reqId}`;
    } else if (pattern === 2) {
      message = `rate limit approaching tenant=t-${100 + rng.nextInt(899)} usage=${81 + rng.nextInt(18)}% region=${region}`;
    } else if (pattern === 3) {
      message = `HTTP 429 throttled ${ep} retry_after=${2 + rng.nextInt(15)}s req=req-${reqId}`;
    } else {
      message = `memory watermark high heap=${72 + rng.nextInt(21)}% gc_pause=${14 + rng.nextInt(68)}ms`;
    }
  } else {
    // ERROR
    const errCode = ERROR_CODES[rng.nextInt(ERROR_CODES.length)];
    if (pattern === 0) {
      message = `HTTP 502 upstream failure ${ep} code=${errCode} timeout=${1500 + rng.nextInt(3500)}ms req=req-${reqId}`;
    } else if (pattern === 1) {
      message = `request failed code=${errCode} service=${service} shard=${shard} retries_exhausted=5 req=req-${reqId}`;
    } else if (pattern === 2) {
      message = `HTTP 503 circuit breaker OPEN ${ep} err_rate=${28 + rng.nextInt(65)}% region=${region}`;
    } else if (pattern === 3) {
      message = `write rejected code=${errCode} offset=${id * 17} replica_lag=${1200 + rng.nextInt(8000)}ms`;
    } else {
      message = `HTTP 500 unhandled exception ${ep} code=${errCode} trace=tr-${reqId} shard=${shard}`;
    }
  }

  return {
    id,
    ts,
    tsStr: formatTimestamp(ts),
    level,
    service,
    message,
  };
}

/**
 * Generates `count` deterministic initial structured log records in ascending chronological order.
 */
export function generateInitialLogs(count = INITIAL_LOG_COUNT, options = {}) {
  const safeCount = Math.max(0, Math.floor(count));
  const seed = options.seed ?? 0x2026_0004;
  // Default end anchor keeps deterministic output across test runs & browser loads.
  const endTs = options.endTs ?? Date.UTC(2026, 11, 20, 11, 22, 15, 0);
  const stepMs = options.stepMs ?? 40; // ~25 logs/sec historical cadence
  const startId = options.startId ?? 1;

  const rng = createRng(seed);
  const logs = new Array(safeCount);
  const baseTs = endTs - (safeCount - 1) * stepMs;

  for (let i = 0; i < safeCount; i++) {
    logs[i] = generateLogRecord(startId + i, baseTs + i * stepMs, rng);
  }
  return logs;
}

/**
 * Compiles a search query safely. Invalid regex patterns NEVER throw —
 * they return `{ active: false, valid: false, error }`.
 */
export function compileSearchQuery(query = '', isRegex = false) {
  const raw = typeof query === 'string' ? query : String(query ?? '');
  if (raw.length === 0) {
    return {
      active: false,
      valid: true,
      query: '',
      isRegex: Boolean(isRegex),
      regex: null,
      highlightRegex: null,
      lowerQuery: '',
      error: null,
    };
  }

  if (isRegex) {
    try {
      const regex = new RegExp(raw, 'i');
      const highlightRegex = new RegExp(raw, 'gi');
      return {
        active: true,
        valid: true,
        query: raw,
        isRegex: true,
        regex,
        highlightRegex,
        lowerQuery: '',
        error: null,
      };
    } catch (err) {
      return {
        active: false,
        valid: false,
        query: raw,
        isRegex: true,
        regex: null,
        highlightRegex: null,
        lowerQuery: '',
        error: err && err.message ? err.message : 'Invalid regular expression',
      };
    }
  }

  return {
    active: true,
    valid: true,
    query: raw,
    isRegex: false,
    regex: null,
    highlightRegex: null,
    lowerQuery: raw.toLowerCase(),
    error: null,
  };
}

/**
 * Tests whether a single log record matches a compiled search query.
 * Checks message, service, level, tsStr, and `#id`.
 */
export function recordMatchesSearch(record, compiled) {
  if (!compiled || !compiled.active || !compiled.valid) return false;

  if (compiled.isRegex) {
    const re = compiled.regex;
    if (re.test(record.message)) return true;
    if (re.test(record.service)) return true;
    if (re.test(record.level)) return true;
    if (re.test(record.tsStr)) return true;
    return re.test(`#${record.id}`);
  }

  const q = compiled.lowerQuery;
  if (record.message.toLowerCase().indexOf(q) !== -1) return true;
  if (record.service.indexOf(q) !== -1) return true;
  if (LEVEL_LOWER[LEVEL_INDEX[record.level]].indexOf(q) !== -1) return true;
  if (record.tsStr.toLowerCase().indexOf(q) !== -1) return true;
  if (`#${record.id}`.indexOf(q) !== -1) return true;
  return false;
}

/**
 * Safely splits `text` into plain text and match segments:
 *   `[{ text: string, match: boolean }, ...]`
 * Designed for zero-innerHTML rendering via DOM text nodes + <mark>.
 * Concatenating all `seg.text` values is guaranteed to equal `text`.
 */
export function splitHighlightSegments(text, compiled) {
  const source = typeof text === 'string' ? text : String(text ?? '');
  if (source.length === 0) return [];
  if (!compiled || !compiled.active || !compiled.valid) {
    return [{ text: source, match: false }];
  }

  const segments = [];

  if (compiled.isRegex) {
    const re = compiled.highlightRegex;
    re.lastIndex = 0;
    let cursor = 0;
    let match;
    let guard = 0;
    const maxIterations = source.length + 2;

    while ((match = re.exec(source)) !== null && guard < maxIterations) {
      guard++;
      const mText = match[0];
      if (mText.length === 0) {
        // Prevent infinite loop on zero-width regexes like `^`, `$`, or `a*`.
        re.lastIndex = match.index + 1;
        if (re.lastIndex > source.length) break;
        continue;
      }
      if (match.index > cursor) {
        segments.push({ text: source.slice(cursor, match.index), match: false });
      }
      segments.push({ text: mText, match: true });
      cursor = match.index + mText.length;
    }

    if (segments.length === 0) {
      return [{ text: source, match: false }];
    }
    if (cursor < source.length) {
      segments.push({ text: source.slice(cursor), match: false });
    }
    return segments;
  }

  // Case-insensitive literal substring search.
  const q = compiled.lowerQuery;
  const qLen = q.length;
  if (qLen === 0) return [{ text: source, match: false }];

  const lower = source.toLowerCase();
  let cursor = 0;
  let pos = lower.indexOf(q, cursor);
  if (pos === -1) return [{ text: source, match: false }];

  while (pos !== -1) {
    if (pos > cursor) {
      segments.push({ text: source.slice(cursor, pos), match: false });
    }
    segments.push({ text: source.slice(pos, pos + qLen), match: true });
    cursor = pos + qLen;
    pos = lower.indexOf(q, cursor);
  }
  if (cursor < source.length) {
    segments.push({ text: source.slice(cursor), match: false });
  }
  return segments;
}

/**
 * Pure fixed-height virtualization window calculator.
 * HARD INVARIANT: `rowCount` (`endIndex - startIndex`) is STRICTLY <= MAX_DOM_ROWS (60)
 * regardless of viewportHeight, scrollTop, totalRows, or overscan.
 */
export function computeVisibleWindow(
  totalRows,
  scrollTop,
  viewportHeight,
  rowHeight = DEFAULT_ROW_HEIGHT,
  overscan = DEFAULT_OVERSCAN,
) {
  const safeTotal = Number.isFinite(totalRows) && totalRows > 0 ? Math.floor(totalRows) : 0;
  const safeRowHeight = Number.isFinite(rowHeight) && rowHeight > 0 ? rowHeight : DEFAULT_ROW_HEIGHT;
  const safeViewport = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 0;
  const safeOverscan = Number.isFinite(overscan) && overscan > 0 ? Math.floor(overscan) : 0;

  if (safeTotal === 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      rowCount: 0,
      totalHeight: 0,
      offsetY: 0,
      maxScrollTop: 0,
      scrollTop: 0,
      clamped: false,
    };
  }

  const totalHeight = safeTotal * safeRowHeight;
  const maxScrollTop = Math.max(0, totalHeight - safeViewport);
  const rawScroll = Number.isFinite(scrollTop) ? scrollTop : 0;
  const safeScrollTop = Math.max(0, Math.min(rawScroll, maxScrollTop));

  if (safeViewport === 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      rowCount: 0,
      totalHeight,
      offsetY: 0,
      maxScrollTop,
      scrollTop: safeScrollTop,
      clamped: false,
    };
  }

  const firstVisible = Math.min(safeTotal - 1, Math.floor(safeScrollTop / safeRowHeight));
  const visibleCount = Math.ceil(safeViewport / safeRowHeight) + 1;

  const rawStart = Math.max(0, firstVisible - safeOverscan);
  const rawEnd = Math.min(safeTotal, firstVisible + visibleCount + safeOverscan);
  const rawCount = rawEnd - rawStart;

  let startIndex = rawStart;
  let endIndex = rawEnd;
  let clamped = false;

  if (rawCount > MAX_DOM_ROWS) {
    clamped = true;
    const maxStart = Math.max(0, safeTotal - MAX_DOM_ROWS);
    if (visibleCount >= MAX_DOM_ROWS) {
      // For extreme viewports taller than 60 rows, map scroll progress smoothly so
      // both top (0..60) and bottom (N-60..N) edges are always reachable.
      const progress = maxScrollTop > 0 ? safeScrollTop / maxScrollTop : 0;
      startIndex = Math.max(0, Math.min(maxStart, Math.round(progress * maxStart)));
      endIndex = Math.min(safeTotal, startIndex + MAX_DOM_ROWS);
    } else {
      // Trim excess overscan first while keeping `firstVisible` inside the window.
      startIndex = Math.min(rawStart, firstVisible, maxStart);
      endIndex = Math.min(safeTotal, startIndex + MAX_DOM_ROWS);
      if (firstVisible >= endIndex) {
        startIndex = Math.min(firstVisible, maxStart);
        endIndex = Math.min(safeTotal, startIndex + MAX_DOM_ROWS);
      }
    }
  }

  const rowCount = endIndex - startIndex;

  return {
    startIndex,
    endIndex,
    rowCount,
    totalHeight,
    offsetY: startIndex * safeRowHeight,
    maxScrollTop,
    scrollTop: safeScrollTop,
    clamped,
  };
}

/**
 * Computes the scrollTop needed to position `rowIndex` inside the viewport.
 */
export function computeScrollTopForIndex(
  rowIndex,
  viewportHeight,
  rowHeight = DEFAULT_ROW_HEIGHT,
  totalRows = 0,
  align = 'center',
) {
  const safeTotal = Number.isFinite(totalRows) && totalRows > 0 ? Math.floor(totalRows) : 0;
  const safeRowHeight = Number.isFinite(rowHeight) && rowHeight > 0 ? rowHeight : DEFAULT_ROW_HEIGHT;
  const safeViewport = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 0;
  if (safeTotal === 0) return 0;

  const clampedIndex = Math.max(0, Math.min(safeTotal - 1, Math.floor(rowIndex)));
  const maxScrollTop = Math.max(0, safeTotal * safeRowHeight - safeViewport);
  const rowTop = clampedIndex * safeRowHeight;

  let target;
  if (align === 'start') {
    target = rowTop;
  } else if (align === 'end') {
    target = rowTop + safeRowHeight - safeViewport;
  } else {
    target = rowTop - (safeViewport - safeRowHeight) / 2;
  }

  return Math.max(0, Math.min(maxScrollTop, Math.round(target)));
}

/**
 * Wrap-around match index stepper.
 * Returns -1 when matchCount <= 0.
 */
export function stepMatchIndex(currentIndex, matchCount, direction = 1) {
  if (!Number.isFinite(matchCount) || matchCount <= 0) return -1;
  const total = Math.floor(matchCount);
  const step = direction >= 0 ? 1 : -1;

  if (!Number.isFinite(currentIndex) || currentIndex < 0 || currentIndex >= total) {
    return step > 0 ? 0 : total - 1;
  }
  return (currentIndex + step + total) % total;
}

/**
 * In-memory indexed log store supporting O(K) incremental batch appends,
 * fast level filtering, search match indexing, and wrap-around navigation.
 */
export class LogStore {
  constructor(initialLogs = []) {
    this.logs = [];
    this.totalAppended = 0;
    this.levelMask = [true, true, true, true];
    this.levelCounts = [0, 0, 0, 0];
    this.filteredIndices = [];
    this.compiledQuery = compileSearchQuery('', false);
    this.filterMatchesOnly = false;
    this.matchFilteredPositions = [];
    this.matchFilteredSet = new Set();
    this.activeMatchIndex = -1;
    this.searchVersion = 0;

    if (initialLogs.length > 0) {
      this.appendBatch(initialLogs);
    }
  }

  get totalCount() {
    return this.totalAppended;
  }

  get filteredCount() {
    return this.filteredIndices.length;
  }

  get matchCount() {
    return this.matchFilteredPositions.length;
  }

  get activeMatchFilteredPos() {
    if (this.activeMatchIndex < 0 || this.activeMatchIndex >= this.matchFilteredPositions.length) {
      return -1;
    }
    return this.matchFilteredPositions[this.activeMatchIndex];
  }

  get lastId() {
    return this.logs.length > 0 ? this.logs[this.logs.length - 1].id : 0;
  }

  get lastTs() {
    return this.logs.length > 0 ? this.logs[this.logs.length - 1].ts : Date.UTC(2026, 11, 20, 11, 22, 15, 0);
  }

  getFilteredRecord(filteredPos) {
    if (filteredPos < 0 || filteredPos >= this.filteredIndices.length) return null;
    return this.logs[this.filteredIndices[filteredPos]];
  }

  isLevelEnabled(level) {
    const idx = LEVEL_INDEX[level];
    return idx === undefined ? false : this.levelMask[idx];
  }

  isMatchAtFilteredPos(filteredPos) {
    return this.matchFilteredSet.has(filteredPos);
  }

  getLevelCounts() {
    return {
      DEBUG: this.levelCounts[0],
      INFO: this.levelCounts[1],
      WARN: this.levelCounts[2],
      ERROR: this.levelCounts[3],
    };
  }

  /**
   * Appends a batch of log records incrementally in O(batch.length) time
   * without rebuilding the entire filtered or match index.
   */
  appendBatch(records) {
    if (!records || records.length === 0) {
      return { appended: 0, filteredAppended: 0, matchesAppended: 0 };
    }

    const mask = this.levelMask;
    const counts = this.levelCounts;
    const filtered = this.filteredIndices;
    const matches = this.matchFilteredPositions;
    const matchSet = this.matchFilteredSet;
    const compiled = this.compiledQuery;
    const hasActiveQuery = compiled.active && compiled.valid;
    const onlyMatches = this.filterMatchesOnly && hasActiveQuery;

    let filteredAppended = 0;
    let matchesAppended = 0;

    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const logIdx = this.logs.length;
      this.logs.push(rec);

      const lvlIdx = LEVEL_INDEX[rec.level];
      if (lvlIdx === undefined) continue;
      counts[lvlIdx]++;

      if (!mask[lvlIdx]) continue;

      if (hasActiveQuery) {
        const isMatch = recordMatchesSearch(rec, compiled);
        if (onlyMatches) {
          if (isMatch) {
            const fPos = filtered.length;
            filtered.push(logIdx);
            matches.push(fPos);
            matchSet.add(fPos);
            filteredAppended++;
            matchesAppended++;
          }
        } else {
          const fPos = filtered.length;
          filtered.push(logIdx);
          filteredAppended++;
          if (isMatch) {
            matches.push(fPos);
            matchSet.add(fPos);
            matchesAppended++;
          }
        }
      } else {
        filtered.push(logIdx);
        filteredAppended++;
      }
    }

    this.totalAppended += records.length;
    let pruned = 0;
    if (this.logs.length > MAX_RETAINED_LOGS) {
      pruned = this.logs.length - RETAINED_LOG_TARGET;
      const removed = this.logs.splice(0, pruned);
      for (const rec of removed) {
        const levelIndex = LEVEL_INDEX[rec.level];
        if (levelIndex !== undefined) counts[levelIndex]--;
      }
      this.rebuildFilteredIndex();
    }

    return {
      appended: records.length,
      filteredAppended,
      matchesAppended,
      pruned,
    };
  }

  setLevelEnabled(level, enabled) {
    const idx = LEVEL_INDEX[level];
    if (idx === undefined) return false;
    const next = Boolean(enabled);
    if (this.levelMask[idx] === next) return false;
    this.levelMask[idx] = next;
    this.rebuildFilteredIndex();
    return true;
  }

  toggleLevel(level) {
    const idx = LEVEL_INDEX[level];
    if (idx === undefined) return false;
    this.levelMask[idx] = !this.levelMask[idx];
    this.rebuildFilteredIndex();
    return this.levelMask[idx];
  }

  enableAllLevels() {
    let changed = false;
    for (let i = 0; i < 4; i++) {
      if (!this.levelMask[i]) {
        this.levelMask[i] = true;
        changed = true;
      }
    }
    if (changed) this.rebuildFilteredIndex();
    return changed;
  }

  setFilterMatchesOnly(enabled) {
    const next = Boolean(enabled);
    if (this.filterMatchesOnly === next) return false;
    this.filterMatchesOnly = next;
    this.rebuildFilteredIndex();
    return true;
  }

  setSearch(query, isRegex = false) {
    const prevFilterMode = this.filterMatchesOnly;
    const prevActive = this.compiledQuery.active && this.compiledQuery.valid;
    this.compiledQuery = compileSearchQuery(query, isRegex);
    this.searchVersion++;

    const nextActive = this.compiledQuery.active && this.compiledQuery.valid;
    if (prevFilterMode && (prevActive || nextActive)) {
      this.rebuildFilteredIndex();
    } else {
      this.rebuildMatchIndex();
    }
    return this.compiledQuery;
  }

  rebuildFilteredIndex() {
    const mask = this.levelMask;
    const logs = this.logs;
    const filtered = [];
    const matches = [];
    const matchSet = new Set();
    const compiled = this.compiledQuery;
    const hasActiveQuery = compiled.active && compiled.valid;
    const onlyMatches = this.filterMatchesOnly && hasActiveQuery;

    // Fast path when all levels enabled and not filtering to matches only
    const allLevelsOn = mask[0] && mask[1] && mask[2] && mask[3];

    if (!hasActiveQuery) {
      if (allLevelsOn) {
        filtered.length = logs.length;
        for (let i = 0; i < logs.length; i++) filtered[i] = i;
      } else {
        for (let i = 0; i < logs.length; i++) {
          if (mask[LEVEL_INDEX[logs[i].level]]) filtered.push(i);
        }
      }
    } else if (onlyMatches) {
      for (let i = 0; i < logs.length; i++) {
        const rec = logs[i];
        if (!mask[LEVEL_INDEX[rec.level]]) continue;
        if (recordMatchesSearch(rec, compiled)) {
          const fPos = filtered.length;
          filtered.push(i);
          matches.push(fPos);
          matchSet.add(fPos);
        }
      }
    } else {
      for (let i = 0; i < logs.length; i++) {
        const rec = logs[i];
        if (!mask[LEVEL_INDEX[rec.level]]) continue;
        const fPos = filtered.length;
        filtered.push(i);
        if (recordMatchesSearch(rec, compiled)) {
          matches.push(fPos);
          matchSet.add(fPos);
        }
      }
    }

    this.filteredIndices = filtered;
    this.matchFilteredPositions = matches;
    this.matchFilteredSet = matchSet;
    this.activeMatchIndex = matches.length > 0 ? 0 : -1;
  }

  rebuildMatchIndex() {
    const compiled = this.compiledQuery;
    const matches = [];
    const matchSet = new Set();

    if (compiled.active && compiled.valid) {
      const filtered = this.filteredIndices;
      const logs = this.logs;
      for (let fPos = 0; fPos < filtered.length; fPos++) {
        if (recordMatchesSearch(logs[filtered[fPos]], compiled)) {
          matches.push(fPos);
          matchSet.add(fPos);
        }
      }
    }

    this.matchFilteredPositions = matches;
    this.matchFilteredSet = matchSet;
    this.activeMatchIndex = matches.length > 0 ? 0 : -1;
  }

  nextMatch() {
    const nextIdx = stepMatchIndex(this.activeMatchIndex, this.matchFilteredPositions.length, 1);
    this.activeMatchIndex = nextIdx;
    return nextIdx >= 0
      ? { matchIndex: nextIdx, filteredPos: this.matchFilteredPositions[nextIdx], total: this.matchFilteredPositions.length }
      : { matchIndex: -1, filteredPos: -1, total: 0 };
  }

  prevMatch() {
    const prevIdx = stepMatchIndex(this.activeMatchIndex, this.matchFilteredPositions.length, -1);
    this.activeMatchIndex = prevIdx;
    return prevIdx >= 0
      ? { matchIndex: prevIdx, filteredPos: this.matchFilteredPositions[prevIdx], total: this.matchFilteredPositions.length }
      : { matchIndex: -1, filteredPos: -1, total: 0 };
  }

  jumpToMatch(matchIndex) {
    if (this.matchFilteredPositions.length === 0) {
      this.activeMatchIndex = -1;
      return { matchIndex: -1, filteredPos: -1, total: 0 };
    }
    const total = this.matchFilteredPositions.length;
    const wrapped = ((Math.floor(matchIndex) % total) + total) % total;
    this.activeMatchIndex = wrapped;
    return {
      matchIndex: wrapped,
      filteredPos: this.matchFilteredPositions[wrapped],
      total,
    };
  }
}
