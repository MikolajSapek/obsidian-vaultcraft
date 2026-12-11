import { describe, expect, it } from 'vitest';
import { detectCliWith, parseVersion, type CliDeps } from '../src/cli-detect';

function deps(over: Partial<CliDeps> & { files?: string[]; outputs?: Record<string, string | Error> } = {}): CliDeps {
  const files = new Set(over.files ?? []);
  const outputs = over.outputs ?? {};
  return {
    platform: over.platform ?? 'darwin',
    home: '/home/u',
    exists: over.exists ?? (async (p) => files.has(p)),
    exec: over.exec ?? (async (file, args) => {
      const out = outputs[[file, ...args].join(' ')];
      if (out === undefined) throw Object.assign(new Error('nope'), { code: 1 });
      if (out instanceof Error) throw out;
      return out;
    }),
  };
}

describe('parseVersion', () => {
  it('extracts semver from noisy output', () => {
    expect(parseVersion('2.1.4 (Claude Code)\n')).toBe('2.1.4');
    expect(parseVersion('codex-cli 0.46.0')).toBe('0.46.0');
  });
  it('falls back to first line, empty stays empty', () => {
    expect(parseVersion('weird build\nmore')).toBe('weird build');
    expect(parseVersion('  ')).toBe('');
  });
});

describe('detectCliWith binary name', () => {
  it('refuses an override that is not the engine binary, without running it', async () => {
    let ran = false;
    const d = deps({ files: ['/bin/sh'], exec: async () => { ran = true; return '1.0.0'; } });
    const s = await detectCliWith(d, 'claude', '/bin/sh');
    expect(s.found).toBe(false);
    expect(s.error).toMatch(/claude/);
    expect(ran).toBe(false);
  });
});

describe('detectCliWith', () => {
  it('uses a valid override path', async () => {
    const d = deps({ files: ['/x/claude'], outputs: { '/x/claude --version': '2.0.1 (Claude Code)' } });
    const s = await detectCliWith(d, 'claude', '/x/claude');
    expect(s).toEqual({ engine: 'claude', found: true, path: '/x/claude', version: '2.0.1' });
  });

  it('rejects relative or missing override without falling back', async () => {
    const d = deps({ files: ['/opt/homebrew/bin/claude'] });
    const rel = await detectCliWith(d, 'claude', 'claude');
    expect(rel.found).toBe(false);
    expect(rel.error).toMatch(/absolute/i);
    const missing = await detectCliWith(d, 'claude', '/nope/claude');
    expect(missing.found).toBe(false);
    expect(missing.error).toMatch(/not found|does not exist/i);
  });

  it('finds the binary through the login shell', async () => {
    const d = deps({
      files: ['/n/bin/codex'],
      outputs: { '/bin/zsh -lc command -v codex': '/n/bin/codex\n', '/n/bin/codex --version': 'codex-cli 0.4.0' },
    });
    const s = await detectCliWith(d, 'codex', '');
    expect(s).toMatchObject({ found: true, path: '/n/bin/codex', version: '0.4.0' });
  });

  it('ignores non-path shell output (aliases) and uses common dirs', async () => {
    const d = deps({
      files: ['/home/u/.local/bin/claude'],
      outputs: {
        '/bin/zsh -lc command -v claude': 'alias claude=foo',
        '/home/u/.local/bin/claude --version': '1.2.3',
      },
    });
    const s = await detectCliWith(d, 'claude', '');
    expect(s).toMatchObject({ found: true, path: '/home/u/.local/bin/claude', version: '1.2.3' });
  });

  it('reports not found', async () => {
    const s = await detectCliWith(deps(), 'claude', '');
    expect(s.found).toBe(false);
    expect(s.error).toMatch(/not found/i);
  });

  it('timeout becomes an error, path kept', async () => {
    const timeout = Object.assign(new Error('t'), { killed: true });
    const d = deps({ files: ['/x/claude'], outputs: { '/x/claude --version': timeout } });
    const s = await detectCliWith(d, 'claude', '/x/claude');
    expect(s.found).toBe(false);
    expect(s.path).toBe('/x/claude');
    expect(s.error).toMatch(/timed out/i);
  });

  it('never throws even if deps throw', async () => {
    const d = deps({ exists: async () => { throw new Error('boom'); } });
    await expect(detectCliWith(d, 'claude', '/x/claude')).resolves.toMatchObject({ found: false });
  });

  it('uses where on Windows and no shell', async () => {
    const calls: string[] = [];
    const d = deps({
      platform: 'win32',
      files: ['C:\\bin\\claude.exe'],
      exec: async (file) => {
        calls.push(file);
        if (file === 'where') return 'C:\\bin\\claude.cmd\r\nC:\\bin\\claude.exe\r\n';
        return '1.0.0';
      },
    });
    const s = await detectCliWith(d, 'claude', '');
    expect(s.found).toBe(true);
    expect(calls).not.toContain('/bin/zsh');
  });
});
