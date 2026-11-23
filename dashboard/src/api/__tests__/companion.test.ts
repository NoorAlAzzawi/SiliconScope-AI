import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the axios client before importing the module under test.
vi.mock('../client', () => ({
  default: {
    get:    vi.fn(),
    post:   vi.fn(),
    delete: vi.fn(),
  },
}));

import client from '../client';
import {
  getCompanionStatus,
  startCompanionRun,
  cancelCompanionRun,
  connectCompanionEvents,
} from '../companion';

const mockGet    = vi.mocked(client.get);
const mockPost   = vi.mocked(client.post);
const mockDelete = vi.mocked(client.delete);

beforeEach(() => {
  vi.clearAllMocks();
  // Reset any global EventSource mock between tests
  vi.unstubAllGlobals();
});

// ── getCompanionStatus ────────────────────────────────────────────────────────

describe('getCompanionStatus', () => {
  it('returns status when companion is idle', async () => {
    mockGet.mockResolvedValueOnce({ data: { available: true } });
    const result = await getCompanionStatus();
    expect(result).toEqual({ available: true });
    expect(mockGet).toHaveBeenCalledWith('/api/v1/companion/status');
  });

  it('returns status with jobId when a run is active', async () => {
    mockGet.mockResolvedValueOnce({ data: { available: false, jobId: 'abc-123' } });
    const result = await getCompanionStatus();
    expect(result).toEqual({ available: false, jobId: 'abc-123' });
  });

  it('propagates errors from the client', async () => {
    mockGet.mockRejectedValueOnce(new Error('network'));
    await expect(getCompanionStatus()).rejects.toThrow('network');
  });
});

// ── startCompanionRun ─────────────────────────────────────────────────────────

describe('startCompanionRun', () => {
  it('returns {type:ok, jobId} on 202', async () => {
    mockPost.mockResolvedValueOnce({ data: { jobId: 'job-xyz' } });
    const result = await startCompanionRun();
    expect(result).toEqual({ type: 'ok', jobId: 'job-xyz' });
    expect(mockPost).toHaveBeenCalledWith('/api/v1/companion/run');
  });

  it('returns {type:conflict, jobId} on 409', async () => {
    const axiosError = Object.assign(new Error('conflict'), {
      isAxiosError: true,
      response: { status: 409, data: { jobId: 'existing-job' } },
    });
    mockPost.mockRejectedValueOnce(axiosError);
    const result = await startCompanionRun();
    expect(result).toEqual({ type: 'conflict', jobId: 'existing-job' });
  });

  it('propagates non-409 axios errors', async () => {
    const axiosError = Object.assign(new Error('server error'), {
      isAxiosError: true,
      response: { status: 503, data: { error: { code: 'COMPANION_UNAVAILABLE' } } },
    });
    mockPost.mockRejectedValueOnce(axiosError);
    await expect(startCompanionRun()).rejects.toThrow('server error');
  });

  it('propagates network errors (no response)', async () => {
    const netError = Object.assign(new Error('Network Error'), { isAxiosError: true });
    mockPost.mockRejectedValueOnce(netError);
    await expect(startCompanionRun()).rejects.toThrow('Network Error');
  });
});

// ── cancelCompanionRun ────────────────────────────────────────────────────────

describe('cancelCompanionRun', () => {
  it('calls DELETE with the encoded jobId', async () => {
    mockDelete.mockResolvedValueOnce({ data: null });
    await cancelCompanionRun('my-job-id');
    expect(mockDelete).toHaveBeenCalledWith('/api/v1/companion/run/my-job-id');
  });

  it('URL-encodes the jobId', async () => {
    mockDelete.mockResolvedValueOnce({ data: null });
    await cancelCompanionRun('a/b c');
    expect(mockDelete).toHaveBeenCalledWith('/api/v1/companion/run/a%2Fb%20c');
  });
});

// ── connectCompanionEvents ────────────────────────────────────────────────────

describe('connectCompanionEvents', () => {
  function makeMockEs() {
    const listeners: Record<string, EventListener[]> = {};
    return {
      addEventListener: vi.fn((type: string, fn: EventListener) => {
        (listeners[type] ??= []).push(fn);
      }),
      close: vi.fn(),
      _emit(type: string, data?: unknown) {
        const event = data !== undefined
          ? Object.assign(new MessageEvent(type, { data: JSON.stringify(data) }))
          : new Event(type);
        listeners[type]?.forEach(fn => fn(event));
      },
    };
  }

  it('opens EventSource at the correct URL with withCredentials', () => {
    // Must use a named function (not arrow) so it can be called with `new`.
    const mockInstance = makeMockEs();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const MockEs = vi.fn(function MockEventSource(this: any) { return mockInstance; });
    vi.stubGlobal('EventSource', MockEs);

    connectCompanionEvents('test-job', {
      onWorkloadDone:    vi.fn(),
      onSessionImported: vi.fn(),
      onProgress:        vi.fn(),
      onRunError:        vi.fn(),
      onDone:            vi.fn(),
      onCancelled:       vi.fn(),
      onConnectionError: vi.fn(),
    });

    expect(MockEs).toHaveBeenCalledWith(
      '/api/v1/companion/events/test-job',
      { withCredentials: true },
    );
  });

  it('calls onWorkloadDone with parsed data', () => {
    const mockEs = makeMockEs();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.stubGlobal('EventSource', vi.fn(function(this: any) { return mockEs; }));

    const handlers = {
      onWorkloadDone:    vi.fn(),
      onSessionImported: vi.fn(),
      onProgress:        vi.fn(),
      onRunError:        vi.fn(),
      onDone:            vi.fn(),
      onCancelled:       vi.fn(),
      onConnectionError: vi.fn(),
    };

    connectCompanionEvents('job', handlers);
    mockEs._emit('workload_done', { name: 'BM_cpu', mean_ns: 100, stddev_ns: 5, min_ns: 90, max_ns: 120 });
    expect(handlers.onWorkloadDone).toHaveBeenCalledWith(
      { name: 'BM_cpu', mean_ns: 100, stddev_ns: 5, min_ns: 90, max_ns: 120 },
    );
  });

  it('calls onRunError for server-sent error events (MessageEvent)', () => {
    const mockEs = makeMockEs();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.stubGlobal('EventSource', vi.fn(function(this: any) { return mockEs; }));

    const handlers = {
      onWorkloadDone:    vi.fn(),
      onSessionImported: vi.fn(),
      onProgress:        vi.fn(),
      onRunError:        vi.fn(),
      onDone:            vi.fn(),
      onCancelled:       vi.fn(),
      onConnectionError: vi.fn(),
    };

    connectCompanionEvents('job', handlers);
    mockEs._emit('error', { message: 'sscope exited with code 1' });
    expect(handlers.onRunError).toHaveBeenCalledWith({ message: 'sscope exited with code 1' });
    expect(handlers.onConnectionError).not.toHaveBeenCalled();
  });

  it('calls onConnectionError for connection failure (plain Event)', () => {
    const mockEs = makeMockEs();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.stubGlobal('EventSource', vi.fn(function(this: any) { return mockEs; }));

    const handlers = {
      onWorkloadDone:    vi.fn(),
      onSessionImported: vi.fn(),
      onProgress:        vi.fn(),
      onRunError:        vi.fn(),
      onDone:            vi.fn(),
      onCancelled:       vi.fn(),
      onConnectionError: vi.fn(),
    };

    connectCompanionEvents('job', handlers);
    mockEs._emit('error'); // plain Event, no data
    expect(handlers.onConnectionError).toHaveBeenCalled();
    expect(handlers.onRunError).not.toHaveBeenCalled();
  });

  it('calls onDone when done event fires', () => {
    const mockEs = makeMockEs();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.stubGlobal('EventSource', vi.fn(function(this: any) { return mockEs; }));

    const handlers = {
      onWorkloadDone:    vi.fn(),
      onSessionImported: vi.fn(),
      onProgress:        vi.fn(),
      onRunError:        vi.fn(),
      onDone:            vi.fn(),
      onCancelled:       vi.fn(),
      onConnectionError: vi.fn(),
    };

    connectCompanionEvents('job', handlers);
    mockEs._emit('done', {});
    expect(handlers.onDone).toHaveBeenCalled();
  });

  it('URL-encodes the jobId in the EventSource URL', () => {
    const mockInstance = makeMockEs();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const MockEs = vi.fn(function MockEventSource(this: any) { return mockInstance; });
    vi.stubGlobal('EventSource', MockEs);

    connectCompanionEvents('a/b c', {
      onWorkloadDone:    vi.fn(),
      onSessionImported: vi.fn(),
      onProgress:        vi.fn(),
      onRunError:        vi.fn(),
      onDone:            vi.fn(),
      onCancelled:       vi.fn(),
      onConnectionError: vi.fn(),
    });

    expect(MockEs).toHaveBeenCalledWith(
      '/api/v1/companion/events/a%2Fb%20c',
      expect.anything(),
    );
  });
});
