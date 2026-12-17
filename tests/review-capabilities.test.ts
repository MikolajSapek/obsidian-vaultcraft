import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// The Obsidian directory review flags vault-wide enumeration and clipboard use.
// The plugin needs neither, so keep them out of the source.
const SRC = join(__dirname, '..', 'src');
const FORBIDDEN = [/\bclipboard\b/, /\.getFiles\(/, /\.getMarkdownFiles\(/, /\.getAllLoadedFiles\(/, /\.getAllFolders\(/];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('review capabilities', () => {
  it('src uses no clipboard and no vault-wide file listing', () => {
    const hits = sources(SRC).flatMap((file) =>
      FORBIDDEN.filter((re) => re.test(readFileSync(file, 'utf8'))).map((re) => `${file}: ${re}`));
    expect(hits).toEqual([]);
  });
});
