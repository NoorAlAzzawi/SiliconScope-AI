/**
 * register.test.ts — Integration tests for POST /api/v1/register.
 *
 * The DB pool is fully mocked. bcrypt.compare and bcrypt.hash are stubbed to
 * avoid slow hashing in tests. State is reset via initRegistration in beforeEach.
 */
import http from 'http';
import request from 'supertest';
import { EventEmitter } from 'events';
import app from '../app';
import { setPool } from '../middleware/auth';
import { initRegistration, _handleRegistration } from './register';
import type { Request, Response } from 'express';

// ── Mock bcrypt ───────────────────────────────────────────────────────────────
jest.mock('bcryptjs', () => ({
  compare: jest.fn(),
  hash: jest.fn(),
}));
import bcrypt from 'bcryptjs';
const mockBcryptCompare = bcrypt.compare as unknown as jest.Mock;
const mockBcryptHash = bcrypt.hash as unknown as jest.Mock;

// ── Mock DB pool ──────────────────────────────────────────────────────────────
const devicesStore: Record<string, { device_name: string; api_key_hash: string }> = {};

const mockPool = {
  query: jest.fn(),
  ...EventEmitter.prototype,
  on: jest.fn(),
} as unknown as import('pg').Pool;

// ── Test fixtures ─────────────────────────────────────────────────────────────
const DEVICE_ID = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const DEVICE_NAME = 'test-device';
const FAKE_TOKEN_HASH = '$2b$12$FAKE_TOKEN_HASH_PLACEHOLDER_XXXXX';
const FAKE_API_KEY_HASH = '$2b$12$FAKE_API_KEY_HASH_PLACEHOLDER_XX';
const PLAINTEXT_TOKEN = 'test-setup-token-43chars-base64url';

function validBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    device_id: DEVICE_ID,
    device_name: DEVICE_NAME,
    setup_token: PLAINTEXT_TOKEN,
    ...overrides,
  };
}

// ── beforeEach: reset mocks and state ────────────────────────────────────────
beforeEach(() => {
  jest.clearAllMocks();
  Object.keys(devicesStore).forEach((k) => delete devicesStore[k]);

  // Reset RegistrationState for each test
  initRegistration(FAKE_TOKEN_HASH);

  mockBcryptCompare.mockResolvedValue(true);
  mockBcryptHash.mockResolvedValue(FAKE_API_KEY_HASH);

  (mockPool.query as jest.Mock).mockImplementation(async (sql: string, params?: unknown[]) => {
    const s = sql.trim().toLowerCase();
    if (s.startsWith('insert into devices')) {
      const p = params as unknown[];
      const id = p[0] as string;
      const name = p[1] as string;
      const hash = p[2] as string;
      devicesStore[id] = { device_name: name, api_key_hash: hash };
      return { rows: [] };
    }
    return { rows: [] };
  });

  setPool(mockPool);
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('POST /api/v1/register', () => {
  it('201 on valid registration — returns device_id and api_key', async () => {
    const res = await request(app)
      .post('/api/v1/register')
      .send(validBody());

    expect(res.status).toBe(201);
    expect(res.body.device_id).toBe(DEVICE_ID);
    expect(typeof res.body.api_key).toBe('string');
    expect(res.body.api_key.length).toBeGreaterThan(0);
  });

  it('401 on invalid setup token', async () => {
    mockBcryptCompare.mockResolvedValueOnce(false);

    const res = await request(app)
      .post('/api/v1/register')
      .send(validBody({ setup_token: 'wrong-token' }));

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SETUP_TOKEN_INVALID');
  });

  it('409 on second registration attempt — token consumed after first use', async () => {
    // First request consumes the token
    const first = await request(app)
      .post('/api/v1/register')
      .send(validBody());
    expect(first.status).toBe(201);

    // Second request hits consumed guard before bcrypt is even called
    const second = await request(app)
      .post('/api/v1/register')
      .send(validBody());

    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('SETUP_TOKEN_CONSUMED');
  });

  it('400 on missing device_id', async () => {
    const body = validBody();
    delete body.device_id;

    const res = await request(app)
      .post('/api/v1/register')
      .send(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('400 when Authorization header is present', async () => {
    const res = await request(app)
      .post('/api/v1/register')
      .set('Authorization', 'Bearer some-existing-key')
      .send(validBody());

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('500 on DB failure after token consumed — token stays consumed', async () => {
    (mockPool.query as jest.Mock).mockImplementation(async (sql: string) => {
      if (sql.trim().toLowerCase().startsWith('insert into devices')) {
        throw new Error('Simulated DB failure');
      }
      return { rows: [] };
    });

    const res = await request(app)
      .post('/api/v1/register')
      .send(validBody());

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');

    // Confirm token is permanently consumed: subsequent attempt gets 409, not 401
    const retry = await request(app)
      .post('/api/v1/register')
      .send(validBody());
    expect(retry.status).toBe(409);
    expect(retry.body.error.code).toBe('SETUP_TOKEN_CONSUMED');
  });
});

// ── Concurrency tests ─────────────────────────────────────────────────────────
// A single shared http.Server ensures both concurrent requests land in the same
// event-loop listener, so their handlers interleave at every await point and
// the lock (once added) can be exercised deterministically.
//
// Baseline evidence: the same-device and different-device concurrent tests
// assert the CORRECT serialized outcome.  Against the unpatched code they fail
// (both return 201 / two INSERTs).  Against the patched code they pass.
//
// The barrier pattern:
//   - The first bcrypt.compare call signals and pauses via a controlled promise.
//   - The second request reaches its serialization point (lock wait in the fixed
//     code, or its own bcrypt.compare call in the broken code) before the first
//     is released.
//   - Supertest requests are started BEFORE any barrier is awaited.
//   - Only ONE bcrypt.compare call occurs in the corrected implementation.

const DEVICE_ID_B = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';

// ── Baseline race tests ───────────────────────────────────────────────────────
// These tests call _handleRegistration DIRECTLY (bypassing HTTP) so both
// handlers start in the same synchronous stack and their await points truly
// interleave.  Against the unpatched implementation (no lock) they confirm the
// race: both handlers simultaneously pass the consumed=false check, then both
// write to the DB.  Against the patched implementation they would time out
// (only one compare call fires, bothCalledP never resolves), so the describe
// block is marked skip after the fix is verified — the tests are preserved as
// evidence.
//
// Run baseline (unpatched) → both tests PASS → race confirmed.
// Run after fix → describe.skip → both tests skipped.

function makeDirectReq(overrides: Record<string, unknown> = {}): Request {
  return {
    headers: {},
    cookies: {},
    body: { device_id: DEVICE_ID, device_name: DEVICE_NAME, setup_token: PLAINTEXT_TOKEN, ...overrides },
  } as unknown as Request;
}

function makeDirectRes(): Response & { getStatus(): number } {
  let _status = 0;
  const res = {
    status(s: number) { _status = s; return res; },
    json() { return res; },
    getStatus() { return _status; },
  } as unknown as Response & { getStatus(): number };
  return res;
}

describe.skip('Concurrency — baseline race reproduction (preserved evidence; unpatched code only)', () => {
  it('direct handler: same-device concurrent valid both bypass consumed check → 2 INSERTs', async () => {
    let count = 0;
    let bothCalledResolve!: () => void;
    const bothCalledP = new Promise<void>((r) => { bothCalledResolve = r; });
    let releaseAll!: () => void;
    const releaseP = new Promise<void>((r) => { releaseAll = r; });

    mockBcryptCompare.mockImplementation(async () => {
      if (++count >= 2) bothCalledResolve(); // both handlers past the consumed=false check simultaneously
      await releaseP;
      return true;
    });

    let insertCount = 0;
    (mockPool.query as jest.Mock).mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.trim().toLowerCase().startsWith('insert into devices')) {
        insertCount++;
        const p = params as unknown[];
        devicesStore[p[0] as string] = { device_name: p[1] as string, api_key_hash: p[2] as string };
      }
      return { rows: [] };
    });

    const resA = makeDirectRes();
    const resB = makeDirectRes();

    // Both handlers start in the same synchronous frame — no HTTP round-trip.
    const pA = _handleRegistration(makeDirectReq(), resA);
    const pB = _handleRegistration(makeDirectReq(), resB);

    await bothCalledP; // both handlers simultaneously past the consumed guard → race confirmed
    releaseAll();

    await Promise.all([pA, pB]);

    // Broken code: no lock → both succeed → 2 DB writes.
    expect(insertCount).toBe(2);
    expect(resA.getStatus()).toBe(201);
    expect(resB.getStatus()).toBe(201);
  });

  it('direct handler: different-device concurrent valid both bypass consumed check → 2 INSERTs', async () => {
    let count = 0;
    let bothCalledResolve!: () => void;
    const bothCalledP = new Promise<void>((r) => { bothCalledResolve = r; });
    let releaseAll!: () => void;
    const releaseP = new Promise<void>((r) => { releaseAll = r; });

    mockBcryptCompare.mockImplementation(async () => {
      if (++count >= 2) bothCalledResolve();
      await releaseP;
      return true;
    });

    let insertCount = 0;
    (mockPool.query as jest.Mock).mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.trim().toLowerCase().startsWith('insert into devices')) {
        insertCount++;
        const p = params as unknown[];
        devicesStore[p[0] as string] = { device_name: p[1] as string, api_key_hash: p[2] as string };
      }
      return { rows: [] };
    });

    const resA = makeDirectRes();
    const resB = makeDirectRes();

    const pA = _handleRegistration(makeDirectReq(), resA);
    const pB = _handleRegistration(makeDirectReq({ device_id: DEVICE_ID_B, device_name: 'device-b' }), resB);

    await bothCalledP;
    releaseAll();

    await Promise.all([pA, pB]);

    expect(insertCount).toBe(2);
    expect(resA.getStatus()).toBe(201);
    expect(resB.getStatus()).toBe(201);
  });
});

describe('Concurrency — registration serialization and regression', () => {
  let concServer: http.Server;
  let concUrl: string;

  let savedRateLimit: string | undefined;

  beforeAll(
    () =>
      new Promise<void>((resolve) => {
        // Disable the in-memory rate limiter so the 10-req/min registration
        // limit does not interfere with the multiple sequential HTTP calls
        // across the 8 tests in this suite.
        savedRateLimit = process.env.SSCOPE_DISABLE_RATE_LIMIT;
        process.env.SSCOPE_DISABLE_RATE_LIMIT = 'true';

        concServer = http.createServer(app);
        concServer.listen(0, '127.0.0.1', () => {
          const { port } = concServer.address() as { port: number };
          concUrl = `http://127.0.0.1:${port}`;
          resolve();
        });
      }),
  );

  afterAll(
    () =>
      new Promise<void>((resolve) => {
        process.env.SSCOPE_DISABLE_RATE_LIMIT = savedRateLimit;
        concServer.close(() => resolve());
      }),
  );

  function makeCountingPool() {
    let insertCount = 0;
    const pool = {
      query: jest.fn().mockImplementation(async (sql: string, params?: unknown[]) => {
        if (sql.trim().toLowerCase().startsWith('insert into devices')) {
          insertCount++;
          const p = params as unknown[];
          devicesStore[p[0] as string] = {
            device_name: p[1] as string,
            api_key_hash: p[2] as string,
          };
        }
        return { rows: [] };
      }),
      ...EventEmitter.prototype,
      on: jest.fn(),
    } as unknown as import('pg').Pool;
    return { pool, insertCount: () => insertCount };
  }

  it('same-device concurrent valid: one 201, one 409, one INSERT', async () => {
    const { pool, insertCount } = makeCountingPool();
    setPool(pool);

    let firstCalled!: () => void;
    const firstCalledP = new Promise<void>((r) => { firstCalled = r; });
    let releaseFirst!: (val: boolean) => void;
    const firstResult = new Promise<boolean>((r) => { releaseFirst = r; });

    // First compare pauses; second is only reached by unpatched code.
    mockBcryptCompare
      .mockImplementationOnce(async () => { firstCalled(); return firstResult; })
      .mockResolvedValue(true);

    // Start BOTH requests before waiting on any signal.
    const reqA = request(concUrl).post('/api/v1/register').send(validBody()).then((r) => r);
    const reqB = request(concUrl).post('/api/v1/register').send(validBody()).then((r) => r);

    try {
      await firstCalledP;
      // One event-loop pass so the second request's connection is accepted and its
      // handler reaches its serialization point (lock wait or consumed check).
      await new Promise<void>((r) => setImmediate(r));
      releaseFirst(true);
      const [resA, resB] = await Promise.all([reqA, reqB]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
      expect(insertCount()).toBe(1);
    } finally {
      releaseFirst?.(true);
    }
  });

  it('different-device concurrent valid using same token: one 201, one 409, one INSERT', async () => {
    const { pool, insertCount } = makeCountingPool();
    setPool(pool);

    let firstCalled!: () => void;
    const firstCalledP = new Promise<void>((r) => { firstCalled = r; });
    let releaseFirst!: (val: boolean) => void;
    const firstResult = new Promise<boolean>((r) => { releaseFirst = r; });

    mockBcryptCompare
      .mockImplementationOnce(async () => { firstCalled(); return firstResult; })
      .mockResolvedValue(true);

    const reqA = request(concUrl).post('/api/v1/register').send(validBody()).then((r) => r);
    const reqB = request(concUrl)
      .post('/api/v1/register')
      .send(validBody({ device_id: DEVICE_ID_B, device_name: 'device-b' }))
      .then((r) => r);

    try {
      await firstCalledP;
      await new Promise<void>((r) => setImmediate(r));
      releaseFirst(true);
      const [resA, resB] = await Promise.all([reqA, reqB]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
      expect(insertCount()).toBe(1);
    } finally {
      releaseFirst?.(true);
    }
  });

  it('invalid request does not consume token; subsequent valid succeeds', async () => {
    mockBcryptCompare
      .mockResolvedValueOnce(false) // invalid
      .mockResolvedValueOnce(true); // valid

    const resInvalid = await request(concUrl)
      .post('/api/v1/register')
      .send(validBody({ setup_token: 'wrong-token' }));
    expect(resInvalid.status).toBe(401);
    expect(resInvalid.body.error.code).toBe('SETUP_TOKEN_INVALID');

    const resValid = await request(concUrl).post('/api/v1/register').send(validBody());
    expect(resValid.status).toBe(201);

    const insertCalls = (mockPool.query as jest.Mock).mock.calls.filter((c) =>
      (c[0] as string).trim().toLowerCase().startsWith('insert into devices'),
    );
    expect(insertCalls.length).toBe(1);
  });

  it('overlapping invalid then valid (invalid enters lock first): 401 then 201', async () => {
    const { pool, insertCount } = makeCountingPool();
    setPool(pool);

    let aCalled!: () => void;
    const aCalledP = new Promise<void>((r) => { aCalled = r; });
    let releaseA!: (val: boolean) => void;
    const aResult = new Promise<boolean>((r) => { releaseA = r; });

    // A (invalid token) holds the lock at compare; B (valid) waits for the lock.
    mockBcryptCompare
      .mockImplementationOnce(async () => { aCalled(); return aResult; })
      .mockResolvedValue(true);

    const reqA = request(concUrl)
      .post('/api/v1/register')
      .send(validBody({ setup_token: 'wrong-token' }))
      .then((r) => r);
    const reqB = request(concUrl).post('/api/v1/register').send(validBody()).then((r) => r);

    try {
      await aCalledP;
      await new Promise<void>((r) => setImmediate(r));
      releaseA(false);     // A: invalid → 401, releases lock; B acquires and succeeds
      const [resA, resB] = await Promise.all([reqA, reqB]);

      expect(resA.status).toBe(401);
      expect(resA.body.error.code).toBe('SETUP_TOKEN_INVALID');
      expect(resB.status).toBe(201);
      expect(insertCount()).toBe(1);
    } finally {
      releaseA?.(false);
    }
  });

  it('overlapping valid then invalid (valid enters lock first): 201 then 409', async () => {
    // A (valid) consumes the token.  B arrives second; consumed guard fires before
    // B's token is checked → SETUP_TOKEN_CONSUMED (409), not SETUP_TOKEN_INVALID (401).
    const { pool, insertCount } = makeCountingPool();
    setPool(pool);

    let aCalled!: () => void;
    const aCalledP = new Promise<void>((r) => { aCalled = r; });
    let releaseA!: (val: boolean) => void;
    const aResult = new Promise<boolean>((r) => { releaseA = r; });

    mockBcryptCompare
      .mockImplementationOnce(async () => { aCalled(); return aResult; }) // A (valid)
      .mockResolvedValue(false); // B would be invalid; never reached because consumed=true

    const reqA = request(concUrl).post('/api/v1/register').send(validBody()).then((r) => r);
    const reqB = request(concUrl)
      .post('/api/v1/register')
      .send(validBody({ setup_token: 'wrong-token' }))
      .then((r) => r);

    try {
      await aCalledP;
      await new Promise<void>((r) => setImmediate(r));
      releaseA(true);      // A: valid → consumed=true → 201 → releases lock; B → 409
      const [resA, resB] = await Promise.all([reqA, reqB]);

      expect(resA.status).toBe(201);
      expect(resB.status).toBe(409);
      expect(resB.body.error.code).toBe('SETUP_TOKEN_CONSUMED');
      expect(insertCount()).toBe(1);
    } finally {
      releaseA?.(true);
    }
  });

  it('verification exception before consumption: lock released, token remains usable', async () => {
    const { pool, insertCount } = makeCountingPool();
    setPool(pool);

    // First compare throws → handler returns 401, lock is released in finally,
    // consumed stays false.
    mockBcryptCompare
      .mockRejectedValueOnce(new Error('bcrypt internal error'))
      .mockResolvedValue(true);

    const resFirst = await request(concUrl).post('/api/v1/register').send(validBody());
    expect(resFirst.status).toBe(401);
    expect(resFirst.body.error.code).toBe('SETUP_TOKEN_INVALID');

    // Lock was released; consumed is still false → next request succeeds.
    const resSecond = await request(concUrl).post('/api/v1/register').send(validBody());
    expect(resSecond.status).toBe(201);
    expect(insertCount()).toBe(1);
  });

  it('database write failure after consumption: 500, token stays consumed, retry → 409', async () => {
    (mockPool.query as jest.Mock).mockImplementation(async (sql: string) => {
      if (sql.trim().toLowerCase().startsWith('insert into devices')) {
        throw new Error('simulated DB failure');
      }
      return { rows: [] };
    });
    setPool(mockPool);

    const res = await request(concUrl).post('/api/v1/register').send(validBody());
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');

    const retry = await request(concUrl).post('/api/v1/register').send(validBody());
    expect(retry.status).toBe(409);
    expect(retry.body.error.code).toBe('SETUP_TOKEN_CONSUMED');
  });

  it('lock released on success: second sequential request gets 409', async () => {
    const resFirst = await request(concUrl).post('/api/v1/register').send(validBody());
    expect(resFirst.status).toBe(201);

    const resSecond = await request(concUrl).post('/api/v1/register').send(validBody());
    expect(resSecond.status).toBe(409);
    expect(resSecond.body.error.code).toBe('SETUP_TOKEN_CONSUMED');
  });
});
