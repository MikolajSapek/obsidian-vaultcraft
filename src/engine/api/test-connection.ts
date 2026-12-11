// "Test connection": one tiny request, a clear verdict. Never throws, never echoes the key.
import { createAdapter } from './adapter';
import { DETAIL_LIMIT, redactSecrets } from '../redact';
import { apiReadiness } from './readiness';
import type { ApiSettings } from './config';
import { AbortedError, explainHttpError, sendWithRetry } from './http';
import type { HttpRequest, HttpResponse } from './types';

export interface TestDeps {
  http: (req: HttpRequest) => Promise<HttpResponse>;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Host the user approved on this device, or null. */
  approvedHost?: string | null;
}

export interface TestResult {
  readonly ok: boolean;
  readonly message: string;
}

const TEST_MAX_TOKENS = 64;

export async function testConnection(settings: ApiSettings, key: string | null, deps: TestDeps, signal?: AbortSignal): Promise<TestResult> {
  const ready = apiReadiness(settings, key, deps.approvedHost ?? null);
  if (!ready.ready) return { ok: false, message: ready.error ?? 'Not ready.' };
  const redact = (t: string): string => redactSecrets(t, key, DETAIL_LIMIT * 2);
  try {
    const adapter = createAdapter(settings);
    const req = adapter.buildRequest({
      apiKey: key, system: 'You are a connection test.', maxTokens: TEST_MAX_TOKENS, tools: [],
      messages: [{ role: 'user', text: 'Reply with the single word OK.' }],
    });
    const res = await sendWithRetry(deps.http, req, { sleep: deps.sleep, signal: signal ?? new AbortController().signal });
    if (res.status >= 400) throw explainHttpError(res.status, adapter.errorDetail(res.status, res.text), key);
    adapter.parseResponse(JSON.parse(res.text));
    return { ok: true, message: `Connected. ${settings.model} answered.` };
  } catch (e: unknown) {
    if (e instanceof AbortedError) return { ok: false, message: 'Test cancelled.' };
    if (e instanceof SyntaxError) return { ok: false, message: 'The provider sent a reply that is not JSON. Check the base URL.' };
    return { ok: false, message: redact(e instanceof Error ? e.message : 'The test failed.') };
  }
}
