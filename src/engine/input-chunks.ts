import { ResourceBudgetError, preflightArchitecture, resolveBudget, type BudgetOptions } from './resources.js';

export interface InputChunk {
  index: number;
  start: number;
  end: number;
  values: number[];
  paddingCount: number;
}

export interface ChunkedInput {
  originalSize: number;
  inputSize: number;
  paddingCount: number;
  chunks: InputChunk[];
}

/** Splits an input sequence into fixed-width windows, padding only each incomplete window's tail. */
export function chunkInputSequence(values: readonly number[], inputSize: number, options?: BudgetOptions): ChunkedInput {
  const budget = resolveBudget(options);
  preflightArchitecture([inputSize, 1], budget);
  if (!Array.isArray(values) || values.some(value => !Number.isFinite(value))) throw new Error('Input values must be finite numbers.');
  const chunkCount = Math.max(1, Math.ceil(values.length / inputSize));
  const allocatedValues = chunkCount * inputSize;
  if (!Number.isSafeInteger(allocatedValues) || allocatedValues * 8 > budget.memoryBytes / 2)
    throw new ResourceBudgetError(`Chunked input is estimated to require ${(allocatedValues * 8 / 1048576).toFixed(2)} MiB; the configured memory budget is ${(budget.memoryBytes / 1048576).toFixed(2)} MiB.`);

  const chunks: InputChunk[] = [];
  for (let start = 0; start < values.length || (values.length === 0 && start === 0); start += inputSize) {
    const end = Math.min(start + inputSize, values.length);
    const actual = values.slice(start, end);
    const paddingCount = inputSize - actual.length;
    chunks.push({ index: chunks.length, start, end, values: [...actual, ...Array<number>(paddingCount).fill(0)], paddingCount });
  }
  return { originalSize: values.length, inputSize, paddingCount: chunks.reduce((sum, chunk) => sum + chunk.paddingCount, 0), chunks };
}
