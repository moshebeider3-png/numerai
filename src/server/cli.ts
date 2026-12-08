import { pathToFileURL } from 'node:url';
import open from 'open';
import { createStudio } from './app.js';
import { resolveBudget, type BudgetOptions } from '../engine/index.js';

export function parseArgs(args: string[], envPort?: string, env: Record<string, string | undefined> = {}) {
  let portText = envPort ?? '4310';
  let dev = false;
  let browser = true;
  let help = false;
  let dataDir = env.NUMERAI_DATA_DIR;
  const resourceFlags: Record<string, string | undefined> = {
    '--max-memory-mb': env.NUMERAI_MAX_MEMORY_MB,
    '--max-parameters': env.NUMERAI_MAX_PARAMETERS,
    '--execution-timeout-ms': env.NUMERAI_EXECUTION_TIMEOUT_MS,
    '--max-request-mb': env.NUMERAI_MAX_REQUEST_MB,
    '--max-abs-value': env.NUMERAI_MAX_ABS_VALUE,
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const flag = arg.split('=')[0];
    if (flag === '--data-dir') {
      dataDir = arg.includes('=') ? arg.slice(flag.length + 1) : args[++i];
      if (!dataDir) throw new Error('--data-dir requires a directory path.');
      continue;
    }
    if (flag in resourceFlags) {
      const value = arg.includes('=') ? arg.slice(flag.length + 1) : args[++i];
      if (!value) throw new Error(`${flag} requires a value.`);
      resourceFlags[flag] = value;
    } else if (arg === '--dev') dev = true;
    else if (arg === '--no-open') browser = false;
    else if (arg === '--help' || arg === '-h') help = true;
    else if (arg === '--port') {
      if (!args[i + 1]) throw new Error('--port requires a port number.');
      portText = args[++i];
    } else if (arg.startsWith('--port=')) portText = arg.slice(7);
    else throw new Error(`Unknown option: ${arg}. Run numerai --help.`);
  }
  if (!/^\d+$/.test(portText) || Number(portText) < 1 || Number(portText) > 65535)
    throw new Error('Port must be an integer from 1 to 65535. Use --port 4311 or set NUMERAI_PORT.');
  const positive = (flag: string) => {
    const value = resourceFlags[flag];
    if (value === undefined) return undefined;
    if (!/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(Number(value)) || Number(value) <= 0)
      throw new Error(`${flag} requires a positive finite number.`);
    return Number(value);
  };
  const budgetOptions: BudgetOptions = {};
  const memory = positive('--max-memory-mb');
  const parameters = positive('--max-parameters');
  const execution = positive('--execution-timeout-ms');
  const request = positive('--max-request-mb');
  const magnitude = positive('--max-abs-value');
  if (memory !== undefined) budgetOptions.memoryBytes = memory * 1048576;
  if (parameters !== undefined) budgetOptions.maxParameters = parameters;
  if (execution !== undefined) budgetOptions.executionTimeMs = execution;
  if (magnitude !== undefined) budgetOptions.maxAbsValue = magnitude;
  const budget = resolveBudget(budgetOptions);
  const maxRequestBytes = request === undefined ? undefined : request * 1048576;
  if (maxRequestBytes !== undefined && (!Number.isSafeInteger(maxRequestBytes) || maxRequestBytes > budget.memoryBytes))
    throw new Error('--max-request-mb must fit the configured memory budget and represent a whole number of bytes.');
  return { port: Number(portText), dev, browser, help, budget, maxRequestBytes, dataDir };
}

export async function main(args = process.argv.slice(2)): Promise<void> {
  let studio: Awaited<ReturnType<typeof createStudio>> | undefined;
  try {
    const options = parseArgs(args, process.env.NUMERAI_PORT, process.env);
    if (options.help) {
      console.log('NumerAI — local neural network studio\n\nUsage: numerai [--port 4310] [--no-open]\n  --max-memory-mb 128\n  --max-parameters 1000000\n  --execution-timeout-ms 2000\n  --max-request-mb 32\n  --max-abs-value 1e100\n  --data-dir <directory> (default: ~/.numerai/models)\n\nEnvironment: NUMERAI_PORT, NUMERAI_MAX_MEMORY_MB, NUMERAI_MAX_PARAMETERS, NUMERAI_EXECUTION_TIMEOUT_MS, NUMERAI_MAX_REQUEST_MB, NUMERAI_MAX_ABS_VALUE, NUMERAI_DATA_DIR.\nCtrl+C stops the server. Development: npm run dev -- [options]');
      return;
    }
    studio = await createStudio({ dev: options.dev, budget: options.budget, maxRequestBytes: options.maxRequestBytes, dataDir: options.dataDir });
    const { server } = studio;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(options.port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
    });
    const url = `http://localhost:${options.port}`;
    console.log(`\n  NumerAI ${options.dev ? '(development)' : 'v0.1.0'}\n  ${url}\n\n  Everything runs locally. Press Ctrl+C to stop.\n`);
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      console.log('\nStopping NumerAI…');
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
      void studio!.close().then(() => { console.log('NumerAI stopped.'); }, error => { console.error(error); process.exitCode = 1; });
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    server.on('error', error => { console.error(`Server error: ${error.message}`); stop(); process.exitCode = 1; });
    if (options.browser) {
      try { await open(url, { wait: false }); }
      catch (error) { console.warn(`Could not open your browser. Open ${url} manually. ${error instanceof Error ? error.message : ''}`); }
    }
  } catch (error) {
    await studio?.close();
    const code = (error as NodeJS.ErrnoException).code;
    const message = code === 'EADDRINUSE'
      ? 'The requested port is already in use. Stop the other process or run numerai --port 4311 (npm run dev -- --port 4311 during development).'
      : error instanceof Error ? error.message : String(error);
    console.error(`NumerAI could not start: ${message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
