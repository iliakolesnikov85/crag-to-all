import { CRAG_DATA_PROTOCOL } from '@crag-to-all/shared-crag';
import type { Db, SectorDocument } from '@crag-to-all/shared-firebase';
import type { Express } from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { refreshAllRouteStats } from '../../store';
import { TEST_TOKEN, useApiServer } from '../../test/apiServer';

describe('crag routes', () => {
  const server = useApiServer();
  const { uploaded, write, appFor } = server;
  let db!: Db;
  let app!: Express;

  beforeAll(() => {
    db = server.db;
    app = server.app;
  });

  function userApp(uid: string) {
    return appFor({
      uid,
      email: `${uid}@example.com`,
      emailVerified: true,
      superadmin: false,
    });
  }

  async function createDraft(name: string, id: string) {
    return request(app)
      .post('/api/crags')
      .set('Authorization', `Bearer ${TEST_TOKEN}`)
      .send({ name, id });
  }

  it('returns an empty catalog from a fresh database', async () => {
    const res = await request(app).get('/api/crags');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('creates an explorer crag via POST and assembles it on GET', async () => {
    const created = await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      id: 'roshka',
      cragName: 'Roshka',
      source: 'explorer',
      version: 1,
    });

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
    expect(catalog.body[0].updatedAt).toBe(new Date(catalog.body[0].updatedAt).toISOString());

    const crag = await request(app).get('/api/crags/roshka');
    expect(crag.status).toBe(200);
    expect(crag.body.name).toBe('Roshka');
    expect(crag.body.id).toBe('roshka');
    expect(crag.body.cragId).toBeUndefined();
    expect(crag.body.sectors).toEqual([]);
    expect(crag.body.protocolVersion).toBe(CRAG_DATA_PROTOCOL);
    expect(crag.body.source).toBe('explorer');
    expect(crag.body.externalId).toBeUndefined();
  });

  it('stores Georgia when create omits country and rejects an unknown code', async () => {
    const created = await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    expect(created.status).toBe(201);
    expect(created.body.country).toBe('GE');
    const stored = await db.collection('crags').findOne({ _id: 'roshka' });
    expect(stored?.country).toBe('GE');

    const unknown = await write().post('/api/crags').send({
      name: 'Other',
      id: 'other',
      country: 'ZZ',
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toBe('invalid_request');
    expect(await db.collection('crags').countDocuments({ _id: 'other' })).toBe(0);
  });

  it('counts sectors on the catalog and leaves an empty crag at zero', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await write().post('/api/crags').send({ name: 'Shulaveri', id: 'shulaveri' });
    const sector = await write().post('/api/crags/roshka/sectors').send({
      name: 'Cave',
      geo: { lat: 1, lon: 2 },
    });
    expect(sector.status).toBe(201);

    const catalog = await request(app).get('/api/crags');
    expect(catalog.status).toBe(200);
    expect(catalog.body).toEqual([
      expect.objectContaining({ id: 'roshka', sectorCount: 1, version: 1 }),
      expect.objectContaining({ id: 'shulaveri', sectorCount: 0, version: 1 }),
    ]);
  });

  it('keeps route stats empty until the daily refresh', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await write().post('/api/crags').send({ name: 'Empty', id: 'empty' });
    const created = await write().post('/api/crags/roshka/sectors').send({
      name: 'Cave',
      geo: { lat: 42, lon: 44 },
      season: 'June to October',
      altitude: '2500m',
      routes: [
        { name: 'One', grade: '6A', type: 'Boulder' },
        { name: 'Two', grade: '7A+', type: 'Boulder' },
        { name: 'Three', grade: '6B', type: 'Sport' },
        { name: 'Mystery', grade: '?', type: 'Boulder' },
      ],
    });
    expect(created.status).toBe(201);
    const second = await write().post('/api/crags/roshka/sectors').send({
      name: 'Other',
      geo: { lat: 44, lon: 46 },
      season: 'June to October',
      altitude: '2500m',
      routes: [{ name: 'Four', grade: '6C', type: 'Boulder' }],
    });
    expect(second.status).toBe(201);

    const before = await request(app).get('/api/crags');
    const roshkaBefore = before.body.find((crag: { id: string }) => crag.id === 'roshka');
    const emptyBefore = before.body.find((crag: { id: string }) => crag.id === 'empty');
    expect(roshkaBefore.routeStats).toBeUndefined();
    expect(emptyBefore.routeStats).toBeUndefined();

    await refreshAllRouteStats(db);

    const catalog = await request(app).get('/api/crags');
    const roshka = catalog.body.find((crag: { id: string }) => crag.id === 'roshka');
    const empty = catalog.body.find((crag: { id: string }) => crag.id === 'empty');
    expect(roshka.routeStats).toEqual({
      routeCount: 5,
      typeCounts: { Boulder: 4, Sport: 1 },
      gradeRanges: [
        { type: 'Boulder', min: '6A', max: '7A+' },
        { type: 'Sport', min: '6B', max: '6B' },
      ],
      latitude: 43,
      longitude: 45,
      season: 'June to October',
      altitude: '2500m',
    });
    expect(empty.routeStats).toEqual({ routeCount: 0, typeCounts: {} });
    const storedEmpty = await db.collection('crags').findOne({ _id: 'empty' });
    expect(storedEmpty?.routeStats).toEqual({ routeCount: 0, typeCounts: {} });
  });

  it('rejects a duplicate crag id with 409', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const res = await write().post('/api/crags').send({ name: 'Other', id: 'roshka' });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('already_exists');
  });

  it('requires an explicit lowercase id and rejects cragId', async () => {
    const missing = await write().post('/api/crags').send({ name: 'Roshka' });
    const uppercase = await write().post('/api/crags').send({ name: 'Roshka', id: 'Roshka' });
    const legacy = await write().post('/api/crags').send({ name: 'Roshka', cragId: 'roshka' });
    for (const res of [missing, uppercase, legacy]) {
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('invalid_request');
    }
    expect(await db.collection('crags').countDocuments()).toBe(0);
  });

  it('creates an external crag and keeps externalId off the response', async () => {
    const created = await write().post('/api/crags').send({
      id: 'roshka',
      name: 'Roshka',
      source: 'external',
      externalId: '35366',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      id: 'roshka',
      cragName: 'Roshka',
      source: 'external',
    });
    expect(created.body.externalId).toBeUndefined();
    const stored = await db.collection('crags').findOne({ _id: 'roshka' });
    expect(stored?.externalId).toBe('35366');
    expect(stored?.source).toBe('external');

    const adminCatalog = await write().get('/api/crags');
    expect(adminCatalog.body).toEqual([
      expect.objectContaining({ id: 'roshka', externalId: '35366' }),
    ]);
    const publicCatalog = await request(app).get('/api/crags');
    expect(publicCatalog.body[0].id).toBe('roshka');
    expect(publicCatalog.body[0].externalId).toBeUndefined();
    await db.collection('crag_members').insertOne({
      cragId: 'roshka',
      userId: 'owner-user',
      role: 'owner',
    });
    const ownerCatalog = await request(userApp('owner-user'))
      .get('/api/crags')
      .set('Authorization', 'Bearer owner-token');
    expect(ownerCatalog.status).toBe(200);
    expect(ownerCatalog.body[0].id).toBe('roshka');
    expect(ownerCatalog.body[0].externalId).toBeUndefined();

    const explorer = await write().post('/api/crags').send({
      id: 'other',
      name: 'Other',
      externalId: '999',
    });
    expect(explorer.status).toBe(400);
    expect(explorer.body.error).toBe('invalid_request');

    const missingExternal = await write().post('/api/crags').send({
      id: 'cave',
      name: 'Cave',
      source: 'external',
    });
    expect(missingExternal.status).toBe(400);
    expect(missingExternal.body.error).toBe('invalid_request');
  });

  it('rejects a duplicate externalId with 409', async () => {
    await write().post('/api/crags').send({
      id: 'roshka',
      name: 'Roshka',
      source: 'external',
      externalId: '35366',
    });
    const res = await write().post('/api/crags').send({
      id: 'other',
      name: 'Other',
      source: 'external',
      externalId: '35366',
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('already_exists');
    expect(res.body.message).toContain('externalId');
    expect(await db.collection('crags').countDocuments()).toBe(1);
  });

  it('patches crag-level fields and returns 409 on a stale version', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });

    const publishedOnContent = await write().patch('/api/crags/roshka').send({
      version: 1,
      published: true,
    });
    expect(publishedOnContent.status).toBe(400);
    expect(publishedOnContent.body.error).toBe('invalid_request');

    const stale = await write()
      .patch('/api/crags/roshka/settings')
      .send({ version: 99, name: 'Nope' });
    expect(stale.status).toBe(409);
    expect(stale.body).toEqual({ error: 'version_conflict', currentVersion: 1 });

    const renamed = await write()
      .patch('/api/crags/roshka/settings')
      .send({ version: 1, name: 'Roshka Valley' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.version).toBe(2);
    expect(renamed.body.cragName).toBe('Roshka Valley');

    const patched = await write()
      .patch('/api/crags/roshka')
      .send({
        version: 2,
        description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
      });
    expect(patched.status).toBe(200);
    expect(patched.body.version).toBe(3);
    expect(patched.body.cragName).toBe('Roshka Valley');
    expect(patched.body.description).toEqual([
      { subheader: 'Access', paragraphs: ['Walk in.'] },
    ]);

    const catalog = await request(app).get('/api/crags');
    expect(catalog.body[0].cragName).toBe('Roshka Valley');
    expect(catalog.body[0].description).toBe('Walk in.');
  });

  it('puts a plain-text description excerpt on the catalog', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const patched = await write().patch('/api/crags/roshka').send({
      version: 1,
      description: [{
        subheader: 'Access',
        paragraphs: ['<p>Walk in from the <strong>parking</strong>.</p>', 'Second paragraph.'],
      }],
    });
    expect(patched.status).toBe(200);

    const catalog = await request(app).get('/api/crags');
    expect(catalog.body[0].description).toBe('Walk in from the parking.');
    expect(catalog.body[0].description).not.toContain('Second paragraph');
  });

  it('limits the catalog excerpt and keeps escaped comparisons', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const prefix = 'Walk 5 &lt; 10 minutes &amp; up. ';
    const plainPrefix = 'Walk 5 < 10 minutes & up. ';
    const filler = 'granite '.repeat(80);
    const plain = `${plainPrefix}${filler}`.trim();
    expect(plain.length).toBeGreaterThan(400);

    const patched = await write().patch('/api/crags/roshka').send({
      version: 1,
      description: [{
        subheader: 'Access',
        paragraphs: [
          '<p><br></p>',
          `<p>${prefix}${filler}</p>`,
          'Second paragraph stays off the catalog.',
        ],
      }],
    });
    expect(patched.status).toBe(200);

    const catalog = await request(app).get('/api/crags');
    expect(catalog.body[0].description).toBe(plain.slice(0, 400));
    expect(catalog.body[0].description).toHaveLength(400);
    expect(catalog.body[0].description.startsWith(plainPrefix.trim())).toBe(true);
    expect(catalog.body[0].description).not.toContain('Second paragraph');
  });

  it('rejects a patch that includes opentopoTilePack', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const res = await write()
      .patch('/api/crags/roshka/settings')
      .send({ version: 1, name: 'Roshka Valley', opentopoTilePack: null });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
    const stored = await db.collection('crags').findOne({ _id: 'roshka' });
    expect(stored?.name).toBe('Roshka');
    expect(stored?.version).toBe(1);
  });

  it('returns 404 for a missing crag or sector', async () => {
    const missingCrag = await request(app).get('/api/crags/missing');
    expect(missingCrag.status).toBe(404);

    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const missingSector = await write().delete(
      '/api/crags/roshka/sectors/00000000-0000-0000-0000-000000000000?version=1',
    );
    expect(missingSector.status).toBe(404);
  });

  it('keeps the content hash across write stamps and changes it on content edits', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const created = await write()
      .post('/api/crags/roshka/sectors')
      .send({
        name: 'Main Wall',
        geo: { lat: 42.5, lon: 45.2 },
        routes: [{ name: 'Classic', grade: '6a' }],
      });
    expect(created.status).toBe(201);
    const sectorId = created.body.id as string;

    async function readHash(): Promise<string> {
      const crag = await write().get('/api/crags/roshka');
      expect(crag.status).toBe(200);
      const light = await write().get('/api/crags/roshka/content-hash');
      expect(light.status).toBe(200);
      expect(light.body).toEqual({ contentHash: crag.body.contentHash });
      return crag.body.contentHash as string;
    }

    const initial = await readHash();
    expect(initial).toMatch(/^[a-f0-9]{64}$/);

    const hidden = await write()
      .patch('/api/crags/roshka/settings')
      .send({ version: 1, published: false });
    expect(hidden.status).toBe(200);
    const shown = await write()
      .patch('/api/crags/roshka/settings')
      .send({ version: 2, published: true });
    expect(shown.status).toBe(200);
    const sameGeo = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 1, geo: { lat: 42.5, lon: 45.2 } });
    expect(sameGeo.status).toBe(200);
    expect(sameGeo.body.version).toBe(2);
    expect(await readHash()).toBe(initial);

    const renamed = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 2, name: 'North Wall' });
    expect(renamed.status).toBe(200);
    const afterRename = await readHash();
    expect(afterRename).not.toBe(initial);

    const described = await write()
      .patch('/api/crags/roshka')
      .send({ version: 3, description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }] });
    expect(described.status).toBe(200);
    expect(await readHash()).not.toBe(afterRename);
  });

  it('counts each route\'s ascents on GET, by route id or upstream id, outside the content hash', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const created = await write()
      .post('/api/crags/roshka/sectors')
      .send({
        name: 'Main Wall',
        geo: { lat: 42.5, lon: 45.2 },
        routes: [{ name: 'Classic', grade: '6a' }, { name: 'Quiet', grade: '6b' }],
      });
    expect(created.status).toBe(201);
    const sectorId = created.body.id as string;
    const classicId = created.body.routes[0].id as string;

    const fresh = await write().get('/api/crags/roshka');
    const routes = fresh.body.sectors[0].routes as Array<{ ascentCount?: number }>;
    expect(routes.map((item) => item.ascentCount)).toEqual([0, 0]);

    // A count sent back with a write is not stored.
    const resaved = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 1, routes: routes.map((item) => ({ ...item, ascentCount: 5 })) });
    expect(resaved.status).toBe(200);
    expect(resaved.body.routes[0].ascentCount).toBeUndefined();
    const stored = await db.collection<SectorDocument>('sectors').findOne({ _id: sectorId });
    expect(JSON.stringify(stored?.routes)).not.toContain('ascentCount');
    const hashBefore = (await write().get('/api/crags/roshka')).body.contentHash as string;

    const logged = await write().post(`/api/routes/${classicId}/ascents`).send({ date: '2026-12-01', type: 'flash' });
    expect(logged.status).toBe(201);
    await db.collection('sectors').updateOne(
      { 'routes.id': classicId },
      { $set: { 'routes.$.externalId': 'ext-1' } },
    );
    const snapshot = { name: 'Classic', grade: '6a', sectorName: 'Main Wall', cragName: 'Roshka' };
    const at = new Date('2026-12-02T00:00:00.000Z');
    await db.collection('ascents').insertMany([
      // Saved under the route's id before the extract gave it a new one.
      { uid: 'a', cragId: 'roshka', routeId: 'old-id', routeExternalId: 'ext-1', route: snapshot, date: '2026-11-01', type: 'flash', gradeOpinion: '6a', createdAt: at, updatedAt: at },
      // Another crag's route with the same upstream id.
      { uid: 'b', cragId: 'elsewhere', routeId: 'gone', routeExternalId: 'ext-1', route: snapshot, date: '2026-11-01', type: 'flash', gradeOpinion: '6a', createdAt: at, updatedAt: at },
    ]);

    const counted = await write().get('/api/crags/roshka');
    expect(counted.body.sectors[0].routes.map((item: { ascentCount?: number }) => item.ascentCount)).toEqual([2, 0]);
    expect(counted.body.contentHash).toBe(hashBefore);
    expect((await write().get('/api/crags/roshka/content-hash')).body).toEqual({ contentHash: hashBefore });
  });

  it('hides the content hash of a hidden crag like the crag itself', async () => {
    const created = await createDraft('Roshka', 'roshka');
    expect(created.status).toBe(201);

    const anonymous = await request(app).get('/api/crags/roshka/content-hash');
    expect(anonymous.status).toBe(404);
    expect(anonymous.body).toEqual({ error: 'not_found', message: 'crag not found' });
    const stranger = await request(userApp('stranger'))
      .get('/api/crags/roshka/content-hash')
      .set('Authorization', 'Bearer stranger-token');
    expect(stranger.status).toBe(404);

    await db.collection('crag_members').insertOne({
      cragId: 'roshka',
      userId: 'owner-user',
      role: 'owner',
    });
    const owner = await request(userApp('owner-user'))
      .get('/api/crags/roshka/content-hash')
      .set('Authorization', 'Bearer owner-token');
    expect(owner.status).toBe(200);
    expect(owner.body.contentHash).toMatch(/^[a-f0-9]{64}$/);

    const missing = await write().get('/api/crags/missing/content-hash');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'not_found', message: 'crag not found' });
  });

  it('builds GPX from the current database state without writing to Storage', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await write().post('/api/crags/roshka/sectors').send({
      name: 'Cave',
      geo: { lat: 44.1, lon: 6.2 },
    });
    await write()
      .patch('/api/crags/roshka')
      .send({
        version: 1,
        trails: [
          {
            name: 'Approach',
            color: '#00f',
            points: [
              { lat: 44.1, lon: 6.2 },
              { lat: 44.11, lon: 6.21 },
            ],
          },
        ],
        markers: [{ type: 'parking_space', info: 'Lot A', geo: { lat: 44.0, lon: 6.0 } }],
      });

    const res = await request(app).get('/api/crags/roshka/gpx');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/gpx\+xml/);
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="roshka-sectors.gpx"',
    );
    expect(res.text).toContain('<name>Cave</name>');
    expect(res.text).toContain('<name>Parking: Lot A</name>');
    expect(res.text).toContain('<name>Trail: Approach</name>');
    expect(uploaded.size).toBe(0);

    const missing = await request(app).get('/api/crags/missing/gpx');
    expect(missing.status).toBe(404);
  });

  it('lets only a superadmin delete an empty crag', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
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
      .delete('/api/crags/roshka')
      .set('Authorization', 'Bearer owner-token');
    expect(rejected.status).toBe(403);
    expect(rejected.body).toEqual({ error: 'forbidden' });

    const deleted = await write().delete('/api/crags/roshka');
    expect(deleted.status).toBe(204);
    expect(await db.collection('crags').findOne({ _id: 'roshka' })).toBeNull();
    expect(await db.collection('crag_members').countDocuments({ cragId: 'roshka' })).toBe(0);

    const missing = await write().delete('/api/crags/roshka');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('not_found');

    const recreated = await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    expect(recreated.status).toBe(201);
    expect(await db.collection('crag_members').countDocuments({ cragId: 'roshka' })).toBe(0);
  });

  it('rejects deleting a crag that still has sectors', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await db.collection('sectors').insertOne({
      _id: 'cave-1',
      cragId: 'roshka',
      name: 'Cave',
      geo: null,
      routes: [],
      images: [],
      order: 0,
      version: 1,
      updatedAt: new Date(),
    });
    const res = await write().delete('/api/crags/roshka');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'conflict', message: 'Crag still has sectors' });
    expect(await db.collection('crags').findOne({ _id: 'roshka' })).not.toBeNull();
    expect(await db.collection('sectors').countDocuments({ cragId: 'roshka' })).toBe(1);
  });

  it('lets a superadmin delete an empty external crag', async () => {
    const created = await write().post('/api/crags').send({
      id: 'roshka',
      name: 'Roshka',
      source: 'external',
      externalId: '35366',
    });
    expect(created.status).toBe(201);
    const deleted = await write().delete('/api/crags/roshka');
    expect(deleted.status).toBe(204);
    expect(await db.collection('crags').findOne({ _id: 'roshka' })).toBeNull();
  });

  it('hides a new crag from anonymous readers and other users', async () => {
    const created = await createDraft('Roshka', 'roshka');
    expect(created.status).toBe(201);
    expect(created.body.published).toBe(false);
    const stored = await db.collection('crags').findOne({ _id: 'roshka' });
    expect(stored?.published).toBe(false);

    expect((await request(app).get('/api/crags')).body).toEqual([]);
    expect((await request(app).get('/api/crags/roshka')).status).toBe(404);
    expect((await request(app).get('/api/crags/roshka/gpx')).status).toBe(404);

    const badToken = await request(app).get('/api/crags').set('Authorization', 'Bearer wrong-token');
    expect(badToken.status).toBe(401);

    const superCatalog = await write().get('/api/crags');
    expect(superCatalog.body).toEqual([
      expect.objectContaining({ id: 'roshka', published: false }),
    ]);
    expect((await write().get('/api/crags/roshka')).status).toBe(200);

    await db.collection('crags').insertOne({
      _id: 'public-crag',
      name: 'Public',
      source: 'explorer',
      protocolVersion: CRAG_DATA_PROTOCOL,
      description: [],
      trails: [],
      markers: [],
      version: 1,
      updatedAt: new Date(),
    });
    await db.collection('crag_members').insertMany([
      { cragId: 'roshka', userId: 'owner-user', role: 'owner' },
      { cragId: 'roshka', userId: 'admin-user', role: 'admin' },
      { cragId: 'public-crag', userId: 'other-owner', role: 'owner' },
    ]);

    const ids = async (uid: string) => {
      const catalog = await request(userApp(uid))
        .get('/api/crags')
        .set('Authorization', `Bearer ${uid}-token`);
      expect(catalog.status).toBe(200);
      return catalog.body.map((crag: { id: string }) => crag.id).sort();
    };
    expect(await ids('owner-user')).toEqual(['public-crag', 'roshka']);
    expect(await ids('admin-user')).toEqual(['public-crag', 'roshka']);
    expect(await ids('stranger')).toEqual(['public-crag']);
    expect(await ids('other-owner')).toEqual(['public-crag']);

    const ownerOpen = await request(userApp('owner-user'))
      .get('/api/crags/roshka')
      .set('Authorization', 'Bearer owner-token');
    expect(ownerOpen.status).toBe(200);
    const adminGpx = await request(userApp('admin-user'))
      .get('/api/crags/roshka/gpx')
      .set('Authorization', 'Bearer admin-token');
    expect(adminGpx.status).toBe(200);
    const strangerOpen = await request(userApp('stranger'))
      .get('/api/crags/roshka')
      .set('Authorization', 'Bearer stranger-token');
    expect(strangerOpen.status).toBe(404);

    const strangerApp = userApp('stranger');
    const strangerAuth = { Authorization: 'Bearer stranger-token' };
    const notFoundBody = { error: 'not_found', message: 'crag not found' };
    const contentPatch = {
      version: 1,
      description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
    };
    async function expectHiddenLikeMissing(
      run: (id: string) => PromiseLike<{ status: number; body: unknown }>,
    ) {
      const hidden = await run('roshka');
      const missing = await run('no-such-crag');
      expect(hidden.status).toBe(404);
      expect(hidden.body).toEqual(notFoundBody);
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual(hidden.body);
    }
    await expectHiddenLikeMissing((id) => (
      request(strangerApp).patch(`/api/crags/${id}`).set(strangerAuth).send(contentPatch)
    ));
    await expectHiddenLikeMissing((id) => (
      request(strangerApp).get(`/api/crags/${id}/members`).set(strangerAuth)
    ));
    await expectHiddenLikeMissing((id) => (
      request(strangerApp).get(`/api/crags/${id}/accounts`).query({ email: 'a@b.co' }).set(strangerAuth)
    ));
    await expectHiddenLikeMissing((id) => (
      request(strangerApp).put(`/api/crags/${id}/members/user-a`).set(strangerAuth).send({ role: 'admin' })
    ));
    await expectHiddenLikeMissing((id) => (
      request(strangerApp).delete(`/api/crags/${id}/members/user-a`).set(strangerAuth)
    ));
    await expectHiddenLikeMissing((id) => (
      request(strangerApp).post(`/api/crags/${id}/sectors`).set(strangerAuth).send({ name: 'Cave' })
    ));
    await expectHiddenLikeMissing((id) => (
      request(strangerApp).put(`/api/crags/${id}/sectors/cave-1`).set(strangerAuth).send({
        version: 1,
        name: 'Cave',
      })
    ));
    await expectHiddenLikeMissing((id) => (
      request(strangerApp).patch(`/api/crags/${id}/sectors/cave-1`).set(strangerAuth).send({
        version: 1,
        geo: { lat: 1, lon: 2 },
      })
    ));
    await expectHiddenLikeMissing((id) => (
      request(strangerApp).delete(`/api/crags/${id}/sectors/cave-1`).set(strangerAuth)
    ));
    await expectHiddenLikeMissing((id) => (
      request(strangerApp).post(`/api/crags/${id}/images`).set(strangerAuth)
    ));
    async function expectForbiddenEitherWay(
      run: (id: string) => PromiseLike<{ status: number; body: unknown }>,
    ) {
      const hidden = await run('roshka');
      const missing = await run('no-such-crag');
      expect(hidden.status).toBe(403);
      expect(hidden.body).toEqual({ error: 'forbidden' });
      expect(missing.status).toBe(403);
      expect(missing.body).toEqual(hidden.body);
    }
    await expectForbiddenEitherWay((id) => (
      request(strangerApp).patch(`/api/crags/${id}/settings`).set(strangerAuth).send({
        version: 1,
        published: true,
      })
    ));
    await expectForbiddenEitherWay((id) => (
      request(strangerApp).delete(`/api/crags/${id}`).set(strangerAuth)
    ));
    expect(await db.collection('crags').findOne({ _id: 'roshka' })).not.toBeNull();
    const otherOwner = await request(userApp('other-owner'))
      .patch('/api/crags/roshka')
      .set('Authorization', 'Bearer other-owner-token')
      .send(contentPatch);
    expect(otherOwner.status).toBe(404);
    expect(otherOwner.body).toEqual(notFoundBody);

    const ownerEdit = await request(userApp('owner-user'))
      .patch('/api/crags/roshka')
      .set('Authorization', 'Bearer owner-token')
      .send(contentPatch);
    expect(ownerEdit.status).toBe(200);
    const adminMembers = await request(userApp('admin-user'))
      .get('/api/crags/roshka/members')
      .set('Authorization', 'Bearer admin-token');
    expect(adminMembers.status).toBe(200);
    const adminLookup = await request(userApp('admin-user'))
      .get('/api/crags/roshka/accounts')
      .query({ email: 'a@b.co' })
      .set('Authorization', 'Bearer admin-token');
    expect(adminLookup.status).toBe(403);
    expect(adminLookup.body).toEqual({ error: 'forbidden' });

    const ownerPatch = await request(userApp('owner-user'))
      .patch('/api/crags/roshka/settings')
      .set('Authorization', 'Bearer owner-token')
      .send({ version: 1, published: true });
    expect(ownerPatch.status).toBe(403);
    expect(ownerPatch.body).toEqual({ error: 'forbidden' });
  });

  it('lets a superadmin publish and unpublish an external crag', async () => {
    await db.collection('crags').insertOne({
      _id: 'roshka',
      name: 'Roshka',
      source: 'external',
      protocolVersion: CRAG_DATA_PROTOCOL,
      description: [],
      trails: [],
      markers: [],
      externalId: '35366',
      published: true,
      version: 1,
      updatedAt: new Date(),
    });

    const unpublished = await write().patch('/api/crags/roshka/settings').send({
      version: 1,
      published: false,
    });
    expect(unpublished.status).toBe(200);
    expect(unpublished.body.published).toBe(false);
    expect(unpublished.body.version).toBe(2);
    expect((await request(app).get('/api/crags/roshka')).status).toBe(404);
    expect((await request(app).get('/api/crags/roshka/gpx')).status).toBe(404);

    const stranger = userApp('stranger');
    const strangerAuth = { Authorization: 'Bearer stranger-token' };
    const hiddenContent = await request(stranger)
      .patch('/api/crags/roshka')
      .set(strangerAuth)
      .send({
        version: 2,
        description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
      });
    expect(hiddenContent.status).toBe(404);
    expect(hiddenContent.body).toEqual({ error: 'not_found', message: 'crag not found' });
    const hiddenMembers = await request(stranger)
      .get('/api/crags/roshka/members')
      .set(strangerAuth);
    expect(hiddenMembers.status).toBe(404);
    expect(hiddenMembers.body).toEqual({ error: 'not_found', message: 'crag not found' });

    await db.collection('crag_members').insertOne({
      cragId: 'roshka',
      userId: 'owner-user',
      role: 'owner',
    });
    const ownerContent = await request(userApp('owner-user'))
      .patch('/api/crags/roshka')
      .set('Authorization', 'Bearer owner-token')
      .send({
        version: 2,
        description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
      });
    expect(ownerContent.status).toBe(403);
    expect(ownerContent.body.error).toBe('read_only');

    const superContent = await write().patch('/api/crags/roshka').send({
      version: 2,
      description: [{ subheader: 'Access', paragraphs: ['Walk in.'] }],
    });
    expect(superContent.status).toBe(403);
    expect(superContent.body.error).toBe('read_only');

    const renamed = await write().patch('/api/crags/roshka/settings').send({
      version: 2,
      name: 'Renamed',
    });
    expect(renamed.status).toBe(403);
    expect(renamed.body.error).toBe('read_only');

    const published = await write().patch('/api/crags/roshka/settings').send({
      version: 2,
      published: true,
    });
    expect(published.status).toBe(200);
    expect(published.body.published).toBe(true);
    const catalog = await request(app).get('/api/crags');
    expect(catalog.body).toEqual([
      expect.objectContaining({ id: 'roshka', published: true, source: 'external' }),
    ]);
  });

  it('keeps a crag public when published is missing', async () => {
    await db.collection('crags').insertOne({
      _id: 'legacy',
      name: 'Legacy',
      source: 'external',
      protocolVersion: CRAG_DATA_PROTOCOL,
      description: [],
      trails: [],
      markers: [],
      version: 1,
      updatedAt: new Date(),
    });
    const catalog = await request(app).get('/api/crags');
    expect(catalog.body).toEqual([
      expect.objectContaining({ id: 'legacy', published: true }),
    ]);
    expect((await request(app).get('/api/crags/legacy')).status).toBe(200);
  });

  it('lets a superadmin set the country on an extracted crag', async () => {
    await db.collection('crags').insertOne({
      _id: 'roshka',
      name: 'Roshka',
      source: 'external',
      protocolVersion: CRAG_DATA_PROTOCOL,
      description: [],
      trails: [],
      markers: [],
      externalId: '35366',
      published: true,
      version: 1,
      updatedAt: new Date(),
    });

    const renamed = await write().patch('/api/crags/roshka/settings').send({
      version: 1,
      name: 'Renamed',
    });
    expect(renamed.status).toBe(403);
    expect(renamed.body.error).toBe('read_only');

    const country = await write().patch('/api/crags/roshka/settings').send({
      version: 1,
      country: 'fr',
    });
    expect(country.status).toBe(200);
    expect(country.body.country).toBe('FR');
    expect(country.body.version).toBe(2);
    const stored = await db.collection('crags').findOne({ _id: 'roshka' });
    expect(stored?.country).toBe('FR');
    expect(stored?.name).toBe('Roshka');

    const catalog = await request(app).get('/api/crags');
    expect(catalog.body).toEqual([
      expect.objectContaining({ id: 'roshka', country: 'FR', source: 'external' }),
    ]);
  });
});
