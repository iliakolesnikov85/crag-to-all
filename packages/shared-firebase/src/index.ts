export {
  deleteFirebaseUser,
  findFirebaseUserByEmail,
  getFirebaseUsersByUid,
  setFirebaseUserDisabled,
  setFirebaseUserName,
  setSuperadminClaim,
  verifyFirebaseIdToken,
} from './firebase/auth';
export type { FirebaseAuthProfile } from './firebase/auth';

export {
  FirebaseStorageService,
  IMAGE_OBJECT_CACHE_CONTROL,
  getFirebaseStorage,
  initializeFirebase,
} from './firebase/storage';

export type { OpenTopoPackStorage } from './opentopo/packStorage';
export { publishOpenTopoPack } from './opentopo/publishOpenTopoPack';
export { OpenTopoUnavailableError, syncOpenTopoTiles } from './opentopo/syncOpenTopoTiles';
export type { PreparedOpenTopoPack } from './opentopo/syncOpenTopoTiles';

export { applyFirebaseEnv, readCloudConfig } from './config/cloudConfig';
export type { CloudConfig, FirebaseSettings, ReadCloudConfigOptions } from './config/cloudConfig';

export { connectMongo } from './mongo/connectMongo';
export type { MongoSettings } from './mongo/connectMongo';
export type {
  AscentDocument,
  AscentRouteSnapshot,
  CragDocument,
  CragMemberDocument,
  DeletedAccountDocument,
  RateLimitDocument,
  RouteCommentDocument,
  SectorDocument,
  StoredRoute,
  UserProfileDocument,
} from './mongo/documents';

// Consumers use these instead of their own `mongodb` copy, so sessions and
// `ObjectId`s match the driver that connectMongo returns.
export { BSON, MongoClient } from 'mongodb';
export type { ClientSession, Db, Document, Filter, WithId } from 'mongodb';
