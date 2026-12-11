import { describe, expect, it } from 'vitest';
import { firstSentence, tailText, saidText } from '../src/prose';

describe('firstSentence', () => {
  it('skips frontmatter and headings and takes the first sentence', () => {
    const md = '---\ntags: [a]\n---\n# Photosystem II\n\nThe first protein complex of the light reactions. It splits water.\n';
    expect(firstSentence(md)).toBe('The first protein complex of the light reactions.');
  });
  it('skips callout markers and quote bars', () => {
    expect(firstSentence('> [!abstract] Summary\n> Plants turn light into sugar. More.')).toBe('Plants turn light into sugar.');
  });
  it('drops embeds and unwraps wikilinks and links', () => {
    const md = '![[figure.png]]\n\nSee [[Calvin cycle|the cycle]] and [[ATP]] in [docs](http://x.y). Next.';
    expect(firstSentence(md)).toBe('See the cycle and ATP in docs.');
  });
  it('skips code fences, tables and rules', () => {
    expect(firstSentence('```\ncode. here\n```\n| a | b |\n|---|---|\n---\nReal text. Tail.')).toBe('Real text.');
  });
  it('strips emphasis, code ticks and list bullets', () => {
    expect(firstSentence('- **Bold** and `code` here. Rest')).toBe('Bold and code here.');
  });
  it('caps the length at a word boundary', () => {
    const out = firstSentence(`${'word '.repeat(80)}end.`, 40);
    expect(out.length).toBeLessThanOrEqual(40);
    expect(out.endsWith('...')).toBe(true);
  });
  it('returns an empty string when there is no prose', () => {
    expect(firstSentence('---\na: 1\n---\n# Only a heading\n')).toBe('');
    expect(firstSentence('')).toBe('');
  });
  it('keeps a sentence without final punctuation', () => {
    expect(firstSentence('Just a line')).toBe('Just a line');
  });
});

describe('tailText', () => {
  it('keeps the last chars with a leading ellipsis', () => {
    expect(tailText('abcdef', 3)).toBe('...def');
    expect(tailText('abc', 5)).toBe('abc');
  });
});

describe('saidText', () => {
  it('collapses whitespace and drops phase footers', () => {
    expect(saidText('Reading the files.\n\nThen   writing.\n── vaultcraft · phase 2/5 · concepts ──')).toBe('Reading the files. Then writing.');
  });
  it('returns an empty string for blank text', () => {
    expect(saidText('  \n ')).toBe('');
  });
});
