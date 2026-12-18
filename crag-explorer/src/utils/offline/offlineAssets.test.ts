import { describe, expect, it } from 'vitest';
import { SAMPLE_IMAGE_FILE, sampleCragData } from '../../test/fixtures/cragData';
import { collectCragImageFiles, collectCragTopoThumbFiles, getOfflineCacheName } from './offlineAssets';

describe('collectCragImageFiles', () => {
  it('returns unique image filenames from sectors and routes', () => {
    expect(collectCragImageFiles(sampleCragData)).toEqual([SAMPLE_IMAGE_FILE]);
  });
});

describe('collectCragTopoThumbFiles', () => {
  it('returns each sector topo once and leaves out route-only topos', () => {
    const [mainWall, emptySector] = structuredClone(sampleCragData.sectors);
    mainWall.images = [{ imageFile: 'a.webp' }, { imageFile: 'b.webp' }];
    mainWall.routes[0].images = [{ imageFile: 'route-only.webp', routeIndex: 0 }];
    emptySector.images = [{ imageFile: 'a.webp' }];

    expect(collectCragTopoThumbFiles({ sectors: [mainWall, emptySector] })).toEqual(['a.webp', 'b.webp']);
  });
});

describe('getOfflineCacheName', () => {
  it('prefixes the crag id', () => {
    expect(getOfflineCacheName('roshka')).toBe('crag-offline-roshka');
  });
});
