import axios from 'axios';
import client from './client';

export interface CompanionStatus {
  available: boolean;
  jobId?: string;
}

export async function getCompanionStatus(): Promise<CompanionStatus> {
  const res = await client.get<CompanionStatus>('/api/v1/companion/status');
  return res.data;
}

export type StartRunResult =
  | { type: 'ok'; jobId: string }
  | { type: 'conflict'; jobId: string };

export async function startCompanionRun(): Promise<StartRunResult> {
  try {
    const res = await client.post<{ jobId: string }>('/api/v1/companion/run');
    return { type: 'ok', jobId: res.data.jobId };
  } catch (err: unknown) {
    if (axios.isAxiosError(err) && err.response?.status === 409) {
      const data = err.response.data as { jobId: string };
      return { type: 'conflict', jobId: data.jobId };
    }
    throw err;
  }
}

export async function cancelCompanionRun(jobId: string): Promise<void> {
  await client.delete(`/api/v1/companion/run/${encodeURIComponent(jobId)}`);
}

// ── SSE event data shapes ─────────────────────────────────────────────────────

export interface WorkloadDoneData {
  name: string;
  mean_ns: number;
  stddev_ns: number;
  min_ns: number;
  max_ns: number;
}

export interface SessionImportedData {
  sessionId: string;
  cases: number;
}

export interface ProgressData {
  message: string;
}

export interface ErrorData {
  message: string;
}

export interface SseHandlers {
  onWorkloadDone:   (data: WorkloadDoneData) => void;
  onSessionImported:(data: SessionImportedData) => void;
  onProgress:       (data: ProgressData) => void;
  onRunError:       (data: ErrorData) => void;
  onDone:           () => void;
  onCancelled:      () => void;
  onConnectionError:() => void;
}

function isMessageEvent(e: Event): e is MessageEvent {
  return e instanceof MessageEvent;
}

// Opens an EventSource to the backend companion events proxy.
// Returns the EventSource so the caller can close() it on cleanup.
export function connectCompanionEvents(jobId: string, handlers: SseHandlers): EventSource {
  const es = new EventSource(`/api/v1/companion/events/${encodeURIComponent(jobId)}`, {
    withCredentials: true,
  });

  es.addEventListener('workload_done', (e: Event) => {
    if (isMessageEvent(e)) handlers.onWorkloadDone(JSON.parse(e.data) as WorkloadDoneData);
  });

  es.addEventListener('session_imported', (e: Event) => {
    if (isMessageEvent(e)) handlers.onSessionImported(JSON.parse(e.data) as SessionImportedData);
  });

  es.addEventListener('progress', (e: Event) => {
    if (isMessageEvent(e)) handlers.onProgress(JSON.parse(e.data) as ProgressData);
  });

  // 'error' listener catches both server-sent error events (MessageEvent)
  // and EventSource connection failures (plain Event, auto-retried by browser).
  es.addEventListener('error', (e: Event) => {
    if (isMessageEvent(e)) {
      handlers.onRunError(JSON.parse(e.data) as ErrorData);
    } else {
      handlers.onConnectionError();
    }
  });

  es.addEventListener('done', (e: Event) => {
    if (isMessageEvent(e)) handlers.onDone();
  });

  es.addEventListener('cancelled', (e: Event) => {
    if (isMessageEvent(e)) handlers.onCancelled();
  });

  return es;
}
