import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { activate, addLayer, createNetwork, forward, estimateArchitecture, preflightArchitecture, resolveBudget, parseDigitStream, parseModel, randomize, removeLayer, resizeInputs, resizeLayer, validateModel } from '../src/engine/index.js';

describe('numerical engine', () => {
  it('executes a hand-calculated linear model and records every step', () => {
    const model = parseModel(JSON.parse(readFileSync('examples/linear-calculation.json', 'utf8')));
    const trace = forward(model, [0.5, 0.8]);
    expect(trace.inputs).toEqual([0.5, 0.8]);
    expect(trace.layers[0].neurons[0]).toEqual({ weights: [2, 3], products: [1, 2.4000000000000004], weightedSum: 3.4000000000000004, bias: 1, preActivation: 4.4, output: 4.4 });
    expect(trace.outputs).toEqual([4.4]);
  });
  it('propagates activations through multiple layers', () => {
    const model = createNetwork([2, 2, 1]);
    model.layers[0] = { weights: [[1, -2], [-1, 3]], biases: [0.5, -0.5], activation: 'relu' };
    model.layers[1] = { weights: [[2, -1]], biases: [0.25], activation: 'linear' };
    const trace = forward(model, [2, 1]);
    expect(trace.layers[0].outputs).toEqual([0.5, 0.5]);
    expect(trace.layers[1].inputs).toEqual([0.5, 0.5]);
    expect(trace.outputs).toEqual([0.75]);
  });
  it.each([
    ['relu', -3, 0], ['relu', 3, 3], ['sigmoid', 0, .5], ['sigmoid', -1000, 0],
    ['sigmoid', 1000, 1], ['tanh', 0, 0], ['tanh', 1000, 1], ['linear', -2, -2],
  ] as const)('calculates %s(%s)', (fn, value, expected) => { expect(activate(value, fn)).toBe(expected); });
  it('rejects invalid input counts, nonfinite inputs, and arithmetic overflow', () => {
    const model = createNetwork([2, 1]);
    expect(() => forward(model, [1])).toThrow('exactly 2');
    expect(() => forward(model, [NaN, 1])).toThrow('finite');
    expect(() => forward(model, [Infinity, 1])).toThrow('finite');
    model.layers[0].weights[0][0] = Number.MAX_VALUE;
    expect(() => forward(model, [2, 1])).toThrow('overflow');
  });
  it('initializes finite Xavier weights without mutating the original', () => {
    const model = createNetwork([2, 3, 1]);
    model.layers[0].biases[0] = 7;
    const next = randomize(model, () => .75);
    expect(next.layers[0].weights[0][0]).toBeCloseTo(.5 * Math.sqrt(6 / 5));
    expect(next.layers[0].biases).toEqual([0, 0, 0]);
    expect(model.layers[0].weights[0]).toEqual([0, 0]);
    expect(model.layers[0].biases[0]).toBe(7);
    expect(() => randomize(model, () => 1)).toThrow('Random source');
  });
  it('keeps traces independent from later model and input edits', () => {
    const model = createNetwork([1, 1]); model.layers[0].weights[0][0] = 2;
    const inputs = [3]; const trace = forward(model, inputs);
    inputs[0] = 99; model.layers[0].weights[0][0] = 100;
    expect(trace.inputs).toEqual([3]);
    expect(trace.layers[0].neurons[0].weights).toEqual([2]);
    expect(trace.outputs).toEqual([6]);
  });
  it('imports every example, including the hand-specified XOR network', () => {
    for (const name of ['first-experiment', 'linear-calculation', 'xor'])
      expect(validateModel(JSON.parse(readFileSync(`examples/${name}.json`, 'utf8')))).toEqual([]);
    const xor = parseModel(JSON.parse(readFileSync('examples/xor.json', 'utf8')));
    expect(forward(xor, [0, 0]).outputs[0]).toBeLessThan(.01);
    expect(forward(xor, [1, 0]).outputs[0]).toBeGreaterThan(.99);
    expect(forward(xor, [0, 1]).outputs[0]).toBeGreaterThan(.99);
    expect(forward(xor, [1, 1]).outputs[0]).toBeLessThan(.01);
  });
});

describe('model validation and editing', () => {
  it('reports dimension, activation, and numerical errors with field paths', () => {
    const model = createNetwork([2, 1]);
    model.layers[0].weights = [[NaN]];
    model.layers[0].biases = [];
    (model.layers[0] as { activation: string }).activation = 'softmax';
    expect(validateModel(model).map(issue => issue.path)).toEqual(['layers[0].activation', 'layers[0].weights[0]', 'layers[0].weights[0][0]', 'layers[0].biases']);
    expect(() => parseModel(model)).toThrow('Expected 2 weights');
  });
  it('validates version, name, integer sizes, sparse arrays, and layer objects', () => {
    expect(validateModel(null)[0].path).toBe('model');
    expect(validateModel({ version: 2, name: '', inputSize: 2.5, layers: [] }).map(issue => issue.path)).toEqual(['version', 'name', 'inputSize', 'layers']);
    const sparse = createNetwork([1, 1]);
    sparse.layers[0].weights[0] = Array(1) as number[];
    expect(validateModel(sparse)[0].path).toBe('layers[0].weights[0][0]');
    expect(validateModel({ version: 1, name: 'x', inputSize: 1, layers: [null] })[0].path).toBe('layers[0]');
  });
  it('supports dimensions, layers, and parameter counts above the old architecture caps', () => {
    const large = createNetwork([128, 256, 128, 1]);
    expect(estimateArchitecture([128, 256, 128, 1]).parameters).toBeGreaterThan(32768);
    expect(forward(large, Array(128).fill(.5) as number[]).outputs).toEqual([0]);
    const deep = createNetwork(Array(26).fill(1) as number[]);
    expect(deep.layers).toHaveLength(25);
    expect(forward(deep, [.5]).layers).toHaveLength(25);
    expect(validateModel(large)).toEqual([]);
    expect(parseModel(JSON.parse(JSON.stringify(deep)))).toEqual(deep);
  });
  it('inserts, removes, and resizes layers while preserving overlapping parameters', () => {
    const model = createNetwork([2, 2, 1]); model.layers[1].weights = [[4, 5]];
    const inserted = addLayer(model, 3);
    expect(inserted.layers.map(layer => layer.weights.length)).toEqual([2, 3, 1]);
    expect(inserted.layers[2].weights).toEqual([[4, 5, 0]]);
    expect(removeLayer(inserted, 1)).toEqual(model);
    expect(resizeLayer(model, 0, 3).layers[1].weights).toEqual([[4, 5, 0]]);
    expect(resizeInputs(model, 3).layers[0].weights).toEqual([[0, 0, 0], [0, 0, 0]]);
    expect(model.layers[1].weights).toEqual([[4, 5]]);
    expect(() => removeLayer(createNetwork([2, 1]), 0)).toThrow('retain');
    expect(() => addLayer(model, 0)).toThrow();
    expect(() => resizeLayer(model, 99, 2)).toThrow('position');
  });
  it('normalizes imports and round-trips exact parameters through JSON', () => {
    const model = createNetwork([2, 1]); model.layers[0].weights = [[.123456789, -.3]];
    const parsed = parseModel({ ...model, extra: 'ignored' });
    expect(parsed).toEqual(model);
    expect(parseModel(JSON.parse(JSON.stringify(parsed)))).toEqual(model);
    parsed.layers[0].weights[0][0] = 9;
    expect(model.layers[0].weights[0][0]).toBe(.123456789);
  });
});

describe('configurable resource safeguards', () => {
  it('estimates allocation before building an exceptionally large model', () => {
    expect(estimateArchitecture([2, 3, 1])).toEqual({ parameters: 13, neurons: 6, layers: 2, estimatedMemoryBytes: 4832 });
    expect(() => createNetwork([1_000_000_000, 1_000_000_000])).toThrow('configured parameter budget');
    expect(() => preflightArchitecture([1000, 1000], { maxParameters: 2_000_000, memoryBytes: 1024 })).toThrow('estimated to require');
    expect(() => createNetwork([0, 1])).toThrow('positive safe integers');
    expect(() => createNetwork([1.5, 1])).toThrow('positive safe integers');
  });
  it('can raise or lower budgets without imposing any fixed architecture restriction', () => {
    expect(() => createNetwork([20, 20], 'large', { maxParameters: 400 })).toThrow('420');
    const model = createNetwork([20, 20], 'large', { maxParameters: 420, memoryBytes: 1_000_000 });
    expect(forward(model, Array(20).fill(1) as number[], { maxParameters: 420 }).outputs).toHaveLength(20);
    expect(() => parseModel(model, { maxParameters: 100 })).toThrow('configured parameter budget');
    expect(() => forward(model, Array(20).fill(1) as number[], { memoryBytes: 100 })).toThrow('memory budget');
    expect(() => resolveBudget({ memoryBytes: 0 })).toThrow();
    expect(() => resolveBudget({ executionTimeMs: Infinity })).toThrow();
  });
  it('rejects an over-budget structural edit without resizing or modifying the original', () => {
    const model = createNetwork([2, 2, 1]); const snapshot = structuredClone(model);
    expect(() => resizeInputs(model, 1_000_000)).toThrow('configured parameter budget');
    expect(() => addLayer(model, 1000, 'tanh', 1, { maxParameters: 100 })).toThrow('configured parameter budget');
    expect(() => resizeLayer(model, 0, 1000, { memoryBytes: 10000 })).toThrow('memory budget');
    expect(model).toEqual(snapshot);
  });
  it('enforces a configurable execution deadline and returns no partial result', () => {
    const model = createNetwork([64, 64]); let time = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => time++);
    try {
      expect(() => forward(model, Array(64).fill(.5) as number[], { executionTimeMs: 3 })).toThrow('time budget');
      expect(forward(model, Array(64).fill(.5) as number[], { executionTimeMs: 100 }).outputs).toHaveLength(64);
      expect(model.layers[0].weights[0][0]).toBe(0);
    } finally { clock.mockRestore(); }
  });
  it('enforces configurable numerical magnitude while always rejecting nonfinite values', () => {
    const model = createNetwork([1, 1]); model.layers[0].weights[0][0] = 2;
    expect(() => forward(model, [3], { maxAbsValue: 5 })).toThrow('Numerical magnitude');
    expect(forward(model, [3], { maxAbsValue: 10 }).outputs).toEqual([6]);
    expect(() => forward(model, [20], { maxAbsValue: 10 })).toThrow('Input absolute value');
    expect(() => parseModel(model, { maxAbsValue: 1 })).toThrow('maxAbsValue');
    expect(() => forward(model, [NaN], { maxAbsValue: Number.MAX_VALUE })).toThrow('finite');
  });
});

describe('fixed-width digit entry', () => {
  it('groups digits after 0. and preserves leading zeros', () => {
    expect(parseDigitStream('123456789', 3, 3)).toEqual([.123, .456, .789]);
    expect(parseDigitStream('005080', 3, 2)).toEqual([.005, .08]);
    expect(parseDigitStream('1234', 1)).toEqual([.1, .2, .3, .4]);
  });
  it.each([['12', 3, 1], ['12x456', 3, 2], ['0.123', 3, 1], ['123456', 3, 3], ['123', 0, 1], ['123', 13, 1]] as const)('rejects invalid digit entry %s', (digits, width, count) => { expect(() => parseDigitStream(digits, width, count)).toThrow(); });
  it('feeds grouped fractional weights and inputs into real execution', () => {
    const model = createNetwork([2, 1]);
    model.layers[0].weights[0] = parseDigitStream('500250', 3, 2);
    const trace = forward(model, parseDigitStream('400800', 3, 2));
    expect(trace.layers[0].neurons[0].products).toEqual([.2, .2]);
    expect(trace.outputs).toEqual([.4]);
  });
});
