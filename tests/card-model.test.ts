import { describe, expect, it } from 'vitest';
import {
  cardMeta, estimateLine, findIndexNote, isArmed, noteFolder, noteTitle, recentNotes, resultLine, statusTag, vaultName,
} from '../src/wizard/card-model';
import { noteColor, popIndex, makeSquares } from '../src/wizard/thinking-model';

describe('statusTag', () => {
  it('maps states to a label and marker', () => {
    expect(statusTag('running', false)).toEqual({ label: 'Building', marker: 'is-running' });
    expect(statusTag('running', true)).toEqual({ label: 'Stopping', marker: 'is-running' });
    expect(statusTag('done', false)).toEqual({ label: 'Done', marker: 'is-done' });
    expect(statusTag('cancelled', false)).toEqual({ label: 'Stopped', marker: 'is-stopped' });
    expect(statusTag('failed', false)).toEqual({ label: 'Failed', marker: 'is-failed' });
  });
});

describe('names', () => {
  it('uses the last folder segment as the vault name', () => {
    expect(vaultName('vaultcraft/Photosynthesis/')).toBe('Photosynthesis');
    expect(vaultName('Out')).toBe('Out');
    expect(vaultName('')).toBe('Vault');
  });
  it('splits note paths', () => {
    expect(noteTitle('V/concepts/Calvin cycle.md')).toBe('Calvin cycle');
    expect(noteFolder('V/concepts/Calvin cycle.md')).toBe('concepts');
    expect(noteFolder('Calvin.md')).toBe('');
  });
});

describe('cardMeta', () => {
  it('shows time and notes while running', () => {
    expect(cardMeta(134_000, 9)).toBe('2:14 · 9 notes');
    expect(cardMeta(5_000, 1)).toBe('0:05 · 1 note');
    expect(cardMeta(39_000, 0)).toBe('0:39');
  });
  it('adds the estimate while running', () => {
    expect(cardMeta(134_000, 9, 2)).toBe('2:14 · 9 notes · est. 6-11 min');
    expect(cardMeta(39_000, 0, 1)).toBe('0:39 · est. 4-7 min');
  });
});

describe('estimateLine', () => {
  it('scales with the number of sources', () => {
    expect(estimateLine(1)).toBe('est. 4-7 min');
    expect(estimateLine(12)).toBe('est. 26-51 min');
  });
  it('is empty without sources', () => {
    expect(estimateLine(0)).toBe('');
  });
});

describe('resultLine', () => {
  it('words each end state', () => {
    expect(resultLine('done', 193_000, 14)).toBe('14 notes, linked and checked.');
    expect(resultLine('cancelled', 19_000, 0)).toBe('Stopped after 0:19. No notes written.');
    expect(resultLine('cancelled', 19_000, 2)).toBe('Stopped after 0:19. 2 notes written.');
    expect(resultLine('failed', 19_000, 0)).toBe('');
    expect(resultLine('running', 1, 0)).toBe('');
  });
});

describe('recentNotes', () => {
  it('returns the newest first with absolute indexes', () => {
    const files = ['a/1.md', 'a/2.md', 'a/3.md', 'a/4.md', 'a/5.md'];
    expect(recentNotes(files, 4).map((n) => n.index)).toEqual([4, 3, 2, 1]);
    expect(recentNotes(files, 4)[0]?.path).toBe('a/5.md');
    expect(recentNotes([], 4)).toEqual([]);
  });
});

describe('findIndexNote', () => {
  it('finds the start note', () => {
    expect(findIndexNote(['V/concepts/x.md', 'V/00 - Start Here.md'])).toBe('V/00 - Start Here.md');
    expect(findIndexNote(['V/x.md'])).toBeNull();
  });
});

describe('isArmed', () => {
  it('only accepts clicks after the delay', () => {
    expect(isArmed(1000, 1200, 500)).toBe(false);
    expect(isArmed(1000, 1500, 500)).toBe(true);
  });
});

describe('note tint', () => {
  it('matches the square that flies out for that note', () => {
    const squares = makeSquares(420);
    expect(popIndex(0, 420)).toBe(0);
    expect(popIndex(3, 420)).toBe(111);
    expect(popIndex(12, 420)).toBe((12 * 37) % 420);
    expect(noteColor(5, squares)).toBe(squares[popIndex(5, squares.length)]?.color);
  });
});
