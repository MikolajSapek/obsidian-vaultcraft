import { describe, expect, it } from 'vitest';
import { buildSystemPrompt, buildUserMessage } from '../src/engine/api/prompt';
import { join } from 'node:path';
import { readSkillFiles } from '../scripts/skill-bundle.mjs';

const SKILL_FILES = readSkillFiles(join(__dirname, '..', 'skill'));

describe('buildSystemPrompt', () => {
  const sp = buildSystemPrompt(SKILL_FILES);
  it('contains the skill and the two references it says to read first, not every phase file', () => {
    expect(sp.text).toContain('# vaultcraft');
    expect(sp.text).toContain('references/principles.md');
    expect(sp.text).toContain(SKILL_FILES['references/operations.md']?.slice(0, 80));
    expect(sp.text).not.toContain(SKILL_FILES['references/phase-4-notes.md']?.slice(200, 300));
    expect(sp.text).not.toMatch(/^name: vaultcraft$/m);
  });
  it('tells the model how to reach the phase files and what the tools are', () => {
    expect(sp.text).toContain('skill/references/phase-4-notes.md');
    for (const t of ['list_dir', 'read_file', 'write_file', 'done']) expect(sp.text).toContain(t);
  });
  it('stays under a sane token budget for a long context window', () => {
    expect(sp.approxTokens).toBeLessThan(16_000);
    expect(sp.approxTokens).toBeGreaterThan(3_000);
  });
});

describe('buildUserMessage', () => {
  it('puts the handoff prompt first, then path rules, then sources', () => {
    const m = buildUserMessage({ prompt: 'VAULTCRAFT_HANDOFF: x', outputFolder: 'Out/V', sources: ['In/a.md'] }, '<source path="In/a.md">A</source>');
    expect(m.startsWith('VAULTCRAFT_HANDOFF: x')).toBe(true);
    expect(m.indexOf('Out/V')).toBeGreaterThan(m.indexOf('x'));
    expect(m).toContain('<source path="In/a.md">A</source>');
    expect(m).toMatch(/ignore.*absolute/i);
  });
});
