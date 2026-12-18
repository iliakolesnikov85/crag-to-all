import { readFileSync } from 'fs';
import { resolve } from 'path';
import type { ServiceAccount } from 'firebase-admin/app';
import { errorMessage } from '../util/errorMessage';

type CredentialSource = 'FIREBASE_SERVICE_ACCOUNT_KEY' | 'FIREBASE_SERVICE_ACCOUNT_KEY_PATH';

interface RawCredentials {
  raw: string;
  source: CredentialSource;
}

interface ServiceAccountJson {
  type: 'service_account';
  project_id: string;
  private_key: string;
  client_email: string;
}

/** Uses this path only. A relative path is resolved from the current directory. */
function readKeyFile(keyPath: string): string {
  const resolvedPath = resolve(keyPath);
  try {
    return readFileSync(resolvedPath, 'utf-8');
  } catch (error) {
    console.error('Failed to read Firebase service account file:', error);
    throw new Error(`Could not read FIREBASE_SERVICE_ACCOUNT_KEY_PATH (${resolvedPath}): ${errorMessage(error)}`);
  }
}

function readRawCredentials(): RawCredentials {
  const rawFromEnv = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (rawFromEnv) return { raw: rawFromEnv, source: 'FIREBASE_SERVICE_ACCOUNT_KEY' };

  // Do not search the disk for firebase-account.json. The server receives
  // FIREBASE_SERVICE_ACCOUNT_KEY from Secret Manager. A local key file is used
  // only when FIREBASE_SERVICE_ACCOUNT_KEY_PATH points at it.
  const keyPath = process.env.FIREBASE_SERVICE_ACCOUNT_KEY_PATH?.trim();
  if (keyPath) return { raw: readKeyFile(keyPath), source: 'FIREBASE_SERVICE_ACCOUNT_KEY_PATH' };

  throw new Error(
    'Missing Firebase service account credentials. Set FIREBASE_SERVICE_ACCOUNT_KEY or FIREBASE_SERVICE_ACCOUNT_KEY_PATH.'
  );
}

/** Drops surrounding whitespace, a UTF-8 BOM (`trim` removes it too), and one pair of quotes. */
function unwrapJsonText(raw: string): string {
  const trimmed = raw.trim();
  const quoted =
    (trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"));
  return quoted ? trimmed.slice(1, -1) : trimmed;
}

function assertServiceAccountJson(parsed: unknown): asserts parsed is ServiceAccountJson {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Service account JSON must be an object.');
  }
  const o = parsed as Record<string, unknown>;
  if (o.type !== 'service_account') {
    throw new Error('Service account JSON must have type "service_account".');
  }
  for (const key of ['project_id', 'private_key', 'client_email'] as const) {
    if (typeof o[key] !== 'string' || !(o[key] as string).trim()) {
      throw new Error(`Service account JSON is missing or invalid field: ${key}`);
    }
  }
}

function parseServiceAccount({ raw, source }: RawCredentials): ServiceAccountJson {
  const text = unwrapJsonText(raw);
  if (!text) {
    throw new Error('Firebase service account credentials are empty.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    console.error('Failed to parse Firebase service account JSON:', error);
    throw new Error(
      `${source} is not valid JSON. For .env, use a single-line JSON string or set FIREBASE_SERVICE_ACCOUNT_KEY_PATH to a JSON file.`
    );
  }
  assertServiceAccountJson(parsed);
  return parsed;
}

/**
 * The service account from `FIREBASE_SERVICE_ACCOUNT_KEY` (JSON) or, when that
 * is unset, the JSON file at `FIREBASE_SERVICE_ACCOUNT_KEY_PATH`.
 */
export function readServiceAccountFromEnv(): ServiceAccount {
  const parsed = parseServiceAccount(readRawCredentials());
  return {
    projectId: parsed.project_id,
    privateKey: parsed.private_key.replace(/\\n/g, '\n'),
    clientEmail: parsed.client_email,
  };
}
