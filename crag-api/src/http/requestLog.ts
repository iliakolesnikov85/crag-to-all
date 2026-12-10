import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import { logInfo, logWarn, runWithRequestContext, type RequestContext } from '../log/logger';

const MUTATING_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const TRACE_ID = /^[0-9a-f]{32}$/i;
const CRAG_PATH = /^\/api\/crags\/([^/?#]+)/;

/** `X-Cloud-Trace-Context` is `TRACE_ID/SPAN_ID;o=OPTIONS`. */
function readTraceId(header: string | undefined): string | undefined {
  const traceId = header?.split('/')[0]?.trim();
  return traceId && TRACE_ID.test(traceId) ? traceId : undefined;
}

/**
 * The matched route pattern. With no match, as for a 404 or a body the parser
 * rejects, the whole path without its query. Query values never reach the log.
 * Read from `originalUrl`: a mounted handler that does not call next() leaves
 * `req.path` without its mount prefix.
 */
function routeLabel(req: Request): string {
  const pattern: unknown = req.route?.path;
  if (typeof pattern === 'string') return pattern;
  return req.originalUrl.split('?', 1)[0] ?? '';
}

/** Read from the URL: route params are reset once a handler passes an error on. */
function cragIdOf(req: Request): string | undefined {
  const encoded = CRAG_PATH.exec(req.originalUrl)?.[1];
  if (!encoded) return undefined;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return encoded;
  }
}

function logRequest(req: Request, res: Response, startedAt: number): void {
  const finished = res.writableFinished;
  const route = routeLabel(req);
  const status = res.statusCode;
  const durationMs = Math.round(performance.now() - startedAt);
  const errorCode = res.locals.errorCode;
  const cragId = cragIdOf(req);
  // `statusCode` is 200 until a response goes out, so an aborted request has no status.
  const fields = {
    method: req.method,
    route,
    ...(finished ? { status } : {}),
    durationMs,
    ...(cragId ? { cragId } : {}),
    ...(errorCode ? { errorCode } : {}),
    ...(finished ? {} : { aborted: true }),
  };
  const message = [
    req.method,
    route,
    finished ? String(status) : 'aborted',
    ...(errorCode ? [errorCode] : []),
    `${durationMs}ms`,
  ].join(' ');
  if (status >= 400 || !finished) logWarn(message, fields);
  else logInfo(message, fields);

  const saved = finished && status >= 200 && status < 300;
  if (saved && MUTATING_METHODS.has(req.method)
    && !res.locals.auditRecorded && !res.locals.auditExempt) {
    logWarn('A change was saved without an audit entry', { method: req.method, route });
  }
}

export const REQUEST_ID_HEADER = 'X-Request-Id';

/**
 * Mount first. Gives each request an id, returned in `X-Request-Id`, and runs
 * the request inside a log context, so every line it logs carries the id. Logs
 * one line when the response is done or the client goes away.
 */
export function requestLog(): RequestHandler {
  return (req, res, next) => {
    const context: RequestContext = {
      requestId: randomUUID(),
      traceId: readTraceId(req.get('x-cloud-trace-context')),
    };
    const startedAt = performance.now();
    res.setHeader(REQUEST_ID_HEADER, context.requestId);
    // Node emits `close` once per response: after `finish`, or when the client goes away.
    res.once('close', () => runWithRequestContext(context, () => logRequest(req, res, startedAt)));
    runWithRequestContext(context, next);
  };
}
