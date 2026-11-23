/**
 * companion.test.ts — Unit tests for the backend companion proxy routes.
 *
 * The companion-client module is mocked entirely so no real companion process
 * is needed. Session injection uses createSession from the auth middleware.
 */
import request from 'supertest';

// ── Mock companion-client before any imports that transitively require it ──────
jest.mock('../companion-client', () => ({
  getStatus:    jest.fn(),
  startRun:     jest.fn(),
  cancelRun:    jest.fn(),
  proxyEvents:  jest.fn(),
  CompanionNotConfiguredError: class extends Error {
    code = 'NOT_CONFIGURED';
    constructor() { super('COMPANION_SECRET is not set'); }
  },
  CompanionUnavailableError: class extends Error {
    code = 'COMPANION_UNAVAILABLE';
    constructor() { super('companion not running'); }
  },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const companionClient = require('../companion-client') as {
  getStatus:   jest.Mock;
  startRun:    jest.Mock;
  cancelRun:   jest.Mock;
  proxyEvents: jest.Mock;
  CompanionNotConfiguredError: new () => Error;
  CompanionUnavailableError:   new () => Error;
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const app = require('../app').default as import('express').Application;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createSession } = require('../middleware/auth') as { createSession: (token: string, deviceId: string) => void };

const SESSION_TOKEN = 'test-companion-session-token-abc';
const LOCALHOST_ORIGIN = 'http://localhost:5173';

function withSession() {
  return { Cookie: `sscope_session=${SESSION_TOKEN}` };
}

beforeAll(() => {
  createSession(SESSION_TOKEN, 'dashboard');
});

beforeEach(() => {
  jest.clearAllMocks();
});

// ── Auth enforcement ──────────────────────────────────────────────────────────

describe('auth enforcement', () => {
  it('GET /status → 401 without session cookie', async () => {
    const res = await request(app).get('/api/v1/companion/status');
    expect(res.status).toBe(401);
  });

  it('POST /run → 401 without session cookie', async () => {
    const res = await request(app).post('/api/v1/companion/run').set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(401);
  });

  it('DELETE /run/:id → 401 without session cookie', async () => {
    const res = await request(app)
      .delete('/api/v1/companion/run/some-job-id')
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(401);
  });
});

// ── Origin enforcement ────────────────────────────────────────────────────────

describe('Origin enforcement', () => {
  it('POST /run → 403 without Origin header', async () => {
    const res = await request(app).post('/api/v1/companion/run').set(withSession());
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ORIGIN_REQUIRED');
  });

  it('POST /run → 403 with non-localhost Origin', async () => {
    const res = await request(app)
      .post('/api/v1/companion/run')
      .set(withSession())
      .set('Origin', 'https://evil.example.com');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN_ORIGIN');
  });

  it('DELETE /run/:id → 403 without Origin header', async () => {
    const res = await request(app)
      .delete('/api/v1/companion/run/some-job-id')
      .set(withSession());
    expect(res.status).toBe(403);
  });

  it('GET /status → 200 without Origin (read-only, Origin optional)', async () => {
    companionClient.getStatus.mockResolvedValue({ available: true });
    const res = await request(app).get('/api/v1/companion/status').set(withSession());
    expect(res.status).toBe(200);
  });

  it('GET /status → 200 with 127.0.0.1 Origin', async () => {
    companionClient.getStatus.mockResolvedValue({ available: true });
    const res = await request(app)
      .get('/api/v1/companion/status')
      .set(withSession())
      .set('Origin', 'http://127.0.0.1:3000');
    expect(res.status).toBe(200);
  });
});

// ── GET /status ───────────────────────────────────────────────────────────────

describe('GET /api/v1/companion/status', () => {
  it('returns 200 with available:true when companion is idle', async () => {
    companionClient.getStatus.mockResolvedValue({ available: true });
    const res = await request(app)
      .get('/api/v1/companion/status')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(true);
  });

  it('returns 200 with available:false and jobId when a job is running', async () => {
    companionClient.getStatus.mockResolvedValue({ available: false, jobId: 'abc-123' });
    const res = await request(app)
      .get('/api/v1/companion/status')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(false);
    expect(res.body.jobId).toBe('abc-123');
  });

  it('returns 503 when companion is unavailable', async () => {
    companionClient.getStatus.mockRejectedValue(new companionClient.CompanionUnavailableError());
    const res = await request(app)
      .get('/api/v1/companion/status')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('COMPANION_UNAVAILABLE');
  });

  it('returns 503 when companion is not configured', async () => {
    companionClient.getStatus.mockRejectedValue(new companionClient.CompanionNotConfiguredError());
    const res = await request(app)
      .get('/api/v1/companion/status')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('NOT_CONFIGURED');
  });
});

// ── POST /run ─────────────────────────────────────────────────────────────────

describe('POST /api/v1/companion/run', () => {
  it('returns 202 with jobId on success', async () => {
    companionClient.startRun.mockResolvedValue({ type: 'ok', jobId: 'job-xyz' });
    const res = await request(app)
      .post('/api/v1/companion/run')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(202);
    expect(res.body.jobId).toBe('job-xyz');
  });

  it('returns 409 when a run is already in progress', async () => {
    companionClient.startRun.mockResolvedValue({ type: 'conflict', jobId: 'existing-job' });
    const res = await request(app)
      .post('/api/v1/companion/run')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('run_in_progress');
    expect(res.body.jobId).toBe('existing-job');
  });

  it('returns 503 when companion is unavailable', async () => {
    companionClient.startRun.mockRejectedValue(new companionClient.CompanionUnavailableError());
    const res = await request(app)
      .post('/api/v1/companion/run')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('COMPANION_UNAVAILABLE');
  });
});

// ── DELETE /run/:jobId ────────────────────────────────────────────────────────

describe('DELETE /api/v1/companion/run/:jobId', () => {
  it('returns 204 when job is successfully cancelled', async () => {
    companionClient.cancelRun.mockResolvedValue('cancelled');
    const res = await request(app)
      .delete('/api/v1/companion/run/some-job')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(204);
  });

  it('returns 404 when job is not found', async () => {
    companionClient.cancelRun.mockResolvedValue('not_found');
    const res = await request(app)
      .delete('/api/v1/companion/run/unknown-job')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('returns 409 when job is not running', async () => {
    companionClient.cancelRun.mockResolvedValue('not_running');
    const res = await request(app)
      .delete('/api/v1/companion/run/completed-job')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_RUNNING');
  });

  it('returns 503 when companion is unavailable', async () => {
    companionClient.cancelRun.mockRejectedValue(new companionClient.CompanionUnavailableError());
    const res = await request(app)
      .delete('/api/v1/companion/run/some-job')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(503);
  });

  it('passes the correct jobId to cancelRun', async () => {
    companionClient.cancelRun.mockResolvedValue('cancelled');
    await request(app)
      .delete('/api/v1/companion/run/specific-job-id-123')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(companionClient.cancelRun).toHaveBeenCalledWith('specific-job-id-123');
  });
});

// ── GET /events/:jobId (SSE proxy) ────────────────────────────────────────────

describe('GET /api/v1/companion/events/:jobId', () => {
  it('calls proxyEvents with jobId and Last-Event-ID when present', async () => {
    companionClient.proxyEvents.mockImplementation(
      (_jobId: string, _lastEventId: string | undefined, res: import('express').Response) => {
        res.status(200).set('Content-Type', 'text/event-stream').end('data: {}\n\n');
      },
    );
    const res = await request(app)
      .get('/api/v1/companion/events/test-job')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN)
      .set('Last-Event-ID', '42');
    expect(res.status).toBe(200);
    expect(companionClient.proxyEvents).toHaveBeenCalledWith('test-job', '42', expect.anything());
  });

  it('calls proxyEvents with undefined lastEventId when header is absent', async () => {
    companionClient.proxyEvents.mockImplementation(
      (_jobId: string, _lastEventId: string | undefined, res: import('express').Response) => {
        res.status(200).set('Content-Type', 'text/event-stream').end('data: {}\n\n');
      },
    );
    await request(app)
      .get('/api/v1/companion/events/test-job')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(companionClient.proxyEvents).toHaveBeenCalledWith('test-job', undefined, expect.anything());
  });

  it('returns 503 when proxyEvents throws CompanionNotConfiguredError', async () => {
    companionClient.proxyEvents.mockImplementation(() => {
      throw new companionClient.CompanionNotConfiguredError();
    });
    const res = await request(app)
      .get('/api/v1/companion/events/test-job')
      .set(withSession())
      .set('Origin', LOCALHOST_ORIGIN);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('NOT_CONFIGURED');
  });
});
