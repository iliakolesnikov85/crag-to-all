import type { CragDocument, Db, SectorDocument } from '@crag-to-all/shared-firebase';
import type { Express } from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { IMAGE_FIELD_NAME } from '../images/topoImages';
import { PNG_1X1, useApiServer } from '../test/apiServer';
import { createApp } from './app';

describe('access rules', () => {
  const server = useApiServer();
  const { storage, uploaded, write, appFor } = server;
  let db!: Db;
  let app!: Express;

  beforeAll(() => {
    db = server.db;
    app = server.app;
  });

  it.each(['owner', 'admin'] as const)(
    'lets a crag %s edit an explorer crag',
    async (role) => {
      await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
      await db.collection('crag_members').insertOne({
        cragId: 'roshka',
        userId: 'member-user',
        role,
      });
      const memberApp = appFor({
        uid: 'member-user',
        email: 'member@example.com',
        emailVerified: true,
        superadmin: false,
      });
      const res = await request(memberApp)
        .patch('/api/crags/roshka')
        .set('Authorization', 'Bearer member-token')
        .send({
          version: 1,
          description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
          trails: [{ name: 'Approach', color: '#fff', points: [{ lat: 1, lon: 2 }] }],
          markers: [{ type: 'parking_space', info: 'Lot', geo: { lat: 1, lon: 2 } }],
        });
      expect(res.status).toBe(200);
      expect(res.body.cragName).toBe('Roshka');
      expect(res.body.description).toEqual([
        { subheader: 'Access', paragraphs: ['Walk in.'] },
      ]);
      expect(res.body.trails).toEqual([
        { name: 'Approach', color: '#fff', points: [{ lat: 1, lon: 2 }] },
      ]);
      expect(res.body.markers).toEqual([
        { type: 'parking_space', info: 'Lot', geo: { lat: 1, lon: 2 } },
      ]);
    },
  );

  it.each(['owner', 'admin'] as const)(
    'rejects a crag %s changing the name or published flag',
    async (role) => {
      await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
      await db.collection('crag_members').insertOne({
        cragId: 'roshka',
        userId: 'member-user',
        role,
      });
      const memberApp = appFor({
        uid: 'member-user',
        email: 'member@example.com',
        emailVerified: true,
        superadmin: false,
      });
      const renamed = await request(memberApp)
        .patch('/api/crags/roshka/settings')
        .set('Authorization', 'Bearer member-token')
        .send({ version: 1, name: 'Roshka Valley' });
      expect(renamed.status).toBe(403);
      expect(renamed.body).toEqual({ error: 'forbidden' });

      const published = await request(memberApp)
        .patch('/api/crags/roshka/settings')
        .set('Authorization', 'Bearer member-token')
        .send({ version: 1, published: true });
      expect(published.status).toBe(403);
      expect(published.body).toEqual({ error: 'forbidden' });

      const mixed = await request(memberApp)
        .patch('/api/crags/roshka')
        .set('Authorization', 'Bearer member-token')
        .send({
          version: 1,
          name: 'Roshka Valley',
          description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
        });
      expect(mixed.status).toBe(400);
      expect(mixed.body.error).toBe('invalid_request');

      const stored = await db.collection('crags').findOne({ _id: 'roshka' });
      expect(stored?.name).toBe('Roshka');
      expect(stored?.version).toBe(1);
      expect(stored?.description).toEqual([]);
    },
  );

  it('rejects an explorer edit from a signed-in user with no membership', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const stranger = appFor({
      uid: 'stranger',
      email: 'stranger@example.com',
      emailVerified: true,
      superadmin: false,
    });
    const res = await request(stranger)
      .patch('/api/crags/roshka')
      .set('Authorization', 'Bearer stranger-token')
      .send({
        version: 1,
        description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
      });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'forbidden' });
  });

  it('rejects an explorer edit when the membership is for another crag', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await db.collection('crag_members').insertOne({
      cragId: 'other',
      userId: 'member-user',
      role: 'admin',
    });
    const memberApp = appFor({
      uid: 'member-user',
      email: 'member@example.com',
      emailVerified: true,
      superadmin: false,
    });
    const res = await request(memberApp)
      .patch('/api/crags/roshka')
      .set('Authorization', 'Bearer member-token')
      .send({
        version: 1,
        description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
      });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'forbidden' });
  });

  it('lets only a superadmin create a crag and does not insert an owner', async () => {
    const created = await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    expect(created.status).toBe(201);
    expect(await db.collection('crag_members').countDocuments({ cragId: 'roshka' })).toBe(0);

    await db.collection('crag_members').insertOne({
      cragId: 'roshka',
      userId: 'owner-user',
      role: 'owner',
    });
    const ownerApp = appFor({
      uid: 'owner-user',
      email: 'owner@example.com',
      emailVerified: true,
      superadmin: false,
    });
    const rejected = await request(ownerApp)
      .post('/api/crags')
      .set('Authorization', 'Bearer owner-token')
      .send({ name: 'Other', id: 'other' });
    expect(rejected.status).toBe(403);
    expect(rejected.body).toEqual({ error: 'forbidden' });

    const catalog = await request(app).get('/api/crags');
    expect(catalog.body).toEqual([
      {
        id: 'roshka',
        cragName: 'Roshka',
        source: 'explorer',
        sectorCount: 0,
        published: true,
        country: 'GE',
        version: 1,
        updatedAt: expect.any(String),
      },
    ]);
  });

  it.each(['owner', 'admin'] as const)(
    'lets a crag %s upload an image',
    async (role) => {
      await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
      await db.collection('crag_members').insertOne({
        cragId: 'roshka',
        userId: 'member-user',
        role,
      });
      const memberApp = createApp(db, {
        storage,
        auth: {
          async verifyIdToken() {
            return {
              uid: 'member-user',
              email: 'member@example.com',
              emailVerified: true,
              superadmin: false,
            };
          },
        },
      });
      const res = await request(memberApp)
        .post('/api/crags/roshka/images')
        .set('Authorization', 'Bearer member-token')
        .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'wall.jpg', contentType: 'image/jpeg' });
      expect(res.status).toBe(201);
      expect(res.body.storagePath).toBe(`crags/roshka/topo-images/${res.body.imageFile}`);
    },
  );

  it('rejects an image upload from a signed-in user with no membership', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    uploaded.clear();
    const stranger = appFor({
      uid: 'stranger',
      email: 'stranger@example.com',
      emailVerified: true,
      superadmin: false,
    });
    const res = await request(stranger)
      .post('/api/crags/roshka/images')
      .set('Authorization', 'Bearer stranger-token')
      .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'wall.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'forbidden' });
    expect(uploaded.size).toBe(0);
  });

  it('keeps image upload read-only on an extracted crag', async () => {
    await db.collection('crags').insertOne({
      _id: 'roshka',
      name: 'Roshka',
      source: 'external',
      protocolVersion: 1,
      description: [],
      trails: [],
      markers: [],
      version: 1,
      updatedAt: new Date(),
    });
    const res = await write()
      .post('/api/crags/roshka/images')
      .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'wall.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: 'read_only',
      message: 'An extracted crag is read-only',
    });
    expect(uploaded.size).toBe(0);
  });

  it('keeps an extracted crag read-only for its owner', async () => {
    await db.collection('crags').insertOne({
      _id: 'roshka',
      name: 'Roshka',
      source: 'external',
      protocolVersion: 1,
      description: [],
      trails: [],
      markers: [],
      version: 1,
      updatedAt: new Date(),
    });
    await db.collection('crag_members').insertOne({
      cragId: 'roshka',
      userId: 'owner-user',
      role: 'owner',
    });
    const ownerApp = appFor({
      uid: 'owner-user',
      email: 'owner@example.com',
      emailVerified: true,
      superadmin: false,
    });
    const res = await request(ownerApp)
      .patch('/api/crags/roshka')
      .set('Authorization', 'Bearer owner-token')
      .send({
        version: 1,
        description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
      });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: 'read_only',
      message: 'An extracted crag is read-only',
    });
  });

  it('refuses every token of an unverified account, its claim and roles included', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await db.collection<SectorDocument>('sectors').insertOne({
      _id: 'main',
      cragId: 'roshka',
      name: 'Main Wall',
      geo: null,
      routes: [{
        id: 'r1',
        name: 'Classic',
        grade: '6a',
        sectorName: 'Main Wall',
        description: '',
        tags: [],
        images: [],
      }],
      images: [],
      order: 0,
      version: 1,
      updatedAt: new Date(),
    });
    await db.collection('crag_members').insertOne({ cragId: 'roshka', userId: 'unverified', role: 'owner' });
    const unverified = appFor({
      uid: 'unverified',
      email: 'unverified@example.com',
      emailVerified: false,
      superadmin: true,
    });
    const auth = { Authorization: 'Bearer unverified-token' };

    const attempts = [
      () => request(unverified).post('/api/crags').set(auth).send({ name: 'Other', id: 'other' }),
      () => request(unverified).patch('/api/crags/roshka').set(auth).send({
        version: 1,
        description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
      }),
      () => request(unverified).get('/api/me/memberships').set(auth),
      () => request(unverified).post('/api/routes/r1/ascents').set(auth).send({
        date: '2026-06-01',
        type: 'onsight',
      }),
      () => request(unverified).post('/api/routes/r1/comments').set(auth).send({ comment: 'Nice' }),
      // Reads anyone may make refuse the token too, rather than read as anonymous.
      () => request(unverified).get('/api/crags').set(auth),
      () => request(unverified).get('/api/routes/r1/feed').set(auth),
    ];
    for (const attempt of attempts) {
      const rejected = await attempt();
      expect(rejected.status).toBe(403);
      expect(rejected.body).toEqual({
        error: 'email_not_verified',
        message: 'Verify your email address to use this account',
      });
    }

    expect(await db.collection<CragDocument>('crags').countDocuments({ _id: 'other' })).toBe(0);
    expect((await db.collection<CragDocument>('crags').findOne({ _id: 'roshka' }))?.version).toBe(1);
    expect(await db.collection('ascents').countDocuments()).toBe(0);
    expect(await db.collection('route_comments').countDocuments()).toBe(0);
    expect(await db.collection('user_profiles').countDocuments()).toBe(0);

    const anonymousFeed = await request(unverified).get('/api/routes/r1/feed');
    expect(anonymousFeed.status).toBe(200);

    const verified = appFor({
      uid: 'unverified',
      email: 'unverified@example.com',
      emailVerified: true,
      superadmin: false,
    });
    const logged = await request(verified).post('/api/routes/r1/ascents').set(auth).send({
      date: '2026-06-01',
      type: 'onsight',
    });
    expect(logged.status).toBe(201);
  });

  it('rejects writes without a valid bearer token and still serves the catalog', async () => {
    const catalog = await request(app).get('/api/crags');
    expect(catalog.status).toBe(200);
    expect(catalog.body).toEqual([]);

    const anonymousWrites = [
      () => request(app).post('/api/crags').send({ name: 'Roshka', id: 'roshka' }),
      () => request(app).patch('/api/crags/roshka').send({
        version: 1,
        description: [{ subheader: 'Access', paragraphs: ['Nope'] }],
      }),
      () => request(app).patch('/api/crags/roshka/settings').send({ version: 1, name: 'Nope' }),
      () => request(app).delete('/api/crags/roshka'),
      () => request(app).get('/api/crags/roshka/members'),
      () => request(app).get('/api/crags/roshka/accounts').query({ email: 'a@b.co' }),
      () => request(app).put('/api/crags/roshka/members/user-a').send({ role: 'admin' }),
      () => request(app).delete('/api/crags/roshka/members/user-a'),
      () => request(app).post('/api/crags/roshka/sectors').send({ name: 'Cave' }),
      () => request(app).put('/api/crags/roshka/sectors/cave-1').send({ version: 1, name: 'Cave' }),
      () => request(app).patch('/api/crags/roshka/sectors/cave-1').send({
        version: 1,
        geo: { lat: 1, lon: 2 },
      }),
      () => request(app).delete('/api/crags/roshka/sectors/cave-1'),
      // A second file is a Multer error. 401 means the token check runs before that parser.
      () => request(app)
        .post('/api/crags/roshka/images')
        .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'a.png', contentType: 'image/png' })
        .attach(IMAGE_FIELD_NAME, PNG_1X1, { filename: 'b.png', contentType: 'image/png' }),
    ];
    for (const sendWrite of anonymousWrites) {
      const rejected = await sendWrite();
      expect(rejected.status).toBe(401);
      expect(rejected.body).toEqual({ error: 'unauthorized' });
    }

    const badToken = await request(app)
      .post('/api/crags')
      .set('Authorization', 'Bearer wrong-token')
      .send({ name: 'Roshka', id: 'roshka' });
    expect(badToken.status).toBe(401);
    expect(badToken.body).toEqual({ error: 'unauthorized' });

    const after = await request(app).get('/api/crags');
    expect(after.status).toBe(200);
    expect(after.body).toEqual([]);
    expect(uploaded.size).toBe(0);
  });
});
