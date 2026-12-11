/** The README is the directory listing. Keep its version and disclosures current. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8')) as { version: string };

describe('README stays current with the release', () => {
  it('states the version that manifest.json ships', () => {
    const stated = /\*\*Version (\d+\.\d+\.\d+)/.exec(readme);
    expect(stated?.[1], 'README has no "**Version X.Y.Z" line').toBeDefined();
    expect(stated?.[1]).toBe(manifest.version);
  });

  it('says the plugin is desktop only', () => {
    expect(readme).toMatch(/desktop/i);
  });

  it('mentions both Claude Code and Codex', () => {
    expect(readme).toContain('Claude Code');
    expect(readme).toContain('Codex');
  });

  it('has a privacy and network disclosure section', () => {
    expect(readme).toMatch(/^##\s+Privacy and network use/m);
  });
});

describe('README documents the safety model', () => {
  it('says source text is untrusted and what the API engine neutralises', () => {
    expect(readme).toMatch(/untrusted/i);
    expect(readme).toMatch(/dataviewjs/);
    expect(readme).toMatch(/Approve/);
  });
});
