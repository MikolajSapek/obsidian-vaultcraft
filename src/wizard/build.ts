import { FileSystemAdapter, normalizePath, type App } from 'obsidian';
import { sanitizeName, uniqueName } from '../sources';
import type { Material, OsMaterial } from './state';

export function vaultRootPath(app: App): string {
  const adapter = app.vault.adapter;
  if (!(adapter instanceof FileSystemAdapter)) throw new Error('This feature needs a local vault on disk');
  return adapter.getBasePath();
}

async function ensureFolder(app: App, path: string): Promise<void> {
  let acc = '';
  for (const seg of path.split('/').filter(Boolean)) {
    acc = acc === '' ? seg : `${acc}/${seg}`;
    if (app.vault.getFolderByPath(acc) === null && !(await app.vault.adapter.exists(acc))) {
      await app.vault.createFolder(acc);
    }
  }
}

async function takenNames(app: App, dir: string): Promise<Set<string>> {
  if (!(await app.vault.adapter.exists(dir))) return new Set();
  const listing = await app.vault.adapter.list(dir);
  const names = [...listing.files, ...listing.folders].map((p) => p.split('/').pop() ?? p);
  return new Set(names);
}

/** Copy one OS file into `dir`, returning the vault-relative path it was written to. */
async function copyOne(app: App, dir: string, m: OsMaterial, taken: Set<string>): Promise<string> {
  const name = uniqueName(taken, sanitizeName(m.name));
  taken.add(name);
  const path = normalizePath(`${dir}/${name}`);
  await app.vault.createBinary(path, await m.file.arrayBuffer());
  return path;
}

/**
 * Copy pending OS files into `<outputFolder>/_sources` and return every source path
 * (vault files by reference, copies by their new path), in list order.
 */
export async function materialise(app: App, materials: readonly Material[], outputFolder: string): Promise<string[]> {
  const dir = `${outputFolder}/_sources`;
  const pending = materials.some((m) => m.origin === 'os');
  if (pending) await ensureFolder(app, dir);
  const taken = pending ? await takenNames(app, dir) : new Set<string>();
  const paths: string[] = [];
  for (const m of materials) {
    paths.push(m.origin === 'vault' ? m.path : await copyOne(app, dir, m, taken));
  }
  return paths;
}

