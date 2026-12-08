import { describe, expect, it } from 'vitest';
import { digitsForEntrySize, layerEntryProgress, modelFromDigitLayers, requireCompleteLayer, forward } from '../src/engine/index.js';

describe('simple sequential weight and bias entry', () => {
  it.each([[2, 1], [4, 2], [8, 3], [16, 4], [32, 5], [64, 6]])('maps size %s to %s digits', (size, digits) => { expect(digitsForEntrySize(size)).toBe(digits); });
  it('moves from weights to bias, then to the next neuron', () => {
    expect(layerEntryProgress('', 3, 2).nextField).toBe('Weight 1 of 2');
    expect(layerEntryProgress('500', 3, 2).nextField).toBe('Weight 2 of 2');
    expect(layerEntryProgress('500250', 3, 2).nextField).toBe('Bias');
    expect(layerEntryProgress('500250100', 3, 2)).toMatchObject({ completedNeurons: 1, nextNeuron: 2, complete: true });
  });
  it('cannot finish a layer with partial weights, no bias, partial bias, or no neurons', () => {
    for (const digits of ['', '50', '500', '500250', '5002501', '500250100200']) expect(() => requireCompleteLayer(digits, 3, 2)).toThrow();
    expect(() => requireCompleteLayer('500250', 3, 2)).toThrow('bias');
    expect(requireCompleteLayer('500250100200100050', 3, 2)).toBe(2);
  });
  it('builds and executes actual multilayer weights followed by biases', () => {
    const model = modelFromDigitLayers(2, [{ digits: '500250100', activation: 'relu' }, { digits: '600200', activation: 'linear' }], 3, 'Sequential');
    expect(model.layers[0].weights).toEqual([[.5, .25]]); expect(model.layers[0].biases).toEqual([.1]);
    expect(model.layers[1].weights).toEqual([[.6]]); expect(model.layers[1].biases).toEqual([.2]);
    expect(forward(model, [.4, .8]).outputs).toEqual([.5]);
  });
  it('checks resources and prevents incomplete later layers from being dropped', () => {
    expect(() => modelFromDigitLayers(2, [{ digits: '500250100', activation: 'relu' }, { digits: '600', activation: 'linear' }], 3, 'Invalid')).toThrow('bias');
    expect(() => modelFromDigitLayers(2, [{ digits: '500250100', activation: 'relu' }], 3, 'Budget', { maxParameters: 2 })).toThrow('parameter budget');
    expect(() => layerEntryProgress('50x', 3, 2)).toThrow('digits');
  });
});
