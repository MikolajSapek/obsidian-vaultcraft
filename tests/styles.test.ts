import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { concatStyles } from '../scripts/concat-styles.mjs';

describe('concatStyles', () => {
  it('joins styles/*.css sorted', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vc-'));
    writeFileSync(join(dir, 'b.css'), '.b{}');
    writeFileSync(join(dir, 'a.css'), '.a{}');
    writeFileSync(join(dir, 'skip.txt'), 'x');
    const out = concatStyles(dir);
    expect(out.indexOf('.a{}')).toBeLessThan(out.indexOf('.b{}'));
    expect(out).not.toContain('x\n');
  });

  it('generated styles.css contains base and settings parts', () => {
    const css = concatStyles(join(__dirname, '..', 'styles'));
    expect(css).toContain('.vaultcraft-wizard');
    expect(css).toContain('.vaultcraft-settings');
  });
});
