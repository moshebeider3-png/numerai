import type { Activation, NetworkModel } from './types.js';
import { parseDigitStream } from './digits.js';
import { preflightArchitecture, type BudgetOptions } from './resources.js';
import { assertModel } from './validation.js';

export const ENTRY_SIZES = [2, 4, 8, 16, 32, 64] as const;
/** Dimensions used by the simple digit builder; the general engine stays dynamic. */
export const SIMPLE_INPUT_SIZE = 4;
export const SIMPLE_MAX_HIDDEN_NEURONS = 4;
export function digitsForEntrySize(size: number): number {
  if (!ENTRY_SIZES.includes(size as never)) throw new Error('Choose a supported entry size: 2, 4, 8, 16, 32, or 64.');
  return Math.log2(size);
}
export interface DigitLayer { digits: string; activation: Activation }
export function layerEntryProgress(digits: string, width: number, inputs: number) {
  if (!/^\d*$/.test(digits)) throw new Error('Type digits 0–9 only. The 0. prefix is provided.');
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(inputs) || inputs < 1) throw new Error('Use positive integer dimensions and digit widths.');
  const numbers = Math.floor(digits.length / width);
  const completedNeurons = Math.floor(numbers / (inputs + 1));
  const position = numbers % (inputs + 1);
  const partialDigits = digits.length % width;
  return {
    numbers, completedNeurons, position, partialDigits,
    nextNeuron: completedNeurons + 1,
    nextField: position < inputs ? `Weight ${position + 1} of ${inputs}` : 'Bias',
    complete: digits.length > 0 && partialDigits === 0 && position === 0,
  };
}
export function requireCompleteLayer(digits: string, width: number, inputs: number): number {
  const progress = layerEntryProgress(digits, width, inputs);
  if (!digits) throw new Error('Enter at least one neuron, including all its weights and its bias.');
  if (progress.partialDigits) throw new Error(`Complete the current number: ${width} digits are required.`);
  if (progress.position !== 0) throw new Error(`Neuron ${progress.nextNeuron} is incomplete. Enter all ${inputs} weights and its bias before starting a new layer or saving.`);
  return progress.completedNeurons;
}
export function modelFromDigitLayers(inputSize: number, layers: DigitLayer[], width: number, name: string, budget?: BudgetOptions): NetworkModel {
  const sizes = [inputSize];
  for (const layer of layers) sizes.push(requireCompleteLayer(layer.digits, width, sizes[sizes.length - 1]));
  preflightArchitecture(sizes, budget);
  const model: NetworkModel = {
    version: 1, name, inputSize,
    layers: layers.map((layer, i) => {
      const values = parseDigitStream(layer.digits, width);
      const columns = sizes[i];
      return {
        activation: layer.activation,
        weights: Array.from({ length: sizes[i + 1] }, (_, n) => values.slice(n * (columns + 1), n * (columns + 1) + columns)),
        biases: Array.from({ length: sizes[i + 1] }, (_, n) => values[n * (columns + 1) + columns]),
      };
    }),
  };
  assertModel(model, budget);
  return model;
}
