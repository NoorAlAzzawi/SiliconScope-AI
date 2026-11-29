import { spawn } from 'child_process';
import { createInterface } from 'readline';
import { randomUUID } from 'crypto';
import {
  getActiveJobId,
  setActiveJobId,
  registerJob,
  pushEvent,
  completeJob,
  getJob,
} from './jobs';
import type { Job } from './types';

// Exact patterns verified from main.cpp:184-189 and main.cpp:247-248.
// Two spaces before each field name, std::fixed with setprecision(2).
const WORKLOAD_RE = /^(BM_\S+)  mean=([\d.]+)ns  stddev=([\d.]+)ns  min=([\d.]+)ns  max=([\d.]+)ns$/;
const SESSION_RE  = /^Imported session ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})  cases=(\d+)$/;

const HARD_TIMEOUT_MS  = 10 * 60 * 1000; // 10 minutes
const SIGKILL_GRACE_MS = 5_000;           // 5 seconds after SIGTERM

export interface StartRunResult {
  jobId: string;
}

export interface StartRunError {
  code: 'run_in_progress';
  activeJobId: string;
}

function killWithGrace(job: Job, signal: 'SIGTERM'): void {
  const pid = job.proc.pid;
  if (!pid) return;

  // Kill the entire process group (negative PID) so child processes spawned by
  // the sscope binary (e.g. the shell wrapping a test fixture) also receive
  // the signal. Falls back to killing only the direct child if the group kill fails.
  try {
    process.kill(-pid, signal);
  } catch {
    try { job.proc.kill(signal); } catch { /* already gone */ }
  }

  const killTimer = setTimeout(() => {
    try { process.kill(-pid, 'SIGKILL'); } catch {
      try { job.proc.kill('SIGKILL'); } catch { /* already gone */ }
    }
  }, SIGKILL_GRACE_MS);

  job.proc.once('exit', () => clearTimeout(killTimer));
}

export interface SyncEnv {
  serverUrl: string;
  apiKey: string;
}

export function startRun(
  binaryPath: string,
  dbPath?: string,
  syncEnv?: SyncEnv,
): StartRunResult | StartRunError {
  const existing = getActiveJobId();
  if (existing) {
    return { code: 'run_in_progress', activeJobId: existing };
  }

  const jobId = randomUUID();

  // Fixed command: binary + 'run' + optional --db override.
  // No request fields are ever interpolated here.
  const args: string[] = ['run'];
  if (dbPath) args.push('--db', dbPath);

  // Credentials are injected via environment variables, never via CLI args,
  // to prevent exposure in process listings (ps aux shows argv, not env).
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  if (syncEnv) {
    childEnv.SSCOPE_SERVER_URL = syncEnv.serverUrl;
    childEnv.SSCOPE_API_KEY    = syncEnv.apiKey;
  }

  const proc = spawn(binaryPath, args, {
    shell: false,
    // detached: true creates a new process group with the child as leader.
    // This lets us kill the entire tree (sscope + any children it spawns)
    // via process.kill(-pid, signal) without affecting the companion itself.
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd: process.cwd(),
    env: childEnv,
  });

  const job: Job = {
    id: jobId,
    status: 'running',
    proc,
    events: [],
    startedAt: new Date(),
  };

  registerJob(job);
  setActiveJobId(jobId);

  // Hard timeout
  const hardTimeout = setTimeout(() => {
    if (job.status === 'running') {
      pushEvent(jobId, 'error', { message: 'Hard timeout exceeded (10 minutes)' });
      killWithGrace(job, 'SIGTERM');
      completeJob(jobId, 'timeout', undefined, 'Hard timeout exceeded (10 minutes)');
    }
  }, HARD_TIMEOUT_MS);

  // stdout: parseable protocol lines
  const stdoutRl = createInterface({ input: proc.stdout!, crlfDelay: Infinity });
  stdoutRl.on('line', (line) => {
    if (!line.trim()) return;

    const wm = WORKLOAD_RE.exec(line);
    if (wm) {
      pushEvent(jobId, 'workload_done', {
        name:       wm[1],
        mean_ns:    parseFloat(wm[2]),
        stddev_ns:  parseFloat(wm[3]),
        min_ns:     parseFloat(wm[4]),
        max_ns:     parseFloat(wm[5]),
      });
      return;
    }

    const sm = SESSION_RE.exec(line);
    if (sm) {
      const j = getJob(jobId);
      if (j) j.sessionId = sm[1];
      pushEvent(jobId, 'session_imported', {
        sessionId: sm[1],
        cases: parseInt(sm[2], 10),
      });
    }
  });

  // stderr: progress messages; Keychain warnings treated as informational only
  const stderrRl = createInterface({ input: proc.stderr!, crlfDelay: Infinity });
  stderrRl.on('line', (line) => {
    if (!line.trim()) return;
    pushEvent(jobId, 'progress', { message: line });
  });

  proc.on('exit', (code) => {
    clearTimeout(hardTimeout);
    stdoutRl.close();
    stderrRl.close();

    if (job.status !== 'running') return; // already timeout or cancelled

    const exitCode = code ?? 1;

    if (exitCode !== 0) {
      pushEvent(jobId, 'error', { message: `sscope exited with code ${exitCode}` });
      completeJob(jobId, 'error_nonzero_exit', exitCode, `sscope exited with code ${exitCode}`);
      return;
    }

    if (!job.sessionId) {
      pushEvent(jobId, 'error', {
        message: 'sscope exited 0 but no "Imported session" line was received',
      });
      completeJob(jobId, 'error_no_session', 0, 'No session ID parsed from stdout');
      return;
    }

    pushEvent(jobId, 'done', {});
    completeJob(jobId, 'persisted_locally', 0);
  });

  proc.on('error', (err) => {
    clearTimeout(hardTimeout);
    pushEvent(jobId, 'error', { message: `Failed to spawn sscope: ${err.message}` });
    completeJob(jobId, 'error_nonzero_exit', undefined, err.message);
  });

  return { jobId };
}

export function cancelRun(jobId: string): boolean {
  const job = getJob(jobId);
  if (!job || job.status !== 'running') return false;
  pushEvent(jobId, 'cancelled', { message: 'Run cancelled by user' });
  killWithGrace(job, 'SIGTERM');
  completeJob(jobId, 'cancelled', undefined, 'Cancelled by user');
  return true;
}
