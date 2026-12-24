import type { Db } from '@crag-to-all/shared-firebase';
import type { Express } from 'express';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { TEST_EMAIL, useApiServer } from '../../test/apiServer';
import type { AuthAccountProfile, AuthCaller, AuthDirectory } from '../../types';
import { createApp } from '../app';

function bindFrom(target: object, prop: string | symbol): unknown {
  const value: unknown = Reflect.get(target, prop, target);
  return typeof value === 'function' ? value.bind(target) : value;
}

/**
 * Runs `between` once, right after the API reads this user's membership row,
 * so a test can change the row between the role check and the write.
 */
function afterMemberRead(db: Db, userId: string, between: () => Promise<unknown>): Db {
  const members = db.collection('crag_members');
  const findOne = members.findOne.bind(members) as (...args: unknown[]) => Promise<unknown>;
  let pending = true;
  const racyMembers = new Proxy(members, {
    get(target, prop) {
      if (prop !== 'findOne') return bindFrom(target, prop);
      return async (filter: { userId?: unknown }, ...rest: unknown[]) => {
        const found = await findOne(filter, ...rest);
        if (pending && filter.userId === userId) {
          pending = false;
          await between();
        }
        return found;
      };
    },
  });
  return new Proxy(db, {
    get(target, prop) {
      if (prop !== 'collection') return bindFrom(target, prop);
      return (name: string) => (name === 'crag_members' ? racyMembers : target.collection(name));
    },
  });
}

describe('member routes', () => {
  const server = useApiServer();
  const { write, appFor } = server;
  let db!: Db;
  let app!: Express;

  beforeAll(() => {
    db = server.db;
    app = server.app;
  });

  function listedMember(userId: string, role: 'owner' | 'admin') {
    return { userId, role, email: null, name: null };
  }

  function directoryFor(profiles: readonly AuthAccountProfile[]): AuthDirectory {
    return {
      async findByEmail(email) {
        return profiles.find((profile) => profile.email === email) ?? null;
      },
      async getByUids(uids) {
        const wanted = new Set(uids);
        return profiles.filter((profile) => wanted.has(profile.uid));
      },
      async setName() {},
      async setDisabled() {},
      async deleteUser() {},
    };
  }

  it('stores one membership per crag and user', async () => {
    const members = db.collection('crag_members');
    await members.insertOne({ cragId: 'roshka', userId: 'user-a', role: 'owner' });
    await members.insertOne({ cragId: 'roshka', userId: 'user-b', role: 'admin' });
    await expect(
      members.insertOne({ cragId: 'roshka', userId: 'user-a', role: 'admin' }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('lets a superadmin grant owners and admins and remove the last owner', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await db.collection('crag_members').insertOne({
      cragId: 'other',
      userId: 'elsewhere',
      role: 'owner',
    });

    const empty = await write().get('/api/crags/roshka/members');
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual([]);

    const owner = await write().put('/api/crags/roshka/members/owner-a').send({ role: 'owner' });
    expect(owner.status).toBe(200);
    expect(owner.body).toEqual({ userId: 'owner-a', role: 'owner' });

    const secondOwner = await write()
      .put('/api/crags/roshka/members/owner-b')
      .send({ role: 'owner' });
    expect(secondOwner.status).toBe(200);
    expect(secondOwner.body).toEqual({ userId: 'owner-b', role: 'owner' });

    const admin = await write().put('/api/crags/roshka/members/admin-user').send({ role: 'admin' });
    expect(admin.status).toBe(200);
    expect(admin.body).toEqual({ userId: 'admin-user', role: 'admin' });

    const demoted = await write().put('/api/crags/roshka/members/owner-a').send({ role: 'admin' });
    expect(demoted.status).toBe(200);
    expect(demoted.body).toEqual({ userId: 'owner-a', role: 'admin' });
    expect(await db.collection('crag_members').countDocuments({ cragId: 'roshka', userId: 'owner-a' })).toBe(1);

    const listed = await write().get('/api/crags/roshka/members');
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([
      listedMember('admin-user', 'admin'),
      listedMember('owner-a', 'admin'),
      listedMember('owner-b', 'owner'),
    ]);

    const removedAdmin = await write().delete('/api/crags/roshka/members/admin-user');
    expect(removedAdmin.status).toBe(204);
    const removedOwner = await write().delete('/api/crags/roshka/members/owner-b');
    expect(removedOwner.status).toBe(204);
    const removedLast = await write().delete('/api/crags/roshka/members/owner-a');
    expect(removedLast.status).toBe(204);

    const after = await write().get('/api/crags/roshka/members');
    expect(after.status).toBe(200);
    expect(after.body).toEqual([]);
    expect(await db.collection('crag_members').countDocuments({ cragId: 'other' })).toBe(1);

    const missing = await write().delete('/api/crags/roshka/members/owner-a');
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'not_found', message: 'member not found' });
  });

  it('lets an owner grant and remove admins but not owners', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await db.collection('crag_members').insertMany([
      { cragId: 'roshka', userId: 'owner-user', role: 'owner' },
      { cragId: 'roshka', userId: 'other-owner', role: 'owner' },
      { cragId: 'roshka', userId: 'admin-user', role: 'admin' },
    ]);
    const ownerApp = appFor({
      uid: 'owner-user',
      email: 'owner@example.com',
      emailVerified: true,
      superadmin: false,
    });
    const authz = { Authorization: 'Bearer owner-token' };

    const listed = await request(ownerApp).get('/api/crags/roshka/members').set(authz);
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([
      listedMember('admin-user', 'admin'),
      listedMember('other-owner', 'owner'),
      listedMember('owner-user', 'owner'),
    ]);

    const granted = await request(ownerApp)
      .put('/api/crags/roshka/members/new-admin')
      .set(authz)
      .send({ role: 'admin' });
    expect(granted.status).toBe(200);
    expect(granted.body).toEqual({ userId: 'new-admin', role: 'admin' });

    const refreshed = await request(ownerApp)
      .put('/api/crags/roshka/members/admin-user')
      .set(authz)
      .send({ role: 'admin' });
    expect(refreshed.status).toBe(200);

    const promote = await request(ownerApp)
      .put('/api/crags/roshka/members/new-owner')
      .set(authz)
      .send({ role: 'owner' });
    expect(promote.status).toBe(403);
    expect(promote.body).toEqual({ error: 'forbidden' });

    const demoteOther = await request(ownerApp)
      .put('/api/crags/roshka/members/other-owner')
      .set(authz)
      .send({ role: 'admin' });
    expect(demoteOther.status).toBe(403);
    expect(demoteOther.body).toEqual({ error: 'forbidden' });

    const demoteSelf = await request(ownerApp)
      .put('/api/crags/roshka/members/owner-user')
      .set(authz)
      .send({ role: 'admin' });
    expect(demoteSelf.status).toBe(403);
    expect(demoteSelf.body).toEqual({ error: 'forbidden' });

    const removeOwner = await request(ownerApp).delete('/api/crags/roshka/members/other-owner').set(authz);
    expect(removeOwner.status).toBe(403);
    expect(removeOwner.body).toEqual({ error: 'forbidden' });

    const removeSelf = await request(ownerApp).delete('/api/crags/roshka/members/owner-user').set(authz);
    expect(removeSelf.status).toBe(403);
    expect(removeSelf.body).toEqual({ error: 'forbidden' });

    const removeAdmin = await request(ownerApp).delete('/api/crags/roshka/members/admin-user').set(authz);
    expect(removeAdmin.status).toBe(204);

    const stored = await db.collection('crag_members').find({ cragId: 'roshka' }).sort({ userId: 1 }).toArray();
    expect(stored.map((member) => ({ userId: member.userId, role: member.role }))).toEqual([
      { userId: 'new-admin', role: 'admin' },
      { userId: 'other-owner', role: 'owner' },
      { userId: 'owner-user', role: 'owner' },
    ]);
  });

  it('forbids an owner setting admin on a user promoted to owner during the request', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await db.collection('crag_members').insertOne({ cragId: 'roshka', userId: 'owner-user', role: 'owner' });
    // A superadmin promotes the target after this request checked it and found no row.
    const racyDb = afterMemberRead(db, 'target-user', () =>
      db.collection('crag_members').insertOne({ cragId: 'roshka', userId: 'target-user', role: 'owner' }),
    );
    const ownerApp = createApp(racyDb, {
      auth: {
        async verifyIdToken() {
          return { uid: 'owner-user', email: 'owner@example.com', emailVerified: true, superadmin: false };
        },
      },
    });

    const res = await request(ownerApp)
      .put('/api/crags/roshka/members/target-user')
      .set({ Authorization: 'Bearer owner-token' })
      .send({ role: 'admin' });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'forbidden' });

    const stored = await db.collection('crag_members').find({ cragId: 'roshka', userId: 'target-user' }).toArray();
    expect(stored.map((member) => member.role)).toEqual(['owner']);
  });

  it('lets an admin list members but not change them', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await db.collection('crag_members').insertMany([
      { cragId: 'roshka', userId: 'owner-user', role: 'owner' },
      { cragId: 'roshka', userId: 'admin-user', role: 'admin' },
    ]);
    const adminApp = appFor({
      uid: 'admin-user',
      email: 'admin@example.com',
      emailVerified: true,
      superadmin: false,
    });
    const authz = { Authorization: 'Bearer admin-token' };
    const before = await db.collection('crag_members').countDocuments({ cragId: 'roshka' });

    const listed = await request(adminApp).get('/api/crags/roshka/members').set(authz);
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([
      listedMember('admin-user', 'admin'),
      listedMember('owner-user', 'owner'),
    ]);

    const granted = await request(adminApp)
      .put('/api/crags/roshka/members/new-admin')
      .set(authz)
      .send({ role: 'admin' });
    expect(granted.status).toBe(403);
    expect(granted.body).toEqual({ error: 'forbidden' });

    const removed = await request(adminApp).delete('/api/crags/roshka/members/owner-user').set(authz);
    expect(removed.status).toBe(403);
    expect(removed.body).toEqual({ error: 'forbidden' });

    const lookup = await request(adminApp)
      .get('/api/crags/roshka/accounts')
      .query({ email: 'owner@example.com' })
      .set(authz);
    expect(lookup.status).toBe(403);
    expect(lookup.body).toEqual({ error: 'forbidden' });

    expect(await db.collection('crag_members').countDocuments({ cragId: 'roshka' })).toBe(before);
  });

  it('rejects membership routes from a signed-in user with no membership', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await db.collection('crag_members').insertOne({
      cragId: 'roshka',
      userId: 'owner-user',
      role: 'owner',
    });
    const callerApp = appFor({
      uid: 'stranger',
      email: 'stranger@example.com',
      emailVerified: true,
      superadmin: false,
    });
    const authz = { Authorization: 'Bearer stranger-token' };
    const before = await db.collection('crag_members').countDocuments({ cragId: 'roshka' });

    const listed = await request(callerApp).get('/api/crags/roshka/members').set(authz);
    expect(listed.status).toBe(403);
    expect(listed.body).toEqual({ error: 'forbidden' });

    const granted = await request(callerApp)
      .put('/api/crags/roshka/members/new-admin')
      .set(authz)
      .send({ role: 'admin' });
    expect(granted.status).toBe(403);
    expect(granted.body).toEqual({ error: 'forbidden' });

    const removed = await request(callerApp).delete('/api/crags/roshka/members/owner-user').set(authz);
    expect(removed.status).toBe(403);
    expect(removed.body).toEqual({ error: 'forbidden' });

    const missing = await request(callerApp).delete('/api/crags/roshka/members/missing-user').set(authz);
    expect(missing.status).toBe(403);
    expect(missing.body).toEqual({ error: 'forbidden' });

    expect(await db.collection('crag_members').countDocuments({ cragId: 'roshka' })).toBe(before);
  });

  it('fills member names and emails from the Auth directory', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await db.collection('crag_members').insertMany([
      { cragId: 'roshka', userId: 'known-user', role: 'admin' },
      { cragId: 'roshka', userId: 'missing-user', role: 'owner' },
    ]);
    const directory = directoryFor([
      {
        uid: 'known-user',
        email: 'known@example.com',
        emailVerified: true,
        name: 'Known Climber',
      },
    ]);
    const callerApp = appFor({
      uid: 'test-user',
      email: TEST_EMAIL,
      emailVerified: true,
      superadmin: true,
    }, directory);

    const listed = await request(callerApp)
      .get('/api/crags/roshka/members')
      .set('Authorization', 'Bearer test-token');
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([
      { userId: 'known-user', role: 'admin', email: 'known@example.com', name: 'Known Climber' },
      { userId: 'missing-user', role: 'owner', email: null, name: null },
    ]);
  });

  it('looks up a verified account by email and hides missing or unverified accounts', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const directory = directoryFor([
      {
        uid: 'verified-user',
        email: 'verified@example.com',
        emailVerified: true,
        name: 'Verified User',
      },
      {
        uid: 'pending-user',
        email: 'pending@example.com',
        emailVerified: false,
        name: 'Pending User',
      },
    ]);
    const ownerApp = appFor({
      uid: 'owner-user',
      email: 'owner@example.com',
      emailVerified: true,
      superadmin: false,
    }, directory);
    await db.collection('crag_members').insertOne({
      cragId: 'roshka',
      userId: 'owner-user',
      role: 'owner',
    });
    const authz = { Authorization: 'Bearer owner-token' };
    const missingMessage = { error: 'not_found', message: 'No verified account uses that email' };

    const found = await request(ownerApp)
      .get('/api/crags/roshka/accounts')
      .query({ email: '  Verified@Example.com ' })
      .set(authz);
    expect(found.status).toBe(200);
    expect(found.body).toEqual({
      uid: 'verified-user',
      email: 'verified@example.com',
      name: 'Verified User',
    });

    const pending = await request(ownerApp)
      .get('/api/crags/roshka/accounts')
      .query({ email: 'pending@example.com' })
      .set(authz);
    expect(pending.status).toBe(404);
    expect(pending.body).toEqual(missingMessage);

    const unknown = await request(ownerApp)
      .get('/api/crags/roshka/accounts')
      .query({ email: 'missing@example.com' })
      .set(authz);
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual(missingMessage);

    const invalid = await request(ownerApp)
      .get('/api/crags/roshka/accounts')
      .query({ email: 'not-an-email' })
      .set(authz);
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toBe('invalid_request');

    const otherOwner = appFor({
      uid: 'other-owner',
      email: 'other@example.com',
      emailVerified: true,
      superadmin: false,
    }, directory);
    await db.collection('crag_members').insertOne({
      cragId: 'other',
      userId: 'other-owner',
      role: 'owner',
    });
    const otherCrag = await request(otherOwner)
      .get('/api/crags/roshka/accounts')
      .query({ email: 'verified@example.com' })
      .set('Authorization', 'Bearer other-token');
    expect(otherCrag.status).toBe(403);
    expect(otherCrag.body).toEqual({ error: 'forbidden' });

    const unconfigured = await write().get('/api/crags/roshka/accounts').query({ email: 'verified@example.com' });
    expect(unconfigured.status).toBe(503);
    expect(unconfigured.body.error).toBe('accounts_unavailable');

    const failing: AuthDirectory = {
      async findByEmail() {
        throw new Error('auth down');
      },
      async getByUids() {
        throw new Error('auth down');
      },
      async setName() {
        throw new Error('auth down');
      },
      async setDisabled() {
        throw new Error('auth down');
      },
      async deleteUser() {
        throw new Error('auth down');
      },
    };
    const failingApp = appFor({
      uid: 'owner-user',
      email: 'owner@example.com',
      emailVerified: true,
      superadmin: false,
    }, failing);
    const failedLookup = await request(failingApp)
      .get('/api/crags/roshka/accounts')
      .query({ email: 'verified@example.com' })
      .set(authz);
    expect(failedLookup.status).toBe(502);
    expect(failedLookup.body.error).toBe('accounts_failed');

    const failedList = await request(failingApp)
      .get('/api/crags/roshka/members')
      .set(authz);
    expect(failedList.status).toBe(502);
    expect(failedList.body.error).toBe('accounts_failed');
  });

  it('rejects membership routes when the caller owns a different crag', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    await db.collection('crag_members').insertOne({
      cragId: 'other',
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
      .get('/api/crags/roshka/members')
      .set('Authorization', 'Bearer owner-token');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'forbidden' });
  });

  it('manages members of an extracted crag with the same role rules', async () => {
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
    const authz = { Authorization: 'Bearer member-token' };
    const callerFor = (uid: string): AuthCaller => ({
      uid,
      email: `${uid}@example.com`,
      emailVerified: true,
      superadmin: false,
    });

    const grantedOwner = await write().put('/api/crags/roshka/members/owner-user').send({ role: 'owner' });
    expect(grantedOwner.status).toBe(200);
    expect(grantedOwner.body).toEqual({ userId: 'owner-user', role: 'owner' });

    const ownerApp = appFor(callerFor('owner-user'));
    const grantedAdmin = await request(ownerApp)
      .put('/api/crags/roshka/members/admin-user')
      .set(authz)
      .send({ role: 'admin' });
    expect(grantedAdmin.status).toBe(200);

    const ownerList = await request(ownerApp).get('/api/crags/roshka/members').set(authz);
    expect(ownerList.status).toBe(200);
    expect(ownerList.body).toEqual([
      listedMember('admin-user', 'admin'),
      listedMember('owner-user', 'owner'),
    ]);

    // The lookup gets past the crag check; this app has no account directory.
    const lookup = await request(ownerApp)
      .get('/api/crags/roshka/accounts')
      .query({ email: 'someone@example.com' })
      .set(authz);
    expect(lookup.status).toBe(503);

    const adminApp = appFor(callerFor('admin-user'));
    const adminList = await request(adminApp).get('/api/crags/roshka/members').set(authz);
    expect(adminList.status).toBe(200);
    const adminGrant = await request(adminApp)
      .put('/api/crags/roshka/members/other-user')
      .set(authz)
      .send({ role: 'admin' });
    expect(adminGrant.status).toBe(403);
    expect(adminGrant.body).toEqual({ error: 'forbidden' });

    const ownerPromotes = await request(ownerApp)
      .put('/api/crags/roshka/members/admin-user')
      .set(authz)
      .send({ role: 'owner' });
    expect(ownerPromotes.status).toBe(403);

    const strangerList = await request(appFor(callerFor('stranger')))
      .get('/api/crags/roshka/members')
      .set(authz);
    expect(strangerList.status).toBe(403);

    const removed = await request(ownerApp)
      .delete('/api/crags/roshka/members/admin-user')
      .set(authz);
    expect(removed.status).toBe(204);
    expect(await db.collection('crag_members').countDocuments({ cragId: 'roshka' })).toBe(1);
  });

  it('returns 404 for membership routes when the crag is missing', async () => {
    const listed = await write().get('/api/crags/missing/members');
    expect(listed.status).toBe(404);
    expect(listed.body).toEqual({ error: 'not_found', message: 'crag not found' });

    const lookup = await write().get('/api/crags/missing/accounts').query({ email: 'a@b.co' });
    expect(lookup.status).toBe(404);
    expect(lookup.body).toEqual({ error: 'not_found', message: 'crag not found' });

    const granted = await write().put('/api/crags/missing/members/user-a').send({ role: 'admin' });
    expect(granted.status).toBe(404);
    expect(granted.body).toEqual({ error: 'not_found', message: 'crag not found' });

    const removed = await write().delete('/api/crags/missing/members/user-a');
    expect(removed.status).toBe(404);
    expect(removed.body).toEqual({ error: 'not_found', message: 'crag not found' });
    expect(await db.collection('crag_members').countDocuments()).toBe(0);
  });

  it('returns the caller memberships at sign-in', async () => {
    await db.collection('crag_members').insertMany([
      { cragId: 'roshka', userId: 'owner-user', role: 'owner' },
      { cragId: 'other', userId: 'owner-user', role: 'owner' },
      { cragId: 'roshka', userId: 'admin-user', role: 'admin' },
    ]);

    const anonymous = await request(app).get('/api/me/memberships');
    expect(anonymous.status).toBe(401);
    expect(anonymous.body).toEqual({ error: 'unauthorized' });

    const strangerApp = appFor({
      uid: 'stranger',
      email: 'stranger@example.com',
      emailVerified: true,
      superadmin: false,
    });
    const stranger = await request(strangerApp)
      .get('/api/me/memberships')
      .set('Authorization', 'Bearer stranger-token');
    expect(stranger.status).toBe(200);
    expect(stranger.body).toEqual({ memberships: [] });

    const ownerApp = appFor({
      uid: 'owner-user',
      email: 'owner@example.com',
      emailVerified: true,
      superadmin: false,
    });
    const owner = await request(ownerApp)
      .get('/api/me/memberships')
      .set('Authorization', 'Bearer owner-token');
    expect(owner.status).toBe(200);
    expect(owner.body).toEqual({
      memberships: [
        { cragId: 'other', role: 'owner' },
        { cragId: 'roshka', role: 'owner' },
      ],
    });

    const adminApp = appFor({
      uid: 'admin-user',
      email: 'admin@example.com',
      emailVerified: true,
      superadmin: false,
    });
    const admin = await request(adminApp)
      .get('/api/me/memberships')
      .set('Authorization', 'Bearer admin-token');
    expect(admin.status).toBe(200);
    expect(admin.body).toEqual({
      memberships: [{ cragId: 'roshka', role: 'admin' }],
    });
  });

  it('rejects a membership role other than owner or admin', async () => {
    await write().post('/api/crags').send({ name: 'Roshka', id: 'roshka' });
    const res = await write().put('/api/crags/roshka/members/user-a').send({ role: 'editor' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_request');
    expect(await db.collection('crag_members').countDocuments()).toBe(0);
  });
});
