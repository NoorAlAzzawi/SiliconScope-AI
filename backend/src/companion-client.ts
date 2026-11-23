import http from 'http';
import type { Response } from 'express';

// Lazy readers — env vars resolved at call time, not module load time, so tests
// can override process.env between calls without reloading the module.
function getUrl(): string {
  return process.env.COMPANION_URL ?? 'http://127.0.0.1:2727';
}

function getSecret(): string {
  const s = process.env.COMPANION_SECRET;
  if (!s) throw new CompanionNotConfiguredError();
  return s;
}

export class CompanionNotConfiguredError extends Error {
  readonly code = 'NOT_CONFIGURED' as const;
  constructor() { super('COMPANION_SECRET environment variable is not set'); }
}

export class CompanionUnavailableError extends Error {
  readonly code = 'COMPANION_UNAVAILABLE' as const;
  constructor() { super('Local Companion is not running'); }
}

async function companionFetch(path: string, method = 'GET'): Promise<globalThis.Response> {
  const secret = getSecret();
  try {
    return await fetch(`${getUrl()}${path}`, {
      method,
      headers: { Authorization: `Bearer ${secret}` },
    });
  } catch {
    throw new CompanionUnavailableError();
  }
}

export interface CompanionStatus {
  available: boolean;
  jobId?: string;
}

export async function getStatus(): Promise<CompanionStatus> {
  const res = await companionFetch('/status');
  return res.json() as Promise<CompanionStatus>;
}

export type StartRunResult =
  | { type: 'ok'; jobId: string }
  | { type: 'conflict'; jobId: string };

export async function startRun(): Promise<StartRunResult> {
  const res = await companionFetch('/run', 'POST');
  if (res.status === 409) {
    const body = await res.json() as { error: string; jobId: string };
    return { type: 'conflict', jobId: body.jobId };
  }
  const body = await res.json() as { jobId: string };
  return { type: 'ok', jobId: body.jobId };
}

export type CancelRunResult = 'cancelled' | 'not_found' | 'not_running';

export async function cancelRun(jobId: string): Promise<CancelRunResult> {
  const res = await companionFetch(`/run/${encodeURIComponent(jobId)}`, 'DELETE');
  if (res.status === 204) return 'cancelled';
  if (res.status === 404) return 'not_found';
  return 'not_running';
}

// Proxy companion SSE stream to the Express response.
// Synchronous setup: throws CompanionNotConfiguredError immediately if COMPANION_SECRET
// is unset. Async errors (network failures, non-200) are written to res directly.
export function proxyEvents(
  jobId: string,
  lastEventId: string | undefined,
  res: Response,
): void {
  const secret = getSecret(); // throws CompanionNotConfiguredError synchronously if unset
  const target = new URL(`/events/${encodeURIComponent(jobId)}`, getUrl());

  const reqHeaders: http.OutgoingHttpHeaders = {
    Authorization: `Bearer ${secret}`,
    Accept: 'text/event-stream',
    'Cache-Control': 'no-cache',
  };
  if (lastEventId !== undefined) reqHeaders['Last-Event-ID'] = lastEventId;

  const upReq = http.get(target.toString(), { headers: reqHeaders }, (upRes) => {
    if (upRes.statusCode === 404) {
      upRes.resume();
      if (!res.headersSent) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
      }
      return;
    }
    if (upRes.statusCode !== 200) {
      upRes.resume();
      if (!res.headersSent) {
        res.status(502).json({ error: { code: 'COMPANION_ERROR', message: 'Unexpected response from companion.' } });
      }
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    upRes.pipe(res);
    // If the browser disconnects, abort the upstream request to free resources.
    res.on('close', () => upReq.destroy());
  });

  upReq.on('error', () => {
    if (!res.headersSent) {
      res.status(503).json({ error: { code: 'COMPANION_UNAVAILABLE', message: 'Local Companion is not running.' } });
    }
  });
}
