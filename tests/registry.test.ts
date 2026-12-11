import { describe, expect, it } from 'vitest';
import { DEFAULT_API_SETTINGS } from '../src/engine/api/config';
import { pickRunner } from '../src/engine/registry';
import type { EngineJob } from '../src/engine/types';

const job: EngineJob = { prompt: 'p', vaultRoot: '/v', outputFolder: 'o', sources: [], skillDir: '/s' };
const settings = (engine: 'claude' | 'codex' | 'api') => ({ engine, models: { claude: '', codex: '', api: '' } });
const never = new AbortController().signal;

describe('pickRunner', () => {
  it('api without options reports that it is not set up', async () => {
    const r = await pickRunner(settings('api'), {}).run(job, () => undefined, never);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/not set up/i);
  });
  it('api with options returns the real runner, which checks for a key first', async () => {
    const api = { settings: DEFAULT_API_SETTINGS, apiKey: null, skill: {}, deps: {} as never };
    const r = await pickRunner({ ...settings('api'), api }, {}).run(job, () => undefined, never);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/api key/i);
  });
  it('a missing CLI resolves to a clear error instead of throwing', async () => {
    const r = await pickRunner(settings('claude'), { claude: { engine: 'claude', found: false, error: 'claude not found.' } })
      .run(job, () => undefined, never);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/not found/i);
  });
  it('no status at all resolves to an error', async () => {
    const r = await pickRunner(settings('codex'), {}).run(job, () => undefined, never);
    expect(r.ok).toBe(false);
  });
  it('a found CLI yields a runner object', () => {
    const runner = pickRunner(settings('codex'), { codex: { engine: 'codex', found: true, path: '/bin/codex' } });
    expect(typeof runner.run).toBe('function');
  });
});
