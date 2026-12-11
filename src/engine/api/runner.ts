// The API engine as an EngineRunner. Pure: every outside effect comes in through ApiDeps.
import type { SkillFiles } from '../skill-unpack';
import type { EngineRunner } from '../types';
import { createAdapter } from './adapter';
import type { ApiSettings } from './config';
import { runAgent, type Limits } from './loop';
import { apiReadiness } from './readiness';
import { ApiError, type ApiDeps } from './types';

export interface ApiRunnerOptions {
  readonly settings: ApiSettings;
  /** Resolved from SecretStorage by the caller, at run time. */
  readonly apiKey: string | null;
  readonly skill: SkillFiles;
  readonly deps: ApiDeps;
  readonly limits?: Partial<Limits>;
  /** Host the user approved on this device (never from synced data); null when none. */
  readonly approvedHost?: string | null;
}

export function createApiRunner(opts: ApiRunnerOptions): EngineRunner {
  return {
    async run(job, onEvent, signal) {
      const ready = apiReadiness(opts.settings, opts.apiKey, opts.approvedHost ?? null);
      if (!ready.ready) return { ok: false, cancelled: false, filesWritten: 0, error: ready.error };
      let adapter;
      try {
        adapter = createAdapter(opts.settings);
      } catch (e: unknown) {
        const error = e instanceof ApiError ? e.message : 'The API settings are not valid.';
        return { ok: false, cancelled: false, filesWritten: 0, error };
      }
      return runAgent({ adapter, apiKey: opts.apiKey, skill: opts.skill, job, deps: opts.deps, onEvent, signal, limits: { tokenBudget: opts.settings.tokenBudget, ...opts.limits } });
    },
  };
}
