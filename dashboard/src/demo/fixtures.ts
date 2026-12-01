import type { RunListResponse, RunDetail, ComparisonResult } from '../types';

// ── Synthetic scenario IDs ─────────────────────────────────────────────────────
export const DEMO_SESSION_A_ID = 'demo-session-baseline';
export const DEMO_SESSION_B_ID = 'demo-session-candidate';
export const DEMO_COMPARISON_ID = 'demo-comparison-01';

// ── Matrix Traversal scenario IDs — recorded trial (Apple M1, 2026-11-29) ─────
// Source: examples/matrix-traversal/WALKTHROUGH.md §8
// Sessions use source:'user-supplied import' because the data was collected via
// sscope import, not sscope run. All statistics are from the documented trial.
// t_statistic is null: the trial output recorded only the adjusted p-value;
// an independent SciPy recalculation from rounded measurements is NOT used here.
// content_fingerprint values below are demo-only placeholders; the actual
// session fingerprints were not documented in the trial walkthrough.
export const DEMO_MT_SESSION_A_ID = 'demo-matrix-baseline';
export const DEMO_MT_SESSION_B_ID = 'demo-matrix-candidate';
export const DEMO_MT_COMPARISON_ID = 'demo-comparison-matrix';

const DEMO_BENCHMARK_CASES = [
  {
    project_name: 'SiliconScope',
    canonical_name: 'BM_cpu_integer',
    data_type: 'real_time_ns',
    measurements: null as unknown,
  },
  {
    project_name: 'SiliconScope',
    canonical_name: 'BM_memory_bandwidth',
    data_type: 'real_time_ns',
    measurements: null as unknown,
  },
  {
    project_name: 'SiliconScope',
    canonical_name: 'BM_cache_access',
    data_type: 'real_time_ns',
    measurements: null as unknown,
  },
];

export const DEMO_RUN_LIST: RunListResponse = {
  data: [
    // ── Synthetic scenario ──────────────────────────────────────────────────
    {
      session_id: DEMO_SESSION_A_ID,
      run_name: 'Demo Run — macOS ARM64 (Baseline)',
      source: 'synthetic',
      source_marker: null,
      import_timestamp: '2026-11-01T10:00:00.000Z',
      submitted_at: '2026-11-01T10:00:00.000Z',
      os_name: 'macOS',
      os_version: '14.3.1',
      cpu_name: 'Apple M2',
      isa: 'arm64',
      build_type: 'Release',
      git_sha: 'abc123def456ab',
      benchmark_count: 3,
      primary_metric: {
        canonical_name: 'BM_cpu_integer',
        project_name: 'SiliconScope',
        mean_real_time_ns: 125_000_000,
        sample_count: 30,
      },
    },
    {
      session_id: DEMO_SESSION_B_ID,
      run_name: 'Demo Run — macOS ARM64 (Candidate)',
      source: 'synthetic',
      source_marker: null,
      import_timestamp: '2026-11-02T10:00:00.000Z',
      submitted_at: '2026-11-02T10:00:00.000Z',
      os_name: 'macOS',
      os_version: '14.3.1',
      cpu_name: 'Apple M2',
      isa: 'arm64',
      build_type: 'Release',
      git_sha: 'deadbeef1234de',
      benchmark_count: 3,
      primary_metric: {
        canonical_name: 'BM_cpu_integer',
        project_name: 'SiliconScope',
        mean_real_time_ns: 143_625_000,
        sample_count: 30,
      },
    },
    // ── Matrix Traversal scenario — recorded trial (Apple M1, 2026-11-29) ──
    // 50.4 µs = 50,400 ns  (1 µs = 1,000 ns); from WALKTHROUGH.md §8
    {
      session_id: DEMO_MT_SESSION_A_ID,
      run_name: 'Matrix Traversal — Row-Major (Baseline)',
      source: 'user-supplied import',
      source_marker: null,
      import_timestamp: '2026-11-29T00:00:00.000Z',
      submitted_at: '2026-11-29T00:00:00.000Z',
      os_name: 'macOS',
      os_version: '14.3.1',
      cpu_name: 'Apple M1',
      isa: 'arm64',
      build_type: 'unknown',
      git_sha: 'e50f2f27',
      benchmark_count: 1,
      primary_metric: {
        canonical_name: 'BM_MatrixTraversal/repeats:10',
        project_name: 'MatrixTraversal',
        mean_real_time_ns: 50_400,
        sample_count: 10,
      },
    },
    // 826.5 µs = 826,500 ns  (1 µs = 1,000 ns); from WALKTHROUGH.md §8
    {
      session_id: DEMO_MT_SESSION_B_ID,
      run_name: 'Matrix Traversal — Column-Major (Candidate)',
      source: 'user-supplied import',
      source_marker: null,
      import_timestamp: '2026-11-29T00:00:00.000Z',
      submitted_at: '2026-11-29T00:00:00.000Z',
      os_name: 'macOS',
      os_version: '14.3.1',
      cpu_name: 'Apple M1',
      isa: 'arm64',
      build_type: 'unknown',
      git_sha: 'e50f2f27',
      benchmark_count: 1,
      primary_metric: {
        canonical_name: 'BM_MatrixTraversal/repeats:10',
        project_name: 'MatrixTraversal',
        mean_real_time_ns: 826_500,
        sample_count: 10,
      },
    },
  ],
  pagination: {
    page: 1,
    page_size: 25,
    total_count: 4,
    total_pages: 1,
  },
};

export const DEMO_RUN_BASELINE: RunDetail = {
  session_id: DEMO_SESSION_A_ID,
  run_name: 'Demo Run — macOS ARM64 (Baseline)',
  os_name: 'macOS',
  os_version: '14.3.1',
  cpu_name: 'Apple M2',
  isa: 'arm64',
  build_type: 'Release',
  source: 'synthetic',
  source_marker: null,
  git_sha: 'abc123def456ab',
  build_config: null,
  import_timestamp: '2026-11-01T10:00:00.000Z',
  import_environment: null,
  submitted_at: '2026-11-01T10:00:00.000Z',
  content_fingerprint: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
  benchmark_cases: DEMO_BENCHMARK_CASES,
};

export const DEMO_RUN_CANDIDATE: RunDetail = {
  session_id: DEMO_SESSION_B_ID,
  run_name: 'Demo Run — macOS ARM64 (Candidate)',
  os_name: 'macOS',
  os_version: '14.3.1',
  cpu_name: 'Apple M2',
  isa: 'arm64',
  build_type: 'Release',
  source: 'synthetic',
  source_marker: null,
  git_sha: 'deadbeef1234de',
  build_config: null,
  import_timestamp: '2026-11-02T10:00:00.000Z',
  import_environment: null,
  submitted_at: '2026-11-02T10:00:00.000Z',
  content_fingerprint: 'f6e5d4c3b2a1f6e5d4c3b2a1f6e5d4c3b2a1f6e5d4c3b2a1f6e5d4c3b2a1f6e5',
  benchmark_cases: DEMO_BENCHMARK_CASES,
};

// Comparison: baseline (A) vs candidate (B).
// BM_cpu_integer:       +14.9% → Regression Detected    (mean: 125ms vs 143.625ms, pAdj=0.0003)
// BM_memory_bandwidth:  −7.8%  → No Regression Detected (mean: 250ms vs 230.5ms, improvement)
// BM_cache_access:      +3.5%  → Inconclusive           (pAdj=0.08 ≥ 0.05; high_cv flag)
export const DEMO_COMPARISON: ComparisonResult = {
  comparison_id: DEMO_COMPARISON_ID,
  session_a_id: DEMO_SESSION_A_ID,
  session_b_id: DEMO_SESSION_B_ID,
  computed_at: '2026-11-02T11:00:00.000Z',
  confounding_factors: [],
  mandatory_disclaimer: null,
  per_metric_results: [
    {
      project_name: 'SiliconScope',
      canonical_name: 'BM_cpu_integer',
      metric: 'real_time_ns',
      polarity: 'LIB',
      classification: 'Regression Detected',
      flags: [],
      delta_pct: 14.9,
      regression_effect: 14.9,
      t_statistic: 8.4,
      p_raw: 0.0001,
      p_adjusted: 0.0003,
      reason_code: null,
      n_baseline: 30,
      n_candidate: 30,
      mean_baseline_ns: 125_000_000,
      mean_candidate_ns: 143_625_000,
      cv_baseline_pct: 1.5,
      cv_candidate_pct: 1.8,
      caveats: [],
    },
    {
      project_name: 'SiliconScope',
      canonical_name: 'BM_memory_bandwidth',
      metric: 'real_time_ns',
      polarity: 'LIB',
      classification: 'No Regression Detected',
      flags: [],
      delta_pct: -7.8,
      regression_effect: -7.8,
      t_statistic: -5.2,
      p_raw: 0.0001,
      p_adjusted: 0.0003,
      reason_code: null,
      n_baseline: 30,
      n_candidate: 30,
      mean_baseline_ns: 250_000_000,
      mean_candidate_ns: 230_500_000,
      cv_baseline_pct: 2.1,
      cv_candidate_pct: 1.9,
      caveats: [],
    },
    {
      project_name: 'SiliconScope',
      canonical_name: 'BM_cache_access',
      metric: 'real_time_ns',
      polarity: 'LIB',
      classification: 'Inconclusive',
      flags: ['high_cv'],
      delta_pct: 3.5,
      regression_effect: 3.5,
      t_statistic: 1.8,
      p_raw: 0.08,
      p_adjusted: 0.08,
      reason_code: null,
      n_baseline: 10,
      n_candidate: 10,
      mean_baseline_ns: 45_000_000,
      mean_candidate_ns: 46_575_000,
      cv_baseline_pct: 8.4,
      cv_candidate_pct: 9.1,
      caveats: [
        'High variance detected (baseline CV=8.4%, candidate CV=9.1%). Detection sensitivity is reduced.',
      ],
    },
  ],
  overall_summary: {
    label: 'Regression Detected',
    k1: 1,
    k2: 0,
    k3: 1,
    k4: 1,
    m: 3,
  },
  rule_based_explanation:
    'BM_cpu_integer: regression detected (+14.9%; baseline 125.000 ms vs. candidate 143.625 ms, ' +
    "Welch's t=8.40, Holm–Bonferroni-adjusted p=0.0003). " +
    'BM_memory_bandwidth: no regression detected (−7.8%; baseline 250.000 ms vs. candidate 230.500 ms, ' +
    'improvement, Holm–Bonferroni-adjusted p=0.0003). ' +
    'BM_cache_access: inconclusive (+3.5%; Holm–Bonferroni-adjusted p=0.08 ≥ 0.05). ' +
    'High variance (CV 8.4% / 9.1%) reduces detection sensitivity.',
};

// ── Matrix Traversal scenario — recorded trial (Apple M1, 2026-11-29) ─────────
//
// All statistics are sourced from the documented trial in
// examples/matrix-traversal/WALKTHROUGH.md §8.
//
// Unit note: 1 µs = 1,000 ns; 1 ms = 1,000,000 ns.
//   Baseline mean:  50.4 µs = 50,400 ns
//   Candidate mean: 826.5 µs = 826,500 ns
//
// t_statistic is null: the trial output recorded the adjusted p-value only.
// An independent SciPy recalculation from rounded measurements produced a
// different value and is intentionally NOT used here to avoid mixing sources.
//
// p_raw = p_adjusted = 7.55e-14: for m=1 metric, Holm–Bonferroni leaves the
// adjusted value equal to the raw value, so both are set to the documented
// trial-reported figure.

const DEMO_MT_BENCHMARK_CASES = [
  {
    project_name: 'MatrixTraversal',
    canonical_name: 'BM_MatrixTraversal/repeats:10',
    data_type: 'real_time_ns',
    measurements: null as unknown,
  },
];

export const DEMO_MT_RUN_BASELINE: RunDetail = {
  session_id: DEMO_MT_SESSION_A_ID,
  run_name: 'Matrix Traversal — Row-Major (Baseline)',
  os_name: 'macOS',
  os_version: '14.3.1',
  cpu_name: 'Apple M1',
  isa: 'arm64',
  build_type: 'unknown',
  source: 'user-supplied import',
  source_marker: null,
  git_sha: 'e50f2f27',
  build_config: 'Release',
  import_timestamp: '2026-11-29T00:00:00.000Z',
  import_environment: null,
  submitted_at: '2026-11-29T00:00:00.000Z',
  content_fingerprint: 'demo-only-placeholder-not-from-trial',
  benchmark_cases: DEMO_MT_BENCHMARK_CASES,
};

export const DEMO_MT_RUN_CANDIDATE: RunDetail = {
  session_id: DEMO_MT_SESSION_B_ID,
  run_name: 'Matrix Traversal — Column-Major (Candidate)',
  os_name: 'macOS',
  os_version: '14.3.1',
  cpu_name: 'Apple M1',
  isa: 'arm64',
  build_type: 'unknown',
  source: 'user-supplied import',
  source_marker: null,
  git_sha: 'e50f2f27',
  build_config: 'Release',
  import_timestamp: '2026-11-29T00:00:00.000Z',
  import_environment: null,
  submitted_at: '2026-11-29T00:00:00.000Z',
  content_fingerprint: 'demo-only-placeholder-not-from-trial',
  benchmark_cases: DEMO_MT_BENCHMARK_CASES,
};

// Matrix Traversal comparison:
// BM_MatrixTraversal/repeats:10: +1538.6% → Regression Detected
//   Baseline: 50.4 µs (N=10, CV=0.49%)  Candidate: 826.5 µs (N=10, CV=4.01%)
//   p_adjusted = 7.55e-14 (Holm–Bonferroni, m=1)  t_statistic: not reported
export const DEMO_MT_COMPARISON: ComparisonResult = {
  comparison_id: DEMO_MT_COMPARISON_ID,
  session_a_id: DEMO_MT_SESSION_A_ID,
  session_b_id: DEMO_MT_SESSION_B_ID,
  computed_at: '2026-11-29T00:00:00.000Z',
  confounding_factors: [],
  mandatory_disclaimer: null,
  per_metric_results: [
    {
      project_name: 'MatrixTraversal',
      canonical_name: 'BM_MatrixTraversal/repeats:10',
      metric: 'real_time_ns',
      polarity: 'LIB',
      classification: 'Regression Detected',
      flags: [],
      delta_pct: 1538.6,
      regression_effect: 1538.6,
      t_statistic: null,
      p_raw: 7.55e-14,
      p_adjusted: 7.55e-14,
      reason_code: null,
      n_baseline: 10,
      n_candidate: 10,
      mean_baseline_ns: 50_400,
      mean_candidate_ns: 826_500,
      cv_baseline_pct: 0.49,
      cv_candidate_pct: 4.01,
      caveats: [
        'Recorded trial: Apple M1 (arm64), macOS 14.3.1, 2026-11-29. ' +
        'N=10 repetitions per variant. Single machine, single run. ' +
        'Results are observations from one experiment; your hardware will differ.',
      ],
    },
  ],
  overall_summary: {
    label: 'Regression Detected',
    k1: 1,
    k2: 0,
    k3: 0,
    k4: 0,
    m: 1,
  },
  // rule_based_explanation reconstructed from explanation.ts generateExplanation format.
  // Sections are joined with \n\n as the engine does.
  rule_based_explanation:
    'Automated comparison summary. This explanation is generated from the stored run records ' +
    'only and does not speculate about the causes of observed differences.\n\n' +
    'Evaluated 1 metric(s): BM_MatrixTraversal/repeats:10.\n\n' +
    'BM_MatrixTraversal/repeats:10: Regression Detected\n' +
    '  Baseline: N=10, mean=50.4 µs. Candidate: N=10, mean=826.5 µs. ' +
    'Change: +1538.6% (regression effect: +1538.6%).\n\n' +
    'Overall result: Regression Detected. Distribution — Regression Detected: 1, ' +
    'Possible Regression: 0, Inconclusive: 0, No Regression Detected: 0 (of 1 total).\n\n' +
    'CI gate: This comparison is eligible for CI gate use.\n\n' +
    'Provenance note (baseline): The commit SHA (if any) was user-supplied and build ' +
    'provenance was not verified. The execution-time environment was extracted from the ' +
    'Google Benchmark JSON context block, not independently verified.\n\n' +
    'Provenance note (candidate): The commit SHA (if any) was user-supplied and build ' +
    'provenance was not verified. The execution-time environment was extracted from the ' +
    'Google Benchmark JSON context block, not independently verified.',
};
