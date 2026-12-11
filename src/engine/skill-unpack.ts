// Write the bundled skill to disk before a run, unless the folder already matches the bundle exactly.
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export type SkillFiles = Readonly<Record<string, string>>;

export interface SkillFs {
  readText(path: string): Promise<string | null>;
  writeText(path: string, text: string): Promise<void>;
  mkdirp(path: string): Promise<void>;
  rmrf(path: string): Promise<void>;
  /** Entry names of a folder, or null when `path` is not a folder. */
  list(path: string): Promise<string[] | null>;
  rename(from: string, to: string): Promise<void>;
  /** True for a symlink (never followed while comparing or listing). */
  isSymlink?(path: string): Promise<boolean>;
}

function load<T>(id: string): T {
  return (require as (id: string) => unknown)(id) as T;
}

/** Real filesystem (desktop only). Node builtins are loaded lazily. */
export const nodeSkillFs: SkillFs = {
  async readText(path) {
    const fs = load<typeof import('node:fs/promises')>('fs/promises');
    try { return await fs.readFile(path, 'utf8'); } catch { return null; }
  },
  async writeText(path, text) {
    await load<typeof import('node:fs/promises')>('fs/promises').writeFile(path, text, 'utf8');
  },
  async mkdirp(path) {
    await load<typeof import('node:fs/promises')>('fs/promises').mkdir(path, { recursive: true });
  },
  async list(path) {
    try { return await load<typeof import('node:fs/promises')>('fs/promises').readdir(path); } catch { return null; }
  },
  async rename(from, to) {
    await load<typeof import('node:fs/promises')>('fs/promises').rename(from, to);
  },
  async isSymlink(path) {
    try { return (await load<typeof import('node:fs/promises')>('fs/promises').lstat(path)).isSymbolicLink(); } catch { return false; }
  },
  async rmrf(path) {
    await load<typeof import('node:fs/promises')>('fs/promises').rm(path, { recursive: true, force: true });
  },
};

function safeTarget(dir: string, rel: string): string {
  const target = resolve(dir, rel);
  const back = relative(resolve(dir), target);
  if (back === '' || back === '..' || back.startsWith(`..${sep}`) || isAbsolute(back)) {
    throw new Error(`Bundled skill path escapes its folder: ${rel}`);
  }
  return target;
}

/** Every file under `dir` as a path relative to it, or null when the folder does not exist. */
async function listTree(fs: SkillFs, dir: string): Promise<string[] | null> {
  const names = await fs.list(dir);
  if (names === null) return null;
  const out: string[] = [];
  for (const name of names) {
    const child = join(dir, name);
    // A symlink counts as a stray file and is never followed: no loops, no reads outside the folder.
    if (await fs.isSymlink?.(child)) { out.push(name); continue; }
    const sub = await fs.list(child);
    if (sub === null) out.push(name);
    else for (const f of (await listTree(fs, child)) ?? []) out.push(`${name}/${f}`);
  }
  return out;
}

/** Remove `skill.new-*` and `skill.old-*` siblings that a crashed unpack left behind. */
async function sweepStale(dir: string, fs: SkillFs): Promise<void> {
  const parent = dirname(dir);
  const base = basename(dir);
  for (const name of (await fs.list(parent)) ?? []) {
    if (new RegExp(`^${base}\\.(new|old)-`).test(name)) await fs.rmrf(join(parent, name)).catch(() => undefined);
  }
}

/** True when the folder holds exactly the bundled files with exactly their content. */
async function isIntact(files: SkillFiles, dir: string, fs: SkillFs): Promise<boolean> {
  const onDisk = await listTree(fs, dir);
  if (onDisk === null) return false;
  const want = Object.keys(files).sort();
  if (onDisk.length !== want.length || [...onDisk].sort().some((f, i) => f !== want[i])) return false;
  for (const rel of want) {
    if ((await fs.readText(join(dir, rel))) !== files[rel]) return false;
  }
  return true;
}

/**
 * Make `dir` hold exactly the bundled skill. `dir` must be `<pluginDir>/skill`. The skill is compared
 * file by file (content, not just VERSION), so a tampered or extra file is replaced. The new copy is
 * written next to the old one and swapped in by rename, so an interrupted unpack never leaves a
 * half-written skill. Returns { written: false } when nothing needed to change.
 */
export function ensureSkill(files: SkillFiles, dir: string, fs: SkillFs, pluginDir: string): Promise<{ written: boolean }> {
  const key = resolve(dir);
  const running = inFlight.get(key);
  if (running) return running;
  const job = unpackOnce(files, dir, fs, pluginDir).finally(() => { inFlight.delete(key); });
  inFlight.set(key, job);
  return job;
}

/** Concurrent callers for one folder share one unpack, so a sweep never removes a sibling's temp folder. */
const inFlight = new Map<string, Promise<{ written: boolean }>>();

async function unpackOnce(files: SkillFiles, dir: string, fs: SkillFs, pluginDir: string): Promise<{ written: boolean }> {
  if (resolve(dir) !== resolve(pluginDir, 'skill')) throw new Error('Skill folder must be exactly <plugin folder>/skill.');
  const targets = Object.keys(files).map((rel) => [rel, safeTarget(dir, rel)] as const);
  await sweepStale(dir, fs);
  if (await isIntact(files, dir, fs)) return { written: false };
  const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const fresh = `${dir}.new-${stamp}`;
  const old = `${dir}.old-${stamp}`;
  try {
    await fs.mkdirp(fresh);
    for (const [rel, target] of targets) {
      const inFresh = join(fresh, relative(resolve(dir), target));
      await fs.mkdirp(dirname(inFresh));
      await fs.writeText(inFresh, files[rel] ?? '');
    }
    const hadOld = (await fs.list(dir)) !== null;
    if (hadOld) await fs.rename(dir, old);
    await fs.rename(fresh, dir);
    if (hadOld) await fs.rmrf(old);
  } catch (e: unknown) {
    await fs.rmrf(fresh).catch(() => undefined);
    throw e;
  }
  return { written: true };
}
