import express, { Request, Response, NextFunction } from 'express';
import { timingSafeEqual } from 'crypto';
import { discoverBinary } from './discovery';
import { getActiveJobId, getJob, jobEmitter, _resetForTests } from './jobs';
import { startRun, cancelRun, type SyncEnv } from './runner';

// ── Startup validation ────────────────────────────────────────────────────────

function validateStartup(): { binaryPath: string; secret: Buffer } {
  const secretStr = process.env.COMPANION_SECRET;
  if (!secretStr) {
    process.stderr.write(
      '[companion] COMPANION_SECRET environment variable is required.\n' +
      '  Generate one and set it in your environment:\n' +
      '    export COMPANION_SECRET=$(openssl rand -hex 32)\n'
    );
    process.exit(1);
  }

  let binaryPath: string;
  try {
    const result = discoverBinary();
    binaryPath = result.binaryPath;
    process.stdout.write(`[companion] sscope binary: ${binaryPath} (via ${result.resolvedBy})\n`);
  } catch (err) {
    process.stderr.write(`[companion] ${(err as Error).message}\n`);
    process.exit(1);
  }

  return { binaryPath, secret: Buffer.from(secretStr) };
}

// ── Auth middleware ───────────────────────────────────────────────────────────

function makeAuthMiddleware(secret: Buffer) {
  return function auth(req: Request, res: Response, next: NextFunction): void {
    if (req.path === '/health') { next(); return; }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authorization: Bearer <secret> header required' });
      return;
    }

    const tokenBuf = Buffer.from(authHeader.slice(7));
    // Use constant-time comparison. If lengths differ, still run comparison on
    // token against itself to avoid a timing channel on the length check.
    let match = false;
    if (tokenBuf.length === secret.length) {
      match = timingSafeEqual(tokenBuf, secret);
    } else {
      timingSafeEqual(tokenBuf, tokenBuf);
    }

    if (!match) {
      res.status(401).json({ error: 'Invalid companion secret' });
      return;
    }
    next();
  };
}

// ── App factory (separated for testability) ───────────────────────────────────

export function createApp(binaryPath: string, secret: Buffer): express.Application {
  const app = express();
  app.use(express.json());
  app.use(makeAuthMiddleware(secret));

  // Private Network Access: allow future browser-to-companion connections.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    next();
  });

  // GET /health — no auth (checked before middleware exits for /health)
  app.get('/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // GET /status
  app.get('/status', (_req: Request, res: Response) => {
    const activeId = getActiveJobId();
    if (!activeId) {
      res.json({ available: true });
      return;
    }
    const job = getJob(activeId);
    res.json({ available: false, jobId: activeId, status: job?.status ?? 'running' });
  });

  // POST /run
  app.post('/run', (req: Request, res: Response) => {
    const dbPath = process.env.SSCOPE_DB_PATH;

    // Sync credentials are read from the Companion's own environment.
    // Both must be non-empty; a partial configuration is treated as absent
    // (local-only mode) rather than attempting a sync that will 401.
    const syncServerUrl = process.env.SSCOPE_SERVER_URL ?? '';
    const syncApiKey    = process.env.SSCOPE_API_KEY    ?? '';
    const syncEnv: SyncEnv | undefined =
      syncServerUrl && syncApiKey
        ? { serverUrl: syncServerUrl, apiKey: syncApiKey }
        : undefined;

    const result = startRun(binaryPath, dbPath, syncEnv);

    if ('code' in result) {
      res.status(409).json({
        error: 'run_in_progress',
        jobId: result.activeJobId,
      });
      return;
    }
    res.status(202).json({ jobId: result.jobId });
  });

  // GET /events/:jobId — SSE stream
  app.get('/events/:jobId', (req: Request, res: Response) => {
    const { jobId } = req.params;
    const job = getJob(jobId);

    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    const lastIdHeader = req.headers['last-event-id'];
    const lastId = lastIdHeader ? parseInt(lastIdHeader as string, 10) : 0;

    const send = (ev: { id: number; type: string; data: Record<string, unknown> }): void => {
      res.write(`event: ${ev.type}\nid: ${ev.id}\ndata: ${JSON.stringify(ev.data)}\n\n`);
    };

    // Replay ring buffer from after last seen id
    for (const ev of job.events) {
      if (ev.id > lastId) send(ev);
    }

    // If job is already complete, close immediately after replay
    if (job.status !== 'running') {
      res.end();
      return;
    }

    // Keep alive ping every 15 seconds
    const pingTimer = setInterval(() => {
      res.write(': ping\n\n');
    }, 15_000);

    const onEvent = (ev: { id: number; type: string; data: Record<string, unknown> }): void => {
      send(ev);
    };

    const onComplete = (): void => {
      clearInterval(pingTimer);
      jobEmitter.off(`event:${jobId}`, onEvent);
      res.end();
    };

    jobEmitter.on(`event:${jobId}`, onEvent);
    jobEmitter.once(`complete:${jobId}`, onComplete);

    req.on('close', () => {
      clearInterval(pingTimer);
      jobEmitter.off(`event:${jobId}`, onEvent);
      jobEmitter.off(`complete:${jobId}`, onComplete);
    });
  });

  // DELETE /run/:jobId — explicit cancellation
  app.delete('/run/:jobId', (req: Request, res: Response) => {
    const { jobId } = req.params;
    const job = getJob(jobId);

    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    if (job.status !== 'running') {
      res.status(409).json({ error: 'Job is not running', status: job.status });
      return;
    }

    cancelRun(jobId);
    res.status(204).end();
  });

  return app;
}

// ── Entry point ───────────────────────────────────────────────────────────────

if (require.main === module) {
  const { binaryPath, secret } = validateStartup();
  const app = createApp(binaryPath, secret);
  const PORT = parseInt(process.env.COMPANION_PORT ?? '2727', 10);

  app.listen(PORT, '127.0.0.1', () => {
    process.stdout.write(`[companion] Listening on 127.0.0.1:${PORT}\n`);
  });
}

export { _resetForTests };
