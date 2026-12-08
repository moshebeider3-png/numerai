import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { ModelStore } from '../src/server/storage.js';
import { createNetwork } from '../src/engine/index.js';

let directory: string;
beforeEach(async () => { directory = await mkdtemp(path.join(tmpdir(), 'numerai-storage-test-')); });
afterEach(async () => { if (directory.startsWith(path.join(tmpdir(), 'numerai-storage-test-'))) await rm(directory, { recursive: true, force: true }); });
describe('durable local model files', () => {
  it('saves and reloads exact parameters through a new store instance', async () => {
    const model = createNetwork([2, 1], 'Saved "example"'); model.layers[0].weights = [[.5, .25]]; model.layers[0].biases = [.1];
    const stored = await new ModelStore(directory).save(model, {}, 8);
    expect(JSON.parse(await readFile(path.join(directory, `${stored.id}.json`), 'utf8')).model).toEqual(model);
    const reopened = new ModelStore(directory);
    expect((await reopened.list())[0]).toMatchObject({ id: stored.id, name: model.name });
    const loaded = await reopened.load(stored.id, {}, 1_000_000);
    expect(loaded.model).toEqual(model); expect(loaded.entrySize).toBe(8);
  });
  it('rejects path traversal and current resource budgets without changing saved data', async () => {
    const store = new ModelStore(directory);
    const saved = await store.save(createNetwork([2, 1]), {});
    await expect(store.load('../outside', {}, 1_000_000)).rejects.toThrow('identifier');
    await expect(store.load(saved.id, { maxParameters: 1 }, 1_000_000)).rejects.toThrow('parameter budget');
    await expect(store.load(saved.id, {}, 1)).rejects.toThrow('memory budget');
    expect(await store.list()).toHaveLength(1);
  });
});
