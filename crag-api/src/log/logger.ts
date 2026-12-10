import { AsyncLocalStorage } from 'node:async_hooks';
import { inspect } from 'node:util';

const SERVICE_NAME = 'crag-api';
/**
 * With this `@type`, Error Reporting takes the line even without a stack trace
 * or `context.reportLocation`: it treats the line as if every required field
 * were set. See "Log a text message" in Google's "Format errors in logs".
 */
const REPORTED_ERROR_EVENT =
  'type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent';
const SEVERITY_RANK: Record<LogSeverity, number> = { INFO: 0, WARNING: 1, ERROR: 2 };
/** `LOG_LEVEL` values. Unknown values log everything. */
const LEVEL_RANK: Readonly<Record<string, number>> = {
  info: 0,
  warning: 1,
  warn: 1,
  error: 2,
  silent: 3,
};

const requestContext = new AsyncLocalStorage<RequestContext>();
let sink: LogSink = writeToConsole;

type LogSeverity = 'INFO' | 'WARNING' | 'ERROR';

/** JSON lines on Cloud Run, where `K_SERVICE` is set, or when `LOG_FORMAT=json`. */
function usesJsonOutput(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.K_SERVICE) || env.LOG_FORMAT === 'json';
}

function isLogged(severity: LogSeverity, env: NodeJS.ProcessEnv): boolean {
  const minimum = LEVEL_RANK[(env.LOG_LEVEL ?? '').trim().toLowerCase()] ?? 0;
  return SEVERITY_RANK[severity] >= minimum;
}

function errorCode(error: Error): string | number | undefined {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' || typeof code === 'number' ? code : undefined;
}

/**
 * Name, message, code, and the cause described the same way. The stack goes
 * in `stack_trace`, on ERROR lines only.
 */
function describeError(error: unknown, depth = 0): Record<string, unknown> {
  if (error instanceof Error) {
    const code = errorCode(error);
    const cause: unknown = (error as { cause?: unknown }).cause;
    return {
      name: error.name,
      message: error.message,
      ...(code !== undefined ? { code } : {}),
      ...(cause !== undefined && depth < 3 ? { cause: describeError(cause, depth + 1) } : {}),
    };
  }
  return {
    message: typeof error === 'string' ? error : inspect(error, { depth: 3, breakLength: Infinity }),
  };
}

function serializeEntry(entry: Record<string, unknown>): string {
  try {
    return JSON.stringify(entry);
  } catch (error) {
    return JSON.stringify({
      severity: entry.severity,
      message: entry.message,
      logFailure: `Could not serialize the log fields: ${String(error)}`,
    });
  }
}

/** Message and error. Fields too, except on INFO lines, whose message says enough. */
function writeText(record: LogRecord): void {
  const requestId = record.context?.requestId.slice(0, 8);
  const args: unknown[] = [requestId ? `[${requestId}] ${record.message}` : record.message];
  if (record.severity !== 'INFO' && Object.keys(record.fields).length > 0) args.push(record.fields);
  if (record.error !== undefined) args.push(record.error);
  if (record.severity === 'ERROR') console.error(...args);
  else if (record.severity === 'WARNING') console.warn(...args);
  else console.log(...args);
}

function writeToConsole(record: LogRecord): void {
  const env = process.env;
  if (!isLogged(record.severity, env)) return;
  if (!usesJsonOutput(env)) {
    writeText(record);
    return;
  }
  const line = serializeEntry(structuredLogEntry(record, env));
  if (record.severity === 'ERROR') process.stderr.write(`${line}\n`);
  else process.stdout.write(`${line}\n`);
}

function emit(
  severity: LogSeverity,
  message: string,
  fields: LogFields | undefined,
  error: unknown,
): void {
  try {
    const context = requestContext.getStore();
    sink({
      severity,
      message,
      fields: fields ?? {},
      ...(error !== undefined ? { error } : {}),
      ...(context ? { context } : {}),
    });
  } catch (failure) {
    console.error('Logging failed:', failure, message);
  }
}

/** Set for each request by the request-log middleware. */
export interface RequestContext {
  requestId: string;
  /** From `X-Cloud-Trace-Context`, so Logs Explorer groups a request's lines. */
  traceId?: string;
  /** Set once the request's ID token is verified. */
  uid?: string;
}

export type LogFields = Record<string, unknown>;

export interface LogRecord {
  severity: LogSeverity;
  message: string;
  fields: LogFields;
  error?: unknown;
  context?: RequestContext;
}

export type LogSink = (record: LogRecord) => void;

export function runWithRequestContext<T>(context: RequestContext, run: () => T): T {
  return requestContext.run(context, run);
}

/** The current request's context, or undefined outside a request. Its `uid` may be set. */
export function currentRequestContext(): RequestContext | undefined {
  return requestContext.getStore();
}

/**
 * The Cloud Logging JSON line for `record`. ERROR lines carry the fields that
 * Error Reporting reads. `fields` come last, so a caller can replace
 * `serviceContext`, `context`, or `stack_trace`, as client error reports do.
 */
export function structuredLogEntry(
  record: LogRecord,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, unknown> {
  const entry: Record<string, unknown> = {};
  const context = record.context;
  if (context) {
    entry.requestId = context.requestId;
    if (context.uid) entry.uid = context.uid;
    const project = env.FIREBASE_PROJECT_ID || env.GOOGLE_CLOUD_PROJECT;
    if (context.traceId && project) {
      entry['logging.googleapis.com/trace'] = `projects/${project}/traces/${context.traceId}`;
    }
  }
  if (record.error !== undefined) entry.error = describeError(record.error);
  if (record.severity === 'ERROR') {
    entry['@type'] = REPORTED_ERROR_EVENT;
    entry.serviceContext = {
      service: SERVICE_NAME,
      ...(env.K_REVISION ? { version: env.K_REVISION } : {}),
    };
    if (record.error instanceof Error && record.error.stack) {
      entry.stack_trace = record.error.stack;
    }
    if (context?.uid) entry.context = { user: context.uid };
  }
  return { ...entry, ...record.fields, severity: record.severity, message: record.message };
}

/** Replaces where records go. Tests pass a collector; null restores the console. */
export function setLogSink(next: LogSink | null): void {
  sink = next ?? writeToConsole;
}

export function logInfo(message: string, fields?: LogFields): void {
  emit('INFO', message, fields, undefined);
}

export function logWarn(message: string, fields?: LogFields, error?: unknown): void {
  emit('WARNING', message, fields, error);
}

/** Goes to Error Reporting, which emails on a new kind of error. */
export function logError(message: string, fields?: LogFields, error?: unknown): void {
  emit('ERROR', message, fields, error);
}
