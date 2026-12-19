import { commitChanges } from "./durable-store";

type VercelRequestContext = { get?: () => { waitUntil?: (task: Promise<unknown>) => void } };

/**
 * Runs work that should not delay the response. Serverless hosts freeze the process as soon as
 * a response is sent, so the task is registered with the platform to keep it alive until done.
 */
export function runInBackground(label: string, task: () => Promise<unknown>): void {
  const run = (async () => {
    try {
      await task();
      await commitChanges();
    } catch (error) {
      console.error(`[background] ${label} failed:`, error);
    }
  })();
  const context = (globalThis as Record<symbol, unknown>)[Symbol.for("@vercel/request-context")] as
    VercelRequestContext | undefined;
  context?.get?.().waitUntil?.(run);
}

/** fetch() that gives up, so a slow integration cannot hold a student's request open forever. */
export function fetchWithTimeout(
  input: string | URL,
  init: RequestInit = {},
  timeoutMs = 15_000,
): Promise<Response> {
  return fetch(input, { ...init, signal: init.signal ?? AbortSignal.timeout(timeoutMs) });
}
