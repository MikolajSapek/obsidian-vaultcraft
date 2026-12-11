import { apiHost, checkApiSettings, hostNeedsApproval, isLoopbackUrl, type ApiSettings } from './config';

export interface ApiReadiness {
  readonly ready: boolean;
  readonly error?: string;
}

export const API_READY: ApiReadiness = { ready: true };

/** Whether a run can start: valid settings, an approved host and, for remote endpoints, a saved key. */
export function apiReadiness(settings: ApiSettings, key: string | null, approvedHost: string | null = null): ApiReadiness {
  const problem = checkApiSettings(settings);
  if (problem) return { ready: false, error: problem };
  if (hostNeedsApproval(settings, approvedHost)) {
    return { ready: false, error: `Approve ${apiHost(settings.baseUrl)} under Settings, vaultcraft, Engines, API key before your key is sent there.` };
  }
  const local = settings.provider === 'openai-compatible' && isLoopbackUrl(settings.baseUrl);
  if (!local && (key === null || key.trim() === '')) {
    return { ready: false, error: 'No API key saved. Pick or create one under Settings, vaultcraft, Engines, API key.' };
  }
  return API_READY;
}
