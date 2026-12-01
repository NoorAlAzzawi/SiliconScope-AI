import { test, expect } from '@playwright/test';

// All tests run against the demo Vite dev server (port 5180, VITE_DEMO_MODE=true).
// HashRouter serves routes under /#/path.
// The demoApiAdapter intercepts all axios requests in-process — no backend needed.

test('demo home shows run list with demo data and demo banner', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('note', { name: /demo mode/i })).toBeVisible();
  // Runs table should load without spinner stuck
  await expect(page.getByRole('cell', { name: /Demo Run/i }).first()).toBeVisible();
});

test('demo home shows both CTA buttons and case study link', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Compare Synthetic Runs/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /View Matrix Traversal Experiment/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /Full methodology and recorded data/i })).toBeVisible();
});

test('case study link points to WALKTHROUGH.md on GitHub and opens in new tab', async ({ page }) => {
  await page.goto('/');
  const link = page.getByRole('link', { name: /Full methodology and recorded data/i });
  await expect(link).toHaveAttribute(
    'href',
    'https://github.com/NoorAlAzzawi/SiliconScope-AI/blob/main/examples/matrix-traversal/WALKTHROUGH.md',
  );
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
});

test('demo run detail page loads for baseline session', async ({ page }) => {
  await page.goto('/#/runs/demo-session-baseline');
  await expect(page.getByRole('note', { name: /demo mode/i })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Demo Run/i })).toBeVisible();
});

test('demo run detail page loads for candidate session', async ({ page }) => {
  await page.goto('/#/runs/demo-session-candidate');
  await expect(page.getByRole('heading', { name: /Demo Run/i })).toBeVisible();
});

test('demo compare page loads', async ({ page }) => {
  await page.goto('/#/compare');
  await expect(page.getByRole('heading', { name: /Compare Runs/i })).toBeVisible();
  await expect(page.getByRole('note', { name: /demo mode/i })).toBeVisible();
});

test('demo comparison result page shows regression detected', async ({ page }) => {
  await page.goto('/#/comparisons/demo-comparison-01');
  await expect(page.getByRole('note', { name: /demo mode/i })).toBeVisible();
  await expect(page.getByRole('status', { name: /Regression detected/i })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'BM_cpu_integer' })).toBeVisible();
});

test('demo comparison result page shows high_cv caveat for BM_cache_access', async ({ page }) => {
  await page.goto('/#/comparisons/demo-comparison-01');
  await expect(
    page.getByText('High variance detected (baseline CV=8.4%, candidate CV=9.1%). Detection sensitivity is reduced.'),
  ).toBeVisible();
});

test('no Run Benchmarks button in demo mode', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('cell', { name: /Demo Run/i }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /run benchmarks/i })).not.toBeVisible();
});

test('no requests are made to /api/ or /dashboard/ backend endpoints', async ({ page }) => {
  const backendRequests: string[] = [];

  page.on('request', (req) => {
    const url = req.url();
    // Exclude Vite dev-server source file requests (e.g. /src/api/client.ts).
    // These are HMR module loads — not actual backend API calls.
    if (url.includes('/src/')) return;
    if (url.includes('/api/') || url.includes('/dashboard/')) {
      backendRequests.push(url);
    }
  });

  await page.goto('/');
  await page.waitForLoadState('networkidle');

  // The demoApiAdapter intercepts all axios requests at the JS level before they
  // reach the browser network layer, so no /api/v1/... or /dashboard/... calls
  // should appear in the browser's network log.
  expect(backendRequests).toHaveLength(0);
});

test('demo banner is visible on runs, compare, and comparison result pages', async ({ page }) => {
  const paths = [
    '/',
    '/#/compare',
    '/#/comparisons/demo-comparison-01',
  ];
  for (const p of paths) {
    await page.goto(p);
    await expect(page.getByRole('note', { name: /demo mode/i })).toBeVisible();
  }
});

test('CTA buttons are visible on home page and absent on other pages', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Compare Synthetic Runs/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /View Matrix Traversal Experiment/i })).toBeVisible();

  // CTAs should not appear on other pages
  await page.goto('/#/compare');
  await expect(page.getByRole('link', { name: /Compare Synthetic Runs/i })).not.toBeVisible();
  await expect(page.getByRole('link', { name: /View Matrix Traversal Experiment/i })).not.toBeVisible();
});

test('"Compare Synthetic Runs" CTA navigates through the full synthetic comparison journey', async ({ page }) => {
  // Start on home page
  await page.goto('/');
  await expect(page.getByRole('cell', { name: /Demo Run/i }).first()).toBeVisible();

  // Click the synthetic CTA
  const ctaLink = page.getByRole('link', { name: /Compare Synthetic Runs/i });
  await expect(ctaLink).toBeVisible();
  await ctaLink.click();

  // ComparePage auto-triggers and navigates to comparison result
  await expect(page.getByRole('status', { name: /Regression detected/i })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'BM_cpu_integer' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'BM_memory_bandwidth' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'BM_cache_access' })).toBeVisible();

  // High-CV caveat visible (synthetic scenario has high_cv for BM_cache_access)
  await expect(
    page.getByText('High variance detected (baseline CV=8.4%, candidate CV=9.1%). Detection sensitivity is reduced.'),
  ).toBeVisible();

  // Demo banner still visible
  await expect(page.getByRole('note', { name: /demo mode/i })).toBeVisible();
});

test('"View Matrix Traversal Experiment" CTA navigates through MT comparison journey', async ({ page }) => {
  // Start on home page
  await page.goto('/');
  const ctaLink = page.getByRole('link', { name: /View Matrix Traversal Experiment/i });
  await expect(ctaLink).toBeVisible();
  await ctaLink.click();

  // ComparePage auto-triggers for MT pair and navigates to MT comparison result
  // MT classification: Regression Detected (+1538.6%)
  await expect(page.getByRole('status', { name: /Regression detected/i })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'BM_MatrixTraversal/repeats:10' })).toBeVisible();

  // No high_cv caveat — candidate CV=4.01% is below threshold
  await expect(
    page.getByText('High variance detected'),
  ).not.toBeVisible();

  // Demo banner still visible
  await expect(page.getByRole('note', { name: /demo mode/i })).toBeVisible();
});

test('MT comparison result page loads directly by comparison ID', async ({ page }) => {
  await page.goto('/#/comparisons/demo-comparison-matrix');
  await expect(page.getByRole('note', { name: /demo mode/i })).toBeVisible();
  await expect(page.getByRole('status', { name: /Regression detected/i })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'BM_MatrixTraversal/repeats:10' })).toBeVisible();
});

test('MT run detail pages load for both sessions', async ({ page }) => {
  await page.goto('/#/runs/demo-matrix-baseline');
  await expect(page.getByRole('note', { name: /demo mode/i })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Matrix Traversal/i })).toBeVisible();

  await page.goto('/#/runs/demo-matrix-candidate');
  await expect(page.getByRole('heading', { name: /Matrix Traversal/i })).toBeVisible();
});

test('demo home is responsive at mobile viewport width (400px)', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await page.goto('/');
  await expect(page.getByRole('note', { name: /demo mode/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /Compare Synthetic Runs/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /View Matrix Traversal Experiment/i })).toBeVisible();

  // No horizontal scroll
  const bodyScrollWidth = await page.evaluate(() => document.body.scrollWidth);
  const viewportWidth = await page.evaluate(() => window.innerWidth);
  expect(bodyScrollWidth).toBeLessThanOrEqual(viewportWidth + 2); // allow 2px rounding
});

test('demo comparison result is responsive at mobile viewport width (400px)', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await page.goto('/#/comparisons/demo-comparison-matrix');
  await expect(page.getByRole('status', { name: /Regression detected/i })).toBeVisible();

  const bodyScrollWidth = await page.evaluate(() => document.body.scrollWidth);
  const viewportWidth = await page.evaluate(() => window.innerWidth);
  expect(bodyScrollWidth).toBeLessThanOrEqual(viewportWidth + 2);
});
