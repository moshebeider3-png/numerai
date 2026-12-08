import { mkdir, readdir, readFile, writeFile, rename, stat, open } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { parseModel, type BudgetOptions, type NetworkModel } from '../engine/index.js';

export interface SavedModelSummary { id: string; name: string; savedAt: string; entrySize?: number }
export interface SavedModel extends SavedModelSummary { model: NetworkModel }
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class ModelStore {
  constructor(public directory = path.join(homedir(), '.numerai', 'models')) {}
  async save(model: NetworkModel, budget: BudgetOptions, entrySize?: unknown): Promise<SavedModel> {
    const saved: SavedModel = { id: randomUUID(), name: model.name, savedAt: new Date().toISOString(), model: parseModel(model, budget) };
    if (typeof entrySize === 'number' && [2, 4, 8, 16, 32, 64].includes(entrySize)) saved.entrySize = entrySize;
    await mkdir(this.directory, { recursive: true });
    const target = path.join(this.directory, `${saved.id}.json`);
    const temporary = target + '.tmp';
    await writeFile(temporary, JSON.stringify(saved, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, target);
    return saved;
  }
  async list(): Promise<SavedModelSummary[]> {
    let files: string[];
    try { files = await readdir(this.directory); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    const summaries: SavedModelSummary[] = [];
    for (const file of files) {
      const id = file.replace(/\.json$/, '');
      if (!idPattern.test(id) || !file.endsWith('.json')) continue;
      // Metadata is stored at the start of the file; no need to parse large parameter arrays to list models.
      const handle = await open(path.join(this.directory, file), 'r');
      try {
        const buffer = Buffer.alloc(2048);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        const prefix = buffer.subarray(0, bytesRead).toString();
        const name = prefix.match(/"name":\s*("(?:[^"\\]|\\.)*")/);
        const date = prefix.match(/"savedAt":\s*"([^"]+)"/);
        if (name && date) summaries.push({ id, name: JSON.parse(name[1]), savedAt: date[1] });
      } finally { await handle.close(); }
    }
    return summaries.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }
  async load(id: string, budget: BudgetOptions, maxBytes: number): Promise<SavedModel> {
    if (!idPattern.test(id)) throw new Error('Invalid saved model identifier.');
    const file = path.join(this.directory, `${id}.json`);
    if ((await stat(file)).size > maxBytes) throw new Error('Saved model exceeds the current file/memory budget. Increase --max-request-mb if memory permits.');
    const saved = JSON.parse(await readFile(file, 'utf8')) as SavedModel;
    return { ...saved, model: parseModel(saved.model, budget) };
  }
}
