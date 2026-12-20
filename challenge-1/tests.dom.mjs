import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

function createCadenceDomEnv() {
  const elementsById = new Map();
  const storageMap = new Map();
  const consoleErrors = [];
  let nowMs = 1000;

  class MockClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    _syncFromAttr(val) { this.set = new Set(String(val || '').trim().split(/\s+/).filter(Boolean)); }
    _syncToAttr() { this.el._attrs.set('class', [...this.set].join(' ')); }
    add(...t) { t.forEach((x) => x && this.set.add(x)); this._syncToAttr(); }
    remove(...t) { t.forEach((x) => this.set.delete(x)); this._syncToAttr(); }
    toggle(x, force) {
      const next = force === undefined ? !this.set.has(x) : Boolean(force);
      if (next) this.set.add(x); else this.set.delete(x);
      this._syncToAttr();
      return next;
    }
    contains(x) { return this.set.has(x); }
  }

  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      this._attrs = new Map();
      this.children = [];
      this.parentNode = null;
      this.dataset = new Proxy({}, {
        get: (_, k) => this._attrs.get(`data-${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}`),
        set: (_, k, v) => { this._attrs.set(`data-${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}`, String(v)); return true; },
      });
      this.style = { _props: new Map(), setProperty: (k, v) => this.style._props.set(k, String(v)), width: '' };
      this.classList = new MockClassList(this);
      this._listeners = new Map();
      this._text = '';
      this._value = '';
      this.hidden = false;
      this.disabled = false;
      this.width = 640;
      this.height = 240;
      this.selectionStart = 0;
      this.selectionEnd = 0;
    }
    get value() { return this._value; }
    set value(v) {
      this._value = v == null ? '' : String(v);
      if (this._value.length < this.selectionStart) {
        this.selectionStart = this.selectionEnd = this._value.length;
      }
    }
    get id() { return this._attrs.get('id') || ''; }
    set id(v) { this.setAttribute('id', v); }
    get className() { return this._attrs.get('class') || ''; }
    set className(v) { this._attrs.set('class', String(v)); this.classList._syncFromAttr(v); }
    get textContent() { return this.children.length ? this._text + this.children.map((c) => c.textContent).join('') : this._text; }
    set textContent(v) { this.children = []; this._text = v == null ? '' : String(v); }
    setAttribute(k, v) {
      this._attrs.set(k, String(v));
      if (k === 'id') elementsById.set(String(v), this);
      if (k === 'hidden') this.hidden = true;
      if (k === 'value') this.value = String(v);
    }
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
    appendChild(c) {
      if (c && c.nodeType === 11) {
        for (const child of [...c.children]) this.appendChild(child);
        return c;
      }
      c.parentNode = this;
      this.children.push(c);
      return c;
    }
    append(...nodes) { for (const n of nodes) this.appendChild(n); }
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; }
    replaceChildren(...nodes) { for (const c of [...this.children]) this.removeChild(c); this._text = ''; for (const n of nodes) this.appendChild(n); }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
    replaceWith(other) {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) { other.parentNode = this.parentNode; this.parentNode.children[idx] = other; this.parentNode = null; }
    }
    addEventListener(type, fn) { if (!this._listeners.has(type)) this._listeners.set(type, []); this._listeners.get(type).push(fn); }
    dispatchEvent(evt) {
      evt.target = evt.target || this;
      evt.preventDefault = () => { evt.defaultPrevented = true; };
      evt.stopPropagation = () => {};
      for (const fn of this._listeners.get(evt.type) || []) fn.call(this, evt);
      return evt;
    }
    click() { this.dispatchEvent({ type: 'click' }); }
    focus() {}
    select() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: 640, height: 240 }; }
    getContext() {
      const noop = () => {};
      return new Proxy(
        { measureText: (t) => ({ width: String(t || '').length * 7 }) },
        { get: (t, p) => (p in t ? t[p] : noop), set: (t, p, v) => { t[p] = v; return true; } },
      );
    }
    querySelectorAll() { return []; }
  }

  const rootDoc = new MockElement('html');
  const bodyEl = new MockElement('body');
  rootDoc.appendChild(bodyEl);

  for (const m of HTML.matchAll(/<([a-z0-9-]+)\b([^>]*)>/gi)) {
    const attrs = m[2];
    const idMatch = attrs.match(/\bid="([^"]+)"/);
    const dataPass = attrs.match(/\bdata-passphrase="([^"]+)"/);
    const dataThresh = attrs.match(/\bdata-threshold="([^"]+)"/);
    const dataChart = attrs.match(/\bdata-chart-mode="([^"]+)"/);
    if (!idMatch && !dataPass && !dataThresh && !dataChart) continue;
    const el = new MockElement(m[1]);
    if (idMatch) el.setAttribute('id', idMatch[1]);
    if (dataPass) el.setAttribute('data-passphrase', dataPass[1]);
    if (dataThresh) el.setAttribute('data-threshold', dataThresh[1]);
    if (dataChart) el.setAttribute('data-chart-mode', dataChart[1]);
    if (/\bhidden\b/.test(attrs)) el.hidden = true;
    const valMatch = attrs.match(/\bvalue="([^"]*)"/);
    if (valMatch) el.value = valMatch[1];
    bodyEl.appendChild(el);
  }

  const doc = {
    documentElement: rootDoc,
    body: bodyEl,
    getElementById: (id) => elementsById.get(id) || null,
    createElement: (t) => new MockElement(t),
    createDocumentFragment: () => {
      const frag = new MockElement('fragment');
      frag.nodeType = 11;
      return frag;
    },
    querySelectorAll: (sel) => {
      const m = sel.match(/^\[([^\]]+)\]$/);
      if (!m) return [];
      return bodyEl.children.filter((c) => c._attrs.has(m[1]));
    },
  };

  const win = {
    location: { pathname: '/challenge-1/index.html' },
    devicePixelRatio: 1,
    document: doc,
    addEventListener: () => {},
  };

  const origConsoleError = console.error;
  console.error = (...args) => consoleErrors.push(args.join(' '));

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
  globalThis.ResizeObserver = class { observe() {} };
  globalThis.setTimeout = (fn) => { return 1; };
  globalThis.clearTimeout = () => {};
  Object.defineProperty(globalThis, 'performance', {
    value: { now: () => nowMs },
    configurable: true,
    writable: true,
  });

  function typePhrase(phrase, dwellMs = 80, flightMs = 130) {
    const inp = doc.getElementById('timing-input');
    for (const ch of phrase) {
      inp.dispatchEvent({ type: 'keydown', key: ch, repeat: false });
      inp.value += ch;
      inp.selectionStart = inp.selectionEnd = inp.value.length;
      inp.dispatchEvent({ type: 'input' });
      nowMs += dwellMs;
      inp.dispatchEvent({ type: 'keyup', key: ch, repeat: false });
      nowMs += flightMs - dwellMs;
    }
  }

  return {
    doc,
    storageMap,
    consoleErrors,
    advanceMs(ms) { nowMs += ms; },
    typePhrase,
    restore() { console.error = origConsoleError; },
  };
}

test('CadenceLock DOM Integration: guards, backspace sync, 3-sample enrollment, verification & tolerance', async () => {
  const env = createCadenceDomEnv();
  try {
    await import(`./app.js?domtest=${Date.now()}`);
    const inp = env.doc.getElementById('timing-input');

    assert.equal(env.consoleErrors.length, 0);
    assert.match(env.doc.getElementById('mode-badge').textContent, /SAMPLE 1 OF 3/);

    // 1. Paste & Drop blocking
    const pasteEvt = inp.dispatchEvent({ type: 'paste' });
    assert.equal(pasteEvt.defaultPrevented, true);
    assert.equal(env.doc.getElementById('diag-paste').textContent, '1');

    const dropEvt = inp.dispatchEvent({ type: 'drop' });
    assert.equal(dropEvt.defaultPrevented, true);
    assert.equal(env.doc.getElementById('diag-drop').textContent, '1');

    // 2. Repeat-key rejection & Backspace sync
    inp.dispatchEvent({ type: 'keydown', key: 'a', repeat: false });
    inp.value = 'a';
    inp.selectionStart = inp.selectionEnd = 1;
    inp.dispatchEvent({ type: 'input' });
    env.advanceMs(50);
    inp.dispatchEvent({ type: 'keydown', key: 'a', repeat: true }); // repeated!
    assert.equal(env.doc.getElementById('diag-repeat').textContent, '1');
    inp.dispatchEvent({ type: 'keyup', key: 'a', repeat: false });

    // Backspace removes 'a' cleanly and keeps buffer synced
    inp.dispatchEvent({ type: 'keydown', key: 'Backspace', repeat: false });
    inp.value = '';
    inp.selectionStart = inp.selectionEnd = 0;
    inp.dispatchEvent({ type: 'input' });
    assert.equal(env.doc.getElementById('diag-backspace').textContent, '1');
    assert.equal(env.doc.getElementById('live-sync').textContent, '0 / 0');

    // 3. Complete 3 enrollment attempts
    const phrase = 'script wars 2026';
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      env.typePhrase(phrase, 80 + attempt * 2, 130 + attempt * 3);
      if (attempt === 1) {
        assert.notEqual(
          env.doc.getElementById('rhythm-wave-path').getAttribute('d'),
          'M0 94 C120 94 130 72 250 88 S380 116 500 91 S640 68 750 90 S890 110 1000 82'
        );
        assert.match(env.doc.getElementById('wave-state').textContent, /HEARD/);
      }
      env.doc.getElementById('btn-submit').click();
    }

    assert.match(env.doc.getElementById('mode-badge').textContent, /READY TO VERIFY/);
    assert.ok(env.storageMap.has('sw2026:cadencelock:v1'));

    // 4. Verify matching attempt -> ACCESS GRANTED
    env.typePhrase(phrase, 82, 133);
    env.doc.getElementById('btn-submit').click();
    assert.equal(env.doc.getElementById('verdict-badge').textContent, 'ACCESS GRANTED');

    // 5. Slider re-evaluates latest attempt live (clamped to MAX_THRESHOLD 98%); impostor timing -> ACCESS DENIED
    const slider = env.doc.getElementById('threshold-slider');
    slider.value = '98';
    slider.dispatchEvent({ type: 'input' });
    assert.equal(env.doc.getElementById('threshold-display').textContent, '98%');

    slider.value = '75';
    slider.dispatchEvent({ type: 'input' });

    env.typePhrase(phrase, 260, 420);
    env.doc.getElementById('btn-submit').click();
    assert.equal(env.doc.getElementById('verdict-badge').textContent, 'ACCESS DENIED');

    assert.equal(env.consoleErrors.length, 0);
  } finally {
    env.restore();
  }
});
