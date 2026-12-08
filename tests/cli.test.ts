import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { parseArgs } from '../src/server/cli.js';

describe('terminal launcher', () => {
  it('parses documented options and gives useful errors', () => {
    expect(parseArgs([])).toMatchObject({ port: 4310, browser: true, dev: false });
    expect(parseArgs(['--dev', '--no-open', '--port', '4400'], '4312')).toMatchObject({ port: 4400, browser: false, dev: true });
    expect(parseArgs([], '4312').port).toBe(4312);
    expect(parseArgs(['--port=4400']).port).toBe(4400);
    for (const args of [['--port'], ['--port', '0'], ['--port', '65536'], ['--port', '1.5'], ['--wat']]) expect(() => parseArgs(args)).toThrow();
  });
  it('configures resource safeguards from flags or environment', () => {
    expect(parseArgs(['--max-memory-mb', '256', '--max-parameters=2000000', '--execution-timeout-ms', '500', '--max-abs-value', '1e100']).budget).toMatchObject({ memoryBytes: 256 * 1048576, maxParameters: 2_000_000, executionTimeMs: 500, maxAbsValue: 1e100 });
    expect(parseArgs([], undefined, { NUMERAI_MAX_PARAMETERS: '12345', NUMERAI_MAX_MEMORY_MB: '64' }).budget).toMatchObject({ maxParameters: 12345, memoryBytes: 64 * 1048576 });
    for (const args of [['--max-parameters', '0'], ['--max-memory-mb', '-1'], ['--max-parameters', '1.5'], ['--execution-timeout-ms', 'Infinity'], ['--max-memory-mb'], ['--max-request-mb', '999']]) expect(() => parseArgs(args)).toThrow();
  });
  it('exits with an actionable port-in-use message', async () => {
    const occupied = http.createServer();
    await new Promise<void>(resolve => occupied.listen(0, '127.0.0.1', resolve));
    const address = occupied.address() as { port: number };
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/server/cli.ts', '--no-open', '--port', String(address.port)]);
    let output = ''; child.stderr.on('data', bytes => { output += bytes.toString(); });
    try {
      const code = await new Promise<number | null>((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
      expect(code).toBe(1); expect(output).toContain('already in use'); expect(output).toContain('--port 4311');
    } finally { child.kill(); await new Promise<void>(resolve => occupied.close(() => resolve())); }
  });
  it('starts a local HTTP server and releases its port on shutdown', async () => {
    const probe = http.createServer();
    await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
    const port = (probe.address() as { port: number }).port;
    await new Promise<void>(resolve => probe.close(() => resolve()));
    const child = spawn(process.execPath, ['--import', 'tsx', 'tests/fixtures/cli-process.ts', '--no-open', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let output = ''; let errors = '';
    const exited = new Promise<number | null>((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
    child.stderr!.on('data', bytes => { errors += bytes.toString(); });
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`CLI did not start: ${output} ${errors}`)), 15000);
        child.stdout!.on('data', bytes => { output += bytes.toString(); if (output.includes(`http://localhost:${port}`)) { clearTimeout(timeout); resolve(); } });
        child.once('error', error => { clearTimeout(timeout); reject(error); });
      });
      expect((await fetch(`http://127.0.0.1:${port}/api/state`)).status).toBe(200);
      child.send('stop');
      expect(await exited).toBe(0); expect(output).toContain('NumerAI stopped');
      await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(port, '127.0.0.1', resolve); });
      await new Promise<void>(resolve => probe.close(() => resolve()));
    } finally { child.kill(); }
  });
});
