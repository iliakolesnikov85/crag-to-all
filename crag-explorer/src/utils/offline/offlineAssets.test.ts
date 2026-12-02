import { describe, expect, it } from 'vitest';
import { SAMPLE_IMAGE_FILE, sampleCragData } from '../../test/fixtures/cragData';
import { collectCragImageFiles, getOfflineCacheName } from './offlineAssets';

describe('collectCragImageFiles', () => {
  it('returns unique image filenames from sectors and routes', () => {
    expect(collectCragImageFiles(sampleCragData)).toEqual([SAMPLE_IMAGE_FILE]);
  });
});

describe('getOfflineCacheName', () => {
  it('prefixes the crag id', () => {
    expect(getOfflineCacheName('roshka')).toBe('crag-offline-roshka');
  });
});
