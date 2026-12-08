import { describe, expect, it } from 'vitest';
import { browserApi } from '../src/web/browser-runtime.js';
import { createNetwork, type ExecutionTrace } from '../src/engine/index.js';
import type { StudioState } from '../src/server/app.js';

describe('hosted browser runtime', () => {
  it('runs real model calculations and supported chat commands without a server', async () => {
    const initial = await browserApi<StudioState>('/api/state');
    const model = createNetwork([2, 1], 'Browser calculation');
    model.layers[0].weights = [[2, 3]];
    model.layers[0].biases = [1];

    const applied = await browserApi<StudioState>('/api/model', 'PUT', { revision: initial.revision, model });
    const executed = await browserApi<StudioState>('/api/execute', 'POST', { revision: applied.revision, inputs: [0.5, 0.8] });
    expect(executed.execution?.outputs).toEqual([4.4]);

    const batch = await browserApi<StudioState & { batchExecution: ExecutionTrace[] }>('/api/execute-batch', 'POST', {
      revision: executed.revision,
      chunks: [[0.5, 0.8], [1, 2]],
    });
    expect(batch.batchExecution.map(trace => trace.outputs[0])).toEqual([4.4, 9]);

    const chat = await browserApi<StudioState & { message: string }>('/api/chat', 'POST', {
      revision: batch.revision,
      text: 'Change the activation function to ReLU',
    });
    expect(chat.model.layers[0].activation).toBe('relu');
    expect(chat.message).toContain('Changed all layers');
  });
});
