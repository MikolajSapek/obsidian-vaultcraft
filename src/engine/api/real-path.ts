// A symlinked folder inside the vault can point anywhere. Before a write, resolve the parent's real
// path and check it still lies inside the vault's real path. Pure: the resolver is injected.
import { isAbsolute, relative, sep } from 'node:path';

export type Realpath = (path: string) => Promise<string>;

export async function assertParentInsideVault(realpath: Realpath, vaultRootAbs: string, parentAbs: string): Promise<void> {
  const [root, parent] = await Promise.all([realpath(vaultRootAbs), realpath(parentAbs)]);
  const rel = relative(root, parent);
  const inside = rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  if (!inside) throw new Error('refusing to write: the target folder resolves outside the vault (a symlink).');
}
