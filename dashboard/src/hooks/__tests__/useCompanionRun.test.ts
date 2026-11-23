import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// Mock the companion API module so we control all network calls and EventSource.
vi.mock('../../api/companion', () => ({
  startCompanionRun:      vi.fn(),
  cancelCompanionRun:     vi.fn(),
  connectCompanionEvents: vi.fn(),
}));

// Mock the runs API so backend polling doesn't make real HTTP calls.
vi.mock('../../api/runs', () => ({
  getRun: vi.fn(),
}));

import * as companionApi from '../../api/companion';
import * as runsApi from '../../api/runs';
import { useCompanionRun } from '../useCompanionRun';

type SseHandlers = companionApi.SseHandlers;
type MockEs = { close: ReturnType<typeof vi.fn> };

// Factory that records the handlers passed to connectCompanionEvents.
let capturedHandlers: SseHandlers | null = null;
let mockEs: MockEs;

function setupMockConnectCompanionEvents() {
  mockEs = { close: vi.fn() };
  vi.mocked(companionApi.connectCompanionEvents).mockImplementation(
    (_jobId, handlers) => {
      capturedHandlers = handlers;
      return mockEs as unknown as EventSource;
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  capturedHandlers = null;
  setupMockConnectCompanionEvents();
});

// ── idle → starting → running → persisted_locally ─────────────────────────────

describe('happy path', () => {
  it('starts in idle phase', () => {
    const { result } = renderHook(() => useCompanionRun());
    expect(result.current.state.phase).toBe('idle');
  });

  it('transitions to running after start() with a new jobId', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });

    expect(result.current.state.phase).toBe('running');
    expect(result.current.state.jobId).toBe('job-1');
    expect(companionApi.connectCompanionEvents).toHaveBeenCalledWith('job-1', expect.any(Object));
  });

  it('transitions to persisted_locally on onDone', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });
    act(() => { capturedHandlers!.onDone(); });

    expect(result.current.state.phase).toBe('persisted_locally');
    expect(mockEs.close).toHaveBeenCalled();
  });

  it('accumulates workload results', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });
    act(() => {
      capturedHandlers!.onWorkloadDone({ name: 'BM_cpu', mean_ns: 100, stddev_ns: 5, min_ns: 90, max_ns: 120 });
      capturedHandlers!.onWorkloadDone({ name: 'BM_mem', mean_ns: 500, stddev_ns: 10, min_ns: 480, max_ns: 540 });
    });

    expect(result.current.state.workloads).toHaveLength(2);
    expect(result.current.state.workloads[0].name).toBe('BM_cpu');
    expect(result.current.state.workloads[1].name).toBe('BM_mem');
  });

  it('records sessionId from onSessionImported', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });
    act(() => {
      capturedHandlers!.onSessionImported({ sessionId: 'sess-uuid', cases: 5 });
    });

    expect(result.current.state.sessionId).toBe('sess-uuid');
  });

  it('adds info and workload entries to log', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });
    act(() => {
      capturedHandlers!.onWorkloadDone({ name: 'BM_cpu', mean_ns: 100, stddev_ns: 5, min_ns: 90, max_ns: 120 });
      capturedHandlers!.onProgress({ message: 'running warmup' });
    });

    const kinds = result.current.state.log.map(l => l.kind);
    expect(kinds).toContain('workload');
    expect(kinds).toContain('progress');
  });
});

// ── conflict ──────────────────────────────────────────────────────────────────

describe('conflict (run already in progress)', () => {
  it('reconnects to the existing jobId on 409', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'conflict', jobId: 'existing-job' });
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });

    expect(result.current.state.phase).toBe('running');
    expect(result.current.state.jobId).toBe('existing-job');
    expect(companionApi.connectCompanionEvents).toHaveBeenCalledWith('existing-job', expect.any(Object));
  });
});

// ── cancellation ──────────────────────────────────────────────────────────────

describe('cancellation', () => {
  it('calls cancelCompanionRun and transitions to cancelled on onCancelled', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    vi.mocked(companionApi.cancelCompanionRun).mockResolvedValue(undefined);
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });
    await act(async () => { await result.current.cancel(); });

    expect(companionApi.cancelCompanionRun).toHaveBeenCalledWith('job-1');

    act(() => { capturedHandlers!.onCancelled(); });
    expect(result.current.state.phase).toBe('cancelled');
    expect(mockEs.close).toHaveBeenCalled();
  });

  it('cancel() is a no-op when not running', async () => {
    const { result } = renderHook(() => useCompanionRun());
    await act(async () => { await result.current.cancel(); });
    expect(companionApi.cancelCompanionRun).not.toHaveBeenCalled();
  });

  it('swallows cancelCompanionRun errors gracefully', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    vi.mocked(companionApi.cancelCompanionRun).mockRejectedValue(new Error('timeout'));
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });
    await expect(act(async () => { await result.current.cancel(); })).resolves.toBeUndefined();
  });
});

// ── error paths ───────────────────────────────────────────────────────────────

describe('error paths', () => {
  it('transitions to error on 503 COMPANION_UNAVAILABLE', async () => {
    const err = Object.assign(new Error('503'), {
      isAxiosError: true,
      response: { status: 503, data: { error: { code: 'COMPANION_UNAVAILABLE' } } },
    });
    vi.mocked(companionApi.startCompanionRun).mockRejectedValue(err);
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });

    expect(result.current.state.phase).toBe('error');
    expect(result.current.state.errorMessage).toContain('not running');
  });

  it('transitions to error on 503 NOT_CONFIGURED', async () => {
    const err = Object.assign(new Error('503'), {
      isAxiosError: true,
      response: { status: 503, data: { error: { code: 'NOT_CONFIGURED' } } },
    });
    vi.mocked(companionApi.startCompanionRun).mockRejectedValue(err);
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });

    expect(result.current.state.phase).toBe('error');
    expect(result.current.state.errorMessage).toContain('not configured');
  });

  it('transitions to error after 5 consecutive SSE connection failures', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });

    act(() => {
      for (let i = 0; i < 5; i++) capturedHandlers!.onConnectionError();
    });

    expect(result.current.state.phase).toBe('error');
    expect(result.current.state.errorMessage).toContain('Lost connection');
  });

  it('resets connection error count after a successful event', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });

    act(() => {
      capturedHandlers!.onConnectionError();
      capturedHandlers!.onConnectionError();
      capturedHandlers!.onConnectionError();
      capturedHandlers!.onConnectionError();
      // Successful event resets the counter
      capturedHandlers!.onProgress({ message: 'alive' });
      // Now 4 more connection errors — should NOT trigger error (total < 5 since reset)
      capturedHandlers!.onConnectionError();
      capturedHandlers!.onConnectionError();
      capturedHandlers!.onConnectionError();
      capturedHandlers!.onConnectionError();
    });

    // Phase should still be running (4 consecutive errors after reset)
    expect(result.current.state.phase).toBe('running');
  });
});

// ── dismiss ───────────────────────────────────────────────────────────────────

describe('dismiss', () => {
  it('returns to idle after dismiss()', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });
    act(() => { capturedHandlers!.onDone(); });
    act(() => { result.current.dismiss(); });

    expect(result.current.state.phase).toBe('idle');
    expect(result.current.state.jobId).toBeNull();
    expect(result.current.state.workloads).toHaveLength(0);
  });

  it('start() is a no-op when not idle', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    const { result } = renderHook(() => useCompanionRun());

    await act(async () => { await result.current.start(); });
    // phase is 'running', call start() again
    await act(async () => { await result.current.start(); });

    // Should only have been called once
    expect(companionApi.startCompanionRun).toHaveBeenCalledTimes(1);
  });
});

// ── sync_pending / synced ─────────────────────────────────────────────────────

describe('sync_pending / synced', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  async function startToSyncPending() {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    const { result } = renderHook(() => useCompanionRun());
    await act(async () => { await result.current.start(); });
    act(() => { capturedHandlers!.onSessionImported({ sessionId: 'sess-uuid-0001', cases: 3 }); });
    act(() => { capturedHandlers!.onDone(); });
    return result;
  }

  it('transitions to sync_pending on onDone when sessionId is known', async () => {
    const result = await startToSyncPending();
    expect(result.current.state.phase).toBe('sync_pending');
    expect(result.current.state.sessionId).toBe('sess-uuid-0001');
  });

  it('stays persisted_locally on onDone when no sessionId', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    const { result } = renderHook(() => useCompanionRun());
    await act(async () => { await result.current.start(); });
    // No onSessionImported — sessionId stays null
    act(() => { capturedHandlers!.onDone(); });
    expect(result.current.state.phase).toBe('persisted_locally');
  });

  it('polls getRun with the correct sessionId after each interval', async () => {
    vi.mocked(runsApi.getRun).mockRejectedValue(new Error('not yet'));
    await startToSyncPending();

    await act(async () => { await vi.runAllTimersAsync(); });

    expect(runsApi.getRun).toHaveBeenCalledWith('sess-uuid-0001');
  });

  it('transitions to synced when getRun succeeds', async () => {
    vi.mocked(runsApi.getRun).mockResolvedValue({ session_id: 'sess-uuid-0001' } as never);
    const result = await startToSyncPending();

    await act(async () => {
      vi.advanceTimersByTime(3_000);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.state.phase).toBe('synced');
    expect(result.current.state.log.some(l => l.text.includes('synchronized'))).toBe(true);
  });

  it('remains sync_pending and logs a timeout message after 5 minutes', async () => {
    vi.mocked(runsApi.getRun).mockRejectedValue(new Error('not yet'));
    const result = await startToSyncPending();

    await act(async () => {
      vi.advanceTimersByTime(5 * 60 * 1_000 + 3_000);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.state.phase).toBe('sync_pending');
    expect(result.current.state.log.some(l => l.text.includes('timed out'))).toBe(true);
  });

  it('dismiss() stops polling and returns to idle', async () => {
    vi.mocked(runsApi.getRun).mockRejectedValue(new Error('not yet'));
    const result = await startToSyncPending();

    act(() => { result.current.dismiss(); });

    await act(async () => {
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();
    });

    expect(runsApi.getRun).not.toHaveBeenCalled();
    expect(result.current.state.phase).toBe('idle');
  });
});

// ── demo mode isolation ────────────────────────────────────────────────────────

describe('demo mode isolation', () => {
  it('makes no companion network calls on mount', () => {
    renderHook(() => useCompanionRun());

    expect(companionApi.startCompanionRun).not.toHaveBeenCalled();
    expect(companionApi.connectCompanionEvents).not.toHaveBeenCalled();
    expect(companionApi.cancelCompanionRun).not.toHaveBeenCalled();
  });

  it('start() is the sole entry point for companion activity', async () => {
    vi.mocked(companionApi.startCompanionRun).mockResolvedValue({ type: 'ok', jobId: 'job-1' });
    const { result } = renderHook(() => useCompanionRun());

    expect(companionApi.startCompanionRun).not.toHaveBeenCalled();
    expect(companionApi.connectCompanionEvents).not.toHaveBeenCalled();

    await act(async () => { await result.current.start(); });

    expect(companionApi.startCompanionRun).toHaveBeenCalledTimes(1);
    expect(companionApi.connectCompanionEvents).toHaveBeenCalledTimes(1);
  });
});
