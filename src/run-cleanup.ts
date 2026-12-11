// After a successful build: remove the engine's hidden scratch files and links to them.
import { stripHiddenLinks } from './link-strip';

export interface CleanupDeps {
  exists(path: string): Promise<boolean>;
  /** Move to trash; false when the platform could not. */
  trash(path: string): Promise<boolean>;
  /** Hard removal, used only when trashing fails. */
  removePath(path: string): Promise<void>;
  /** Vault-relative paths of notes under `root` that may hold a link to the hidden progress file. */
  notePaths(root: string): string[];
  read(path: string): Promise<string>;
  rewrite(path: string, fn: (text: string) => string): Promise<void>;
}

/** Engine scratch: CLI engines keep the first two, the API engine writes `_progress.md`. */
const HIDDEN = ['.vaultcraft', '.vault-progress.md', '_progress.md'] as const;

export async function cleanupRun(deps: CleanupDeps, outputFolder: string): Promise<void> {
  const root = outputFolder.replace(/\/+$/, '');
  for (const name of HIDDEN) {
    const path = `${root}/${name}`;
    if (!(await deps.exists(path))) continue;
    if (!(await deps.trash(path))) await deps.removePath(path);
  }
  for (const path of deps.notePaths(root)) {
    if (!path.startsWith(`${root}/`)) continue;
    const text = await deps.read(path);
    if (stripHiddenLinks(text) !== text) await deps.rewrite(path, stripHiddenLinks);
  }
}

export interface EmptyOutputDeps {
  /** Every file under the folder (vault-relative); null when the folder does not exist. */
  listFiles(folder: string): Promise<string[] | null>;
  trash(path: string): Promise<boolean>;
  removePath(path: string): Promise<void>;
}

const isHidden = (path: string): boolean => path.split('/').some((seg) => seg.startsWith('.'));

/** After a stop or failure: trash the output folder when this run created it and nothing visible is in it. */
export async function cleanupEmptyOutput(deps: EmptyOutputDeps, outputFolder: string, createdByRun: boolean): Promise<void> {
  const root = outputFolder.replace(/\/+$/, '');
  if (!createdByRun || root === '') return;
  const files = await deps.listFiles(root);
  if (files === null || files.some((f) => !isHidden(f.startsWith(`${root}/`) ? f.slice(root.length + 1) : f))) return;
  if (!(await deps.trash(root))) await deps.removePath(root);
}
