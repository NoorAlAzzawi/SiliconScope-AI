import { useState, useEffect, useRef, useCallback } from 'react';
import axios from 'axios';
import {
  startCompanionRun,
  cancelCompanionRun,
  connectCompanionEvents,
  type WorkloadDoneData,
  type SessionImportedData,
} from '../api/companion';
import { getRun } from '../api/runs';

export type RunPhase =
  | 'idle'
  | 'starting'
  | 'running'
  | 'persisted_locally'
  | 'sync_pending'
  | 'synced'
  | 'cancelled'
  | 'error';

export interface WorkloadResult {
  name: string;
  mean_ns: number;
  stddev_ns: number;
  min_ns: number;
  max_ns: number;
}

export interface LogLine {
  key: string;
  kind: 'workload' | 'progress' | 'error' | 'info';
  text: string;
}

export interface CompanionRunState {
  phase: RunPhase;
  jobId: string | null;
  workloads: WorkloadResult[];
  log: LogLine[];
  sessionId: string | null;
  errorMessage: string | null;
}

const INITIAL_STATE: CompanionRunState = {
  phase: 'idle',
  jobId: null,
  workloads: [],
  log: [],
  sessionId: null,
  errorMessage: null,
};

// After this many consecutive SSE connection failures, give up and show an error.
const MAX_CONNECTION_ERRORS = 5;

const POLL_INTERVAL_MS = 3_000;
const POLL_TIMEOUT_MS  = 5 * 60 * 1_000;

function fmtNs(ns: number): string {
  if (ns < 1_000) return `${ns.toFixed(1)} ns`;
  if (ns < 1_000_000) return `${(ns / 1_000).toFixed(2)} µs`;
  return `${(ns / 1_000_000).toFixed(3)} ms`;
}

export interface UseCompanionRun {
  state: CompanionRunState;
  start:   () => Promise<void>;
  cancel:  () => Promise<void>;
  dismiss: () => void;
}

export function useCompanionRun(): UseCompanionRun {
  const [state, setState] = useState<CompanionRunState>(INITIAL_STATE);

  // Refs are immune to stale closures — always hold the current values.
  const esRef                  = useRef<EventSource | null>(null);
  const connectionErrCountRef  = useRef(0);
  const keyRef                 = useRef(0);

  function nextKey(): string {
    return String(keyRef.current++);
  }

  function closeEs(): void {
    esRef.current?.close();
    esRef.current = null;
  }

  // ── SSE connection lifecycle ─────────────────────────────────────────────────
  // Open an EventSource whenever a job is running. Close on unmount or when the
  // job leaves the 'running' phase (the cleanup function runs before the next
  // effect and on unmount, ensuring no dangling connections).
  useEffect(() => {
    if (state.phase !== 'running' || !state.jobId) return;

    connectionErrCountRef.current = 0;
    const jobId = state.jobId;

    const es = connectCompanionEvents(jobId, {
      onWorkloadDone(data: WorkloadDoneData) {
        connectionErrCountRef.current = 0;
        const key = nextKey();
        setState(prev => ({
          ...prev,
          workloads: [...prev.workloads, data],
          log: [...prev.log, {
            key,
            kind: 'workload',
            text: `✓ ${data.name}  mean=${fmtNs(data.mean_ns)}  stddev=${fmtNs(data.stddev_ns)}`,
          }],
        }));
      },

      onSessionImported(data: SessionImportedData) {
        connectionErrCountRef.current = 0;
        const key = nextKey();
        setState(prev => ({
          ...prev,
          sessionId: data.sessionId,
          log: [...prev.log, {
            key,
            kind: 'info',
            text: `Session ${data.sessionId.slice(0, 8)} imported (${data.cases} cases) — saved to local database`,
          }],
        }));
      },

      onProgress({ message }) {
        connectionErrCountRef.current = 0;
        const key = nextKey();
        setState(prev => ({
          ...prev,
          log: [...prev.log, { key, kind: 'progress', text: message }],
        }));
      },

      onRunError({ message }) {
        connectionErrCountRef.current = 0;
        const key = nextKey();
        setState(prev => ({
          ...prev,
          log: [...prev.log, { key, kind: 'error', text: message }],
        }));
      },

      onDone() {
        closeEs();
        const key = nextKey();
        setState(prev => {
          if (prev.sessionId !== null) {
            return {
              ...prev,
              phase: 'sync_pending',
              log: [...prev.log, {
                key,
                kind: 'info',
                text: 'Benchmark complete — waiting for backend sync.',
              }],
            };
          }
          return {
            ...prev,
            phase: 'persisted_locally',
            log: [...prev.log, {
              key,
              kind: 'info',
              text: 'Benchmark complete — results saved to local database.',
            }],
          };
        });
      },

      onCancelled() {
        closeEs();
        const key = nextKey();
        setState(prev => ({
          ...prev,
          phase: 'cancelled',
          log: [...prev.log, { key, kind: 'info', text: 'Run cancelled.' }],
        }));
      },

      onConnectionError() {
        connectionErrCountRef.current += 1;
        if (connectionErrCountRef.current >= MAX_CONNECTION_ERRORS) {
          closeEs();
          setState(prev => ({
            ...prev,
            phase: 'error',
            errorMessage: 'Lost connection to Local Companion. The run may have been interrupted.',
          }));
        }
      },
    });

    esRef.current = es;
    return () => { es.close(); esRef.current = null; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.phase, state.jobId]);

  // ── Backend sync polling ─────────────────────────────────────────────────────
  // After the companion persists a session locally, poll the backend until it
  // confirms the session is available, then transition to 'synced'.
  useEffect(() => {
    if (state.phase !== 'sync_pending' || !state.sessionId) return;

    const sessionId = state.sessionId;
    let stopped = false;
    const startTime = Date.now();

    const timerId = setInterval(async () => {
      if (stopped) return;

      if (Date.now() - startTime >= POLL_TIMEOUT_MS) {
        clearInterval(timerId);
        const key = nextKey();
        setState(prev => ({
          ...prev,
          log: [...prev.log, {
            key,
            kind: 'info',
            text: 'Backend sync timed out. Results are saved locally and will appear after a manual refresh.',
          }],
        }));
        return;
      }

      try {
        await getRun(sessionId);
        if (!stopped) {
          clearInterval(timerId);
          const key = nextKey();
          setState(prev => ({
            ...prev,
            phase: 'synced',
            log: [...prev.log, { key, kind: 'info', text: 'Results synchronized with backend.' }],
          }));
        }
      } catch {
        // Not yet available on the backend — keep polling.
      }
    }, POLL_INTERVAL_MS);

    return () => {
      stopped = true;
      clearInterval(timerId);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.phase, state.sessionId]);

  // ── Actions ──────────────────────────────────────────────────────────────────

  const start = useCallback(async () => {
    if (state.phase !== 'idle') return;
    setState(prev => ({ ...prev, phase: 'starting' }));

    try {
      const result = await startCompanionRun();

      if (result.type === 'conflict') {
        // A run is already in progress from a previous session — reconnect to it.
        const key = nextKey();
        setState(prev => ({
          ...prev,
          phase: 'running',
          jobId: result.jobId,
          workloads: [],
          log: [{ key, kind: 'info', text: 'A benchmark is already running — reconnecting.' }],
          sessionId: null,
          errorMessage: null,
        }));
        return;
      }

      const key = nextKey();
      setState(prev => ({
        ...prev,
        phase: 'running',
        jobId: result.jobId,
        workloads: [],
        log: [{ key, kind: 'info', text: 'Benchmark started on your local machine.' }],
        sessionId: null,
        errorMessage: null,
      }));
    } catch (err: unknown) {
      let message = 'An unexpected error occurred.';
      if (axios.isAxiosError(err)) {
        const status  = err.response?.status;
        const errCode = (err.response?.data as { error?: { code?: string } })?.error?.code;
        if (status === 503 && errCode === 'COMPANION_UNAVAILABLE') {
          message = 'Local Companion is not running. Please start it before running benchmarks.';
        } else if (status === 503 && errCode === 'NOT_CONFIGURED') {
          message = 'Local Companion is not configured on this server.';
        } else {
          message = `Failed to start benchmark (HTTP ${status ?? 'network error'}).`;
        }
      }
      setState(prev => ({ ...prev, phase: 'error', errorMessage: message }));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.phase]);

  const cancel = useCallback(async () => {
    if (state.phase !== 'running' || !state.jobId) return;
    // Errors are intentionally swallowed: the SSE stream delivers the
    // cancellation confirmation via an 'onCancelled' event.
    await cancelCompanionRun(state.jobId).catch(() => undefined);
  }, [state.phase, state.jobId]);

  const dismiss = useCallback(() => {
    closeEs();
    setState(INITIAL_STATE);
  }, []);

  return { state, start, cancel, dismiss };
}
