import { describe, expect, it } from 'vitest';
import { cliNameError } from '../src/engine/cli-name';

describe('cliNameError', () => {
  it('accepts the expected binary name', () => {
    expect(cliNameError('claude', '/usr/local/bin/claude', 'darwin')).toBeNull();
    expect(cliNameError('codex', '/opt/x/codex', 'linux')).toBeNull();
    expect(cliNameError('claude', 'C:\\Users\\me\\claude.exe', 'win32')).toBeNull();
    expect(cliNameError('codex', 'C:\\n\\codex.EXE', 'win32')).toBeNull();
    expect(cliNameError('codex', 'C:\\n\\codex.cmd', 'win32')).not.toBeNull();
  });
  it('refuses any other program', () => {
    for (const p of ['/bin/sh', '/usr/bin/python3', '/x/claude-evil', '/x/codex', '/x/claude.sh', '/x/claude.exe']) {
      expect(cliNameError('claude', p, 'darwin'), p).not.toBeNull();
    }
    expect(cliNameError('codex', '/x/claude', 'linux')).not.toBeNull();
    expect(cliNameError('claude', 'C:\\x\\claude.bat', 'win32')).not.toBeNull();
  });
});
