import { describe, expect, it } from 'vitest';
import { stripHiddenLinks } from '../src/link-strip';

describe('stripHiddenLinks', () => {
  it('drops a list line that only holds the link', () => {
    expect(stripHiddenLinks('# Hi\n- [[.vault-progress]]\n- [[Real]]\n')).toBe('# Hi\n- [[Real]]\n');
  });
  it('keeps the alias as plain text', () => {
    expect(stripHiddenLinks('See [[.vault-progress|the log]] now')).toBe('See the log now');
  });
  it('removes a bare link inside a sentence', () => {
    expect(stripHiddenLinks('Status: [[.vault-progress]] ok')).toBe('Status:  ok');
  });
  it('handles .md suffix and heading anchors', () => {
    expect(stripHiddenLinks('a\n[[.vault-progress.md]]\n[[.vault-progress#Goal|goal]]\nb')).toBe('a\ngoal\nb');
  });
  it('leaves other links and text untouched', () => {
    const s = '[[Note]] and [[.vault-progress-x]] and .vault-progress mention';
    expect(stripHiddenLinks(s)).toBe(s);
  });
  it('returns the same string when nothing matches', () => {
    expect(stripHiddenLinks('plain')).toBe('plain');
  });
});
