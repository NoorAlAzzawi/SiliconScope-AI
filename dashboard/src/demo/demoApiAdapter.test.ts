import { describe, it, expect, beforeEach, vi } from 'vitest';
import axios from 'axios';
import './demoApiAdapter';
import { getRuns, getRun } from '../api/runs';
import { createComparison, getComparison } from '../api/comparisons';
import {
  DEMO_RUN_LIST,
  DEMO_RUN_BASELINE,
  DEMO_RUN_CANDIDATE,
  DEMO_COMPARISON,
  DEMO_SESSION_A_ID,
  DEMO_SESSION_B_ID,
  DEMO_COMPARISON_ID,
  DEMO_MT_RUN_BASELINE,
  DEMO_MT_RUN_CANDIDATE,
  DEMO_MT_COMPARISON,
  DEMO_MT_SESSION_A_ID,
  DEMO_MT_SESSION_B_ID,
  DEMO_MT_COMPARISON_ID,
} from './fixtures';

describe('demoApiAdapter — matched routes return fixtures', () => {
  it('GET /api/v1/runs returns DEMO_RUN_LIST', async () => {
    const result = await getRuns();
    expect(result).toEqual(DEMO_RUN_LIST);
  });

  it('GET /api/v1/runs/:id for baseline returns DEMO_RUN_BASELINE', async () => {
    const result = await getRun(DEMO_SESSION_A_ID);
    expect(result).toEqual(DEMO_RUN_BASELINE);
  });

  it('GET /api/v1/runs/:id for candidate returns DEMO_RUN_CANDIDATE', async () => {
    const result = await getRun(DEMO_SESSION_B_ID);
    expect(result).toEqual(DEMO_RUN_CANDIDATE);
  });

  it('POST /api/v1/comparisons returns DEMO_COMPARISON', async () => {
    const result = await createComparison(DEMO_SESSION_A_ID, DEMO_SESSION_B_ID);
    expect(result).toEqual(DEMO_COMPARISON);
  });

  it('GET /api/v1/comparisons/:id returns DEMO_COMPARISON', async () => {
    const result = await getComparison(DEMO_COMPARISON_ID);
    expect(result).toEqual(DEMO_COMPARISON);
  });

  it('demo run list items have source_marker: null (renders as Synthetic, not Agent Run)', () => {
    for (const run of DEMO_RUN_LIST.data) {
      expect(run.source_marker).toBeNull();
    }
  });

  // ── Matrix Traversal scenario ──────────────────────────────────────────────
  it('GET /api/v1/runs/:id for MT baseline returns DEMO_MT_RUN_BASELINE', async () => {
    const result = await getRun(DEMO_MT_SESSION_A_ID);
    expect(result).toEqual(DEMO_MT_RUN_BASELINE);
  });

  it('GET /api/v1/runs/:id for MT candidate returns DEMO_MT_RUN_CANDIDATE', async () => {
    const result = await getRun(DEMO_MT_SESSION_B_ID);
    expect(result).toEqual(DEMO_MT_RUN_CANDIDATE);
  });

  it('POST /api/v1/comparisons with MT pair returns DEMO_MT_COMPARISON', async () => {
    const result = await createComparison(DEMO_MT_SESSION_A_ID, DEMO_MT_SESSION_B_ID);
    expect(result).toEqual(DEMO_MT_COMPARISON);
  });

  it('GET /api/v1/comparisons/:id for MT comparison returns DEMO_MT_COMPARISON', async () => {
    const result = await getComparison(DEMO_MT_COMPARISON_ID);
    expect(result).toEqual(DEMO_MT_COMPARISON);
  });
});

describe('demoApiAdapter — comparison routing: exact ordered pairs', () => {
  it('POST with original synthetic pair (A=baseline, B=candidate) returns synthetic comparison', async () => {
    const result = await createComparison(DEMO_SESSION_A_ID, DEMO_SESSION_B_ID);
    expect(result.comparison_id).toBe(DEMO_COMPARISON_ID);
  });

  it('POST with MT pair (A=row-major, B=col-major) returns MT comparison', async () => {
    const result = await createComparison(DEMO_MT_SESSION_A_ID, DEMO_MT_SESSION_B_ID);
    expect(result.comparison_id).toBe(DEMO_MT_COMPARISON_ID);
  });

  it('POST with reversed original pair (A=candidate, B=baseline) fails with 422', async () => {
    await expect(
      createComparison(DEMO_SESSION_B_ID, DEMO_SESSION_A_ID),
    ).rejects.toSatisfy(
      (err: unknown) => axios.isAxiosError(err) && err.response?.status === 422,
    );
  });

  it('POST with reversed MT pair (A=col-major, B=row-major) fails with 422', async () => {
    await expect(
      createComparison(DEMO_MT_SESSION_B_ID, DEMO_MT_SESSION_A_ID),
    ).rejects.toSatisfy(
      (err: unknown) => axios.isAxiosError(err) && err.response?.status === 422,
    );
  });

  it('POST with mixed-scenario pair (original baseline, MT candidate) fails with 422', async () => {
    await expect(
      createComparison(DEMO_SESSION_A_ID, DEMO_MT_SESSION_B_ID),
    ).rejects.toSatisfy(
      (err: unknown) => axios.isAxiosError(err) && err.response?.status === 422,
    );
  });

  it('POST with mixed-scenario pair (MT baseline, original candidate) fails with 422', async () => {
    await expect(
      createComparison(DEMO_MT_SESSION_A_ID, DEMO_SESSION_B_ID),
    ).rejects.toSatisfy(
      (err: unknown) => axios.isAxiosError(err) && err.response?.status === 422,
    );
  });

  it('POST with identical session IDs fails with 422', async () => {
    await expect(
      createComparison(DEMO_SESSION_A_ID, DEMO_SESSION_A_ID),
    ).rejects.toSatisfy(
      (err: unknown) => axios.isAxiosError(err) && err.response?.status === 422,
    );
  });

  it('POST with unknown session IDs fails with 422', async () => {
    await expect(
      createComparison('unknown-id-1', 'unknown-id-2'),
    ).rejects.toSatisfy(
      (err: unknown) => axios.isAxiosError(err) && err.response?.status === 422,
    );
  });
});

describe('demoApiAdapter — data provenance', () => {
  it('synthetic sessions have source: synthetic', () => {
    const synthetic = DEMO_RUN_LIST.data.filter((r) =>
      r.session_id === DEMO_SESSION_A_ID || r.session_id === DEMO_SESSION_B_ID,
    );
    expect(synthetic).toHaveLength(2);
    for (const run of synthetic) {
      expect(run.source).toBe('synthetic');
    }
  });

  it('MT sessions have source: user-supplied import', () => {
    const mt = DEMO_RUN_LIST.data.filter((r) =>
      r.session_id === DEMO_MT_SESSION_A_ID || r.session_id === DEMO_MT_SESSION_B_ID,
    );
    expect(mt).toHaveLength(2);
    for (const run of mt) {
      expect(run.source).toBe('user-supplied import');
    }
  });

  it('MT sessions have build_type: unknown (from JSON context) and build_config: Release', () => {
    expect(DEMO_MT_RUN_BASELINE.build_type).toBe('unknown');
    expect(DEMO_MT_RUN_CANDIDATE.build_type).toBe('unknown');
    expect(DEMO_MT_RUN_BASELINE.build_config).toBe('Release');
    expect(DEMO_MT_RUN_CANDIDATE.build_config).toBe('Release');
  });

  it('MT run list total_count is 4 (2 synthetic + 2 MT)', () => {
    expect(DEMO_RUN_LIST.pagination.total_count).toBe(4);
    expect(DEMO_RUN_LIST.data).toHaveLength(4);
  });
});

describe('demoApiAdapter — recorded trial statistics', () => {
  const mt = DEMO_MT_COMPARISON.per_metric_results[0];

  it('MT comparison has classification: Regression Detected', () => {
    expect(mt.classification).toBe('Regression Detected');
  });

  it('MT comparison delta_pct is +1538.6%', () => {
    expect(mt.delta_pct).toBe(1538.6);
  });

  it('MT baseline mean is 50,400 ns (50.4 µs)', () => {
    expect(mt.mean_baseline_ns).toBe(50_400);
  });

  it('MT candidate mean is 826,500 ns (826.5 µs)', () => {
    expect(mt.mean_candidate_ns).toBe(826_500);
  });

  it('MT n_baseline and n_candidate are both 10', () => {
    expect(mt.n_baseline).toBe(10);
    expect(mt.n_candidate).toBe(10);
  });

  it('MT cv_baseline_pct is 0.49 and cv_candidate_pct is 4.01', () => {
    expect(mt.cv_baseline_pct).toBe(0.49);
    expect(mt.cv_candidate_pct).toBe(4.01);
  });

  it('MT p_adjusted is 7.55e-14 (documented trial value)', () => {
    expect(mt.p_adjusted).toBe(7.55e-14);
  });

  it('MT p_raw equals p_adjusted (m=1 so Holm–Bonferroni leaves them equal)', () => {
    expect(mt.p_raw).toBe(mt.p_adjusted);
  });

  it('MT t_statistic is null (not in documented trial output)', () => {
    expect(mt.t_statistic).toBeNull();
  });

  it('MT flags array is empty (candidate CV 4.01% is below high_cv threshold)', () => {
    expect(mt.flags).toHaveLength(0);
  });

  it('MT overall_summary reflects single Regression Detected metric', () => {
    const s = DEMO_MT_COMPARISON.overall_summary;
    expect(s.label).toBe('Regression Detected');
    expect(s.k1).toBe(1);
    expect(s.k2).toBe(0);
    expect(s.k3).toBe(0);
    expect(s.k4).toBe(0);
    expect(s.m).toBe(1);
  });

  it('MT rule_based_explanation contains documented statistics', () => {
    const exp = DEMO_MT_COMPARISON.rule_based_explanation;
    expect(exp).toContain('BM_MatrixTraversal/repeats:10');
    expect(exp).toContain('Regression Detected');
    expect(exp).toContain('+1538.6%');
    expect(exp).toContain('50.4');
    expect(exp).toContain('826.5');
    expect(exp).toContain('N=10');
    expect(exp).toContain('CI gate: This comparison is eligible');
    expect(exp).toContain('Provenance note (baseline)');
    expect(exp).toContain('Provenance note (candidate)');
  });
});

describe('demoApiAdapter — fail-closed: unhandled requests throw', () => {
  it('unrecognized GET URL throws with "Demo mode: unhandled API request"', async () => {
    const client = (await import('../api/client')).default;
    await expect(client.get('/api/v1/unknown-endpoint')).rejects.toThrow(
      'Demo mode: unhandled API request: GET /api/v1/unknown-endpoint',
    );
  });

  it('unrecognized POST URL throws with "Demo mode: unhandled API request"', async () => {
    const client = (await import('../api/client')).default;
    await expect(client.post('/api/v1/unknown-endpoint', {})).rejects.toThrow(
      'Demo mode: unhandled API request: POST /api/v1/unknown-endpoint',
    );
  });

  it('GET /api/v1/runs/:id with unknown ID throws', async () => {
    await expect(getRun('nonexistent-session-id')).rejects.toThrow(
      'Demo mode: unhandled API request: GET /api/v1/runs/nonexistent-session-id',
    );
  });
});

describe('demoApiAdapter — no real network calls are made', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.stubGlobal('XMLHttpRequest', vi.fn());
  });

  it('getRuns() does not invoke fetch or XMLHttpRequest', async () => {
    await getRuns();
    expect(fetch).not.toHaveBeenCalled();
    expect(XMLHttpRequest).not.toHaveBeenCalled();
  });

  it('getRun(baseline) does not invoke fetch or XMLHttpRequest', async () => {
    await getRun(DEMO_SESSION_A_ID);
    expect(fetch).not.toHaveBeenCalled();
    expect(XMLHttpRequest).not.toHaveBeenCalled();
  });

  it('createComparison() does not invoke fetch or XMLHttpRequest', async () => {
    await createComparison(DEMO_SESSION_A_ID, DEMO_SESSION_B_ID);
    expect(fetch).not.toHaveBeenCalled();
    expect(XMLHttpRequest).not.toHaveBeenCalled();
  });

  it('createComparison() with MT pair does not invoke fetch or XMLHttpRequest', async () => {
    await createComparison(DEMO_MT_SESSION_A_ID, DEMO_MT_SESSION_B_ID);
    expect(fetch).not.toHaveBeenCalled();
    expect(XMLHttpRequest).not.toHaveBeenCalled();
  });
});
