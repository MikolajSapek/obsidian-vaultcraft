import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSkillFiles } from '../scripts/skill-bundle.mjs';

describe('readSkillFiles', () => {
  it('reads the real skill with every part the engines need', () => {
    const files = readSkillFiles(join(__dirname, '..', 'skill'));
    expect(Object.keys(files)).toEqual(expect.arrayContaining([
      'SKILL.md', 'VERSION', 'scripts/check_vault.py', 'references/principles.md', 'templates/concept.md',
    ]));
    expect(files.VERSION).toMatch(/^tag: v/);
  });
});
