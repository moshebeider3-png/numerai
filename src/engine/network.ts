import type { Activation, ExecutionTrace, NetworkModel } from './types.js';
import { assertModel, parseModel } from './validation.js';
import { assertDimension, preflightArchitecture, resolveBudget, ResourceBudgetError, type BudgetOptions } from './resources.js';

export function activate(value: number, activation: Activation): number {
  switch (activation) {
    case 'relu': return Math.max(0, value);
    case 'sigmoid': return value >= 0 ? 1 / (1 + Math.exp(-value)) : Math.exp(value) / (1 + Math.exp(value));
    case 'tanh': return Math.tanh(value);
    case 'linear': return value;
    default: throw new Error(`Unsupported activation: ${String(activation)}`);
  }
}

export function forward(model: NetworkModel, inputs: number[], options?: BudgetOptions): ExecutionTrace {
  const budget = resolveBudget(options);
  assertModel(model, budget);
  if (!Array.isArray(inputs) || inputs.length !== model.inputSize || !Array.from(inputs).every(value => typeof value === 'number' && Number.isFinite(value)))
    throw new Error(`Enter exactly ${model.inputSize} finite numerical inputs.`);
  if (inputs.some(value => Math.abs(value) > budget.maxAbsValue)) throw new ResourceBudgetError(`Input absolute value exceeds configured maxAbsValue ${budget.maxAbsValue}.`);
  let current = [...inputs];
  const started = performance.now();
  let operations = 0;
  const checkTime = () => {
    if (performance.now() - started > budget.executionTimeMs)
      throw new ResourceBudgetError(`Forward execution exceeded the configured ${budget.executionTimeMs} ms time budget. Increase executionTimeMs / --execution-timeout-ms or choose a smaller model. No partial execution result was saved.`);
  };
  const layers = model.layers.map((layer, index) => {
    checkTime();
    const layerInputs = [...current];
    const neurons = layer.weights.map((weights, i) => {
      const products = weights.map((weight, j) => {
        if ((operations++ & 255) === 0) checkTime();
        return weight * layerInputs[j];
      });
      const weightedSum = products.reduce((sum, product) => sum + product, 0);
      const bias = layer.biases[i];
      const preActivation = weightedSum + bias;
      const output = activate(preActivation, layer.activation);
      if (![...products, weightedSum, preActivation, output].every(Number.isFinite))
        throw new Error(`Numerical overflow in layer ${index + 1}, neuron ${i + 1}. Use smaller inputs or parameters.`);
      if ([...products, weightedSum, preActivation, output].some(value => Math.abs(value) > budget.maxAbsValue))
        throw new ResourceBudgetError(`Numerical magnitude in layer ${index + 1}, neuron ${i + 1} exceeds configured maxAbsValue ${budget.maxAbsValue}. No partial execution result was saved.`);
      return { weights: [...weights], products, weightedSum, bias, preActivation, output };
    });
    current = neurons.map(neuron => neuron.output);
    return { index, inputs: layerInputs, activation: layer.activation, neurons, outputs: [...current] };
  });
  checkTime();
  return { inputs: [...inputs], layers, outputs: [...current] };
}

export function createNetwork(sizes: number[], name = 'Untitled network', budget?: BudgetOptions): NetworkModel {
  preflightArchitecture(sizes, budget);
  const model: NetworkModel = {
    version: 1, name, inputSize: sizes[0],
    layers: sizes.slice(1).map((n, i) => ({
      weights: Array.from({ length: n }, () => Array(sizes[i]).fill(0) as number[]),
      biases: Array(n).fill(0) as number[], activation: i === sizes.length - 2 ? 'linear' : 'tanh',
    })),
  };
  assertModel(model, budget);
  return model;
}

export function randomize(model: NetworkModel, random: () => number = Math.random, budget?: BudgetOptions): NetworkModel {
  const next = parseModel(model, budget);
  next.layers.forEach(layer => {
    const scale = Math.sqrt(6 / (layer.weights[0].length + layer.weights.length));
    layer.weights = layer.weights.map(row => row.map(() => {
      const value = random();
      if (!Number.isFinite(value) || value < 0 || value >= 1) throw new Error('Random source must produce values in [0, 1).');
      return (2 * value - 1) * scale;
    }));
    layer.biases.fill(0);
  });
  assertModel(next, budget);
  return next;
}

/** Insert before the output by default, preserving existing parameters and zero-filling new connections. */
export function addLayer(model: NetworkModel, neurons = 3, activation: Activation = 'tanh', index = model.layers.length - 1, budget?: BudgetOptions): NetworkModel {
  assertModel(model, budget);
  if (!Number.isInteger(index) || index < 0 || index > model.layers.length) throw new Error('Invalid layer position.');
  const sizes = [model.inputSize, ...model.layers.map(layer => layer.weights.length)];
  sizes.splice(index + 1, 0, neurons);
  preflightArchitecture(sizes, budget);
  const next = parseModel(model, budget);
  const inputSize = index === 0 ? next.inputSize : next.layers[index - 1].weights.length;
  const layer = createNetwork([inputSize, neurons], 'New layer', budget).layers[0];
  layer.activation = activation;
  next.layers.splice(index, 0, layer);
  if (next.layers[index + 1]) next.layers[index + 1].weights = next.layers[index + 1].weights.map(row =>
    Array.from({ length: neurons }, (_, j) => row[j] ?? 0));
  assertModel(next, budget);
  return next;
}

export function removeLayer(model: NetworkModel, index: number, budget?: BudgetOptions): NetworkModel {
  assertModel(model, budget);
  const sizes = [model.inputSize, ...model.layers.map(layer => layer.weights.length)];
  if (model.layers.length === 1) throw new Error('A network must retain at least one output layer.');
  if (!Number.isInteger(index) || index < 0 || index >= model.layers.length) throw new Error('Invalid layer position.');
  sizes.splice(index + 1, 1);
  preflightArchitecture(sizes, budget);
  const next = parseModel(model, budget);
  if (next.layers.length === 1) throw new Error('A network must retain at least one output layer.');
  if (!Number.isInteger(index) || index < 0 || index >= next.layers.length) throw new Error('Invalid layer position.');
  next.layers.splice(index, 1);
  const inputSize = index === 0 ? next.inputSize : next.layers[index - 1].weights.length;
  if (next.layers[index]) next.layers[index].weights = next.layers[index].weights.map(row =>
    Array.from({ length: inputSize }, (_, j) => row[j] ?? 0));
  assertModel(next, budget);
  return next;
}

export function resizeLayer(model: NetworkModel, index: number, neurons: number, budget?: BudgetOptions): NetworkModel {
  assertModel(model, budget);
  if (!Number.isInteger(index) || index < 0 || index >= model.layers.length) throw new Error('Invalid layer position.');
  assertDimension(neurons);
  const sizes = [model.inputSize, ...model.layers.map(layer => layer.weights.length)];
  sizes[index + 1] = neurons;
  preflightArchitecture(sizes, budget);
  const next = parseModel(model, budget);
  const layer = next.layers[index];
  const inputSize = index === 0 ? next.inputSize : next.layers[index - 1].weights.length;
  layer.weights = Array.from({ length: neurons }, (_, j) => layer.weights[j] ?? Array(inputSize).fill(0) as number[]);
  layer.biases = Array.from({ length: neurons }, (_, j) => layer.biases[j] ?? 0);
  if (next.layers[index + 1]) next.layers[index + 1].weights = next.layers[index + 1].weights.map(row =>
    Array.from({ length: neurons }, (_, j) => row[j] ?? 0));
  assertModel(next, budget);
  return next;
}

export function resizeInputs(model: NetworkModel, inputs: number, budget?: BudgetOptions): NetworkModel {
  assertModel(model, budget);
  assertDimension(inputs);
  preflightArchitecture([inputs, ...model.layers.map(layer => layer.weights.length)], budget);
  const next = parseModel(model, budget);
  next.inputSize = inputs;
  next.layers[0].weights = next.layers[0].weights.map(row => Array.from({ length: inputs }, (_, j) => row[j] ?? 0));
  assertModel(next, budget);
  return next;
}
