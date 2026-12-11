// Single place that maps the chosen engine to a runner.
import { createApiRunner, type ApiRunnerOptions } from './api/runner';
import { createCliRunner, type RunnerDeps } from './cli-runner';
import type { EngineId, EngineResult, EngineRunner } from './types';

export interface RunnerSettings {
  readonly engine: EngineId;
  /** Per-engine model; '' or missing means the CLI default. */
  readonly models: Partial<Record<EngineId, string>>;
  /** Everything the API engine needs (settings, key, vault access); required when engine is 'api'. */
  readonly api?: ApiRunnerOptions;
}

export interface CliStatusLike {
  readonly engine: string;
  readonly found: boolean;
  readonly path?: string;
  readonly error?: string;
}

const fail = (error: string): EngineResult => ({ ok: false, cancelled: false, filesWritten: 0, error });
const failing = (error: string): EngineRunner => ({ run: () => Promise.resolve(fail(error)) });

export function pickRunner(
  settings: RunnerSettings,
  statuses: Partial<Record<EngineId, CliStatusLike>>,
  deps: Partial<RunnerDeps> = {},
): EngineRunner {
  const { engine } = settings;
  if (engine === 'api') {
    return settings.api ? createApiRunner(settings.api) : failing('The API key engine is not set up. Open Settings, vaultcraft, Engines, API key.');
  }
  const status = statuses[engine];
  const label = engine === 'claude' ? 'Claude Code' : 'Codex';
  if (!status?.found || !status.path) {
    return failing(status?.error ?? `${label} was not found. Install it or set its path in settings.`);
  }
  return createCliRunner(engine, status.path, settings.models[engine] ?? '', deps);
}
