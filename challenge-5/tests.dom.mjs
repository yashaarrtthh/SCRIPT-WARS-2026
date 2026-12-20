import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Lightweight zero-dependency DOM + SVG + Event + localStorage harness
 * that parses challenge-5/index.html and boots challenge-5/app.js directly.
 */
function createDomEnv(pathname = '/challenge-5/index.html') {
  const elementsById = new Map();
  const storageMap = new Map();
  const consoleErrors = [];
  const intervals = new Map();
  const timeouts = new Map();
  let nextTimerId = 1;

  class MockClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    _syncFromAttr(val) {
      this.set = new Set(String(val || '').trim().split(/\s+/).filter(Boolean));
    }
    _syncToAttr() {
      this.el._attrs.set('class', [...this.set].join(' '));
    }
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

  class MockElement {
    constructor(tagName, ns = null) {
      this.tagName = tagName.toUpperCase();
      this.namespaceURI = ns;
      this.children = [];
      this.parentNode = null;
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
        setProperty: (k, v) => this.style._props.set(k, String(v)),
        getPropertyValue: (k) => this.style._props.get(k) || '',
      };
      this.classList = new MockClassList(this);
      this._listeners = new Map();
      this._text = '';
      this._innerHTML = '';
      this.value = '';
      this.readOnly = false;
      this.hidden = false;
      this.disabled = false;
      this.draggable = false;
      this.type = '';
      this.maxLength = 524288;
      this.clientWidth = this.tagName === 'DIV' ? 1400 : 120;
      this.clientHeight = this.tagName === 'DIV' ? 900 : 40;
      this.scrollLeft = 0;
      this.scrollTop = 0;
      this.files = [];
    }
    get id() { return this._attrs.get('id') || ''; }
    set id(v) { this.setAttribute('id', v); }
    get className() { return this._attrs.get('class') || ''; }
    set className(v) { this._attrs.set('class', String(v)); this.classList._syncFromAttr(v); }
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this._text + this.children.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this.children = [];
      this._text = v == null ? '' : String(v);
    }
    set innerHTML(v) { this._innerHTML = String(v); this.children = []; }
    get innerHTML() { return this._innerHTML; }
    setAttribute(k, v) {
      const val = String(v);
      this._attrs.set(k, val);
      if (k === 'id') elementsById.set(val, this);
      if (k === 'class') this.classList._syncFromAttr(val);
      if (k === 'value') this.value = val;
      if (k === 'hidden') this.hidden = true;
    }
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
    appendChild(child) {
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
      evt.currentTarget = this;
      evt.stopPropagation = () => { evt._stopped = true; };
      evt.preventDefault = () => { evt.defaultPrevented = true; };
      let cur = this;
      while (cur && !evt._stopped) {
        const fns = cur._listeners.get(evt.type) || [];
        for (const fn of fns) fn.call(cur, evt);
        cur = cur.parentNode;
      }
      return !evt.defaultPrevented;
    }
    click() { this.dispatchEvent({ type: 'click', button: 0 }); }
    focus() {}
    select() {}
    scrollTo() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; }
    closest(selector) {
      const classes = selector.split(',').map((s) => s.trim().replace(/^\./, ''));
      let cur = this;
      while (cur) {
        if (classes.some((c) => cur.classList?.contains(c))) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children) {
          if (matchesSimple(c, selector)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }

  function matchesSimple(el, selector) {
    if (selector.startsWith('.')) return el.classList.contains(selector.slice(1));
    if (selector.startsWith('#')) return el.id === selector.slice(1);
    const attrMatch = selector.match(/^\[([^=]+)="([^"]+)"\]$/);
    if (attrMatch) return el.getAttribute(attrMatch[1]) === attrMatch[2];
    return el.tagName === selector.toUpperCase();
  }

  const rootDoc = new MockElement('html');
  const bodyEl = new MockElement('body');
  rootDoc.appendChild(bodyEl);

  // Parse IDs and key elements from challenge-5/index.html
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  for (const m of html.matchAll(/<([a-z0-9-]+)\b([^>]*)>/gi)) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    const idMatch = attrs.match(/\bid="([^"]+)"/);
    if (!idMatch) continue;
    const el = new MockElement(tag);
    el.setAttribute('id', idMatch[1]);
    if (/\bhidden\b/.test(attrs)) el.hidden = true;
    const valMatch = attrs.match(/\bvalue="([^"]*)"/);
    if (valMatch) el.value = valMatch[1];
    bodyEl.appendChild(el);
  }

  const doc = {
    documentElement: rootDoc,
    body: bodyEl,
    activeElement: bodyEl,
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
    createElementNS: (ns, tag) => new MockElement(tag, ns),
    querySelectorAll: (sel) => bodyEl.querySelectorAll(sel),
    querySelector: (sel) => bodyEl.querySelector(sel),
  };

  const windowListeners = new Map();
  const win = {
    location: { pathname },
    document: doc,
    setTimeout: (fn) => {
      const id = nextTimerId++;
      timeouts.set(id, fn);
      return id;
    },
    clearTimeout: (id) => timeouts.delete(id),
    setInterval: (fn) => {
      const id = nextTimerId++;
      intervals.set(id, fn);
      return id;
    },
    clearInterval: (id) => intervals.delete(id),
    addEventListener: (type, fn) => {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    confirm: () => true,
  };

  const ls = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };

  const origConsoleError = console.error;
  console.error = (...args) => consoleErrors.push(args.join(' '));

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.localStorage = ls;
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: async () => {} } },
    configurable: true,
    writable: true,
  });
  globalThis.URL = { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} };
  globalThis.Blob = class MockBlob {};

  return {
    doc,
    win,
    ls,
    storageMap,
    consoleErrors,
    intervals,
    timeouts,
    flushIntervals: () => { for (const fn of [...intervals.values()]) fn(); },
    flushTimeouts: () => {
      const fns = [...timeouts.values()];
      timeouts.clear();
      fns.forEach((fn) => fn());
    },
    restore: () => { console.error = origConsoleError; },
  };
}

test('GateCraft DOM Integration: boots cleanly, runs SR-Latch, wires/deletes nodes, validates JSON, and persists', async () => {
  const env = createDomEnv('/challenge-5/index.html');
  try {
    await import(`./app.js?domtest=${Date.now()}`);

    assert.equal(env.consoleErrors.length, 0, 'Expected zero console.error calls on boot');
    assert.equal(env.doc.getElementById('gc-circuit-name').textContent, 'Half Adder');
    assert.equal(env.doc.querySelectorAll('.gc-node').length, 6);
    assert.equal(env.doc.querySelectorAll('.gc-wire-group').length, 6);
    assert.equal(env.doc.getElementById('gc-guide-add').classList.contains('is-current'), true);

    // The quick-start guide follows real component, connection, and simulation actions.
    env.doc.querySelector('[data-type="NOT"]').click();
    assert.equal(env.doc.getElementById('gc-guide-connect').classList.contains('is-current'), true);
    const guideNodes = env.doc.querySelectorAll('.gc-node');
    const guideNot = guideNodes[guideNodes.length - 1];
    env.doc.querySelector('[data-type="OUTPUT"]').click();
    const guideLed = env.doc.querySelectorAll('.gc-node').at(-1);
    guideNot.querySelector('[data-dir="output"]').dispatchEvent({ type: 'pointerdown', button: 0 });
    guideLed.querySelector('[data-dir="input"]').dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(env.doc.getElementById('gc-guide-run').classList.contains('is-current'), true);
    assert.match(env.doc.getElementById('gc-guide-feedback').textContent, /flip an input/i);

    const extraNotBtn = env.doc.querySelector('[data-type="NOT"]');
    extraNotBtn.click();
    const notNodes = env.doc.querySelectorAll('.gc-node').filter((node) => node.dataset.type === 'NOT');
    notNodes[0].querySelector('[data-dir="output"]').dispatchEvent({ type: 'pointerdown', button: 0 });
    notNodes[1].querySelector('[data-dir="output"]').dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.match(env.doc.getElementById('gc-guide-feedback').textContent, /will not work/i);
    notNodes[1].querySelector('.gc-node__delete').click();

    env.doc.getElementById('btn-step').click();
    assert.equal(env.doc.getElementById('gc-guide-feedback').textContent, 'Your circuit is live. Keep experimenting with the switches.');
    guideNot.querySelector('.gc-node__delete').click();
    guideLed.querySelector('.gc-node__delete').click();

    // 1. Switch to SR-Latch preset and verify Set / Hold / Reset / Invalid through UI controls
    const presetSelect = env.doc.getElementById('preset-select');
    presetSelect.value = 'sr-latch';
    presetSelect.dispatchEvent({ type: 'change' });
    assert.equal(env.doc.getElementById('gc-circuit-name').textContent, 'SR-Latch (NOR)');

    const findNodeCard = (id) => env.doc.querySelector(`[data-node-id="${id}"]`);
    const findLedVal = (id) => findNodeCard(id).querySelector('.gc-led__state').textContent;
    const toggleInputBtn = (id) => findNodeCard(id).querySelector('.gc-toggle').click();
    const stepBtn = env.doc.getElementById('btn-step');
    const stepN = (n) => { for (let i = 0; i < n; i += 1) stepBtn.click(); };

    // Set S=1, R=0 -> Q=1, Q̄=0
    toggleInputBtn('sr-s');
    stepN(6);
    assert.equal(findLedVal('sr-q'), '1');
    assert.equal(findLedVal('sr-qb'), '0');

    // Hold S=0, R=0 -> retains Q=1, Q̄=0
    toggleInputBtn('sr-s');
    stepN(6);
    assert.equal(findLedVal('sr-q'), '1');
    assert.equal(findLedVal('sr-qb'), '0');

    // Reset S=0, R=1 -> Q=0, Q̄=1
    toggleInputBtn('sr-r');
    stepN(6);
    assert.equal(findLedVal('sr-q'), '0');
    assert.equal(findLedVal('sr-qb'), '1');

    // Forbidden S=1, R=1 -> Q=0, Q̄=0
    toggleInputBtn('sr-s');
    stepN(6);
    assert.equal(findLedVal('sr-q'), '0');
    assert.equal(findLedVal('sr-qb'), '0');

    // 2. Play/Pause clock advances ticks via interval
    const beforeTicks = Number(env.doc.getElementById('stat-tick').textContent);
    env.doc.getElementById('btn-play').click();
    assert.equal(env.intervals.size, 1);
    env.flushIntervals();
    env.flushIntervals();
    assert.equal(Number(env.doc.getElementById('stat-tick').textContent), beforeTicks + 2);
    env.doc.getElementById('btn-play').click();
    assert.equal(env.intervals.size, 0);

    // 3. Add a node from palette, wire it via pin click, and delete node verifying wire cleanup
    const prevNodes = env.doc.querySelectorAll('.gc-node').length;
    const notBtn = env.doc.querySelector('[data-type="NOT"]');
    notBtn.click();
    assert.equal(env.doc.querySelectorAll('.gc-node').length, prevNodes + 1);

    const nodesNow = env.doc.querySelectorAll('.gc-node');
    const newNotCard = nodesNow[nodesNow.length - 1];
    const notOutPin = newNotCard.querySelector('[data-dir="output"]');

    const prevWires = env.doc.querySelectorAll('.gc-wire-group').length;
    // Wire new NOT output -> newly added OUTPUT LED
    env.doc.querySelector('[data-type="OUTPUT"]').click();
    const allNodes = env.doc.querySelectorAll('.gc-node');
    const newLedCard = allNodes[allNodes.length - 1];
    const ledInPin = newLedCard.querySelector('[data-dir="input"]');

    notOutPin.dispatchEvent({ type: 'pointerdown', button: 0 });
    ledInPin.dispatchEvent({ type: 'pointerdown', button: 0 });
    assert.equal(env.doc.querySelectorAll('.gc-wire-group').length, prevWires + 1);

    // Deleting the NOT node must also remove the newly attached wire
    newNotCard.querySelector('.gc-node__delete').click();
    assert.equal(env.doc.querySelectorAll('.gc-wire-group').length, prevWires);

    // 4. JSON Modal: reject malformed JSON without destroying circuit, accept valid JSON
    env.doc.getElementById('btn-json').click();
    assert.equal(env.doc.getElementById('json-modal').hidden, false);
    const exportedJson = env.doc.getElementById('json-textarea').value;

    env.doc.getElementById('tab-import').click();
    env.doc.getElementById('json-textarea').value = '{"bad": true}';
    env.doc.getElementById('btn-json-apply').click();
    assert.equal(env.doc.getElementById('json-errors').hidden, false);
    assert.equal(env.doc.getElementById('gc-circuit-name').textContent, 'SR-Latch (NOR)');

    env.doc.getElementById('json-textarea').value = exportedJson;
    env.doc.getElementById('btn-json-apply').click();
    assert.equal(env.doc.getElementById('json-modal').hidden, true);

    // 6. The simple AND starter updates its LED immediately when switches change.
    presetSelect.value = 'and-logic';
    presetSelect.dispatchEvent({ type: 'change' });
    toggleInputBtn('and-a');
    toggleInputBtn('and-b');
    assert.equal(findLedVal('and-out'), '1');

    // 5. Persistence saved to localStorage
    env.flushTimeouts();
    assert.ok(env.storageMap.has('gatecraft.v1.circuit'));
    assert.equal(env.consoleErrors.length, 0);
  } finally {
    env.restore();
  }
});

test('GateCraft Standalone Mode: runs outside /challenge-5/ path with zero console errors', async () => {
  const env = createDomEnv('/index.html');
  try {
    await import(`./app.js?standalone=${Date.now()}`);
    assert.equal(env.consoleErrors.length, 0);
    assert.equal(env.doc.documentElement.style.getPropertyValue('--nav-height'), '0px');
    assert.equal(env.doc.getElementById('sw-nav'), null);
    assert.equal(env.doc.querySelectorAll('.gc-node').length, 6);
  } finally {
    env.restore();
  }
});
