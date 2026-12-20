import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');

function createPortalBus() {
  const channels = new Set();
  return class SharedBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      this.closed = false;
      channels.add(this);
    }
    postMessage(data) {
      if (this.closed) return;
      const cloned = JSON.parse(JSON.stringify(data));
      for (const ch of [...channels]) {
        if (ch !== this && !ch.closed && ch.name === this.name && typeof ch.onmessage === 'function') {
          ch.onmessage({ data: cloned });
        }
      }
    }
    close() {
      this.closed = true;
      channels.delete(this);
    }
  };
}

function mountPortalWindow({ BusClass, rafQueue, screenX, screenY, search = '', pathname = '/challenge-3/index.html' }) {
  const elementsById = new Map();
  const consoleErrors = [];
  const intervals = new Map();
  const winListeners = new Map();
  let nextId = 1;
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
      this.style = { _props: new Map(), setProperty: (k, v) => this.style._props.set(k, String(v)) };
      this.classList = new MockClassList(this);
      this._listeners = new Map();
      this._text = '';
      this.value = '';
      this.checked = false;
      this.hidden = false;
      this.disabled = false;
      this.width = 640;
      this.height = 420;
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
    }
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
    append(...nodes) { for (const n of nodes) this.appendChild(n); }
    prepend(...nodes) {
      for (let i = nodes.length - 1; i >= 0; i -= 1) {
        nodes[i].parentNode = this;
        this.children.unshift(nodes[i]);
      }
    }
    get lastElementChild() { return this.children[this.children.length - 1] || null; }
    querySelector(sel) {
      const walk = (n) => {
        for (const c of n.children) {
          if (sel.startsWith('.') && c.classList.contains(sel.slice(1))) return c;
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      };
      return walk(this);
    }
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; }
    replaceChildren(...nodes) { for (const c of [...this.children]) this.removeChild(c); this._text = ''; for (const n of nodes) this.appendChild(n); }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
    replaceWith(other) {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) { other.parentNode = this.parentNode; this.parentNode.children[idx] = other; this.parentNode = null; }
    }
    addEventListener(type, fn) { if (!this._listeners.has(type)) this._listeners.set(type, []); this._listeners.get(type).push(fn); }
    dispatchEvent(evt) { evt.target = evt.target || this; evt.preventDefault = () => {}; for (const fn of this._listeners.get(evt.type) || []) fn.call(this, evt); }
    click() { this.dispatchEvent({ type: 'click' }); }
    getBoundingClientRect() { return { left: 0, top: 60, width: 640, height: 420 }; }
    getContext() {
      const noop = () => {};
      const base = {
        createLinearGradient: () => ({ addColorStop: noop }),
        createRadialGradient: () => ({ addColorStop: noop }),
        measureText: (t) => ({ width: String(t || '').length * 7 }),
      };
      return new Proxy(base, {
        get(target, prop) {
          if (prop in target) return target[prop];
          return noop;
        },
        set(target, prop, val) {
          target[prop] = val;
          return true;
        },
      });
    }
  }

  const rootDoc = new MockElement('html');
  const bodyEl = new MockElement('body');
  rootDoc.appendChild(bodyEl);
  for (const m of HTML.matchAll(/<([a-z0-9-]+)\b([^>]*)>/gi)) {
    const attrs = m[2];
    const idMatch = attrs.match(/\bid="([^"]+)"/);
    if (!idMatch) continue;
    const el = new MockElement(m[1]);
    el.setAttribute('id', idMatch[1]);
    if (/\bhidden\b/.test(attrs)) el.hidden = true;
    bodyEl.appendChild(el);
  }

  const doc = {
    documentElement: rootDoc,
    body: bodyEl,
    getElementById: (id) => elementsById.get(id) || null,
    createElement: (t) => new MockElement(t),
  };

  const win = {
    location: { pathname, search, href: `http://localhost:8000${pathname}${search}` },
    screenX,
    screenY,
    innerWidth: 640,
    innerHeight: 480,
    outerWidth: 640,
    outerHeight: 540,
    devicePixelRatio: 1,
    document: doc,
    setInterval: (fn) => { const id = nextId++; intervals.set(id, fn); return id; },
    clearInterval: (id) => intervals.delete(id),
    addEventListener: (t, fn) => { if (!winListeners.has(t)) winListeners.set(t, []); winListeners.get(t).push(fn); },
    open: () => null,
  };

  const origConsoleError = console.error;
  console.error = (...args) => consoleErrors.push(args.join(' '));

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.BroadcastChannel = BusClass;
  globalThis.ResizeObserver = class { observe() {} };
  globalThis.requestAnimationFrame = (fn) => { const id = nextId++; rafQueue.push({ id, fn }); return id; };
  globalThis.cancelAnimationFrame = (id) => {
    const idx = rafQueue.findIndex((r) => r.id === id);
    if (idx >= 0) rafQueue.splice(idx, 1);
  };
  Object.defineProperty(globalThis, 'performance', {
    value: { now: () => nowMs },
    configurable: true,
    writable: true,
  });

  return {
    doc,
    win,
    consoleErrors,
    stepFrame(dtMs = 16) {
      nowMs += dtMs;
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const item of batch) item.fn(nowMs);
    },
    firePageHide() {
      for (const fn of winListeners.get('pagehide') || []) fn();
    },
    restore() {
      console.error = origConsoleError;
    },
  };
}

test('PortalTab DOM Integration: two live app.js instances discover, hand off ball via BroadcastChannel, and detect BYE', async () => {
  const BusClass = createPortalBus();
  const rafQueue = [];

  const leftWin = mountPortalWindow({ BusClass, rafQueue, screenX: 0, screenY: 100, search: '' });
  await import(`./app.js?winA=${Date.now()}`);

  const rightWin = mountPortalWindow({ BusClass, rafQueue, screenX: 660, screenY: 100, search: '?partner=1' });
  await import(`./app.js?winB=${Date.now()}`);

  try {
    // Both windows discovered each other over BroadcastChannel
    assert.equal(leftWin.consoleErrors.length, 0);
    assert.equal(rightWin.consoleErrors.length, 0);
    assert.equal(leftWin.doc.getElementById('pt-peer-count').textContent, '2 windows');
    assert.equal(rightWin.doc.getElementById('pt-peer-count').textContent, '2 windows');
    assert.equal(leftWin.doc.getElementById('pt-role-badge').textContent, 'LEFT');
    assert.equal(rightWin.doc.getElementById('pt-role-badge').textContent, 'RIGHT');
    assert.equal(leftWin.doc.getElementById('pt-owner-summary').textContent, 'In this window');
    assert.equal(rightWin.doc.getElementById('pt-owner-summary').textContent, 'In the partner window');

    // Trigger "Send Through Portal" on left window -> steps until ball crosses right edge and ACK completes
    leftWin.doc.getElementById('btn-send-portal').click();
    for (let i = 0; i < 60; i += 1) {
      leftWin.stepFrame(16);
      if (rightWin.doc.getElementById('pt-owner-summary').textContent === 'In this window') break;
    }

    assert.equal(leftWin.doc.getElementById('pt-owner-summary').textContent, 'In the partner window');
    assert.equal(rightWin.doc.getElementById('pt-owner-summary').textContent, 'In this window');

    // Verify transfer count incremented cleanly on both windows
    assert.equal(leftWin.doc.getElementById('kv-transfers').textContent, '1 sent · 0 received');
    assert.equal(rightWin.doc.getElementById('kv-transfers').textContent, '0 sent · 1 received');

    // Close right window while it owns the ball -> left window detects disconnect & shows recovery overlay
    rightWin.firePageHide();
    assert.equal(leftWin.doc.getElementById('pt-peer-count').textContent, '1 window');
    assert.equal(leftWin.doc.getElementById('pt-recovery-overlay').hidden, false);

    // Click Recall Ball on left window -> regains local ownership and hides overlay
    leftWin.doc.getElementById('btn-overlay-recall').click();
    assert.equal(leftWin.doc.getElementById('pt-recovery-overlay').hidden, true);
    assert.equal(leftWin.doc.getElementById('pt-owner-summary').textContent, 'In this window');
    assert.equal(leftWin.consoleErrors.length, 0);
  } finally {
    leftWin.firePageHide();
    rightWin.firePageHide();
    leftWin.restore();
    rightWin.restore();
  }
});
