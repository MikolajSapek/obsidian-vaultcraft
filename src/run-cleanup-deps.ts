import { TFile, Vault, type App } from 'obsidian';
import type { CleanupDeps, EmptyOutputDeps } from './run-cleanup';

type Fs = App['vault']['adapter'];

const trashPath = (adapter: Fs) => async (p: string): Promise<boolean> => {
  try { return await adapter.trashSystem(p) || (await adapter.trashLocal(p), true); } catch { return false; }
};
const removeAny = (adapter: Fs) => async (p: string): Promise<void> => {
  const stat = await adapter.stat(p);
  if (stat?.type === 'folder') await adapter.rmdir(p, true); else await adapter.remove(p);
};

async function listAll(adapter: Fs, folder: string): Promise<string[]> {
  const { files, folders } = await adapter.list(folder);
  const nested = await Promise.all(folders.map((f) => listAll(adapter, f)));
  return [...files, ...nested.flat()];
}

/** Adapter-level view of the output folder, so hidden scratch files count as "empty". */
export function appEmptyOutputDeps(app: App): EmptyOutputDeps {
  const { adapter } = app.vault;
  return {
    listFiles: async (folder) => ((await adapter.exists(folder)) ? listAll(adapter, folder) : null),
    trash: trashPath(adapter),
    removePath: removeAny(adapter),
  };
}

export function appCleanupDeps(app: App): CleanupDeps {
  const { vault } = app;
  const { adapter } = vault;
  return {
    exists: (p) => adapter.exists(p),
    trash: trashPath(adapter),
    removePath: removeAny(adapter),
    notePaths: (root) => {
      const folder = vault.getFolderByPath(root);
      if (!folder) return [];
      const paths: string[] = [];
      Vault.recurseChildren(folder, (f) => {
        if (f instanceof TFile && f.extension === 'md') paths.push(f.path);
      });
      return paths;
    },
    read: async (p) => {
      const file = vault.getFileByPath(p);
      return file ? vault.cachedRead(file) : '';
    },
    rewrite: async (p, fn) => {
      const file = vault.getFileByPath(p);
      if (file) await vault.process(file, (text) => fn(text));
    },
  };
}
