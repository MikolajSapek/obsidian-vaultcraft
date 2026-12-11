import { describe, expect, it } from 'vitest';
import { classify, formatSize, targetPathFor, uniqueName } from '../src/sources';

describe('classify', () => {
  it('maps extensions case-insensitively', () => {
    expect(classify('a.PDF')).toBe('pdf');
    expect(classify('deck.pptx')).toBe('pptx');
    expect(classify('x.docx')).toBe('docx');
    expect(classify('n.md')).toBe('md');
    expect(classify('n.txt')).toBe('txt');
  });
  it('returns null for unknown or missing extension', () => {
    expect(classify('a.zip')).toBeNull();
    expect(classify('pdf')).toBeNull();
    expect(classify('.pdf')).toBeNull();
  });
});

describe('uniqueName', () => {
  it('keeps free names', () => expect(uniqueName(new Set(), 'a.pdf')).toBe('a.pdf'));
  it('appends (2), (3)', () => {
    expect(uniqueName(new Set(['a.pdf']), 'a.pdf')).toBe('a (2).pdf');
    expect(uniqueName(new Set(['a.pdf', 'a (2).pdf']), 'a.pdf')).toBe('a (3).pdf');
  });
  it('handles no extension', () => expect(uniqueName(new Set(['a']), 'a')).toBe('a (2)'));
});

describe('formatSize', () => {
  it('formats units', () => {
    expect(formatSize(0)).toBe('0 B');
    expect(formatSize(900)).toBe('900 B');
    expect(formatSize(1536)).toBe('1.5 KB');
    expect(formatSize(1.2 * 1024 * 1024)).toBe('1.2 MB');
    expect(formatSize(3 * 1024 ** 3)).toBe('3.0 GB');
  });
  it('guards bad input', () => expect(formatSize(-5)).toBe('0 B'));
});

describe('targetPathFor', () => {
  it('builds path', () => expect(targetPathFor('vaultcraft/NLP', 'a.pdf')).toBe('vaultcraft/NLP/_sources/a.pdf'));
  it('sanitises name', () => {
    expect(targetPathFor('o', '../../etc/passwd')).toBe('o/_sources/etc_passwd');
    expect(targetPathFor('o', '.hidden.pdf')).toBe('o/_sources/hidden.pdf');
    expect(targetPathFor('o', 'a\u0000b\\c.pdf')).toBe('o/_sources/ab_c.pdf');
  });
  it('falls back when empty', () => expect(targetPathFor('o', '...')).toBe('o/_sources/file'));
});
