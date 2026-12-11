import { maxTokensFieldFor, type ApiSettings } from './config';
import { createAnthropicAdapter } from './anthropic';
import { createOpenAiAdapter } from './openai-compatible';
import type { ProviderAdapter } from './types';

/** The adapter for saved settings. Throws ApiError when the base URL is not allowed. */
export function createAdapter(s: ApiSettings): ProviderAdapter {
  if (s.provider === 'anthropic') return createAnthropicAdapter({ baseUrl: s.baseUrl, model: s.model, contextManagement: true });
  return createOpenAiAdapter({ baseUrl: s.baseUrl, model: s.model, maxTokensField: maxTokensFieldFor(s) });
}
