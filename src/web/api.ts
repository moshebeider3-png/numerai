/// <reference types="vite/client" />
import type { StudioState } from '../server/app.js';
export type { StudioState };
export interface ChatResponse extends StudioState { message: string; action?: 'export' }
export class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }

export const isHostedBrowserMode = import.meta.env.VITE_BROWSER_MODE === 'true';

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  if (isHostedBrowserMode) return (await import('./browser-runtime.js')).browserApi<T>(path, method, body);
  let response: Response;
  try {
    response = await fetch(path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new Error('Cannot reach NumerAI. Check that the terminal server is still running, then reload.'); }
  const data = await response.json();
  if (!response.ok) throw new ApiError(data.error ?? 'Request failed.', response.status);
  return data as T;
}
