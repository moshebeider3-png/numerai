import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freemem } from 'node:os';
import { createNetwork, estimateArchitecture, forward, ModelValidationError, parseModel, resolveBudget, ResourceBudgetError, type BudgetOptions, type ResourceBudget, type ExecutionTrace, type NetworkModel } from '../engine/index.js';
import { LocalCommandInterpreter, type CommandAdapter } from '../commands/interpreter.js';
import { ModelStore } from './storage.js';

export interface StudioState { model: NetworkModel; execution: ExecutionTrace | null; revision: number; budget: ResourceBudget; requestLimitBytes: number; modelDirectory: string }
export interface StudioOptions { dev?: boolean; model?: NetworkModel; adapter?: CommandAdapter; budget?: BudgetOptions; maxRequestBytes?: number; dataDir?: string }
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
export function exampleModel(): NetworkModel {
  const model = createNetwork([2, 3, 1], 'First experiment');
  model.layers[0].weights = [[0.2, -0.4], [0.7, 0.1], [-0.3, 0.8]];
  model.layers[0].biases = [0.1, -0.2, 0.05];
  model.layers[1].weights = [[0.6, -0.5, 0.9]];
  model.layers[1].biases = [0.15];
  model.layers[1].activation = 'sigmoid';
  return model;
}
const send = (res: ServerResponse, status: number, data: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

async function readBody(req: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw new HttpError(415, 'Send application/json.');
  return new Promise((resolve, reject) => {
    let length = 0;
    let oversized = false;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      if (oversized) return;
      length += chunk.length;
      if (length > maxBytes) {
        oversized = true;
        chunks.length = 0;
        reject(new HttpError(413, `Request exceeds the configured ${(maxBytes / 1048576).toFixed(2)} MiB body limit. Increase --max-request-mb if memory permits.`));
      } else chunks.push(chunk);
    });
    req.once('error', reject);
    req.once('end', () => {
      if (oversized) return;
      try {
        const data: unknown = JSON.parse(Buffer.concat(chunks).toString());
        if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error();
        resolve(data as Record<string, unknown>);
      } catch { reject(new HttpError(400, 'Expected a valid JSON object.')); }
    });
  });
}

export async function createStudio(options: StudioOptions = {}) {
  const budget = resolveBudget(options.budget);
  const store = new ModelStore(options.dataDir);
  const availableBudget = () => ({ ...budget, memoryBytes: Math.min(budget.memoryBytes, Math.floor(freemem() / 2)) });
  const requestLimitBytes = options.maxRequestBytes ?? Math.min(32 * 1048576, Math.floor(budget.memoryBytes / 4));
  if (!Number.isSafeInteger(requestLimitBytes) || requestLimitBytes < 1) throw new Error('maxRequestBytes must be a positive safe integer.');
  if (requestLimitBytes > budget.memoryBytes) throw new Error('The request body budget must not exceed the configured memory budget.');
  const state: StudioState = { model: parseModel(options.model ?? exampleModel(), availableBudget()), execution: null, revision: 0, budget, requestLimitBytes, modelDirectory: store.directory };
  const adapter = options.adapter ?? new LocalCommandInterpreter();
  // Vite is a development dependency; production startup does not import it.
  const vite = options.dev ? await (await import('vite')).createServer({
    configFile: fileURLToPath(new URL('../../vite.config.ts', import.meta.url)),
    server: { middlewareMode: true, hmr: false }, appType: 'spa',
  }) : undefined;
  const webRoot = fileURLToPath(new URL('../web', import.meta.url));

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
    if (!hosts.includes(req.headers.host ?? '')) throw new HttpError(403, 'Only local requests are allowed.');
    if (req.headers.origin && !hosts.some(host => req.headers.origin === `http://${host}`))
      throw new HttpError(403, 'Cross-origin requests are not allowed.');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const url = new URL(req.url ?? '/', `http://localhost:${port}`);
    if (url.pathname.startsWith('/api/')) {
      if (req.method === 'GET' && url.pathname === '/api/state') return send(res, 200, state);
      if (req.method === 'GET' && url.pathname === '/api/models') return send(res, 200, { models: await store.list(), directory: store.directory });
      if (req.method === 'GET' && url.pathname.startsWith('/api/models/')) return send(res, 200, await store.load(url.pathname.slice('/api/models/'.length), availableBudget(), requestLimitBytes));
      if (!['PUT', 'POST'].includes(req.method ?? '')) throw new HttpError(405, 'Method not allowed.');
      const body = await readBody(req, requestLimitBytes);
      if (body.revision !== state.revision) throw new HttpError(409, 'The model changed in another request. Reload the current model before retrying.');
      if (req.method === 'POST' && url.pathname === '/api/models') {
        const revision = state.revision;
        const saved = await store.save(state.model, availableBudget(), body.entrySize);
        return send(res, 200, { ...state, saved, savedRevision: revision });
      }
      if (req.method === 'PUT' && url.pathname === '/api/model') {
        state.model = parseModel(body.model, availableBudget());
        state.execution = null;
        state.revision++;
        return send(res, 200, state);
      }
      if (req.method === 'POST' && url.pathname === '/api/execute') {
        if (body.text !== undefined) throw new HttpError(400, 'The execution route accepts numerical input arrays. Encode text in the Text codec first.');
        state.execution = forward(state.model, body.inputs as number[], availableBudget());
        state.revision++;
        return send(res, 200, state);
      }
      if (req.method === 'POST' && url.pathname === '/api/execute-batch') {
        if (!Array.isArray(body.chunks) || body.chunks.length < 1 || !body.chunks.every(Array.isArray)) throw new HttpError(400, 'Send at least one numerical input chunk.');
        const budget = availableBudget();
        const sizes = [state.model.inputSize, ...state.model.layers.map(layer => layer.weights.length)];
        const perChunkMemory = estimateArchitecture(sizes).estimatedMemoryBytes;
        const totalTraceMemory = perChunkMemory * body.chunks.length;
        if (!Number.isSafeInteger(totalTraceMemory) || totalTraceMemory > budget.memoryBytes)
          throw new ResourceBudgetError(`Executing ${body.chunks.length.toLocaleString('en-US')} chunks is estimated to require ${(totalTraceMemory / 1048576).toFixed(2)} MiB of trace memory; the configured budget is ${(budget.memoryBytes / 1048576).toFixed(2)} MiB. No chunks were executed.`);
        const started = performance.now();
        const traces: ExecutionTrace[] = [];
        for (const chunk of body.chunks as number[][]) {
          const remaining = budget.executionTimeMs - (performance.now() - started);
          if (remaining <= 0) throw new ResourceBudgetError(`Chunked execution exceeded the configured ${budget.executionTimeMs} ms time budget. No partial execution result was saved.`);
          traces.push(forward(state.model, chunk, { ...budget, executionTimeMs: remaining }));
        }
        state.execution = traces[traces.length - 1];
        state.revision++;
        return send(res, 200, { ...state, batchExecution: traces });
      }
      if (req.method === 'POST' && url.pathname === '/api/chat') {
        if (typeof body.text !== 'string' || !body.text.trim()) throw new HttpError(400, 'Enter a command.');
        const revision = state.revision;
        const result = await adapter.execute(body.text, {
          model: parseModel(state.model, availableBudget()), execution: state.execution ? structuredClone(state.execution) : null, budget: availableBudget(),
        });
        if (revision !== state.revision) throw new HttpError(409, 'The model changed while this command was being interpreted. Retry with the current model.');
        if (result.model) { state.model = parseModel(result.model, availableBudget()); state.execution = null; state.revision++; }
        if (result.execution) { state.execution = result.execution; state.revision++; }
        if (result.action === 'export') {
          const snapshot = { ...state, model: parseModel(state.model, availableBudget()) };
          await store.save(snapshot.model, availableBudget());
          return send(res, 200, { ...snapshot, message: 'Saved this model locally. A plain JSON copy is also downloading. Find your model under Saved models in the simple builder.', action: result.action });
        }
        return send(res, 200, { ...state, message: result.message, action: result.action });
      }
      throw new HttpError(404, 'Unknown API route.');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
    if (vite) {
      vite.middlewares(req, res, () => send(res, 404, { error: 'Page not found.' }));
      return;
    }
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'");
    let pathname: string;
    try { pathname = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, 'Invalid URL.'); }
    const candidate = path.resolve(webRoot, `.${pathname}`);
    if (candidate !== webRoot && !candidate.startsWith(webRoot + path.sep)) throw new HttpError(403, 'Invalid path.');
    let file = candidate;
    try { if (!(await stat(file)).isFile()) file = path.join(webRoot, 'index.html'); }
    catch { if (path.extname(pathname)) throw new HttpError(404, 'File not found.'); file = path.join(webRoot, 'index.html'); }
    let bytes: Buffer;
    try { bytes = await readFile(file); } catch { throw new HttpError(500, 'Built interface is missing. Run npm run build.'); }
    const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon' };
    res.writeHead(200, { 'Content-Type': `${mime[path.extname(file)] ?? 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': file.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600' });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  }
  const server = http.createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      if (res.headersSent) { res.end(); return; }
      const status = error instanceof HttpError ? error.status : 400;
      send(res, status, { error: error instanceof Error ? error.message : 'Unexpected error.', ...(error instanceof ModelValidationError ? { issues: error.issues } : {}) });
    });
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return {
    server,
    async close() {
      await new Promise<void>((resolve, reject) => {
        if (!server.listening) { resolve(); return; }
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
      await vite?.close();
    },
  };
}
