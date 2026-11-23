import type { RunPhase } from '../hooks/useCompanionRun';
import Spinner from './Spinner';

interface RunButtonProps {
  phase:   RunPhase;
  onStart: () => void;
  onCancel:() => void;
}

export default function RunButton({ phase, onStart, onCancel }: RunButtonProps) {
  if (phase === 'idle') {
    return (
      <button
        className="btn"
        onClick={onStart}
        aria-label="Run benchmarks on your local machine"
      >
        Run Benchmarks
      </button>
    );
  }

  if (phase === 'starting') {
    return (
      <button className="btn" disabled aria-label="Starting benchmark" aria-busy="true">
        <Spinner />
        Starting…
      </button>
    );
  }

  if (phase === 'running') {
    return (
      <button
        className="btn btn-outline"
        onClick={onCancel}
        aria-label="Cancel run"
      >
        Cancel Run
      </button>
    );
  }

  // persisted_locally / cancelled / error — no action button here;
  // dismiss is provided by the RunLog panel instead.
  return null;
}
