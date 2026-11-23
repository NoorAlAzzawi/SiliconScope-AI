import { Router, Request, Response, NextFunction } from 'express';
import { requireDashboardAuth } from '../middleware/auth';
import {
  getStatus,
  startRun,
  cancelRun,
  proxyEvents,
  CompanionNotConfiguredError,
  CompanionUnavailableError,
} from '../companion-client';

export const companionRouter = Router();

// ── Origin check ──────────────────────────────────────────────────────────────
// Defense-in-depth against CSRF. SameSite=Strict already prevents the cookie
// from being sent cross-site, but we validate Origin on state-changing requests
// and accept only localhost/127.0.0.1 origins (the companion is loopback-only).
function requireLocalhostOrigin(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;

  // Allow absent Origin for GET (e.g. direct EventSource connections).
  if (!origin) {
    if (req.method !== 'GET') {
      res.status(403).json({ error: { code: 'ORIGIN_REQUIRED', message: 'Origin header is required for state-changing requests.' } });
      return;
    }
    next();
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    res.status(403).json({ error: { code: 'INVALID_ORIGIN', message: 'Origin header is not a valid URL.' } });
    return;
  }

  if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
    res.status(403).json({ error: { code: 'FORBIDDEN_ORIGIN', message: 'Origin not permitted.' } });
    return;
  }

  next();
}

function errorResponse(res: Response, err: unknown): void {
  if (err instanceof CompanionNotConfiguredError) {
    res.status(503).json({ error: { code: 'NOT_CONFIGURED', message: 'Local Companion is not configured on this server.' } });
    return;
  }
  if (err instanceof CompanionUnavailableError) {
    res.status(503).json({ error: { code: 'COMPANION_UNAVAILABLE', message: 'Local Companion is not running.' } });
    return;
  }
  res.status(503).json({ error: { code: 'COMPANION_ERROR', message: 'Unexpected error communicating with Local Companion.' } });
}

// All companion proxy routes require a valid dashboard session and a localhost Origin.
companionRouter.use(requireDashboardAuth);
companionRouter.use(requireLocalhostOrigin);

// GET /api/v1/companion/status
companionRouter.get('/status', async (_req: Request, res: Response): Promise<void> => {
  try {
    const status = await getStatus();
    res.json(status);
  } catch (err) {
    errorResponse(res, err);
  }
});

// POST /api/v1/companion/run
companionRouter.post('/run', async (_req: Request, res: Response): Promise<void> => {
  try {
    const result = await startRun();
    if (result.type === 'conflict') {
      res.status(409).json({ error: 'run_in_progress', jobId: result.jobId });
      return;
    }
    res.status(202).json({ jobId: result.jobId });
  } catch (err) {
    errorResponse(res, err);
  }
});

// GET /api/v1/companion/events/:jobId  (SSE)
companionRouter.get('/events/:jobId', (req: Request, res: Response): void => {
  try {
    const lastEventId = req.headers['last-event-id'] as string | undefined;
    proxyEvents(req.params.jobId, lastEventId, res);
  } catch (err) {
    errorResponse(res, err);
  }
});

// DELETE /api/v1/companion/run/:jobId
companionRouter.delete('/run/:jobId', async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await cancelRun(req.params.jobId);
    if (result === 'cancelled') {
      res.status(204).end();
      return;
    }
    if (result === 'not_found') {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
      return;
    }
    res.status(409).json({ error: { code: 'NOT_RUNNING', message: 'Job is not running.' } });
  } catch (err) {
    errorResponse(res, err);
  }
});
