// Runs a CLI engine (Claude Code or Codex) as a child process: no shell, prompt on stdin,
// JSONL stdout parsed into EngineEvents, abort kills the whole process group.
import { join } from 'node:path';
import { buildClaudeArgs, buildCodexArgs, claudeRulePaths } from './cli-args';
import { cliNameError } from './cli-name';
import { parseClaudeLine, parseCodexLine, type ParseCtx } from './cli-parse';
import { redactSecrets } from './redact';
import { childEnv } from './spawn-env';
import type { EngineEvent, EngineJob, EngineResult, EngineRunner } from './types';

export type CliEngine = 'claude' | 'codex';

/** The slice of ChildProcess the runner uses. */
export interface ChildLike {
  readonly pid?: number;
  readonly stdin: { write(chunk: string): unknown; end(): unknown; on(event: 'error', cb: () => void): unknown } | null;
  readonly stdout: { on(event: 'data', cb: (chunk: Buffer | string) => void): unknown } | null;
  readonly stderr: { on(event: 'data', cb: (chunk: Buffer | string) => void): unknown } | null;
  on(event: 'error', cb: (err: Error) => void): unknown;
  on(event: 'close' | 'exit', cb: (code: number | null, signal: string | null) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
}

export interface SpawnOpts {
  cwd: string;
  env: Record<string, string | undefined>;
  detached: boolean;
  shell: false;
  windowsHide: true;
  stdio: ['pipe', 'pipe', 'pipe'];
}

export interface RunnerDeps {
  spawn(file: string, args: readonly string[], opts: SpawnOpts): ChildLike;
  mkdir(path: string): Promise<void>;
  realpath(path: string): Promise<string>;
  /** Existing note paths (vault-relative) under the output folder; used to count what a run added. */
  listNotes(outputAbs: string, outputFolder: string): Promise<string[]>;
  killGroup(child: ChildLike, signal: NodeJS.Signals): void;
  timeoutMs: number;
  killGraceMs: number;
  /** After `exit`, how long to wait for `close` (stdio drained) before settling anyway. */
  exitGraceMs: number;
}

const DEFAULT_TIMEOUT_MS = 60 * 60 * 1000;
const DEFAULT_KILL_GRACE_MS = 3000;
const DEFAULT_EXIT_GRACE_MS = 1500;
const MAX_LINE_BUFFER = 1024 * 1024;
const STDERR_TAIL = 2000;
const LABELS: Readonly<Record<CliEngine, string>> = { claude: 'Claude Code', codex: 'Codex' };
const LOGIN_HINT: Readonly<Record<CliEngine, string>> = { claude: '`claude`', codex: '`codex login`' };
// Narrow on purpose: words like "credentials" or "sign in" show up in ordinary error text.
const AUTH = /not logged in|please run \/login|run `?\/login|invalid api key|authentication[_ ](?:failed|error|required)|unauthori[sz]ed|not signed in|please sign in/i;

function load<T>(id: string): T {
  return (require as (id: string) => unknown)(id) as T;
}

async function scanNotes(outputAbs: string, outputFolder: string): Promise<string[]> {
  const fs = load<typeof import('node:fs/promises')>('fs/promises');
  const found: string[] = [];
  const walk = async (abs: string, rel: string): Promise<void> => {
    let entries: import('node:fs').Dirent[];
    try { entries = await fs.readdir(abs, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(join(abs, e.name), childRel);
      else if (/\.(md|canvas|base)$/i.test(e.name)) found.push(childRel);
    }
  };
  await walk(outputAbs, '');
  return found.map((p) => [outputFolder, p].filter(Boolean).join('/'));
}

function nodeDeps(): RunnerDeps {
  const cp = load<typeof import('node:child_process')>('child_process');
  const fs = load<typeof import('node:fs/promises')>('fs/promises');
  return {
    spawn: (file, args, opts) => cp.spawn(file, [...args], opts),
    mkdir: async (p) => { await fs.mkdir(p, { recursive: true }); },
    realpath: (p) => fs.realpath(p),
    listNotes: scanNotes,
    killGroup(child, signal) {
      try {
        if (process.platform === 'win32' && child.pid) {
          // No process groups on Windows: taskkill /T ends the whole tree, /F forces it.
          cp.spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => undefined);
        } else if (child.pid) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        try { child.kill(signal); } catch { /* already gone */ }
      }
    },
    timeoutMs: DEFAULT_TIMEOUT_MS,
    killGraceMs: DEFAULT_KILL_GRACE_MS,
    exitGraceMs: DEFAULT_EXIT_GRACE_MS,
  };
}

/** Children still running, so quitting Obsidian can end them (onunload alone is not reliable on quit). */
const live = new Map<ChildLike, RunnerDeps>();

/** Hard-kill every running CLI process group. Safe to call at any time. */
export function killAllRuns(): void {
  for (const [child, d] of live) {
    try { d.killGroup(child, 'SIGKILL'); } catch { /* already gone */ }
  }
  live.clear();
}

/** A reason the output folder is unsafe to run in, or null. */
export function outputFolderError(job: Pick<EngineJob, 'outputFolder' | 'configDir'>): string | null {
  const parts = job.outputFolder.split(/[\\/]/).filter((p) => p !== '');
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..')) return 'The output folder must be a subfolder of the vault.';
  const out = parts.join('/').toLowerCase();
  const cfg = (job.configDir ?? '').split(/[\\/]/).filter((p) => p !== '').join('/').toLowerCase();
  if (cfg && (out === cfg || out.startsWith(`${cfg}/`))) return 'The output folder must not be inside the Obsidian configuration folder.';
  return null;
}

const errCode = (e: unknown): string => (typeof e === 'object' && e !== null && 'code' in e ? String(e.code) : '');

function failureMessage(engine: CliEngine, code: number | null, signal: string | null, engineError: string, stderr: string): string {
  const label = LABELS[engine];
  const detail = redactSecrets(engineError || stderr, null);
  if (AUTH.test(detail)) return `${label} is not signed in. Open a terminal, run ${LOGIN_HINT[engine]}, sign in, then retry.`;
  const tail = detail.trim().split('\n').slice(-3).join(' ').slice(0, 400);
  const how = code === null ? `was stopped by ${signal ?? 'a signal'}` : `exited with code ${code}`;
  return tail ? `${label} ${how}: ${tail}` : `${label} ${how}.`;
}

export function createCliRunner(
  engine: CliEngine, cliPath: string, model: string, deps: Partial<RunnerDeps> = {},
): EngineRunner {
  return {
    async run(job, onEvent, signal) {
      const d = { ...nodeDeps(), ...deps };
      return runOnce(engine, cliPath, model, d, job, onEvent, signal);
    },
  };
}

async function runOnce(
  engine: CliEngine, cliPath: string, model: string, d: RunnerDeps,
  job: EngineJob, onEvent: (e: EngineEvent) => void, signal: AbortSignal,
): Promise<EngineResult> {
  if (signal.aborted) return { ok: false, cancelled: true, filesWritten: 0 };
  const label = LABELS[engine];
  const nameError = cliNameError(engine, cliPath);
  if (nameError) return { ok: false, cancelled: false, filesWritten: 0, error: nameError };
  const folderError = outputFolderError(job);
  if (folderError) return { ok: false, cancelled: false, filesWritten: 0, error: folderError };
  // Node timers: this module also runs outside a window (tests, headless).
  const timers = load<typeof import('node:timers')>('timers');
  const outputAbs = join(job.vaultRoot, job.outputFolder);
  try {
    await d.mkdir(outputAbs);
  } catch (e: unknown) {
    return { ok: false, cancelled: false, filesWritten: 0, error: `Could not create ${job.outputFolder}: ${e instanceof Error ? e.message : 'unknown error'}` };
  }
  const before = new Set(await d.listNotes(outputAbs, job.outputFolder).catch(() => []));
  let args: string[];
  try {
    const aliases = engine === 'claude' ? await realAliases(d, job, outputAbs) : new Map<string, string>();
    args = engine === 'claude' ? buildClaudeArgs(job, outputAbs, model, aliases) : buildCodexArgs(job, outputAbs, model);
  } catch (e: unknown) {
    return { ok: false, cancelled: false, filesWritten: 0, error: e instanceof Error ? e.message : `${label} could not be started.` };
  }
  const outputReal = await d.realpath(outputAbs).catch(() => undefined);
  const ctx: ParseCtx = { outputAbs, outputReal, outputFolder: job.outputFolder };
  const parse = engine === 'claude' ? parseClaudeLine : parseCodexLine;

  const files = new Set<string>();
  let lastLog = '';
  const emit = (e: EngineEvent): void => {
    if (e.kind === 'log' && e.text.trim()) lastLog = e.text.trim();
    if (e.kind === 'file') {
      if (files.has(e.path)) return;
      files.add(e.path);
    }
    try { onEvent(e); } catch { /* a faulty listener must not break the run */ }
  };

  let child: ChildLike;
  try {
    const os = load<typeof import('node:os')>('os');
    const env = childEnv(process.env, cliPath, os.homedir(), process.platform);
    child = d.spawn(cliPath, args, { cwd: outputAbs, env, detached: process.platform !== 'win32', shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e: unknown) {
    return { ok: false, cancelled: false, filesWritten: 0, error: spawnMessage(label, cliPath, e) };
  }

  return new Promise<EngineResult>((resolveRun) => {
    let settled = false;
    let buffer = '';
    let skipping = false;
    let softError = '';
    let completed = false;
    let exitTimer: ReturnType<typeof setTimeout> | undefined;
    live.set(child, d);
    const resolve = (r: EngineResult): void => {
      if (settled) return;
      settled = true;
      live.delete(child);
      resolveRun(r);
    };
    let stderr = '';
    let engineError = '';
    let cancelled = false;
    let timedOut = false;
    let spawnError: unknown = null;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const stop = (): void => {
      d.killGroup(child, 'SIGTERM');
      killTimer ??= timers.setTimeout(() => d.killGroup(child, 'SIGKILL'), d.killGraceMs);
    };
    const onAbort = (): void => { cancelled = true; stop(); };
    const timer = timers.setTimeout(() => { timedOut = true; stop(); }, d.timeoutMs);
    signal.addEventListener('abort', onAbort, { once: true });

    const handleLine = (line: string): void => {
      if (line.length > MAX_LINE_BUFFER) return;
      const r = parse(line, ctx);
      for (const e of r.events) emit(e);
      if (r.error) engineError = r.error;
      if (r.softError) softError = r.softError;
      if (r.completed) completed = true;
    };
    child.stdout?.on('data', (chunk) => {
      let text = String(chunk);
      if (skipping) {
        const nl = text.indexOf('\n');
        if (nl === -1) return;
        text = text.slice(nl + 1);
        skipping = false;
      }
      const lines = (buffer + text).split('\n');
      buffer = lines.pop() ?? '';
      // A line this long is not JSON from the CLI; drop it instead of holding it in memory.
      if (buffer.length > MAX_LINE_BUFFER) { buffer = ''; skipping = true; }
      lines.forEach(handleLine);
    });
    child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-STDERR_TAIL); });
    let ended = false;
    const end = (code: number | null, sig: string | null): void => {
      if (ended) return;
      ended = true;
      timers.clearTimeout(timer);
      if (killTimer) timers.clearTimeout(killTimer);
      if (exitTimer) timers.clearTimeout(exitTimer);
      signal.removeEventListener('abort', onAbort);
      if (buffer) handleLine(buffer);
      finish(code, sig).catch(() => resolve({ ok: false, cancelled: cancelled, filesWritten: files.size, error: `${label} finished, but the result could not be read.` }));
    };
    child.on('error', (err) => {
      spawnError = err;
      // Without a pid the process never started: no exit or close will follow.
      if (child.pid === undefined) end(null, null);
    });
    // `exit` can arrive without `close` when a grandchild holds the pipes open.
    child.on('exit', (code, sig) => {
      exitTimer = timers.setTimeout(() => end(code, sig), d.exitGraceMs);
    });
    child.on('close', end);

    const finish = async (code: number | null, sig: string | null): Promise<void> => {
      // Catch notes written through shell commands, which carry no path in the event stream.
      const after = await d.listNotes(outputAbs, job.outputFolder).catch(() => [] as string[]);
      for (const p of after) if (!before.has(p)) emit({ kind: 'file', path: p });
      const filesWritten = files.size;
      if (cancelled) return resolve({ ok: false, cancelled: true, filesWritten });
      if (spawnError) return resolve({ ok: false, cancelled: false, filesWritten, error: spawnMessage(label, cliPath, spawnError) });
      if (timedOut) return resolve({ ok: false, cancelled: false, filesWritten, error: `${label} timed out and was stopped. Notes written so far are kept.` });
      // A Codex `error` event is transient unless the turn never completed.
      const fatal = engineError || (completed ? '' : softError);
      if (code === 0 && !fatal && filesWritten === 0) return resolve({ ok: false, cancelled: false, filesWritten, error: noNotesMessage(label, lastLog) });
      if (code === 0 && !fatal) return resolve({ ok: true, cancelled: false, filesWritten });
      resolve({ ok: false, cancelled: false, filesWritten, error: failureMessage(engine, code, sig, fatal || softError, stderr) });
    };

    try {
      child.stdin?.on('error', () => undefined);
      child.stdin?.write(job.prompt);
      child.stdin?.end();
    } catch { /* the close handler reports the failure */ }
    if (signal.aborted) onAbort();
  });
}

async function realAliases(d: RunnerDeps, job: EngineJob, outputAbs: string): Promise<Map<string, string>> {
  const { read, deny } = claudeRulePaths(job, outputAbs);
  const aliases = new Map<string, string>();
  for (const p of new Set([...read, ...deny])) {
    const real = await d.realpath(p).catch(() => undefined);
    if (real && real !== p) aliases.set(p, real);
  }
  return aliases;
}

function noNotesMessage(label: string, lastLog: string): string {
  const said = lastLog ? ` Its last message: "${lastLog.length > 300 ? `${lastLog.slice(0, 300)}...` : lastLog}"` : '';
  return `${label} finished without writing any notes.${said}`;
}

function spawnMessage(label: string, path: string, e: unknown): string {
  const code = errCode(e);
  if (code === 'ENOENT') return `${label} could not be started: nothing at ${path}. Check the CLI path in settings.`;
  if (code === 'EACCES') return `${label} could not be started: ${path} is not executable.`;
  return `${label} could not be started${e instanceof Error ? `: ${e.message}` : '.'}`;
}
