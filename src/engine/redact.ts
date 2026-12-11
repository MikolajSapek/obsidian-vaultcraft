// Strip anything that looks like a credential from text that may reach the UI or a log.
const TOKEN = /\b(?:sk-|gsk_|xai-)[A-Za-z0-9_-]{8,}|\bAIza[A-Za-z0-9_-]{20,}/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const HEADER = /\b(x-api-key|api-key|authorization)\s*[:=]\s*\S+(?:\s+\S+)?/gi;
/** NAME_API_KEY=value, SOME_TOKEN: value, CLIENT_SECRET=value. */
const ASSIGNMENT = /\b([A-Za-z0-9_]*(?:API_KEY|TOKEN|SECRET))\s*[:=]\s*["']?[^\s"']+["']?/g;

export const DETAIL_LIMIT = 300;

/** Remove tokens, bearer values, key headers and the exact key; cut to `limit` characters. */
export function redactSecrets(text: string, key: string | null, limit = Infinity): string {
  let out = text.replace(HEADER, '$1: [redacted]').replace(BEARER, 'Bearer [redacted]')
    .replace(ASSIGNMENT, '$1=[redacted]').replace(TOKEN, '[redacted]');
  if (key && key.length >= 8) out = out.split(key).join('[redacted]');
  return out.length > limit ? `${out.slice(0, Math.max(limit - 3, 0))}...` : out;
}
