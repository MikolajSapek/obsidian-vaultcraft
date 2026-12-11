import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, ENGINE_LABELS, isEngine, parseSettings, sanitizeOutputParent } from '../src/settings-model';

describe('parseSettings', () => {
  it('returns defaults for junk input', () => {
    for (const raw of [null, undefined, 42, 'x', [], true]) {
      expect(parseSettings(raw)).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('does not alias the defaults', () => {
    const a = parseSettings(null);
    expect(a).not.toBe(DEFAULT_SETTINGS);
    expect(a.cliPaths).not.toBe(DEFAULT_SETTINGS.cliPaths);
    expect(a.models).not.toBe(DEFAULT_SETTINGS.models);
    a.cliPaths.claude = '/x';
    expect(DEFAULT_SETTINGS.cliPaths.claude).toBe('');
  });

  it('migrates the old shape: cliPath goes to the active engine', () => {
    const s = parseSettings({ engine: 'codex', cliPath: ' /opt/codex ', defaultOutputParent: 'notes/ai/' });
    expect(s.engine).toBe('codex');
    expect(s.cliPaths).toEqual({ claude: '', codex: '/opt/codex' });
    expect(s.defaultOutputParent).toBe('notes/ai');
  });

  it('keeps new-shape values and trims them', () => {
    const s = parseSettings({
      engine: 'claude',
      cliPaths: { claude: ' /a ', codex: '/b' },
      models: { claude: 'opus', codex: ' gpt-5 ' },
    });
    expect(s.cliPaths).toEqual({ claude: '/a', codex: '/b' });
    expect(s.models).toEqual({ claude: 'opus', codex: 'gpt-5' });
  });

  it('prefers cliPaths over the legacy cliPath', () => {
    const s = parseSettings({ engine: 'claude', cliPath: '/old', cliPaths: { claude: '/new' } });
    expect(s.cliPaths.claude).toBe('/new');
  });

  it('rejects bad values field by field', () => {
    const s = parseSettings({
      engine: 'gemini',
      cliPaths: { claude: 5, codex: null },
      models: { claude: 'turbo', codex: {} },
      defaultOutputParent: '../escape',
    });
    expect(s).toEqual(DEFAULT_SETTINGS);
  });

  it('accepts only known Claude model values', () => {
    expect(parseSettings({ models: { claude: 'haiku' } }).models.claude).toBe('haiku');
    expect(parseSettings({ models: { claude: 'gpt' } }).models.claude).toBe('');
  });
});

describe('hardening', () => {
  it('drops a Codex model string that could smuggle a flag', () => {
    for (const bad of ['--oss', 'a b', 'x;y', '$(id)']) {
      expect(parseSettings({ models: { codex: bad } }).models.codex, bad).toBe('');
    }
    expect(parseSettings({ models: { codex: 'gpt-5.1-codex' } }).models.codex).toBe('gpt-5.1-codex');
  });
  it('sanitizeOutputParent reuses the intake path rules', () => {
    for (const bad of ['.obsidian/x', 'a/.hidden', 'a:b', 'a\u0000b', 'a/b.', 'C:/x', 'a?b']) {
      expect(sanitizeOutputParent(bad), JSON.stringify(bad)).toBe('vaultcraft');
    }
    expect(sanitizeOutputParent('notes/ai')).toBe('notes/ai');
  });
  it('rejects a segment equal to the vault config folder name', () => {
    expect(sanitizeOutputParent('config', 'config')).toBe('vaultcraft');
    expect(sanitizeOutputParent('a/Config/b', 'config')).toBe('vaultcraft');
    expect(sanitizeOutputParent('a/b', 'config')).toBe('a/b');
  });
});

describe('helpers', () => {
  it('isEngine', () => {
    expect(isEngine('claude')).toBe(true);
    expect(isEngine('x')).toBe(false);
  });
  it('sanitizeOutputParent', () => {
    expect(sanitizeOutputParent('/abs')).toBe('vaultcraft');
    expect(sanitizeOutputParent('a/../b')).toBe('vaultcraft');
    expect(sanitizeOutputParent(' a\\b/ ')).toBe('a/b');
  });
  it('labels', () => {
    expect(ENGINE_LABELS.claude).toBe('Claude Code');
  });
});
