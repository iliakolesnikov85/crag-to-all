import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { publishFiles, type HostedFile } from './hosting';

const SITE = 'crags-for-all';
const API = 'https://firebasehosting.googleapis.com/v1beta1';
const VERSION = `sites/${SITE}/versions/new`;
const UPLOAD = `https://upload-firebasehosting.googleapis.com/upload/sites/${SITE}/versions/new/files`;
const EXCLUDE = ['^/index\\.html$', '^/sitemap\\.xml$'];
const INDEX: HostedFile = {
  path: '/index.html',
  content: '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Hi</title></head></html>',
};
const SITEMAP: HostedFile = { path: '/sitemap.xml', content: '<urlset></urlset>' };

interface Seen {
  method: string;
  url: string;
  json?: unknown;
  raw?: Buffer;
  authorization: string | null;
}

function gzipHash(content: string): { body: Buffer; hash: string } {
  const body = gzipSync(Buffer.from(content, 'utf8'));
  return { body, hash: createHash('sha256').update(body).digest('hex') };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createFetch(route: (seen: Seen) => Response): { fetchImpl: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const body = init?.body;
    let json: unknown;
    let raw: Buffer | undefined;
    if (typeof body === 'string') json = JSON.parse(body) as unknown;
    else if (body instanceof Uint8Array) raw = Buffer.from(body);
    const headers = new Headers(init?.headers);
    const record: Seen = {
      method: init?.method ?? 'GET',
      url: String(input),
      json,
      raw,
      authorization: headers.get('authorization'),
    };
    seen.push(record);
    return route(record);
  };
  return { fetchImpl, seen };
}

function liveChannel(): Response {
  return jsonResponse({
    name: `sites/${SITE}/channels/live`,
    release: { version: { name: `sites/${SITE}/versions/old` } },
  });
}

/** A Hosting API that asks for the hashes `requiredFor` returns for each populateFiles body. */
function hostingApi(requiredFor: (files: Record<string, string>) => string[]) {
  return createFetch((call) => {
    if (call.method === 'GET' && call.url.endsWith('/channels/live')) return liveChannel();
    if (call.method === 'POST' && call.url.endsWith('/versions:clone')) {
      return jsonResponse({ name: 'operations/op1', done: false });
    }
    if (call.method === 'GET' && call.url.endsWith('/operations/op1')) {
      return jsonResponse({ done: true, response: { name: VERSION } });
    }
    if (call.method === 'POST' && call.url.endsWith(':populateFiles')) {
      const { files } = call.json as { files: Record<string, string> };
      return jsonResponse({ uploadRequiredHashes: requiredFor(files), uploadUrl: UPLOAD });
    }
    if (call.method === 'POST' && call.url.startsWith(`${UPLOAD}/`)) {
      return new Response(null, { status: 200 });
    }
    if (call.method === 'PATCH' && call.url.includes('updateMask=status')) {
      return jsonResponse({ name: VERSION, status: 'FINALIZED' });
    }
    if (call.method === 'POST' && call.url.includes('/releases?')) {
      return jsonResponse({ name: `sites/${SITE}/channels/live/releases/1` });
    }
    throw new Error(`unexpected ${call.method} ${call.url}`);
  });
}

function publish(files: readonly HostedFile[], fetchImpl: typeof fetch, wait = vi.fn(async () => {})) {
  return publishFiles({
    siteId: SITE,
    files,
    exclude: EXCLUDE,
    fetchImpl,
    getAccessToken: async () => 'test-token',
    wait,
  });
}

describe('publishFiles', () => {
  it('clones the live version without the excluded paths, uploads what Hosting lacks, and releases it', async () => {
    const index = gzipHash(INDEX.content);
    const sitemap = gzipHash(SITEMAP.content);
    const wait = vi.fn(async () => {});
    // Hosting already has the sitemap's bytes, so only index.html is uploaded.
    const { fetchImpl, seen } = hostingApi(() => [index.hash]);

    await publish([INDEX, SITEMAP], fetchImpl, wait);

    expect(wait).not.toHaveBeenCalled();
    expect(seen.every((call) => call.authorization === 'Bearer test-token')).toBe(true);
    expect(seen.map((call) => `${call.method} ${call.url}`)).toEqual([
      `GET ${API}/sites/${SITE}/channels/live`,
      `POST ${API}/sites/${SITE}/versions:clone`,
      `GET ${API}/operations/op1`,
      `POST ${API}/${VERSION}:populateFiles`,
      `POST ${UPLOAD}/${index.hash}`,
      `PATCH ${API}/${VERSION}?updateMask=status`,
      `POST ${API}/sites/${SITE}/channels/live/releases?versionName=${encodeURIComponent(VERSION)}`,
    ]);
    expect(seen[1].json).toEqual({
      sourceVersion: `sites/${SITE}/versions/old`,
      finalize: false,
      exclude: { regexes: EXCLUDE },
    });
    expect(seen[3].json).toEqual({
      files: { '/index.html': index.hash, '/sitemap.xml': sitemap.hash },
    });
    expect(seen[4].raw).toEqual(index.body);
    expect(seen[5].json).toEqual({ status: 'FINALIZED' });
  });

  it('skips the upload when Hosting already has every gzip hash', async () => {
    const { fetchImpl, seen } = createFetch((call) => {
      if (call.url.endsWith('/channels/live')) return liveChannel();
      if (call.url.endsWith('/versions:clone')) {
        return jsonResponse({ done: true, response: { name: VERSION } });
      }
      if (call.url.endsWith(':populateFiles')) {
        return jsonResponse({ uploadRequiredHashes: [], uploadUrl: '' });
      }
      if (call.method === 'PATCH') return jsonResponse({ name: VERSION, status: 'FINALIZED' });
      if (call.url.includes('/releases?')) return jsonResponse({ name: 'releases/1' });
      throw new Error(`unexpected ${call.method} ${call.url}`);
    });

    await publish([INDEX], fetchImpl);

    expect(seen.map((call) => call.method)).toEqual(['GET', 'POST', 'POST', 'PATCH', 'POST']);
    expect(seen.some((call) => call.url.includes('upload-firebasehosting'))).toBe(false);
  });

  it('lists the files in batches of 1000 and uploads each file once', async () => {
    const files = Array.from({ length: 1001 }, (_, index) => ({
      path: `/crag-${index}/index.html`,
      content: `<p>${index}</p>`,
    }));
    const { fetchImpl, seen } = hostingApi((listed) => Object.values(listed));

    await publish(files, fetchImpl);

    const batches = seen
      .filter((call) => call.url.endsWith(':populateFiles'))
      .map((call) => Object.keys((call.json as { files: object }).files).length);
    expect(batches).toEqual([1000, 1]);
    expect(seen.filter((call) => call.url.startsWith(`${UPLOAD}/`))).toHaveLength(1001);
  });

  it('stops before the release when Hosting asks for a hash that is not one of the files', async () => {
    const { fetchImpl, seen } = hostingApi(() => ['f'.repeat(64)]);

    await expect(publish([INDEX], fetchImpl)).rejects.toThrow(
      `Hosting asked for an unexpected file hash: ${'f'.repeat(64)}`,
    );
    expect(seen.some((call) => call.url.includes('/releases?'))).toBe(false);
  });

  it('stops when the live channel has no version', async () => {
    const { fetchImpl } = createFetch(() => jsonResponse({ name: `sites/${SITE}/channels/live` }));
    await expect(publish([INDEX], fetchImpl)).rejects.toThrow('Live channel has no version to clone');
  });
});
