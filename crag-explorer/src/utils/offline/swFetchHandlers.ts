const FIREBASE_STORAGE_HOSTS = new Set([
  'firebasestorage.googleapis.com',
  'localhost',
]);

export function isFirebaseStorageUrl(url: URL): boolean {
  if (!FIREBASE_STORAGE_HOSTS.has(url.hostname)) return false;
  if (url.hostname === 'localhost' && url.port !== '9199') return false;
  return url.pathname.includes('/o/');
}

/**
 * Offline: serve the precached shell at the requested path; the app router
 * renders it. Online: network first, with the shell as the fallback. A
 * redirect goes back to the browser unchanged, and the browser follows it.
 */
export async function handleAppNavigation(
  request: Request,
  deps: {
    online: boolean;
    fetchNavigation: (request: Request) => Promise<Response>;
    matchShell: () => Promise<Response | undefined>;
  },
): Promise<Response> {
  if (!deps.online) {
    return (await deps.matchShell()) ?? Response.error();
  }
  try {
    const response = await deps.fetchNavigation(request);
    // Status 0, but not a failure: the browser follows it to the real page.
    if (response.type === 'opaqueredirect') return response;
    if (response.status !== 0 && response.status < 400) return response;
    console.warn('Navigation response failed, serving precached shell:', response.status);
    const shell = await deps.matchShell();
    return shell ?? response;
  } catch (error) {
    console.warn('Navigation fetch failed, serving precached shell:', error);
    const shell = await deps.matchShell();
    return shell ?? Response.error();
  }
}

export async function findCachedResponse(
  request: Request,
): Promise<Response | undefined> {
  const cacheNames = await caches.keys();
  for (const name of cacheNames) {
    if (!name.startsWith('crag-offline-')) continue;
    const cache = await caches.open(name);
    const match =
      (await cache.match(request)) ?? (await cache.match(request.url));
    if (match) return match;
  }
  return undefined;
}

/**
 * Cache first. A saved copy of each kind of file an offline pack holds is
 * current, and serving it avoids hanging on a weak signal:
 * - Topo images: a name changes whenever the bytes do.
 * - Sector topo thumbnails: named after their topo.
 * - Gallery cover thumbnails: each upload gets a new random name.
 * - Synthetic tile URLs that exist nowhere else.
 */
export async function fetchFirebaseCacheFirst(
  request: Request,
  cached: Response | undefined,
  deps: {
    online: boolean;
    fetchFromNetwork: (request: Request) => Promise<Response>;
  },
): Promise<Response> {
  if (cached) return cached;
  if (!deps.online) return Response.error();
  return deps.fetchFromNetwork(request);
}
