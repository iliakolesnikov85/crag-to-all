import type { Db } from '@crag-to-all/shared-firebase';
import type { Express } from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { useApiServer } from '../../test/apiServer';

describe('sector routes', () => {
  const server = useApiServer();
  const { write } = server;
  let db!: Db;
  let app!: Express;

  beforeAll(() => {
    db = server.db;
    app = server.app;
  });

  it('adds, replaces, and deletes sectors without touching other documents', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });

    const created = await write()
      .post('/api/crags/roshka/sectors')
      .send({
        name: 'Main Wall',
        geo: { lat: 42.5, lon: 45.2 },
        routes: [{ name: 'Classic', grade: '6a' }],
      });
    expect(created.status).toBe(201);
    expect(created.body.name).toBe('Main Wall');
    expect(created.body.version).toBe(1);
    expect(created.body.routes[0].id).toEqual(expect.any(String));
    const sectorId = created.body.id as string;

    const assembled = await request(app).get('/api/crags/roshka');
    expect(assembled.body.sectors).toHaveLength(1);
    expect(assembled.body.sectors[0].id).toBe(sectorId);

    const replaced = await write()
      .put(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 1, name: 'Cave', geo: null });
    expect(replaced.status).toBe(200);
    expect(replaced.body.version).toBe(2);
    expect(replaced.body.name).toBe('Cave');

    const conflict = await write()
      .put(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 1, name: 'Old name', geo: null });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({ error: 'version_conflict', currentVersion: 2 });

    const unversioned = await write().delete(`/api/crags/roshka/sectors/${sectorId}`);
    expect(unversioned.status).toBe(400);

    const stale = await write().delete(`/api/crags/roshka/sectors/${sectorId}?version=1`);
    expect(stale.status).toBe(409);
    expect(stale.body).toEqual({ error: 'version_conflict', currentVersion: 2 });

    const removed = await write().delete(`/api/crags/roshka/sectors/${sectorId}?version=2`);
    expect(removed.status).toBe(204);

    const gone = await write().delete(`/api/crags/roshka/sectors/${sectorId}?version=2`);
    expect(gone.status).toBe(404);

    const afterDelete = await request(app).get('/api/crags/roshka');
    expect(afterDelete.body.sectors).toEqual([]);
    expect(afterDelete.body.version).toBe(1);
  });

  it('patches sector coordinates without replacing routes', async () => {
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
    const routeId = created.body.routes[0].id as string;

    const patched = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 1, geo: { lat: 42.6, lon: 45.3 } });
    expect(patched.status).toBe(200);
    expect(patched.body.version).toBe(2);
    expect(patched.body.geo).toEqual({ lat: 42.6, lon: 45.3 });
    expect(patched.body.name).toBe('Main Wall');
    expect(patched.body.routes).toEqual([
      expect.objectContaining({ id: routeId, name: 'Classic', grade: '6a' }),
    ]);

    const conflict = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 1, geo: { lat: 1, lon: 2 } });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({ error: 'version_conflict', currentVersion: 2 });

    const invalid = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 2, geo: { lat: 120, lon: 45.3 } });
    expect(invalid.status).toBe(400);

    const missing = await write()
      .patch('/api/crags/roshka/sectors/missing-sector')
      .send({ version: 1, geo: { lat: 1, lon: 2 } });
    expect(missing.status).toBe(404);

    const assembled = await request(app).get('/api/crags/roshka');
    expect(assembled.body.sectors[0].geo).toEqual({ lat: 42.6, lon: 45.3 });
    expect(assembled.body.sectors[0].routes[0].name).toBe('Classic');
  });

  it('renames a sector, updates route names, and rejects a duplicate', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const created = await write()
      .post('/api/crags/roshka/sectors')
      .send({
        name: 'Main Wall',
        geo: { lat: 42.5, lon: 45.2 },
        routes: [{ name: 'Classic', grade: '6a' }],
      });
    expect(created.status).toBe(201);
    const other = await write()
      .post('/api/crags/roshka/sectors')
      .send({ name: 'Cave', geo: { lat: 42.4, lon: 45.1 } });
    expect(other.status).toBe(201);

    const sectorId = created.body.id as string;
    const routeId = created.body.routes[0].id as string;
    const renamed = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 1, name: 'North Wall' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.version).toBe(2);
    expect(renamed.body.name).toBe('North Wall');
    expect(renamed.body.geo).toEqual({ lat: 42.5, lon: 45.2 });
    expect(renamed.body.routes).toEqual([
      expect.objectContaining({
        id: routeId,
        name: 'Classic',
        sectorName: 'North Wall',
      }),
    ]);

    const recased = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 2, name: 'north wall' });
    expect(recased.status).toBe(200);
    expect(recased.body.name).toBe('north wall');
    expect(recased.body.routes[0].sectorName).toBe('north wall');

    const duplicate = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 3, name: 'cave' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toEqual({
      error: 'already_exists',
      message: 'A sector with this name already exists.',
    });

    const versionOnly = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 3 });
    expect(versionOnly.status).toBe(400);

    const assembled = await request(app).get('/api/crags/roshka');
    const sector = assembled.body.sectors.find((item: { id: string }) => item.id === sectorId);
    expect(sector.name).toBe('north wall');
    expect(sector.routes[0].sectorName).toBe('north wall');
  });

  it('patches sector details and clears fields that are set to null', async () => {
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
    const routeId = created.body.routes[0].id as string;

    const patched = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({
        version: 1,
        altitude: '2000m',
        approachTime: '30min',
        season: 'Apr; Jun; Aug - Oct',
        orientation: 'N, NW,',
        timeInSun: '08:00 - 11:00',
      });
    expect(patched.status).toBe(200);
    expect(patched.body).toEqual(expect.objectContaining({
      version: 2,
      name: 'Main Wall',
      altitude: '2000m',
      approachTime: '30min',
      season: 'Apr; Jun; Aug - Oct',
      orientation: 'N, NW,',
      timeInSun: '08:00 - 11:00',
      geo: { lat: 42.5, lon: 45.2 },
    }));
    expect(patched.body.routes).toEqual([
      expect.objectContaining({ id: routeId, name: 'Classic', sectorName: 'Main Wall' }),
    ]);

    const cleared = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 2, season: null, timeInSun: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.version).toBe(3);
    expect(cleared.body.season).toBeUndefined();
    expect(cleared.body.timeInSun).toBeUndefined();
    expect(cleared.body.altitude).toBe('2000m');
    expect(cleared.body.orientation).toBe('N, NW,');

    const blank = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({ version: 3, altitude: '   ' });
    expect(blank.status).toBe(400);

    const assembled = await request(app).get('/api/crags/roshka');
    const sector = assembled.body.sectors.find((item: { id: string }) => item.id === sectorId);
    expect(sector.season).toBeUndefined();
    expect(sector.altitude).toBe('2000m');
    expect(sector.routes[0].name).toBe('Classic');
  });

  it('replaces sector routes, assigns ids, and keeps a duplicate name', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const created = await write()
      .post('/api/crags/roshka/sectors')
      .send({
        name: 'Main Wall',
        routes: [{
          name: 'Classic',
          grade: '6a',
          rating: 2.5,
          ratingVotes: '10 votes',
          images: [{ imageFile: 'wall.jpg', routeIndex: 0 }],
          videos: [{ url: 'https://example.com/v', addedBy: 'Ada' }],
        }],
      });
    expect(created.status).toBe(201);
    const sectorId = created.body.id as string;
    const routeId = created.body.routes[0].id as string;

    const patched = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({
        version: 1,
        routes: [{
          id: routeId,
          name: 'Classic',
          grade: '6A+',
          height: 5,
          description: 'High start',
          tags: ['Crimpers'],
          rating: 2.5,
          ratingVotes: '10 votes',
          type: 'Boulder',
          sectorName: 'Somewhere',
          images: [{ imageFile: 'wall.jpg', routeIndex: 0 }],
          videos: [{ url: 'https://example.com/v', addedBy: 'Ada' }],
        }, {
          name: 'Direct',
          grade: '7A',
          height: 4.5,
          type: 'Sport',
        }],
      });
    expect(patched.status).toBe(200);
    expect(patched.body.version).toBe(2);
    expect(patched.body.routes[0]).toEqual(expect.objectContaining({
      id: routeId,
      name: 'Classic',
      grade: '6A+',
      height: 5,
      sectorName: 'Main Wall',
      description: 'High start',
      tags: ['Crimpers'],
      rating: 2.5,
      ratingVotes: '10 votes',
      type: 'Boulder',
      images: [{ imageFile: 'wall.jpg', routeIndex: 0 }],
      videos: [{ url: 'https://example.com/v', addedBy: 'Ada' }],
    }));
    expect(patched.body.routes[1]).toEqual(expect.objectContaining({
      name: 'Direct',
      grade: '7A',
      height: 4.5,
      type: 'Sport',
      sectorName: 'Main Wall',
    }));
    expect(patched.body.routes[1].id).toEqual(expect.any(String));
    expect(patched.body.routes[1].id).not.toBe(routeId);

    const renamed = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({
        version: 2,
        name: 'North Wall',
        routes: [{
          id: routeId,
          name: 'Classic',
          grade: '6A+',
          height: 5,
          images: [{ imageFile: 'wall.jpg', routeIndex: 0 }],
        }],
      });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe('North Wall');
    expect(renamed.body.routes).toEqual([
      expect.objectContaining({ id: routeId, sectorName: 'North Wall', height: 5 }),
    ]);

    const invalidHeight = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({
        version: 3,
        routes: [{ name: 'Direct', grade: '6A', height: 0 }],
      });
    expect(invalidHeight.status).toBe(400);

    const duplicate = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({
        version: 3,
        routes: [
          { name: 'Direct', grade: '6A' },
          { name: 'direct', grade: '' },
        ],
      });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.routes.map((route: { name: string; grade: string }) => ({
      name: route.name,
      grade: route.grade,
    }))).toEqual([
      { name: 'Direct', grade: '6A' },
      { name: 'direct', grade: '' },
    ]);

    const assembled = await request(app).get('/api/crags/roshka');
    const sector = assembled.body.sectors.find((item: { id: string }) => item.id === sectorId);
    expect(sector.routes.map((route: { name: string; grade: string }) => ({
      name: route.name,
      grade: route.grade,
    }))).toEqual([
      { name: 'Direct', grade: '6A' },
      { name: 'direct', grade: '' },
    ]);
  });

  it('rejects a route id repeated in one sector or used by another sector', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const main = await write().post('/api/crags/roshka/sectors').send({
      name: 'Main Wall',
      routes: [{ id: 'route-a', name: 'Classic', grade: '6a' }],
    });
    expect(main.status).toBe(201);

    const repeated = await write().patch(`/api/crags/roshka/sectors/${main.body.id}`).send({
      version: 1,
      routes: [
        { id: 'route-b', name: 'Classic', grade: '6a' },
        { id: 'route-b', name: 'Direct', grade: '6b' },
      ],
    });
    expect(repeated.status).toBe(400);
    expect(repeated.body.message).toBe('routes: each route id may appear only once');

    const taken = await write().post('/api/crags/roshka/sectors').send({
      name: 'Cave',
      routes: [{ id: 'route-a', name: 'Roof', grade: '7a' }],
    });
    expect(taken.status).toBe(409);
    expect(taken.body).toEqual({
      error: 'already_exists',
      message: 'A route with this id already exists in another sector.',
    });

    const cave = await write().post('/api/crags/roshka/sectors').send({ name: 'Cave' });
    expect(cave.status).toBe(201);
    const movedIn = await write().patch(`/api/crags/roshka/sectors/${cave.body.id}`).send({
      version: 1,
      routes: [{ id: 'route-a', name: 'Roof', grade: '7a' }],
    });
    expect(movedIn.status).toBe(409);
    expect(movedIn.body.error).toBe('already_exists');

    const kept = await write().patch(`/api/crags/roshka/sectors/${main.body.id}`).send({
      version: 1,
      routes: [{ id: 'route-a', name: 'Classic', grade: '6a+' }],
    });
    expect(kept.status).toBe(200);
  });

  it('rejects a case-insensitive duplicate sector name on create and replace', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await write().post('/api/crags').send({ name: 'Other', id: 'other' });

    const created = await write()
      .post('/api/crags/roshka/sectors')
      .send({
        name: 'Main Wall',
        geo: { lat: 42.5, lon: 45.2 },
        routes: [{ name: 'Classic', grade: '6a', sectorName: 'Old' }],
      });
    expect(created.status).toBe(201);
    expect(created.body.nameKey).toBeUndefined();
    expect(created.body.routes[0].sectorName).toBe('Main Wall');
    const sectorId = created.body.id as string;
    const routeId = created.body.routes[0].id as string;

    const sameCrag = await write()
      .post('/api/crags/roshka/sectors')
      .send({ name: 'main wall', geo: { lat: 42.4, lon: 45.1 } });
    expect(sameCrag.status).toBe(409);
    expect(sameCrag.body).toEqual({
      error: 'already_exists',
      message: 'A sector with this name already exists.',
    });

    const otherCrag = await write()
      .post('/api/crags/other/sectors')
      .send({ name: 'Main Wall', geo: { lat: 1, lon: 2 } });
    expect(otherCrag.status).toBe(201);

    const cave = await write()
      .post('/api/crags/roshka/sectors')
      .send({
        name: 'Cave',
        geo: { lat: 42.4, lon: 45.1 },
        routes: [{ name: 'Dark', grade: '6b', sectorName: 'Somewhere' }],
      });
    expect(cave.status).toBe(201);
    const caveId = cave.body.id as string;

    const taken = await write()
      .put(`/api/crags/roshka/sectors/${caveId}`)
      .send({
        version: 1,
        name: 'MAIN WALL',
        geo: { lat: 42.4, lon: 45.1 },
        routes: [{ name: 'Dark', grade: '6b', sectorName: 'Cave' }],
      });
    expect(taken.status).toBe(409);
    expect(taken.body).toEqual({
      error: 'already_exists',
      message: 'A sector with this name already exists.',
    });

    const recased = await write()
      .put(`/api/crags/roshka/sectors/${caveId}`)
      .send({
        version: 1,
        name: 'cave',
        geo: { lat: 42.4, lon: 45.1 },
        routes: [{ name: 'Dark', grade: '6b', sectorName: 'Cave' }],
      });
    expect(recased.status).toBe(200);
    expect(recased.body.name).toBe('cave');
    expect(recased.body.routes[0].sectorName).toBe('cave');

    const renamed = await write()
      .put(`/api/crags/roshka/sectors/${sectorId}`)
      .send({
        version: 1,
        name: 'North Wall',
        geo: { lat: 42.5, lon: 45.2 },
        routes: [{ id: routeId, name: 'Classic', grade: '6a', sectorName: 'Main Wall' }],
      });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe('North Wall');
    expect(renamed.body.routes[0]).toEqual(
      expect.objectContaining({ id: routeId, sectorName: 'North Wall' }),
    );
  });

  it('replaces topo images in display order', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const created = await write()
      .post('/api/crags/roshka/sectors')
      .send({
        name: 'Main Wall',
        routes: [{
          name: 'Classic',
          grade: '6a',
          images: [{
            imageFile: 'b.jpg',
            routeIndex: 0,
            line: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }],
          }],
        }],
        images: [
          { imageFile: 'a.jpg' },
          { imageFile: 'b.jpg' },
        ],
      });
    expect(created.status).toBe(201);
    const sectorId = created.body.id as string;

    const moved = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({
        version: 1,
        images: [
          { imageFile: 'b.jpg' },
          { imageFile: 'a.jpg' },
        ],
      });
    expect(moved.status).toBe(200);
    expect(moved.body.version).toBe(2);
    expect(moved.body.images).toEqual([
      { imageFile: 'b.jpg' },
      { imageFile: 'a.jpg' },
    ]);
    expect(moved.body.routes[0].images).toEqual([{
      imageFile: 'b.jpg',
      routeIndex: 0,
      line: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }],
    }]);

    const removed = await write()
      .patch(`/api/crags/roshka/sectors/${sectorId}`)
      .send({
        version: 2,
        images: [{ imageFile: 'a.jpg' }],
      });
    expect(removed.status).toBe(200);
    expect(removed.body.images).toEqual([{ imageFile: 'a.jpg' }]);
    expect(removed.body.routes[0]).toEqual({
      ...moved.body.routes[0],
      images: [],
    });
  });

  it('drops route links for a removed topo file and leaves the rest of the route', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const longVotes = 'Average rating 2.5 from 120 climbers';
    const route = {
      name: ' Classic ',
      grade: '6a ',
      sectorName: 'Main Wall',
      description: 'Steep',
      tags: ['Crimpers'],
      ratingVotes: longVotes,
      videos: [{ url: 'https://example.com/v', addedBy: '' }],
      images: [
        { imageFile: 'a.jpg', routeIndex: 0 },
        { imageFile: 'b.jpg', routeIndex: 1 },
      ],
    };
    await db.collection('sectors').insertOne({
      _id: 'wall-1',
      cragId: 'roshka',
      name: 'Main Wall',
      nameKey: 'main wall',
      geo: { lat: 42.5, lon: 45.2 },
      routes: [route, { ...route, name: 'Direct', images: [{ imageFile: 'b.jpg', routeIndex: 0 }] }],
      images: [
        { imageFile: 'a.jpg' },
        { imageFile: 'a.jpg' },
        { imageFile: 'b.jpg' },
      ],
      order: 0,
      version: 4,
      updatedAt: new Date(),
    });

    const keptDuplicate = await write()
      .patch('/api/crags/roshka/sectors/wall-1')
      .send({
        version: 4,
        images: [
          { imageFile: 'a.jpg' },
          { imageFile: 'b.jpg' },
        ],
      });
    expect(keptDuplicate.status).toBe(200);
    expect(keptDuplicate.body.routes[0]).toEqual(route);
    expect(keptDuplicate.body.routes[1].name).toBe('Direct');

    const removed = await write()
      .patch('/api/crags/roshka/sectors/wall-1')
      .send({
        version: 5,
        images: [{ imageFile: 'a.jpg' }],
      });
    expect(removed.status).toBe(200);
    expect(removed.body.routes[0]).toEqual({
      ...route,
      images: [{ imageFile: 'a.jpg', routeIndex: 0 }],
    });
    expect(removed.body.routes[0].id).toBeUndefined();
    expect(removed.body.routes[1]).toEqual({
      ...route,
      name: 'Direct',
      images: [],
    });
  });

  it('keeps one sector when two creates race for the same name', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const [first, second] = await Promise.all([
      write().post('/api/crags/roshka/sectors').send({ name: 'Cave', geo: { lat: 1, lon: 2 } }),
      write().post('/api/crags/roshka/sectors').send({ name: 'cave', geo: { lat: 3, lon: 4 } }),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 409]);
    const rejected = first.status === 409 ? first : second;
    expect(rejected.body).toEqual({
      error: 'already_exists',
      message: 'A sector with this name already exists.',
    });

    const assembled = await request(app).get('/api/crags/roshka');
    expect(assembled.body.sectors).toHaveLength(1);
  });

  it('rejects sector writes on an extracted crag', async () => {
    await db.collection('crags').insertOne({
      _id: 'roshka',
      name: 'Roshka',
      source: 'external',
      protocolVersion: 1,
      description: [],
      trails: [],
      markers: [],
      externalId: 'roshka-35366',
      version: 1,
      updatedAt: new Date(),
    });
    await db.collection('sectors').insertOne({
      _id: 'cave-1',
      cragId: 'roshka',
      name: 'Cave',
      geo: { lat: 44.1, lon: 6.2 },
      routes: [{
        id: 'route-1',
        externalId: '88421',
        name: 'Classic',
        grade: '6a',
        sectorName: 'Cave',
        description: '',
        tags: [],
        images: [],
      }],
      images: [],
      order: 0,
      externalId: 'cave-1',
      version: 3,
      updatedAt: new Date(),
    });

    const created = await write().post('/api/crags/roshka/sectors').send({
      name: 'New',
      geo: { lat: 44.2, lon: 6.3 },
    });
    expect(created.status).toBe(403);
    expect(created.body).toEqual({
      error: 'read_only',
      message: 'An extracted crag is read-only',
    });

    const replaced = await write().put('/api/crags/roshka/sectors/cave-1').send({
      version: 3,
      name: 'Renamed',
      geo: { lat: 44.1, lon: 6.2 },
    });
    expect(replaced.status).toBe(403);
    expect(replaced.body.error).toBe('read_only');

    const removed = await write().delete('/api/crags/roshka/sectors/cave-1?version=3');
    expect(removed.status).toBe(403);
    expect(removed.body.error).toBe('read_only');

    const patched = await write().patch('/api/crags/roshka/sectors/cave-1').send({
      version: 3,
      geo: { lat: 44.2, lon: 6.3 },
    });
    expect(patched.status).toBe(403);
    expect(patched.body.error).toBe('read_only');

    const cragPatch = await write().patch('/api/crags/roshka').send({
      version: 1,
      markers: [{ type: 'parking_space', info: 'Lot', geo: { lat: 44, lon: 6 } }],
    });
    expect(cragPatch.status).toBe(403);
    expect(cragPatch.body).toEqual({
      error: 'read_only',
      message: 'An extracted crag is read-only',
    });

    const renamed = await write().patch('/api/crags/roshka/settings').send({
      version: 1,
      name: 'Renamed',
    });
    expect(renamed.status).toBe(403);
    expect(renamed.body.error).toBe('read_only');

    const assembled = await request(app).get('/api/crags/roshka');
    expect(assembled.status).toBe(200);
    expect(assembled.body.name).toBe('Roshka');
    expect(assembled.body.version).toBe(1);
    expect(assembled.body.markers).toEqual([]);
    expect(assembled.body.externalId).toBeUndefined();
    expect(assembled.body.sectors).toMatchObject([{ id: 'cave-1', name: 'Cave', version: 3 }]);
    expect(assembled.body.sectors[0].externalId).toBeUndefined();
    expect(assembled.body.sectors[0].routes[0]).toMatchObject({
      id: 'route-1',
      name: 'Classic',
    });
    expect(assembled.body.sectors[0].routes[0].externalId).toBeUndefined();

    const catalog = await request(app).get('/api/crags');
    expect(catalog.body).toEqual([
      {
        id: 'roshka',
        cragName: 'Roshka',
        source: 'external',
        sectorCount: 1,
        published: true,
        version: 1,
        updatedAt: expect.any(String),
      },
    ]);
  });

  it('keeps a route external id in storage and omits it from the response', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await db.collection('sectors').insertOne({
      _id: 'wall-1',
      cragId: 'roshka',
      name: 'Main Wall',
      nameKey: 'main wall',
      geo: null,
      routes: [{
        id: 'route-1',
        externalId: '88421',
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

    const patched = await write().patch('/api/crags/roshka/sectors/wall-1').send({
      version: 1,
      routes: [{ id: 'route-1', name: 'Direct', grade: '7a' }],
    });
    expect(patched.status).toBe(200);
    expect(patched.body.routes[0]).toMatchObject({
      id: 'route-1',
      name: 'Direct',
      grade: '7a',
    });
    expect(patched.body.routes[0].externalId).toBeUndefined();

    const stored = await db.collection('sectors').findOne({ _id: 'wall-1' });
    expect(stored?.routes?.[0]).toMatchObject({
      id: 'route-1',
      externalId: '88421',
      name: 'Direct',
    });
  });

  it('keeps explorer sectors in insert order across delete and GPX', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    for (const name of ['Sector 10', 'Cave', 'Sector 2']) {
      const created = await write().post('/api/crags/roshka/sectors').send({
        name,
        geo: { lat: 44.1, lon: 6.2 },
      });
      expect(created.status).toBe(201);
      expect(created.body.order).toBeUndefined();
    }

    const assembled = await request(app).get('/api/crags/roshka');
    expect(assembled.body.sectors.map((sector: { name: string }) => sector.name)).toEqual([
      'Sector 10',
      'Cave',
      'Sector 2',
    ]);
    expect(assembled.body.sectors[0].order).toBeUndefined();

    const gpx = await request(app).get('/api/crags/roshka/gpx');
    expect(gpx.status).toBe(200);
    const waypointNames = [...gpx.text.matchAll(/<wpt\b[^>]*>[\s\S]*?<name>([^<]*)<\/name>/g)].map(
      (match) => match[1],
    );
    expect(waypointNames).toEqual(['Sector 10', 'Cave', 'Sector 2']);

    const cave = assembled.body.sectors[1];
    const renamed = await write().put(`/api/crags/roshka/sectors/${cave.id}`).send({
      version: cave.version,
      name: 'Zebra',
      geo: { lat: 44.1, lon: 6.2 },
    });
    expect(renamed.status).toBe(200);
    const afterRename = await request(app).get('/api/crags/roshka');
    expect(afterRename.body.sectors.map((sector: { name: string }) => sector.name)).toEqual([
      'Sector 10',
      'Zebra',
      'Sector 2',
    ]);

    const removed = await write().delete(`/api/crags/roshka/sectors/${cave.id}?version=${renamed.body.version}`);
    expect(removed.status).toBe(204);
    const added = await write().post('/api/crags/roshka/sectors').send({
      name: 'Alpha',
      geo: { lat: 44.2, lon: 6.3 },
    });
    expect(added.status).toBe(201);

    const after = await request(app).get('/api/crags/roshka');
    expect(after.body.sectors.map((sector: { name: string }) => sector.name)).toEqual([
      'Sector 10',
      'Sector 2',
      'Alpha',
    ]);
  });
});
