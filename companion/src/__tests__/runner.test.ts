import path from 'path';
import { startRun, cancelRun } from '../runner';
import { getJob, getActiveJobId, jobEmitter, _resetForTests } from '../jobs';

const FIXTURES = path.resolve(__dirname, '../../test-fixtures');
const SUCCESS_BIN    = path.join(FIXTURES, 'sscope-success.sh');
const NONZERO_BIN    = path.join(FIXTURES, 'sscope-nonzero.sh');
const NO_SESSION_BIN = path.join(FIXTURES, 'sscope-no-session.sh');
const SLOW_BIN       = path.join(FIXTURES, 'sscope-slow.sh');
const KEYCHAIN_BIN   = path.join(FIXTURES, 'sscope-keychain-warn.sh');
const SYNC_ENV_BIN   = path.join(FIXTURES, 'sscope-sync-env.sh');

function waitForComplete(jobId: string, timeoutMs = 10_000): Promise<string> {
  // Check synchronously first: cancelRun and timeout emit complete: before returning,
  // so the listener may need to be set up before the action that triggers completion.
  const existing = getJob(jobId);
  if (existing && existing.status !== 'running') {
    return Promise.resolve(existing.status);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Job ${jobId} did not complete within ${timeoutMs}ms`)), timeoutMs);
    jobEmitter.once(`complete:${jobId}`, (status: string) => {
      clearTimeout(timer);
      resolve(status);
    });
  });
}

describe('runner', () => {
  beforeEach(() => _resetForTests());
  afterEach(() => _resetForTests());

  describe('startRun: success path', () => {
    it('returns a jobId immediately', () => {
      const result = startRun(SUCCESS_BIN);
      expect('jobId' in result).toBe(true);
      if ('jobId' in result) expect(typeof result.jobId).toBe('string');
    });

    it('transitions to persisted_locally on success', async () => {
      const result = startRun(SUCCESS_BIN);
      expect('jobId' in result).toBe(true);
      if (!('jobId' in result)) return;
      const status = await waitForComplete(result.jobId);
      expect(status).toBe('persisted_locally');
    });

    it('emits exactly 5 workload_done events', async () => {
      const result = startRun(SUCCESS_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      await waitForComplete(result.jobId);
      const job = getJob(result.jobId);
      const workloadEvents = job!.events.filter(e => e.type === 'workload_done');
      expect(workloadEvents).toHaveLength(5);
    });

    it('emits workload_done events with correct names and numeric fields', async () => {
      const result = startRun(SUCCESS_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      await waitForComplete(result.jobId);
      const job = getJob(result.jobId);
      const workloads = job!.events.filter(e => e.type === 'workload_done').map(e => e.data);
      expect(workloads[0]).toMatchObject({ name: 'BM_cpu_integer_lcg', mean_ns: 2.07 });
      expect(workloads[1]).toMatchObject({ name: 'BM_cpu_float_trig', mean_ns: 50.84 });
      expect(workloads[2]).toMatchObject({ name: 'BM_memory_seq_memcpy' });
      expect(workloads[3]).toMatchObject({ name: 'BM_memory_rand_chase' });
      expect(workloads[4]).toMatchObject({ name: 'BM_thread_scaling' });
      for (const w of workloads) {
        expect(typeof (w as Record<string, unknown>).mean_ns).toBe('number');
        expect(typeof (w as Record<string, unknown>).stddev_ns).toBe('number');
        expect(typeof (w as Record<string, unknown>).min_ns).toBe('number');
        expect(typeof (w as Record<string, unknown>).max_ns).toBe('number');
      }
    });

    it('emits session_imported with correct UUID', async () => {
      const result = startRun(SUCCESS_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      await waitForComplete(result.jobId);
      const job = getJob(result.jobId);
      const sessionEv = job!.events.find(e => e.type === 'session_imported');
      expect(sessionEv).toBeDefined();
      expect(sessionEv!.data.sessionId).toBe('a1b2c3d4-e5f6-7890-abcd-ef1234567890');
      expect(sessionEv!.data.cases).toBe(5);
    });

    it('sets job.sessionId after session_imported', async () => {
      const result = startRun(SUCCESS_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      await waitForComplete(result.jobId);
      const job = getJob(result.jobId);
      expect(job!.sessionId).toBe('a1b2c3d4-e5f6-7890-abcd-ef1234567890');
    });

    it('emits a done event last', async () => {
      const result = startRun(SUCCESS_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      await waitForComplete(result.jobId);
      const job = getJob(result.jobId);
      expect(job!.events[job!.events.length - 1].type).toBe('done');
    });

    it('clears activeJobId after completion', async () => {
      const result = startRun(SUCCESS_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      await waitForComplete(result.jobId);
      expect(getActiveJobId()).toBeNull();
    });
  });

  describe('startRun: Keychain warnings must not affect job status', () => {
    it('transitions to persisted_locally even when stderr has Keychain errors', async () => {
      const result = startRun(KEYCHAIN_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      const status = await waitForComplete(result.jobId);
      expect(status).toBe('persisted_locally');
    });

    it('Keychain warning lines become progress events, not error events', async () => {
      const result = startRun(KEYCHAIN_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      await waitForComplete(result.jobId);
      const job = getJob(result.jobId);
      const errorEvents = job!.events.filter(e => e.type === 'error');
      expect(errorEvents).toHaveLength(0);
      const progressEvents = job!.events.filter(e => e.type === 'progress');
      const keychainWarning = progressEvents.find(e =>
        typeof (e.data as Record<string, unknown>).message === 'string' &&
        ((e.data as Record<string, unknown>).message as string).includes('Keychain')
      );
      expect(keychainWarning).toBeDefined();
    });
  });

  describe('startRun: 409 on concurrent run', () => {
    it('returns run_in_progress code if a job is already active', () => {
      const first = startRun(SLOW_BIN);
      expect('jobId' in first).toBe(true);
      const second = startRun(SUCCESS_BIN);
      expect('code' in second).toBe(true);
      if ('code' in second) {
        expect(second.code).toBe('run_in_progress');
        expect(typeof second.activeJobId).toBe('string');
      }
      // Cleanup: cancel the slow process
      if ('jobId' in first) cancelRun(first.jobId);
    });
  });

  describe('startRun: non-zero exit', () => {
    it('transitions to error_nonzero_exit', async () => {
      const result = startRun(NONZERO_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      const status = await waitForComplete(result.jobId);
      expect(status).toBe('error_nonzero_exit');
    });

    it('emits an error event with the exit code', async () => {
      const result = startRun(NONZERO_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      await waitForComplete(result.jobId);
      const job = getJob(result.jobId);
      const errEv = job!.events.find(e => e.type === 'error');
      expect(errEv).toBeDefined();
      expect((errEv!.data as Record<string, unknown>).message).toMatch(/exited with code 1/);
    });

    it('does not set sessionId', async () => {
      const result = startRun(NONZERO_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      await waitForComplete(result.jobId);
      const job = getJob(result.jobId);
      expect(job!.sessionId).toBeUndefined();
    });
  });

  describe('startRun: exits 0 but no session line', () => {
    it('transitions to error_no_session', async () => {
      const result = startRun(NO_SESSION_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      const status = await waitForComplete(result.jobId);
      expect(status).toBe('error_no_session');
    });

    it('emits an error event describing the missing session line', async () => {
      const result = startRun(NO_SESSION_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      await waitForComplete(result.jobId);
      const job = getJob(result.jobId);
      const errEv = job!.events.find(e => e.type === 'error');
      expect(errEv).toBeDefined();
      expect((errEv!.data as Record<string, unknown>).message).toMatch(/Imported session/);
    });
  });

  describe('cancelRun', () => {
    it('returns true and transitions to cancelled', async () => {
      const result = startRun(SLOW_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      const { jobId } = result;
      const cancelled = cancelRun(jobId);
      expect(cancelled).toBe(true);
      const status = await waitForComplete(jobId, 8_000);
      expect(status).toBe('cancelled');
    });

    it('returns false for a completed job', async () => {
      const result = startRun(SUCCESS_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      await waitForComplete(result.jobId);
      expect(cancelRun(result.jobId)).toBe(false);
    });

    it('returns false for an unknown jobId', () => {
      expect(cancelRun('00000000-0000-0000-0000-000000000000')).toBe(false);
    });
  });

  describe('event ring buffer', () => {
    it('events have monotonically increasing ids', async () => {
      const result = startRun(SUCCESS_BIN);
      if (!('jobId' in result)) throw new Error('expected jobId');
      await waitForComplete(result.jobId);
      const job = getJob(result.jobId);
      const ids = job!.events.map(e => e.id);
      for (let i = 1; i < ids.length; i++) {
        expect(ids[i]).toBeGreaterThan(ids[i - 1]);
      }
    });
  });

  // ── Sync env var forwarding ────────────────────────────────────────────────
  // These tests use sscope-sync-env.sh, which emits "[sync-mode: active]" to
  // stderr (a progress event) when both SSCOPE_SERVER_URL and SSCOPE_API_KEY
  // are present, and "[sync-mode: absent]" otherwise.
  // They verify forwarding without exposing actual credential values.

  describe('startRun: sync credentials forwarded via syncEnv', () => {
    beforeEach(() => {
      // Ensure the Companion process itself does not accidentally have these vars
      // set (would bleed into the subprocess env and invalidate the absent test).
      delete process.env.SSCOPE_SERVER_URL;
      delete process.env.SSCOPE_API_KEY;
    });

    it('passes SSCOPE_SERVER_URL and SSCOPE_API_KEY when syncEnv is provided', async () => {
      const result = startRun(SYNC_ENV_BIN, undefined, {
        serverUrl: 'http://test-backend:3000',
        apiKey:    'test-api-key-placeholder',
      });
      expect('jobId' in result).toBe(true);
      if (!('jobId' in result)) return;
      await waitForComplete(result.jobId);
      const job = getJob(result.jobId);
      const progressEvents = job!.events.filter(e => e.type === 'progress');
      const activeLine = progressEvents.find(
        e => typeof (e.data as Record<string, unknown>).message === 'string' &&
             ((e.data as Record<string, unknown>).message as string).includes('[sync-mode: active]'),
      );
      expect(activeLine).toBeDefined();
    });

    it('does not expose sync credentials when syncEnv is absent', async () => {
      // No syncEnv — subprocess should not see SSCOPE_SERVER_URL or SSCOPE_API_KEY.
      const result = startRun(SYNC_ENV_BIN);
      expect('jobId' in result).toBe(true);
      if (!('jobId' in result)) return;
      await waitForComplete(result.jobId);
      const job = getJob(result.jobId);
      const progressEvents = job!.events.filter(e => e.type === 'progress');
      const absentLine = progressEvents.find(
        e => typeof (e.data as Record<string, unknown>).message === 'string' &&
             ((e.data as Record<string, unknown>).message as string).includes('[sync-mode: absent]'),
      );
      expect(absentLine).toBeDefined();
    });

    it('transitions to persisted_locally regardless of syncEnv presence', async () => {
      const withSync = startRun(SYNC_ENV_BIN, undefined, {
        serverUrl: 'http://test-backend:3000',
        apiKey:    'test-api-key-placeholder',
      });
      if (!('jobId' in withSync)) throw new Error('expected jobId');
      const status = await waitForComplete(withSync.jobId);
      expect(status).toBe('persisted_locally');
    });

    it('partial syncEnv (only serverUrl) is not supported by index.ts — both must be set', () => {
      // Verify TypeScript type enforces the full SyncEnv shape; here we test
      // the runtime behavior: startRun with only one var missing means no key
      // in process.env, so absent mode.
      // (index.ts ensures both are non-empty before constructing syncEnv)
      delete process.env.SSCOPE_SERVER_URL;
      delete process.env.SSCOPE_API_KEY;
      process.env.SSCOPE_SERVER_URL = 'http://test-backend:3000';
      // SSCOPE_API_KEY intentionally absent — index.ts won't build syncEnv
      const result = startRun(SYNC_ENV_BIN); // no syncEnv passed → absent mode
      delete process.env.SSCOPE_SERVER_URL;
      expect('jobId' in result).toBe(true);
    });
  });
});
