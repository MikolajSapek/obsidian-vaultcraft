import { describe, expect, it } from 'vitest';
import { cleanupEmptyOutput, cleanupRun, type CleanupDeps } from '../src/run-cleanup';

function fake(existing: string[], notes: Record<string, string>, failTrash = false) {
  const trashed: string[] = [];
  const removed: string[] = [];
  const store = { ...notes };
  const deps: CleanupDeps = {
    exists: (p) => Promise.resolve(existing.includes(p)),
    trash: (p) => { if (failTrash) return Promise.resolve(false); trashed.push(p); return Promise.resolve(true); },
    removePath: (p) => { removed.push(p); return Promise.resolve(); },
    notePaths: () => Object.keys(store),
    read: (p) => Promise.resolve(store[p] ?? ''),
    rewrite: (p, fn) => { store[p] = fn(store[p] ?? ''); return Promise.resolve(); },
  };
  return { deps, trashed, removed, store };
}

describe('cleanupRun', () => {
  it('trashes hidden artefacts and strips links inside the output folder only', async () => {
    const f = fake(['Out/.vaultcraft', 'Out/.vault-progress.md'], {
      'Out/00 - Start Here.md': '# S\n- [[.vault-progress]]\n',
      'Other/x.md': '[[.vault-progress]]',
    });
    await cleanupRun(f.deps, 'Out');
    expect(f.trashed).toEqual(['Out/.vaultcraft', 'Out/.vault-progress.md']);
    expect(f.store['Out/00 - Start Here.md']).toBe('# S\n');
    expect(f.store['Other/x.md']).toBe('[[.vault-progress]]');
  });
  it('skips missing artefacts', async () => {
    const f = fake([], {});
    await cleanupRun(f.deps, 'Out');
    expect(f.trashed).toEqual([]);
  });
  it('falls back to removal when trash is unavailable', async () => {
    const f = fake(['Out/.vault-progress.md'], {}, true);
    await cleanupRun(f.deps, 'Out');
    expect(f.removed).toEqual(['Out/.vault-progress.md']);
  });
  it('does not rewrite notes without the link', async () => {
    const f = fake([], { 'Out/a.md': 'hello' });
    let writes = 0;
    const deps = { ...f.deps, rewrite: () => { writes++; return Promise.resolve(); } };
    await cleanupRun(deps, 'Out');
    expect(writes).toBe(0);
  });
});

describe('cleanupEmptyOutput', () => {
  const mk = (files: string[] | null) => {
    const trashed: string[] = [];
    return { trashed, deps: { listFiles: () => Promise.resolve(files), trash: (p: string) => { trashed.push(p); return Promise.resolve(true); }, removePath: () => Promise.resolve() } };
  };
  it('trashes a folder the run created when it has no notes', async () => {
    const m = mk([]);
    await cleanupEmptyOutput(m.deps, 'Out', true);
    expect(m.trashed).toEqual(['Out']);
  });
  it('treats hidden scratch files as empty', async () => {
    const m = mk(['Out/.vault-progress.md', 'Out/.vaultcraft/x.md']);
    await cleanupEmptyOutput(m.deps, 'Out', true);
    expect(m.trashed).toEqual(['Out']);
  });
  it('keeps the folder when it has any visible file', async () => {
    const m = mk(['Out/_sources/a.pdf']);
    await cleanupEmptyOutput(m.deps, 'Out', true);
    expect(m.trashed).toEqual([]);
  });
  it('keeps a folder the run did not create, or one that is missing', async () => {
    const a = mk([]);
    await cleanupEmptyOutput(a.deps, 'Out', false);
    const b = mk(null);
    await cleanupEmptyOutput(b.deps, 'Out', true);
    expect([...a.trashed, ...b.trashed]).toEqual([]);
  });
  it('never touches an empty or root path', async () => {
    const m = mk([]);
    await cleanupEmptyOutput(m.deps, '', true);
    await cleanupEmptyOutput(m.deps, '/', true);
    expect(m.trashed).toEqual([]);
  });
});
