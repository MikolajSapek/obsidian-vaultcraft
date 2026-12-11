import type { VaultPort } from '../../src/engine/api/types';

/** In-memory vault for engine tests. Folders are implied by file paths. */
export class FakeVault implements VaultPort {
  readonly text = new Map<string, string>();
  readonly binary = new Map<string, ArrayBuffer>();
  readonly writes: string[] = [];

  constructor(files: Record<string, string> = {}) {
    for (const [p, c] of Object.entries(files)) this.text.set(p, c);
  }

  readText(path: string): Promise<string | null> {
    return Promise.resolve(this.text.get(path) ?? null);
  }

  readBinary(path: string): Promise<ArrayBuffer | null> {
    return Promise.resolve(this.binary.get(path) ?? null);
  }

  private all(): string[] {
    return [...this.text.keys(), ...this.binary.keys()];
  }

  list(path: string): Promise<{ files: string[]; folders: string[] } | null> {
    const prefix = path === '' ? '' : `${path}/`;
    const files = new Set<string>();
    const folders = new Set<string>();
    for (const p of this.all()) {
      if (!p.startsWith(prefix)) continue;
      const rest = p.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash === -1) files.add(p);
      else folders.add(`${prefix}${rest.slice(0, slash)}`);
    }
    if (files.size === 0 && folders.size === 0) return Promise.resolve(null);
    return Promise.resolve({ files: [...files], folders: [...folders] });
  }

  async listFilesDeep(path: string): Promise<string[]> {
    if (this.text.has(path) || this.binary.has(path)) return [path];
    return this.all().filter((p) => p.startsWith(`${path}/`));
  }

  write(path: string, content: string): Promise<void> {
    this.text.set(path, content);
    this.writes.push(path);
    return Promise.resolve();
  }
}
