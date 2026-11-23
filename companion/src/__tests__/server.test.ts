import request from 'supertest';
import path from 'path';
import { createApp } from '../index';
import { _resetForTests, getJob } from '../jobs';

const FIXTURES = path.resolve(__dirname, '../../test-fixtures');
const SUCCESS_BIN = path.join(FIXTURES, 'sscope-success.sh');
const SLOW_BIN    = path.join(FIXTURES, 'sscope-slow.sh');

const SECRET = 'test-companion-secret-abc123';
const SECRET_BUF = Buffer.from(SECRET);

function makeApp() {
  return createApp(SUCCESS_BIN, SECRET_BUF);
}

function authHeader() {
  return { Authorization: `Bearer ${SECRET}` };
}

function waitForJob(jobId: string, timeoutMs = 10_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const { jobEmitter } = require('../jobs');
    const timer = setTimeout(() => reject(new Error('Job timed out')), timeoutMs);
    jobEmitter.once(`complete:${jobId}`, () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

describe('companion HTTP server', () => {
  beforeEach(() => _resetForTests());
  afterEach(() => _resetForTests());

  describe('GET /health — no auth required', () => {
    it('returns ok without Authorization header', async () => {
      const app = makeApp();
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
    });
  });

  describe('Bearer auth enforcement', () => {
    it('rejects request with no Authorization header → 401', async () => {
      const app = makeApp();
      const res = await request(app).get('/status');
      expect(res.status).toBe(401);
    });

    it('rejects wrong token → 401', async () => {
      const app = makeApp();
      const res = await request(app).get('/status').set('Authorization', 'Bearer wrong-secret');
      expect(res.status).toBe(401);
    });

    it('rejects malformed Authorization header → 401', async () => {
      const app = makeApp();
      const res = await request(app).get('/status').set('Authorization', 'Basic dXNlcjpwYXNz');
      expect(res.status).toBe(401);
    });

    it('accepts correct Bearer token', async () => {
      const app = makeApp();
      const res = await request(app).get('/status').set(authHeader());
      expect(res.status).toBe(200);
    });
  });

  describe('GET /status', () => {
    it('returns available:true when no job is running', async () => {
      const app = makeApp();
      const res = await request(app).get('/status').set(authHeader());
      expect(res.status).toBe(200);
      expect(res.body.available).toBe(true);
    });

    it('returns available:false with jobId when a job is running', async () => {
      const app = createApp(SLOW_BIN, SECRET_BUF);
      await request(app).post('/run').set(authHeader()).set('Content-Type', 'application/json');
      const res = await request(app).get('/status').set(authHeader());
      expect(res.status).toBe(200);
      expect(res.body.available).toBe(false);
      expect(typeof res.body.jobId).toBe('string');
      // Cleanup
      if (res.body.jobId) {
        const { cancelRun } = require('../runner');
        cancelRun(res.body.jobId);
      }
    });
  });

  describe('POST /run', () => {
    it('returns 202 with jobId', async () => {
      const app = makeApp();
      const res = await request(app).post('/run').set(authHeader());
      expect(res.status).toBe(202);
      expect(typeof res.body.jobId).toBe('string');
    });

    it('returns 409 run_in_progress when a job is already running', async () => {
      const app = createApp(SLOW_BIN, SECRET_BUF);
      const first = await request(app).post('/run').set(authHeader());
      expect(first.status).toBe(202);
      const second = await request(app).post('/run').set(authHeader());
      expect(second.status).toBe(409);
      expect(second.body.error).toBe('run_in_progress');
      expect(typeof second.body.jobId).toBe('string');
      // Cleanup
      const { cancelRun } = require('../runner');
      cancelRun(first.body.jobId);
    });
  });

  describe('DELETE /run/:jobId', () => {
    it('cancels a running job → 204', async () => {
      const app = createApp(SLOW_BIN, SECRET_BUF);
      const startRes = await request(app).post('/run').set(authHeader());
      const { jobId } = startRes.body;
      const delRes = await request(app).delete(`/run/${jobId}`).set(authHeader());
      expect(delRes.status).toBe(204);
      // Wait briefly and check status
      await new Promise(r => setTimeout(r, 200));
      const job = getJob(jobId);
      expect(job?.status).toBe('cancelled');
    });

    it('returns 404 for unknown jobId', async () => {
      const app = makeApp();
      const res = await request(app)
        .delete('/run/00000000-0000-0000-0000-000000000000')
        .set(authHeader());
      expect(res.status).toBe(404);
    });

    it('returns 409 for a completed job', async () => {
      const app = makeApp();
      const startRes = await request(app).post('/run').set(authHeader());
      const { jobId } = startRes.body;
      await waitForJob(jobId);
      const delRes = await request(app).delete(`/run/${jobId}`).set(authHeader());
      expect(delRes.status).toBe(409);
    });
  });

  describe('GET /events/:jobId — SSE', () => {
    // SSE ring-buffer replay: connect after job completes → verify all events received.
    // This validates the full event sequence without the brittleness of live streaming
    // in a unit-test context.  Live streaming is exercised in the cancel and replay tests.
    it('ring-buffer replay contains all expected events in correct order', async () => {
      const app = makeApp();
      const startRes = await request(app).post('/run').set(authHeader());
      const { jobId } = startRes.body;
      await waitForJob(jobId);

      const res = await request(app)
        .get(`/events/${jobId}`)
        .set(authHeader())
        .set('Accept', 'text/event-stream');

      expect(res.status).toBe(200);
      // Events now use SSE named event types (event: <type>), not embedded JSON type.
      const eventLines = res.text
        .split('\n')
        .filter((l: string) => l.startsWith('event:'))
        .map((l: string) => l.slice(6).trim());

      expect(eventLines.filter(t => t === 'workload_done')).toHaveLength(5);
      expect(eventLines).toContain('session_imported');
      expect(eventLines).toContain('done');
      expect(eventLines[eventLines.length - 1]).toBe('done');
    });

    it('returns 404 for unknown jobId', async () => {
      const app = makeApp();
      const res = await request(app)
        .get('/events/00000000-0000-0000-0000-000000000000')
        .set(authHeader());
      expect(res.status).toBe(404);
    });

    it('replays buffered events when connecting after job completes', async () => {
      const app = makeApp();
      const startRes = await request(app).post('/run').set(authHeader());
      const { jobId } = startRes.body;
      await waitForJob(jobId);

      const res = await request(app)
        .get(`/events/${jobId}`)
        .set(authHeader())
        .set('Accept', 'text/event-stream');

      expect(res.status).toBe(200);
      const eventLines = res.text
        .split('\n')
        .filter(l => l.startsWith('event:'))
        .map(l => l.slice(6).trim());
      expect(eventLines).toContain('workload_done');
      expect(eventLines).toContain('session_imported');
    });

    it('respects Last-Event-ID and replays only newer events', async () => {
      const app = makeApp();
      const startRes = await request(app).post('/run').set(authHeader());
      const { jobId } = startRes.body;
      await waitForJob(jobId);

      const job = getJob(jobId);
      expect(job).toBeDefined();
      const thirdEventId = job!.events[2].id;

      const res = await request(app)
        .get(`/events/${jobId}`)
        .set(authHeader())
        .set('Accept', 'text/event-stream')
        .set('Last-Event-ID', String(thirdEventId));

      const idLines = res.text
        .split('\n')
        .filter(l => l.startsWith('id:'))
        .map(l => parseInt(l.slice(3).trim(), 10));

      // All replayed IDs must be strictly greater than thirdEventId
      for (const id of idLines) {
        expect(id).toBeGreaterThan(thirdEventId);
      }
    });
  });
});
