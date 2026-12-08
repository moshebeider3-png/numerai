import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStudio, type StudioState } from '../src/server/app.js';
import { createNetwork } from '../src/engine/index.js';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';

let studio: Awaited<ReturnType<typeof createStudio>>;
let base: string;
let directory: string;
async function request(path: string, method = 'GET', body?: unknown, headers?: Record<string, string>) {
  const response = await fetch(base + path, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, data: await response.json() };
}
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'numerai-api-test-'));
  studio = await createStudio({ maxRequestBytes: 1_048_576, dataDir: directory });
  await new Promise<void>(resolve => studio.server.listen(0, '127.0.0.1', resolve));
  const address = studio.server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});
afterEach(async () => { await studio.close(); if (directory.startsWith(path.join(tmpdir(), 'numerai-api-test-'))) await rm(directory, { recursive: true, force: true }); });

describe('local server integration', () => {
  it('connects chat, parameter editing, execution, explanation, and export to one state', async () => {
    let state = (await request('/api/state')).data as StudioState;
    const created = await request('/api/chat', 'POST', { text: 'Create a network with layers 2, 1.', revision: state.revision });
    expect(created.status).toBe(200); state = created.data;
    state.model.layers[0].weights = [[2, 3]]; state.model.layers[0].biases = [1];
    state = (await request('/api/model', 'PUT', { model: state.model, revision: state.revision })).data;
    const run = await request('/api/chat', 'POST', { text: 'Run the model with inputs 0.5 and 0.8.', revision: state.revision });
    expect(run.data.execution.outputs).toEqual([4.4]); state = run.data;
    const explain = await request('/api/chat', 'POST', { text: 'Explain how the output was calculated.', revision: state.revision });
    expect(explain.data.message).toContain('bias 1 = 4.4');
    const save = await request('/api/chat', 'POST', { text: 'Save this model.', revision: state.revision });
    expect(save.data.action).toBe('export'); expect(save.data.model).toEqual(state.model);
    const local = await request('/api/models');
    expect(local.data.models).toHaveLength(1);
    const loaded = await request(`/api/models/${local.data.models[0].id}`);
    expect(loaded.data.model).toEqual(state.model);
    const altered = await request('/api/chat', 'POST', { text: 'Change the activation function to ReLU.', revision: state.revision });
    expect(altered.data.execution).toBeNull();
    const noOldTrace = await request('/api/chat', 'POST', { text: 'Explain the output', revision: altered.data.revision });
    expect(noOldTrace.data.message).toContain('Run the current model first');
  });
  it('executes direct inputs and rejects invalid edits without changing state', async () => {
    const state = (await request('/api/state')).data;
    const bad = await request('/api/model', 'PUT', { revision: 0, model: { ...state.model, inputSize: 0 } });
    expect(bad.status).toBe(400); expect(bad.data.issues[0].path).toBe('inputSize');
    expect((await request('/api/state')).data).toEqual(state);
    expect((await request('/api/execute', 'POST', { revision: 0, inputs: [.5] })).status).toBe(400);
    const executed = await request('/api/execute', 'POST', { revision: 0, inputs: [.5, .8] });
    expect(executed.status).toBe(200); expect(executed.data.execution.layers).toHaveLength(2);
  });
  it('executes padded chunks in one request and stores the last real trace', async () => {
    const batch = await request('/api/execute-batch', 'POST', { revision: 0, chunks: [[.5, .8], [.25, 0]] });
    expect(batch.status).toBe(200);
    expect(batch.data.batchExecution).toHaveLength(2);
    expect(batch.data.batchExecution[0].inputs).toEqual([.5, .8]);
    expect(batch.data.batchExecution[1].inputs).toEqual([.25, 0]);
    expect(batch.data.execution).toEqual(batch.data.batchExecution[1]);
    const state = await request('/api/state');
    expect(state.data.revision).toBe(1);
    expect(state.data.execution).toEqual(batch.data.batchExecution[1]);
    const invalid = await request('/api/execute-batch', 'POST', { revision: 1, chunks: [[.5]] });
    expect(invalid.status).toBe(400);
    expect((await request('/api/state')).data).toEqual(state.data);
  });
  it('prevents stale writes from a second tab', async () => {
    expect((await request('/api/model', 'PUT', { revision: 0, model: createNetwork([1, 1]) })).status).toBe(200);
    expect((await request('/api/model', 'PUT', { revision: 0, model: createNetwork([2, 2]) })).status).toBe(409);
    expect((await request('/api/state')).data.model.inputSize).toBe(1);
  });
  it('blocks cross-origin writes, invalid hosts, malformed JSON, and oversized bodies', async () => {
    expect((await request('/api/chat', 'POST', { revision: 0, text: 'help' }, { Origin: 'https://example.com' })).status).toBe(403);
    const badHostStatus = await new Promise<number | undefined>((resolve, reject) => {
      http.get(base + '/api/state', { headers: { Host: 'evil.example' } }, response => { response.resume(); response.on('end', () => resolve(response.statusCode)); }).on('error', reject);
    });
    expect(badHostStatus).toBe(403);
    expect((await fetch(base + '/api/chat', { method: 'POST', body: 'hello' })).status).toBe(415);
    expect((await fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })).status).toBe(400);
    expect((await request('/api/chat', 'POST', { revision: 0, text: 'x'.repeat(1_048_576) })).status).toBe(413);
    expect((await request('/api/chat', 'POST', { revision: 0, text: '' })).status).toBe(400);
  });
  it('serves the built studio, sets local CSP, and reports unknown API routes', async () => {
    const page = await fetch(base);
    expect(page.status).toBe(200); expect(await page.text()).toContain('NumerAI');
    expect(page.headers.get('Content-Security-Policy')).toContain("connect-src 'self'");
    expect((await request('/api/unknown', 'POST', { revision: 0 })).status).toBe(404);
    expect((await request('/api/state', 'DELETE')).status).toBe(405);
    expect((await fetch(base + '/missing.js')).status).toBe(404);
  });
  it('uses configured budgets for chat and model imports without altering state on failure', async () => {
    await studio.close();
    studio = await createStudio({ budget: { maxParameters: 100 }, dataDir: directory });
    await new Promise<void>(resolve => studio.server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(studio.server.address() as { port: number }).port}`;
    const initial = (await request('/api/state')).data;
    expect(initial.budget.maxParameters).toBe(100);
    const failed = await request('/api/chat', 'POST', { revision: 0, text: 'Create a network with layers 100, 100.' });
    expect(failed.status).toBe(400); expect(failed.data.error).toContain('configured parameter budget');
    expect((await request('/api/state')).data).toEqual(initial);
    const large = createNetwork([20, 20]);
    expect((await request('/api/model', 'PUT', { revision: 0, model: large })).status).toBe(400);
    expect((await request('/api/state')).data).toEqual(initial);
  });
});
