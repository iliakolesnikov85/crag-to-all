import type { Db } from '@crag-to-all/shared-firebase';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { setLogSink, type LogRecord } from '../log/logger';
import { useApiServer } from '../test/apiServer';
import { createApp } from './app';

describe('GET /api/health', () => {
  const server = useApiServer();

  afterEach(() => setLogSink(null));

  it('answers ok when MongoDB answers', async () => {
    const res = await request(server.app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('answers 503 and logs an error when MongoDB does not', async () => {
    const records: LogRecord[] = [];
    setLogSink((record) => records.push(record));
    const unreachable = new Proxy(server.db, {
      get(target, prop) {
        if (prop === 'command') return async () => { throw new Error('no primary'); };
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as Db;

    const res = await request(createApp(unreachable)).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'unavailable' });
    expect(records).toContainEqual(expect.objectContaining({
      severity: 'ERROR',
      message: 'Health check could not reach MongoDB',
    }));
    expect(records).toContainEqual(expect.objectContaining({
      severity: 'WARNING',
      fields: expect.objectContaining({ route: '/api/health', status: 503, errorCode: 'unavailable' }),
    }));
  });
});
