// Retry and error mapping around one HTTP call. requestUrl cannot be cancelled, so the abort
// signal is checked before and after every call and the backoff sleep is abortable.
import { DETAIL_LIMIT, redactSecrets } from '../redact';
import { ApiError, isRecord, type HttpRequest, type HttpResponse } from './types';

export interface SendDeps {
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal: AbortSignal;
}

export const MAX_RETRIES = 2;
const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;

export class AbortedError extends Error {
  constructor() {
    super('Aborted');
    this.name = 'AbortedError';
  }
}

/** requestUrl cannot be cancelled: stop waiting for it as soon as the signal aborts. */
function raceAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  work.catch(() => undefined);
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) { reject(new AbortedError()); return; }
    const onAbort = (): void => reject(new AbortedError());
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
      (e: unknown) => { signal.removeEventListener('abort', onAbort); reject(e instanceof Error ? e : new Error('request failed')); },
    );
  });
}

const retryable = (status: number): boolean => status === 429 || status >= 500;

function retryDelay(res: HttpResponse | null, attempt: number): number {
  const header = res?.headers['retry-after'] ?? res?.headers['Retry-After'];
  const seconds = header === undefined ? NaN : Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_DELAY_MS);
  return Math.min(BASE_DELAY_MS * 2 ** attempt, MAX_DELAY_MS);
}

/**
 * Sends the request, retrying 429, 5xx and network failures up to MAX_RETRIES times.
 * Returns the final response (which may still be an error status) or throws ApiError (network) / AbortedError.
 */
export async function sendWithRetry(
  http: (req: HttpRequest) => Promise<HttpResponse>, req: HttpRequest, deps: SendDeps,
): Promise<HttpResponse> {
  for (let attempt = 0; ; attempt++) {
    if (deps.signal.aborted) throw new AbortedError();
    let res: HttpResponse | null = null;
    let netError: unknown = null;
    try {
      res = await raceAbort(http(req), deps.signal);
    } catch (e: unknown) {
      netError = e;
    }
    if (deps.signal.aborted) throw new AbortedError();
    const retry = attempt < MAX_RETRIES && (res === null || retryable(res.status));
    if (!retry) {
      if (res) return res;
      throw new ApiError(`Could not reach the API: ${netError instanceof Error ? netError.message : 'network error'}. Check your connection and the base URL.`, 'network');
    }
    await deps.sleep(retryDelay(res, attempt), deps.signal);
  }
}

/** Pull `error.message` (or similar) out of an error body; fall back to the first line of text. */
export function errorDetailFromBody(text: string): string {
  try {
    const body: unknown = JSON.parse(text);
    if (isRecord(body)) {
      const err = body.error;
      if (isRecord(err) && typeof err.message === 'string') return err.message;
      if (typeof err === 'string') return err;
      if (typeof body.message === 'string') return body.message;
    }
  } catch { /* not JSON */ }
  return text.trim().split('\n')[0]?.slice(0, 300) ?? '';
}

/** A user-facing error for a non-2xx response. Never includes the key. */
export function explainHttpError(status: number, detail: string, key: string | null = null): ApiError {
  const clean = redactSecrets(detail, key, DETAIL_LIMIT);
  const tail = clean ? ` Provider said: ${clean}` : '';
  if (status === 401) return new ApiError(`The API key was rejected (401). Check the key saved in settings and that it matches the provider.${tail}`, 'auth', status);
  if (status === 403) return new ApiError(`Access denied (403). The key may lack access to this model or endpoint.${tail}`, 'forbidden', status);
  if (status === 404) return new ApiError(`Not found (404). Check the base URL and the model name.${tail}`, 'not-found', status);
  if (status === 400 || status === 422) return new ApiError(`The provider rejected the request (${status}).${tail}`, 'bad-request', status);
  if (status === 429) return new ApiError(`Rate limited (429) even after retrying. Wait a minute, then retry.${tail}`, 'rate-limit', status);
  if (status >= 500) return new ApiError(`The provider had a server error (${status}) even after retrying. Try again later.${tail}`, 'server', status);
  return new ApiError(`Unexpected response (${status}).${tail}`, 'other', status);
}
