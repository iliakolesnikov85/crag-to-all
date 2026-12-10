import { CLIENT_ERROR_MAX_STACK } from '@crag-to-all/shared-crag';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLogSink, type LogRecord } from '../../log/logger';
import { TEST_TOKEN, useApiServer } from '../../test/apiServer';
import { createApp } from '../app';

const CHROME_STACK = [
  "TypeError: Cannot read properties of undefined (reading 'routes')",
  '    at SectorPage (https://crag.example.com/assets/index-abc123.js:1:2345)',
  '    at renderWithHooks (https://crag.example.com/assets/vendor-def456.js:9:876)',
].join('\n');

const SAFARI_STACK = [
  'SectorPage@https://crag.example.com/assets/index-abc123.js:1:2345',
  'renderWithHooks@https://crag.example.com/assets/vendor-def456.js:9:876',
].join('\n');

const REPORT = {
  kind: 'react-uncaught',
  name: 'TypeError',
  message: "Cannot read properties of undefined (reading 'routes')",
  stack: CHROME_STACK,
  componentStack: '\n    at SectorPage\n    at AppShell',
  path: '/crag/roshka/sector/main-wall',
  cragId: 'roshka',
  release: '0123abcd',
  online: true,
  standalone: false,
  requestId: 'api-request-1',
  occurredAt: '2026-12-09T10:00:00.000Z',
  context: { step: 'render' },
};

describe('POST /api/client-errors', () => {
  const server = useApiServer();
  let records: LogRecord[];

  beforeEach(() => {
    records = [];
    setLogSink((record) => records.push(record));
  });

  afterEach(() => setLogSink(null));

  function errorLines(): LogRecord[] {
    return records.filter((record) => record.severity === 'ERROR');
  }

  it('logs a report as an explorer error for Error Reporting', async () => {
    const res = await request(server.app)
      .post('/api/client-errors')
      .set({ Authorization: `Bearer ${TEST_TOKEN}`, 'User-Agent': 'TestBrowser/1.0' })
      .send(REPORT);

    expect(res.status).toBe(204);
    expect(errorLines()).toEqual([{
      severity: 'ERROR',
      message: "TypeError: Cannot read properties of undefined (reading 'routes')",
      fields: {
        serviceContext: { service: 'crag-explorer', version: '0123abcd' },
        context: {
          user: 'test-user',
          httpRequest: { url: '/crag/roshka/sector/main-wall', userAgent: 'TestBrowser/1.0' },
        },
        stack_trace: CHROME_STACK,
        componentStack: '\n    at SectorPage\n    at AppShell',
        kind: 'react-uncaught',
        cragId: 'roshka',
        online: true,
        standalone: false,
        clientRequestId: 'api-request-1',
        occurredAt: '2026-12-09T10:00:00.000Z',
        clientContext: { step: 'render' },
      },
      context: { requestId: res.headers['x-request-id'], uid: 'test-user' },
    }]);
  });

  it('gives a Safari or Firefox stack a report location instead of stack_trace', async () => {
    await request(server.app)
      .post('/api/client-errors')
      .send({ kind: 'window-error', message: 'x is undefined', stack: SAFARI_STACK });

    const [line] = errorLines();
    expect(line!.fields).not.toHaveProperty('stack_trace');
    expect(line!.fields).toMatchObject({
      serviceContext: { service: 'crag-explorer', version: 'unknown' },
      clientStack: SAFARI_STACK,
      context: {
        httpRequest: {},
        reportLocation: {
          filePath: 'https://crag.example.com/assets/index-abc123.js',
          lineNumber: 1,
          functionName: 'SectorPage',
        },
      },
    });
    expect(line!.message).toBe('x is undefined');
  });

  it.each([
    [
      'an @ in the URL',
      'fn@http://localhost:5173/node_modules/.vite/deps/@tanstack_react-query.js?v=1:12:3',
      { filePath: 'http://localhost:5173/node_modules/.vite/deps/@tanstack_react-query.js?v=1', lineNumber: 12, functionName: 'fn' },
    ],
    [
      'no function name',
      'https://crag.example.com/assets/index-abc123.js:1:2345',
      { filePath: 'https://crag.example.com/assets/index-abc123.js', lineNumber: 1, functionName: '<anonymous>' },
    ],
    [
      'no function name and an @ in the URL',
      'http://localhost:3005/@fs/c:/src/App.tsx:10:5',
      { filePath: 'http://localhost:3005/@fs/c:/src/App.tsx', lineNumber: 10, functionName: '<anonymous>' },
    ],
    [
      'an empty function name',
      '@https://crag.example.com/assets/index-abc123.js:7:8',
      { filePath: 'https://crag.example.com/assets/index-abc123.js', lineNumber: 7, functionName: '<anonymous>' },
    ],
  ])('reads the location of a frame with %s', async (_name, stack, location) => {
    await request(server.app)
      .post('/api/client-errors')
      .send({ kind: 'window-error', message: 'x', stack: `not a frame\n${stack}` });

    const [line] = errorLines();
    expect((line!.fields.context as Record<string, unknown>).reportLocation).toEqual(location);
  });

  it('keeps a stack of only newlines and spaces as a client stack', async () => {
    const stack = '\n'.repeat(7700) + ' '.repeat(492);
    const res = await request(server.app)
      .post('/api/client-errors')
      .send({ kind: 'query', message: 'x', stack });

    expect(res.status).toBe(204);
    const [line] = errorLines();
    expect(line!.fields).not.toHaveProperty('stack_trace');
    expect(line!.fields.clientStack).toBe(stack);
  });

  it('skips a frame line too long to be real', async () => {
    const stack = '@'.repeat(6000) + ':1:'.repeat(730);
    const res = await request(server.app)
      .post('/api/client-errors')
      .send({ kind: 'window-error', message: 'x', stack });

    expect(res.status).toBe(204);
    const [line] = errorLines();
    expect(line!.fields.context).not.toHaveProperty('reportLocation');
    expect(line!.fields.clientStack).toBe(stack);
  });

  it.each([
    ['a full commit', 'e'.repeat(40), 'e'.repeat(40)],
    ['dev', 'dev', 'dev'],
    ['made-up text', 'release <script>', 'unknown'],
    ['an uppercase hash', 'ABCDEF12', 'unknown'],
  ])('lists a release of %s under the right version', async (_name, release, version) => {
    await request(server.app).post('/api/client-errors').send({ ...REPORT, release });
    const [line] = errorLines();
    expect(line!.fields.serviceContext).toEqual({ service: 'crag-explorer', version });
  });

  it.each([
    ['an unsupported charset', { 'Content-Type': 'text/plain; charset=bogus' }, 'charset_unsupported'],
    ['an unsupported encoding', { 'Content-Type': 'text/plain', 'Content-Encoding': 'bogus' }, 'encoding_unsupported'],
  ])('answers %s with 415 and logs no error', async (_name, headers, code) => {
    const res = await request(server.app)
      .post('/api/client-errors')
      .set(headers)
      .send(JSON.stringify(REPORT));

    expect(res.status).toBe(415);
    expect(res.body.error).toBe(code);
    expect(errorLines()).toEqual([]);
  });

  it('accepts anonymous reports and reports with a bad token', async () => {
    const anonymous = await request(server.app).post('/api/client-errors').send(REPORT);
    const badToken = await request(server.app)
      .post('/api/client-errors')
      .set({ Authorization: 'Bearer expired' })
      .send(REPORT);

    expect([anonymous.status, badToken.status]).toEqual([204, 204]);
    for (const line of errorLines()) {
      expect(line.fields.context).not.toHaveProperty('user');
      expect(line.context).not.toHaveProperty('uid');
    }
  });

  it('accepts a text/plain body, as a beacon sends', async () => {
    const res = await request(server.app)
      .post('/api/client-errors')
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify(REPORT));
    expect(res.status).toBe(204);
    expect(errorLines()).toHaveLength(1);
  });

  it('trims long text instead of rejecting the report', async () => {
    const res = await request(server.app)
      .post('/api/client-errors')
      .send({ kind: 'query', message: 'm'.repeat(5000), stack: `Error\n    at f (a.js:1:1)${'x'.repeat(9000)}` });
    expect(res.status).toBe(204);
    const [line] = errorLines();
    expect(line!.message).toHaveLength(2000);
    expect(String(line!.fields.stack_trace)).toHaveLength(CLIENT_ERROR_MAX_STACK);
  });

  it.each([
    ['no message', { kind: 'query' }],
    ['a bad kind', { kind: 'Window Error', message: 'x' }],
    ['too many context keys', {
      kind: 'query',
      message: 'x',
      context: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, i])),
    }],
  ])('rejects a report with %s', async (_name, body) => {
    const res = await request(server.app).post('/api/client-errors').send(body);
    expect(res.status).toBe(400);
    expect(errorLines()).toEqual([]);
  });

  it('rejects a body over 16 KB', async () => {
    const res = await request(server.app)
      .post('/api/client-errors')
      .send({ kind: 'query', message: 'x', componentStack: 'y'.repeat(17 * 1024) });
    expect(res.status).toBe(413);
    expect(res.body.error).toBe('payload_too_large');
  });

  it('limits reports per address and in total', async () => {
    let time = 0;
    const app = createApp(server.db, {
      clientErrors: { limits: { perClient: 2, global: 3, windowMs: 60_000 }, now: () => time },
    });
    const send = (ip: string, forwardedFor = ip) => request(app)
      .post('/api/client-errors')
      .set({ 'X-Fah-Client-Ip': ip, 'X-Forwarded-For': `${forwardedFor}, 10.0.0.1` })
      .send(REPORT);

    expect((await send('1.1.1.1')).status).toBe(204);
    expect((await send('1.1.1.1', '9.9.9.9')).status).toBe(204);
    const limited = await send('1.1.1.1', '8.8.8.8');
    expect(limited.status).toBe(429);
    expect(limited.body.error).toBe('rate_limited');
    expect(limited.headers['retry-after']).toBe('60');
    expect((await send('2.2.2.2')).status).toBe(204);
    expect((await send('3.3.3.3')).status).toBe(429);

    time = 60_000;
    expect((await send('1.1.1.1')).status).toBe(204);
  });

  it('ignores X-Forwarded-For, which the sender writes', async () => {
    const app = createApp(server.db, {
      clientErrors: { limits: { perClient: 1, global: 10, windowMs: 60_000 }, now: () => 0 },
    });
    const send = (forwardedFor: string) => request(app)
      .post('/api/client-errors')
      .set('X-Forwarded-For', forwardedFor)
      .send(REPORT);

    expect((await send('1.1.1.1')).status).toBe(204);
    expect((await send('2.2.2.2')).status).toBe(429);
  });

  it('writes no audit entry and no missing-audit warning', async () => {
    await request(server.app).post('/api/client-errors').send(REPORT);
    expect(await server.db.collection('audit_log').countDocuments()).toBe(0);
    expect(records.map((record) => record.message)).not.toContain('A change was saved without an audit entry');
  });
});
