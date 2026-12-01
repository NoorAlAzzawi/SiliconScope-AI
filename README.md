# SiliconScope AI

A developer tool for reproducible benchmark history, statistical regression detection, and hardware-aware run comparison. Built as a native C++20 agent, Node.js/TypeScript backend, and React dashboard — targeted at performance-sensitive macOS development workflows.

> **[→ Try the Interactive Demo](https://nooralazzawi.github.io/SiliconScope-AI/)** — explore sample benchmark comparisons in the browser without installing anything.

---

## Overview

Performance regressions are easy to introduce and hard to notice. SiliconScope AI tracks benchmark runs across time, detects statistically significant changes, and surfaces confounding factors (CPU model, OS version, build type, ISA) that affect comparability.

The agent runs locally on the developer's machine, stores results in a local SQLite database, and syncs to a PostgreSQL backend over HTTP. The backend computes a deterministic SHA-256 content fingerprint for each run and verifies it against the agent's submitted fingerprint before persisting. The React dashboard provides a paginated run history, free-text search, side-by-side comparison with per-metric statistical classification, mean timing display, coefficient-of-variation reporting, and an exportable JSON summary.

---

## Interactive Demo

A no-install preview is published on GitHub Pages via the `deploy-demo.yml` GitHub Actions workflow.

**<https://nooralazzawi.github.io/SiliconScope-AI/>**

The demo runs entirely in the browser. It presents two distinct scenarios: illustrative synthetic benchmark data and a static fixture of the recorded Matrix Traversal experiment from [`examples/matrix-traversal/`](examples/matrix-traversal/). Neither scenario connects to a live backend, PostgreSQL database, or C++ agent.

### Sample data

Four pre-configured benchmark sessions are included across two scenarios:

**Synthetic scenario** (Apple M2, arm64 — illustrative sample data):
- **Baseline session** (`demo-session-baseline`) — reference measurements
- **Candidate session** (`demo-session-candidate`) — post-change measurements

**Recorded experiment** (Apple M1, arm64 — static fixture of real trial data, 2026-11-29):
- **Row-major baseline** (`demo-matrix-baseline`) — cache-friendly traversal
- **Column-major candidate** (`demo-matrix-candidate`) — stride-access traversal

### What to try

1. The **Run History** page lists all four sessions. The two synthetic sessions show a **Synthetic** source badge; the two recorded experiment sessions show an **Imported** badge.
2. Click **Compare Synthetic Runs →** on the home page to explore the illustrative scenario:
   - **BM_cpu_integer** — Regression Detected: +14.9%, 125 ms → 143.6 ms, N=30, CV ≈1.5%
   - **BM_memory_bandwidth** — No Regression Detected: −7.8%, 250 ms → 230.5 ms (improvement)
   - **BM_cache_access** — Inconclusive: +3.5%, 45 ms → 46.6 ms, N=10, pAdj=0.08; a high-variance caveat is shown because CV exceeds 5%
3. Click **View Matrix Traversal Experiment →** to see the recorded trial result:
   - **BM_MatrixTraversal/repeats:10** — Regression Detected: +1538.6%, 50.4 µs → 826.5 µs, N=10 per variant, pAdj=7.55×10⁻¹⁴; provenance notes indicate user-supplied import with unverified build provenance
4. Click any run row to view session detail with raw measurement rows.

### Demo disclosure

| Property | Detail |
|----------|--------|
| Data | Two scenarios: (1) illustrative synthetic fixtures and (2) a static fixture of the recorded Matrix Traversal experiment (`source: 'user-supplied import'`). Neither reflects live benchmark execution. |
| Backend | None — all API calls are intercepted in-browser by a fail-closed axios adapter |
| Database | None |
| Agent | Not required |
| Authentication | Demo mode statically sets `isAuthenticated: true`; no login required |
| Production app | Completely unaffected — requires `SSCOPE_DASHBOARD_PASSWORD` and a live backend |

---

## Real-World Performance Case Study

[`examples/matrix-traversal/`](examples/matrix-traversal/) walks the full
SiliconScope AI pipeline using a cache-performance demonstration: row-major versus
column-major traversal of a 1024×1024 `uint32_t` matrix on Apple M1.

**This is a recorded benchmark experiment, not a synthetic fixture.** The two
variants are computationally identical — both accumulate the same matrix sum and
produce the same checksum (549,756,338,176) — and differ only in loop order.
Row-major traversal accesses contiguous memory, while column-major traversal uses
a 4,096-byte stride, resulting in a less cache-friendly access pattern.

**Recorded trial result (Apple M1, macOS 14.3.1, 2026-11-29):**

| Variant | Mean | CV | N |
|---|---|---|---|
| Row-major (baseline) | 50.4 µs | 0.49% | 10 |
| Column-major (candidate) | 826.5 µs | 4.01% | 10 |

SiliconScope classified the difference as **Regression Detected**: +1538.6%
(~16.4× slower), Welch's t-test with Holm–Bonferroni correction,
adjusted p = 7.55 × 10⁻¹⁴. The comparison also reported CI gate eligibility
based on sample count and variance thresholds. These are observations from one
machine and one run; your hardware will produce its own numbers.

Follow [`examples/matrix-traversal/WALKTHROUGH.md`](examples/matrix-traversal/WALKTHROUGH.md)
to reproduce the workflow: build both variants, collect measurements, import JSON
files into the backend, run a statistical comparison, and inspect results in the
dashboard.

---

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│  Developer Machine                                           │
│                                                              │
│  ┌─────────────────────────┐                                 │
│  │  sscope CLI (C++20)     │  Synthetic workloads, import    │
│  │  SQLite local store     │  Google Benchmark JSON          │
│  │  macOS Keychain auth    │  Offline-first, auto-sync       │
│  └──────────┬──────────────┘                                 │
│             │  POST /api/v1/runs  (Bearer API key)           │
│             │                                                │
│  ┌──────────▼──────────────┐                                 │
│  │  Local Companion        │  Launches sscope, streams       │
│  │  (Node.js, port 2727)   │  progress, proxied by backend   │
│  │  loopback-only          │  via shared secret auth         │
│  └──────────┬──────────────┘                                 │
│             │  POST /run  (COMPANION_SECRET Bearer)          │
└─────────────┼────────────────────────────────────────────────┘
              │
              ▼
┌──────────────────────────────────────────────────────────────┐
│  Backend (Node.js / TypeScript / Express)                    │
│                                                              │
│  ┌────────────┐  ┌────────────┐  ┌──────────────────────┐    │
│  │ /register  │  │  /runs     │  │  /comparisons        │    │
│  │ one-time   │  │  POST+GET  │  │  statistical         │    │
│  │ setup token│  │  idempotent│  │  regression engine   │    │
│  └────────────┘  └────────────┘  └──────────────────────┘    │
│                                                              │
│  ┌─────────────────────────────────────────────────────┐     │
│  │  /api/v1/companion  (dashboard session + loopback)  │     │
│  │  Proxies Run Benchmarks requests to Local Companion │     │
│  └─────────────────────────────────────────────────────┘     │
│                                                              │
│  PostgreSQL 16 — provenance-immutable schema                 │
└──────────────────────────────┬───────────────────────────────┘
                               │  REST API (session cookie auth)
                               ▼
┌──────────────────────────────────────────────────────────────┐
│  Dashboard (React 19 / Vite 8)                               │
│                                                              │
│  Run history list · Session detail · Side-by-side compare    │
│  Pagination · Free-text search · JSON export                 │
│  Shared authenticated layout · Session-aware logout nav      │
│  Run Benchmarks button — streams live progress via SSE       │
│  Source labels: Agent Run / Synthetic / Imported             │
└──────────────────────────────────────────────────────────────┘
```

---

## Technology Stack

| Component | Technology |
|-----------|-----------|
| **Agent** | C++20, CMake ≥ 3.21, SQLite 3 (WAL mode, amalgamation), libcurl, Security.framework (macOS Keychain), nlohmann/json (single-header), Ryu d2s (double→string) |
| **Backend** | Node.js 20, Express 4.18, TypeScript 5.2, PostgreSQL 16, pino 9.5 (structured logging), bcryptjs, json-canonicalize (RFC 8785 JCS) |
| **Local Companion** | Node.js 20, TypeScript 5.2, Express 4.18 (loopback-only), SSE for live job streaming, shared-secret authentication |
| **Dashboard** | React 19, React Router 7, Vite 8, TypeScript 7.0, Axios, oxlint |
| **Testing** | GoogleTest + ctest (C++), Jest 29 + Supertest (backend), Vitest 5.1 + React Testing Library 16.3 (dashboard components), Playwright 1.65 (E2E) |

---

## Key Design Decisions

- **Offline-first sync**: Benchmark results are written to a local SQLite database immediately. A `flush_pending_sessions()` call fires automatically before `run`, `import`, and `compare` when the backend is reachable, retrying any queued runs. The agent continues to work without network access.

- **RFC 8785 content fingerprinting**: Each session payload is serialized to JSON Canonical Form (RFC 8785 JCS) and SHA-256 hashed. The hash is computed independently by both the C++ agent and the TypeScript backend; a mismatch causes the submission to be rejected with HTTP 422. Cross-language agreement is verified by shared test vectors.

- **Provenance immutability**: PostgreSQL trigger blocks `UPDATE` on `content_fingerprint`, `session_id`, `device_id`, and other provenance fields in the `sessions` table after insert. Historical benchmark data cannot be silently altered.

- **Import-only security boundary**: The JSON import pipeline runs five validation stages (file size, parse depth, row count, field-level validation, storage). No code in an imported benchmark JSON file is executed at any point; validation is data-only.

- **Conditional Keychain access**: `load_api_key()` is called only when a backend URL is configured. The agent does not trigger a Keychain dialog when running offline or in environments without backend connectivity.

- **Three-credential architecture**: Agent authenticates with a 256-bit random API key stored in the macOS Keychain. Device registration uses a one-time setup token (printed once to backend stdout at startup, consumed on first use). Dashboard login uses a bcrypt-hashed password (cost 12) set via the `SSCOPE_DASHBOARD_PASSWORD` environment variable.

---

## Implemented Functionality

### CLI Agent (C++20)

- `sscope register --backend <url>` — registers the device, stores API key in Keychain
- `sscope run [--server <url>]` — executes synthetic CPU-integer and memory workloads, stores results locally, syncs to backend
- `sscope import <file.json> [--server <url>]` — imports Google Benchmark JSON, applying 5-stage validation
- `sscope list` — lists locally stored sessions with IDs, timestamps, and sync status
- `sscope compare <session_a> <session_b> [--server <url>]` — requests statistical comparison via backend

### Backend (Node.js / TypeScript)

- `POST /api/v1/register` — one-time device registration with single-use setup token
- `POST /api/v1/runs` — idempotent run submission with SHA-256 fingerprint verification
- `GET /api/v1/runs` — paginated run history with optional free-text search (ILIKE on run name and canonical benchmark name)
- `GET /api/v1/runs/:id` — single run detail with full raw measurement rows
- `POST /api/v1/comparisons` — Welch's t-test statistical comparison engine
- `GET /api/v1/comparisons/:id` — comparison result retrieval (returns stored JSONB unchanged)
- `POST /api/v1/companion/run` — proxy to Local Companion: launches `sscope run`, returns a `job_id`
- `GET /api/v1/companion/status` — proxy to Local Companion: returns current job status
- `GET /api/v1/companion/events/:jobId` — proxy to Local Companion: streams SSE workload progress
- `DELETE /api/v1/companion/run/:jobId` — proxy to Local Companion: cancels the running job
- `POST /dashboard/login` / `POST /dashboard/logout` — bcrypt session authentication

### Local Companion (Node.js / TypeScript)

A lightweight loopback-only service that runs on the developer's machine alongside the backend. It manages a single in-flight benchmark job at a time and communicates over `COMPANION_SECRET` Bearer authentication.

- `POST /run` — starts a `sscope run` subprocess, returns a `job_id`
- `GET /events/:jobId` — SSE stream of workload progress, benchmark results, and sync status
- `DELETE /run/:jobId` — requests cancellation of the running job
- `GET /status` — returns current job state
- `GET /health` — liveness probe

### Statistical Engine

The comparison engine applies Welch's t-test with Holm–Bonferroni correction across all metrics in a comparison. Per metric, it returns:

- **Classification**: Regression Detected, Possible Regression, No Regression Detected, Inconclusive — with specific guard conditions for constant-sample paths, low N, and not-evaluated states
- **delta_pct** and **regression_effect**: signed relative change with practical threshold classification
- **n_baseline / n_candidate**: raw sample counts
- **mean_baseline_ns / mean_candidate_ns**: actual mean timings in nanoseconds, formatted as ns / µs / ms in the dashboard and rule-based explanation
- **cv_baseline_pct / cv_candidate_pct**: coefficient of variation; `high_cv` flag and caveat text emitted when CV > 5%
- **confounding_factors**: CPU model, OS version, build type, ISA mismatches flagged by severity
- **ciEligible / ciRefusalReasons**: structured CI gate evaluation
- **rule_based_explanation**: deterministic natural-language summary; labeled "Automated Summary" in the dashboard

Statistical limitations are surfaced explicitly: low-N warnings, high-variance caveats, constant-sample detection, and confounding factor alerts. The engine does not use speculative or causal language.

### Dashboard (React 19)

- Authenticated login/logout with session cookie; shared `AuthLayout` navigation bar with logout on all protected pages
- Run history list with pagination and debounced free-text search
- **Run Benchmarks** button — launches a benchmark run via the Local Companion, streams live per-workload progress and sync status via SSE; shows a live log panel during execution
- Source labels distinguish **Agent Run** (live `sscope run` via companion), **Synthetic** (seeded or imported benchmark data), and **Imported** (user-supplied Google Benchmark JSON)
- Session detail view with raw measurement rows
- Comparison result page:
  - Overall summary label (Regression Detected / Possible Regression / No Regression Detected / Inconclusive) with count breakdown
  - Per-metric table: Canonical Name, Project, Metric, Classification, Change, Baseline N, Candidate N, Baseline Mean, Candidate Mean, Baseline CV, Candidate CV
  - Caveats row (per metric) for high-variance warnings
  - Confounding factors table
  - Rule-based automated summary
  - Export JSON button (downloads full comparison payload)

---

## Recent Improvements

### Dashboard logout handling in RunsPage (commit 2a0bcb4)

Added logout button, session token management, and authentication redirect to `RunsPage`, handling expired and invalid session states.

### Shared authenticated layout and API proxy fix (commit 6e0d8b1)

- Introduced `AuthLayout.tsx` as a shared wrapper for all authenticated pages, providing a consistent navigation bar with a logout button — replacing the per-page logout logic added in 2a0bcb4
- Fixed API base URL in `api/client.ts` so dashboard requests route correctly through Vite's development proxy to the backend
- Factored logout into a reusable `api/auth.ts` module

### Dashboard component tests, E2E tests, and comparison result accuracy (commit aff0f7e)

**Phase 2 — Dashboard test infrastructure**

- Added Vitest 5.1 + React Testing Library 16.3 as the dashboard unit/component test framework; 48 tests across 7 test files, all passing
- Added Playwright 1.65 E2E smoke suite (7 tests) covering the full browser-driven login → runs list → comparison flow; all API responses are mocked via `page.route()` — no live backend required
- Added `renderWithRoute` test utility for components that consume React Router params
- Used explicit `afterEach(cleanup)` (Vitest 5 does not auto-register RTL cleanup)

**Phase 3 — Comparison result accuracy**

- **Fixed misleading explanation labels**: the rule-based explanation previously displayed "Baseline mean: 30 samples" using the sample count in a mean-labeled field. It now correctly shows "Baseline: N=30, mean=X.XXX ms" with time values formatted in appropriate units (ns / µs / ms)
- **Added mean timing fields**: `mean_baseline_ns` and `mean_candidate_ns` are now computed by the statistical engine, mapped through the POST route, stored in JSONB, exposed through the GET endpoint, and displayed in the per-metric table
- **Added caveats propagation**: per-metric `caveats` (e.g. high-variance warnings with actual CV values) are mapped through the POST route and rendered as a row below each affected metric in the dashboard
- **CV field mapping fix**: `cv_baseline_pct` and `cv_candidate_pct` were computed by the engine but not mapped in the POST route handler; they are now correctly included in every new comparison result
- **Backward compatibility**: comparisons created before these fields existed continue to work; all new fields fall back to `—` without errors

---

## Prerequisites

**Platform**: macOS (Ventura 13.0 or later). Linux support is planned; Windows is out of scope for Phase 1.

**Agent build**:
- Xcode Command Line Tools (provides Clang with C++20, `Security.framework`, `libcurl`)
- CMake ≥ 3.21

**Backend and dashboard**:
- Node.js 20 or later
- PostgreSQL 16

---

## Setup

### 1. Build the agent

```bash
cmake -S agent -B agent/build -DCMAKE_BUILD_TYPE=Release
cmake --build agent/build
```

The build links sqlite3 and ryu from the vendored sources in `agent/third_party/`. No external package manager is required.

### 2. Set up PostgreSQL

Create the database and apply the four migrations in order:

```bash
createdb sscope
psql sscope -f backend/migrations/000_create_roles.sql
psql sscope -f backend/migrations/001_initial_schema.sql
psql sscope -f backend/migrations/002_protect_content_fingerprint.sql
psql sscope -f backend/migrations/003_grant_device_name_update.sql
```

> **Note**: `000_create_roles.sql` creates the `sscope_migrations` and `sscope_app` roles at the **PostgreSQL cluster level** (they are shared across all databases on the instance). The script uses `IF NOT EXISTS` guards and is safe to rerun. Running it requires a PostgreSQL superuser account.

> **Migration 003**: `003_grant_device_name_update.sql` grants column-level `UPDATE (device_name)` on the `devices` table to `sscope_app`. PostgreSQL checks `UPDATE` privileges on every column named in an `ON CONFLICT DO UPDATE SET` clause at query-plan time, regardless of whether a conflict occurs at runtime. Without this grant, `sscope_app` cannot register any device — even on first registration — because the registration query names `device_name` in the `DO UPDATE SET` clause. After this migration, re-registration correctly persists the updated device name.

Both roles are created without passwords. Set a password for the application role before configuring `DATABASE_URL` in the next step:

```bash
# Generate a strong random password (Node's built-in crypto module — no npm install required):
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
# Set it on the role (run as a PostgreSQL superuser):
psql sscope -c "ALTER ROLE sscope_app WITH PASSWORD 'paste-generated-password-here';"
```

The `base64url` output uses only letters, digits, `-`, and `_`, so no percent-encoding is needed in `DATABASE_URL`. If you use a custom password containing `@`, `/`, `%`, or `:`, percent-encode those characters in the connection string (e.g., `/` → `%2F`).

### 3. Configure the backend

```bash
cp backend/.env.example backend/.env
```

Edit `backend/.env`:

```
DATABASE_URL=postgres://sscope_app:REPLACE_WITH_STRONG_PASSWORD@localhost:5432/sscope
SSCOPE_DASHBOARD_PASSWORD=   # bcrypt hash — generate in Step 4 after npm install
PORT=3000
```

`SSCOPE_DASHBOARD_PASSWORD` must be set before the backend accepts dashboard logins. Without it, `POST /dashboard/login` returns HTTP 503. Leave it blank for now — generate and add the hash after installing dependencies in Step 4.

### 4. Install dependencies

```bash
cd backend && npm install
cd dashboard && npm install
```

Now generate a bcrypt hash for your chosen dashboard password (`bcryptjs` is now installed in `backend/node_modules/`):

```bash
(cd backend && node -e "const b = require('bcryptjs'); b.hash('yourpassword', 12).then(h => console.log(h));")
```

Paste the printed hash into `backend/.env` **wrapped in single quotes**:

```
SSCOPE_DASHBOARD_PASSWORD='$2a$12$your-generated-hash-here'
```

Bcrypt hashes contain `$` and may contain `/` and `.` — single quotes prevent shell expansion during `source` and preserve the hash exactly.

### 5. Start the backend

```bash
set -a; source backend/.env; set +a
cd backend && npm run dev
```

The backend reads all configuration from environment variables. `set -a; source backend/.env; set +a` exports every variable in `backend/.env` into the current shell before `npm run dev` starts. Run this once per terminal session before starting the backend.

On startup, the backend prints a one-time registration token to stdout:

```
SiliconScope registration token: a3f8c2...
Keep this safe — it is shown only once and expires after first use.
```

Copy this token — it is consumed on first use.

### 6. Register the agent

```bash
./agent/build/sscope register --backend http://localhost:3000
# Registration token: [paste the token — input is hidden]
```

The agent stores the API key in the macOS Keychain and the backend URL in `~/.config/sscope/`.

### 7. Configure and start the Local Companion

```bash
cp companion/.env.example companion/.env
```

Edit `companion/.env`:

```
COMPANION_SECRET=   # must match COMPANION_SECRET in backend/.env exactly
SSCOPE_BINARY_PATH=/absolute/path/to/agent/build/sscope
```

Then start the companion:

```bash
cd companion && npm install && npm run dev
```

The companion listens on `http://127.0.0.1:2727` (loopback only). The backend proxies dashboard Run Benchmarks requests to it.

### 8. Start the dashboard

```bash
cd dashboard && npm run dev
```

Navigate to `http://localhost:5173` and log in with the password whose hash you set in step 3.

#### Demo mode (no backend required)

To explore the dashboard using synthetic sample data without a running backend:

```bash
cd dashboard && npm run build:demo   # builds to dist-demo/ with the GitHub Pages base path
```

The demo build is served at `/SiliconScope-AI/` — suitable for local preview with any static server and identical to the GitHub Pages deployment. The `dashboard/.env.demo` file (tracked in the repository) supplies `VITE_DEMO_MODE=true` automatically; no manual environment setup is required. To run the demo Playwright E2E suite:

```bash
cd dashboard && npm run test:e2e:demo
```

### Quick start (all services)

`scripts/dev.sh` starts all three services (backend, companion, dashboard) in a single terminal with colour-prefixed output:

```bash
./scripts/dev.sh           # start all three services
./scripts/dev.sh backend   # start only the backend
./scripts/dev.sh companion # start only the companion
./scripts/dev.sh dashboard # start only the dashboard
```

Prerequisites: `backend/.env` and `companion/.env` must both exist with matching `COMPANION_SECRET` values.

---

## Running Tests

### C++ agent tests

```bash
cd agent/build
ctest --output-on-failure
```

**17 CTest targets, all passing** (≈17 s). The suite comprises two categories:

- **11 GoogleTest suites — 157 individual test cases**: Credentials (4), RFC 8785 JCS fingerprint (41), Import pipeline (27), Local database (13), Platform metadata (8), Synthetic workloads (16), Statistics (9), Sync client (12), Security invariants (11), Pending flush (12), Run persistence (4)
- **6 system-level integration tests** that compile and run the `sscope` binary end-to-end: `st_sscope_run_stores_session`, `st_offline_no_keychain_regression`, `st_sscope_env_creds_no_keychain`, `st_sscope_run_commit_sha_stored`, `st_sscope_run_workload_selectors`, `st_sscope_run_invalid_selector`

### Backend tests (Jest + Supertest)

```bash
cd backend && npm test
```

**248 tests pass; 18 are skipped** across 10 test suites. The skipped tests require a live PostgreSQL instance, a running backend process, or manual Keychain interaction — all have documented `test.skip` annotations. No database is required to run `npm test`.

Suites: comparison engine (mean fields, CV fields, guard conditions, Holm–Bonferroni), explanation generator (label correctness, mean formatting), route handlers (fingerprint verification, pagination, CV mapping, confounding factor display, `source_marker` passthrough), companion proxy routes, statistics, utilities, security invariants, and SEC-2 connection-target validation (mocked — no database required).

### Dashboard unit and structural tests (Vitest + React Testing Library)

```bash
cd dashboard && npm test
```

**183 tests pass** across 13 test files:

| File | Tests | Coverage |
|------|-------|----------|
| `AuthLayout.test.tsx` | 4 | Logout button rendering, logout success/failure, error clearing |
| `ProtectedRoute.test.tsx` | 3 | Loading state, unauthenticated redirect, authenticated rendering |
| `LoginPage.test.tsx` | 6 | Form rendering, submission, 401/503/network error states |
| `RunsPage.test.tsx` | 20 | List rendering, empty state, 503 error, checkbox selection, pagination, source label display (Agent Run / Synthetic / Imported) |
| `RunDetailPage.test.tsx` | 6 | Spinner, run metadata, benchmark table, 404/503 errors |
| `ComparePage.test.tsx` | 10 | UUID inputs, search param pre-fill, auto-trigger, 400/404/503, in-flight state, StrictMode double-fire guard |
| `ComparisonResultPage.test.tsx` | 21 | Summary label, per-metric table, mean columns, CV columns, caveats row, disclaimer rendering, old-JSONB backward compat, export, summary label CSS classes |
| `RunButton.test.tsx` | 8 | Run Benchmarks button phase states and interactions |
| `RunLog.test.tsx` | 18 | Live log panel rendering, SSE phase transitions |
| `companion.test.ts` | 15 | Companion API client function calls and error handling |
| `useCompanionRun.test.ts` | 24 | Companion run hook state machine (idle → running → synced) |
| `demoApiAdapter.test.ts` | 41 | Matched routes for both scenarios (synthetic and MT); exact ordered-pair routing (valid pairs, reversed, mixed-scenario, identical, unknown); data provenance (source labels, build_type, session count); recorded trial statistics (classification, delta_pct, means, N, CVs, p_raw, p_adjusted, t_statistic, flags, overall_summary, rule_based_explanation); fail-closed unhandled requests; network guard (`fetch` and `XMLHttpRequest` never called) |
| `demoIsolation.test.tsx` | 7 | No static demo imports in production source files; dynamic import only in `main.tsx`; `.env` and `.env.production` clean; `ProtectedRoute` auth enforcement unchanged |

The demo test files (`demoApiAdapter.test.ts`, `demoIsolation.test.tsx`) use `vi.stubGlobal` to confirm the fail-closed adapter never reaches the browser network layer, and `fs`/`path` to verify source-level production isolation at test time.

### Dashboard E2E tests (Playwright)

#### Production smoke and companion suite

```bash
cd dashboard && npm run test:e2e
```

**16 tests**, all passing. The Playwright config (`playwright.config.ts`) starts an isolated Vite dev server on port **5178** and intercepts all API calls via `page.route()` — **no live backend or database is required**. Mocked endpoints: `/dashboard/login`, `/dashboard/logout`, `/api/v1/runs`, `/api/v1/runs/:id`, `/api/v1/comparisons`, `/api/v1/comparisons/:id`.

The suite comprises two spec files:

- **7 smoke tests** (`smoke.spec.ts`): unauthenticated redirect to `/login`, login form submission, run history rendering, run detail navigation, two-run selection and comparison trigger, comparison result page (summary label, per-metric table, export button), and logout with subsequent re-authentication check.
- **9 companion RunButton tests** (`companion.spec.ts`): Run Benchmarks button visibility, RunLog panel state machine (running → sync_pending → synced → cancelled), companion-unavailable error state, dismiss behaviour, and sync_pending UI.

#### Demo E2E suite

```bash
cd dashboard && npm run test:e2e:demo
```

**18 E2E tests**, all passing. The Playwright demo config (`playwright.demo.config.ts`) starts a Vite dev server on port **5180** in `--mode demo`. The tracked `dashboard/.env.demo` file supplies `VITE_DEMO_MODE=true` automatically — no manual environment variable is required from a clean clone. No backend, database, or login is required; the fail-closed axios adapter intercepts all API calls in-process.

Tests cover: run list with demo data and banner (all four sessions); run detail for all four sessions; compare page; synthetic comparison result (regression badge, high-CV caveat for BM_cache_access); Matrix Traversal comparison result (Regression Detected, +1538.6%, no high-CV caveat); network-request guard (confirms no `/api/` or `/dashboard/` requests reach the browser network layer); demo banner visibility across all pages; both CTA buttons visible on home page and absent on other pages; case study link (href and `target="_blank"` verified); full user journey via "Compare Synthetic Runs →" CTA; full user journey via "View Matrix Traversal Experiment →" CTA; MT comparison result direct load by ID; and responsive layout at 400px mobile width (no horizontal scroll, both CTAs visible).

### Backend integration tests

Integration tests require an explicitly authorized, dedicated test database. **Recommended: a disposable Docker PostgreSQL container.**

```bash
docker run --name sscope-pg-test \
  -e POSTGRES_PASSWORD=testonly \
  -p 127.0.0.1:15432:5432 \
  --rm -d postgres:16

docker exec -i sscope-pg-test psql -U postgres -c "CREATE DATABASE sscope_test;"
docker exec -i sscope-pg-test psql -U postgres -d sscope_test -v ON_ERROR_STOP=1 \
  < backend/migrations/000_create_roles.sql
docker exec -i sscope-pg-test psql -U postgres -d sscope_test -v ON_ERROR_STOP=1 \
  < backend/migrations/001_initial_schema.sql
docker exec -i sscope-pg-test psql -U postgres -d sscope_test -v ON_ERROR_STOP=1 \
  < backend/migrations/002_protect_content_fingerprint.sql
docker exec -i sscope-pg-test psql -U postgres -d sscope_test -v ON_ERROR_STOP=1 \
  < backend/migrations/003_grant_device_name_update.sql

cd backend
SSCOPE_TEST_DB_URL=postgres://postgres:testonly@127.0.0.1:15432/sscope_test \
SSCOPE_TEST_DB_AUTHORIZED=1 \
npm run test:integration
```

`SSCOPE_TEST_DB_AUTHORIZED=1` is an explicit opt-in confirming the target database is a dedicated, disposable instance safe for destructive test setup (`TRUNCATE`). The tests refuse to run without it. See [`docs/INTEGRATION_TEST_GUIDE.md`](docs/INTEGRATION_TEST_GUIDE.md) for the local PostgreSQL alternative and full details.

The integration suite runs 11 tests covering the full HTTP pipeline: registration, idempotent run submission, fingerprint verification, pagination, session retrieval, comparison creation, eligibility enforcement, and backward compatibility with pre-Phase 3 comparison records.

### Test summary

| Suite | Framework | Result | Backend required |
|-------|-----------|--------|-----------------|
| C++ agent (11 unit suites + 6 system tests) | GoogleTest + ctest | 17 CTest entries pass | No |
| Backend unit + route tests (10 suites) | Jest 29 + Supertest | 248 pass, 18 skipped | No |
| Companion unit tests (3 suites) | Jest 29 | 48 pass | No |
| Dashboard Vitest (component + demo unit/structural) | Vitest 5.1 + RTL 16.3 | 183 pass | No |
| Dashboard smoke + companion E2E (mocked API) | Playwright 1.65 | 16 pass | No (mocked) |
| Dashboard demo E2E (synthetic + recorded experiment) | Playwright 1.65 | 18 pass | No |
| Backend integration (live DB) | Jest 29 | 11 pass | Yes |

---

## GitHub Pages Deployment

The interactive demo is deployed automatically on every push to `main` that touches `dashboard/**`, `scripts/**`, or the workflow file itself.

**Workflow**: `.github/workflows/deploy-demo.yml`<br>
**Trigger**: push to `main` (path-filtered) or manual `workflow_dispatch`<br>
**Published URL**: <https://nooralazzawi.github.io/SiliconScope-AI/>

### Build steps

1. `actions/configure-pages@v5` — validates that Pages is enabled before spending CI minutes building
2. Install dependencies with `npm ci` (Node 22, satisfying Vite 8's `^20.19.0 || >=22.12.0` engine requirement)
3. Run all 183 Vitest unit and structural tests
4. Build demo: `npm run build:demo` → `tsc -b && vite build --mode demo --outDir dist-demo` (base path `/SiliconScope-AI/`)
5. Safety scan of `dist-demo/`: rejects `.env` files, `*.pem` / `*.key` / `*.p12` / `*.pfx` files, and any file containing a PEM private-key header; aborts deployment on any match
6. Verify demo fixture strings are present in the built bundle
7. Upload only `dashboard/dist-demo/` via `actions/upload-pages-artifact@v3`
8. Deploy via `actions/deploy-pages@v4` using OIDC — no long-lived secrets or tokens required

Permissions granted to the workflow: `contents: read`, `pages: write`, `id-token: write`. No repository secrets are needed.

### One-time repository setting

> **Settings → Pages → Source → "GitHub Actions"**

### Rollback

```bash
git revert HEAD      # creates a new revert commit, keeps history intact
git push origin main # triggers a fresh deployment of the reverted state
```

Re-running an old workflow run re-runs the same workflow steps on the **current HEAD** — it does not restore old code. The revert-and-push procedure above is reliable.

---

## Security

The full threat model is in [`docs/SECURITY.md`](docs/SECURITY.md). Brief summary:

- **API keys**: 256-bit cryptographically random, stored only in the macOS Keychain (agent side) and as a bcrypt hash in PostgreSQL (backend side).
- **Setup token**: 32-byte cryptographically random, single-use, printed to backend stdout (not to an HTTP endpoint), consumed on first `POST /api/v1/register`.
- **Dashboard authentication**: Password verified with `bcryptjs` (cost 12). Session cookie is `HttpOnly`, `SameSite=Strict`, `Max-Age=86400` (24 h). The `Secure` flag is added only when `NODE_ENV=production`.
- **Rate limiting**: Three in-memory sliding-window limiters — general routes (100 req/min), `/api/v1/register` (10 req/min), `/dashboard/login` (60 req/min). In-memory only: limits reset on server restart and are not shared across processes.
- **Import validation**: Five-stage pipeline rejects oversized files (`>50 MiB`), excessive nesting depth (`>32`), oversized batch counts (`>10,000`), control characters in names, and malformed fields — before any database interaction.
- **No code execution**: The JSON import pipeline is data-only. No imported file content is passed to `exec`, `system`, or `popen`.
- **Session store**: In-memory (`Map<token, {deviceId, expiresAt}>`). Sessions do not survive backend restarts. Production hardening (Redis or database-backed store) is out of scope for Phase 1.

---

## End-to-End Demo Overview

The full manual walkthrough is in [`docs/INTEGRATION_TEST_GUIDE.md`](docs/INTEGRATION_TEST_GUIDE.md). The high-level flow:

1. Start the backend (`npm run dev`) and note the one-time setup token from stdout.
2. Register the agent (`sscope register --backend http://localhost:3000`) — paste the token at the hidden prompt.
3. Run the built-in CPU and memory workloads (`sscope run --server http://localhost:3000`). Results are stored locally and synced automatically.
4. Import a Google Benchmark JSON file from a different build configuration (`sscope import benchmark_results.json --server http://localhost:3000`).
5. List sessions (`sscope list`) to retrieve session IDs.
6. Request a comparison via the backend API (`POST /api/v1/comparisons`) — the response includes per-metric regression classification, mean timings, CV values, confounding factor warnings, and a natural-language explanation.
7. View the full run history and comparison details in the React dashboard at `http://localhost:5173`.

---

## Project Status

Phase 1 MVP is complete (November 2026). macOS is the validated platform.

**Completed**:
- Device registration, synthetic CPU and memory workloads, Google Benchmark JSON import with 5-stage validation
- Offline-first SQLite storage with automatic HTTP sync and idempotent run submission
- Statistical regression detection: Welch's t-test, Holm–Bonferroni correction, CV reporting, confounding factor detection, CI eligibility gate
- Local Companion service: loopback-only Node.js process that launches `sscope run`, streams SSE progress to the dashboard, and authenticates to the backend via a shared secret
- React dashboard: authenticated sessions with shared navigation layout, run history with free-text search, Run Benchmarks button with live log panel, source labels (Agent Run / Synthetic / Imported), comparison result view with mean timings and caveats, JSON export
- Interactive demo dashboard: browser-only preview with synthetic fixtures and a static fixture of the recorded Matrix Traversal experiment, fail-closed axios adapter, `HashRouter`-based routing, and static auth bypass; production bundle isolation verified at three levels (Vitest structural tests, bundle grep, Playwright network guard)
- GitHub Pages deployment via GitHub Actions with artifact safety scanning; published at <https://nooralazzawi.github.io/SiliconScope-AI/>
- Comprehensive test suite: 17 C++ CTest entries (11 unit suites + 6 system tests), 248 backend unit tests (18 skipped, 10 suites), 48 companion tests, 183 dashboard Vitest tests (13 test files), 16 smoke + companion E2E tests, 18 demo E2E tests, 11 backend integration tests

**Production hardening — planned post-Phase 1**:
- Replace in-memory session store with a persistent, process-independent store (Redis or database-backed) so sessions survive backend restarts
- Replace in-memory rate limiter with a distributed implementation shared across backend processes
- Linux agent support
- LLM-powered diagnostic explanations
- CI/CD pipeline integration
- Multi-user backend

See [`PROJECT.md`](PROJECT.md) for the full scope definition and [`docs/`](docs/) for architecture, API contracts, benchmark methodology, and security specification.

---

## License

Copyright © 2026 Noor Al Azzawi. All rights reserved.

This project is proprietary. No permission is granted to use, copy, modify, or distribute the software without prior written permission from the copyright holder.
