import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getFirebaseStorage, initializeFirebase } from './storage';

const bucket = vi.hoisted(() => ({
  getFiles: vi.fn(),
  file: vi.fn(),
}));

vi.mock('./admin', () => ({ getAdminApp: () => ({}) }));
vi.mock('firebase-admin/storage', () => ({ getStorage: () => ({ bucket: () => bucket }) }));

describe('FirebaseStorageService', () => {
  beforeAll(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    initializeFirebase();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists file names relative to the prefix and skips folder entries', async () => {
    bucket.getFiles.mockResolvedValue([[
      { name: 'backups/mongo/' },
      { name: 'backups/mongo/2026-11-30T21-00-00Z.json.gz' },
      { name: 'backups/mongo/2026-12-01T21-00-00Z.json.gz' },
    ]]);

    expect(await getFirebaseStorage().listFiles('backups/mongo/')).toEqual([
      '2026-11-30T21-00-00Z.json.gz',
      '2026-12-01T21-00-00Z.json.gz',
    ]);
    expect(bucket.getFiles).toHaveBeenCalledWith({ prefix: 'backups/mongo/' });
  });

  it('passes ignoreNotFound to the delete only when asked', async () => {
    const remove = vi.fn(async (_options: { ignoreNotFound?: boolean }) => {});
    bucket.file.mockReturnValue({ delete: remove });

    await getFirebaseStorage().deleteFile('backups/mongo/old.json.gz', { ignoreNotFound: true });
    expect(bucket.file).toHaveBeenLastCalledWith('backups/mongo/old.json.gz');
    expect(remove).toHaveBeenLastCalledWith({ ignoreNotFound: true });

    await getFirebaseStorage().deleteFile('crags/roshka/wall.jpg');
    expect(remove).toHaveBeenLastCalledWith({ ignoreNotFound: undefined });
  });
});
