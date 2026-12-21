import { isValidModel } from './engine/cli-args';
import { ENGINES, pathError, type Engine } from './intake';
import { DEFAULT_API_SETTINGS, parseApiSettings, type ApiSettings } from './engine/api/config';
import type { EngineId } from './engine/types';

export interface VaultcraftSettings {
  /** The active engine. */
  engine: EngineId;
  /** Per-engine CLI path override. Empty string means auto-detect. */
  cliPaths: Record<Engine, string>;
  /** Per-engine model. Empty string means the CLI default. */
  models: Record<Engine, string>;
  /** API key engine. The key itself lives in SecretStorage; only its id is saved here. */
  api: ApiSettings;
  defaultOutputParent: string;
}

export const ENGINE_LABELS: Readonly<Record<EngineId, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  api: 'API key',
};

export const ENGINE_IDS: readonly EngineId[] = [...ENGINES, 'api'];

/** Allowed Claude Code model values; '' is the CLI default. */
export const CLAUDE_MODELS: readonly { value: string; label: string }[] = [
  { value: '', label: 'Default (CLI setting)' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
];

export const DEFAULT_SETTINGS: Readonly<VaultcraftSettings> = {
  engine: 'claude',
  cliPaths: { claude: '', codex: '' },
  models: { claude: '', codex: '' },
  api: { ...DEFAULT_API_SETTINGS },
  defaultOutputParent: 'vaultcraft',
};

export function isEngine(value: unknown): value is EngineId {
  return typeof value === 'string' && (ENGINE_IDS as readonly string[]).includes(value);
}

/**
 * Trim; reject empty, absolute, hidden, parent-escaping or Windows-unsafe paths (the same rules as
 * the wizard's output folder) and any segment named like the vault config folder.
 */
export function sanitizeOutputParent(raw: string, configDir = ''): string {
  const trimmed = raw.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!trimmed || trimmed.startsWith('/') || pathError('Output folder', trimmed, configDir) !== null) return DEFAULT_SETTINGS.defaultOutputParent;
  const cfg = configDir.trim().toLowerCase();
  if (cfg && trimmed.split('/').some((part) => part.toLowerCase() === cfg)) return DEFAULT_SETTINGS.defaultOutputParent;
  return trimmed;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function validModel(engine: Engine, value: unknown): string {
  const v = trimmed(value);
  if (engine === 'claude') return CLAUDE_MODELS.some((m) => m.value === v) ? v : '';
  return isValidModel(v) ? v : '';
}

/** Validate saved data (new or old shape) into fresh settings. Never throws, never aliases defaults. */
export function parseSettings(raw: unknown): VaultcraftSettings {
  const r = asRecord(raw);
  const engine: EngineId = isEngine(r.engine) ? r.engine : DEFAULT_SETTINGS.engine;
  const paths = asRecord(r.cliPaths);
  const models = asRecord(r.models);
  const legacyPath = trimmed(r.cliPath);

  const cliPaths = { claude: trimmed(paths.claude), codex: trimmed(paths.codex) };
  if (legacyPath && engine !== 'api' && !cliPaths[engine]) cliPaths[engine] = legacyPath;

  return {
    engine,
    cliPaths,
    models: { claude: validModel('claude', models.claude), codex: validModel('codex', models.codex) },
    api: parseApiSettings(r.api),
    defaultOutputParent:
      typeof r.defaultOutputParent === 'string'
        ? sanitizeOutputParent(r.defaultOutputParent)
        : DEFAULT_SETTINGS.defaultOutputParent,
  };
}

/** A token budget typed by the user: a whole number above 0 (spaces, commas and underscores allowed), else null. */
export function parseBudgetInput(raw: string): number | null {
  const n = Number(raw.replace(/[\s,_]/g, ''));
  return Number.isInteger(n) && n > 0 ? n : null;
}
