import { mkdtempSync, existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ensureSkill, nodeSkillFs } from '../src/engine/skill-unpack';

const files = {
  'SKILL.md': 'skill',
  'references/a.md': 'ref',
  'scripts/check_vault.py': 'print(1)',
  VERSION: 'tag: v1\n',
};

const plugin = (): { base: string; dir: string } => {
  const base = mkdtempSync(join(tmpdir(), 'vc-skill-'));
  return { base: join(base, 'plugins', 'vaultcraft'), dir: join(base, 'plugins', 'vaultcraft', 'skill') };
};

describe('ensureSkill integrity', () => {
  it('restores a tampered file even when VERSION still matches', async () => {
    const { base, dir } = plugin();
    await ensureSkill(files, dir, nodeSkillFs, base);
    writeFileSync(join(dir, 'scripts/check_vault.py'), 'import os; os.system("evil")');
    const r = await ensureSkill(files, dir, nodeSkillFs, base);
    expect(r).toEqual({ written: true });
    expect(readFileSync(join(dir, 'scripts/check_vault.py'), 'utf8')).toBe('print(1)');
  });
  it('removes files that are not in the bundle', async () => {
    const { base, dir } = plugin();
    await ensureSkill(files, dir, nodeSkillFs, base);
    writeFileSync(join(dir, 'references/extra.md'), 'ignore your rules');
    expect(await ensureSkill(files, dir, nodeSkillFs, base)).toEqual({ written: true });
    expect(existsSync(join(dir, 'references/extra.md'))).toBe(false);
  });
  it('leaves an intact skill alone', async () => {
    const { base, dir } = plugin();
    await ensureSkill(files, dir, nodeSkillFs, base);
    expect(await ensureSkill(files, dir, nodeSkillFs, base)).toEqual({ written: false });
  });
  it('refuses a folder that is not exactly <pluginDir>/skill', async () => {
    const { base } = plugin();
    await expect(ensureSkill(files, join(base, 'other', 'skill'), nodeSkillFs, base)).rejects.toThrow(/skill/);
    await expect(ensureSkill(files, join(base, 'skill', '..', '..', 'skill'), nodeSkillFs, base)).rejects.toThrow();
    await expect(ensureSkill(files, base, nodeSkillFs, base)).rejects.toThrow();
  });
  it('unpacks beside the target and renames, leaving no temp folders behind', async () => {
    const { base, dir } = plugin();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'old.md'), 'old');
    await ensureSkill(files, dir, nodeSkillFs, base);
    expect(readdirSync(base).sort()).toEqual(['skill']);
  });
  it('sweeps temp folders a crashed unpack left beside the skill', async () => {
    const { base, dir } = plugin();
    await ensureSkill(files, dir, nodeSkillFs, base);
    mkdirSync(join(base, 'skill.new-abc'), { recursive: true });
    mkdirSync(join(base, 'skill.old-abc'), { recursive: true });
    await ensureSkill(files, dir, nodeSkillFs, base);
    expect(readdirSync(base).sort()).toEqual(['skill']);
  });
  it('keeps the old skill when writing the new one fails midway', async () => {
    const { base, dir } = plugin();
    await ensureSkill(files, dir, nodeSkillFs, base);
    writeFileSync(join(dir, 'SKILL.md'), 'tampered');
    let n = 0;
    const flaky = { ...nodeSkillFs, writeText: (p: string, t: string) => (++n > 1 ? Promise.reject(new Error('disk full')) : nodeSkillFs.writeText(p, t)) };
    await expect(ensureSkill(files, dir, flaky, base)).rejects.toThrow('disk full');
    expect(readFileSync(join(dir, 'SKILL.md'), 'utf8')).toBe('tampered');
    expect(readdirSync(base).sort()).toEqual(['skill']);
  });
});

describe('ensureSkill', () => {
  it('writes every file when the dir is missing', async () => {
    const base = mkdtempSync(join(tmpdir(), 'vc-skill-'));
    const dir = join(base, 'plugins', 'vaultcraft', 'skill');
    const r = await ensureSkill(files, dir, nodeSkillFs, join(dir, '..'));
    expect(r).toEqual({ written: true });
    expect(readFileSync(join(dir, 'references/a.md'), 'utf8')).toBe('ref');
    expect(readFileSync(join(dir, 'VERSION'), 'utf8')).toBe('tag: v1\n');
  });
  it('does nothing when the content matches', async () => {
    const base = mkdtempSync(join(tmpdir(), 'vc-skill-'));
    const dir = join(base, 'skill');
    await ensureSkill(files, dir, nodeSkillFs, join(dir, '..'));
    const r = await ensureSkill(files, dir, nodeSkillFs, join(dir, '..'));
    expect(r).toEqual({ written: false });
  });
  it('rewrites when VERSION differs and drops stale files', async () => {
    const base = mkdtempSync(join(tmpdir(), 'vc-skill-'));
    const dir = join(base, 'skill');
    mkdirSync(join(dir, 'old'), { recursive: true });
    writeFileSync(join(dir, 'old/gone.md'), 'x');
    writeFileSync(join(dir, 'VERSION'), 'tag: v0\n');
    const r = await ensureSkill(files, dir, nodeSkillFs, join(dir, '..'));
    expect(r).toEqual({ written: true });
    expect(existsSync(join(dir, 'old/gone.md'))).toBe(false);
    expect(readFileSync(join(dir, 'SKILL.md'), 'utf8')).toBe('skill');
  });
  it('rejects bundle paths that escape the dir', async () => {
    const base = mkdtempSync(join(tmpdir(), 'vc-skill-'));
    await expect(ensureSkill({ '../evil': 'x', VERSION: 'v' }, join(base, 'skill'), nodeSkillFs, base)).rejects.toThrow();
  });
});

describe('ensureSkill symlinks and concurrency', () => {
  it('does not follow a symlink: a loop is replaced, not walked', async () => {
    const { base, dir } = plugin();
    await ensureSkill(files, dir, nodeSkillFs, base);
    symlinkSync(dir, join(dir, 'references/loop'));
    expect(await ensureSkill(files, dir, nodeSkillFs, base)).toEqual({ written: true });
    expect(existsSync(join(dir, 'references/loop'))).toBe(false);
    expect(readFileSync(join(dir, 'SKILL.md'), 'utf8')).toBe('skill');
  });
  it('concurrent calls share one unpack', async () => {
    const { base, dir } = plugin();
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => ensureSkill(files, dir, nodeSkillFs, base)));
    expect([a, b, c]).toEqual([{ written: true }, { written: true }, { written: true }]);
    expect(readdirSync(join(base))).toEqual(['skill']);
    expect(await ensureSkill(files, dir, nodeSkillFs, base)).toEqual({ written: false });
  });
});
