import { describe, expect, it } from 'vitest';
import {
  FLY_MS, MAX_GROWTH, TONE_LEVELS, actionFor, dissolve, finalLine, metaLine, flyOut, formatElapsed, growth, layout, makeSquares,
  parseColor, place, popBoost, project, rotateXY, shade, sizeFor, toneLevel, tintColor, truncate,
} from '../src/wizard/thinking-model';

describe('thinking model', () => {
  it('builds the same loose ball every time', () => {
    const a = makeSquares(120);
    expect(a).toHaveLength(120);
    expect(makeSquares(120)).toEqual(a);
    for (const s of a) {
      expect(Math.hypot(s.x, s.y, s.z)).toBeGreaterThan(0.09);
      expect(Math.hypot(s.x, s.y, s.z)).toBeLessThan(1.01);
      expect([0, 1, 2]).toContain(s.color);
    }
  });

  it('rotates without changing distance from the centre', () => {
    const p = { x: 0.3, y: -0.5, z: 0.7 };
    const q = rotateXY(p, 1.1, 2.3);
    expect(Math.hypot(q.x, q.y, q.z)).toBeCloseTo(Math.hypot(p.x, p.y, p.z), 10);
    expect(rotateXY(p, 0, 0)).toEqual(p);
  });

  it('projects nearer points larger and keeps the centre at the origin', () => {
    const near = project({ x: 0.5, y: 0, z: -0.8 }, 3);
    const far = project({ x: 0.5, y: 0, z: 0.8 }, 3);
    expect(near.scale).toBeGreaterThan(far.scale);
    expect(near.x).toBeGreaterThan(far.x);
    expect(project({ x: 0, y: 0, z: 0 }, 3)).toMatchObject({ x: 0, y: 0 });
  });

  it('grows with notes up to a cap', () => {
    expect(growth(0)).toBe(1);
    expect(growth(10)).toBeGreaterThan(growth(2));
    expect(growth(10_000)).toBe(MAX_GROWTH);
  });

  it('pop boost decays from 1 to 0', () => {
    expect(popBoost(0)).toBe(1);
    expect(popBoost(350)).toBeGreaterThan(0);
    expect(popBoost(350)).toBeLessThan(1);
    expect(popBoost(5000)).toBe(0);
    expect(popBoost(-5)).toBe(1);
  });

  it('lays squares out back to front and is deterministic', () => {
    const sq = makeSquares(80);
    const a = layout(sq, 1234, { notes: 3, pops: [], tumble: true });
    expect(layout(sq, 1234, { notes: 3, pops: [], tumble: true })).toEqual(a);
    expect(a).toHaveLength(80);
    for (let i = 1; i < a.length; i++) expect(a[i]!.depth).toBeGreaterThanOrEqual(a[i - 1]!.depth);
  });

  it('holds still when tumble is off', () => {
    const sq = makeSquares(40);
    const o = { notes: 0, pops: [], tumble: false };
    expect(layout(sq, 0, o)).toEqual(layout(sq, 99_999, o));
  });

  it('makes a popped square bigger and brighter', () => {
    const sq = makeSquares(40);
    const base = layout(sq, 500, { notes: 1, pops: [], tumble: false });
    const popped = layout(sq, 500, { notes: 1, pops: [{ index: 5, at: 480 }], tumble: false });
    const pick = (l: typeof base) => l.find((d) => d.index === 5)!;
    expect(pick(popped).size).toBeGreaterThan(pick(base).size);
    expect(pick(popped).alpha).toBe(1);
  });

  it('derives the status line from events', () => {
    expect(actionFor({ kind: 'file', path: 'V/concepts/Light reactions.md' }, 'x')).toBe('Writing Light reactions.md');
    expect(actionFor({ kind: 'log', text: 'Reading Calvin cycle.pdf (3 pages)' }, 'x')).toBe('Reading Calvin cycle.pdf (3 pages)');
    expect(actionFor({ kind: 'file', path: 'V/.vault-progress.md' }, 'Writing A.md')).toBe('Writing A.md');
    expect(actionFor({ kind: 'log', text: 'Writing V/.vaultcraft/tmp/x.md' }, 'Writing A.md')).toBe('Writing A.md');
    expect(actionFor({ kind: 'log', text: 'Reading /Users/me/Vaults/Test/.obsidian/plugins/vaultcraft/skill/SKILL.md' }, 'x')).toBe('Reading SKILL.md');
    expect(actionFor({ kind: 'log', text: 'tokens used: 120' }, 'prev')).toBe('prev');
    expect(actionFor({ kind: 'phase', label: 'Phase 2 of 9' }, 'Starting...')).toBe('Phase 2 of 9');
    expect(actionFor({ kind: 'phase', label: 'Phase 2 of 9' }, 'Writing A.md')).toBe('Writing A.md');
  });

  it('hides skill files behind one friendly label, keeps source names', () => {
    const dir = '/Users/me/Vaults/T/.obsidian/plugins/vaultcraft/skill';
    expect(actionFor({ kind: 'log', text: `Reading ${dir}/references/goal-checks.md` }, 'x', dir)).toBe('Reading vaultcraft instructions');
    expect(actionFor({ kind: 'log', text: `Reading ${dir}/SKILL.md` }, 'x', dir)).toBe('Reading vaultcraft instructions');
    expect(actionFor({ kind: 'log', text: 'Reading /Users/me/Sources/Calvin cycle.pdf' }, 'x', dir)).toBe('Reading Calvin cycle.pdf');
    expect(actionFor({ kind: 'log', text: `Reading ${dir}-other/a.md` }, 'x', dir)).toBe('Reading a.md');
  });

  it('draws many tiny squares, some medium, few large', () => {
    const sizes = Array.from({ length: 1000 }, (_, i) => sizeFor(i / 1000));
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]!).toBeGreaterThanOrEqual(sizes[i - 1]!);
    expect(sizes[0]!).toBeGreaterThan(0.01);
    expect(sizes[999]!).toBeLessThan(0.1);
    expect(sizes.filter((v) => v < 0.03).length).toBeGreaterThan(500);
    expect(sizes.filter((v) => v > 0.06).length).toBeLessThanOrEqual(150);
    expect(sizes.filter((v) => v > 0.04 && v <= 0.06).length).toBeGreaterThan(50);
  });

  it('builds a few hundred squares with a size spread and a denser core', () => {
    const sq = makeSquares(420);
    const sizes = sq.map((s) => s.size);
    expect(Math.max(...sizes)).toBeGreaterThan(Math.min(...sizes) * 3);
    const inner = sq.filter((s) => s.radius < 0.5).length;
    expect(inner / sq.length).toBeGreaterThan(0.125);
  });

  it('shades the lit and near side lighter and more opaque', () => {
    const lit = shade(1, -1), dark = shade(-1, 1);
    expect(lit.tone).toBeGreaterThan(dark.tone);
    expect(lit.alpha).toBeGreaterThan(dark.alpha);
    for (const v of [lit, dark, shade(0, 0), shade(5, -5), shade(-5, 5)]) {
      expect(v.tone).toBeGreaterThanOrEqual(-1);
      expect(v.tone).toBeLessThanOrEqual(1);
      expect(v.alpha).toBeGreaterThanOrEqual(0.2);
      expect(v.alpha).toBeLessThanOrEqual(1);
    }
  });

  it('maps tone to a tint level', () => {
    expect(toneLevel(-1)).toBe(0);
    expect(toneLevel(1)).toBe(TONE_LEVELS - 1);
    expect(toneLevel(0)).toBe(Math.floor(TONE_LEVELS / 2));
    expect(toneLevel(9)).toBe(TONE_LEVELS - 1);
  });

  it('parses css colours and tints them', () => {
    expect(parseColor('#7b6cd9')).toEqual([123, 108, 217]);
    expect(parseColor('#fff')).toEqual([255, 255, 255]);
    expect(parseColor('rgb(10, 20, 30)')).toEqual([10, 20, 30]);
    expect(parseColor('rgba(10,20,30,0.5)')).toEqual([10, 20, 30]);
    expect(parseColor('nope')).toBeNull();
    expect(tintColor([100, 100, 100], 0)).toBe('rgb(100,100,100)');
    const light = parseColor(tintColor([100, 100, 100], 1))!;
    const dark = parseColor(tintColor([100, 100, 100], -1))!;
    expect(light[0]).toBeGreaterThan(100);
    expect(dark[0]).toBeLessThan(100);
  });

  it('flies a square out and back with easing', () => {
    expect(flyOut(0)).toBe(0);
    expect(flyOut(-10)).toBe(0);
    expect(flyOut(FLY_MS)).toBe(0);
    expect(flyOut(FLY_MS * 2)).toBe(0);
    let peak = 0, peakAt = 0;
    for (let a = 0; a <= FLY_MS; a += 10) {
      const v = flyOut(a);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      if (v > peak) { peak = v; peakAt = a; }
    }
    expect(peak).toBeCloseTo(1, 1);
    expect(peakAt).toBeGreaterThan(FLY_MS * 0.1);
    expect(peakAt).toBeLessThan(FLY_MS * 0.5);
    expect(flyOut(FLY_MS * 0.1)).toBeLessThan(flyOut(FLY_MS * 0.3));
    expect(flyOut(FLY_MS * 0.9)).toBeLessThan(flyOut(FLY_MS * 0.6));
  });

  it('dissolves only far-side fragments', () => {
    expect(dissolve(-0.8, 1)).toBe(0);
    expect(dissolve(0.9, 0)).toBe(0);
    expect(dissolve(0.9, 1)).toBeGreaterThan(0.5);
    expect(dissolve(0.9, 1)).toBeGreaterThan(dissolve(0.3, 1));
    expect(dissolve(9, 1)).toBeLessThanOrEqual(1);
  });

  it('keeps a flying square inside the canvas and brightens it', () => {
    const sq = makeSquares(420);
    const base = layout(sq, 500, { notes: 1, pops: [], tumble: false });
    const fly = layout(sq, 500 + FLY_MS * 0.3, { notes: 1, pops: [{ index: 9, at: 500 }], tumble: false });
    const pick = (l: typeof base) => l.find((d) => d.index === 9)!;
    expect(pick(fly).level).toBe(TONE_LEVELS - 1);
    expect(pick(fly).alpha).toBe(1);
    expect(Math.hypot(pick(fly).x, pick(fly).y)).toBeGreaterThan(Math.hypot(pick(base).x, pick(base).y) - 1e-9);
  });

  it('truncates and formats time', () => {
    expect(truncate('short', 10)).toBe('short');
    expect(truncate('x'.repeat(60), 20)).toHaveLength(20);
    expect(truncate('x'.repeat(60), 20).endsWith('...')).toBe(true);
    expect(formatElapsed(84_000)).toBe('1:24');
    expect(formatElapsed(5_000)).toBe('0:05');
    expect(formatElapsed(3_725_000)).toBe('1:02:05');
    expect(formatElapsed(-1)).toBe('0:00');
  });

  it('keeps every square inside the canvas, even popped at the edge', () => {
    const squares = makeSquares(150);
    const w = 300, h = 260, R = Math.min(w, h) / 2 / 1.6;
    const pops = squares.map((q) => ({ index: q.index, at: 0 }));
    for (const t of [0, 4000, 9000, 20000]) {
      for (const notes of [0, 30, 80]) {
        for (const d of layout(squares, t, { notes, pops, tumble: true })) {
          const b = place(d, R, w, h);
          expect(b.cx - b.half).toBeGreaterThanOrEqual(0);
          expect(b.cx + b.half).toBeLessThanOrEqual(w);
          expect(b.cy - b.half).toBeGreaterThanOrEqual(0);
          expect(b.cy + b.half).toBeLessThanOrEqual(h);
        }
      }
    }
  });

  it('leaves squares that already fit where they are', () => {
    const b = place({ index: 0, x: 0.1, y: -0.1, size: 0.05, angle: 0, color: 0, level: 3, alpha: 1, depth: 0 }, 50, 300, 300);
    expect(b.cx).toBeCloseTo(155);
    expect(b.cy).toBeCloseTo(145);
  });

  it('final line shows the end state, not the last action', () => {
    expect(finalLine('cancelled')).toBe('');
    expect(finalLine('done')).toBe('');
    expect(finalLine('failed')).toBe('Build failed');
  });
});

describe('metaLine', () => {
  it('writes one line per state', () => {
    expect(metaLine('running', 12_000, 3)).toBe('Thinking 0:12 \u00b7 3 notes written');
    expect(metaLine('done', 379_000, 32)).toBe('32 notes in 6:19');
    expect(metaLine('done', 5_000, 1)).toBe('1 note in 0:05');
    expect(metaLine('cancelled', 19_000, 0)).toBe('Stopped after 0:19. 0 notes written.');
    expect(metaLine('cancelled', 19_000, 1)).toBe('Stopped after 0:19. 1 note written.');
    expect(metaLine('failed', 62_000, 2)).toBe('Failed after 1:02. 2 notes written.');
  });
});
