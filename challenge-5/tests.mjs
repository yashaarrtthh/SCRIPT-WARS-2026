import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SCHEMA_ID,
  SCHEMA_VERSION,
  NODE_TYPES,
  NODE_DEFS,
  getPinDirection,
  validateCircuitSchema,
  CircuitEngine,
  getPreset,
  listPresets,
} from './engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function evalTwoInputGate(type, aVal, bVal) {
  const engine = new CircuitEngine();
  const a = engine.addNode('INPUT', { x: 0, y: 0, value: aVal });
  const b = engine.addNode('INPUT', { x: 0, y: 100, value: bVal });
  const gate = engine.addNode(type, { x: 200, y: 50 });
  const led = engine.addNode('OUTPUT', { x: 400, y: 50 });

  engine.addWire(a.id, 'out', gate.id, 'a');
  engine.addWire(b.id, 'out', gate.id, 'b');
  engine.addWire(gate.id, 'out', led.id, 'in');

  engine.settle(10);
  return engine.getNodeState(led.id).value;
}

test('GateCraft: truth tables for AND, OR, XOR, NOT, INPUT, OUTPUT', () => {
  const expected = {
    AND: [[0, 0, 0], [0, 1, 0], [1, 0, 0], [1, 1, 1]],
    OR: [[0, 0, 0], [0, 1, 1], [1, 0, 1], [1, 1, 1]],
    XOR: [[0, 0, 0], [0, 1, 1], [1, 0, 1], [1, 1, 0]],
  };

  for (const [type, rows] of Object.entries(expected)) {
    for (const [a, b, out] of rows) {
      assert.equal(evalTwoInputGate(type, a, b), out, `${type}(${a}, ${b}) should be ${out}`);
    }
  }

  // NOT truth table
  for (const [inp, expectedOut] of [[0, 1], [1, 0]]) {
    const engine = new CircuitEngine();
    const src = engine.addNode('INPUT', { x: 0, y: 0, value: inp });
    const inv = engine.addNode('NOT', { x: 100, y: 0 });
    const led = engine.addNode('OUTPUT', { x: 200, y: 0 });
    engine.addWire(src.id, 'out', inv.id, 'in');
    engine.addWire(inv.id, 'out', led.id, 'in');
    engine.settle(10);
    assert.equal(engine.getNodeOutput(inv.id, 'out'), expectedOut);
    assert.equal(engine.getNodeState(led.id).value, expectedOut);
  }
});

test('GateCraft: double-buffered tick propagates strictly one stage per tick (zero recursion)', () => {
  const engine = new CircuitEngine();
  const inp = engine.addNode('INPUT', { x: 0, y: 0, value: 1 });
  const n1 = engine.addNode('NOT', { x: 100, y: 0 });
  const n2 = engine.addNode('NOT', { x: 200, y: 0 });
  const n3 = engine.addNode('NOT', { x: 300, y: 0 });
  const led = engine.addNode('OUTPUT', { x: 400, y: 0 });

  engine.addWire(inp.id, 'out', n1.id, 'in');
  engine.addWire(n1.id, 'out', n2.id, 'in');
  engine.addWire(n2.id, 'out', n3.id, 'in');
  engine.addWire(n3.id, 'out', led.id, 'in');

  // Initial outputs of all gates are 0
  assert.equal(engine.getNodeOutput(n1.id), 0);
  assert.equal(engine.getNodeOutput(n2.id), 0);
  assert.equal(engine.getNodeOutput(n3.id), 0);

  // Tick 1: n1 reads inp(1)->0; n2 reads n1_prev(0)->1; n3 reads n2_prev(0)->1; led reads n3_prev(0)->0
  engine.tick();
  assert.equal(engine.getNodeOutput(n1.id), 0);
  assert.equal(engine.getNodeOutput(n2.id), 1);
  assert.equal(engine.getNodeOutput(n3.id), 1);
  assert.equal(engine.getNodeState(led.id).value, 0);

  // Tick 2: n2 reads n1(0)->1; n3 reads n2(1)->0; led reads n3(1)->1
  engine.tick();
  assert.equal(engine.getNodeOutput(n2.id), 1);
  assert.equal(engine.getNodeOutput(n3.id), 0);
  assert.equal(engine.getNodeState(led.id).value, 1);

  // Tick 3: led reads n3(0)->0
  engine.tick();
  assert.equal(engine.getNodeState(led.id).value, 0);
});

test('GateCraft: SR-Latch preset Set, Hold, Reset, Hold, and Invalid states', () => {
  const engine = new CircuitEngine();
  const preset = getPreset('sr-latch');
  assert.ok(preset, 'sr-latch preset must exist');
  const load = engine.importData(preset.data);
  assert.equal(load.ok, true);

  // Set: S=1, R=0 -> Q=1, Q̄=0
  engine.setInputValue('sr-s', 1);
  engine.setInputValue('sr-r', 0);
  engine.settle(20);
  assert.equal(engine.getNodeState('sr-q').value, 1);
  assert.equal(engine.getNodeState('sr-qb').value, 0);

  // Hold: S=0, R=0 -> retains Q=1, Q̄=0
  engine.setInputValue('sr-s', 0);
  engine.setInputValue('sr-r', 0);
  engine.settle(20);
  assert.equal(engine.getNodeState('sr-q').value, 1);
  assert.equal(engine.getNodeState('sr-qb').value, 0);

  // Reset: S=0, R=1 -> Q=0, Q̄=1
  engine.setInputValue('sr-s', 0);
  engine.setInputValue('sr-r', 1);
  engine.settle(20);
  assert.equal(engine.getNodeState('sr-q').value, 0);
  assert.equal(engine.getNodeState('sr-qb').value, 1);

  // Hold: S=0, R=0 -> retains Q=0, Q̄=1
  engine.setInputValue('sr-s', 0);
  engine.setInputValue('sr-r', 0);
  engine.settle(20);
  assert.equal(engine.getNodeState('sr-q').value, 0);
  assert.equal(engine.getNodeState('sr-qb').value, 1);

  // Forbidden/Invalid: S=1, R=1 -> both NOR outputs forced to 0
  engine.setInputValue('sr-s', 1);
  engine.setInputValue('sr-r', 1);
  engine.settle(20);
  assert.equal(engine.getNodeState('sr-q').value, 0);
  assert.equal(engine.getNodeState('sr-qb').value, 0);
});

test('GateCraft: feedback ring oscillator runs 250 ticks safely without stack overflow', () => {
  const engine = new CircuitEngine();
  engine.importData(getPreset('ring-oscillator').data);

  let last = null;
  for (let i = 0; i < 250; i += 1) {
    last = engine.tick();
  }
  assert.equal(engine.tickCount, 250);
  assert.equal(last.oscillating, true);
  assert.equal(last.settled, false);
});

test('GateCraft: invalid wiring rejection enforces pin direction, uniqueness, and single driver', () => {
  const engine = new CircuitEngine();
  const in1 = engine.addNode('INPUT', { x: 0, y: 0 });
  const in2 = engine.addNode('INPUT', { x: 0, y: 80 });
  const and1 = engine.addNode('AND', { x: 200, y: 40 });
  const led = engine.addNode('OUTPUT', { x: 400, y: 40 });

  assert.equal(engine.addWire('missing', 'out', and1.id, 'a').code, 'MISSING_NODE');
  assert.equal(engine.addWire(in1.id, 'out', in2.id, 'out').code, 'OUTPUT_TO_OUTPUT');
  assert.equal(engine.addWire(and1.id, 'a', led.id, 'in').code, 'INPUT_TO_INPUT');
  assert.equal(engine.addWire(and1.id, 'a', in1.id, 'out').code, 'REVERSED_DIRECTION');
  assert.equal(engine.addWire(in1.id, 'bogus', and1.id, 'a').code, 'INVALID_PIN');
  assert.equal(engine.addWire(and1.id, 'out', and1.id, 'a').code, 'SELF_LOOP');

  assert.equal(engine.addWire(in1.id, 'out', and1.id, 'a').ok, true);
  assert.equal(engine.addWire(in1.id, 'out', and1.id, 'a').code, 'DUPLICATE_WIRE');
  assert.equal(engine.addWire(in2.id, 'out', and1.id, 'a').code, 'INPUT_ALREADY_DRIVEN');
});

test('GateCraft: deleting a node removes all attached wires and frees driven input pins', () => {
  const engine = new CircuitEngine();
  const a = engine.addNode('INPUT', { x: 0, y: 0, value: 1 });
  const b = engine.addNode('INPUT', { x: 0, y: 100, value: 1 });
  const gate = engine.addNode('AND', { x: 200, y: 50 });
  const led = engine.addNode('OUTPUT', { x: 400, y: 50 });

  engine.addWire(a.id, 'out', gate.id, 'a');
  engine.addWire(b.id, 'out', gate.id, 'b');
  engine.addWire(gate.id, 'out', led.id, 'in');

  assert.equal(engine.wires.size, 3);
  const del = engine.deleteNode(gate.id);
  assert.equal(del.ok, true);
  assert.equal(del.removedWires.length, 3);
  assert.equal(engine.wires.size, 0);
  assert.equal(engine.nodes.size, 3);

  // LED input pin is now free to be wired again
  assert.equal(engine.addWire(a.id, 'out', led.id, 'in').ok, true);
});

test('GateCraft: presets load and compute expected outputs (Half Adder, Full Adder, 2:1 MUX)', () => {
  const presets = listPresets();
  assert.ok(presets.length >= 4);

  // Half Adder: 1 + 1 => SUM=0, CARRY=1
  const ha = new CircuitEngine();
  ha.importData(getPreset('half-adder').data);
  ha.setInputValue('ha-a', 1);
  ha.setInputValue('ha-b', 1);
  ha.settle(10);
  assert.equal(ha.getNodeState('ha-sum').value, 0);
  assert.equal(ha.getNodeState('ha-carry').value, 1);

  // Full Adder: 1 + 1 + 1 => SUM=1, Cout=1
  const fa = new CircuitEngine();
  fa.importData(getPreset('full-adder').data);
  fa.setInputValue('fa-a', 1);
  fa.setInputValue('fa-b', 1);
  fa.setInputValue('fa-cin', 1);
  fa.settle(15);
  assert.equal(fa.getNodeState('fa-sum').value, 1);
  assert.equal(fa.getNodeState('fa-cout').value, 1);

  // 2:1 MUX: SEL=1 selects D1=0 even when D0=1
  const mux = new CircuitEngine();
  mux.importData(getPreset('mux-2to1').data);
  mux.setInputValue('mx-d0', 1);
  mux.setInputValue('mx-d1', 0);
  mux.setInputValue('mx-sel', 1);
  mux.settle(15);
  assert.equal(mux.getNodeState('mx-out').value, 0);
});

test('GateCraft: AND Logic starter preset responds to both input switches', () => {
  const engine = new CircuitEngine();
  const result = engine.importData(getPreset('and-logic').data);
  assert.equal(result.ok, true);

  engine.settle(8);
  assert.equal(engine.getNodeState('and-out').value, 0);

  engine.setInputValue('and-a', 1);
  engine.settle(8);
  assert.equal(engine.getNodeState('and-out').value, 0);

  engine.setInputValue('and-b', 1);
  engine.settle(8);
  assert.equal(engine.getNodeState('and-out').value, 1);
});

test('GateCraft: strict JSON schema validation rejects malformed or inconsistent circuits', () => {
  assert.equal(validateCircuitSchema('{bad json', { allowString: true }).ok, false);
  assert.equal(validateCircuitSchema(null).ok, false);
  assert.equal(validateCircuitSchema({ schema: 'wrong', version: 1, nodes: [], wires: [] }).ok, false);
  assert.equal(validateCircuitSchema({ schema: SCHEMA_ID, version: 99, nodes: [], wires: [] }).ok, false);
  assert.equal(
    validateCircuitSchema({
      schema: SCHEMA_ID,
      version: SCHEMA_VERSION,
      nodes: [{ id: 'n1', type: 'QUANTUM', x: 0, y: 0 }],
      wires: [],
    }).ok,
    false,
  );
  assert.equal(
    validateCircuitSchema({
      schema: SCHEMA_ID,
      version: SCHEMA_VERSION,
      nodes: [{ id: 'n1', type: 'INPUT', x: 0, y: 0 }],
      wires: [{ id: 'w1', from: { nodeId: 'n1', pin: 'out' }, to: { nodeId: 'ghost', pin: 'in' } }],
    }).ok,
    false,
  );
  assert.equal(
    validateCircuitSchema({
      schema: SCHEMA_ID,
      version: SCHEMA_VERSION,
      nodes: [
        { id: 'n1', type: 'INPUT', x: 0, y: 0 },
        { id: 'n2', type: 'INPUT', x: 0, y: 80 },
        { id: 'n3', type: 'OUTPUT', x: 200, y: 40 },
      ],
      wires: [
        { id: 'w1', from: { nodeId: 'n1', pin: 'out' }, to: { nodeId: 'n3', pin: 'in' } },
        { id: 'w2', from: { nodeId: 'n2', pin: 'out' }, to: { nodeId: 'n3', pin: 'in' } },
      ],
    }).ok,
    false,
  );

  // Valid round-trip
  const engine = new CircuitEngine();
  engine.importData(getPreset('half-adder').data);
  const json = engine.exportJSON();
  const res = validateCircuitSchema(json, { allowString: true });
  assert.equal(res.ok, true);
  assert.equal(getPinDirection('AND', 'a'), 'input');
  assert.equal(NODE_TYPES.includes('XOR'), true);
  assert.ok(NODE_DEFS.NOT);
});

test('GateCraft: failed import wiring leaves the existing circuit untouched', () => {
  const engine = new CircuitEngine();
  engine.addNode('INPUT', { id: 'existing-input', value: 1 });
  engine.addNode('OUTPUT', { id: 'existing-output' });
  const before = engine.exportJSON();
  const addWire = CircuitEngine.prototype.addWire;
  CircuitEngine.prototype.addWire = () => ({ ok: false, error: 'staged wire rejected' });

  let result;
  try {
    result = engine.importData(getPreset('half-adder').data);
  } finally {
    CircuitEngine.prototype.addWire = addWire;
  }

  assert.equal(result.ok, false);
  assert.equal(engine.exportJSON(), before);
});

test('GateCraft: engine.js contains zero DOM references', () => {
  const src = fs.readFileSync(path.join(__dirname, 'engine.js'), 'utf8');
  assert.equal(/\b(document|window|HTMLElement|localStorage|BroadcastChannel)\b/.test(src), false);
});
