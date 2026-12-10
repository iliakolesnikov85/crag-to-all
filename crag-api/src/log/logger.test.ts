import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  currentRequestContext,
  logError,
  logInfo,
  logWarn,
  runWithRequestContext,
  setLogSink,
  structuredLogEntry,
  type LogRecord,
} from './logger';

const ENV = { FIREBASE_PROJECT_ID: 'crag-to-all', K_REVISION: 'crag-api-00042' };
const CONTEXT = { requestId: 'req-1', traceId: 'a'.repeat(32), uid: 'user-1' };

describe('structuredLogEntry', () => {
  it('adds the Error Reporting fields to an ERROR line', () => {
    const error = new TypeError('boom');
    const entry = structuredLogEntry(
      { severity: 'ERROR', message: 'Failed', fields: { cragId: 'roshka' }, error, context: CONTEXT },
      ENV,
    );
    expect(entry).toMatchObject({
      severity: 'ERROR',
      message: 'Failed',
      cragId: 'roshka',
      requestId: 'req-1',
      uid: 'user-1',
      'logging.googleapis.com/trace': `projects/crag-to-all/traces/${'a'.repeat(32)}`,
      '@type': 'type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent',
      serviceContext: { service: 'crag-api', version: 'crag-api-00042' },
      context: { user: 'user-1' },
      error: { name: 'TypeError', message: 'boom' },
    });
    expect(entry.stack_trace).toBe(error.stack);
  });

  it('keeps Error Reporting fields and stacks off other lines', () => {
    const entry = structuredLogEntry(
      { severity: 'WARNING', message: 'Odd', fields: {}, error: new Error('x'), context: CONTEXT },
      ENV,
    );
    expect(entry).not.toHaveProperty('@type');
    expect(entry).not.toHaveProperty('stack_trace');
    expect(entry).not.toHaveProperty('serviceContext');
    expect(entry.error).toEqual({ name: 'Error', message: 'x' });
  });

  it('lets fields replace serviceContext and context, but never severity or message', () => {
    const entry = structuredLogEntry(
      {
        severity: 'ERROR',
        message: 'Client failed',
        fields: {
          serviceContext: { service: 'crag-explorer', version: 'abc' },
          context: { httpRequest: { url: '/crag/roshka' } },
          severity: 'INFO',
          message: 'ignored',
        },
      },
      ENV,
    );
    expect(entry.serviceContext).toEqual({ service: 'crag-explorer', version: 'abc' });
    expect(entry.context).toEqual({ httpRequest: { url: '/crag/roshka' } });
    expect(entry.severity).toBe('ERROR');
    expect(entry.message).toBe('Client failed');
  });

  it('describes the cause of a wrapped error', () => {
    const duplicate = Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    const error = Object.assign(new Error('Sector names must be unique'), { cause: duplicate });
    const entry = structuredLogEntry({ severity: 'ERROR', message: 'Stopping', fields: {}, error }, ENV);
    expect(entry.error).toEqual({
      name: 'Error',
      message: 'Sector names must be unique',
      cause: { name: 'Error', message: 'E11000 duplicate key error', code: 11000 },
    });
  });

  it('leaves the trace out without a project, and describes a thrown non-Error', () => {
    const entry = structuredLogEntry(
      { severity: 'ERROR', message: 'Failed', fields: {}, error: { reason: 'odd' }, context: CONTEXT },
      {},
    );
    expect(entry).not.toHaveProperty('logging.googleapis.com/trace');
    expect(entry.serviceContext).toEqual({ service: 'crag-api' });
    expect(entry.error).toEqual({ message: "{ reason: 'odd' }" });
  });
});

describe('log functions', () => {
  afterEach(() => {
    setLogSink(null);
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('send records with the current request context to the sink', () => {
    const records: LogRecord[] = [];
    setLogSink((record) => records.push(record));

    logInfo('outside');
    runWithRequestContext({ requestId: 'req-2' }, () => {
      currentRequestContext()!.uid = 'user-2';
      logWarn('inside', { step: 1 });
    });

    expect(records).toEqual([
      { severity: 'INFO', message: 'outside', fields: {} },
      {
        severity: 'WARNING',
        message: 'inside',
        fields: { step: 1 },
        context: { requestId: 'req-2', uid: 'user-2' },
      },
    ]);
  });

  it('write one JSON line per record when LOG_FORMAT is json', () => {
    vi.stubEnv('LOG_FORMAT', 'json');
    vi.stubEnv('LOG_LEVEL', 'info');
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

    logInfo('Started', { port: 8080 });
    logError('Failed', {}, new Error('boom'));

    expect(stdout).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(stdout.mock.calls[0]![0]))).toEqual({
      port: 8080, severity: 'INFO', message: 'Started',
    });
    expect(stderr).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(stderr.mock.calls[0]![0]))).toMatchObject({
      severity: 'ERROR', message: 'Failed', error: { message: 'boom' },
    });
  });

  it('write readable text otherwise, and skip records below LOG_LEVEL', () => {
    vi.stubEnv('LOG_FORMAT', '');
    vi.stubEnv('K_SERVICE', '');
    vi.stubEnv('LOG_LEVEL', 'warning');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    logInfo('Quiet');
    runWithRequestContext({ requestId: '0123456789abcdef' }, () => logWarn('Loud', { step: 2 }));

    expect(log).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('[01234567] Loud', { step: 2 });
  });

  it('never throw when the sink fails', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    setLogSink(() => {
      throw new Error('sink down');
    });
    expect(() => logError('Failed')).not.toThrow();
    expect(consoleError).toHaveBeenCalled();
  });
});
