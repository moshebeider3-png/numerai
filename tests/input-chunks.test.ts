import { describe, expect, it } from 'vitest';
import { chunkInputSequence } from '../src/engine/index.js';

describe('variable-length input chunks', () => {
  it('keeps a matching input vector unchanged', () => {
    expect(chunkInputSequence([1, 2, 3], 3)).toEqual({
      originalSize: 3, inputSize: 3, paddingCount: 0,
      chunks: [{ index: 0, start: 0, end: 3, values: [1, 2, 3], paddingCount: 0 }],
    });
  });

  it('pads short messages with zeros at the end of their chunk', () => {
    expect(chunkInputSequence([42], 3)).toEqual({
      originalSize: 1, inputSize: 3, paddingCount: 2,
      chunks: [{ index: 0, start: 0, end: 1, values: [42, 0, 0], paddingCount: 2 }],
    });
  });

  it('processes every item across multiple chunks and pads only the last chunk', () => {
    const result = chunkInputSequence([1, 2, 3, 4, 5, 6, 7], 3);
    expect(result.chunks.map(chunk => chunk.values)).toEqual([[1, 2, 3], [4, 5, 6], [7, 0, 0]]);
    expect(result.paddingCount).toBe(2);
    expect(result.chunks.flatMap(chunk => chunk.values.slice(0, chunk.values.length - chunk.paddingCount))).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('runs an empty sequence as one zero-filled chunk', () => {
    expect(chunkInputSequence([], 2).chunks[0].values).toEqual([0, 0]);
  });

  it('rejects nonfinite values and obeys configured resource budgets', () => {
    expect(() => chunkInputSequence([Number.NaN], 1)).toThrow(/finite numbers/);
    expect(() => chunkInputSequence([1], 0)).toThrow(/positive safe integer/);
    expect(() => chunkInputSequence(Array(10).fill(1), 2, { memoryBytes: 1024 })).toThrow(/configured memory budget/);
  });
});
