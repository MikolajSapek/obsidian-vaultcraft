import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_FLAGS, buildClaudeArgs, buildCodexArgs, ruleAbs, sourceParentDirs,
} from '../src/engine/cli-args';
import type { EngineJob } from '../src/engine/types';

const job: EngineJob = {
  prompt: 'PROMPT',
  vaultRoot: '/v',
  outputFolder: 'Vaults/NLP',
  sources: ['Inbox/a.pdf', 'Inbox/b.pdf', 'Vaults/NLP/_sources/c.pdf', 'Other/deep/d.md'],
  skillDir: '/v/.obsidian/plugins/vaultcraft/skill',
};
const out = '/v/Vaults/NLP';

describe('sourceParentDirs', () => {
  it('dedupes parents and skips those inside the output folder', () => {
    expect(sourceParentDirs(job, out)).toEqual(['/v/Inbox', '/v/Other/deep']);
  });
  it('keeps a parent that merely shares a name prefix with the output folder', () => {
    const j = { ...job, sources: ['Vaults/NLP-old/x.pdf'] };
    expect(sourceParentDirs(j, out)).toEqual(['/v/Vaults/NLP-old']);
  });
});

describe('buildClaudeArgs', () => {
  const args = buildClaudeArgs(job, out, '');
  const after = (flag: string): string | undefined => args[args.indexOf(flag) + 1];
  const perms = JSON.parse(after('--settings') ?? '{}') as { permissions: { allow: string[]; deny: string[] } };
  it('uses print mode with stream-json and acceptEdits', () => {
    expect(args).toContain('-p');
    expect(after('--output-format')).toBe('stream-json');
    expect(args).toContain('--verbose');
    expect(after('--permission-mode')).toBe('acceptEdits');
  });
  it('loads only user settings and no project MCP servers', () => {
    expect(after('--setting-sources')).toBe('');
    expect(args).toContain('--strict-mcp-config');
  });
  it('never uses --add-dir (it would make the skill and source folders writable)', () => {
    expect(args).not.toContain('--add-dir');
  });
  it('ships rules in --settings JSON, not in the space-splitting tool flags', () => {
    expect(args).not.toContain('--allowedTools');
    expect(args).not.toContain('--disallowedTools');
  });
  it('grants read on the skill and each outside source, nothing broad', () => {
    expect(perms.permissions.allow).toEqual(expect.arrayContaining([
      `Read(/${job.skillDir}/**)`, 'Read(//v/Inbox/a.pdf)', 'Read(//v/Inbox/a.pdf/**)', 'Read(//v/Other/deep/d.md)',
    ]));
    expect(perms.permissions.allow).not.toContain('Read');
    expect(perms.permissions.allow).not.toContain('Write');
    expect(perms.permissions.allow).not.toContain('Edit');
    expect(perms.permissions.allow).not.toContain('Grep');
    expect(perms.permissions.allow.some((r) => r.includes('/_sources/') && r.startsWith('Read('))).toBe(false);
  });
  it('allows exactly one Bash command, the skill check script, plain or quoted', () => {
    const bash = perms.permissions.allow.filter((r) => r.startsWith('Bash'));
    expect(bash).toEqual([
      `Bash(python3 ${job.skillDir}/scripts/check_vault.py *)`, `Bash(python3 "${job.skillDir}/scripts/check_vault.py" *)`,
    ]);
  });
  it('denies writes to the skill, copied sources, outside sources, the config folder and .claude', () => {
    const deny = perms.permissions.deny;
    expect(deny).toEqual(expect.arrayContaining([
      `Edit(/${job.skillDir}/**)`, 'Edit(//v/Vaults/NLP/_sources/**)', 'Edit(//v/Inbox/**)', 'Edit(//v/Other/deep/**)',
      'Edit(**/.claude/**)',
    ]));
    expect(deny).not.toContain('Edit(//v/**)');
    const withCfg = JSON.parse(buildClaudeArgs({ ...job, configDir: '.obsidian' }, out, '')[buildClaudeArgs(job, out, '').indexOf('--settings') + 1] ?? '{}') as typeof perms;
    expect(withCfg.permissions.deny).toContain('Edit(//v/.obsidian/**)');
  });
  it('denies a source folder whole, but only the file when the folder holds the output', () => {
    const j = { ...job, sources: ['top.md', 'Vaults/mine.md', 'Inbox/a.pdf'] };
    const a = buildClaudeArgs(j, out, '');
    const d = (JSON.parse(a[a.indexOf('--settings') + 1] ?? '{}') as typeof perms).permissions.deny;
    expect(d).toContain('Edit(//v/top.md)');
    expect(d).toContain('Edit(//v/Vaults/mine.md)');
    expect(d).toContain('Edit(//v/Inbox/**)');
    for (const r of d) expect(r, r).not.toMatch(/^Edit\(\/\/v(\/Vaults)?\/\*\*\)$/);
  });
  it('never emits Write/MultiEdit/NotebookEdit path rules (they match nothing)', () => {
    for (const r of [...perms.permissions.deny, ...perms.permissions.allow]) expect(r).not.toMatch(/^(Write|MultiEdit|NotebookEdit)\(/);
  });
  it('keeps rules intact for paths with spaces, parentheses and glob characters', () => {
    const odd = { ...job, vaultRoot: '/v/My Vault (old) [x]', skillDir: '/v/My Vault (old) [x]/.obsidian/plugins/vc/skill' };
    const a = buildClaudeArgs(odd, '/v/My Vault (old) [x]/Out', '');
    const p = JSON.parse(a[a.indexOf('--settings') + 1] ?? '{}') as typeof perms;
    expect(p.permissions.deny).toContain('Edit(//v/My Vault (old) \\[x\\]/.obsidian/plugins/vc/skill/**)');
  });
  it('adds real-path aliases for symlinked folders', () => {
    const a = buildClaudeArgs(job, out, '', new Map([[job.skillDir, '/private/real/skill']]));
    const p = JSON.parse(a[a.indexOf('--settings') + 1] ?? '{}') as typeof perms;
    expect(p.permissions.deny).toContain('Edit(//private/real/skill/**)');
    expect(p.permissions.allow).toContain('Read(//private/real/skill/**)');
  });
  it('escapes backslashes in rule paths', () => {
    const odd = { ...job, skillDir: '/v/we\\ird/skill' };
    const a = buildClaudeArgs(odd, out, '', new Map(), 'linux');
    const p = JSON.parse(a[a.indexOf('--settings') + 1] ?? '{}') as typeof perms;
    expect(p.permissions.deny).toContain('Edit(//v/we\\\\ird/skill/**)');
  });
  it('denies network tools but adds no Bash(*) deny (deny would beat the check_vault allow)', () => {
    expect(perms.permissions.deny).toEqual(expect.arrayContaining(['WebFetch', 'WebSearch']));
    expect(perms.permissions.deny).not.toContain('Bash(*)');
    expect(perms.permissions.deny).not.toContain('Bash');
  });
  it('adds lowercase deny variants on macOS only when they differ', () => {
    const mixed = { ...job, skillDir: '/v/My Vault/skill' };
    const mac = JSON.parse(buildClaudeArgs(mixed, out, '', new Map(), 'darwin')[buildClaudeArgs(mixed, out, '', new Map(), 'darwin').indexOf('--settings') + 1] ?? '{}') as typeof perms;
    expect(mac.permissions.deny).toEqual(expect.arrayContaining(['Edit(//v/My Vault/skill/**)', 'Edit(//v/my vault/skill/**)']));
    const lin = JSON.parse(buildClaudeArgs(mixed, out, '', new Map(), 'linux')[buildClaudeArgs(mixed, out, '', new Map(), 'linux').indexOf('--settings') + 1] ?? '{}') as typeof perms;
    expect(lin.permissions.deny).not.toContain('Edit(//v/my vault/skill/**)');
    expect(mac.permissions.allow.filter((r) => r.startsWith('Read(')).some((r) => r.includes('my vault'))).toBe(false);
  });
  it('formats Windows drive paths as //c/...', () => {
    expect(ruleAbs('C:\\Users\\me\\v', 'win32')).toBe('//c/Users/me/v');
    expect(ruleAbs('/a/b', 'linux')).toBe('//a/b');
  });
  it('adds --model only when set and rejects odd model strings', () => {
    expect(args).not.toContain('--model');
    const m = buildClaudeArgs(job, out, 'sonnet');
    expect(m.slice(m.indexOf('--model'), m.indexOf('--model') + 2)).toEqual(['--model', 'sonnet']);
    for (const bad of ['--flag', 'a b', 'x;y', '-x', 'a\nb', '$(x)']) {
      expect(() => buildClaudeArgs(job, out, bad), bad).toThrow();
      expect(() => buildCodexArgs(job, out, bad), bad).toThrow();
    }
    expect(() => buildCodexArgs(job, out, 'gpt-5.1-codex:high')).not.toThrow();
  });
  it('never puts the prompt in argv', () => {
    expect(args.join(' ')).not.toContain('PROMPT');
  });
});

describe('buildCodexArgs', () => {
  const args = buildCodexArgs(job, out, '');
  it('runs exec --json in the output dir with workspace-write', () => {
    expect(args[0]).toBe('exec');
    expect(args).toContain('--json');
    expect(args.slice(args.indexOf('-C'), args.indexOf('-C') + 2)).toEqual(['-C', out]);
    expect(args.slice(args.indexOf('-s'), args.indexOf('-s') + 2)).toEqual(['-s', 'workspace-write']);
    expect(args).toContain('--skip-git-repo-check');
    expect(args).toContain('--ignore-rules');
    expect(args).not.toContain('--trust');
    expect(args.at(-1)).toBe('-');
  });
  it('adds -m only when set', () => {
    expect(args).not.toContain('-m');
    const m = buildCodexArgs(job, out, 'gpt-x');
    expect(m.slice(m.indexOf('-m'), m.indexOf('-m') + 2)).toEqual(['-m', 'gpt-x']);
  });
});

describe('forbidden flags', () => {
  it('never appear in either argv', () => {
    for (const a of [buildClaudeArgs(job, out, 'opus'), buildCodexArgs(job, out, 'x')]) {
      for (const f of FORBIDDEN_FLAGS) expect(a).not.toContain(f);
      expect(a.join(' ')).not.toMatch(/dangerously|bypassPermissions|bypass-approvals/i);
    }
  });
  it('lists the known bypass flags', () => {
    expect(FORBIDDEN_FLAGS).toEqual(expect.arrayContaining([
      '--dangerously-skip-permissions', '--allow-dangerously-skip-permissions',
      '--dangerously-bypass-approvals-and-sandbox', 'bypassPermissions',
    ]));
  });
  it('builders throw when a value would smuggle one in', () => {
    expect(() => buildClaudeArgs(job, out, 'bypassPermissions')).toThrow();
    expect(() => buildCodexArgs(job, out, '--dangerously-bypass-approvals-and-sandbox')).toThrow();
  });
});
