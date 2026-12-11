// Short, plain-text reason shown in the engine strip when the engine is not ready. No DOM.
import type { EngineStatus } from '../cli-detect';
import type { EngineId } from '../engine/types';

const NOT_FOUND_AT = /^CLI not found at (.+?)\.?$/;
const NOT_ON_PATH = /^\S+ not found\./;

export function missingText(st: EngineStatus): string {
  if (st.engine === 'api') return 'Not set up';
  const error = (st.error ?? '').trim();
  const at = NOT_FOUND_AT.exec(error);
  if (at) return `Not found at ${at[1] ?? ''}`;
  if (error === '' || NOT_ON_PATH.test(error)) return 'Not found on PATH';
  return `Not ready: ${error.replace(/\.$/, '')}`;
}

/** A status only describes the engine it was detected for; after the engine changes it is stale. */
export function statusForEngine(status: EngineStatus | null, engine: EngineId): EngineStatus | null {
  return status !== null && status.engine === engine ? status : null;
}
