import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RunLog from '../RunLog';
import type { CompanionRunState } from '../../hooks/useCompanionRun';

function makeState(overrides: Partial<CompanionRunState> = {}): CompanionRunState {
  return {
    phase: 'running',
    jobId: 'aaaaaaaa-0000-0000-0000-000000000000',
    workloads: [],
    log: [],
    sessionId: null,
    errorMessage: null,
    ...overrides,
  };
}

describe('RunLog', () => {
  it('shows the job ID (first 8 chars) in running phase', () => {
    const state = makeState({ phase: 'running', jobId: 'abcd1234-aaaa-bbbb-cccc-dddddddddddd' });
    render(<RunLog state={state} onDismiss={vi.fn()} />);
    expect(screen.getByText(/abcd1234/)).toBeInTheDocument();
  });

  it('shows "Running…" status label when running', () => {
    render(<RunLog state={makeState({ phase: 'running' })} onDismiss={vi.fn()} />);
    expect(screen.getByText('Running…')).toBeInTheDocument();
  });

  it('shows "Saved to local database" in persisted_locally phase', () => {
    render(<RunLog state={makeState({ phase: 'persisted_locally' })} onDismiss={vi.fn()} />);
    expect(screen.getByText('Saved to local database')).toBeInTheDocument();
  });

  it('shows "Cancelled" status in cancelled phase', () => {
    render(<RunLog state={makeState({ phase: 'cancelled' })} onDismiss={vi.fn()} />);
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
  });

  it('shows Dismiss button when job is done', () => {
    render(<RunLog state={makeState({ phase: 'persisted_locally' })} onDismiss={vi.fn()} />);
    expect(screen.getByRole('button', { name: /dismiss/i })).toBeInTheDocument();
  });

  it('calls onDismiss when Dismiss is clicked', async () => {
    const onDismiss = vi.fn();
    render(<RunLog state={makeState({ phase: 'cancelled' })} onDismiss={onDismiss} />);
    await userEvent.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('shows Dismiss button is absent while running', () => {
    render(<RunLog state={makeState({ phase: 'running' })} onDismiss={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /dismiss/i })).not.toBeInTheDocument();
  });

  it('shows "Refresh results" button in persisted_locally phase when onRefresh is provided', () => {
    render(
      <RunLog
        state={makeState({ phase: 'persisted_locally' })}
        onDismiss={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /refresh results/i })).toBeInTheDocument();
  });

  it('calls onRefresh when "Refresh results" is clicked', async () => {
    const onRefresh = vi.fn();
    render(
      <RunLog
        state={makeState({ phase: 'persisted_locally' })}
        onDismiss={vi.fn()}
        onRefresh={onRefresh}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /refresh results/i }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it('renders workload results table when workloads present', () => {
    const state = makeState({
      phase: 'persisted_locally',
      workloads: [
        { name: 'BM_cpu_integer_lcg', mean_ns: 2070, stddev_ns: 210, min_ns: 1970, max_ns: 2840 },
      ],
    });
    render(<RunLog state={state} onDismiss={vi.fn()} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('BM_cpu_integer_lcg')).toBeInTheDocument();
  });

  it('renders log lines', () => {
    const state = makeState({
      log: [
        { key: '0', kind: 'info',     text: 'Benchmark started on your local machine.' },
        { key: '1', kind: 'progress', text: 'running warmup' },
        { key: '2', kind: 'error',    text: 'Some error occurred' },
      ],
    });
    render(<RunLog state={state} onDismiss={vi.fn()} />);
    expect(screen.getByText('Benchmark started on your local machine.')).toBeInTheDocument();
    expect(screen.getByText('running warmup')).toBeInTheDocument();
    expect(screen.getByText('Some error occurred')).toBeInTheDocument();
  });

  it('shows errorMessage as an alert in error phase', () => {
    const state = makeState({
      phase: 'error',
      errorMessage: 'Local Companion is not running.',
    });
    render(<RunLog state={state} onDismiss={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Local Companion is not running.');
  });

  it('no Refresh button when phase is cancelled', () => {
    render(
      <RunLog
        state={makeState({ phase: 'cancelled' })}
        onDismiss={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: /refresh results/i })).not.toBeInTheDocument();
  });

  it('shows "Syncing with backend…" in sync_pending phase', () => {
    render(<RunLog state={makeState({ phase: 'sync_pending' })} onDismiss={vi.fn()} />);
    expect(screen.getByText('Syncing with backend…')).toBeInTheDocument();
  });

  it('shows Dismiss in sync_pending phase', () => {
    render(<RunLog state={makeState({ phase: 'sync_pending' })} onDismiss={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /dismiss/i })).not.toBeInTheDocument();
  });

  it('does not show Refresh in sync_pending phase', () => {
    render(
      <RunLog
        state={makeState({ phase: 'sync_pending' })}
        onDismiss={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: /refresh results/i })).not.toBeInTheDocument();
  });

  it('shows "Synchronized" in synced phase', () => {
    render(<RunLog state={makeState({ phase: 'synced' })} onDismiss={vi.fn()} />);
    expect(screen.getByText('Synchronized')).toBeInTheDocument();
  });

  it('shows Refresh and Dismiss in synced phase', () => {
    render(
      <RunLog
        state={makeState({ phase: 'synced' })}
        onDismiss={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /refresh results/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /dismiss/i })).toBeInTheDocument();
  });
});
