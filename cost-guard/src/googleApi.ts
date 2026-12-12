import { GoogleAuth } from 'google-auth-library';

const SCOPES = ['https://www.googleapis.com/auth/cloud-platform'];
const ERROR_BODY_LIMIT = 500;

export type HttpMethod = 'GET' | 'POST' | 'PUT';

/** One authorized call to a Google REST API. Rejects with `GoogleApiError` on a non-2xx status. */
export interface GoogleApi {
  request<T>(method: HttpMethod, url: string, body?: unknown): Promise<T>;
}

export class GoogleApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'GoogleApiError';
    this.status = status;
  }
}

/** Calls with Application Default Credentials: the function's service account. */
export function createGoogleApi(): GoogleApi {
  const auth = new GoogleAuth({ scopes: SCOPES });
  return {
    async request<T>(method: HttpMethod, url: string, body?: unknown): Promise<T> {
      const token = await auth.getAccessToken();
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const response = await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      if (!response.ok) {
        throw new GoogleApiError(
          response.status,
          `${method} ${url} failed with ${response.status}: ${text.slice(0, ERROR_BODY_LIMIT)}`,
        );
      }
      return (text ? JSON.parse(text) : {}) as T;
    },
  };
}
