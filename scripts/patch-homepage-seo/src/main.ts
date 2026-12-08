import { DEFAULT_STORAGE_BUCKET, storageDownloadUrl } from '@crag-to-all/shared-crag';
import { GoogleAuth } from 'google-auth-library';
import { publishFiles } from './hosting';
import { patchSeoPages } from './patch';

const SITE_ID = 'crags-for-all';
const DEFAULT_ORIGIN = 'https://crags-for-all.web.app';
const HOSTING_SCOPE = 'https://www.googleapis.com/auth/firebase.hosting';

function requireEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  if (value) return value;
  console.error(`Set ${name}.`);
  process.exitCode = 1;
  return undefined;
}

async function accessToken(): Promise<string> {
  const auth = new GoogleAuth({ scopes: [HOSTING_SCOPE] });
  const client = await auth.getClient();
  const token = await client.getAccessToken();
  if (!token.token) throw new Error('Hosting auth did not return an access token');
  return token.token;
}

async function main(): Promise<void> {
  const apiBaseUrl = requireEnv('API_BASE_URL');
  const credentials = requireEnv('GOOGLE_APPLICATION_CREDENTIALS');
  if (!apiBaseUrl || !credentials) return;
  const siteOrigin = process.env.SITE_ORIGIN?.trim() || DEFAULT_ORIGIN;
  // Same name as in crag-api. The workflows pass the build its value as
  // VITE_FIREBASE_STORAGE_BUCKET_v2, and the app falls back to the same default.
  const storageBucket = process.env.FIREBASE_STORAGE_BUCKET_v2?.trim() || DEFAULT_STORAGE_BUCKET;

  try {
    const result = await patchSeoPages({
      siteOrigin,
      apiBaseUrl,
      storageUrl: (path) => storageDownloadUrl(storageBucket, path),
      publish: (files, exclude) => publishFiles({
        siteId: SITE_ID,
        files,
        exclude,
        getAccessToken: accessToken,
      }),
    });
    for (const id of result.skippedIds) {
      console.warn(`Crag "${id}" got no page: its id is not a lowercase slug, or it is reserved.`);
    }
    if (result.published) {
      console.log(`Published the homepage, the sitemap, and ${result.cragPages} crag page(s).`);
      return;
    }
    console.log(`SEO pages are unchanged (${result.cragPages} crag page(s)). Skipped the upload.`);
  } catch (error) {
    console.error('SEO page patch failed:', error);
    process.exitCode = 1;
  }
}

void main();
