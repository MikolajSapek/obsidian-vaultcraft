// Pure mapping between declarative control keys and the settings object. No obsidian import.
import { defaultsFor, validateBaseUrl, type ApiPreset, type ApiProvider } from './engine/api/config';
import type { Engine } from './intake';
import { parseBudgetInput, sanitizeOutputParent, type VaultcraftSettings } from './settings-model';

export const KEY_OUTPUT = 'defaultOutputParent';
export const cliPathKey = (engine: Engine): string => `cliPath:${engine}`;
export const modelKey = (engine: Engine): string => `model:${engine}`;

export const API_KEYS = {
  provider: 'api.provider',
  preset: 'api.preset',
  baseUrl: 'api.baseUrl',
  model: 'api.model',
  tokenBudget: 'api.tokenBudget',
} as const;

function engineOf(suffix: string): Engine | null {
  return suffix === 'claude' || suffix === 'codex' ? suffix : null;
}

/** Current value of a control key as the string or choice the control shows. */
export function readControl(s: VaultcraftSettings, key: string): unknown {
  if (key === KEY_OUTPUT) return s.defaultOutputParent;
  if (key === API_KEYS.provider) return s.api.provider;
  if (key === API_KEYS.preset) return s.api.preset;
  if (key === API_KEYS.baseUrl) return s.api.baseUrl;
  if (key === API_KEYS.model) return s.api.model;
  if (key === API_KEYS.tokenBudget) return String(s.api.tokenBudget);
  const [kind, suffix = ''] = key.split(':');
  const engine = engineOf(suffix);
  if (!engine) return undefined;
  if (kind === 'cliPath') return s.cliPaths[engine];
  if (kind === 'model') return s.models[engine];
  return undefined;
}

/**
 * The settings patch for a user change, or null when the value is invalid (nothing is saved).
 * Same rules as the old imperative tab.
 */
export function controlPatch(
  s: VaultcraftSettings, key: string, value: unknown, configDir = '',
): Partial<VaultcraftSettings> | null {
  const text = typeof value === 'string' ? value : '';
  if (key === KEY_OUTPUT) return { defaultOutputParent: sanitizeOutputParent(text, configDir) };
  if (key === API_KEYS.provider) {
    const provider = text as ApiProvider;
    return { api: { ...s.api, provider, ...defaultsFor(provider, s.api.preset) } };
  }
  if (key === API_KEYS.preset) {
    const preset = text as ApiPreset;
    return { api: { ...s.api, preset, ...defaultsFor('openai-compatible', preset) } };
  }
  if (key === API_KEYS.baseUrl) {
    const check = validateBaseUrl(text, s.api.provider);
    return check.ok ? { api: { ...s.api, baseUrl: check.url } } : null;
  }
  if (key === API_KEYS.model) return { api: { ...s.api, model: text.trim() } };
  if (key === API_KEYS.tokenBudget) {
    const n = parseBudgetInput(text);
    return n === null ? null : { api: { ...s.api, tokenBudget: n } };
  }
  const [kind, suffix = ''] = key.split(':');
  const engine = engineOf(suffix);
  if (!engine) return null;
  if (kind === 'cliPath') return { cliPaths: { ...s.cliPaths, [engine]: text.trim() } };
  if (kind === 'model') return { models: { ...s.models, [engine]: engine === 'claude' ? text : text.trim() } };
  return null;
}

/** Inline error for a rejected value, or undefined when it is accepted. */
export function controlError(s: VaultcraftSettings, key: string, value: unknown): string | undefined {
  const text = typeof value === 'string' ? value : '';
  if (key === API_KEYS.baseUrl) {
    const check = validateBaseUrl(text, s.api.provider);
    return check.ok ? undefined : check.error;
  }
  if (key === API_KEYS.tokenBudget) return parseBudgetInput(text) === null ? 'Enter a whole number above 0.' : undefined;
  return undefined;
}
