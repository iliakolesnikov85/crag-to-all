import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentRequestContext, setLogSink, type LogRecord } from '../log/logger';
import { TEST_TOKEN, useApiServer } from '../test/apiServer';
import { createApp } from './app';
import { errorHandler } from './errors';
import { requestLog } from './requestLog';

const MISSING_AUDIT = 'A change was saved without an audit entry';

/** A bare app with the request log, for routes the real API does not have. */
function bareApp() {
  const app = express();
  app.use(requestLog());
  app.get('/boom', () => {
    throw new Error('kaboom');
  });
  app.post('/unaudited', (_req, res) => {
    res.status(201).json({});
  });
  app.post('/exempt', (_req, res) => {
    res.locals.auditExempt = true;
    res.status(204).send();
  });
  app.get('/context', (_req, res) => {
    res.json(currentRequestContext() ?? null);
  });
  app.use(errorHandler);
  return app;
}

describe('request log', () => {
  const server = useApiServer();
  let records: LogRecord[];

  beforeEach(() => {
    records = [];
    setLogSink((record) => records.push(record));
  });

  afterEach(() => setLogSink(null));

  function requestLines(): LogRecord[] {
    return records.filter((record) => typeof record.fields.status === 'number');
  }

  it('gives every response a request id and logs one line with it', async () => {
    const res = await request(server.app).get('/api/crags');
    const requestId = res.headers['x-request-id'];
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestLines()).toEqual([expect.objectContaining({
      severity: 'INFO',
      message: expect.stringMatching(/^GET \/api\/crags 200 \d+ms$/),
      fields: expect.objectContaining({ method: 'GET', route: '/api/crags', status: 200 }),
      context: { requestId },
    })]);

    const missing = await request(server.app).get('/api/nothing-here');
    expect(missing.status).toBe(404);
    expect(missing.headers['x-request-id']).toEqual(expect.any(String));
    expect(missing.headers['x-request-id']).not.toBe(requestId);
  });

  it('logs the route pattern, not the URL, so query values stay out', async () => {
    const res = await request(server.app)
      .get('/api/crags/roshka/accounts?email=private%40example.com')
      .set({ Authorization: `Bearer ${TEST_TOKEN}` });
    expect(res.status).toBeGreaterThanOrEqual(400);

    const [line] = requestLines();
    expect(line).toMatchObject({
      severity: 'WARNING',
      fields: { route: '/api/crags/:cragId/accounts', cragId: 'roshka', errorCode: expect.any(String) },
      context: { uid: 'test-user' },
    });
    expect(JSON.stringify(records)).not.toContain('private');
  });

  it('logs an unmatched request with its whole path and the not_found code, without the query', async () => {
    const res = await request(server.app).get('/api/crags/roshka/unknown?email=private%40example.com');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'not_found' });

    expect(requestLines()).toEqual([expect.objectContaining({
      severity: 'WARNING',
      message: expect.stringMatching(/^GET \/api\/crags\/roshka\/unknown 404 not_found \d+ms$/),
      fields: expect.objectContaining({ route: '/api/crags/roshka/unknown', errorCode: 'not_found' }),
    })]);
    expect(JSON.stringify(records)).not.toContain('private');
  });

  it('logs a rejected token as a warning with the request line', async () => {
    const res = await request(server.app)
      .delete('/api/crags/roshka')
      .set({ Authorization: 'Bearer wrong' });
    expect(res.status).toBe(401);
    expect(records.map(({ severity, message }) => [severity, message])).toEqual([
      ['WARNING', 'Rejected a request because the ID token could not be verified'],
      ['WARNING', expect.stringMatching(/^DELETE \/api\/crags\/:cragId 401 unauthorized \d+ms$/)],
    ]);
  });

  it.each([
    ['a failed key download', 'auth/argument-error', 'Error fetching public keys for Google certs: backendError'],
    ['a token for another project', 'auth/argument-error', 'Firebase ID token has incorrect "aud" (audience) claim.'],
    ['a Firebase internal error', 'auth/internal-error', 'Unexpected response'],
    ['an error with no code', undefined, 'socket hang up'],
  ])('logs %s as an error, since every write fails', async (_name, code, message) => {
    const app = createApp(server.db, {
      auth: {
        async verifyIdToken() {
          throw Object.assign(new Error(message), code ? { code } : {});
        },
      },
    });
    const res = await request(app).delete('/api/crags/roshka').set({ Authorization: 'Bearer any' });
    expect(res.status).toBe(401);
    expect(records).toContainEqual(expect.objectContaining({
      severity: 'ERROR',
      message: 'Could not verify an ID token',
    }));
  });

  it.each([
    ['auth/id-token-expired', 'Firebase ID token has expired.'],
    ['auth/id-token-revoked', 'The Firebase ID token has been revoked.'],
    ['auth/argument-error', 'Firebase ID token has invalid signature.'],
  ])('logs a client token failure (%s) as a warning', async (code, message) => {
    const app = createApp(server.db, {
      auth: {
        async verifyIdToken() {
          throw Object.assign(new Error(message), { code });
        },
      },
    });
    await request(app).delete('/api/crags/roshka').set({ Authorization: 'Bearer any' });
    expect(records.map(({ severity }) => severity)).not.toContain('ERROR');
  });

  it('puts the request id in a 500 body and logs the error with it', async () => {
    const res = await request(bareApp()).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'internal_error', requestId: res.headers['x-request-id'] });
    expect(records).toContainEqual(expect.objectContaining({
      severity: 'ERROR',
      message: 'Unhandled API error',
      error: expect.objectContaining({ message: 'kaboom' }),
      context: { requestId: res.headers['x-request-id'] },
    }));
  });

  it('answers a path that is not valid percent-encoding with 400 and logs no error', async () => {
    const res = await request(server.app).get('/api/crags/%E0%A4%A');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'invalid_request', message: 'Request path is not valid' });
    expect(records.map(({ severity }) => severity)).not.toContain('ERROR');
  });

  it('logs a request the client aborts with no status', async () => {
    const app = express();
    app.use(requestLog());
    const arrived = new Promise<void>((resolve) => {
      app.patch('/api/crags/:cragId', () => resolve());
    });
    const listener = app.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    try {
      const { port } = listener.address() as AddressInfo;
      const client = http.request({ host: '127.0.0.1', port, method: 'PATCH', path: '/api/crags/roshka' });
      client.on('error', () => undefined);
      client.end();
      await arrived;
      client.destroy();
      await vi.waitFor(() => expect(records).toHaveLength(1));
    } finally {
      listener.closeAllConnections();
      listener.close();
    }

    const [line] = records;
    expect(line).toMatchObject({
      severity: 'WARNING',
      message: expect.stringMatching(/^PATCH \/api\/crags\/:cragId aborted \d+ms$/),
      fields: { method: 'PATCH', route: '/api/crags/:cragId', cragId: 'roshka', aborted: true },
    });
    expect(line!.fields).not.toHaveProperty('status');
  });

  it('reads the trace id from X-Cloud-Trace-Context', async () => {
    const traceId = '105445aa7843bc8bf206b12000100000';
    const res = await request(bareApp())
      .get('/context')
      .set('X-Cloud-Trace-Context', `${traceId}/1;o=1`);
    expect(res.body).toEqual({ requestId: res.headers['x-request-id'], traceId });

    const untraced = await request(bareApp()).get('/context').set('X-Cloud-Trace-Context', 'junk');
    expect(untraced.body).not.toHaveProperty('traceId');
  });

  it('warns when a change is saved without an audit entry', async () => {
    await request(bareApp()).post('/unaudited');
    expect(records).toContainEqual(expect.objectContaining({
      severity: 'WARNING',
      message: MISSING_AUDIT,
      fields: { method: 'POST', route: '/unaudited' },
    }));
  });

  it('does not warn for exempt routes, preflights, failed writes, or audited changes', async () => {
    await request(bareApp()).post('/exempt');
    await request(server.app).options('/api/crags').set('Origin', 'https://example.com')
      .set('Access-Control-Request-Method', 'POST');
    await request(server.app).post('/api/crags').send({});
    await request(server.app)
      .post('/api/crags')
      .set({ Authorization: `Bearer ${TEST_TOKEN}` })
      .send({ name: 'Roshka', id: 'roshka' });
    expect(records.map((record) => record.message)).not.toContain(MISSING_AUDIT);
  });

  it('lets the browser read the request id across origins', async () => {
    const res = await request(server.app).get('/api/crags').set('Origin', 'https://example.com');
    expect(res.headers['access-control-expose-headers']).toBe('X-Request-Id');
  });
});
