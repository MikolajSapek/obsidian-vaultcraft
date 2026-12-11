import { describe, expect, it } from 'vitest';
import {
  ANTHROPIC_BASE_URL, DEFAULT_API_SETTINGS, PRESET_INFO, checkApiSettings, defaultsFor, isValidSecretName,
  maxTokensFieldFor, parseApiSettings, validateBaseUrl,
} from '../src/engine/api/config';
import { DEFAULT_SETTINGS, parseSettings } from '../src/settings-model';

describe('validateBaseUrl', () => {
  it('accepts https and strips a trailing slash', () => {
    expect(validateBaseUrl('https://api.openai.com/v1/', 'openai-compatible')).toEqual({ ok: true, url: 'https://api.openai.com/v1' });
  });
  it('rejects plain http for remote hosts', () => {
    expect(validateBaseUrl('http://api.example.com/v1', 'openai-compatible').ok).toBe(false);
  });
  it('allows http for localhost and 127.0.0.1 on openai-compatible', () => {
    expect(validateBaseUrl('http://localhost:11434/v1', 'openai-compatible').ok).toBe(true);
    expect(validateBaseUrl('http://127.0.0.1:11434/v1', 'openai-compatible').ok).toBe(true);
  });
  it('never allows http for the Anthropic provider', () => {
    expect(validateBaseUrl('http://localhost:8080', 'anthropic').ok).toBe(false);
  });
  it('rejects junk, credentials in the URL, and other schemes', () => {
    for (const bad of ['', 'not a url', 'ftp://x.com', 'file:///etc/passwd', 'https://user:pw@x.com/v1', 'javascript:alert(1)']) {
      expect(validateBaseUrl(bad, 'openai-compatible').ok, bad).toBe(false);
    }
  });
  it('does not treat a lookalike host as localhost', () => {
    expect(validateBaseUrl('http://localhost.evil.com/v1', 'openai-compatible').ok).toBe(false);
  });
});

describe('secret names', () => {
  it('follows the SecretStorage rule: lowercase alphanumeric with dashes', () => {
    expect(isValidSecretName('vaultcraft-api-key')).toBe(true);
    for (const bad of ['', 'Has Caps', 'a_b', '-a', 'a--b', 'sk-ant-api03-REAL']) expect(isValidSecretName(bad), bad).toBe(false);
  });
});

describe('parseApiSettings', () => {
  it('returns defaults for junk and never aliases them', () => {
    for (const raw of [null, undefined, 3, 'x', [], {}]) expect(parseApiSettings(raw)).toEqual(DEFAULT_API_SETTINGS);
    expect(parseApiSettings(null)).not.toBe(DEFAULT_API_SETTINGS);
  });
  it('defaults to Anthropic with a documented model', () => {
    expect(DEFAULT_API_SETTINGS.provider).toBe('anthropic');
    expect(DEFAULT_API_SETTINGS.baseUrl).toBe(ANTHROPIC_BASE_URL);
    expect(DEFAULT_API_SETTINGS.model).toBe('claude-sonnet-5-5');
  });
  it('keeps valid values and trims', () => {
    const s = parseApiSettings({
      provider: 'openai-compatible', preset: 'ollama', baseUrl: ' http://localhost:11434/v1/ ', model: ' qwen3:14b ', secretName: 'vaultcraft-my-key', tokenBudget: 500000,
    });
    expect(s).toEqual({ provider: 'openai-compatible', preset: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'qwen3:14b', secretName: 'vaultcraft-my-key', tokenBudget: 500000 });
  });
  it('falls back field by field', () => {
    const s = parseApiSettings({ provider: 'gemini', preset: 'x', baseUrl: 'http://evil.example.com', model: 5, secretName: 'Bad Name' });
    expect(s).toEqual(DEFAULT_API_SETTINGS);
  });
  it('invalid base URL falls back to the preset default', () => {
    const s = parseApiSettings({ provider: 'openai-compatible', preset: 'openrouter', baseUrl: 'http://remote.example.com' });
    expect(s.baseUrl).toBe(PRESET_INFO.openrouter.baseUrl);
  });
  it('drops unknown fields, so a stray key never survives a round trip', () => {
    const s = parseApiSettings({ apiKey: 'sk-ant-SECRET', key: 'sk-SECRET', secret: 'x' });
    expect(JSON.stringify(s)).not.toContain('SECRET');
  });
});

describe('settings integration', () => {
  it('defaults gain an api block and keep claude active', () => {
    expect(DEFAULT_SETTINGS.engine).toBe('claude');
    expect(DEFAULT_SETTINGS.api).toEqual(DEFAULT_API_SETTINGS);
  });
  it('accepts engine api and migrates old data without an api block', () => {
    expect(parseSettings({ engine: 'api' }).engine).toBe('api');
    expect(parseSettings({ engine: 'claude', cliPaths: { claude: '/x' } }).api).toEqual(DEFAULT_API_SETTINGS);
  });
  it('the serialised settings never contain a key, even if one is passed in', () => {
    const saved = JSON.stringify(parseSettings({ engine: 'api', api: { apiKey: 'sk-ant-SECRET', secretName: 'vaultcraft-api-key' }, apiKey: 'sk-SECRET' }));
    expect(saved).not.toContain('SECRET');
    expect(saved).toContain('vaultcraft-api-key');
  });
  it('does not alias the default api block', () => {
    const a = parseSettings(null);
    expect(a.api).not.toBe(DEFAULT_SETTINGS.api);
  });
});

describe('checkApiSettings and token field', () => {
  it('leaves the model empty for every openai-compatible preset', () => {
    expect(defaultsFor('openai-compatible', 'ollama').model).toBe('');
    expect(defaultsFor('openai-compatible', 'openai').model).toBe('');
    expect(defaultsFor('openai-compatible', 'openrouter').model).toBe('');
    expect(defaultsFor('anthropic', 'custom').model).toBe('claude-sonnet-5-5');
  });
  it('flags a missing model or base URL', () => {
    expect(checkApiSettings(DEFAULT_API_SETTINGS)).toBeNull();
    expect(checkApiSettings({ ...DEFAULT_API_SETTINGS, model: '' })).toMatch(/model/i);
    expect(checkApiSettings({ ...DEFAULT_API_SETTINGS, provider: 'openai-compatible', preset: 'custom', baseUrl: '' })).toMatch(/base url/i);
  });
  it('OpenAI uses max_completion_tokens, other endpoints max_tokens', () => {
    expect(maxTokensFieldFor({ ...DEFAULT_API_SETTINGS, provider: 'openai-compatible', preset: 'openai' })).toBe('max_completion_tokens');
    expect(maxTokensFieldFor({ ...DEFAULT_API_SETTINGS, provider: 'openai-compatible', preset: 'ollama' })).toBe('max_tokens');
  });
});
