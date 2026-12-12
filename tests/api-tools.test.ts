import { describe, expect, it } from 'vitest';
import { checkReadPath, checkWritePath, executeTool, type ToolEnv } from '../src/engine/api/tools';
import type { EngineEvent } from '../src/engine/types';
import { FakeVault } from './helpers/fake-vault';

const OUT = 'Vaults/NLP';

describe('checkWritePath', () => {
  it('accepts note files inside the output folder', () => {
    for (const ext of ['md', 'canvas', 'base', 'json']) {
      expect(checkWritePath(OUT, `${OUT}/Concepts/Note.${ext}`)).toEqual({ ok: true, path: `${OUT}/Concepts/Note.${ext}` });
    }
    expect(checkWritePath(OUT, `${OUT}//Concepts///A.md`)).toEqual({ ok: true, path: `${OUT}/Concepts/A.md` });
  });
  it('rejects escapes, absolute paths and hidden segments', () => {
    const bad = [
      `${OUT}/../Secret.md`, `${OUT}/a/../../x.md`, '../x.md', '/etc/passwd.md', 'C:/x.md', 'C:\\x.md',
      `${OUT}/.obsidian/app.json`, `${OUT}/.hidden.md`, `${OUT}/a/.git/x.md`, '.obsidian/plugins/x.json',
      `${OUT}\\x.md`, `${OUT}/a\0.md`, `${OUT}/./x.md`, '', `${OUT}`, `${OUT}/`,
    ];
    for (const p of bad) expect(checkWritePath(OUT, p).ok, JSON.stringify(p)).toBe(false);
  });
  it('rejects paths outside the output folder, including prefix lookalikes and case changes', () => {
    for (const p of ['Other/x.md', 'x.md', 'Vaults/NLP2/x.md', 'vaults/nlp/x.md', 'Vaults/x.md']) {
      expect(checkWritePath(OUT, p).ok, p).toBe(false);
    }
  });
  it('rejects other extensions and Windows-unsafe names', () => {
    for (const p of [`${OUT}/x.js`, `${OUT}/x.sh`, `${OUT}/x`, `${OUT}/x.md.exe`, `${OUT}/a:b.md`, `${OUT}/a?.md`, `${OUT}/trail /x.md`]) {
      expect(checkWritePath(OUT, p).ok, p).toBe(false);
    }
  });
  it('rejects non-string input', () => {
    expect(checkWritePath(OUT, 5).ok).toBe(false);
  });
});

describe('checkReadPath', () => {
  const job = { outputFolder: OUT, sources: ['Inbox/a.pdf', 'Inbox/notes'] };
  it('allows skill files, sources (and children), and the output folder', () => {
    expect(checkReadPath('skill/references/principles.md', job)).toMatchObject({ ok: true, root: 'skill', path: 'references/principles.md' });
    expect(checkReadPath('skill', job)).toMatchObject({ ok: true, root: 'skill', path: '' });
    expect(checkReadPath('Inbox/a.pdf', job)).toMatchObject({ ok: true, root: 'source' });
    expect(checkReadPath('Inbox/notes/week1.md', job)).toMatchObject({ ok: true, root: 'source' });
    expect(checkReadPath(`${OUT}/Concepts/A.md`, job)).toMatchObject({ ok: true, root: 'output' });
  });
  it('reads copied sources under the output folder as sources', () => {
    const copied = { outputFolder: OUT, sources: [`${OUT}/_sources/a.pdf`] };
    expect(checkReadPath(`${OUT}/_sources/a.pdf`, copied)).toMatchObject({ ok: true, root: 'source' });
    expect(checkReadPath(`${OUT}/Concepts/A.md`, copied)).toMatchObject({ ok: true, root: 'output' });
  });
  it('refuses the rest of the vault, escapes and hidden paths', () => {
    for (const p of ['Private/diary.md', '.obsidian/app.json', 'skill/../x', 'Inbox/a.pdf/../../Private/x.md', '/etc/passwd', 'Inbox/other.pdf']) {
      expect(checkReadPath(p, job).ok, p).toBe(false);
    }
  });
});

function env(files: Record<string, string> = {}): { env: ToolEnv; vault: FakeVault; events: EngineEvent[] } {
  const vault = new FakeVault(files);
  const events: EngineEvent[] = [];
  return {
    vault, events,
    env: {
      job: { outputFolder: OUT, sources: ['Inbox/a.md'] },
      skill: { 'SKILL.md': 'skill text', 'references/principles.md': 'principles' },
      vault, docs: new Map([['Inbox/a.md', 'A'.repeat(70_000)]]), written: new Set<string>(), emit: (e) => events.push(e),
    },
  };
}
const call = (name: string, input: Record<string, unknown>) => ({ id: 'id1', name, input });

describe('executeTool', () => {
  it('write_file creates the note, emits one file event per path, and reports overwrite', async () => {
    const { env: e, vault, events } = env();
    const r1 = await executeTool(call('write_file', { path: `${OUT}/A.md`, content: '# A' }), e);
    expect(r1.result.isError).toBe(false);
    expect(vault.text.get(`${OUT}/A.md`)).toBe('# A');
    await executeTool(call('write_file', { path: `${OUT}/A.md`, content: '# A2' }), e);
    expect(events.filter((x) => x.kind === 'file')).toEqual([{ kind: 'file', path: `${OUT}/A.md` }]);
    expect(vault.text.get(`${OUT}/A.md`)).toBe('# A2');
  });
  it('write_file only appends to a note from an earlier run', async () => {
    const { env: e, vault, events } = env({ [`${OUT}/Old.md`]: '# Old\n\nFirst text.' });
    const bad = await executeTool(call('write_file', { path: `${OUT}/Old.md`, content: '# Rewritten' }), e);
    expect(bad.result.isError).toBe(true);
    expect(bad.result.content).toMatch(/append/i);
    expect(vault.text.get(`${OUT}/Old.md`)).toBe('# Old\n\nFirst text.');
    const ok = await executeTool(call('write_file', { path: `${OUT}/Old.md`, append: true, content: '## Update from [[L2]]\nMore. <script>x</script>' }), e);
    expect(ok.result.isError).toBe(false);
    expect(ok.result.content).toMatch(/^Appended/);
    const text = vault.text.get(`${OUT}/Old.md`) ?? '';
    expect(text.startsWith('# Old\n\nFirst text.\n\n## Update from [[L2]]')).toBe(true);
    expect(text).not.toContain('<script>');
    expect(events).toEqual([]);
    const again = await executeTool(call('write_file', { path: `${OUT}/Old.md`, append: true, content: '## Update from [[L2]]\nSame again.' }), e);
    expect(again.result.isError).toBe(true);
    expect(vault.text.get(`${OUT}/Old.md`)).toBe(text);
  });
  it('write_file refuses an escape and writes nothing', async () => {
    const { env: e, vault, events } = env();
    for (const p of [`${OUT}/../x.md`, '.obsidian/x.json', '/abs.md', 'Other/x.md']) {
      const r = await executeTool(call('write_file', { path: p, content: 'x' }), e);
      expect(r.result.isError, p).toBe(true);
    }
    expect(vault.writes).toEqual([]);
    expect(events).toEqual([]);
  });
  it('write_file rejects missing or oversized content', async () => {
    const { env: e } = env();
    expect((await executeTool(call('write_file', { path: `${OUT}/A.md` }), e)).result.isError).toBe(true);
    expect((await executeTool(call('write_file', { path: `${OUT}/A.md`, content: 'x'.repeat(300_000) }), e)).result.isError).toBe(true);
  });
  it('read_file reads skill files and pages long sources with an offset', async () => {
    const { env: e } = env();
    expect((await executeTool(call('read_file', { path: 'skill/SKILL.md' }), e)).result.content).toBe('skill text');
    const first = (await executeTool(call('read_file', { path: 'Inbox/a.md' }), e)).result.content;
    expect(first).toMatch(/truncated.*offset=\d+/);
    const off = /offset=(\d+)/.exec(first)?.[1] ?? '';
    const next = (await executeTool(call('read_file', { path: 'Inbox/a.md', offset: Number(off) }), e)).result;
    expect(next.isError).toBe(false);
    expect(next.content.length).toBeGreaterThan(10_000);
  });
  it('read_file refuses outside paths and unknown skill files', async () => {
    const { env: e } = env({ 'Private/x.md': 'secret' });
    expect((await executeTool(call('read_file', { path: 'Private/x.md' }), e)).result.isError).toBe(true);
    expect((await executeTool(call('read_file', { path: 'skill/nope.md' }), e)).result.isError).toBe(true);
  });
  it('list_dir lists the virtual skill folder and the output folder', async () => {
    const { env: e } = env({ [`${OUT}/A.md`]: 'a', [`${OUT}/Concepts/B.md`]: 'b' });
    const skill = (await executeTool(call('list_dir', { path: 'skill' }), e)).result.content;
    expect(skill).toContain('SKILL.md');
    expect(skill).toContain('references/');
    const out = (await executeTool(call('list_dir', { path: OUT }), e)).result.content;
    expect(out).toContain('A.md');
    expect(out).toContain('Concepts/');
    expect((await executeTool(call('list_dir', { path: 'Private' }), e)).result.isError).toBe(true);
  });
  it('done ends the run with a summary', async () => {
    const { env: e } = env();
    const r = await executeTool(call('done', { summary: 'built 3 notes' }), e);
    expect(r.done).toBe('built 3 notes');
  });
  it('unknown tools and bad JSON arguments become error results', async () => {
    const { env: e } = env();
    expect((await executeTool(call('rm_rf', {}), e)).result.isError).toBe(true);
    expect((await executeTool({ id: 'x', name: 'write_file', input: {}, badInput: 'arguments were not valid JSON' }, e)).result.isError).toBe(true);
  });
});
