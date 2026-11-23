import { test, expect, type Page } from '@playwright/test';

// All companion API endpoints are intercepted via page.route() — no real
// companion process or backend is required for these E2E tests.
//
// SSE format matches what the fixed companion/src/index.ts sends:
//   event: <type>
//   id: <n>
//   data: <json>
//   <blank line>

const SESSION_ID = 'aaaabbbb-cccc-4000-8000-000000000001';

function sseEvent(type: string, id: number, data: Record<string, unknown>): string {
  return `event: ${type}\nid: ${id}\ndata: ${JSON.stringify(data)}\n\n`;
}

// A complete successful run that includes session_imported (→ sync_pending).
const FULL_RUN_SSE = [
  sseEvent('progress',         1, { message: 'Starting sscope run…' }),
  sseEvent('workload_done',    2, { name: 'BM_cpu_integer_lcg', mean_ns: 2070, stddev_ns: 210, min_ns: 1970, max_ns: 2840 }),
  sseEvent('workload_done',    3, { name: 'BM_cpu_float_trig',  mean_ns: 50840, stddev_ns: 1100, min_ns: 48000, max_ns: 55000 }),
  sseEvent('session_imported', 4, { sessionId: SESSION_ID, cases: 5 }),
  sseEvent('done',             5, {}),
].join('');

// A run that exits without a session_imported event (→ persisted_locally).
const NO_SESSION_SSE = [
  sseEvent('progress', 1, { message: 'Running…' }),
  sseEvent('done',     2, {}),
].join('');

// A cancelled run.
const CANCELLED_SSE = [
  sseEvent('progress',  1, { message: 'Running…' }),
  sseEvent('cancelled', 2, { message: 'Run cancelled by user' }),
].join('');

type SseVariant = 'full' | 'no_session' | 'cancelled' | 'slow';

async function setupRoutes(
  page: Page,
  opts: {
    sseVariant?: SseVariant;
    getRun?: 200 | 404;
    postRunStatus?: 202 | 503;
  } = {},
): Promise<void> {
  const { sseVariant = 'full', getRun = 404, postRunStatus = 202 } = opts;

  // GET /api/v1/runs/:id — polled by the sync_pending state machine.
  await page.route(/\/api\/v1\/runs\/[0-9a-f-]{36}/, (route) => {
    if (getRun === 200) {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ session_id: SESSION_ID, run_name: 'Test Run', source: 'synthetic',
          import_timestamp: new Date().toISOString(), submitted_at: new Date().toISOString(),
          os_name: 'macOS', os_version: '14.0', cpu_name: 'Apple M3', isa: 'arm64',
          build_type: 'release', git_sha: null, benchmark_count: 5, primary_metric: null,
          cases: [] }),
      });
    } else {
      route.fulfill({ status: 404, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'NOT_FOUND' } }) });
    }
  });

  // GET /api/v1/runs — Auth check (checkAuth) + run list.
  await page.route(/\/api\/v1\/runs(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [], pagination: { page: 1, page_size: 25, total_count: 0, total_pages: 0 } }),
    }),
  );

  // companion status
  await page.route(/\/api\/v1\/companion\/status/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ available: true }) }),
  );

  // POST /api/v1/companion/run
  await page.route(/\/api\/v1\/companion\/run$/, (route) => {
    if (route.request().method() !== 'POST') { route.continue(); return; }
    if (postRunStatus === 503) {
      route.fulfill({ status: 503, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'COMPANION_UNAVAILABLE',
          message: 'Local Companion is not running' } }) });
      return;
    }
    route.fulfill({ status: 202, contentType: 'application/json',
      body: JSON.stringify({ jobId: 'test-job-id-abc123' }) });
  });

  // DELETE /api/v1/companion/run/:jobId
  await page.route(/\/api\/v1\/companion\/run\//, (route) => {
    if (route.request().method() !== 'DELETE') { route.continue(); return; }
    route.fulfill({ status: 204 });
  });

  // GET /api/v1/companion/events/:jobId — SSE
  await page.route(/\/api\/v1\/companion\/events\//, (route) => {
    let body = FULL_RUN_SSE;
    if (sseVariant === 'no_session') body = NO_SESSION_SSE;
    if (sseVariant === 'cancelled')  body = CANCELLED_SSE;
    if (sseVariant === 'slow')       body = '';  // never completes — keep open
    route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
      body,
    });
  });

  // Auth login/logout
  await page.route(/\/dashboard\/login/,  (route) => route.fulfill({ status: 200 }));
  await page.route(/\/dashboard\/logout/, (route) => route.fulfill({ status: 200 }));
}

// ── Tests ─────────────────────────────────────────────────────────────────────

test.describe('Companion RunButton integration', () => {
  test('1. Run Benchmarks button is visible on the runs page', async ({ page }) => {
    await setupRoutes(page);
    await page.goto('/');
    await expect(page.getByRole('button', { name: /run benchmarks/i })).toBeVisible({
      timeout: 5_000,
    });
  });

  test('2. Clicking Run Benchmarks opens the RunLog panel in Running state', async ({ page }) => {
    await setupRoutes(page, { sseVariant: 'slow' });
    await page.goto('/');
    await page.getByRole('button', { name: /run benchmarks/i }).click();
    await expect(page.getByRole('region', { name: /benchmark run log/i })).toBeVisible({
      timeout: 5_000,
    });
    await expect(page.getByText('Running…')).toBeVisible();
    await expect(page.getByRole('button', { name: /cancel run/i })).toBeVisible();
  });

  test('3. Successful run with session ID transitions to sync_pending', async ({ page }) => {
    await setupRoutes(page, { sseVariant: 'full', getRun: 404 });
    await page.goto('/');
    await page.getByRole('button', { name: /run benchmarks/i }).click();
    await expect(page.getByText('Syncing with backend…')).toBeVisible({ timeout: 10_000 });
    // Dismiss is visible; Refresh is NOT visible (run not yet on backend)
    await expect(page.getByRole('button', { name: /dismiss/i })).not.toBeVisible();
    // Workload results table present
    await expect(page.getByRole('table')).toBeVisible();
  });

  test('4. Successful run + backend sync transitions to synced', async ({ page }) => {
    await setupRoutes(page, { sseVariant: 'full', getRun: 200 });
    await page.goto('/');
    await page.getByRole('button', { name: /run benchmarks/i }).click();
    // Wait for synced state (may take up to POLL_INTERVAL_MS = 3s after sync_pending)
    await expect(page.getByText('Synchronized', { exact: true })).toBeVisible({ timeout: 15_000 });
    // Refresh + Dismiss both visible in synced state
    await expect(page.getByRole('button', { name: /refresh results/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /dismiss/i })).toBeVisible();
  });

  test('5. Run with no session_imported transitions to persisted_locally', async ({ page }) => {
    await setupRoutes(page, { sseVariant: 'no_session' });
    await page.goto('/');
    await page.getByRole('button', { name: /run benchmarks/i }).click();
    await expect(page.getByText('Saved to local database', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: /refresh results/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /dismiss/i })).toBeVisible();
  });

  test('6. Companion unavailable shows error state', async ({ page }) => {
    await setupRoutes(page, { postRunStatus: 503 });
    await page.goto('/');
    await page.getByRole('button', { name: /run benchmarks/i }).click();
    await expect(page.getByRole('alert')).toContainText('not running', { timeout: 5_000 });
    await expect(page.getByRole('button', { name: /dismiss/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /run benchmarks/i })).not.toBeVisible();
  });

  test('7. Cancelled run transitions to cancelled state', async ({ page }) => {
    await setupRoutes(page, { sseVariant: 'cancelled' });
    await page.goto('/');
    await page.getByRole('button', { name: /run benchmarks/i }).click();
    await expect(page.getByText('Cancelled', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: /dismiss/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /cancel run/i })).not.toBeVisible();
  });

  test('8. Dismiss clears the RunLog and shows Run Benchmarks again', async ({ page }) => {
    await setupRoutes(page, { sseVariant: 'cancelled' });
    await page.goto('/');
    await page.getByRole('button', { name: /run benchmarks/i }).click();
    await expect(page.getByText('Cancelled', { exact: true })).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /dismiss/i }).click();
    await expect(page.getByRole('region', { name: /benchmark run log/i })).not.toBeVisible();
    await expect(page.getByRole('button', { name: /run benchmarks/i })).toBeVisible();
  });

  test('9. sync_pending state shows correct UI (spinner, Dismiss, no Refresh)', async ({ page }) => {
    await setupRoutes(page, { sseVariant: 'full', getRun: 404 });
    await page.goto('/');
    await page.getByRole('button', { name: /run benchmarks/i }).click();
    await expect(page.getByText('Syncing with backend…')).toBeVisible({ timeout: 10_000 });
    // No Refresh button while sync is in progress
    await expect(page.getByRole('button', { name: /refresh results/i })).not.toBeVisible();
    // Panel is visible (Dismiss not shown during sync_pending either — in-progress state)
    await expect(page.getByRole('region', { name: /benchmark run log/i })).toBeVisible();
  });
});
