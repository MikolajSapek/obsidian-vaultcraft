import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/settings-model';
import { API_KEYS, KEY_OUTPUT, cliPathKey, controlError, controlPatch, modelKey, readControl } from '../src/settings-keys';

const s = DEFAULT_SETTINGS;

describe('readControl', () => {
  it('reads each key', () => {
    expect(readControl(s, KEY_OUTPUT)).toBe('vaultcraft');
    expect(readControl(s, cliPathKey('codex'))).toBe('');
    expect(readControl(s, modelKey('claude'))).toBe('');
    expect(readControl(s, API_KEYS.tokenBudget)).toBe('2000000');
    expect(readControl(s, API_KEYS.provider)).toBe('anthropic');
    expect(readControl(s, 'nope')).toBeUndefined();
    expect(readControl(s, 'cliPath:api')).toBeUndefined();
  });
});

describe('controlPatch', () => {
  it('sanitizes the output folder with configDir', () => {
    expect(controlPatch(s, KEY_OUTPUT, ' notes/out/ ', '.obsidian')).toEqual({ defaultOutputParent: 'notes/out' });
    expect(controlPatch(s, KEY_OUTPUT, '/abs', '.obsidian')).toEqual({ defaultOutputParent: 'vaultcraft' });
    expect(controlPatch(s, KEY_OUTPUT, 'a/.obsidian/b', '.obsidian')).toEqual({ defaultOutputParent: 'vaultcraft' });
  });

  it('trims CLI paths and codex models, keeps the claude choice, never mutates', () => {
    expect(controlPatch(s, cliPathKey('claude'), ' /x/claude ')).toEqual({ cliPaths: { claude: '/x/claude', codex: '' } });
    expect(controlPatch(s, modelKey('codex'), ' gpt-x ')).toEqual({ models: { claude: '', codex: 'gpt-x' } });
    expect(controlPatch(s, modelKey('claude'), 'opus')).toEqual({ models: { claude: 'opus', codex: '' } });
    expect(s.cliPaths.claude).toBe('');
  });

  it('refills base URL and model on provider and preset change', () => {
    const p = controlPatch(s, API_KEYS.provider, 'openai-compatible');
    expect(p?.api?.provider).toBe('openai-compatible');
    expect(p?.api?.baseUrl).toBe('https://api.openai.com/v1');
    expect(p?.api?.model).toBe('');
    const q = controlPatch(s, API_KEYS.preset, 'ollama');
    expect(q?.api?.baseUrl).toBe('http://localhost:11434/v1');
  });

  it('rejects an invalid base URL and budget, accepts valid ones', () => {
    expect(controlPatch(s, API_KEYS.baseUrl, 'http://example.com')).toBeNull();
    expect(controlError(s, API_KEYS.baseUrl, 'http://example.com')).toBeTruthy();
    expect(controlPatch(s, API_KEYS.baseUrl, 'https://api.anthropic.com')?.api?.baseUrl).toBe('https://api.anthropic.com');
    expect(controlPatch(s, API_KEYS.tokenBudget, 'abc')).toBeNull();
    expect(controlError(s, API_KEYS.tokenBudget, '0')).toBe('Enter a whole number above 0.');
    expect(controlPatch(s, API_KEYS.tokenBudget, '3,000,000')?.api?.tokenBudget).toBe(3_000_000);
    expect(controlError(s, API_KEYS.tokenBudget, '5')).toBeUndefined();
  });

  it('returns null for unknown keys', () => {
    expect(controlPatch(s, 'zzz', 'x')).toBeNull();
    expect(controlPatch(s, 'cliPath:api', 'x')).toBeNull();
  });
});
