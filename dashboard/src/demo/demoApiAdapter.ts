import { AxiosError, type InternalAxiosRequestConfig, type AxiosResponse } from 'axios';
import client from '../api/client';
import {
  DEMO_RUN_LIST,
  DEMO_RUN_BASELINE,
  DEMO_RUN_CANDIDATE,
  DEMO_COMPARISON,
  DEMO_SESSION_A_ID,
  DEMO_SESSION_B_ID,
  DEMO_COMPARISON_ID,
  DEMO_MT_RUN_BASELINE,
  DEMO_MT_RUN_CANDIDATE,
  DEMO_MT_COMPARISON,
  DEMO_MT_SESSION_A_ID,
  DEMO_MT_SESSION_B_ID,
  DEMO_MT_COMPARISON_ID,
} from './fixtures';

function makeResponse(data: unknown, config: InternalAxiosRequestConfig): Promise<AxiosResponse> {
  return Promise.resolve({
    data,
    status: 200,
    statusText: 'OK',
    headers: {} as AxiosResponse['headers'],
    config,
    request: {},
  });
}

// Returns a rejected AxiosError with an HTTP-like response so ComparePage's
// existing error-handling (status 400 / 422 checks) renders a human-readable
// error without reaching a real backend.
function makeErrorResponse(
  status: number,
  code: string,
  message: string,
  config: InternalAxiosRequestConfig,
): Promise<AxiosResponse> {
  const data = { error: { code, message } };
  const response: AxiosResponse = {
    data,
    status,
    statusText: status === 400 ? 'Bad Request' : 'Unprocessable Entity',
    headers: {} as AxiosResponse['headers'],
    config,
    request: {},
  };
  return Promise.reject(new AxiosError(message, 'ERR_BAD_REQUEST', config, {}, response));
}

// Replaces the axios network adapter for all requests on the shared client.
// Any URL not explicitly handled below throws immediately — no fallthrough to
// the real network adapter. This guarantees the demo never contacts a backend.
client.defaults.adapter = function demoAdapter(config: InternalAxiosRequestConfig): Promise<AxiosResponse> {
  const method = (config.method ?? 'GET').toUpperCase();
  const url = config.url ?? '';

  // ── Run list and detail ────────────────────────────────────────────────────
  if (method === 'GET'  && url === '/api/v1/runs')                                    return makeResponse(DEMO_RUN_LIST, config);
  if (method === 'GET'  && url === `/api/v1/runs/${DEMO_SESSION_A_ID}`)               return makeResponse(DEMO_RUN_BASELINE, config);
  if (method === 'GET'  && url === `/api/v1/runs/${DEMO_SESSION_B_ID}`)               return makeResponse(DEMO_RUN_CANDIDATE, config);
  if (method === 'GET'  && url === `/api/v1/runs/${DEMO_MT_SESSION_A_ID}`)            return makeResponse(DEMO_MT_RUN_BASELINE, config);
  if (method === 'GET'  && url === `/api/v1/runs/${DEMO_MT_SESSION_B_ID}`)            return makeResponse(DEMO_MT_RUN_CANDIDATE, config);

  // ── Comparison retrieval ───────────────────────────────────────────────────
  if (method === 'GET'  && url === `/api/v1/comparisons/${DEMO_COMPARISON_ID}`)       return makeResponse(DEMO_COMPARISON, config);
  if (method === 'GET'  && url === `/api/v1/comparisons/${DEMO_MT_COMPARISON_ID}`)    return makeResponse(DEMO_MT_COMPARISON, config);

  // ── Comparison creation — exact ordered-pair validation ───────────────────
  //
  // Rules enforced here:
  //   • The original synthetic pair  (A=baseline, B=candidate)  returns DEMO_COMPARISON.
  //   • The Matrix Traversal pair    (A=row-major, B=col-major)  returns DEMO_MT_COMPARISON.
  //   • Reversed pairs, mixed-scenario pairs, unknown IDs, identical IDs, missing
  //     fields, and malformed bodies all fail closed with an appropriate error.
  //   • No fallthrough to a real backend — the guard above already blocks that.
  if (method === 'POST' && url === '/api/v1/comparisons') {
    // Parse body — axios serialises it as a JSON string in config.data.
    let body: { session_a_id?: unknown; session_b_id?: unknown } = {};
    try {
      body = JSON.parse((config.data as string | undefined) ?? '{}') as typeof body;
    } catch {
      return makeErrorResponse(400, 'INVALID_REQUEST', 'Demo mode: malformed request body.', config);
    }

    const a = body.session_a_id;
    const b = body.session_b_id;

    // Missing or non-string IDs
    if (typeof a !== 'string' || typeof b !== 'string') {
      return makeErrorResponse(
        400,
        'INVALID_REQUEST',
        'Demo mode: session_a_id and session_b_id are required string values.',
        config,
      );
    }

    // Identical session IDs
    if (a === b) {
      return makeErrorResponse(
        422,
        'COMPARISON_INELIGIBLE',
        'Demo mode: session A and session B must be different sessions.',
        config,
      );
    }

    // Exact original synthetic pair (ordered: synthetic-baseline → synthetic-candidate)
    if (a === DEMO_SESSION_A_ID && b === DEMO_SESSION_B_ID) {
      return makeResponse(DEMO_COMPARISON, config);
    }

    // Exact Matrix Traversal pair (ordered: row-major → column-major)
    if (a === DEMO_MT_SESSION_A_ID && b === DEMO_MT_SESSION_B_ID) {
      return makeResponse(DEMO_MT_COMPARISON, config);
    }

    // All other pairs: reversed, mixed-scenario, unknown IDs — fail closed.
    return makeErrorResponse(
      422,
      'COMPARISON_INELIGIBLE',
      'Demo mode: comparison is not available for the selected sessions. ' +
      'Use the provided "Compare" buttons on the home page to run a supported comparison.',
      config,
    );
  }

  return Promise.reject(
    new Error(`Demo mode: unhandled API request: ${method} ${url}`),
  );
};
