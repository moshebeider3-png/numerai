/** Resource policy is runtime configuration, never part of a model's architecture. */
export interface ResourceBudget {
  memoryBytes: number;
  maxParameters: number;
  executionTimeMs: number;
  maxAbsValue: number;
}
export interface ResourceEstimate {
  parameters: number;
  neurons: number;
  layers: number;
  estimatedMemoryBytes: number;
}
export const DEFAULT_RESOURCE_BUDGET: Readonly<ResourceBudget> = Object.freeze({
  memoryBytes: 128 * 1024 * 1024,
  maxParameters: 1_000_000,
  executionTimeMs: 2000,
  maxAbsValue: Number.MAX_VALUE,
});
export type BudgetOptions = Partial<ResourceBudget>;
export class ResourceBudgetError extends Error {
  constructor(message: string, public estimate?: ResourceEstimate) { super(message); this.name = 'ResourceBudgetError'; }
}
export function resolveBudget(options: BudgetOptions = {}): ResourceBudget {
  const budget = { ...DEFAULT_RESOURCE_BUDGET, ...options };
  for (const key of ['memoryBytes', 'maxParameters'] as const)
    if (!Number.isSafeInteger(budget[key]) || budget[key] < 1) throw new Error(`${key} must be a positive safe integer.`);
  if (!Number.isFinite(budget.executionTimeMs) || budget.executionTimeMs <= 0)
    throw new Error('executionTimeMs must be a positive finite number.');
  if (!Number.isFinite(budget.maxAbsValue) || budget.maxAbsValue <= 0)
    throw new Error('maxAbsValue must be a positive finite number.');
  return budget;
}
export function assertDimension(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('Architecture dimensions must be positive safe integers.');
}
/** Conservative allowance for the model, cloned parameters, product traces, and JS object/array overhead. */
export function estimateArchitecture(sizes: readonly number[]): ResourceEstimate {
  if (sizes.length < 2) throw new Error('Specify inputs and at least one dense output layer.');
  sizes.forEach(assertDimension);
  let parameters = 0;
  let neurons = sizes[0];
  for (let i = 1; i < sizes.length; i++) {
    parameters += sizes[i] * (sizes[i - 1] + 1);
    neurons += sizes[i];
  }
  const estimatedMemoryBytes = parameters * 96 + neurons * 256 + (sizes.length - 1) * 1024;
  return { parameters, neurons, layers: sizes.length - 1, estimatedMemoryBytes };
}
export function checkResourceBudget(estimate: ResourceEstimate, options: BudgetOptions = {}): void {
  const budget = resolveBudget(options);
  if (!Number.isSafeInteger(estimate.parameters) || estimate.parameters > budget.maxParameters)
    throw new ResourceBudgetError(`Model requires ${estimate.parameters.toLocaleString('en-US')} weights and biases; the configured parameter budget is ${budget.maxParameters.toLocaleString('en-US')}. Increase maxParameters / --max-parameters or choose a smaller model. No model was modified.`, estimate);
  if (!Number.isSafeInteger(estimate.estimatedMemoryBytes) || estimate.estimatedMemoryBytes > budget.memoryBytes)
    throw new ResourceBudgetError(`Model is estimated to require ${(estimate.estimatedMemoryBytes / 1048576).toFixed(2)} MiB for parameters and execution traces; the configured memory budget is ${(budget.memoryBytes / 1048576).toFixed(2)} MiB. Increase memoryBytes / --max-memory-mb if your system has sufficient memory. No model was modified.`, estimate);
}
export function preflightArchitecture(sizes: readonly number[], budget?: BudgetOptions): ResourceEstimate {
  const estimate = estimateArchitecture(sizes);
  checkResourceBudget(estimate, budget);
  return estimate;
}
