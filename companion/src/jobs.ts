import { EventEmitter } from 'events';
import type { Job, JobStatus, SseEvent } from './types';

const MAX_RING_BUFFER = 10_000;
const EVICTION_DELAY_MS = 5 * 60 * 1000; // 5 minutes

const jobs = new Map<string, Job>();
const evictionTimers = new Map<string, NodeJS.Timeout>();

export const jobEmitter = new EventEmitter();
jobEmitter.setMaxListeners(500);

let _activeJobId: string | null = null;

export function getActiveJobId(): string | null {
  return _activeJobId;
}

export function setActiveJobId(id: string | null): void {
  _activeJobId = id;
}

export function getJob(id: string): Job | undefined {
  return jobs.get(id);
}

export function registerJob(job: Job): void {
  jobs.set(job.id, job);
}

let _eventSeq = 0;

export function pushEvent(jobId: string, type: string, data: Record<string, unknown>): void {
  const job = jobs.get(jobId);
  if (!job) return;

  _eventSeq++;
  const ev: SseEvent = { id: _eventSeq, type, data };

  if (job.events.length >= MAX_RING_BUFFER) {
    job.events.shift();
  }
  job.events.push(ev);
  jobEmitter.emit(`event:${jobId}`, ev);
}

export function completeJob(
  jobId: string,
  status: JobStatus,
  exitCode?: number,
  errorMessage?: string
): void {
  const job = jobs.get(jobId);
  if (!job) return;

  job.status = status;
  job.exitCode = exitCode;
  job.errorMessage = errorMessage;
  job.completedAt = new Date();

  if (_activeJobId === jobId) _activeJobId = null;

  jobEmitter.emit(`complete:${jobId}`, status);

  // Schedule eviction
  const timer = setTimeout(() => {
    jobs.delete(jobId);
    evictionTimers.delete(jobId);
    jobEmitter.removeAllListeners(`event:${jobId}`);
    jobEmitter.removeAllListeners(`complete:${jobId}`);
  }, EVICTION_DELAY_MS);
  evictionTimers.set(jobId, timer);
}

export function allJobIds(): string[] {
  return [...jobs.keys()];
}

// Exposed for tests only
export function _resetForTests(): void {
  for (const timer of evictionTimers.values()) clearTimeout(timer);
  jobs.clear();
  evictionTimers.clear();
  jobEmitter.removeAllListeners();
  _activeJobId = null;
  _eventSeq = 0;
}
