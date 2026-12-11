import { describe, expect, it } from 'vitest';
import { extractSources, renderSources } from '../src/engine/api/sources';
import { FakeVault } from './helpers/fake-vault';

const pdfPages = (_d: ArrayBuffer): Promise<string[]> => Promise.resolve(['page one', 'page two']);

describe('extractSources', () => {
  it('reads md and txt as text, pdf per page, and skips other binaries with a log line', async () => {
    const vault = new FakeVault({ 'In/a.md': '# A', 'In/b.txt': 'bee' });
    vault.binary.set('In/c.pdf', new ArrayBuffer(4));
    vault.binary.set('In/d.pptx', new ArrayBuffer(4));
    const logs: string[] = [];
    const docs = await extractSources(['In/a.md', 'In/b.txt', 'In/c.pdf', 'In/d.pptx'], { vault, pdfPages }, (l) => logs.push(l));
    expect(docs.map((d) => [d.path, d.kind])).toEqual([['In/a.md', 'text'], ['In/b.txt', 'text'], ['In/c.pdf', 'pdf']]);
    expect(docs[2]?.text).toContain('--- page 2 ---');
    expect(docs[2]?.text).toContain('page two');
    expect(logs.join('\n')).toMatch(/Skipped In\/d\.pptx/);
  });
  it('expands folders and logs unreadable files instead of throwing', async () => {
    const vault = new FakeVault({ 'In/dir/a.md': 'A', 'In/dir/img.png': '' });
    vault.text.delete('In/dir/img.png');
    vault.binary.set('In/dir/img.png', new ArrayBuffer(1));
    const logs: string[] = [];
    const bad = { vault, pdfPages: () => Promise.reject(new Error('boom')) };
    vault.binary.set('In/dir/x.pdf', new ArrayBuffer(1));
    const docs = await extractSources(['In/dir'], bad, (l) => logs.push(l));
    expect(docs.map((d) => d.path)).toEqual(['In/dir/a.md']);
    expect(logs.join('\n')).toMatch(/x\.pdf/);
  });
  it('caps one file and flags it as truncated', async () => {
    const vault = new FakeVault({ 'In/big.md': 'x'.repeat(50) });
    const docs = await extractSources(['In/big.md'], { vault, pdfPages }, () => undefined, { maxFileChars: 20 });
    expect(docs[0]?.text).toHaveLength(20);
    expect(docs[0]?.truncated).toBe(true);
  });
  it('stops when aborted', async () => {
    const vault = new FakeVault({ 'In/a.md': 'A' });
    const ac = new AbortController();
    ac.abort();
    await expect(extractSources(['In/a.md'], { vault, pdfPages }, () => undefined, {}, ac.signal)).rejects.toThrow(/abort/i);
  });
});

describe('renderSources', () => {
  it('includes text up to the per-file and total caps and tells the model what was cut', () => {
    const docs = [
      { path: 'In/a.md', kind: 'text' as const, text: 'a'.repeat(100), truncated: false },
      { path: 'In/b.md', kind: 'text' as const, text: 'b'.repeat(100), truncated: false },
      { path: 'In/c.md', kind: 'text' as const, text: 'c'.repeat(100), truncated: false },
    ];
    const r = renderSources(docs, { perFileChars: 60, totalChars: 120 });
    expect(r.text).toContain('<source path="In/a.md"');
    expect(r.text).toMatch(/truncated: 60 of 100 characters/);
    expect(r.text).toMatch(/read_file/);
    expect(r.text).toContain('In/c.md');
    expect(r.text).not.toContain('c'.repeat(50));
    expect(r.omitted).toContain('In/c.md');
  });
});
