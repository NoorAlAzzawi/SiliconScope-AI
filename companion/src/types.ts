import type { ChildProcess } from 'child_process';

export type JobStatus =
  | 'running'
  | 'persisted_locally'
  | 'error_no_session'
  | 'error_nonzero_exit'
  | 'timeout'
  | 'cancelled';

export interface SseEvent {
  id: number;
  type: string;
  data: Record<string, unknown>;
}

export interface Job {
  id: string;
  status: JobStatus;
  proc: ChildProcess;
  events: SseEvent[];
  sessionId?: string;
  exitCode?: number;
  errorMessage?: string;
  startedAt: Date;
  completedAt?: Date;
}
