import sharp from 'sharp';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { CragGuide } from './guideData';
import { syncGuidePdf, type GuidePdfStorage } from './syncGuidePdf';

const PDF_PATH = 'crags/roshka/roshka-guide.pdf';
const TOPO_PATH = 'crags/roshka/topo-images/topo-a.jpg';
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7 fake');

interface StoredFile {
  data: Buffer;
  metadata?: Record<string, string>;
}

let jpeg: Buffer;

function guide(overrides: Partial<CragGuide> = {}): CragGuide {
  return {
    cragId: 'roshka',
    name: 'Roshka',
    sectors: [
      {
        name: 'Grand roof',
        geo: { lat: 42.5, lon: 44.7 },
        topos: ['topo-a.jpg'],
        routes: [
          {
            name: 'Dragon',
            grade: '6a',
            description: '',
            tags: [],
            images: [{ imageFile: 'topo-a.jpg', routeIndex: 0, line: [{ x: 0.2, y: 0.1 }, { x: 0.3, y: 0.9 }] }],
          },
        ],
      },
    ],
    ...overrides,
  };
}

/** In-memory Storage holding the given objects. */
function fakeStorage(files: Record<string, StoredFile> = {}): GuidePdfStorage & { files: Map<string, StoredFile> } {
  const stored = new Map(Object.entries(files));
  return {
    files: stored,
    downloadFile: vi.fn(async (path: string) => {
      const file = stored.get(path);
      if (!file) throw new Error(`No such object: ${path}`);
      return file.data;
    }),
    getFileCustomMetadata: vi.fn(async (path: string) => {
      const file = stored.get(path);
      return file ? (file.metadata ?? {}) : null;
    }),
    uploadFile: vi.fn(async (path: string, data: Buffer | string, _contentType?: string, metadata?: Record<string, string>) => {
      stored.set(path, { data: Buffer.from(data), metadata });
    }),
  };
}

function fakePrint() {
  return vi.fn(async (_html: string) => PDF_BYTES);
}

beforeAll(async () => {
  jpeg = await sharp({ create: { width: 4, height: 3, channels: 3, background: '#888' } }).jpeg().toBuffer();
});

describe('syncGuidePdf', () => {
  it('builds the guide and stores its checksum when there is no PDF yet', async () => {
    const storage = fakeStorage({ [TOPO_PATH]: { data: jpeg } });
    const print = fakePrint();

    await expect(syncGuidePdf(storage, guide(), print)).resolves.toBe('built');

    expect(print).toHaveBeenCalledTimes(1);
    expect(print.mock.calls[0][0]).toContain('Dragon');
    expect(storage.uploadFile).toHaveBeenCalledWith(PDF_PATH, Buffer.from(PDF_BYTES), 'application/pdf', {
      'guide-sha256': expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it('leaves a PDF built from the same guide alone', async () => {
    const storage = fakeStorage({ [TOPO_PATH]: { data: jpeg } });
    const print = fakePrint();
    await syncGuidePdf(storage, guide(), print);
    vi.mocked(storage.downloadFile).mockClear();

    await expect(syncGuidePdf(storage, guide(), print)).resolves.toBe('current');

    expect(print).toHaveBeenCalledTimes(1);
    expect(storage.uploadFile).toHaveBeenCalledTimes(1);
    expect(storage.downloadFile).not.toHaveBeenCalled();
  });

  it('builds again when what the guide prints changes', async () => {
    const storage = fakeStorage({ [TOPO_PATH]: { data: jpeg } });
    await syncGuidePdf(storage, guide(), fakePrint());
    const first = storage.files.get(PDF_PATH)?.metadata;

    await expect(syncGuidePdf(storage, guide({ name: 'Roshka valley' }), fakePrint())).resolves.toBe('built');

    expect(storage.files.get(PDF_PATH)?.metadata).not.toEqual(first);
  });

  it('builds again over a PDF stored without a checksum', async () => {
    const storage = fakeStorage({ [TOPO_PATH]: { data: jpeg }, [PDF_PATH]: { data: Buffer.from('old') } });

    await expect(syncGuidePdf(storage, guide(), fakePrint())).resolves.toBe('built');
  });

  it('uploads nothing when a topo cannot be downloaded', async () => {
    const storage = fakeStorage();
    const print = fakePrint();

    await expect(syncGuidePdf(storage, guide(), print)).rejects.toThrow(TOPO_PATH);

    expect(print).not.toHaveBeenCalled();
    expect(storage.uploadFile).not.toHaveBeenCalled();
  });

  it('puts the gallery cover on the cover page when the crag has one', async () => {
    const storage = fakeStorage({
      [TOPO_PATH]: { data: jpeg },
      'crags/roshka/images/cover.webp': { data: jpeg },
    });

    await syncGuidePdf(storage, guide({ coverImageFile: 'cover.webp' }), fakePrint());

    expect(storage.downloadFile).toHaveBeenCalledWith('crags/roshka/images/cover.webp');
  });

  it('uses the default cover when the crag has no gallery cover', async () => {
    const storage = fakeStorage({ [TOPO_PATH]: { data: jpeg } });
    const print = fakePrint();

    await syncGuidePdf(storage, guide(), print);

    expect(storage.downloadFile).toHaveBeenCalledTimes(1);
    expect(print.mock.calls[0][0]).toMatch(/class="guide-cover__photo" src="data:image\/jpeg;base64,/);
  });
});
