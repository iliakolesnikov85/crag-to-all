import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backupStoragePath, listBackups } from '../jobs/backup';
import { createFirebaseBackupStorage } from './storage';

const files = vi.hoisted(() => ({
  uploadFile: vi.fn(async () => {}),
  listFiles: vi.fn(async (_prefix: string): Promise<string[]> => []),
  downloadFile: vi.fn(async () => Buffer.alloc(0)),
  deleteFile: vi.fn(async () => {}),
}));

vi.mock(import('@crag-to-all/shared-firebase'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFirebaseStorage: () => files as never,
}));

const PATH = backupStoragePath(new Date('2026-12-01T21:00:00.000Z'));

describe('createFirebaseBackupStorage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(['backups/mongo', 'backups/mongo/'])(
    'lists full backup paths under %s, which listBackups can parse',
    async (prefix) => {
      // Storage returns names relative to the prefix it was given.
      files.listFiles.mockResolvedValue([PATH.slice('backups/mongo/'.length)]);
      const storage = createFirebaseBackupStorage();

      expect(await storage.list(prefix)).toEqual([PATH]);
      expect(files.listFiles).toHaveBeenLastCalledWith('backups/mongo/');
      expect(await listBackups(storage)).toEqual([PATH]);
    },
  );

  it('removes a file and treats one that is already gone as deleted', async () => {
    await createFirebaseBackupStorage().remove(PATH);
    expect(files.deleteFile).toHaveBeenCalledWith(PATH, { ignoreNotFound: true });
  });

  it('uploads the gzip bytes as application/gzip', async () => {
    const data = Buffer.from('gzip bytes');
    await createFirebaseBackupStorage().upload(PATH, data);
    expect(files.uploadFile).toHaveBeenCalledWith(PATH, data, 'application/gzip');
  });
});
