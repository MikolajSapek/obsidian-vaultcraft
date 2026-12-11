import { describe, expect, it } from 'vitest';
import { childEnv, spawnPath } from '../src/engine/spawn-env';

describe('spawnPath', () => {
  it('prepends only the CLI folder and appends tool folders after the existing PATH', () => {
    const p = spawnPath('/usr/bin:/bin', '/Users/a/.nvm/bin/claude', '/Users/a', 'darwin');
    expect(p.split(':')).toEqual([
      '/Users/a/.nvm/bin', '/usr/bin', '/bin', '/opt/homebrew/bin', '/usr/local/bin', '/Users/a/.local/bin',
    ]);
  });

  it('never puts a tool folder ahead of a system folder', () => {
    const p = spawnPath('/usr/bin:/bin', '/opt/homebrew/bin/codex', '/Users/a', 'darwin').split(':');
    expect(p.indexOf('/usr/bin')).toBeLessThan(p.indexOf('/usr/local/bin'));
  });

  it('does not duplicate folders already on PATH', () => {
    const p = spawnPath('/opt/homebrew/bin:/usr/bin', '/opt/homebrew/bin/codex', '/Users/a', 'darwin');
    expect(p.split(':').filter((s) => s === '/opt/homebrew/bin')).toHaveLength(1);
  });

  it('leaves Windows PATH alone', () => {
    expect(spawnPath('C:\\Windows', 'C:\\x\\claude.exe', 'C:\\Users\\a', 'win32')).toBe('C:\\Windows');
  });

  it('handles an empty PATH', () => {
    expect(spawnPath(undefined, '/usr/local/bin/claude', '/h', 'linux').split(':')[0]).toBe('/usr/local/bin');
  });
});

describe('childEnv', () => {
  it('drops NODE_OPTIONS, DYLD_* and LD_PRELOAD, keeps the rest', () => {
    const env = childEnv({ PATH: '/usr/bin', HOME: '/h', NODE_OPTIONS: '--require x', DYLD_INSERT_LIBRARIES: 'x', LD_PRELOAD: 'y', KEEP: '1' }, '/x/claude', '/h', 'darwin');
    expect(Object.keys(env).sort()).toEqual(['HOME', 'KEEP', 'PATH']);
  });
});
