// A CLI path from settings must be the engine's own binary. data.json can be synced from a
// shared vault, so any other program name is refused before it is spawned or probed.
import type { Engine } from '../intake';

// Windows .cmd shims are refused: spawn with shell:false cannot run them.
/** Null when `path` ends in the expected binary name, else a user-facing reason. */
export function cliNameError(engine: Engine, path: string, platform: NodeJS.Platform = process.platform): string | null {
  const last = path.split(/[\\/]/).pop() ?? '';
  const ok = platform === 'win32'
    ? new RegExp(`^${engine}(\\.exe)?$`, 'i').test(last)
    : last === engine;
  return ok ? null : `The ${engine} CLI path must point to a file named "${engine}"${platform === 'win32' ? ' (.exe)' : ''}.`;
}
