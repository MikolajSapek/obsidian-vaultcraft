// API engine settings: shape, defaults, validation. The key itself is never part of this:
// only `secretName`, the id of an entry in Obsidian SecretStorage.

export const API_PROVIDERS = ['anthropic', 'openai-compatible'] as const;
export const API_PRESETS = ['openai', 'openrouter', 'ollama', 'custom'] as const;
export type ApiProvider = (typeof API_PROVIDERS)[number];
export type ApiPreset = (typeof API_PRESETS)[number];

export interface ApiSettings {
  provider: ApiProvider;
  /** Only used with the openai-compatible provider; fills baseUrl and model. */
  preset: ApiPreset;
  baseUrl: string;
  model: string;
  /** SecretStorage id of the API key. Must start with `vaultcraft-`. */
  secretName: string;
  /** Input plus output tokens one run may use before it stops. */
  tokenBudget: number;
}

export const PROVIDER_LABELS: Readonly<Record<ApiProvider, string>> = {
  anthropic: 'Anthropic',
  'openai-compatible': 'OpenAI-compatible',
};

export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com';
// Sonnet 5.5: capable and half the price of Opus 5.5 (claude-opus-5-5), which stays a setting.
export const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-5-5';
export const SECRET_PREFIX = 'vaultcraft-';
export const DEFAULT_SECRET_NAME = 'vaultcraft-api-key';
export const DEFAULT_TOKEN_BUDGET = 2_000_000;
export const MIN_TOKEN_BUDGET = 100_000;
export const MAX_TOKEN_BUDGET = 20_000_000;

// No model id for OpenAI/OpenRouter: not verified against their current lists, so the user types one.
export const PRESET_INFO: Readonly<Record<ApiPreset, { label: string; baseUrl: string; model: string }>> = {
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: '' },
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: '' },
  ollama: { label: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1', model: '' },
  custom: { label: 'Custom endpoint', baseUrl: '', model: '' },
};

export const DEFAULT_API_SETTINGS: Readonly<ApiSettings> = {
  provider: 'anthropic',
  preset: 'openai',
  baseUrl: ANTHROPIC_BASE_URL,
  model: ANTHROPIC_DEFAULT_MODEL,
  secretName: DEFAULT_SECRET_NAME,
  tokenBudget: DEFAULT_TOKEN_BUDGET,
};

/** Base URL and model that go with a provider (and preset, for openai-compatible). */
export function defaultsFor(provider: ApiProvider, preset: ApiPreset): { baseUrl: string; model: string } {
  if (provider === 'anthropic') return { baseUrl: ANTHROPIC_BASE_URL, model: ANTHROPIC_DEFAULT_MODEL };
  const { baseUrl, model } = PRESET_INFO[preset];
  return { baseUrl, model };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export type UrlCheck = { readonly ok: true; readonly url: string } | { readonly ok: false; readonly error: string };

export function isLoopbackUrl(raw: string): boolean {
  try {
    return LOOPBACK.has(new URL(raw).hostname);
  } catch {
    return false;
  }
}

/** https only. http is allowed for localhost and 127.0.0.1 on the openai-compatible provider (Ollama). */
export function validateBaseUrl(raw: string, provider: ApiProvider): UrlCheck {
  const text = raw.trim();
  if (text === '') return { ok: false, error: 'Base URL is required.' };
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { ok: false, error: 'Base URL is not a valid URL.' };
  }
  if (u.username !== '' || u.password !== '') return { ok: false, error: 'Base URL must not contain a username or password.' };
  const local = provider === 'openai-compatible' && LOOPBACK.has(u.hostname);
  if (u.protocol === 'http:' && !local) {
    return { ok: false, error: 'Base URL must use https. Plain http is only allowed for localhost or 127.0.0.1.' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'Base URL must start with https://.' };
  return { ok: true, url: `${u.origin}${u.pathname}`.replace(/\/+$/, '') };
}

/** SecretStorage ids are lowercase alphanumeric with single dashes. */
export function isValidSecretName(name: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
}

/** Only ids this plugin owns: a synced data.json must not point it at another plugin's secret. */
export function isOwnSecretName(name: string): boolean {
  return name.startsWith(SECRET_PREFIX) && name.length > SECRET_PREFIX.length && isValidSecretName(name);
}

/** `host[:port]`, lowercase, or '' when the URL does not parse. */
export function apiHost(raw: string): string {
  try {
    return new URL(raw).host.toLowerCase();
  } catch {
    return '';
  }
}

const ANTHROPIC_HOSTS: readonly string[] = ['api.anthropic.com'];
const OPENAI_COMPATIBLE_HOSTS: readonly string[] = ['api.openai.com', 'openrouter.ai'];

/**
 * True when the key would go to a host this plugin does not know and the user has not approved on
 * this device. `approvedHost` is stored per device, never in the synced data file, so a shared
 * vault cannot approve a host for you.
 */
export function hostNeedsApproval(s: Pick<ApiSettings, 'provider' | 'baseUrl'>, approvedHost: string | null | undefined): boolean {
  const host = apiHost(s.baseUrl);
  if (host === '') return true;
  const known = s.provider === 'anthropic' ? ANTHROPIC_HOSTS : OPENAI_COMPATIBLE_HOSTS;
  if (known.includes(host)) return false;
  if (s.provider === 'openai-compatible' && isLoopbackUrl(s.baseUrl)) return false;
  return approvedHost !== null && approvedHost !== undefined && approvedHost.toLowerCase() === host ? false : true;
}

const isProvider = (v: unknown): v is ApiProvider => typeof v === 'string' && (API_PROVIDERS as readonly string[]).includes(v);
const isPreset = (v: unknown): v is ApiPreset => typeof v === 'string' && (API_PRESETS as readonly string[]).includes(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function parseBudget(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return DEFAULT_TOKEN_BUDGET;
  return Math.min(MAX_TOKEN_BUDGET, Math.max(MIN_TOKEN_BUDGET, Math.floor(v)));
}

/** Validate saved data into fresh settings. Whitelists fields, so anything else (a pasted key) is dropped. */
export function parseApiSettings(raw: unknown): ApiSettings {
  const r = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const provider = isProvider(r.provider) ? r.provider : DEFAULT_API_SETTINGS.provider;
  const preset = isPreset(r.preset) ? r.preset : DEFAULT_API_SETTINGS.preset;
  const fallback = defaultsFor(provider, preset);
  const checked = typeof r.baseUrl === 'string' ? validateBaseUrl(r.baseUrl, provider) : null;
  const secret = text(r.secretName);
  return {
    provider,
    preset,
    baseUrl: checked?.ok ? checked.url : fallback.baseUrl,
    model: text(r.model) || fallback.model,
    secretName: isOwnSecretName(secret) ? secret : DEFAULT_SECRET_NAME,
    tokenBudget: parseBudget(r.tokenBudget),
  };
}

/** First problem that stops a run (model, base URL), or null. */
export function checkApiSettings(s: ApiSettings): string | null {
  if (s.model.trim() === '') return 'Type a model id in Settings, vaultcraft, Engines, API key, Model.';
  if (s.baseUrl.trim() === '') return 'Set a base URL in the API key settings.';
  const url = validateBaseUrl(s.baseUrl, s.provider);
  return url.ok ? null : url.error;
}

/** OpenAI wants max_completion_tokens; most compatible servers still read max_tokens. */
export function maxTokensFieldFor(s: Pick<ApiSettings, 'provider' | 'preset'>): 'max_tokens' | 'max_completion_tokens' {
  return s.provider === 'openai-compatible' && s.preset === 'openai' ? 'max_completion_tokens' : 'max_tokens';
}
