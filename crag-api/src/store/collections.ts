import type { AuditEntry } from '@crag-to-all/shared-crag';
import type {
  AscentDocument,
  CragDocument,
  CragMemberDocument,
  Db,
  DeletedAccountDocument,
  RateLimitDocument,
  RouteCommentDocument,
  SectorDocument,
  UserProfileDocument,
} from '@crag-to-all/shared-firebase';
import { isDuplicateKeyError } from '../http/errors';

const CRAGS = 'crags';
const SECTORS = 'sectors';
const CRAG_MEMBERS = 'crag_members';
const AUDIT_LOG = 'audit_log';
const ASCENTS = 'ascents';
const ROUTE_COMMENTS = 'route_comments';
const USER_PROFILES = 'user_profiles';
const RATE_LIMITS = 'rate_limits';
const DELETED_ACCOUNTS = 'deleted_accounts';
const DUPLICATE_SECTOR_NAMES =
  'Sector names must be unique within a crag, ignoring case. Resolve duplicate sector names and retry.';
const DUPLICATE_ROUTE_IDS =
  'Route ids must be unique across all sectors. Resolve duplicate route ids and retry.';

export function cragsCol(db: Db) {
  return db.collection<CragDocument>(CRAGS);
}

export function sectorsCol(db: Db) {
  return db.collection<SectorDocument>(SECTORS);
}

export function membersCol(db: Db) {
  return db.collection<CragMemberDocument>(CRAG_MEMBERS);
}

export function auditCol(db: Db) {
  return db.collection<AuditEntry>(AUDIT_LOG);
}

export function ascentsCol(db: Db) {
  return db.collection<AscentDocument>(ASCENTS);
}

export function routeCommentsCol(db: Db) {
  return db.collection<RouteCommentDocument>(ROUTE_COMMENTS);
}

export function userProfilesCol(db: Db) {
  return db.collection<UserProfileDocument>(USER_PROFILES);
}

export function rateLimitsCol(db: Db) {
  return db.collection<RateLimitDocument>(RATE_LIMITS);
}

export function deletedAccountsCol(db: Db) {
  return db.collection<DeletedAccountDocument>(DELETED_ACCOUNTS);
}

export function now(): Date {
  return new Date();
}

export async function ensureIndexes(db: Db): Promise<void> {
  await cragsCol(db).createIndex(
    { externalId: 1 },
    {
      unique: true,
      partialFilterExpression: { externalId: { $type: 'string' } },
    },
    undefined,
  );
  await sectorsCol(db).createIndex({ cragId: 1 });
  try {
    await sectorsCol(db).createIndex(
      { cragId: 1, nameKey: 1 },
      {
        unique: true,
        partialFilterExpression: { nameKey: { $type: 'string' } },
      },
      undefined,
    );
  } catch (error) {
    // Startup stops and logs the error once, with the duplicate key as its cause.
    if (!isDuplicateKeyError(error)) throw error;
    throw Object.assign(new Error(DUPLICATE_SECTOR_NAMES), { cause: error });
  }
  // A route id names one route across all crags, so other data can refer to it.
  // Unique only between documents: request validation rejects a repeat in one sector.
  try {
    await sectorsCol(db).createIndex(
      { 'routes.id': 1 },
      {
        unique: true,
        partialFilterExpression: { 'routes.id': { $type: 'string' } },
      },
      undefined,
    );
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    throw Object.assign(new Error(DUPLICATE_ROUTE_IDS), { cause: error });
  }
  await membersCol(db).createIndex({ userId: 1 });
  await membersCol(db).createIndex({ cragId: 1, userId: 1 }, { unique: true }, undefined);
  // Newest first, overall and by crag, actor, actor email, target, route
  // sub-action, or route. _id breaks ties for the page cursor.
  await auditCol(db).createIndexes([
    { key: { ts: -1, _id: -1 } },
    { key: { cragId: 1, ts: -1, _id: -1 } },
    { key: { 'actor.uid': 1, ts: -1, _id: -1 } },
    { key: { 'actor.email': 1, ts: -1, _id: -1 } },
    { key: { 'target.id': 1, ts: -1, _id: -1 } },
    { key: { 'subChanges.action': 1, ts: -1, _id: -1 } },
    { key: { 'subChanges.id': 1, ts: -1, _id: -1 } },
  ]);
  // A user's logbook, newest day first. A route's feed, by its id or, once the
  // id changed, by its upstream id. The crag's ascent counts by crag id. The
  // moderation activity, the latest written or edited first, overall and by author.
  await ascentsCol(db).createIndexes([
    { key: { uid: 1, date: -1, createdAt: -1 } },
    { key: { routeId: 1, date: -1, createdAt: -1 } },
    { key: { cragId: 1, routeExternalId: 1 } },
    { key: { updatedAt: -1, _id: -1 } },
    { key: { uid: 1, updatedAt: -1, _id: -1 } },
  ]);
  // A route's comments, by its id or, once the id changed, by its upstream id.
  // The moderation activity, as for ascents.
  await routeCommentsCol(db).createIndexes([
    { key: { routeId: 1, createdAt: -1 } },
    {
      key: { cragId: 1, routeExternalId: 1 },
      partialFilterExpression: { routeExternalId: { $type: 'string' } },
    },
    { key: { updatedAt: -1, _id: -1 } },
    { key: { uid: 1, updatedAt: -1, _id: -1 } },
  ]);
  // A window's counter goes once the window is over.
  await rateLimitsCol(db).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }, undefined);
  // A deleted account's mark goes once its last ID token has expired.
  await deletedAccountsCol(db).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }, undefined);
}
