import { describe, expect, it } from 'vitest';
import { API_READY, apiReadiness } from '../src/engine/api/readiness';
import { DEFAULT_API_SETTINGS } from '../src/engine/api/config';

describe('apiReadiness', () => {
  it('needs a saved key for remote endpoints', () => {
    expect(apiReadiness(DEFAULT_API_SETTINGS, null).error).toMatch(/key/i);
    expect(apiReadiness(DEFAULT_API_SETTINGS, '  ')).toMatchObject({ ready: false });
    expect(apiReadiness(DEFAULT_API_SETTINGS, 'sk-ant-x')).toEqual(API_READY);
  });
  it('does not need a key for a local server', () => {
    const local = { ...DEFAULT_API_SETTINGS, provider: 'openai-compatible' as const, preset: 'ollama' as const, baseUrl: 'http://localhost:11434/v1', model: 'qwen3:14b' };
    expect(apiReadiness(local, null)).toEqual(API_READY);
  });
  it('reports invalid settings before the key', () => {
    const r = apiReadiness({ ...DEFAULT_API_SETTINGS, model: '' }, 'k');
    expect(r.ready).toBe(false);
    expect(r.error).toMatch(/model/i);
  });
});
