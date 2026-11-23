import type { CompanionRunState } from '../hooks/useCompanionRun';
import Spinner from './Spinner';

interface RunLogProps {
  state:        CompanionRunState;
  onDismiss:    () => void;
  onRefresh?:   () => void;
}

function statusLabel(state: CompanionRunState): string {
  switch (state.phase) {
    case 'running':          return 'Running…';
    case 'persisted_locally':return 'Saved to local database';
    case 'sync_pending':     return 'Syncing with backend…';
    case 'synced':           return 'Synchronized';
    case 'cancelled':        return 'Cancelled';
    case 'error':            return 'Error';
    default:                 return '';
  }
}

function panelClass(state: CompanionRunState): string {
  switch (state.phase) {
    case 'persisted_locally':
    case 'sync_pending':
    case 'synced':           return 'run-log-panel run-log-panel--success';
    case 'cancelled':        return 'run-log-panel run-log-panel--warning';
    case 'error':            return 'run-log-panel run-log-panel--error';
    default:                 return 'run-log-panel';
  }
}

export default function RunLog({ state, onDismiss, onRefresh }: RunLogProps) {
  const isInProgress = state.phase === 'running' || state.phase === 'sync_pending';
  const showRefresh  = (state.phase === 'persisted_locally' || state.phase === 'synced') && !!onRefresh;

  return (
    <div className={panelClass(state)} role="region" aria-label="Benchmark run log" aria-live="polite">
      <div className="run-log-header">
        <span className="run-log-status">
          {isInProgress && (
            <span className="run-log-spinner" aria-hidden="true"><Spinner /></span>
          )}
          {statusLabel(state)}
        </span>
        {state.jobId && (
          <span className="run-log-job-id" aria-label="Job ID">
            job {state.jobId.slice(0, 8)}
          </span>
        )}
        {!isInProgress && (
          <div className="run-log-actions">
            {showRefresh && (
              <button
                className="btn btn-outline"
                onClick={onRefresh}
                aria-label="Refresh results"
              >
                Refresh results
              </button>
            )}
            <button
              className="btn btn-outline"
              onClick={onDismiss}
              aria-label="Dismiss run log"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {state.errorMessage && (
        <p className="run-log-error-message" role="alert">{state.errorMessage}</p>
      )}

      {state.workloads.length > 0 && (
        <div className="run-log-workloads" aria-label="Workload results">
          <table className="run-log-table">
            <thead>
              <tr>
                <th scope="col">Workload</th>
                <th scope="col">Mean</th>
                <th scope="col">Std dev</th>
                <th scope="col">Min</th>
                <th scope="col">Max</th>
              </tr>
            </thead>
            <tbody>
              {state.workloads.map((w, i) => (
                <tr key={`${w.name}-${i}`}>
                  <td><code>{w.name}</code></td>
                  <td>{fmtNs(w.mean_ns)}</td>
                  <td>{fmtNs(w.stddev_ns)}</td>
                  <td>{fmtNs(w.min_ns)}</td>
                  <td>{fmtNs(w.max_ns)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {state.log.length > 0 && (
        <div className="run-log-entries" aria-label="Run log">
          {state.log.map(line => (
            <div
              key={line.key}
              className={`run-log-line run-log-line--${line.kind}`}
            >
              {line.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function fmtNs(ns: number): string {
  if (ns < 1_000)     return `${ns.toFixed(1)} ns`;
  if (ns < 1_000_000) return `${(ns / 1_000).toFixed(2)} µs`;
  return `${(ns / 1_000_000).toFixed(3)} ms`;
}
