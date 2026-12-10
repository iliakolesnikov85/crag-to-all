import { CLIENT_ERROR_MAX_BODY_BYTES, type ClientErrorReport } from '@crag-to-all/shared-crag';
import express, { Router, type Request, type RequestHandler } from 'express';
import { currentRequestContext, logError, type LogFields } from '../../log/logger';
import type { AuthCaller, IdTokenVerifier } from '../../types';
import { asyncHandler, HttpError } from '../errors';
import { readOptionalCaller } from '../middleware';
import { parseClientErrorReport } from '../validate';

/** The Error Reporting service name for frontend errors. */
const CLIENT_SERVICE = 'crag-explorer';
/**
 * Per instance, and App Hosting runs at most two. Reports past these get 429,
 * and the client keeps them for later.
 */
const DEFAULT_LIMITS: ClientErrorLimits = { perClient: 30, global: 120, windowMs: 60_000 };
/**
 * App Hosting's front end puts the browser's address here. Not documented, but
 * confirmed by Firebase support.
 */
const CLIENT_IP_HEADER = 'x-fah-client-ip';
/**
 * Chrome and Edge stacks, which Error Reporting parses, have frame lines that
 * start with `at`. Spaces and tabs only, never `\s`: it matches `\n` too, and a
 * stack of thousands of newlines would then take a quadratic time to test.
 */
const V8_STACK_FRAME = /\n[ \t]+at\s/;
/** The `:line:column` that ends a Firefox or Safari frame. */
const FRAME_POSITION = /:(\d+):(\d+)$/;
/** A longer line is not a frame. Caps the work one report can cost. */
const MAX_FRAME_LINE = 1000;
/** A build's commit, or `dev`. Anything else would add a made-up version to Error Reporting. */
const RELEASE_PATTERN = /^(?:[0-9a-f]{7,40}|dev)$/;

interface ReportLocation {
  filePath: string;
  lineNumber: number;
  functionName: string;
}

/**
 * Never `X-Forwarded-For`: the sender writes its first hops, so a new value
 * each time would skip the per-client limit, and the proxy hops at its end
 * change without notice.
 */
function clientKey(req: Request): string {
  return req.get(CLIENT_IP_HEADER)?.trim() || req.socket.remoteAddress || 'unknown';
}

/** A fixed window per instance. The map holds at most `global` keys. */
function rateLimit(limits: ClientErrorLimits, now: () => number): RequestHandler {
  let windowStart = Number.NEGATIVE_INFINITY;
  let total = 0;
  const counts = new Map<string, number>();
  return (req, res, next) => {
    const time = now();
    if (time - windowStart >= limits.windowMs) {
      windowStart = time;
      total = 0;
      counts.clear();
    }
    const key = clientKey(req);
    const count = counts.get(key) ?? 0;
    if (total >= limits.global || count >= limits.perClient) {
      const retryAfter = Math.max(1, Math.ceil((windowStart + limits.windowMs - time) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      next(new HttpError(429, { error: 'rate_limited', message: 'Too many error reports' }));
      return;
    }
    counts.set(key, count + 1);
    total += 1;
    next();
  };
}

/**
 * A Firefox or Safari frame: `functionName@url:line:column`, or the same
 * without `functionName@`. The name ends at the first `@`, since a URL can hold
 * one, as in `node_modules/@scope`. Text before that `@` that holds `://` is
 * the start of a URL, as in Safari's unnamed `http://host/@fs/...` frames.
 * Linear in the line's length, so a crafted line cannot stall the instance.
 */
function parseFrame(line: string): ReportLocation | undefined {
  const position = FRAME_POSITION.exec(line);
  if (!position) return undefined;
  const head = line.slice(0, position.index);
  const at = head.indexOf('@');
  const named = at >= 0 && at < head.length - 1 && !head.slice(0, at).includes('://');
  const filePath = named ? head.slice(at + 1) : head;
  if (!filePath) return undefined;
  return {
    filePath,
    lineNumber: Number(position[1]),
    functionName: (named ? head.slice(0, at) : '') || '<anonymous>',
  };
}

/** Error Reporting cannot parse a Firefox or Safari stack, so it gets the top frame as the location. */
function reportLocationOf(stack: string): ReportLocation | undefined {
  for (const line of stack.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length > MAX_FRAME_LINE) continue;
    const location = parseFrame(trimmed);
    if (location) return location;
  }
  return undefined;
}

function reportMessage(report: ClientErrorReport): string {
  const message = report.message || '(no message)';
  return report.name ? `${report.name}: ${message}` : message;
}

/** Replaces the logger's `serviceContext` and `context`, so Error Reporting lists it under the explorer. */
function reportFields(
  report: ClientErrorReport,
  caller: AuthCaller | null,
  userAgent: string | undefined,
): LogFields {
  const { stack } = report;
  const parsable = stack !== undefined && V8_STACK_FRAME.test(stack);
  const location = stack !== undefined && !parsable ? reportLocationOf(stack) : undefined;
  const httpRequest = {
    ...(report.path ? { url: report.path } : {}),
    ...(userAgent ? { userAgent } : {}),
  };
  const { release } = report;
  const version = release !== undefined && RELEASE_PATTERN.test(release) ? release : 'unknown';
  return {
    serviceContext: { service: CLIENT_SERVICE, version },
    context: {
      ...(caller ? { user: caller.uid } : {}),
      httpRequest,
      ...(location ? { reportLocation: location } : {}),
    },
    ...(parsable ? { stack_trace: stack } : {}),
    ...(stack !== undefined && !parsable ? { clientStack: stack } : {}),
    ...(report.componentStack ? { componentStack: report.componentStack } : {}),
    kind: report.kind,
    ...(report.cragId ? { cragId: report.cragId } : {}),
    ...(report.online !== undefined ? { online: report.online } : {}),
    ...(report.standalone !== undefined ? { standalone: report.standalone } : {}),
    ...(report.requestId ? { clientRequestId: report.requestId } : {}),
    ...(report.occurredAt ? { occurredAt: report.occurredAt } : {}),
    ...(report.context ? { clientContext: report.context } : {}),
  };
}

export interface ClientErrorLimits {
  /** Reports per window from one address. */
  perClient: number;
  /** Reports per window from everyone. */
  global: number;
  windowMs: number;
}

export interface ClientErrorRouteOptions {
  limits?: Partial<ClientErrorLimits>;
  now?: () => number;
}

/**
 * `POST /api/client-errors`: one frontend error, written as an ERROR log line
 * that Error Reporting lists under `crag-explorer`. Anyone may report. A valid
 * token adds the uid, and a missing or bad one is never a 401. Mount it before
 * the app-wide JSON parser: it has its own, smaller one.
 */
export function clientErrorRoutes(
  auth: IdTokenVerifier | undefined,
  options: ClientErrorRouteOptions = {},
): Router {
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const router = Router();

  router.post(
    '/api/client-errors',
    (_req, res, next) => {
      // A report changes nothing, so it needs no audit entry.
      res.locals.auditExempt = true;
      next();
    },
    rateLimit(limits, options.now ?? Date.now),
    // text/plain too, which a beacon sends without a CORS preflight.
    express.json({ limit: CLIENT_ERROR_MAX_BODY_BYTES, type: ['application/json', 'text/plain'] }),
    asyncHandler(async (req, res) => {
      const report = parseClientErrorReport(req.body);
      const caller = await readOptionalCaller(auth, req.get('authorization'));
      const context = currentRequestContext();
      if (context && caller) context.uid = caller.uid;
      logError(reportMessage(report), reportFields(report, caller, req.get('user-agent')));
      res.status(204).send();
    }),
  );

  return router;
}
