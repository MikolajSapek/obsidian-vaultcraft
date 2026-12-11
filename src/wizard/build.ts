import { FileSystemAdapter, normalizePath, TFile, TFolder, Vault, type App } from 'obsidian';
import { sanitizeName, uniqueName } from '../sources';
import type { Material, OsMaterial } from './state';

export function vaultRootPath(app: App): string {
  const adapter = app.vault.adapter;
  if (!(adapter instanceof FileSystemAdapter)) throw new Error('This feature needs a local vault on disk');
  return adapter.getBasePath();
}

async function ensureFolder(app: App, path: string): Promise<void> {
  let acc = '';
  for (const seg of normalizePath(path).split('/').filter(Boolean)) {
    acc = acc === '' ? seg : `${acc}/${seg}`;
    if (app.vault.getFolderByPath(acc) !== null) continue;
    if (app.vault.getAbstractFileByPath(acc) instanceof TFile) throw new Error(`${acc} is a file, not a folder.`);
    try {
      await app.vault.createFolder(acc);
    } catch (e: unknown) {
      // The folder cache can lag behind a folder that already exists on disk.
      if (app.vault.getFolderByPath(acc) === null) throw e;
    }
  }
}

function takenNames(app: App, dir: string): Set<string> {
  const folder = app.vault.getFolderByPath(normalizePath(dir));
  return new Set(folder ? folder.children.map((c) => c.name) : []);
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
  const dir = normalizePath(`${outputFolder}/_sources`);
  const pending = materials.some((m) => m.origin === 'os');
  if (pending) await ensureFolder(app, dir);
  const taken = pending ? takenNames(app, dir) : new Set<string>();
  const paths: string[] = [];
  try {
    for (const m of materials) {
      paths.push(m.origin === 'vault' ? m.path : await copyOne(app, dir, m, taken));
    }
  } catch (error: unknown) {
    await removeCopies(app, paths.filter((_, i) => materials[i]?.origin === 'os'));
    throw error;
  }
  return paths;
}

/** Undo `materialise` after a failed start: trash the copies and the `_sources` folder if it is now empty. */
export async function removeCopies(app: App, paths: readonly string[]): Promise<void> {
  const dirs = new Set<string>();
  for (const path of paths) {
    const file = app.vault.getFileByPath(path);
    if (file === null) continue;
    dirs.add(file.parent?.path ?? '');
    try {
      await app.fileManager.trashFile(file);
    } catch (error: unknown) {
      console.error('vaultcraft: could not remove a copied source', error);
    }
  }
  for (const dir of dirs) {
    const folder = dir === '' ? null : app.vault.getFolderByPath(dir);
    if (folder !== null && folder.children.length === 0) await app.fileManager.trashFile(folder).catch(() => undefined);
  }
}

/** Number of notes under a vault folder; null when the folder does not exist. */
export function countNotes(app: App, path: string): number | null {
  if (path.trim() === '') return null;
  const folder = app.vault.getAbstractFileByPath(normalizePath(path));
  if (!(folder instanceof TFolder)) return null;
  let notes = 0;
  Vault.recurseChildren(folder, (f) => { if (f instanceof TFile && f.extension === 'md') notes++; });
  return notes;
}

