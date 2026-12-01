# Example: Row-major vs. Column-major Matrix Traversal

This example runs two variants of a 1024×1024 `uint32_t` matrix traversal through
the full SiliconScope AI pipeline: build, measure, import, compare, inspect in the
dashboard. The two variants are computationally identical — both accumulate the sum
of every element in a row-initialised matrix and produce the same result — and differ
only in loop order: row-major (baseline) versus column-major (candidate).

In the recorded trial on one Apple M1 machine (2026-11-29), the column-major variant
measured 826.5 µs against the row-major baseline of 50.4 µs — a difference of
+1538.6% across 10 repetitions each, classified by SiliconScope as **Regression
Detected** (Welch's t-test, Holm–Bonferroni-adjusted p = 7.6 × 10⁻¹⁴). That ratio
is an observation from that one run; your machine will produce its own numbers.
See §8 for the complete recorded measurements.

---

## Files in this directory

| File | Purpose |
|---|---|
| `bench_baseline.cpp` | Row-major traversal — baseline |
| `bench_candidate.cpp` | Column-major traversal — candidate |
| `checksum_verify.cpp` | Proves both orders produce the same sum |
| `WALKTHROUGH.md` | This file |
| `.gitignore` | Excludes compiled binaries and benchmark output JSON |

All three `.cpp` files are exact copies of the sources used in the recorded trial.
They share the experiment git commit SHA
`e50f2f27a2a633ad3d7d7a4941d043f3e2ce2676`
(a local commit in the trial workspace — the sources are not published to a remote).
`bench_baseline.cpp` produced `baseline.json`; `bench_candidate.cpp` produced
`candidate.json`.

---

## Prerequisites

| Requirement | Notes |
|---|---|
| macOS (Ventura 13.0 or later) | Linux support is planned; Windows is out of scope |
| Xcode Command Line Tools | Provides Clang with C++20 |
| CMake ≥ 3.21 | For building the agent |
| google-benchmark | Homebrew: `brew install google-benchmark` |
| PostgreSQL 16 | A fresh isolated instance is recommended — see §1 |
| Node.js 20 or later | For the backend and dashboard |

---

## Step 0 — Clone the repository and build the sscope agent

All commands use repository-relative paths from the root of the
`SiliconScope-AI` checkout. Adapt `<your-checkout>` to your actual path.

```bash
cd <your-checkout>

# Build the agent
cmake -S agent -B agent/build -DCMAKE_BUILD_TYPE=Release
cmake --build agent/build
# Binary: agent/build/sscope
```

The agent build links sqlite3 and ryu from vendored sources in `agent/third_party/`;
no external package manager is needed. See the root `README.md → Build the agent` for
full prerequisites.

---

## Step 1 — Set up an isolated PostgreSQL instance and apply migrations

Use a dedicated database that does not share a cluster with any existing project
databases. The integration test guide (`docs/INTEGRATION_TEST_GUIDE.md`) shows two
options (Docker container and local `initdb`); use whichever suits your machine.

**Docker option (recommended — fully isolated):**

```bash
# TRIAL_PW is a disposable password for this ephemeral container only.
# Generate a fresh one; do not reuse it elsewhere.
TRIAL_PW=$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")

docker run --name sscope-trial \
  -e POSTGRES_PASSWORD="$TRIAL_PW" \
  -p 127.0.0.1:<PORT>:5432 \
  --rm -d postgres:16

# Wait ~5 s for the container, then create the database and apply migrations:
docker exec -i sscope-trial psql -U postgres \
  -c "CREATE DATABASE <DB_NAME>;"

for m in 000_create_roles.sql 001_initial_schema.sql \
         002_protect_content_fingerprint.sql 003_grant_device_name_update.sql; do
  docker exec -i sscope-trial psql -U postgres -d <DB_NAME> -v ON_ERROR_STOP=1 \
    < backend/migrations/$m
done
```

Replace `<PORT>` with any available loopback port (e.g. `15441`) and `<DB_NAME>` with
a name of your choice (e.g. `sscope_example`). Note: `000_create_roles.sql` creates
cluster-level roles (`sscope_migrations`, `sscope_app`) with `IF NOT EXISTS` guards and
is safe to rerun.

**Local initdb option:**

```bash
initdb -D <PG_DATA_DIR> -U <SUPERUSER> --auth=trust --no-locale --encoding=UTF8
# Edit <PG_DATA_DIR>/postgresql.conf: set  port = <PORT>
pg_ctl -D <PG_DATA_DIR> -l <PG_DATA_DIR>/server.log start

psql -h 127.0.0.1 -p <PORT> -U <SUPERUSER> -d postgres \
  -c "CREATE DATABASE <DB_NAME>;"

for m in 000_create_roles.sql 001_initial_schema.sql \
         002_protect_content_fingerprint.sql 003_grant_device_name_update.sql; do
  psql -h 127.0.0.1 -p <PORT> -U <SUPERUSER> -d <DB_NAME> \
    -v ON_ERROR_STOP=1 -f backend/migrations/$m
done
```

**Verify before proceeding:** confirm the target before allowing any writes:

```bash
psql -h 127.0.0.1 -p <PORT> -U <SUPERUSER> -d <DB_NAME> \
  -c "SELECT inet_server_addr(), inet_server_port(), current_database(), current_user;"
```

---

## Step 2 — Configure and start the backend

```bash
cp backend/.env.example backend/.env
```

Edit `backend/.env` with the connection string for the database you just created:

```
DATABASE_URL=postgres://sscope_app@127.0.0.1:<PORT>/<DB_NAME>
PORT=3000
NODE_ENV=development
SSCOPE_DISABLE_RATE_LIMIT=true
```

For `SSCOPE_DASHBOARD_PASSWORD`, generate a bcrypt hash of a password you choose
(install backend deps first: `cd backend && npm install`):

```bash
(cd backend && node -e "const b=require('bcryptjs'); b.hash('yourpassword',12).then(h=>console.log(h));")
```

Paste the printed hash into `backend/.env` **wrapped in single quotes** to prevent
shell expansion of the `$` characters it contains:

```
SSCOPE_DASHBOARD_PASSWORD='$2a$12$<your-hash-here>'
```

Start the backend:

```bash
set -a; source backend/.env; set +a
cd backend && npm run dev
```

**Capture the setup token.** On startup the backend writes a one-time registration
token to stdout (not to the structured log):

```
SiliconScope registration token: <token>
Keep this safe — it is shown only once and expires after first use.
```

> **Note:** Earlier versions of the root `README.md` showed a stale token format
> (`[sscope] Setup token: ...`). The README was corrected during integration
> preparation to match `backend/src/server.ts`. The format above is authoritative.

If stdout is redirected to a log file, the backend also writes a warning to stderr.
In that case, grep the log file for `SiliconScope registration token` to find the
token value.

---

## Step 3 — Register the agent

Two paths are described. **Use the standard path** for a first run; the REST path is
documented as a reference for how the recorded trial was set up.

**Standard path — use this for your run:**

```bash
./agent/build/sscope register --backend http://localhost:3000
# Registration token: [paste the token printed to backend stdout — input is hidden]
```

The token prompt reads from stdin with terminal echo disabled. After registration,
`~/.config/sscope/config.json` and `~/.config/sscope/device_id` are written and the
API key is stored in the macOS Keychain. Subsequent `sscope import` and `sscope
compare` calls will read these automatically, so `--server`, `--api-key`, and `--db`
flags are optional unless you want to override the stored values.

**REST API path — how the recorded trial was set up (reference only):**

The recorded Apple M1 trial registered via the REST API to avoid writing to
`~/.config/sscope` or the Keychain, so that the existing project configuration was
not disturbed. The setup token is one-time use and cannot be passed as a flag to
`sscope register`; the REST path captures it programmatically instead:

```bash
DEVICE_ID=$(python3 -c "import uuid; print(str(uuid.uuid4()))")
API_KEY=$(curl -s -X POST http://localhost:3000/api/v1/register \
  -H "Content-Type: application/json" \
  -d "{\"device_id\":\"$DEVICE_ID\",\"device_name\":\"my-bench-host\",\"setup_token\":\"<token>\"}" \
  | python3 -c "import sys,json; print(json.load(sys.stdin)['api_key'])")
```

Store `$API_KEY` in a local file readable only by your user (mode 600). Pass
`--server`, `--api-key`, and `--db` explicitly on every subsequent `sscope` call to
prevent the agent from reading `~/.config/sscope` or the Keychain (see
`agent/include/sscope/cli_options.h`, `apply_stored_credentials_impl`).

---

## Step 4 — Build both benchmark variants and verify the checksum

Work in a directory of your choice. The source files are in
`examples/matrix-traversal/` relative to the repository root.

```bash
GBENCH=$(brew --prefix google-benchmark)
SRC=<your-checkout>/examples/matrix-traversal

# Correctness check — build and run before measuring
clang++ -std=c++17 -O2 \
  "$SRC/checksum_verify.cpp" -o checksum_verify
./checksum_verify
# Expected output:
#   row-major sum: 549756338176
#   col-major sum: 549756338176
#   MATCH — both traversals produce the same checksum.

# Baseline (row-major)
clang++ -std=c++17 -O2 -DNDEBUG \
  -isystem "$GBENCH/include" \
  "$SRC/bench_baseline.cpp" \
  -L"$GBENCH/lib" -lbenchmark -lbenchmark_main \
  -o bench_baseline

# Candidate (column-major)
clang++ -std=c++17 -O2 -DNDEBUG \
  -isystem "$GBENCH/include" \
  "$SRC/bench_candidate.cpp" \
  -L"$GBENCH/lib" -lbenchmark -lbenchmark_main \
  -o bench_candidate
```

Build flags are identical for both benchmark binaries; only the source file differs.
`-DNDEBUG` disables assertions but does not affect the benchmark loop bodies.

> **Provenance note:** Neither binary records a `build_type` field in the Google
> Benchmark JSON `context` block — that field is absent from the output. The
> SiliconScope backend therefore shows `build_type: unknown` for both imported
> sessions. The `--build-config Release` flag below is a user-supplied provenance
> label recorded separately as `build_config: Release`; it is not derived from the
> binary.

---

## Step 5 — Collect raw measurements

```bash
./bench_baseline \
  --benchmark_repetitions=10 \
  --benchmark_out=baseline.json \
  --benchmark_out_format=json

./bench_candidate \
  --benchmark_repetitions=10 \
  --benchmark_out=candidate.json \
  --benchmark_out_format=json
```

Each run writes a JSON file with 14 rows: 10 `run_type: "iteration"` rows (the raw
repetitions) and 4 `run_type: "aggregate"` rows (mean, median, stddev, cv). The
SiliconScope importer uses only the iteration rows as raw samples.

The canonical benchmark name in the JSON is **`BM_MatrixTraversal/repeats:10`**.
Google Benchmark appends `/repeats:10` when `Repetitions(10)` is called without
`ReportAggregatesOnly(true)`.

---

## Step 6 — Import both JSON files

```bash
SSCOPE=<your-checkout>/agent/build/sscope
SERVER=http://localhost:3000
DB=<path-to-your-sqlite>   # e.g. /tmp/sscope-example.db — created on first use
SHA=<your-git-sha>          # the commit SHA of the code being benchmarked, if known

# Import baseline — prints session ID on success
"$SSCOPE" import baseline.json \
  --db "$DB" --server "$SERVER" --api-key "$API_KEY" \
  --commit "$SHA" --build-config Release

# Import candidate — prints session ID on success
"$SSCOPE" import candidate.json \
  --db "$DB" --server "$SERVER" --api-key "$API_KEY" \
  --commit "$SHA" --build-config Release
```

Each successful import prints:

```
imported session <uuid>
  fingerprint: <sha256>
  rows:        14
  cases:       5
```

Note the two session UUIDs — they are needed for the comparison command.

If you registered via the standard CLI (Step 3, standard path), omit `--server`,
`--api-key`, and `--db`; the agent reads them from `~/.config/sscope/` and the
Keychain automatically.

---

## Step 7 — Compare the sessions

```bash
"$SSCOPE" compare <baseline-session-uuid> <candidate-session-uuid> \
  --db "$DB" --server "$SERVER" --api-key "$API_KEY"
```

The comparison is computed on the backend using Welch's t-test with Holm–Bonferroni
correction. The CLI prints a summary table and an automated explanation. The result is
also persisted on the backend and retrievable via the dashboard.

---

## Step 8 — Open the dashboard

```bash
cd <your-checkout>/dashboard
npm install
npm run dev
```

Navigate to `http://localhost:5173` and sign in with the password whose bcrypt hash
you set in Step 2.

The dashboard's Vite dev server proxies `/api` and `/dashboard` to `http://localhost:3000`
(configured in `dashboard/vite.config.ts`). If your backend is on a different port,
either set `VITE_API_BASE_URL=http://localhost:<PORT>` in `dashboard/.env.local`, or
update the proxy target in `vite.config.ts`.

To view the comparison: open the **Run History** page, select the two sessions, and
click **Compare selected**. The comparison can also be opened directly at
`/compare?a=<baseline-uuid>&b=<candidate-uuid>`. Use **Export JSON** on the
comparison result page to save the full result.

---

## §8 — Recorded trial result (Apple M1, 2026-11-29)

This section records the numbers from the original trial run. These are
observations from one specific run on one machine; they are not a prediction for
other hardware or conditions.

**Environment:**
- macOS 14.3.1 (build 23D60), arm64 (Darwin kernel 23.3.0)
- SiliconScope build: commit `71ff06c9`
- Experiment SHA: `e50f2f27a2a633ad3d7d7a4941d043f3e2ce2676`

**Raw measurements:**

| Rep | Baseline (ms) | Candidate (ms) |
|-----|---------------|----------------|
| 1   | 0.0502        | 0.8053         |
| 2   | 0.0509        | 0.9187         |
| 3   | 0.0505        | 0.8315         |
| 4   | 0.0505        | 0.8174         |
| 5   | 0.0505        | 0.8140         |
| 6   | 0.0502        | 0.8163         |
| 7   | 0.0501        | 0.8127         |
| 8   | 0.0506        | 0.8098         |
| 9   | 0.0506        | 0.8176         |
| 10  | 0.0503        | 0.8214         |

**Summary:**

| Field | Value |
|---|---|
| Comparison ID | `9cb56939-3510-4ed3-a915-d0db7d522df2` |
| Metric | `BM_MatrixTraversal/repeats:10` |
| Classification | **Regression Detected** |
| Baseline N | 10 |
| Candidate N | 10 |
| Baseline mean | 50.4 µs |
| Candidate mean | 826.5 µs |
| Percent change | **+1538.6%** |
| Baseline CV | 0.49% |
| Candidate CV | 4.01% |
| Adjusted p-value | 7.55 × 10⁻¹⁴ |
| `--build-config` label | `Release` (user-supplied; `build_type` in JSON: absent/`unknown`) |

The timing ratio in this trial run is approximately **16.4×** (column-major slower
than row-major). This ratio is an observation from one Apple M1 machine on one day;
it is not attributed here to any specific microarchitectural event (cache misses,
TLB pressure, thermal throttling, branch prediction) — no such signals were measured
as part of this experiment.

The higher CV in the candidate run (4.01% vs. 0.49%) is consistent with more variable
execution times; repetition 2 measured 0.9187 ms, roughly 14% above the candidate mean.

---

## Steps still needing a fresh-reader run

1. **Checksum output**: `checksum_verify` was compiled and run in the trial, but the
   exact binary output was not captured in the trial session log. The expected output
   (`MATCH — both traversals produce the same checksum.`) was independently verified
   during integration preparation (compiled with `clang++ -std=c++17 -O2`, arm64,
   macOS 14): both sums equal 549,756,338,176, matching the closed-form sum of integers
   1…1024². The original trial's capture gap stands as a historical note; a fresh
   reader should verify this output on first run.

2. **Backend startup token format**: The root `README.md` previously described the
   startup token line as `[sscope] Setup token: ...`; this was corrected during
   integration preparation to match `backend/src/server.ts`
   (`SiliconScope registration token: ...`). Treat the source code as authoritative.

3. **Standard CLI registration path**: The trial used REST API registration to avoid
   writing to `~/.config/sscope`. The standard `sscope register` interactive path
   (Step 3, standard option) has not been tested end-to-end in this trial session.
   The command is verified correct from the source (`agent/src/main.cpp` line 44 and
   `docs/INTEGRATION_TEST_GUIDE.md` Part 3 Step 1).
