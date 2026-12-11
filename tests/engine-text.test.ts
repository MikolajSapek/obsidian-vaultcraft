import { describe, expect, it } from 'vitest';
import { missingText } from '../src/wizard/engine-text';

describe('missingText', () => {
  it('names the path when a custom CLI path is missing', () => {
    expect(missingText({ engine: 'claude', found: false, error: 'CLI not found at /nonexistent/claude.' }))
      .toBe('Not found at /nonexistent/claude');
  });
  it('says PATH when auto-detect finds nothing', () => {
    expect(missingText({ engine: 'claude', found: false, error: 'claude not found. Install it or set the CLI path.' }))
      .toBe('Not found on PATH');
    expect(missingText({ engine: 'codex', found: false })).toBe('Not found on PATH');
  });
  it('passes other reasons through, and keeps API wording', () => {
    expect(missingText({ engine: 'claude', found: false, error: 'Could not run --version.' })).toBe('Not ready: Could not run --version');
    expect(missingText({ engine: 'api', found: false })).toBe('Not set up');
  });
});
