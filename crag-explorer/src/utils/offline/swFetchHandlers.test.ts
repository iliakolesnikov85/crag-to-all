import { describe, expect, it, vi } from 'vitest';
import { SAMPLE_CRAG_ID } from '../../test/fixtures/cragData';
import { getCragImageUrl, getCragOpenTopoTileUrl } from '../storage/firebaseStorage';
import { getOfflineCacheName } from './offlineAssets';
import {
  fetchFirebaseCacheFirst,
  findCachedResponse,
  handleAppNavigation,
  isFirebaseStorageUrl,
} from './swFetchHandlers';

const ORIGIN = 'https://roshkaclimb.ge';

function navRequest(pathname: string): Request {
  return new Request(`${ORIGIN}${pathname}`);
}

/** A redirect fetched with redirect mode 'manual'. Response cannot build one. */
function opaqueRedirect(): Response {
  const response = new Response(null);
  Object.defineProperties(response, {
    type: { value: 'opaqueredirect' },
    status: { value: 0 },
  });
  return response;
}

describe('isFirebaseStorageUrl', () => {
  it('allows production Firebase Storage object URLs', () => {
    expect(
      isFirebaseStorageUrl(
        new URL('https://firebasestorage.googleapis.com/v0/b/bucket/o/file?alt=media'),
      ),
    ).toBe(true);
  });

  it('allows only the Storage emulator on localhost:9199', () => {
    expect(
      isFirebaseStorageUrl(new URL('http://localhost:9199/v0/b/bucket/o/file')),
    ).toBe(true);
    expect(
      isFirebaseStorageUrl(new URL('http://localhost:3005/v0/b/bucket/o/file')),
    ).toBe(false);
    expect(
      isFirebaseStorageUrl(new URL('http://localhost/v0/b/bucket/o/file')),
    ).toBe(false);
  });

  it('rejects hosts or paths that are not Firebase Storage objects', () => {
    expect(
      isFirebaseStorageUrl(new URL('https://example.com/v0/b/bucket/o/file')),
    ).toBe(false);
    expect(
      isFirebaseStorageUrl(
        new URL('https://firebasestorage.googleapis.com/v0/b/bucket/download'),
      ),
    ).toBe(false);
  });
});

describe('handleAppNavigation', () => {
  it('serves the precached shell at the requested path when offline', async () => {
    const response = await handleAppNavigation(navRequest('/test-crag/overview'), {
      online: false,
      fetchNavigation: () => Promise.reject(new Error('should not fetch')),
      matchShell: () => Promise.resolve(new Response('shell', { status: 200 })),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('Location')).toBeNull();
    expect(await response.text()).toBe('shell');
  });

  it('returns a network error offline when no shell is precached', async () => {
    const response = await handleAppNavigation(navRequest('/test-crag/overview'), {
      online: false,
      fetchNavigation: () => Promise.reject(new Error('should not fetch')),
      matchShell: async () => undefined,
    });

    expect(response.type).toBe('error');
  });

  it('serves the precached shell for offline root navigations', async () => {
    const shell = new Response('<html>shell</html>', { status: 200 });
    const response = await handleAppNavigation(navRequest('/'), {
      online: false,
      fetchNavigation: () => Promise.reject(new Error('should not fetch')),
      matchShell: async () => shell,
    });

    expect(await response.text()).toBe('<html>shell</html>');
  });

  it('uses the network first while online', async () => {
    const network = new Response('live', { status: 200 });
    const response = await handleAppNavigation(navRequest('/overview'), {
      online: true,
      fetchNavigation: async () => network,
      matchShell: () => Promise.resolve(new Response('shell')),
    });

    expect(await response.text()).toBe('live');
  });

  it('fetches the navigation request itself so its redirect mode is kept', async () => {
    const request = navRequest('/roshka/');
    const fetchNavigation = vi.fn(async () => new Response('live'));
    await handleAppNavigation(request, {
      online: true,
      fetchNavigation,
      matchShell: async () => new Response('shell'),
    });

    expect(fetchNavigation).toHaveBeenCalledWith(request);
  });

  it('hands a redirect to the browser instead of serving the shell', async () => {
    const redirect = opaqueRedirect();
    const matchShell = vi.fn(async () => new Response('shell'));
    const response = await handleAppNavigation(navRequest('/roshka/'), {
      online: true,
      fetchNavigation: async () => redirect,
      matchShell,
    });

    expect(response).toBe(redirect);
    expect(matchShell).not.toHaveBeenCalled();
  });

  it('serves the precached shell when the navigation response is an error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const shell = new Response('<html>shell</html>', { status: 200 });
    const response = await handleAppNavigation(navRequest('/'), {
      online: true,
      fetchNavigation: async () => new Response('Homepage failed', { status: 502 }),
      matchShell: async () => shell,
    });

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('<html>shell</html>');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('returns the error response when no precached shell exists', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = await handleAppNavigation(navRequest('/'), {
      online: true,
      fetchNavigation: async () => new Response('Homepage failed', { status: 500 }),
      matchShell: async () => undefined,
    });

    expect(response.status).toBe(500);
    expect(await response.text()).toBe('Homepage failed');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('falls back to the precached shell when the navigation fetch fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const shell = new Response('shell', { status: 200 });
    const response = await handleAppNavigation(navRequest('/overview'), {
      online: true,
      fetchNavigation: () => Promise.reject(new Error('offline')),
      matchShell: async () => shell,
    });

    expect(await response.text()).toBe('shell');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('findCachedResponse and fetchFirebaseCacheFirst', () => {
  it('reads only crag-offline caches', async () => {
    const url = getCragImageUrl(SAMPLE_CRAG_ID, 'topo.jpg');
    const other = await caches.open('workbox-precache');
    await other.put(url, new Response('precached'));
    const pack = await caches.open(getOfflineCacheName(SAMPLE_CRAG_ID));
    await pack.put(url, new Response('pack'));

    const match = await findCachedResponse(new Request(url));
    expect(await match?.text()).toBe('pack');
  });

  it('serves the cached pack when offline', async () => {
    const request = new Request(getCragOpenTopoTileUrl(SAMPLE_CRAG_ID, 0, 0, 0));
    const cached = new Response('tile');
    const response = await fetchFirebaseCacheFirst(request, cached, {
      online: false,
      fetchFromNetwork: () => Promise.reject(new Error('should not fetch')),
    });
    expect(await response.text()).toBe('tile');
  });

  it('returns a network error when offline with no cache', async () => {
    const request = new Request(getCragImageUrl(SAMPLE_CRAG_ID, 'topo.jpg'));
    const response = await fetchFirebaseCacheFirst(request, undefined, {
      online: false,
      fetchFromNetwork: () => Promise.reject(new Error('should not fetch')),
    });
    expect(response.type).toBe('error');
  });

  it('serves the cached copy online without calling the network', async () => {
    const request = new Request(getCragImageUrl(SAMPLE_CRAG_ID, 'topo.jpg'));
    const fetchFromNetwork = vi.fn(async () => new Response('live'));
    const response = await fetchFirebaseCacheFirst(request, new Response('cached'), {
      online: true,
      fetchFromNetwork,
    });
    expect(await response.text()).toBe('cached');
    expect(fetchFromNetwork).not.toHaveBeenCalled();
  });

  it('uses the network online when nothing is cached', async () => {
    const request = new Request(getCragImageUrl(SAMPLE_CRAG_ID, 'topo.jpg'));
    const response = await fetchFirebaseCacheFirst(request, undefined, {
      online: true,
      fetchFromNetwork: async () => new Response('live'),
    });
    expect(await response.text()).toBe('live');
  });

  it('rethrows when the online Firebase fetch throws and nothing is cached', async () => {
    const request = new Request(getCragImageUrl(SAMPLE_CRAG_ID, 'topo.jpg'));
    await expect(
      fetchFirebaseCacheFirst(request, undefined, {
        online: true,
        fetchFromNetwork: () => Promise.reject(new Error('timeout')),
      }),
    ).rejects.toThrow('timeout');
  });
});
