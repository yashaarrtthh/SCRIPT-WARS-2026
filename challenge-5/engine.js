/**
 * GateCraft — Pure Double-Buffered Digital Logic Simulation Engine
 * Zero DOM dependencies. Safe for Node.js (`node --test`) and browsers.
 *
 * All logic values are normalized to 0 | 1.
 * Simulation ticks are strictly double-buffered:
 *   1. Compute `nextState` strictly from `currentState` (never recursive).
 *   2. Atomically swap `currentState` and `nextState`.
 */

export const SCHEMA_ID = 'gatecraft-circuit';
export const SCHEMA_VERSION = 1;

export const NODE_TYPES = Object.freeze([
  'INPUT',
  'OUTPUT',
  'AND',
  'OR',
  'NOT',
  'XOR',
]);

export const NODE_DEFS = Object.freeze({
  INPUT: Object.freeze({
    type: 'INPUT',
    title: 'Input',
    category: 'io',
    inputs: Object.freeze([]),
    outputs: Object.freeze(['out']),
    evaluate: (_inputs, node) => ({ out: node.value ? 1 : 0 }),
  }),
  OUTPUT: Object.freeze({
    type: 'OUTPUT',
    title: 'LED',
    category: 'io',
    inputs: Object.freeze(['in']),
    outputs: Object.freeze([]),
    evaluate: () => ({}),
  }),
  AND: Object.freeze({
    type: 'AND',
    title: 'AND',
    category: 'gate',
    inputs: Object.freeze(['a', 'b']),
    outputs: Object.freeze(['out']),
    truthTable: Object.freeze([
      [0, 0, 0],
      [0, 1, 0],
      [1, 0, 0],
      [1, 1, 1],
    ]),
    evaluate: (inputs) => ({ out: inputs.a && inputs.b ? 1 : 0 }),
  }),
  OR: Object.freeze({
    type: 'OR',
    title: 'OR',
    category: 'gate',
    inputs: Object.freeze(['a', 'b']),
    outputs: Object.freeze(['out']),
    truthTable: Object.freeze([
      [0, 0, 0],
      [0, 1, 1],
      [1, 0, 1],
      [1, 1, 1],
    ]),
    evaluate: (inputs) => ({ out: inputs.a || inputs.b ? 1 : 0 }),
  }),
  NOT: Object.freeze({
    type: 'NOT',
    title: 'NOT',
    category: 'gate',
    inputs: Object.freeze(['in']),
    outputs: Object.freeze(['out']),
    truthTable: Object.freeze([
      [0, 1],
      [1, 0],
    ]),
    evaluate: (inputs) => ({ out: inputs.in ? 0 : 1 }),
  }),
  XOR: Object.freeze({
    type: 'XOR',
    title: 'XOR',
    category: 'gate',
    inputs: Object.freeze(['a', 'b']),
    outputs: Object.freeze(['out']),
    truthTable: Object.freeze([
      [0, 0, 0],
      [0, 1, 1],
      [1, 0, 1],
      [1, 1, 0],
    ]),
    evaluate: (inputs) => ({ out: inputs.a ^ inputs.b ? 1 : 0 }),
  }),
});

const NODE_TYPE_SET = new Set(NODE_TYPES);
const MAX_LABEL_LENGTH = 40;
const OSCILLATION_HISTORY_LIMIT = 16;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toBit(value) {
  return value ? 1 : 0;
}

function isValidBitInput(value) {
  return value === 0 || value === 1 || value === true || value === false;
}

function pinKey(nodeId, pin) {
  return `${nodeId}\0${pin}`;
}

function createBuffer() {
  return {
    outputs: new Map(),
    inputs: new Map(),
    wireValues: new Map(),
  };
}

/**
 * Validates a pin's direction on a given node type.
 * Returns 'output' | 'input' | null.
 */
export function getPinDirection(nodeType, pinName) {
  const def = NODE_DEFS[nodeType];
  if (!def || typeof pinName !== 'string') return null;
  if (def.outputs.includes(pinName)) return 'output';
  if (def.inputs.includes(pinName)) return 'input';
  return null;
}

/**
 * Pure schema validator for circuit JSON payloads.
 * Accepts either a parsed object or raw JSON string (when allowString is true).
 * Returns { ok: true, data } or { ok: false, errors: string[] }.
 */
export function validateCircuitSchema(payload, { allowString = false } = {}) {
  let obj = payload;
  if (allowString && typeof payload === 'string') {
    try {
      obj = JSON.parse(payload);
    } catch (err) {
      return {
        ok: false,
        errors: [`Malformed JSON: ${err instanceof Error ? err.message : String(err)}`],
      };
    }
  }

  if (!isPlainObject(obj)) {
    return {
      ok: false,
      errors: ['Circuit payload must be a JSON object.'],
    };
  }

  const errors = [];

  if (obj.schema !== undefined && obj.schema !== SCHEMA_ID) {
    errors.push(`Invalid schema identifier "${String(obj.schema)}". Expected "${SCHEMA_ID}".`);
  }

  if (obj.version !== undefined && obj.version !== SCHEMA_VERSION) {
    errors.push(`Unsupported schema version "${String(obj.version)}". Expected ${SCHEMA_VERSION}.`);
  }

  if (obj.name !== undefined && typeof obj.name !== 'string') {
    errors.push('Circuit "name" must be a string.');
  }

  if (!Array.isArray(obj.nodes)) {
    errors.push('Circuit "nodes" must be an array.');
  }

  if (!Array.isArray(obj.wires)) {
    errors.push('Circuit "wires" must be an array.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const nodeMap = new Map();
  const normalizedNodes = [];

  obj.nodes.forEach((raw, idx) => {
    const prefix = `nodes[${idx}]`;
    if (!isPlainObject(raw)) {
      errors.push(`${prefix}: Node must be an object.`);
      return;
    }

    if (typeof raw.id !== 'string' || raw.id.trim().length === 0) {
      errors.push(`${prefix}: Node "id" must be a non-empty string.`);
      return;
    }

    if (nodeMap.has(raw.id)) {
      errors.push(`${prefix}: Duplicate node id "${raw.id}".`);
      return;
    }

    if (typeof raw.type !== 'string' || !NODE_TYPE_SET.has(raw.type)) {
      errors.push(`${prefix}: Unknown node type "${String(raw.type)}".`);
      return;
    }

    if (typeof raw.x !== 'number' || !Number.isFinite(raw.x)) {
      errors.push(`${prefix}: Node "x" must be a finite number.`);
      return;
    }

    if (typeof raw.y !== 'number' || !Number.isFinite(raw.y)) {
      errors.push(`${prefix}: Node "y" must be a finite number.`);
      return;
    }

    if (raw.label !== undefined) {
      if (typeof raw.label !== 'string') {
        errors.push(`${prefix}: Node "label" must be a string.`);
        return;
      }
      if (raw.label.length > MAX_LABEL_LENGTH) {
        errors.push(`${prefix}: Node "label" exceeds ${MAX_LABEL_LENGTH} characters.`);
        return;
      }
    }

    if (raw.value !== undefined && !isValidBitInput(raw.value)) {
      errors.push(`${prefix}: Node "value" must be 0, 1, or boolean.`);
      return;
    }

    if (raw.outputValue !== undefined && !isValidBitInput(raw.outputValue)) {
      errors.push(`${prefix}: Node "outputValue" must be 0, 1, or boolean.`);
      return;
    }

    const node = {
      id: raw.id,
      type: raw.type,
      x: raw.x,
      y: raw.y,
      label: raw.label !== undefined ? raw.label : '',
      value: raw.value !== undefined ? toBit(raw.value) : 0,
    };
    if (raw.outputValue !== undefined) {
      node.outputValue = toBit(raw.outputValue);
    }

    nodeMap.set(node.id, node);
    normalizedNodes.push(node);
  });

  const wireIds = new Set();
  const seenEdges = new Set();
  const drivenInputs = new Map();
  const normalizedWires = [];

  obj.wires.forEach((raw, idx) => {
    const prefix = `wires[${idx}]`;
    if (!isPlainObject(raw)) {
      errors.push(`${prefix}: Wire must be an object.`);
      return;
    }

    if (typeof raw.id !== 'string' || raw.id.trim().length === 0) {
      errors.push(`${prefix}: Wire "id" must be a non-empty string.`);
      return;
    }

    if (wireIds.has(raw.id)) {
      errors.push(`${prefix}: Duplicate wire id "${raw.id}".`);
      return;
    }

    if (!isPlainObject(raw.from) || !isPlainObject(raw.to)) {
      errors.push(`${prefix}: Wire must define object "from" and "to" endpoints.`);
      return;
    }

    const { nodeId: fromNodeId, pin: fromPin } = raw.from;
    const { nodeId: toNodeId, pin: toPin } = raw.to;

    if (typeof fromNodeId !== 'string' || fromNodeId.trim().length === 0) {
      errors.push(`${prefix}: Wire "from.nodeId" must be a non-empty string.`);
      return;
    }
    if (typeof fromPin !== 'string' || fromPin.trim().length === 0) {
      errors.push(`${prefix}: Wire "from.pin" must be a non-empty string.`);
      return;
    }
    if (typeof toNodeId !== 'string' || toNodeId.trim().length === 0) {
      errors.push(`${prefix}: Wire "to.nodeId" must be a non-empty string.`);
      return;
    }
    if (typeof toPin !== 'string' || toPin.trim().length === 0) {
      errors.push(`${prefix}: Wire "to.pin" must be a non-empty string.`);
      return;
    }

    const fromNode = nodeMap.get(fromNodeId);
    const toNode = nodeMap.get(toNodeId);

    if (!fromNode) {
      errors.push(`${prefix}: Dangling source node "${fromNodeId}".`);
      return;
    }
    if (!toNode) {
      errors.push(`${prefix}: Dangling target node "${toNodeId}".`);
      return;
    }

    const fromDir = getPinDirection(fromNode.type, fromPin);
    const toDir = getPinDirection(toNode.type, toPin);

    if (fromDir === null) {
      errors.push(`${prefix}: Missing pin "${fromPin}" on source node "${fromNodeId}" (${fromNode.type}).`);
      return;
    }
    if (toDir === null) {
      errors.push(`${prefix}: Missing pin "${toPin}" on target node "${toNodeId}" (${toNode.type}).`);
      return;
    }
    if (fromDir === 'output' && toDir === 'output') {
      errors.push(`${prefix}: Invalid output-to-output connection (${fromNodeId}.${fromPin} -> ${toNodeId}.${toPin}).`);
      return;
    }
    if (fromDir === 'input' && toDir === 'input') {
      errors.push(`${prefix}: Invalid input-to-input connection (${fromNodeId}.${fromPin} -> ${toNodeId}.${toPin}).`);
      return;
    }
    if (fromDir === 'input' && toDir === 'output') {
      errors.push(`${prefix}: Wires must go from output pin to input pin (${fromNodeId}.${fromPin} -> ${toNodeId}.${toPin}).`);
      return;
    }

    if (fromNodeId === toNodeId) {
      errors.push(`${prefix}: Self-loop on node "${fromNodeId}" is not allowed.`);
      return;
    }

    const edgeKey = `${fromNodeId}\0${fromPin}=>${toNodeId}\0${toPin}`;
    if (seenEdges.has(edgeKey)) {
      errors.push(`${prefix}: Duplicate wire from "${fromNodeId}.${fromPin}" to "${toNodeId}.${toPin}".`);
      return;
    }

    const targetKey = pinKey(toNodeId, toPin);
    if (drivenInputs.has(targetKey)) {
      errors.push(
        `${prefix}: Input pin "${toNodeId}.${toPin}" already has a driver (wire "${drivenInputs.get(targetKey)}").`
      );
      return;
    }

    wireIds.add(raw.id);
    seenEdges.add(edgeKey);
    drivenInputs.set(targetKey, raw.id);
    normalizedWires.push({
      id: raw.id,
      from: { nodeId: fromNodeId, pin: fromPin },
      to: { nodeId: toNodeId, pin: toPin },
    });
  });

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      schema: SCHEMA_ID,
      version: SCHEMA_VERSION,
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : 'Untitled Circuit',
      nodes: normalizedNodes,
      wires: normalizedWires,
    },
  };
}

/**
 * Pure double-buffered digital logic simulator.
 */
export class CircuitEngine {
  constructor() {
    this.name = 'Untitled Circuit';
    this.nodes = new Map();
    this.wires = new Map();
    this.inputDriverMap = new Map(); // pinKey(toNodeId, toPin) -> wireId

    // Double buffers: compute nextState strictly from currentState, then swap.
    this.currentState = createBuffer();
    this.nextState = createBuffer();

    this.tickCount = 0;
    this.lastChangedCount = 0;
    this.oscillating = false;
    this._stateHistory = [];
    this._idSeq = 1;
    this._wireSeq = 1;
  }

  _nextNodeId(type) {
    let candidate;
    do {
      candidate = `${type.toLowerCase()}-${this._idSeq++}`;
    } while (this.nodes.has(candidate));
    return candidate;
  }

  _nextWireId() {
    let candidate;
    do {
      candidate = `w-${this._wireSeq++}`;
    } while (this.wires.has(candidate));
    return candidate;
  }

  _initNodeBuffers(node, outputOverride = undefined) {
    const def = NODE_DEFS[node.type];
    const inObj = {};
    for (const pin of def.inputs) {
      inObj[pin] = 0;
    }
    const outObj = {};
    for (const pin of def.outputs) {
      if (node.type === 'INPUT') {
        outObj[pin] = node.value ? 1 : 0;
      } else if (outputOverride !== undefined) {
        outObj[pin] = outputOverride ? 1 : 0;
      } else {
        outObj[pin] = 0;
      }
    }

    this.currentState.inputs.set(node.id, inObj);
    this.currentState.outputs.set(node.id, outObj);

    const nextInObj = { ...inObj };
    const nextOutObj = { ...outObj };
    this.nextState.inputs.set(node.id, nextInObj);
    this.nextState.outputs.set(node.id, nextOutObj);
  }

  _clearOscillationTracking() {
    this._stateHistory = [];
    this.oscillating = false;
  }

  _computeSignature() {
    const parts = [];
    for (const node of this.nodes.values()) {
      const def = NODE_DEFS[node.type];
      if (def.outputs.length > 0) {
        const out = this.currentState.outputs.get(node.id);
        parts.push(`${node.id}:${def.outputs.map((p) => (out?.[p] ? 1 : 0)).join('')}`);
      } else {
        const inp = this.currentState.inputs.get(node.id);
        parts.push(`${node.id}:${def.inputs.map((p) => (inp?.[p] ? 1 : 0)).join('')}`);
      }
    }
    return parts.join('|');
  }

  _syncDirectInputWires(nodeId, outPin, bit) {
    for (const wire of this.wires.values()) {
      if (wire.from.nodeId === nodeId && wire.from.pin === outPin) {
        this.currentState.wireValues.set(wire.id, bit);
      }
    }
  }

  addNode(type, options = {}) {
    if (!NODE_TYPE_SET.has(type)) {
      throw new Error(`Unknown node type: "${String(type)}"`);
    }

    const id = options.id && typeof options.id === 'string' && !this.nodes.has(options.id)
      ? options.id
      : this._nextNodeId(type);

    const x = typeof options.x === 'number' && Number.isFinite(options.x) ? options.x : 120;
    const y = typeof options.y === 'number' && Number.isFinite(options.y) ? options.y : 120;
    const label = typeof options.label === 'string'
      ? options.label.slice(0, MAX_LABEL_LENGTH)
      : '';
    const value = type === 'INPUT' ? toBit(options.value) : 0;

    const node = { id, type, x, y, label, value };
    this.nodes.set(id, node);
    this._initNodeBuffers(node, options.outputValue);
    this._clearOscillationTracking();
    return node;
  }

  getNode(nodeId) {
    return this.nodes.get(nodeId) || null;
  }

  moveNode(nodeId, x, y) {
    const node = this.nodes.get(nodeId);
    if (!node) return false;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    node.x = x;
    node.y = y;
    return true;
  }

  renameNode(nodeId, label) {
    const node = this.nodes.get(nodeId);
    if (!node || typeof label !== 'string') return false;
    node.label = label.trim().slice(0, MAX_LABEL_LENGTH);
    return true;
  }

  setInputValue(nodeId, value) {
    const node = this.nodes.get(nodeId);
    if (!node || node.type !== 'INPUT') return false;
    const bit = toBit(value);
    node.value = bit;
    const out = this.currentState.outputs.get(nodeId);
    if (out) {
      out.out = bit;
    }
    this._syncDirectInputWires(nodeId, 'out', bit);
    this._clearOscillationTracking();
    return true;
  }

  toggleInput(nodeId) {
    const node = this.nodes.get(nodeId);
    if (!node || node.type !== 'INPUT') return null;
    const nextBit = node.value ? 0 : 1;
    this.setInputValue(nodeId, nextBit);
    return nextBit;
  }

  seedNodeOutput(nodeId, pin, value) {
    const node = this.nodes.get(nodeId);
    if (!node) return false;
    const dir = getPinDirection(node.type, pin);
    if (dir !== 'output') return false;
    const bit = toBit(value);
    const out = this.currentState.outputs.get(nodeId);
    if (out) out[pin] = bit;
    if (node.type === 'INPUT') {
      node.value = bit;
    }
    this._syncDirectInputWires(nodeId, pin, bit);
    this._clearOscillationTracking();
    return true;
  }

  getNodeOutput(nodeId, pin = 'out') {
    return this.currentState.outputs.get(nodeId)?.[pin] ? 1 : 0;
  }

  getNodeInput(nodeId, pin) {
    return this.currentState.inputs.get(nodeId)?.[pin] ? 1 : 0;
  }

  getNodeState(nodeId) {
    const node = this.nodes.get(nodeId);
    if (!node) return null;
    const def = NODE_DEFS[node.type];
    const inputs = {};
    for (const pin of def.inputs) {
      inputs[pin] = this.getNodeInput(nodeId, pin);
    }
    const outputs = {};
    for (const pin of def.outputs) {
      outputs[pin] = this.getNodeOutput(nodeId, pin);
    }
    return {
      id: node.id,
      type: node.type,
      label: node.label,
      value: node.type === 'INPUT'
        ? node.value
        : node.type === 'OUTPUT'
          ? inputs.in
          : outputs.out,
      inputs,
      outputs,
    };
  }

  getWireValue(wireId) {
    return this.currentState.wireValues.get(wireId) ? 1 : 0;
  }

  getWireByInputPin(nodeId, pin) {
    const wireId = this.inputDriverMap.get(pinKey(nodeId, pin));
    return wireId ? this.wires.get(wireId) || null : null;
  }

  /**
   * Validates a candidate wire without mutating state.
   */
  validateWire(fromNodeId, fromPin, toNodeId, toPin) {
    const fromNode = this.nodes.get(fromNodeId);
    const toNode = this.nodes.get(toNodeId);

    if (!fromNode || !toNode) {
      return {
        ok: false,
        code: 'MISSING_NODE',
        error: 'Both source and target nodes must exist.',
      };
    }

    const fromDir = getPinDirection(fromNode.type, fromPin);
    const toDir = getPinDirection(toNode.type, toPin);

    if (fromDir === 'output' && toDir === 'output') {
      return {
        ok: false,
        code: 'OUTPUT_TO_OUTPUT',
        error: 'Cannot connect an output pin to another output pin.',
      };
    }

    if (fromDir === 'input' && toDir === 'input') {
      return {
        ok: false,
        code: 'INPUT_TO_INPUT',
        error: 'Cannot connect an input pin to another input pin.',
      };
    }

    if (fromDir === 'input' && toDir === 'output') {
      return {
        ok: false,
        code: 'REVERSED_DIRECTION',
        error: 'Wires must flow from an output pin to an input pin.',
      };
    }

    if (fromDir === null || toDir === null) {
      return {
        ok: false,
        code: 'INVALID_PIN',
        error: `Invalid pin reference (${fromNode.type}.${String(fromPin)} -> ${toNode.type}.${String(toPin)}).`,
      };
    }

    if (fromNodeId === toNodeId) {
      return {
        ok: false,
        code: 'SELF_LOOP',
        error: 'Direct self-loop on the same node is not allowed. Use two nodes for feedback loops.',
      };
    }

    for (const existing of this.wires.values()) {
      if (
        existing.from.nodeId === fromNodeId &&
        existing.from.pin === fromPin &&
        existing.to.nodeId === toNodeId &&
        existing.to.pin === toPin
      ) {
        return {
          ok: false,
          code: 'DUPLICATE_WIRE',
          error: 'A wire already connects these exact pins.',
        };
      }
    }

    const targetKey = pinKey(toNodeId, toPin);
    if (this.inputDriverMap.has(targetKey)) {
      return {
        ok: false,
        code: 'INPUT_ALREADY_DRIVEN',
        error: `Input pin "${toPin}" already has a driver.`,
      };
    }

    return { ok: true };
  }

  addWire(fromNodeId, fromPin, toNodeId, toPin, idOverride = undefined) {
    const check = this.validateWire(fromNodeId, fromPin, toNodeId, toPin);
    if (!check.ok) {
      return check;
    }

    const id = idOverride && typeof idOverride === 'string' && !this.wires.has(idOverride)
      ? idOverride
      : this._nextWireId();

    const wire = {
      id,
      from: { nodeId: fromNodeId, pin: fromPin },
      to: { nodeId: toNodeId, pin: toPin },
    };

    this.wires.set(id, wire);
    this.inputDriverMap.set(pinKey(toNodeId, toPin), id);

    // Wire initially mirrors the driving pin's current committed output.
    const initialSig = this.getNodeOutput(fromNodeId, fromPin);
    this.currentState.wireValues.set(id, initialSig);
    this.nextState.wireValues.set(id, initialSig);
    this._clearOscillationTracking();

    return { ok: true, wire };
  }

  deleteWire(wireId) {
    const wire = this.wires.get(wireId);
    if (!wire) return { ok: false, error: 'Wire not found.' };

    this.wires.delete(wireId);
    this.inputDriverMap.delete(pinKey(wire.to.nodeId, wire.to.pin));
    this.currentState.wireValues.delete(wireId);
    this.nextState.wireValues.delete(wireId);
    this._clearOscillationTracking();

    return { ok: true, wire };
  }

  deleteNode(nodeId) {
    const node = this.nodes.get(nodeId);
    if (!node) return { ok: false, removedWires: [] };

    const removedWires = [];
    for (const wire of this.wires.values()) {
      if (wire.from.nodeId === nodeId || wire.to.nodeId === nodeId) {
        removedWires.push(wire.id);
      }
    }

    for (const wireId of removedWires) {
      this.deleteWire(wireId);
    }

    this.nodes.delete(nodeId);
    this.currentState.inputs.delete(nodeId);
    this.currentState.outputs.delete(nodeId);
    this.nextState.inputs.delete(nodeId);
    this.nextState.outputs.delete(nodeId);
    this._clearOscillationTracking();

    return { ok: true, removedWires };
  }

  /**
   * Executes exactly one atomic double-buffered tick.
   * ZERO recursion. Every node reads strictly from `this.currentState` and
   * writes strictly to `this.nextState`, followed by an atomic buffer swap.
   */
  tick() {
    const curr = this.currentState;
    const next = this.nextState;

    // Reset next buffer maps cleanly before filling from currentState.
    next.inputs.clear();
    next.outputs.clear();
    next.wireValues.clear();

    let changed = 0;

    // Phase 1: Sample all input pins from `curr.outputs` and evaluate every node.
    for (const node of this.nodes.values()) {
      const def = NODE_DEFS[node.type];
      const nextIn = {};
      const prevIn = curr.inputs.get(node.id);

      for (const inPin of def.inputs) {
        const driverWireId = this.inputDriverMap.get(pinKey(node.id, inPin));
        let signal = 0;
        if (driverWireId) {
          const wire = this.wires.get(driverWireId);
          if (wire) {
            signal = curr.outputs.get(wire.from.nodeId)?.[wire.from.pin] ? 1 : 0;
          }
        }
        nextIn[inPin] = signal;
        if ((prevIn?.[inPin] ? 1 : 0) !== signal) {
          changed += 1;
        }
      }

      const nextOut = def.evaluate(nextIn, node);
      const prevOut = curr.outputs.get(node.id);

      for (const outPin of def.outputs) {
        const bit = nextOut[outPin] ? 1 : 0;
        nextOut[outPin] = bit;
        if ((prevOut?.[outPin] ? 1 : 0) !== bit) {
          changed += 1;
        }
      }

      next.inputs.set(node.id, nextIn);
      next.outputs.set(node.id, nextOut);
    }

    // Phase 2: Update wire display states from committed `next.outputs`.
    for (const wire of this.wires.values()) {
      const sig = next.outputs.get(wire.from.nodeId)?.[wire.from.pin] ? 1 : 0;
      next.wireValues.set(wire.id, sig);
      if ((curr.wireValues.get(wire.id) ? 1 : 0) !== sig) {
        changed += 1;
      }
    }

    // Phase 3: Atomic double-buffer swap.
    this.currentState = next;
    this.nextState = curr;
    this.tickCount += 1;
    this.lastChangedCount = changed;

    // Detect repeating non-steady cycles (period >= 2) for status indicator.
    if (changed === 0) {
      this.oscillating = false;
      this._stateHistory = [this._computeSignature()];
    } else {
      const sig = this._computeSignature();
      const prevIndex = this._stateHistory.lastIndexOf(sig);
      if (prevIndex !== -1 && this._stateHistory.length - prevIndex >= 1) {
        this.oscillating = true;
      } else {
        this.oscillating = false;
      }
      this._stateHistory.push(sig);
      if (this._stateHistory.length > OSCILLATION_HISTORY_LIMIT) {
        this._stateHistory.shift();
      }
    }

    return {
      tick: this.tickCount,
      changed,
      settled: changed === 0,
      oscillating: this.oscillating,
    };
  }

  /**
   * Advances up to `maxTicks` or until the circuit reaches steady state.
   * Useful in deterministic tests and preset settling.
   */
  settle(maxTicks = 32) {
    let last = { tick: this.tickCount, changed: 0, settled: true, oscillating: false };
    let steps = 0;
    for (let i = 0; i < maxTicks; i += 1) {
      last = this.tick();
      steps += 1;
      if (last.settled) {
        return { ...last, steps };
      }
    }
    return { ...last, steps };
  }

  /**
   * Resets tick counter and logic states to 0.
   * Optionally keeps INPUT toggle values when `preserveInputs: true`.
   */
  resetStates({ preserveInputs = false } = {}) {
    this.tickCount = 0;
    this.lastChangedCount = 0;
    this._clearOscillationTracking();

    for (const node of this.nodes.values()) {
      if (node.type === 'INPUT' && !preserveInputs) {
        node.value = 0;
      }
      this._initNodeBuffers(node, 0);
    }

    for (const wire of this.wires.values()) {
      const sig = this.getNodeOutput(wire.from.nodeId, wire.from.pin);
      this.currentState.wireValues.set(wire.id, sig);
      this.nextState.wireValues.set(wire.id, sig);
    }
  }

  clear() {
    this.name = 'Untitled Circuit';
    this.nodes.clear();
    this.wires.clear();
    this.inputDriverMap.clear();
    this.currentState = createBuffer();
    this.nextState = createBuffer();
    this.tickCount = 0;
    this.lastChangedCount = 0;
    this._clearOscillationTracking();
    this._idSeq = 1;
    this._wireSeq = 1;
  }

  getSnapshot() {
    const nodes = [];
    for (const node of this.nodes.values()) {
      const out = this.currentState.outputs.get(node.id);
      const def = NODE_DEFS[node.type];
      const entry = {
        id: node.id,
        type: node.type,
        x: Math.round(node.x),
        y: Math.round(node.y),
        label: node.label,
        value: node.type === 'INPUT' ? node.value : 0,
      };
      if (def.outputs.length > 0 && node.type !== 'INPUT') {
        entry.outputValue = out?.[def.outputs[0]] ? 1 : 0;
      }
      nodes.push(entry);
    }

    const wires = [];
    for (const wire of this.wires.values()) {
      wires.push({
        id: wire.id,
        from: { nodeId: wire.from.nodeId, pin: wire.from.pin },
        to: { nodeId: wire.to.nodeId, pin: wire.to.pin },
      });
    }

    return {
      schema: SCHEMA_ID,
      version: SCHEMA_VERSION,
      name: this.name,
      nodes,
      wires,
    };
  }

  exportJSON(pretty = true) {
    return JSON.stringify(this.getSnapshot(), null, pretty ? 2 : 0);
  }

  /**
   * Atomically validates and loads a circuit payload (object or JSON string).
   * If validation fails, the existing circuit remains completely untouched.
   */
  importData(payload, { allowString = false } = {}) {
    const validation = validateCircuitSchema(payload, { allowString });
    if (!validation.ok) {
      return validation;
    }

    const { name, nodes, wires } = validation.data;
    const staged = new CircuitEngine();
    staged.name = name;

    for (const n of nodes) {
      staged.addNode(n.type, {
        id: n.id,
        x: n.x,
        y: n.y,
        label: n.label,
        value: n.value,
        outputValue: n.outputValue,
      });
    }

    for (const w of wires) {
      const res = staged.addWire(w.from.nodeId, w.from.pin, w.to.nodeId, w.to.pin, w.id);
      if (!res.ok) {
        return { ok: false, errors: [res.error] };
      }
    }

    // Recompute wire values cleanly from current node outputs (including seeded states).
    for (const wire of staged.wires.values()) {
      const sig = staged.getNodeOutput(wire.from.nodeId, wire.from.pin);
      staged.currentState.wireValues.set(wire.id, sig);
      staged.nextState.wireValues.set(wire.id, sig);
    }

    // Refresh ID sequences so future generated IDs never collide with imported ones.
    staged._idSeq = Math.max(staged._idSeq, staged.nodes.size + 1);
    staged._wireSeq = Math.max(staged._wireSeq, staged.wires.size + 1);

    Object.assign(this, staged);
    return { ok: true, data: this.getSnapshot() };
  }

  importJSON(rawJson) {
    return this.importData(rawJson, { allowString: true });
  }
}

/**
 * Built-in curated circuit presets.
 */
export const PRESETS = Object.freeze({
  'and-logic': Object.freeze({
    id: 'and-logic',
    name: 'AND Logic',
    description: 'Turn the output on only when both switches are set to 1.',
    recommendedPlaying: false,
    data: Object.freeze({
      schema: SCHEMA_ID,
      version: SCHEMA_VERSION,
      name: 'AND Logic',
      nodes: [
        { id: 'and-a', type: 'INPUT', x: 80, y: 80, label: 'A', value: 0 },
        { id: 'and-b', type: 'INPUT', x: 80, y: 220, label: 'B', value: 0 },
        { id: 'and-gate', type: 'AND', x: 340, y: 140, label: 'AND' },
        { id: 'and-out', type: 'OUTPUT', x: 600, y: 140, label: 'OUT' },
      ],
      wires: [
        { id: 'and-w1', from: { nodeId: 'and-a', pin: 'out' }, to: { nodeId: 'and-gate', pin: 'a' } },
        { id: 'and-w2', from: { nodeId: 'and-b', pin: 'out' }, to: { nodeId: 'and-gate', pin: 'b' } },
        { id: 'and-w3', from: { nodeId: 'and-gate', pin: 'out' }, to: { nodeId: 'and-out', pin: 'in' } },
      ],
    }),
  }),

  'half-adder': Object.freeze({
    id: 'half-adder',
    name: 'Half Adder',
    description: 'Adds two 1-bit inputs (A, B) into SUM (XOR) and CARRY (AND).',
    recommendedPlaying: true,
    data: Object.freeze({
      schema: SCHEMA_ID,
      version: SCHEMA_VERSION,
      name: 'Half Adder',
      nodes: [
        { id: 'ha-a', type: 'INPUT', x: 80, y: 120, label: 'A', value: 1 },
        { id: 'ha-b', type: 'INPUT', x: 80, y: 280, label: 'B', value: 0 },
        { id: 'ha-xor', type: 'XOR', x: 340, y: 100, label: 'XOR' },
        { id: 'ha-and', type: 'AND', x: 340, y: 280, label: 'AND' },
        { id: 'ha-sum', type: 'OUTPUT', x: 600, y: 100, label: 'SUM' },
        { id: 'ha-carry', type: 'OUTPUT', x: 600, y: 280, label: 'CARRY' },
      ],
      wires: [
        { id: 'ha-w1', from: { nodeId: 'ha-a', pin: 'out' }, to: { nodeId: 'ha-xor', pin: 'a' } },
        { id: 'ha-w2', from: { nodeId: 'ha-b', pin: 'out' }, to: { nodeId: 'ha-xor', pin: 'b' } },
        { id: 'ha-w3', from: { nodeId: 'ha-a', pin: 'out' }, to: { nodeId: 'ha-and', pin: 'a' } },
        { id: 'ha-w4', from: { nodeId: 'ha-b', pin: 'out' }, to: { nodeId: 'ha-and', pin: 'b' } },
        { id: 'ha-w5', from: { nodeId: 'ha-xor', pin: 'out' }, to: { nodeId: 'ha-sum', pin: 'in' } },
        { id: 'ha-w6', from: { nodeId: 'ha-and', pin: 'out' }, to: { nodeId: 'ha-carry', pin: 'in' } },
      ],
    }),
  }),

  'full-adder': Object.freeze({
    id: 'full-adder',
    name: 'Full Adder',
    description: '1-bit adder with carry-in (A, B, Cin) producing SUM and Cout.',
    recommendedPlaying: true,
    data: Object.freeze({
      schema: SCHEMA_ID,
      version: SCHEMA_VERSION,
      name: 'Full Adder',
      nodes: [
        { id: 'fa-a', type: 'INPUT', x: 60, y: 80, label: 'A', value: 1 },
        { id: 'fa-b', type: 'INPUT', x: 60, y: 200, label: 'B', value: 1 },
        { id: 'fa-cin', type: 'INPUT', x: 60, y: 340, label: 'Cin', value: 0 },
        { id: 'fa-xor1', type: 'XOR', x: 260, y: 100, label: 'A⊕B' },
        { id: 'fa-and1', type: 'AND', x: 260, y: 280, label: 'A·B' },
        { id: 'fa-xor2', type: 'XOR', x: 500, y: 100, label: 'SUM' },
        { id: 'fa-and2', type: 'AND', x: 500, y: 220, label: 'C·P' },
        { id: 'fa-or', type: 'OR', x: 700, y: 260, label: 'Cout' },
        { id: 'fa-sum', type: 'OUTPUT', x: 880, y: 100, label: 'SUM' },
        { id: 'fa-cout', type: 'OUTPUT', x: 880, y: 260, label: 'Cout' },
      ],
      wires: [
        { id: 'fa-w1', from: { nodeId: 'fa-a', pin: 'out' }, to: { nodeId: 'fa-xor1', pin: 'a' } },
        { id: 'fa-w2', from: { nodeId: 'fa-b', pin: 'out' }, to: { nodeId: 'fa-xor1', pin: 'b' } },
        { id: 'fa-w3', from: { nodeId: 'fa-a', pin: 'out' }, to: { nodeId: 'fa-and1', pin: 'a' } },
        { id: 'fa-w4', from: { nodeId: 'fa-b', pin: 'out' }, to: { nodeId: 'fa-and1', pin: 'b' } },
        { id: 'fa-w5', from: { nodeId: 'fa-xor1', pin: 'out' }, to: { nodeId: 'fa-xor2', pin: 'a' } },
        { id: 'fa-w6', from: { nodeId: 'fa-cin', pin: 'out' }, to: { nodeId: 'fa-xor2', pin: 'b' } },
        { id: 'fa-w7', from: { nodeId: 'fa-xor1', pin: 'out' }, to: { nodeId: 'fa-and2', pin: 'a' } },
        { id: 'fa-w8', from: { nodeId: 'fa-cin', pin: 'out' }, to: { nodeId: 'fa-and2', pin: 'b' } },
        { id: 'fa-w9', from: { nodeId: 'fa-and2', pin: 'out' }, to: { nodeId: 'fa-or', pin: 'a' } },
        { id: 'fa-w10', from: { nodeId: 'fa-and1', pin: 'out' }, to: { nodeId: 'fa-or', pin: 'b' } },
        { id: 'fa-w11', from: { nodeId: 'fa-xor2', pin: 'out' }, to: { nodeId: 'fa-sum', pin: 'in' } },
        { id: 'fa-w12', from: { nodeId: 'fa-or', pin: 'out' }, to: { nodeId: 'fa-cout', pin: 'in' } },
      ],
    }),
  }),

  'sr-latch': Object.freeze({
    id: 'sr-latch',
    name: 'SR-Latch (NOR)',
    description: 'Cross-coupled NOR memory cell built from OR + NOT gates with safe feedback.',
    recommendedPlaying: true,
    data: Object.freeze({
      schema: SCHEMA_ID,
      version: SCHEMA_VERSION,
      name: 'SR-Latch (NOR)',
      nodes: [
        { id: 'sr-r', type: 'INPUT', x: 60, y: 100, label: 'R', value: 0 },
        { id: 'sr-s', type: 'INPUT', x: 60, y: 300, label: 'S', value: 0 },
        { id: 'sr-or-top', type: 'OR', x: 260, y: 100, label: 'OR₁', outputValue: 0 },
        { id: 'sr-not-q', type: 'NOT', x: 460, y: 100, label: 'NOR→Q', outputValue: 1 },
        { id: 'sr-or-bot', type: 'OR', x: 260, y: 300, label: 'OR₂', outputValue: 1 },
        { id: 'sr-not-qb', type: 'NOT', x: 460, y: 300, label: 'NOR→Q̄', outputValue: 0 },
        { id: 'sr-q', type: 'OUTPUT', x: 700, y: 100, label: 'Q' },
        { id: 'sr-qb', type: 'OUTPUT', x: 700, y: 300, label: 'Q̄' },
      ],
      wires: [
        // Top NOR: Q = NOR(R, Q̄)
        { id: 'sr-w1', from: { nodeId: 'sr-r', pin: 'out' }, to: { nodeId: 'sr-or-top', pin: 'a' } },
        { id: 'sr-w2', from: { nodeId: 'sr-not-qb', pin: 'out' }, to: { nodeId: 'sr-or-top', pin: 'b' } },
        { id: 'sr-w3', from: { nodeId: 'sr-or-top', pin: 'out' }, to: { nodeId: 'sr-not-q', pin: 'in' } },
        { id: 'sr-w4', from: { nodeId: 'sr-not-q', pin: 'out' }, to: { nodeId: 'sr-q', pin: 'in' } },
        // Bottom NOR: Q̄ = NOR(S, Q)
        { id: 'sr-w5', from: { nodeId: 'sr-s', pin: 'out' }, to: { nodeId: 'sr-or-bot', pin: 'a' } },
        { id: 'sr-w6', from: { nodeId: 'sr-not-q', pin: 'out' }, to: { nodeId: 'sr-or-bot', pin: 'b' } },
        { id: 'sr-w7', from: { nodeId: 'sr-or-bot', pin: 'out' }, to: { nodeId: 'sr-not-qb', pin: 'in' } },
        { id: 'sr-w8', from: { nodeId: 'sr-not-qb', pin: 'out' }, to: { nodeId: 'sr-qb', pin: 'in' } },
      ],
    }),
  }),

  'ring-oscillator': Object.freeze({
    id: 'ring-oscillator',
    name: 'Ring Oscillator',
    description: '3-stage NOT feedback ring generating a continuous traveling clock wave.',
    recommendedPlaying: true,
    data: Object.freeze({
      schema: SCHEMA_ID,
      version: SCHEMA_VERSION,
      name: 'Ring Oscillator',
      nodes: [
        { id: 'ro-n1', type: 'NOT', x: 140, y: 120, label: 'INV 1', outputValue: 1 },
        { id: 'ro-n2', type: 'NOT', x: 380, y: 120, label: 'INV 2', outputValue: 0 },
        { id: 'ro-n3', type: 'NOT', x: 620, y: 120, label: 'INV 3', outputValue: 0 },
        { id: 'ro-t1', type: 'OUTPUT', x: 160, y: 300, label: 'TAP 1' },
        { id: 'ro-t2', type: 'OUTPUT', x: 400, y: 300, label: 'TAP 2' },
        { id: 'ro-t3', type: 'OUTPUT', x: 640, y: 300, label: 'TAP 3' },
      ],
      wires: [
        { id: 'ro-w1', from: { nodeId: 'ro-n1', pin: 'out' }, to: { nodeId: 'ro-n2', pin: 'in' } },
        { id: 'ro-w2', from: { nodeId: 'ro-n2', pin: 'out' }, to: { nodeId: 'ro-n3', pin: 'in' } },
        { id: 'ro-w3', from: { nodeId: 'ro-n3', pin: 'out' }, to: { nodeId: 'ro-n1', pin: 'in' } },
        { id: 'ro-w4', from: { nodeId: 'ro-n1', pin: 'out' }, to: { nodeId: 'ro-t1', pin: 'in' } },
        { id: 'ro-w5', from: { nodeId: 'ro-n2', pin: 'out' }, to: { nodeId: 'ro-t2', pin: 'in' } },
        { id: 'ro-w6', from: { nodeId: 'ro-n3', pin: 'out' }, to: { nodeId: 'ro-t3', pin: 'in' } },
      ],
    }),
  }),

  'mux-2to1': Object.freeze({
    id: 'mux-2to1',
    name: '2:1 Multiplexer',
    description: 'Selects between data inputs D0 and D1 based on control bit SEL.',
    recommendedPlaying: true,
    data: Object.freeze({
      schema: SCHEMA_ID,
      version: SCHEMA_VERSION,
      name: '2:1 Multiplexer',
      nodes: [
        { id: 'mx-d0', type: 'INPUT', x: 60, y: 80, label: 'D0', value: 1 },
        { id: 'mx-sel', type: 'INPUT', x: 60, y: 200, label: 'SEL', value: 0 },
        { id: 'mx-d1', type: 'INPUT', x: 60, y: 320, label: 'D1', value: 0 },
        { id: 'mx-not', type: 'NOT', x: 240, y: 160, label: '!SEL' },
        { id: 'mx-a0', type: 'AND', x: 440, y: 100, label: 'D0·!S' },
        { id: 'mx-a1', type: 'AND', x: 440, y: 280, label: 'D1·S' },
        { id: 'mx-or', type: 'OR', x: 660, y: 190, label: 'MUX' },
        { id: 'mx-out', type: 'OUTPUT', x: 860, y: 190, label: 'Y' },
      ],
      wires: [
        { id: 'mx-w1', from: { nodeId: 'mx-sel', pin: 'out' }, to: { nodeId: 'mx-not', pin: 'in' } },
        { id: 'mx-w2', from: { nodeId: 'mx-d0', pin: 'out' }, to: { nodeId: 'mx-a0', pin: 'a' } },
        { id: 'mx-w3', from: { nodeId: 'mx-not', pin: 'out' }, to: { nodeId: 'mx-a0', pin: 'b' } },
        { id: 'mx-w4', from: { nodeId: 'mx-d1', pin: 'out' }, to: { nodeId: 'mx-a1', pin: 'a' } },
        { id: 'mx-w5', from: { nodeId: 'mx-sel', pin: 'out' }, to: { nodeId: 'mx-a1', pin: 'b' } },
        { id: 'mx-w6', from: { nodeId: 'mx-a0', pin: 'out' }, to: { nodeId: 'mx-or', pin: 'a' } },
        { id: 'mx-w7', from: { nodeId: 'mx-a1', pin: 'out' }, to: { nodeId: 'mx-or', pin: 'b' } },
        { id: 'mx-w8', from: { nodeId: 'mx-or', pin: 'out' }, to: { nodeId: 'mx-out', pin: 'in' } },
      ],
    }),
  }),
});

export function getPreset(presetId) {
  return PRESETS[presetId] || null;
}

export function listPresets() {
  return Object.values(PRESETS);
}
