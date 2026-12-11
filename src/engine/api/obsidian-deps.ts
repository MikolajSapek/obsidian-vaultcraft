// The only API-engine file that touches Obsidian: HTTP via requestUrl, notes via app.vault, PDFs via loadPdfJs.
import { realpath } from 'node:fs/promises';
import { FileSystemAdapter, loadPdfJs, normalizePath, requestUrl, TFile, TFolder, Vault, type App } from 'obsidian';
import { assertParentInsideVault } from './real-path';
import type { ApiDeps, HttpRequest, HttpResponse, VaultPort } from './types';

interface PdfPage { getTextContent(): Promise<{ items: readonly { str?: string }[] }> }
interface PdfDoc { numPages: number; getPage(n: number): Promise<PdfPage>; destroy?(): Promise<void> }
interface PdfJs { getDocument(src: { data: Uint8Array }): { promise: Promise<PdfDoc> } }

async function http(req: HttpRequest): Promise<HttpResponse> {
  // throw: false so a 401 or 429 arrives as a status we can explain, not as an exception.
  const res = await requestUrl({ url: req.url, method: req.method, headers: { ...req.headers }, body: req.body, throw: false });
  return { status: res.status, text: res.text, headers: res.headers };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; }
    const done = (): void => { window.clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
    const timer = window.setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

async function pdfPages(data: ArrayBuffer): Promise<string[]> {
  const pdfjs = (await loadPdfJs()) as unknown as PdfJs;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  try {
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      pages.push(content.items.map((i) => i.str ?? '').join(' ').replace(/[ \t]+/g, ' '));
    }
    return pages;
  } finally {
    await doc.destroy?.();
  }
}

class ObsidianVault implements VaultPort {
  constructor(private readonly app: App) {}

  readText(path: string): Promise<string | null> {
    const file = this.app.vault.getFileByPath(normalizePath(path));
    return file ? this.app.vault.read(file) : Promise.resolve(null);
  }

  readBinary(path: string): Promise<ArrayBuffer | null> {
    const file = this.app.vault.getFileByPath(normalizePath(path));
    return file ? this.app.vault.readBinary(file) : Promise.resolve(null);
  }

  list(path: string): Promise<{ files: string[]; folders: string[] } | null> {
    const folder = path === '' ? this.app.vault.getRoot() : this.app.vault.getFolderByPath(normalizePath(path));
    if (!folder) return Promise.resolve(null);
    return Promise.resolve({
      files: folder.children.filter((c): c is TFile => c instanceof TFile).map((c) => c.path),
      folders: folder.children.filter((c): c is TFolder => c instanceof TFolder).map((c) => c.path),
    });
  }

  listFilesDeep(path: string): Promise<string[]> {
    const p = normalizePath(path);
    if (this.app.vault.getFileByPath(p)) return Promise.resolve([p]);
    const folder = this.app.vault.getFolderByPath(p);
    if (!folder) return Promise.resolve([]);
    const out: string[] = [];
    Vault.recurseChildren(folder, (f) => { if (f instanceof TFile) out.push(f.path); });
    return Promise.resolve(out);
  }

  private async ensureFolder(path: string): Promise<void> {
    let acc = '';
    for (const seg of path.split('/').filter(Boolean)) {
      acc = acc === '' ? seg : `${acc}/${seg}`;
      if (this.app.vault.getFolderByPath(acc)) continue;
      try {
        await this.app.vault.createFolder(acc);
      } catch (e: unknown) {
        if (!this.app.vault.getFolderByPath(acc)) throw e;
      }
    }
  }

  /** Desktop only: the folder a note lands in must resolve inside the vault, symlinks included. */
  private async assertRealParent(p: string): Promise<void> {
    const { adapter } = this.app.vault;
    if (!(adapter instanceof FileSystemAdapter)) return;
    let parent = p.split('/').slice(0, -1).join('/');
    // Before the folders exist, check the deepest one that does.
    while (parent !== '' && !this.app.vault.getFolderByPath(parent)) parent = parent.split('/').slice(0, -1).join('/');
    await assertParentInsideVault(realpath, adapter.getBasePath(), adapter.getFullPath(parent));
  }

  async write(path: string, content: string): Promise<void> {
    const p = normalizePath(path);
    const existing = this.app.vault.getAbstractFileByPath(p);
    if (existing instanceof TFile) {
      await this.assertRealParent(p);
      await this.app.vault.process(existing, () => content);
      return;
    }
    if (existing) throw new Error(`${p} is a folder.`);
    await this.assertRealParent(p);
    await this.ensureFolder(p.split('/').slice(0, -1).join('/'));
    await this.assertRealParent(p);
    await this.app.vault.create(p, content);
  }
}

export function createObsidianApiDeps(app: App): ApiDeps {
  return { http, sleep, vault: new ObsidianVault(app), pdfPages };
}
