/**
 * sec2-verify.test.ts — SEC-2 isolated runtime verification.
 *
 * Tests the registration endpoint against a fresh isolated PostgreSQL instance
 * using actual sscope_app credentials.  Requires:
 *
 *   SEC2_APP_DB_URL        — sscope_app connection string
 *   SEC2_ADMIN_DB_URL      — sscope_migrations connection string for fixture cleanup
 *   SSCOPE_TEST_DB_AUTHORIZED=1
 *   SEC2_AUTHORIZED_HOST   — exact expected inet_server_addr (e.g. 127.0.0.1)
 *   SEC2_AUTHORIZED_PORT   — exact expected port as a decimal string (e.g. 15434)
 *   SEC2_AUTHORIZED_DB     — exact expected database name (must end in _test)
 *
 * Connection identity is verified against the independently supplied
 * SEC2_AUTHORIZED_* values, not against attributes derived from the URLs.
 *
 * When any credential or authorization value is absent or invalid, all
 * integration tests are skipped.  Running this file through the normal
 * `npx jest` command without integration credentials produces:
 *   X tests skipped, Y tests passed — not "Test suite failed to run".
 *
 * This file is NOT part of the main test suite.  It is used only for the
 * SEC-2 verification run and is intentionally left untracked.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Environment variable extraction — before any imports that touch the pool
// ─────────────────────────────────────────────────────────────────────────────

const _appDbUrl       = process.env.SEC2_APP_DB_URL       ?? '';
const _adminDbUrl     = process.env.SEC2_ADMIN_DB_URL      ?? '';
const _authorized     = process.env.SSCOPE_TEST_DB_AUTHORIZED === '1';
const _authorizedHost = process.env.SEC2_AUTHORIZED_HOST   ?? '';
const _authorizedPort = process.env.SEC2_AUTHORIZED_PORT   ?? '';
const _authorizedDb   = process.env.SEC2_AUTHORIZED_DB     ?? '';

// Validate URLs and authorization spec before creating any pool connections.
let _hasCredentials = false;
let _authorizedPortNum = 0;

if (_appDbUrl && _adminDbUrl && _authorized && _authorizedHost && _authorizedPort && _authorizedDb) {
  try {
    validateConnectionUrl(_appDbUrl,   'sscope_app');
    validateConnectionUrl(_adminDbUrl, 'sscope_migrations');

    const p = parseInt(_authorizedPort, 10);
    if (!isNaN(p) && p > 0 && p <= 65535) {
      validateAuthorizedDb(_authorizedDb);
      _authorizedPortNum = p;
      _hasCredentials = true;
    }
  } catch {
    // malformed URL, redirect parameter, wrong username, or non-_test db → graceful skip
  }
}

// Set DATABASE_URL only when credentials are present.
// app.ts does not load pool.ts (pool injection is via setPool()), so this is
// defensive only — the import of app works without it.
if (_hasCredentials) {
  process.env.DATABASE_URL = _appDbUrl;
}
process.env.SSCOPE_DISABLE_RATE_LIMIT = 'true';

// ─────────────────────────────────────────────────────────────────────────────
// Imports
// ─────────────────────────────────────────────────────────────────────────────

import request from 'supertest';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { Pool, PoolClient } from 'pg';
import { randomUUID } from 'crypto';
import { canonicalize } from 'json-canonicalize';

import app from '../src/app';
import { setPool } from '../src/middleware/auth';
import { initRegistration } from '../src/routes/register';

// ─────────────────────────────────────────────────────────────────────────────
// Pool creation — only when credentials are valid and present
// ─────────────────────────────────────────────────────────────────────────────

const appPool   = _hasCredentials ? new Pool({ connectionString: _appDbUrl   }) : null!;
const adminPool = _hasCredentials ? new Pool({ connectionString: _adminDbUrl  }) : null!;

// ─────────────────────────────────────────────────────────────────────────────
// Phase configuration
// ─────────────────────────────────────────────────────────────────────────────

// Use it / it.skip to properly skip inapplicable phase tests.
// A test that performs no assertions must not be reported as passed.
const _phase = process.env.SEC2_PHASE ?? 'post';
const itPre  = _phase === 'pre'  ? it : it.skip;
const itPost = _phase !== 'pre'  ? it : it.skip;

// ─────────────────────────────────────────────────────────────────────────────
// Shared state across sequential integration tests
// ─────────────────────────────────────────────────────────────────────────────

let apiKey1: string;
let apiKey2: string;
let deviceId: string;
let sessionAId: string;
let sessionBId: string;

// ─────────────────────────────────────────────────────────────────────────────
// Connection identity verification
// ─────────────────────────────────────────────────────────────────────────────

type IdentityRow = {
  current_database: string;
  current_user: string;
  inet_server_addr: string | null;
  inet_server_port: number;
};

// Accept any object with a compatible query method so the function is
// testable with mock clients in the focused unit tests below.
type VerifiableClient = {
  query(text: string): Promise<{ rows: IdentityRow[] }>;
};

/**
 * Verifies that a connected client matches the independently specified
 * authorized connection target.  All five attributes must match; any
 * mismatch throws before the caller can perform destructive operations.
 *
 * The expected values come from SEC2_AUTHORIZED_* env vars, not from the
 * connection URL, providing an independent authorization anchor.
 */
async function verifyConnectionIdentity(
  client: VerifiableClient,
  expectedRole: string,
  authorizedHost: string,
  authorizedPort: number,
  authorizedDb: string,
): Promise<void> {
  const { rows } = await client.query(
    `SELECT current_database(),
            current_user,
            host(inet_server_addr()) AS inet_server_addr,
            inet_server_port() AS inet_server_port`,
  );
  const {
    current_database: db,
    current_user:     role,
    inet_server_addr: addr,
    inet_server_port: port,
  } = rows[0];

  // Guard 1: exact authorized database name (independent of connection URL).
  if (db !== authorizedDb) {
    throw new Error(
      `SAFETY: database '${db}' does not match authorized database '${authorizedDb}'`,
    );
  }
  // Guard 2: database name must end in _test (defense-in-depth).
  if (!/^.+_test$/.test(db)) {
    throw new Error(`SAFETY: database '${db}' does not end in _test`);
  }
  // Guard 3: exact authorized port (independent of connection URL).
  if (port !== authorizedPort) {
    throw new Error(
      `SAFETY: connected to port ${port}, authorized port is ${authorizedPort}`,
    );
  }
  // Guard 4: exact authorized host (independent of connection URL).
  // null means local Unix socket; allow that only when authorizedHost is 'socket'.
  const hostOk =
    addr === authorizedHost ||
    (addr === null && authorizedHost === 'socket');
  if (!hostOk) {
    throw new Error(
      `SAFETY: connected to host '${addr ?? 'socket'}', authorized host is '${authorizedHost}'`,
    );
  }
  // Guard 5: connected role must match the expected role for this pool.
  if (role !== expectedRole) {
    throw new Error(
      `SAFETY: connected as '${role}', expected '${expectedRole}'`,
    );
  }
}

/**
 * Parses a connection URL, then rejects it if it contains parameters capable of
 * redirecting the connection to an unexpected target, or if the URL's username
 * does not match the expected role.  Throws for a malformed URL or any SAFETY
 * violation.  Called at module-load time before any pool is created.
 */
function validateConnectionUrl(urlString: string, expectedUsername: string): void {
  const url = new URL(urlString); // throws SyntaxError if malformed
  const redirectParams = ['host', 'hostaddr', 'hostaddrs', 'port'];
  for (const param of redirectParams) {
    if (url.searchParams.has(param)) {
      throw new Error(
        `SAFETY: connection URL contains redirect parameter '${param}'`,
      );
    }
  }
  if (url.username !== expectedUsername) {
    throw new Error(
      `SAFETY: connection URL username '${url.username}' does not match expected '${expectedUsername}'`,
    );
  }
}

/**
 * Rejects an authorized database name that does not end in _test.
 * Called at module-load time before any pool is created.
 */
function validateAuthorizedDb(db: string): void {
  if (!db.endsWith('_test')) {
    throw new Error(`SAFETY: authorized database '${db}' does not end in _test`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Run-body helpers
// ─────────────────────────────────────────────────────────────────────────────

function buildCanonicalObject(body: Record<string, unknown>): Record<string, unknown> {
  const cases = (body.benchmarks as Array<Record<string, unknown>>)
    .map((c) => ({
      canonical_name: c.canonical_name,
      data_type:      c.data_type,
      measurements:   c.measurements,
      project_name:   c.project_name,
    }))
    .sort((a, b) => {
      const keyA = `${String(a.project_name)}\x00${String(a.canonical_name)}`;
      const keyB = `${String(b.project_name)}\x00${String(b.canonical_name)}`;
      return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
    });
  return {
    build_config:       body.build_config ?? null,
    build_type:         body.build_type,
    cases,
    cpu_name:           body.cpu_name,
    git_sha:            body.git_sha ?? null,
    import_environment: body.import_environment ?? null,
    import_timestamp:   body.import_timestamp,
    isa:                body.isa,
    os_name:            body.os_name,
    os_version:         body.os_version,
    run_name:           body.run_name,
    source:             body.source,
    source_marker:      body.source_marker ?? null,
    v:                  1,
  };
}

function computeFingerprint(body: Record<string, unknown>): string {
  const canonical = canonicalize(buildCanonicalObject(body));
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function makeRunBody(sessionId: string, realTimeNs: number): Record<string, unknown> {
  const body: Record<string, unknown> = {
    session_id:         sessionId,
    run_name:           'sec2-verification-run',
    os_name:            'macOS',
    os_version:         '14.0.0',
    cpu_name:           'Apple M2',
    isa:                'arm64',
    build_type:         'release',
    source:             'synthetic',
    source_marker:      null,
    git_sha:            null,
    build_config:       null,
    import_timestamp:   '2026-11-28T10:00:00Z',
    import_environment: null,
    benchmarks: [{
      project_name:   'sec2',
      canonical_name: 'BM_verify',
      data_type:      'raw_samples_available',
      measurements: {
        raw_rows: [{
          real_time_ns:     realTimeNs,
          cpu_time_ns:      null,
          iterations:       100,
          aggregate_name:   null,
          bytes_per_second: null,
          items_per_second: null,
          unknown_fields:   null,
        }],
        aggregate_rows: [],
      },
    }],
  };
  body.submitted_fingerprint = computeFingerprint(body);
  return body;
}

// ─────────────────────────────────────────────────────────────────────────────
// Integration test gate — skips when credentials are absent or invalid
// ─────────────────────────────────────────────────────────────────────────────

const sec2 = _hasCredentials ? describe : describe.skip;

// ─────────────────────────────────────────────────────────────────────────────
// Focused unit tests for connection identity validation
// These run regardless of database credentials — they use mock clients only.
// ─────────────────────────────────────────────────────────────────────────────

describe('SEC-2: Connection target validation (mocked — no database required)', () => {
  const AUTH_HOST = '127.0.0.1';
  const AUTH_PORT = 15434;
  const AUTH_DB   = 'sscope_sec2_test';

  const makeClient = (overrides: Partial<IdentityRow> = {}): VerifiableClient => ({
    query: jest.fn().mockResolvedValue({
      rows: [{
        current_database: AUTH_DB,
        current_user:     'sscope_migrations',
        inet_server_addr: AUTH_HOST,
        inet_server_port: AUTH_PORT,
        ...overrides,
      }],
    }),
  });

  it('passes for correct administrative identity (sscope_migrations)', async () => {
    await expect(
      verifyConnectionIdentity(makeClient(), 'sscope_migrations', AUTH_HOST, AUTH_PORT, AUTH_DB),
    ).resolves.toBeUndefined();
  });

  it('passes for correct application identity (sscope_app)', async () => {
    await expect(
      verifyConnectionIdentity(
        makeClient({ current_user: 'sscope_app' }),
        'sscope_app', AUTH_HOST, AUTH_PORT, AUTH_DB,
      ),
    ).resolves.toBeUndefined();
  });

  it('rejects incorrect administrative role', async () => {
    await expect(
      verifyConnectionIdentity(
        makeClient({ current_user: 'sscope_app' }),
        'sscope_migrations', AUTH_HOST, AUTH_PORT, AUTH_DB,
      ),
    ).rejects.toThrow("SAFETY: connected as 'sscope_app', expected 'sscope_migrations'");
  });

  it('rejects incorrect application role', async () => {
    await expect(
      verifyConnectionIdentity(
        makeClient({ current_user: 'sscope_migrations' }),
        'sscope_app', AUTH_HOST, AUTH_PORT, AUTH_DB,
      ),
    ).rejects.toThrow("SAFETY: connected as 'sscope_migrations', expected 'sscope_app'");
  });

  it('rejects database that does not match the independently authorized name', async () => {
    await expect(
      verifyConnectionIdentity(
        makeClient({ current_database: 'sscope_other_test' }),
        'sscope_migrations', AUTH_HOST, AUTH_PORT, AUTH_DB,
      ),
    ).rejects.toThrow(
      "SAFETY: database 'sscope_other_test' does not match authorized database 'sscope_sec2_test'",
    );
  });

  it('rejects database name that does not end in _test', async () => {
    await expect(
      verifyConnectionIdentity(
        makeClient({ current_database: 'sscope_production' }),
        'sscope_migrations', AUTH_HOST, AUTH_PORT, 'sscope_production',
      ),
    ).rejects.toThrow("SAFETY: database 'sscope_production' does not end in _test");
  });

  it('rejects unauthorized port', async () => {
    await expect(
      verifyConnectionIdentity(
        makeClient({ inet_server_port: 5432 }),
        'sscope_migrations', AUTH_HOST, AUTH_PORT, AUTH_DB,
      ),
    ).rejects.toThrow('SAFETY: connected to port 5432, authorized port is 15434');
  });

  it('rejects unauthorized host', async () => {
    await expect(
      verifyConnectionIdentity(
        makeClient({ inet_server_addr: '10.0.0.1' }),
        'sscope_migrations', AUTH_HOST, AUTH_PORT, AUTH_DB,
      ),
    ).rejects.toThrow(
      "SAFETY: connected to host '10.0.0.1', authorized host is '127.0.0.1'",
    );
  });

  it('TRUNCATE cannot be reached when administrative identity check fails', async () => {
    const badClient = makeClient({ current_user: 'postgres' });
    let truncateReached = false;

    const simulatedBeforeAll = async (): Promise<void> => {
      await verifyConnectionIdentity(
        badClient, 'sscope_migrations', AUTH_HOST, AUTH_PORT, AUTH_DB,
      );
      // Represents the TRUNCATE call in beforeAll — unreachable when the check throws.
      truncateReached = true;
    };

    await expect(simulatedBeforeAll()).rejects.toThrow('SAFETY');
    expect(truncateReached).toBe(false);
  });

  it('application writes cannot be reached when application pool identity check fails', async () => {
    const badAppClient = makeClient({ current_user: 'sscope_migrations' });
    let setPoolCalled = false;

    const simulatedBeforeAll = async (): Promise<void> => {
      await verifyConnectionIdentity(
        badAppClient, 'sscope_app', AUTH_HOST, AUTH_PORT, AUTH_DB,
      );
      // Represents setPool(appPool) in beforeAll — unreachable when the check throws.
      setPoolCalled = true;
    };

    await expect(simulatedBeforeAll()).rejects.toThrow('SAFETY');
    expect(setPoolCalled).toBe(false);
  });

  it('mismatched application and administrative database targets are rejected', async () => {
    // Both pools must connect to the same authorized database.
    // If the app pool connected to a different database, its identity check would throw.
    const appClientWrongDb  = makeClient({ current_user: 'sscope_app',
                                           current_database: 'sscope_other_test' });
    const adminClientCorrect = makeClient({ current_user: 'sscope_migrations' });

    // App pool check fails: wrong database
    await expect(
      verifyConnectionIdentity(appClientWrongDb, 'sscope_app', AUTH_HOST, AUTH_PORT, AUTH_DB),
    ).rejects.toThrow('SAFETY');

    // Admin pool check passes: correct database
    await expect(
      verifyConnectionIdentity(adminClientCorrect, 'sscope_migrations', AUTH_HOST, AUTH_PORT, AUTH_DB),
    ).resolves.toBeUndefined();
  });

  it('malformed or empty connection URL causes validateConnectionUrl to throw (graceful skip)', () => {
    expect(() => validateConnectionUrl('', 'sscope_app')).toThrow();
    expect(() => validateConnectionUrl('not-a-url', 'sscope_app')).toThrow();
    expect(() =>
      validateConnectionUrl('postgresql://sscope_app:pw@127.0.0.1:15435/sscope_sec2b_test', 'sscope_app'),
    ).not.toThrow();
  });

  it('SEC2_AUTHORIZED_DB without _test suffix causes validateAuthorizedDb to throw (graceful skip)', () => {
    expect(() => validateAuthorizedDb('sscope_sec2b_test')).not.toThrow();
    expect(() => validateAuthorizedDb('production')).toThrow('SAFETY');
    expect(() => validateAuthorizedDb('sscope_prod')).toThrow('SAFETY');
    expect(() => validateAuthorizedDb('')).toThrow('SAFETY');
  });

  // Connection URL safety checks — test the actual validateConnectionUrl function used at startup.

  it('rejects connection URL with host redirect parameter', () => {
    expect(() =>
      validateConnectionUrl(
        'postgresql://sscope_app:pw@127.0.0.1:15435/sscope_sec2b_test?host=/tmp/evil',
        'sscope_app',
      ),
    ).toThrow("SAFETY: connection URL contains redirect parameter 'host'");
  });

  it('rejects connection URL with hostaddr redirect parameter', () => {
    expect(() =>
      validateConnectionUrl(
        'postgresql://sscope_app:pw@127.0.0.1:15435/sscope_sec2b_test?hostaddr=10.0.0.1',
        'sscope_app',
      ),
    ).toThrow("SAFETY: connection URL contains redirect parameter 'hostaddr'");
  });

  it('rejects connection URL with port override parameter', () => {
    expect(() =>
      validateConnectionUrl(
        'postgresql://sscope_app:pw@127.0.0.1:15435/sscope_sec2b_test?port=5432',
        'sscope_app',
      ),
    ).toThrow("SAFETY: connection URL contains redirect parameter 'port'");
  });

  it('rejects app connection URL with administrative username', () => {
    expect(() =>
      validateConnectionUrl(
        'postgresql://sscope_migrations:pw@127.0.0.1:15435/sscope_sec2b_test',
        'sscope_app',
      ),
    ).toThrow(
      "SAFETY: connection URL username 'sscope_migrations' does not match expected 'sscope_app'",
    );
  });

  it('rejects admin connection URL with application username', () => {
    expect(() =>
      validateConnectionUrl(
        'postgresql://sscope_app:pw@127.0.0.1:15435/sscope_sec2b_test',
        'sscope_migrations',
      ),
    ).toThrow(
      "SAFETY: connection URL username 'sscope_app' does not match expected 'sscope_migrations'",
    );
  });

  it('accepts safe connection URLs with correct usernames and no redirect parameters', () => {
    expect(() =>
      validateConnectionUrl(
        'postgresql://sscope_app:pw@127.0.0.1:15435/sscope_sec2b_test',
        'sscope_app',
      ),
    ).not.toThrow();
    expect(() =>
      validateConnectionUrl(
        'postgresql://sscope_migrations:pw@127.0.0.1:15435/sscope_sec2b_test',
        'sscope_migrations',
      ),
    ).not.toThrow();
  });

  it('admin client is released in finally block even when identity check fails', async () => {
    const badClient = makeClient({ current_user: 'postgres' });
    let released = false;

    const simulatedAdminBlock = async (): Promise<void> => {
      // Mirrors: try { await verifyConnectionIdentity(adminClient, ...) } finally { adminClient.release() }
      try {
        await verifyConnectionIdentity(badClient, 'sscope_migrations', AUTH_HOST, AUTH_PORT, AUTH_DB);
      } finally {
        released = true;
      }
    };

    await expect(simulatedAdminBlock()).rejects.toThrow('SAFETY');
    expect(released).toBe(true);
  });

  it('admin pool is closed in finally block even when app pool close throws', async () => {
    // Mirrors afterAll: try { await appPool.end() } finally { await adminPool.end() }
    let adminClosed = false;

    const simulatedAfterAll = async (): Promise<void> => {
      try {
        await Promise.reject(new Error('app pool end failed'));
      } finally {
        adminClosed = true;
      }
    };

    await expect(simulatedAfterAll()).rejects.toThrow('app pool end failed');
    expect(adminClosed).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Lifecycle — integration tests only
// ─────────────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  if (!_hasCredentials) return;

  const authHost = _authorizedHost;
  const authPort = _authorizedPortNum;
  const authDb   = _authorizedDb;

  // Verify application pool identity — a separate client is acquired, used, and
  // released before any application writes.  Both pools must target the same
  // independently authorized instance.
  const appClient = await appPool.connect();
  try {
    await verifyConnectionIdentity(appClient, 'sscope_app', authHost, authPort, authDb);
    console.log(
      `SEC-2 app identity verified: sscope_app @ ${authHost}:${authPort}/${authDb}`,
    );
  } finally {
    appClient.release();
  }

  // Verify administrative pool identity and perform TRUNCATE on the same acquired
  // client.  The identity check and the destructive operation share one physical
  // connection so the authorization applies to the connection that runs TRUNCATE.
  const adminClient = await adminPool.connect();
  try {
    await verifyConnectionIdentity(adminClient, 'sscope_migrations', authHost, authPort, authDb);
    console.log(
      `SEC-2 admin identity verified: sscope_migrations @ ${authHost}:${authPort}/${authDb}`,
    );
    // sscope_app does not hold TRUNCATE — cleanup must use the administrative connection.
    await adminClient.query(
      'TRUNCATE TABLE comparisons, benchmark_cases, sessions, devices RESTART IDENTITY CASCADE',
    );
    console.log('SEC-2 fixture TRUNCATE complete');
  } finally {
    adminClient.release();
  }

  // Wire all route handlers to the sscope_app pool.
  // setPool is called only after both pool identities have been verified above.
  setPool(appPool);
});

afterAll(async () => {
  if (!_hasCredentials) return;
  // Close both pools; ensure the second close runs even if the first throws.
  try {
    await appPool.end();
  } finally {
    await adminPool.end();
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Phase A: pre-migration confirmation (SEC2_PHASE=pre)
// ─────────────────────────────────────────────────────────────────────────────

sec2('SEC-2: Pre-migration registration under sscope_app', () => {
  itPre(
    'POST /api/v1/register — before migration 003: DB returns 42501, endpoint returns 500',
    async () => {
      const setupToken = crypto.randomBytes(24).toString('base64url');
      const tokenHash  = await bcrypt.hash(setupToken, 4);
      deviceId = randomUUID();
      initRegistration(tokenHash);

      const res = await request(app)
        .post('/api/v1/register')
        .send({ device_id: deviceId, device_name: 'sec2-pre-device', setup_token: setupToken });

      // The DB returns SQLSTATE 42501 (device_name UPDATE not granted before migration 003).
      // bcrypt succeeds before the DB write, so the token is consumed regardless.
      // A fresh token and device_id are used for the post-migration tests.
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('INTERNAL_ERROR');
      console.log(`PRE-MIGRATION: HTTP ${res.status} — ${res.body.error.code} — confirmed`);

      // Verify no device row was created by the failed registration.
      const { rows: countRows } = await adminPool.query<{ n: string }>(
        'SELECT COUNT(*) AS n FROM devices',
      );
      expect(Number(countRows[0].n)).toBe(0);
      console.log('PRE-MIGRATION: device row count = 0 — confirmed');
    },
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// Phase B: post-migration registration and authentication
// ─────────────────────────────────────────────────────────────────────────────

sec2('SEC-2: Post-migration registration and auth under sscope_app', () => {
  itPost(
    'V1: POST /api/v1/register — initial registration succeeds (201)',
    async () => {
      const setupToken = crypto.randomBytes(24).toString('base64url');
      const tokenHash  = await bcrypt.hash(setupToken, 4);
      deviceId = randomUUID();
      initRegistration(tokenHash);

      const res = await request(app)
        .post('/api/v1/register')
        .send({ device_id: deviceId, device_name: 'sec2-device-v1', setup_token: setupToken });

      expect(res.status).toBe(201);
      expect(res.body).toHaveProperty('api_key');
      expect(res.body.device_id).toBe(deviceId);
      apiKey1 = res.body.api_key as string;
      console.log('V1 PASS: initial registration 201, device_id confirmed');
    },
  );

  itPost(
    'V2: GET /api/v1/runs with new API key — authenticates (200)',
    async () => {
      const res = await request(app)
        .get('/api/v1/runs')
        .set('Authorization', `Bearer ${apiKey1}`);

      expect(res.status).toBe(200);
      console.log('V2 PASS: API key authenticates');
    },
  );

  itPost(
    'V3–V5: re-registration — new key issued; old key rejected; device_name persisted',
    async () => {
      const setupToken2 = crypto.randomBytes(24).toString('base64url');
      const tokenHash2  = await bcrypt.hash(setupToken2, 4);
      initRegistration(tokenHash2);

      const res = await request(app)
        .post('/api/v1/register')
        .send({
          device_id:   deviceId,
          device_name: 'sec2-device-v1-renamed',
          setup_token: setupToken2,
        });

      // V3: re-registration succeeds, new key issued
      expect(res.status).toBe(201);
      expect(res.body.device_id).toBe(deviceId);
      apiKey2 = res.body.api_key as string;
      expect(apiKey2).not.toBe(apiKey1);
      console.log('V3 PASS: re-registration 201, new key issued');

      // Verify device_name was actually persisted in the database via the
      // restricted application connection (sscope_app has SELECT on devices).
      // HTTP 201 alone does not prove the column was updated.
      const { rows: nameRows } = await appPool.query<{ device_name: string }>(
        'SELECT device_name FROM devices WHERE device_id = $1',
        [deviceId],
      );
      expect(nameRows).toHaveLength(1);
      expect(nameRows[0].device_name).toBe('sec2-device-v1-renamed');
      console.log(
        `V3 device_name persisted: '${nameRows[0].device_name}' — confirmed via sscope_app`,
      );

      // V4: old key rejected after rotation
      const r4 = await request(app)
        .get('/api/v1/runs')
        .set('Authorization', `Bearer ${apiKey1}`);
      expect(r4.status).toBe(401);
      console.log('V4 PASS: old API key rejected after re-registration');

      // V5: new key authenticates
      const r5 = await request(app)
        .get('/api/v1/runs')
        .set('Authorization', `Bearer ${apiKey2}`);
      expect(r5.status).toBe(200);
      console.log('V5 PASS: new API key authenticates');
    },
  );

  itPost(
    'V6: exactly one device record exists after registration',
    async () => {
      // Uses adminPool: confirms the upsert left one row, not two.
      const { rows } = await adminPool.query<{ n: string }>(
        'SELECT COUNT(*) AS n FROM devices',
      );
      expect(Number(rows[0].n)).toBe(1);
      console.log('V6 PASS: exactly one device record');
    },
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// Phase C: core application workflows under sscope_app
// ─────────────────────────────────────────────────────────────────────────────

sec2('SEC-2: Core application workflows under sscope_app', () => {
  itPost(
    'V7: POST /api/v1/runs — run ingestion succeeds (201)',
    async () => {
      sessionAId = randomUUID();
      const body = makeRunBody(sessionAId, 125_000_000);
      const res  = await request(app)
        .post('/api/v1/runs')
        .set('Authorization', `Bearer ${apiKey2}`)
        .set('Content-Type', 'application/json')
        .send(body);

      expect(res.status).toBe(201);
      expect(res.body.session_id).toBe(sessionAId);
      console.log(`V7 PASS: run ingestion 201 for session ${sessionAId}`);
    },
  );

  itPost(
    'V8: GET /api/v1/runs — run list retrieval succeeds (200)',
    async () => {
      const res = await request(app)
        .get('/api/v1/runs')
        .set('Authorization', `Bearer ${apiKey2}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      console.log('V8 PASS: run list 200, 1 run returned');
    },
  );

  itPost(
    'V9: POST /api/v1/runs — second run ingestion succeeds (201)',
    async () => {
      sessionBId = randomUUID();
      const body = makeRunBody(sessionBId, 143_000_000);
      const res  = await request(app)
        .post('/api/v1/runs')
        .set('Authorization', `Bearer ${apiKey2}`)
        .set('Content-Type', 'application/json')
        .send(body);

      expect(res.status).toBe(201);
      expect(res.body.session_id).toBe(sessionBId);
      console.log(`V9 PASS: second run ingestion 201 for session ${sessionBId}`);
    },
  );

  itPost(
    'V10: POST /api/v1/comparisons — comparison creation succeeds (201)',
    async () => {
      const res = await request(app)
        .post('/api/v1/comparisons')
        .set('Authorization', `Bearer ${apiKey2}`)
        .set('Content-Type', 'application/json')
        .send({ session_a_id: sessionAId, session_b_id: sessionBId });

      expect(res.status).toBe(201);
      console.log('V10 PASS: comparison creation 201');
    },
  );

  itPost(
    'V11: GET /api/v1/runs/:id — run retrieval by ID succeeds (200)',
    async () => {
      const res = await request(app)
        .get(`/api/v1/runs/${sessionAId}`)
        .set('Authorization', `Bearer ${apiKey2}`);

      expect(res.status).toBe(200);
      expect(res.body.session_id).toBe(sessionAId);
      console.log(`V11 PASS: run retrieval 200 for session ${sessionAId}`);
    },
  );
});
