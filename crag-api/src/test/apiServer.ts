import { type Db, MongoClient } from '@crag-to-all/shared-firebase';
import type { Express } from 'express';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { createApp, type AppOptions } from '../http/app';
import { ensureIndexes } from '../store';
import type { AuthCaller, AuthDirectory, IdTokenVerifier, ImageStorage } from '../types';

/** Accepts only `Bearer test-token`, as a superadmin. Rejects others as firebase-admin rejects a malformed token. */
const auth: IdTokenVerifier = {
  async verifyIdToken(idToken) {
    if (idToken !== TEST_TOKEN) {
      throw Object.assign(new Error('Decoding Firebase ID token failed.'), { code: 'auth/argument-error' });
    }
    return {
      uid: 'test-user',
      email: TEST_EMAIL,
      emailVerified: true,
      superadmin: true,
    };
  },
};

export const TEST_TOKEN = 'test-token';
export const TEST_EMAIL = 'editor@example.com';

export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * Starts the API on an in-memory MongoDB replica set for the calling test file
 * or `describe` block, and empties the collections and fake Storage before
 * each test. `db` and `app` exist once the `beforeAll` it registers has run.
 */
export function useApiServer() {
  let replSet: MongoMemoryReplSet | undefined;
  let client: MongoClient | undefined;
  let db!: Db;
  let app!: ReturnType<typeof createApp>;
  const uploaded = new Map<string, Buffer>();
  const storage: ImageStorage = {
    async uploadImage(storagePath, data) {
      uploaded.set(storagePath, data);
    },
  };

  function write(target: Express = app) {
    const authorization = { Authorization: `Bearer ${TEST_TOKEN}` };
    return {
      get: (path: string) => request(target).get(path).set(authorization),
      // Older tests read a new crag with no token. Those crags are published after create.
      post: (path: string) => {
        const sent = request(target).post(path).set(authorization);
        if (path !== '/api/crags') return sent;
        return {
          send: async (body: object) => {
            const res = await sent.send(body);
            if (res.status === 201 && typeof res.body?.id === 'string') {
              await db.collection('crags').updateOne(
                { _id: res.body.id },
                { $set: { published: true } },
              );
            }
            return res;
          },
        };
      },
      put: (path: string) => request(target).put(path).set(authorization),
      patch: (path: string) => request(target).patch(path).set(authorization),
      delete: (path: string) => request(target).delete(path).set(authorization),
    };
  }

  /** An app whose every token is `caller`. `options` adds to or replaces the defaults, such as `writeQuotas`. */
  function appFor(caller: AuthCaller, accounts?: AuthDirectory, options: AppOptions = {}) {
    return createApp(db, {
      auth: {
        async verifyIdToken() {
          return caller;
        },
      },
      accounts,
      ...options,
    });
  }

  beforeAll(async () => {
    // Transactions require a replica set. A one-node set is enough.
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    client = new MongoClient(replSet.getUri());
    await client.connect();
    db = client.db('crag-api-test');
    await ensureIndexes(db);
    app = createApp(db, {
      storage,
      auth,
    });
  });

  afterAll(async () => {
    if (client) {
      try {
        await client.close();
      } catch (error) {
        console.error('Failed to close MongoDB test client:', error);
      }
    }
    if (replSet) {
      try {
        await replSet.stop();
      } catch (error) {
        console.error('Failed to stop MongoMemoryReplSet:', error);
      }
    }
  });

  beforeEach(async () => {
    await db.collection('crags').deleteMany({});
    await db.collection('sectors').deleteMany({});
    await db.collection('crag_members').deleteMany({});
    await db.collection('audit_log').deleteMany({});
    await db.collection('ascents').deleteMany({});
    await db.collection('route_comments').deleteMany({});
    await db.collection('user_profiles').deleteMany({});
    await db.collection('rate_limits').deleteMany({});
    await db.collection('deleted_accounts').deleteMany({});
    uploaded.clear();
  });

  return {
    get db() {
      return db;
    },
    get app() {
      return app;
    },
    auth,
    storage,
    uploaded,
    write,
    appFor,
  };
}
