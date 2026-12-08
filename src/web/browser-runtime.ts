import { LocalCommandInterpreter } from '../commands/interpreter.js';
import { createNetwork, estimateArchitecture, forward, parseModel, resolveBudget, ResourceBudgetError, type ExecutionTrace, type NetworkModel } from '../engine/index.js';
import type { StudioState } from './api.js';

const DATABASE_NAME = 'numerai-studio';
const DATABASE_VERSION = 1;
const MODELS_STORE = 'models';
const IDB_ERROR = 'Browser model storage is unavailable. Export your model as JSON to keep a copy.';

export interface BrowserSavedModelSummary { id: string; name: string; savedAt: string; entrySize?: number }
export interface BrowserSavedModel extends BrowserSavedModelSummary { model: NetworkModel }

let state: StudioState | null = null;
let database: Promise<IDBDatabase> | null = null;
const interpreter = new LocalCommandInterpreter();

const snapshot = <T,>(value: T): T => structuredClone(value);

function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
    const value = Math.floor(Math.random() * 16);
    return (character === 'x' ? value : (value & 0x3) | 0x8).toString(16);
  });
}

function openDatabase(): Promise<IDBDatabase> {
  if (database) return database;
  database = new Promise<IDBDatabase>((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error(IDB_ERROR)); return; }
    const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(MODELS_STORE)) request.result.createObjectStore(MODELS_STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(IDB_ERROR));
    request.onblocked = () => reject(new Error('Close other NumerAI tabs to finish setting up browser storage.'));
  }).catch(error => { database = null; throw error; });
  return database!;
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(new Error(IDB_ERROR));
    transaction.onabort = () => reject(new Error(IDB_ERROR));
  });
}

async function listSavedModels(): Promise<BrowserSavedModel[]> {
  const db = await openDatabase();
  const transaction = db.transaction(MODELS_STORE, 'readonly');
  const done = transactionDone(transaction);
  const request = transaction.objectStore(MODELS_STORE).getAll() as IDBRequest<BrowserSavedModel[]>;
  const records = await new Promise<BrowserSavedModel[]>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(IDB_ERROR));
  });
  await done;
  return records.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

async function saveModel(model: NetworkModel, entrySize?: unknown): Promise<BrowserSavedModel> {
  const db = await openDatabase();
  const saved: BrowserSavedModel = {
    id: newId(), name: model.name, savedAt: new Date().toISOString(), model: parseModel(model, currentState().budget),
    ...(typeof entrySize === 'number' && [2, 4, 8, 16, 32, 64].includes(entrySize) ? { entrySize } : {}),
  };
  const transaction = db.transaction(MODELS_STORE, 'readwrite');
  const done = transactionDone(transaction);
  transaction.objectStore(MODELS_STORE).add(saved);
  await done;
  return saved;
}

async function loadSavedModel(id: string): Promise<BrowserSavedModel> {
  const db = await openDatabase();
  const transaction = db.transaction(MODELS_STORE, 'readonly');
  const done = transactionDone(transaction);
  const request = transaction.objectStore(MODELS_STORE).get(id) as IDBRequest<BrowserSavedModel | undefined>;
  const saved = await new Promise<BrowserSavedModel | undefined>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(IDB_ERROR));
  });
  await done;
  if (!saved) throw new BrowserApiError('Saved model not found in this browser.', 404);
  return { ...saved, model: parseModel(saved.model, currentState().budget) };
}

class BrowserApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

function currentState(): StudioState {
  if (!state) {
    const budget = resolveBudget();
    const model = createNetwork([2, 3, 1], 'First experiment', budget);
    model.layers[0].weights = [[0.2, -0.4], [0.7, 0.1], [-0.3, 0.8]];
    model.layers[0].biases = [0.1, -0.2, 0.05];
    model.layers[1].weights = [[0.6, -0.5, 0.9]];
    model.layers[1].biases = [0.15];
    model.layers[1].activation = 'sigmoid';
    state = {
      model: parseModel(model, budget), execution: null, revision: 0, budget,
      requestLimitBytes: Math.min(32 * 1048576, Math.floor(budget.memoryBytes / 4)),
      modelDirectory: 'this browser (saved models stay on this device)',
    };
  }
  return state;
}

function objectBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BrowserApiError('Send a valid request object.', 400);
  return body as Record<string, unknown>;
}

function assertRevision(body: Record<string, unknown>, current: StudioState): void {
  if (body.revision !== current.revision)
    throw new BrowserApiError('The model changed in another request. Reload the current model before retrying.', 409);
}

function applyModel(model: unknown): StudioState {
  const current = currentState();
  current.model = parseModel(model, current.budget);
  current.execution = null;
  current.revision++;
  return current;
}

async function executeBatch(chunks: unknown, current: StudioState): Promise<ExecutionTrace[]> {
  if (!Array.isArray(chunks) || chunks.length < 1 || !chunks.every(Array.isArray))
    throw new BrowserApiError('Send at least one numerical input chunk.', 400);
  const sizes = [current.model.inputSize, ...current.model.layers.map(layer => layer.weights.length)];
  const perChunkMemory = estimateArchitecture(sizes).estimatedMemoryBytes;
  const totalTraceMemory = perChunkMemory * chunks.length;
  if (!Number.isSafeInteger(totalTraceMemory) || totalTraceMemory > current.budget.memoryBytes)
    throw new ResourceBudgetError(`Executing ${chunks.length.toLocaleString('en-US')} chunks is estimated to require ${(totalTraceMemory / 1048576).toFixed(2)} MiB of trace memory; the configured budget is ${(current.budget.memoryBytes / 1048576).toFixed(2)} MiB. No chunks were executed.`);
  const started = performance.now();
  const traces: ExecutionTrace[] = [];
  for (const chunk of chunks) {
    const remaining = current.budget.executionTimeMs - (performance.now() - started);
    if (remaining <= 0) throw new ResourceBudgetError(`Chunked execution exceeded the configured ${current.budget.executionTimeMs} ms time budget. No partial execution result was saved.`);
    traces.push(forward(current.model, chunk as number[], { ...current.budget, executionTimeMs: remaining }));
  }
  return traces;
}

async function request(path: string, method: string, body: unknown): Promise<unknown> {
  const verb = method.toUpperCase();
  const url = new URL(path, 'https://numerai.local');
  if (verb === 'GET' && url.pathname.endsWith('/api/state')) return snapshot(currentState());
  if (verb === 'GET' && url.pathname.endsWith('/api/models')) {
    const models = await listSavedModels();
    return { models: models.map(({ id, name, savedAt, entrySize }) => ({ id, name, savedAt, entrySize })), directory: currentState().modelDirectory };
  }
  if (verb === 'GET' && url.pathname.includes('/api/models/')) {
    const id = decodeURIComponent(url.pathname.slice(url.pathname.indexOf('/api/models/') + '/api/models/'.length));
    return snapshot(await loadSavedModel(id));
  }
  if (!['POST', 'PUT'].includes(verb)) throw new BrowserApiError('Unknown NumerAI request.', 404);
  const payload = objectBody(body);
  const current = currentState();
  assertRevision(payload, current);

  if (verb === 'PUT' && url.pathname.endsWith('/api/model')) return snapshot(applyModel(payload.model));
  if (verb === 'POST' && url.pathname.endsWith('/api/models'))
    return snapshot({ ...current, saved: await saveModel(current.model, payload.entrySize) });
  if (verb === 'POST' && url.pathname.endsWith('/api/execute')) {
    current.execution = forward(current.model, payload.inputs as number[], current.budget);
    current.revision++;
    return snapshot(current);
  }
  if (verb === 'POST' && url.pathname.endsWith('/api/execute-batch')) {
    const traces = await executeBatch(payload.chunks, current);
    current.execution = traces[traces.length - 1];
    current.revision++;
    return snapshot({ ...current, batchExecution: traces });
  }
  if (verb === 'POST' && url.pathname.endsWith('/api/chat')) {
    if (typeof payload.text !== 'string' || !payload.text.trim()) throw new BrowserApiError('Enter a command.', 400);
    const result = await interpreter.execute(payload.text, {
      model: parseModel(current.model, current.budget),
      execution: current.execution ? structuredClone(current.execution) : null,
      budget: current.budget,
    });
    if (result.model) { current.model = parseModel(result.model, current.budget); current.execution = null; current.revision++; }
    if (result.execution) { current.execution = result.execution; current.revision++; }
    if (result.action === 'export') {
      await saveModel(current.model);
      return snapshot({ ...current, message: 'Saved this model in this browser. A JSON copy is downloading; browser storage is local to this device.', action: result.action });
    }
    return snapshot({ ...current, message: result.message, action: result.action });
  }
  throw new BrowserApiError('Unknown NumerAI request.', 404);
}

export async function browserApi<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  try { return await request(path, method, body) as T; }
  catch (error) {
    if (error instanceof BrowserApiError) throw error;
    throw new Error(error instanceof Error ? error.message : 'NumerAI could not complete this browser request.');
  }
}
