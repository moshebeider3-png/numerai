import { ACTIVATIONS, type NetworkModel } from './types.js';
import { estimateArchitecture, checkResourceBudget, resolveBudget, type BudgetOptions } from './resources.js';

export interface ValidationIssue { path: string; message: string }
export class ModelValidationError extends Error {
  constructor(public issues: ValidationIssue[]) {
    super(issues.map(issue => `${issue.path}: ${issue.message}`).join('\n'));
    this.name = 'ModelValidationError';
  }
}
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const size = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function validateModel(value: unknown, budget?: BudgetOptions): ValidationIssue[] {
  const policy = resolveBudget(budget);
  const issues: ValidationIssue[] = [];
  const add = (path: string, message: string) => issues.push({ path, message });
  if (!record(value)) return [{ path: 'model', message: 'Expected a JSON object.' }];
  if (value.version !== 1) add('version', 'Expected model version 1.');
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 100)
    add('name', 'Enter a name with 1–100 characters.');
  if (!size(value.inputSize)) add('inputSize', 'Expected a positive safe integer.');
  if (!Array.isArray(value.layers) || value.layers.length < 1) {
    add('layers', 'Expected at least one dense layer, including the output layer.');
    return issues;
  }
  // Preflight shape before walking individual parameters or cloning the model.
  if (size(value.inputSize) && value.layers.every(layer => record(layer) && Array.isArray(layer.weights) && layer.weights.length > 0)) {
    try {
      const sizes = [value.inputSize, ...value.layers.map(layer => (layer as { weights: unknown[] }).weights.length)];
      const estimate = estimateArchitecture(sizes);
      const actualParameters = value.layers.reduce((total, layer) => total + layer.weights.reduce((sum: number, row: unknown) => sum + (Array.isArray(row) ? row.length : 0), 0) + (Array.isArray(layer.biases) ? layer.biases.length : 0), 0);
      if (actualParameters > estimate.parameters) {
        estimate.estimatedMemoryBytes += (actualParameters - estimate.parameters) * 96;
        estimate.parameters = actualParameters;
      }
      checkResourceBudget(estimate, budget);
    } catch (error) {
      add('resources', error instanceof Error ? error.message : 'Resource budget exceeded.');
      return issues;
    }
  }
  let previous = value.inputSize;
  Array.from(value.layers).forEach((layer: unknown, i: number) => {
    const path = `layers[${i}]`;
    if (!record(layer)) { add(path, 'Expected a dense layer object.'); previous = undefined; return; }
    if (!ACTIVATIONS.includes(layer.activation as never)) add(`${path}.activation`, 'Choose relu, sigmoid, tanh, or linear.');
    if (!Array.isArray(layer.weights) || !size(layer.weights.length)) {
      add(`${path}.weights`, 'Expected at least one row, one per neuron.');
      previous = undefined;
      return;
    }
    Array.from(layer.weights).forEach((row: unknown, j: number) => {
      const rowPath = `${path}.weights[${j}]`;
      if (!Array.isArray(row)) { add(rowPath, 'Expected an array of weights.'); return; }
      if (row.length !== previous) add(rowPath, `Expected ${previous ?? 'a valid previous layer size'} weights.`);
      Array.from(row).forEach((weight: unknown, k: number) => {
        if (!finite(weight)) add(`${rowPath}[${k}]`, 'Expected a finite number.');
        else if (Math.abs(weight) > policy.maxAbsValue) add(`${rowPath}[${k}]`, `Absolute value exceeds configured maxAbsValue ${policy.maxAbsValue}.`);
      });
    });
    if (!Array.isArray(layer.biases) || layer.biases.length !== layer.weights.length)
      add(`${path}.biases`, `Expected ${layer.weights.length} biases.`);
    if (Array.isArray(layer.biases)) {
      Array.from(layer.biases).forEach((bias: unknown, j: number) => {
        if (!finite(bias)) add(`${path}.biases[${j}]`, 'Expected a finite number.');
        else if (Math.abs(bias) > policy.maxAbsValue) add(`${path}.biases[${j}]`, `Absolute value exceeds configured maxAbsValue ${policy.maxAbsValue}.`);
      });
    }
    previous = layer.weights.length;
  });
  return issues;
}

export function assertModel(value: unknown, budget?: BudgetOptions): asserts value is NetworkModel {
  const issues = validateModel(value, budget);
  if (issues.length) throw new ModelValidationError(issues);
}

export function parseModel(value: unknown, budget?: BudgetOptions): NetworkModel {
  assertModel(value, budget);
  // Strip unrelated fields; do not retain objects supplied by the caller.
  return {
    version: 1, name: value.name, inputSize: value.inputSize,
    layers: value.layers.map(layer => ({
      activation: layer.activation, biases: [...layer.biases], weights: layer.weights.map(row => [...row]),
    })),
  };
}
