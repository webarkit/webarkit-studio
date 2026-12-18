import { describe, expect, it } from 'vitest';
import { canWire, wireKey, wireReplaces, wireStates, type WireEnd } from '../../src/editor/wiring';

const out = (nodeId: string, key: string, type: WireEnd['type']): WireEnd => ({ nodeId, key, side: 'output', type });
const inp = (nodeId: string, key: string, type: WireEnd['type']): WireEnd => ({ nodeId, key, side: 'input', type });

describe('canWire', () => {
  it('takes a number output into a number input, not a vector3 one, and any takes it', () => {
    const o = out('a', 'v', 'number');
    expect(canWire(o, inp('b', 'x', 'number'))).toBe(true);
    expect(canWire(o, inp('b', 'x', 'vector3'))).toBe(false);
    expect(canWire(o, inp('b', 'x', 'any'))).toBe(true);
  });

  it('does not take an any output into a number input', () => {
    expect(canWire(out('a', 'v', 'any'), inp('b', 'x', 'number'))).toBe(false);
  });

  it('is order-agnostic: the output may come as either argument', () => {
    const o = out('a', 'v', 'number');
    const i = inp('b', 'x', 'number');
    expect(canWire(o, i)).toBe(canWire(i, o));
    expect(canWire(i, o)).toBe(true);
    // The type direction holds in the swapped order too.
    expect(canWire(inp('b', 'x', 'number'), out('a', 'v', 'any'))).toBe(false);
    expect(canWire(inp('b', 'x', 'any'), out('a', 'v', 'number'))).toBe(true);
  });

  it('never pairs two outputs or two inputs', () => {
    expect(canWire(out('a', 'v', 'number'), out('b', 'v', 'number'))).toBe(false);
    expect(canWire(inp('a', 'v', 'number'), inp('b', 'v', 'number'))).toBe(false);
  });

  it('refuses an output and an input of the same node', () => {
    expect(canWire(out('a', 'v', 'number'), inp('a', 'x', 'number'))).toBe(false);
    expect(canWire(inp('a', 'x', 'number'), out('a', 'v', 'number'))).toBe(false);
  });

  it('matches a plugin socket type only to itself and to any', () => {
    expect(canWire(out('a', 'v', 'p.thing'), inp('b', 'x', 'p.thing'))).toBe(true);
    expect(canWire(out('a', 'v', 'p.thing'), inp('b', 'x', 'p.other'))).toBe(false);
    expect(canWire(out('a', 'v', 'p.thing'), inp('b', 'x', 'any'))).toBe(true);
  });

  it('handles the ports of a macro node like any other', () => {
    expect(canWire(out('m1', 'result', 'number'), inp('b', 'x', 'number'))).toBe(true);
    expect(canWire(out('a', 'v', 'number'), inp('m1', 'amount', 'number'))).toBe(true);
    expect(canWire(out('m1', 'result', 'number'), inp('m1', 'amount', 'number'))).toBe(false);
  });
});

describe('wireKey', () => {
  it('tells the sides apart: a node may have an input and an output of one name', () => {
    expect(wireKey(out('a', 'v', 'number'))).not.toBe(wireKey(inp('a', 'v', 'number')));
    expect(wireKey(out('a', 'v', 'number'))).toBe(wireKey(out('a', 'v', 'vector3')));
  });

  it('does not confuse ids and keys that join to the same text', () => {
    expect(wireKey(out('a', 'bc', 'number'))).not.toBe(wireKey(out('ab', 'c', 'number')));
    // Ids and port names are free strings: no separator is safe in them.
    expect(wireKey(inp('a', 'b\u0000input\u0000k', 'number'))).not.toBe(wireKey(inp('a\u0000input\u0000b', 'k', 'number')));
  });
});

describe('wireStates', () => {
  const from = out('a', 'v', 'number');
  const candidates: WireEnd[] = [
    from,
    out('a', 'w', 'number'),
    inp('a', 'x', 'number'),
    out('b', 'v', 'number'),
    inp('b', 'x', 'number'),
    inp('b', 'y', 'vector3'),
    inp('c', 'z', 'any'),
    inp('c', 'v', 'number'),
  ];

  it('marks the picked end from, the compatible inputs of other nodes target, and the rest away', () => {
    const states = wireStates(from, candidates);
    expect(states).toBeInstanceOf(Map);
    expect(states.get(wireKey(from))).toBe('from');
    expect(states.get(wireKey(inp('b', 'x', 'number')))).toBe('target');
    expect(states.get(wireKey(inp('c', 'z', 'any')))).toBe('target');
    expect(states.get(wireKey(inp('c', 'v', 'number')))).toBe('target');
    expect(states.get(wireKey(inp('b', 'y', 'vector3')))).toBe('away');
    expect(states.get(wireKey(inp('a', 'x', 'number')))).toBe('away');
    expect(states.get(wireKey(out('a', 'w', 'number')))).toBe('away');
    expect(states.get(wireKey(out('b', 'v', 'number')))).toBe('away');
    expect(states.size).toBe(candidates.length);
  });

  it('answers as canWire does for every candidate, picked from either side', () => {
    for (const start of candidates) {
      const states = wireStates(start, candidates);
      for (const c of candidates) {
        const want = wireKey(c) === wireKey(start) ? 'from' : canWire(start, c) ? 'target' : 'away';
        expect(states.get(wireKey(c)), `${wireKey(start)} -> ${wireKey(c)}`).toBe(want);
      }
    }
  });

  it('keeps a node with an input and an output of one name apart', () => {
    const both = [out('b', 'v', 'number'), inp('b', 'v', 'number')];
    const states = wireStates(from, both);
    expect(states.get(wireKey(both[0]))).toBe('away');
    expect(states.get(wireKey(both[1]))).toBe('target');
  });

  it('holds a port named like an Object.prototype member, in a Map', () => {
    const ports = ['__proto__', 'constructor', 'toString'];
    const cands = ports.map((k) => inp('b', k, 'number'));
    const states = wireStates(from, cands);
    for (const c of cands) expect(states.get(wireKey(c)), c.key).toBe('target');
    expect(states.size).toBe(3);
    // A port called __proto__ picked as the start does not break it either.
    const start = out('p', '__proto__', 'number');
    expect(wireStates(start, [start, ...cands]).get(wireKey(start))).toBe('from');
  });
});

describe('wireReplaces', () => {
  const single = { ...inp('b', 'x', 'number'), multiple: false };
  const links = [{ id: 'l1', source: 'a', target: 'b', targetInput: 'x' }];

  it('is true for a single input that another wire feeds', () => {
    expect(wireReplaces(single, links)).toBe(true);
  });

  it('is false for a multiple input', () => {
    expect(wireReplaces({ ...single, multiple: true }, links)).toBe(false);
  });

  it('is false for a free input, and for a link into another input or node', () => {
    expect(wireReplaces(single, [])).toBe(false);
    expect(wireReplaces(single, [{ id: 'l', source: 'a', target: 'b', targetInput: 'y' }])).toBe(false);
    expect(wireReplaces(single, [{ id: 'l', source: 'a', target: 'c', targetInput: 'x' }])).toBe(false);
  });

  it('is false when the only link is the dragged one (a detached wire on its own input)', () => {
    expect(wireReplaces(single, links, 'l1')).toBe(false);
    expect(wireReplaces(single, [...links, { id: 'l2', source: 'c', target: 'b', targetInput: 'x' }], 'l1')).toBe(true);
  });

  it('is false for an output', () => {
    expect(wireReplaces(out('a', 'v', 'number'), [{ id: 'l', source: 'a', target: 'b', targetInput: 'v' }])).toBe(false);
  });
});
