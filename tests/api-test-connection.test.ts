import { describe, expect, it } from 'vitest';
import { DEFAULT_API_SETTINGS } from '../src/engine/api/config';
import { testConnection } from '../src/engine/api/test-connection';

const okBody = JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 5, output_tokens: 1 } });

describe('testConnection', () => {
  it('sends one tiny request and reports success', async () => {
    const seen: string[] = [];
    const r = await testConnection(DEFAULT_API_SETTINGS, 'sk-ant', { http: (req) => { seen.push(req.body ?? ''); return Promise.resolve({ status: 200, text: okBody, headers: {} }); }, sleep: () => Promise.resolve() });
    expect(r.ok).toBe(true);
    expect(r.message).toContain(DEFAULT_API_SETTINGS.model);
    expect(seen).toHaveLength(1);
    expect((JSON.parse(seen[0] ?? '') as { max_tokens: number }).max_tokens).toBeLessThanOrEqual(64);
  });
  it('reports a rejected key without leaking it', async () => {
    const r = await testConnection(DEFAULT_API_SETTINGS, 'sk-ant-LEAK', { http: () => Promise.resolve({ status: 401, text: '{"error":{"message":"invalid x-api-key"}}', headers: {} }), sleep: () => Promise.resolve() });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/api key/i);
    expect(r.message).not.toContain('LEAK');
  });
  it('refuses to run without a key or with invalid settings', async () => {
    const noHttp = { http: () => Promise.reject(new Error('should not be called')), sleep: () => Promise.resolve() };
    expect((await testConnection(DEFAULT_API_SETTINGS, null, noHttp)).message).toMatch(/key/i);
    expect((await testConnection({ ...DEFAULT_API_SETTINGS, model: '' }, 'k', noHttp)).message).toMatch(/model/i);
  });
  it('does not retry a 429 more than twice and stays readable', async () => {
    let n = 0;
    const r = await testConnection(DEFAULT_API_SETTINGS, 'k', { http: () => { n++; return Promise.resolve({ status: 429, text: '{}', headers: {} }); }, sleep: () => Promise.resolve() });
    expect(r.ok).toBe(false);
    expect(n).toBe(3);
  });
});
