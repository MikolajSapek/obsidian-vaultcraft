import { ENGINES, type Engine } from './intake';

export interface VaultcraftSettings {
  /** The active engine. */
  engine: Engine;
  /** Per-engine CLI path override. Empty string means auto-detect. */
  cliPaths: Record<Engine, string>;
  /** Per-engine model. Empty string means the CLI default. */
  models: Record<Engine, string>;
  defaultOutputParent: string;
}

export const ENGINE_LABELS: Readonly<Record<Engine, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
};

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
  defaultOutputParent: 'vaultcraft',
};

export function isEngine(value: unknown): value is Engine {
  return typeof value === 'string' && (ENGINES as readonly string[]).includes(value);
}

/** Trim; reject empty, absolute, or parent-escaping paths and fall back to the default. */
export function sanitizeOutputParent(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!trimmed || trimmed.startsWith('/') || /^[A-Za-z]:/.test(trimmed)) return DEFAULT_SETTINGS.defaultOutputParent;
  if (trimmed.split('/').some((part) => part === '..')) return DEFAULT_SETTINGS.defaultOutputParent;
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
  return v;
}

/** Validate saved data (new or old shape) into fresh settings. Never throws, never aliases defaults. */
export function parseSettings(raw: unknown): VaultcraftSettings {
  const r = asRecord(raw);
  const engine: Engine = isEngine(r.engine) ? r.engine : DEFAULT_SETTINGS.engine;
  const paths = asRecord(r.cliPaths);
  const models = asRecord(r.models);
  const legacyPath = trimmed(r.cliPath);

  const cliPaths = { claude: trimmed(paths.claude), codex: trimmed(paths.codex) };
  if (legacyPath && !cliPaths[engine]) cliPaths[engine] = legacyPath;

  return {
    engine,
    cliPaths,
    models: { claude: validModel('claude', models.claude), codex: validModel('codex', models.codex) },
    defaultOutputParent:
      typeof r.defaultOutputParent === 'string'
        ? sanitizeOutputParent(r.defaultOutputParent)
        : DEFAULT_SETTINGS.defaultOutputParent,
  };
}
