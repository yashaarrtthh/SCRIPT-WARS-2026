import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createLogStreamDomEnv() {
  const elementsById = new Map();
  const consoleErrors = [];
  const intervals = new Map();
  const timeouts = new Map();
  const rafQueue = [];
  let nextTimerId = 1;
  let nowOffsetMs = 0;

  class MockClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    _syncFromAttr(val) {
      this.set = new Set(String(val || '').trim().split(/\s+/).filter(Boolean));
    }
    _syncToAttr() { this.el._attrs.set('class', [...this.set].join(' ')); }
    add(...tokens) { tokens.forEach((t) => t && this.set.add(t)); this._syncToAttr(); }
    remove(...tokens) { tokens.forEach((t) => this.set.delete(t)); this._syncToAttr(); }
    toggle(t, force) {
      const has = this.set.has(t);
      const next = force === undefined ? !has : Boolean(force);
      if (next) this.set.add(t); else this.set.delete(t);
      this._syncToAttr();
      return next;
    }
    contains(t) { return this.set.has(t); }
  }

  class MockNode {
    constructor(nodeType, text = '') {
      this.nodeType = nodeType;
      this.parentNode = null;
      this._text = text;
      this.children = [];
    }
    get textContent() { return this._text; }
    set textContent(v) { this._text = v == null ? '' : String(v); }
    appendChild(child) {
      if (child.nodeType === 11) {
        for (const c of [...child.children]) this.appendChild(c);
        return child;
      }
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
  }

  class MockElement extends MockNode {
    constructor(tagName) {
      super(1);
      this.tagName = tagName.toUpperCase();
      this._attrs = new Map();
      this.dataset = new Proxy({}, {
        get: (_, k) => this._attrs.get(`data-${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}`),
        set: (_, k, v) => {
          this._attrs.set(`data-${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}`, String(v));
          return true;
        },
      });
      this.style = {
        _props: new Map(),
        height: '0px',
        transform: '',
        setProperty: (k, v) => this.style._props.set(k, String(v)),
        getPropertyValue: (k) => this.style._props.get(k) || '',
      };
      this.classList = new MockClassList(this);
      this._listeners = new Map();
      this.value = '';
      this.checked = false;
      this.hidden = false;
      this.disabled = false;
      this.clientHeight = 600;
      this.scrollTop = 0;
    }
    get id() { return this._attrs.get('id') || ''; }
    set id(v) { this.setAttribute('id', v); }
    get className() { return this._attrs.get('class') || ''; }
    set className(v) { this._attrs.set('class', String(v)); this.classList._syncFromAttr(v); }
    get scrollHeight() {
      const spacer = elementsById.get('log-spacer');
      if (this.id === 'log-viewport' && spacer) {
        return parseInt(spacer.style.height, 10) || 0;
      }
      return this.clientHeight;
    }
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this._text + this.children.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this.children = [];
      this._text = v == null ? '' : String(v);
    }
    setAttribute(k, v) {
      const val = String(v);
      this._attrs.set(k, val);
      if (k === 'id') elementsById.set(val, this);
      if (k === 'class') this.classList._syncFromAttr(val);
      if (k === 'hidden') this.hidden = true;
    }
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
    appendChild(child) {
      if (child.nodeType === 11) {
        for (const c of [...child.children]) this.appendChild(c);
        return child;
      }
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    append(...nodes) { for (const n of nodes) this.appendChild(n); }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    replaceChildren(...nodes) {
      for (const c of [...this.children]) this.removeChild(c);
      this._text = '';
      for (const n of nodes) this.appendChild(n);
    }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
    replaceWith(other) {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) {
        other.parentNode = this.parentNode;
        this.parentNode.children[idx] = other;
        this.parentNode = null;
      }
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    dispatchEvent(evt) {
      evt.target = evt.target || this;
      evt.preventDefault = () => { evt.defaultPrevented = true; };
      evt.stopPropagation = () => { evt._stopped = true; };
      const fns = this._listeners.get(evt.type) || [];
      for (const fn of fns) fn.call(this, evt);
    }
    click() { this.dispatchEvent({ type: 'click' }); }
    focus() {}
    select() {}
    blur() {}
    querySelectorAll(selector) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (c.nodeType === 1 && matchesSimple(c, selector)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }

  function matchesSimple(el, selector) {
    const attrOnly = selector.match(/^\[([^=]+)="([^"]+)"\]$/);
    if (attrOnly) return el.getAttribute(attrOnly[1]) === attrOnly[2];
    const classAttr = selector.match(/^\.([a-z0-9_-]+)\[([^=]+)="([^"]+)"\]$/i);
    if (classAttr) {
      return el.classList.contains(classAttr[1]) && el.getAttribute(classAttr[2]) === classAttr[3];
    }
    if (selector.startsWith('.')) return el.classList.contains(selector.slice(1));
    if (selector.startsWith('#')) return el.id === selector.slice(1);
    return el.tagName === selector.toUpperCase();
  }

  const rootDoc = new MockElement('html');
  const bodyEl = new MockElement('body');
  rootDoc.appendChild(bodyEl);

  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  for (const m of html.matchAll(/<([a-z0-9-]+)\b([^>]*)>/gi)) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    const idMatch = attrs.match(/\bid="([^"]+)"/);
    const classMatch = attrs.match(/\bclass="([^"]+)"/);
    const lvlMatch = attrs.match(/\bdata-level="([^"]+)"/);
    if (!idMatch && !lvlMatch) continue;
    const el = new MockElement(tag);
    if (idMatch) el.setAttribute('id', idMatch[1]);
    if (classMatch) el.className = classMatch[1];
    if (lvlMatch) el.setAttribute('data-level', lvlMatch[1]);
    if (/\bhidden\b/.test(attrs)) el.hidden = true;
    bodyEl.appendChild(el);
  }

  const doc = {
    readyState: 'complete',
    documentElement: rootDoc,
    body: bodyEl,
    getElementById: (id) => {
      const el = elementsById.get(id);
      if (!el) return null;
      let cur = el;
      while (cur) {
        if (cur === bodyEl) return el;
        cur = cur.parentNode;
      }
      return null;
    },
    createElement: (tag) => new MockElement(tag),
    createTextNode: (txt) => new MockNode(3, txt),
    createDocumentFragment: () => new MockNode(11),
    querySelectorAll: (sel) => bodyEl.querySelectorAll(sel),
    querySelector: (sel) => bodyEl.querySelector(sel),
    addEventListener: () => {},
  };

  const origPerfNow = performance.now.bind(performance);
  const perfBase = origPerfNow();

  const win = {
    location: { pathname: '/challenge-4/index.html' },
    document: doc,
    addEventListener: () => {},
  };

  const origConsoleError = console.error;
  console.error = (...args) => consoleErrors.push(args.join(' '));

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.HTMLInputElement = MockElement;
  globalThis.HTMLTextAreaElement = MockElement;
  globalThis.HTMLSelectElement = MockElement;
  globalThis.HTMLButtonElement = MockElement;
  globalThis.ResizeObserver = class MockRO { observe() {} disconnect() {} };
  globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
  globalThis.setTimeout = (fn) => { const id = nextTimerId++; timeouts.set(id, fn); return id; };
  globalThis.clearTimeout = (id) => timeouts.delete(id);
  globalThis.setInterval = (fn) => { const id = nextTimerId++; intervals.set(id, fn); return id; };
  globalThis.clearInterval = (id) => intervals.delete(id);
  Object.defineProperty(globalThis, 'performance', {
    value: { now: () => perfBase + nowOffsetMs },
    configurable: true,
    writable: true,
  });

  return {
    doc,
    win,
    consoleErrors,
    advanceMs(ms) {
      nowOffsetMs += ms;
      for (const fn of [...intervals.values()]) fn();
      while (rafQueue.length > 0) {
        const fn = rafQueue.shift();
        fn();
      }
    },
    flushTimeouts() {
      const fns = [...timeouts.values()];
      timeouts.clear();
      fns.forEach((fn) => fn());
      while (rafQueue.length > 0) {
        const fn = rafQueue.shift();
        fn();
      }
    },
    flushRaf() {
      while (rafQueue.length > 0) {
        const fn = rafQueue.shift();
        fn();
      }
    },
    restore() {
      console.error = origConsoleError;
      globalThis.window?.__logStreamApp?.stopStream();
    },
  };
}

test('LogStream 50K DOM Integration: 50K rows, 25/s stream, search/filter/nav, and <= 60 .log-row invariant', async () => {
  const env = createLogStreamDomEnv();
  try {
    await import(`./app.js?domtest=${Date.now()}`);
    const app = env.win.__logStreamApp;

    const assertDomInvariant = (label) => {
      const count = env.doc.querySelectorAll('.log-row').length;
      assert.ok(count > 0 && count <= 60, `${label}: expected 1..60 .log-row nodes, got ${count}`);
    };

    assert.equal(env.consoleErrors.length, 0, 'Expected zero console errors on boot');
    assert.equal(env.doc.getElementById('metric-total').textContent, '50,000');
    assertDomInvariant('initial boot');

    // Extreme 5000px viewport resize MUST still hold <= 60 .log-row nodes
    env.doc.getElementById('log-viewport').clientHeight = 5000;
    app.renderFrame();
    assert.equal(env.doc.querySelectorAll('.log-row').length, 60);
    assert.equal(env.doc.getElementById('metric-dom').textContent, '60 / 60 .log-row');

    // Restore normal 600px viewport
    env.doc.getElementById('log-viewport').clientHeight = 600;
    app.renderFrame();
    assertDomInvariant('normal viewport');

    // Live 25 logs/sec streaming: advance 2000ms (20 ticks of 100ms) -> ~50 new logs
    for (let i = 0; i < 20; i += 1) {
      env.advanceMs(100);
    }
    const totalAfterStream = Number(env.doc.getElementById('metric-total').textContent.replace(/,/g, ''));
    assert.ok(totalAfterStream >= 50049 && totalAfterStream <= 50050, `expected ~50050, got ${totalAfterStream}`);
    assertDomInvariant('after 2s live stream (~50 logs)');

    // Search & highlighting (using safe DOM <mark> nodes)
    const searchInput = env.doc.getElementById('search-input');
    searchInput.value = 'ETIMEDOUT';
    searchInput.dispatchEvent({ type: 'input' });
    env.flushTimeouts();
    assert.ok(!env.doc.getElementById('btn-next-match').disabled);
    assertDomInvariant('after search');

    // Next / Prev match navigation jumps directly to matching row & renders <mark>
    env.doc.getElementById('btn-next-match').click();
    assertDomInvariant('after next match');
    const marks = env.doc.querySelectorAll('.log-mark');
    assert.ok(marks.length > 0, 'Expected <mark class="log-mark"> elements for visible matches');
    assert.equal(marks[0].textContent, 'ETIMEDOUT');

    env.doc.getElementById('btn-prev-match').click();
    assertDomInvariant('after prev match');

    // Invalid regex handled gracefully without console error or throw
    env.doc.getElementById('regex-toggle').click();
    searchInput.value = '[unclosed';
    searchInput.dispatchEvent({ type: 'input' });
    env.flushTimeouts();
    assert.equal(env.doc.getElementById('search-error').hidden, false);
    assert.equal(env.doc.getElementById('btn-next-match').disabled, true);

    // Clear search and toggle level filter
    env.doc.getElementById('btn-reset-filters').click();
    env.doc.querySelector('.ls-level-pill[data-level="DEBUG"]').click();
    assertDomInvariant('after level filter toggle');

    // Auto-scroll pause on scroll-up & resume via Jump Bottom
    const vp = env.doc.getElementById('log-viewport');
    vp.scrollTop = 100;
    vp.dispatchEvent({ type: 'scroll' });
    env.flushRaf();
    assert.equal(app.autoScroll, false);
    env.doc.getElementById('btn-jump-bottom').click();
    env.flushRaf();
    assert.equal(app.autoScroll, true);

    // Verify zero innerHTML usage anywhere in challenge-4/app.js code
    const appSrc = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.equal(/\binnerHTML\b/.test(appSrc), false);
    assert.equal(env.consoleErrors.length, 0);
  } finally {
    env.restore();
  }
});
