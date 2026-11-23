import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test-utils/renderWithProviders';
import RunsPage from '../RunsPage';

vi.mock('../../api/runs', () => ({
  getRuns: vi.fn(),
  getRun: vi.fn(),
}));

// Mock the companion hook so RunsPage tests stay independent of companion logic.
vi.mock('../../hooks/useCompanionRun', () => ({
  useCompanionRun: vi.fn(),
}));

import * as runsApi from '../../api/runs';
import * as companionHook from '../../hooks/useCompanionRun';

function makeCompanionState(overrides: Partial<import('../../hooks/useCompanionRun').CompanionRunState> = {}) {
  return {
    phase: 'idle' as const,
    jobId: null,
    workloads: [],
    log: [],
    sessionId: null,
    errorMessage: null,
    ...overrides,
  };
}

function setupIdleCompanion() {
  vi.mocked(companionHook.useCompanionRun).mockReturnValue({
    state: makeCompanionState(),
    start:   vi.fn(),
    cancel:  vi.fn(),
    dismiss: vi.fn(),
  });
}

const SESSION_A = 'aaaaaaaa-1111-4000-8000-aaaaaaaaaaaa';
const SESSION_B = 'bbbbbbbb-2222-4000-8000-bbbbbbbbbbbb';

const runListFixture = {
  data: [
    {
      session_id: SESSION_A,
      run_name: 'Baseline Run',
      source: 'synthetic',
      source_marker: null,
      import_timestamp: '2026-11-08T10:00:00.000Z',
      submitted_at: '2026-11-08T10:00:00.000Z',
      os_name: 'macOS',
      os_version: '14.0',
      cpu_name: 'Apple M3',
      isa: 'arm64',
      build_type: 'release',
      git_sha: null,
      benchmark_count: 2,
      primary_metric: null,
    },
    {
      session_id: SESSION_B,
      run_name: 'Candidate Run',
      source: 'synthetic',
      source_marker: null,
      import_timestamp: '2026-11-08T11:00:00.000Z',
      submitted_at: '2026-11-08T11:00:00.000Z',
      os_name: 'macOS',
      os_version: '14.0',
      cpu_name: 'Apple M3',
      isa: 'arm64',
      build_type: 'release',
      git_sha: null,
      benchmark_count: 2,
      primary_metric: null,
    },
  ],
  pagination: { page: 1, page_size: 25, total_count: 2, total_pages: 1 },
};

describe('RunsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupIdleCompanion();
  });

  it('shows a spinner while loading', () => {
    vi.mocked(runsApi.getRuns).mockImplementationOnce(
      () => new Promise(() => undefined),
    );
    renderWithProviders(<RunsPage />);
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
  });

  it('renders the run list after a successful fetch', async () => {
    vi.mocked(runsApi.getRuns).mockResolvedValueOnce(runListFixture);
    renderWithProviders(<RunsPage />);

    await waitFor(() =>
      expect(screen.getByText('Baseline Run')).toBeInTheDocument(),
    );
    expect(screen.getByText('Candidate Run')).toBeInTheDocument();
  });

  it('shows an empty state when the API returns no runs', async () => {
    vi.mocked(runsApi.getRuns).mockResolvedValueOnce({
      data: [],
      pagination: { page: 1, page_size: 25, total_count: 0, total_pages: 0 },
    });
    renderWithProviders(<RunsPage />);

    await waitFor(() =>
      expect(
        screen.getByText('No benchmark runs found.'),
      ).toBeInTheDocument(),
    );
  });

  it('shows a 503 error banner and a Retry button on backend error', async () => {
    vi.mocked(runsApi.getRuns).mockRejectedValueOnce(
      Object.assign(new Error(), { isAxiosError: true, response: { status: 503 } }),
    );
    renderWithProviders(<RunsPage />);

    await waitFor(() =>
      expect(
        screen.getByText('Backend unavailable. Please try again later.'),
      ).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('allows selecting at most two runs via checkboxes', async () => {
    vi.mocked(runsApi.getRuns).mockResolvedValueOnce(runListFixture);
    renderWithProviders(<RunsPage />);
    await screen.findByText('Baseline Run');

    const checkboxes = screen.getAllByRole('checkbox');
    const user = userEvent.setup();

    await user.click(checkboxes[0]);
    expect(checkboxes[0]).toBeChecked();

    await user.click(checkboxes[1]);
    expect(checkboxes[1]).toBeChecked();

    // "Compare selected runs" button appears when two runs are selected
    expect(
      screen.getByRole('button', { name: 'Compare selected runs' }),
    ).toBeInTheDocument();
  });

  it('shows the pagination controls when total_pages > 1', async () => {
    vi.mocked(runsApi.getRuns).mockResolvedValueOnce({
      ...runListFixture,
      pagination: { page: 1, page_size: 25, total_count: 50, total_pages: 2 },
    });
    renderWithProviders(<RunsPage />);
    await screen.findByText('Baseline Run');

    const nav = screen.getByRole('navigation', { name: 'Pagination' });
    expect(within(nav).getByRole('button', { name: 'Next page' })).not.toBeDisabled();
    expect(within(nav).getByRole('button', { name: 'Previous page' })).toBeDisabled();
  });

  it('filters by source and re-fetches when the source dropdown changes', async () => {
    vi.mocked(runsApi.getRuns)
      .mockResolvedValueOnce(runListFixture)
      .mockResolvedValueOnce({ data: [], pagination: { page: 1, page_size: 25, total_count: 0, total_pages: 0 } });
    renderWithProviders(<RunsPage />);
    await screen.findByText('Baseline Run');

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Filter by source' }),
      'synthetic',
    );

    await waitFor(() => expect(runsApi.getRuns).toHaveBeenCalledTimes(2));
    expect(vi.mocked(runsApi.getRuns).mock.calls[1][0]).toMatchObject({
      source: 'synthetic',
    });
  });
});

// ── RunsPage + companion integration ─────────────────────────────────────────

describe('RunsPage companion integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(runsApi.getRuns).mockResolvedValue({
      data: [],
      pagination: { page: 1, page_size: 25, total_count: 0, total_pages: 0 },
    });
  });

  it('shows the "Run Benchmarks" button when companion is idle', async () => {
    setupIdleCompanion();
    renderWithProviders(<RunsPage />);
    await waitFor(() => expect(runsApi.getRuns).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: /run benchmarks/i })).toBeInTheDocument();
  });

  it('shows the RunLog panel when companion phase is running', async () => {
    vi.mocked(companionHook.useCompanionRun).mockReturnValue({
      state: makeCompanionState({ phase: 'running', jobId: 'test-job-id-0000' }),
      start:   vi.fn(),
      cancel:  vi.fn(),
      dismiss: vi.fn(),
    });
    renderWithProviders(<RunsPage />);
    await waitFor(() => expect(runsApi.getRuns).toHaveBeenCalled());

    expect(screen.getByRole('region', { name: /benchmark run log/i })).toBeInTheDocument();
  });

  it('shows "Cancel Run" button when companion phase is running', async () => {
    vi.mocked(companionHook.useCompanionRun).mockReturnValue({
      state: makeCompanionState({ phase: 'running', jobId: 'test-job-id-0000' }),
      start:   vi.fn(),
      cancel:  vi.fn(),
      dismiss: vi.fn(),
    });
    renderWithProviders(<RunsPage />);
    await waitFor(() => expect(runsApi.getRuns).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: /cancel run/i })).toBeInTheDocument();
  });

  it('shows "Refresh results" button when persisted_locally', async () => {
    vi.mocked(companionHook.useCompanionRun).mockReturnValue({
      state: makeCompanionState({ phase: 'persisted_locally', jobId: 'test-job-id-0000' }),
      start:   vi.fn(),
      cancel:  vi.fn(),
      dismiss: vi.fn(),
    });
    renderWithProviders(<RunsPage />);
    await waitFor(() => expect(runsApi.getRuns).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: /refresh results/i })).toBeInTheDocument();
  });

  it('calls dismiss() when Dismiss is clicked', async () => {
    const dismiss = vi.fn();
    vi.mocked(companionHook.useCompanionRun).mockReturnValue({
      state: makeCompanionState({ phase: 'cancelled', jobId: 'test-job-id-0000' }),
      start:   vi.fn(),
      cancel:  vi.fn(),
      dismiss,
    });
    renderWithProviders(<RunsPage />);
    await waitFor(() => expect(runsApi.getRuns).toHaveBeenCalled());
    await userEvent.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(dismiss).toHaveBeenCalledOnce();
  });

  it('shows no RunLog when companion phase is idle', async () => {
    setupIdleCompanion();
    renderWithProviders(<RunsPage />);
    await waitFor(() => expect(runsApi.getRuns).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: /benchmark run log/i })).not.toBeInTheDocument();
  });

  it('shows RunLog with "Syncing with backend…" when sync_pending', async () => {
    vi.mocked(companionHook.useCompanionRun).mockReturnValue({
      state: makeCompanionState({ phase: 'sync_pending', jobId: 'test-job-id-0000', sessionId: 'sess-0001' }),
      start:   vi.fn(),
      cancel:  vi.fn(),
      dismiss: vi.fn(),
    });
    renderWithProviders(<RunsPage />);
    await waitFor(() => expect(runsApi.getRuns).toHaveBeenCalled());
    expect(screen.getByRole('region', { name: /benchmark run log/i })).toBeInTheDocument();
    expect(screen.getByText('Syncing with backend…')).toBeInTheDocument();
  });

  it('shows "Refresh results" button when synced', async () => {
    vi.mocked(companionHook.useCompanionRun).mockReturnValue({
      state: makeCompanionState({ phase: 'synced', jobId: 'test-job-id-0000', sessionId: 'sess-0001' }),
      start:   vi.fn(),
      cancel:  vi.fn(),
      dismiss: vi.fn(),
    });
    renderWithProviders(<RunsPage />);
    await waitFor(() => expect(runsApi.getRuns).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: /refresh results/i })).toBeInTheDocument();
  });
});

// ── RunsPage demo mode ────────────────────────────────────────────────────────

describe('RunsPage demo mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(runsApi.getRuns).mockResolvedValue({
      data: [],
      pagination: { page: 1, page_size: 25, total_count: 0, total_pages: 0 },
    });
    setupIdleCompanion();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('hides the RunButton when VITE_DEMO_MODE is "true"', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    renderWithProviders(<RunsPage />);
    await waitFor(() => expect(runsApi.getRuns).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /run benchmarks/i })).not.toBeInTheDocument();
  });

  it('shows the RunButton when VITE_DEMO_MODE is not set', async () => {
    vi.stubEnv('VITE_DEMO_MODE', '');
    renderWithProviders(<RunsPage />);
    await waitFor(() => expect(runsApi.getRuns).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: /run benchmarks/i })).toBeInTheDocument();
  });
});

// ── Source label display ──────────────────────────────────────────────────────

describe('RunsPage source label display', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupIdleCompanion();
  });

  function makeRun(source: string, source_marker: string | null) {
    return {
      session_id: 'cccccccc-3333-4000-8000-cccccccccccc',
      run_name: 'test run',
      source,
      source_marker,
      import_timestamp: '2026-11-15T00:00:00.000Z',
      submitted_at: '2026-11-15T00:00:00.000Z',
      os_name: 'macOS',
      os_version: '14.3.1',
      cpu_name: 'Apple M2',
      isa: 'arm64',
      build_type: 'Release',
      git_sha: null,
      benchmark_count: 5,
      primary_metric: null,
    };
  }

  it('displays "Agent Run" for source=synthetic and source_marker=sscope-builtin', async () => {
    vi.mocked(runsApi.getRuns).mockResolvedValueOnce({
      data: [makeRun('synthetic', 'sscope-builtin')],
      pagination: { page: 1, page_size: 25, total_count: 1, total_pages: 1 },
    });
    renderWithProviders(<RunsPage />);
    await screen.findByText('test run');
    expect(screen.getByText('Agent Run')).toBeInTheDocument();
  });

  it('displays "Synthetic" for source=synthetic and source_marker=null', async () => {
    vi.mocked(runsApi.getRuns).mockResolvedValueOnce({
      data: [makeRun('synthetic', null)],
      pagination: { page: 1, page_size: 25, total_count: 1, total_pages: 1 },
    });
    renderWithProviders(<RunsPage />);
    await screen.findByText('test run');
    // Scope to the table — "Synthetic" also appears as a filter <option>.
    expect(within(screen.getByRole('table')).getByText('Synthetic')).toBeInTheDocument();
  });

  it('displays "Imported" for source=user-supplied import', async () => {
    vi.mocked(runsApi.getRuns).mockResolvedValueOnce({
      data: [makeRun('user-supplied import', '/path/to/file.json')],
      pagination: { page: 1, page_size: 25, total_count: 1, total_pages: 1 },
    });
    renderWithProviders(<RunsPage />);
    await screen.findByText('test run');
    // Scope to the table — "Imported" also appears as a filter <option>.
    expect(within(screen.getByRole('table')).getByText('Imported')).toBeInTheDocument();
  });
});
