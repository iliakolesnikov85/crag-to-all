/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import {
  addRoute,
  cleanupOutdatedCaches,
  matchPrecache,
  precache,
} from 'workbox-precaching';
import {
  fetchFirebaseCacheFirst,
  findCachedResponse,
  handleAppNavigation,
  isFirebaseStorageUrl,
} from './utils/offline/swFetchHandlers';

/** A slow page load falls back to the precached shell instead of hanging. */
const NAVIGATION_TIMEOUT_MS = 5000;

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

/**
 * Fetches the navigation request itself, not its URL, so redirect mode stays
 * 'manual'. A redirect (Hosting answers 301 to a trailing slash) then comes
 * back as an opaque redirect for the browser to follow. A redirect fetch
 * followed here would be refused as a navigation response.
 *
 * The timeout limits only the wait for headers. Once they arrive the page is
 * already handed to the browser, so a slow body must not be cut off.
 *
 * It races a timer instead of passing an abort signal, as Workbox NetworkFirst
 * does. Any init turns a navigate request into a same-origin copy that loses
 * the browser's own cancel signal, and older engines throw on it.
 */
async function fetchNavigation(request: Request): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Navigation timed out after ${NAVIGATION_TIMEOUT_MS} ms`)),
      NAVIGATION_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([fetch(request), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Required for vite-plugin-pwa registerType: 'autoUpdate' with injectManifest.
self.skipWaiting();
clientsClaim();

// Precache assets now; register the Workbox route after our fetch listener
// so online navigations are network-first instead of cache-first index.html.
precache(self.__WB_MANIFEST);
cleanupOutdatedCaches();

self.addEventListener('fetch', (event: FetchEvent) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  if (event.request.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(
      handleAppNavigation(event.request, {
        online: self.navigator.onLine,
        fetchNavigation,
        matchShell: () => matchPrecache('index.html'),
      }),
    );
    return;
  }

  if (!isFirebaseStorageUrl(url)) return;

  event.respondWith(
    (async () => {
      const cached = await findCachedResponse(event.request);
      return fetchFirebaseCacheFirst(event.request, cached, {
        online: self.navigator.onLine,
        fetchFromNetwork: (request) => fetch(request),
      });
    })(),
  );
});

// After our listener so navigations are not answered from the precache.
addRoute();
