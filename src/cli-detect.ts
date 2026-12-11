// Detects a local agent CLI (Claude Code or Codex) and reports its readiness.
// Desktop only: uses Node child_process via require at runtime, no shell strings with user input.
import type { EngineId } from './engine/types';
import { cliNameError } from './engine/cli-name';
import type { Engine } from './intake';

export interface EngineStatus {
  readonly engine: EngineId;
  /** Absolute path of the binary that will be run, when found. */
  readonly path?: string;
  /** Version string printed by `<binary> --version`, when found. */
  readonly version?: string;
  readonly found: boolean;
  /** Human-readable reason when not found or not runnable. */
  readonly error?: string;
}

export interface CliDeps {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  /** True when a regular file exists at the absolute path. */
  exists(path: string): Promise<boolean>;
  /** Run a file without a shell. Rejects on failure; a timeout rejects with `killed: true`. */
  exec(file: string, args: readonly string[], timeoutMs: number): Promise<string>;
}

const BINARIES: Readonly<Record<Engine, string>> = { claude: 'claude', codex: 'codex' };
const VERSION_TIMEOUT_MS = 5000;
const LOOKUP_TIMEOUT_MS = 5000;
const POSIX_DIRS = ['.local/bin', '.npm-global/bin', '.bun/bin'];
const POSIX_ABS_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];

export function parseVersion(output: string): string {
  const semver = /\d+\.\d+\.\d+[\w.+-]*/.exec(output);
  if (semver) return semver[0];
  return (output.split('\n')[0] ?? '').trim();
}

function isAbsolutePath(p: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\') : p.startsWith('/');
}

function isTimeout(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { killed?: unknown; code?: unknown };
  return e.killed === true || e.code === 'ETIMEDOUT';
}

async function safeExists(deps: CliDeps, p: string): Promise<boolean> {
  try { return await deps.exists(p); } catch { return false; }
}

async function lookup(deps: CliDeps, bin: Engine): Promise<string | undefined> {
  const out: string[] = [];
  try {
    if (deps.platform === 'win32') {
      out.push(...(await deps.exec('where', [bin], LOOKUP_TIMEOUT_MS)).split(/\r?\n/));
    } else {
      out.push(...(await deps.exec('/bin/zsh', ['-lc', `command -v ${bin}`], LOOKUP_TIMEOUT_MS)).split('\n'));
    }
  } catch { /* fall through to common locations */ }
  for (const line of out.map((l) => l.trim())) {
    if (line && cliNameError(bin, line, deps.platform) === null && isAbsolutePath(line, deps.platform) && (await safeExists(deps, line))) return line;
  }
  if (deps.platform === 'win32') return undefined;
  const dirs = [...POSIX_DIRS.map((d) => `${deps.home}/${d}`), ...POSIX_ABS_DIRS];
  for (const dir of dirs) {
    const candidate = `${dir}/${bin}`;
    if (await safeExists(deps, candidate)) return candidate;
  }
  return undefined;
}

/** Testable core of detectCli. Never throws. */
export async function detectCliWith(deps: CliDeps, engine: Engine, overridePath: string): Promise<EngineStatus> {
  try {
    const bin = BINARIES[engine];
    const override = overridePath.trim();
    let path: string | undefined;
    if (override) {
      if (!isAbsolutePath(override, deps.platform)) return { engine, found: false, error: 'CLI path must be absolute.' };
      const nameError = cliNameError(engine, override, deps.platform);
      if (nameError) return { engine, found: false, error: nameError };
      if (!(await safeExists(deps, override))) return { engine, found: false, error: `CLI not found at ${override}.` };
      path = override;
    } else {
      path = await lookup(deps, engine);
      if (!path) return { engine, found: false, error: `${bin} not found. Install it or set the CLI path.` };
    }
    try {
      const out = await deps.exec(path, ['--version'], VERSION_TIMEOUT_MS);
      const version = parseVersion(out);
      if (!version) return { engine, found: false, path, error: 'Version output was empty.' };
      return { engine, found: true, path, version };
    } catch (err: unknown) {
      return { engine, found: false, path, error: isTimeout(err) ? 'Timed out reading the version.' : 'Could not run --version.' };
    }
  } catch {
    return { engine, found: false, error: 'Detection failed.' };
  }
}

interface NodeModules {
  cp: typeof import('node:child_process');
  fs: typeof import('node:fs/promises');
  os: typeof import('node:os');
}

function nodeDeps(): CliDeps {
  // Desktop only: Node builtins are external in the bundle.
  const load = require as (id: string) => unknown;
  const m: NodeModules = {
    cp: load('child_process') as NodeModules['cp'],
    fs: load('fs/promises') as NodeModules['fs'],
    os: load('os') as NodeModules['os'],
  };
  return {
    platform: process.platform,
    home: m.os.homedir(),
    exists: async (p) => {
      try { return (await m.fs.stat(p)).isFile(); } catch { return false; }
    },
    exec: (file, args, timeoutMs) =>
      new Promise<string>((resolve, reject) => {
        m.cp.execFile(file, [...args], { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
          if (err) reject(Object.assign(new Error(err.message), { killed: err.killed, code: err.code })); else resolve(String(stdout));
        });
      }),
  };
}

/**
 * Find the CLI for `engine`. `overridePath` (from settings, '' = auto) wins when set.
 * Never throws: failures come back as { found: false, error }.
 */
export async function detectCli(engine: Engine, overridePath: string): Promise<EngineStatus> {
  try {
    return await detectCliWith(nodeDeps(), engine, overridePath);
  } catch {
    return { engine, found: false, error: 'Detection is not available on this platform.' };
  }
}
