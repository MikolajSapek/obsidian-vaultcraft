import { Notice, TFile, type App } from 'obsidian';
import { classify, SOURCE_EXTENSIONS } from '../sources';

export interface Dropped {
  readonly files: readonly File[];
  readonly vaultFiles: readonly TFile[];
}

interface DragManagerLike {
  readonly draggable?: {
    readonly type?: string;
    readonly file?: unknown;
    readonly files?: unknown;
  } | null;
}

function asTFiles(value: unknown): TFile[] {
  const list = Array.isArray(value) ? (value as unknown[]) : [value];
  return list.filter((x): x is TFile => x instanceof TFile);
}

/** Files Obsidian's own drag manager says are being dragged (file explorer). */
function fromDragManager(app: App): TFile[] {
  const dm = (app as unknown as { dragManager?: DragManagerLike }).dragManager;
  const d = dm?.draggable;
  if (!d) return [];
  return [...asTFiles(d.file), ...asTFiles(d.files)];
}

/** Fallback: Obsidian puts an obsidian://open URL or a plain vault path in text/plain. */
function fromText(app: App, text: string): TFile[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).flatMap((line) => {
    const path = pathFromLine(line);
    const hit = path === null ? null : app.vault.getFileByPath(path) ?? app.vault.getFileByPath(`${path}.md`);
    return hit ? [hit] : [];
  });
}

function pathFromLine(line: string): string | null {
  if (!line.startsWith('obsidian://')) return line;
  try {
    return new URL(line).searchParams.get('file');
  } catch {
    return null;
  }
}

export function extractDrop(app: App, dt: DataTransfer): Dropped {
  const managed = fromDragManager(app);
  const vaultFiles = managed.length > 0 ? managed : fromText(app, dt.getData('text/plain'));
  return { files: Array.from(dt.files), vaultFiles };
}

/** Keep supported files only; tell the user about the rest. */
export function keepSupported<T extends { readonly name: string }>(items: readonly T[]): T[] {
  const ok = items.filter((x) => classify(x.name) !== null);
  const skipped = items.length - ok.length;
  if (skipped > 0) {
    new Notice(`Skipped ${skipped} unsupported file${skipped === 1 ? '' : 's'}.`);
  }
  return ok;
}

export const ACCEPT_ATTR = SOURCE_EXTENSIONS.map((e) => `.${e}`).join(',');

export interface DropHandlers {
  readonly onDrop: (dt: DataTransfer) => void;
  readonly listen: <K extends keyof HTMLElementEventMap>(
    el: HTMLElement, type: K, handler: (ev: HTMLElementEventMap[K]) => void) => void;
}

/** Wire drag-over styling and drop on a zone element. */
export function wireDropZone(zone: HTMLElement, h: DropHandlers): void {
  const hasPayload = (e: DragEvent): boolean => e.dataTransfer !== null;
  h.listen(zone, 'dragover', (e) => {
    if (!hasPayload(e)) return;
    e.preventDefault();
    zone.addClass('is-over');
  });
  h.listen(zone, 'dragleave', (e) => {
    if (e.relatedTarget !== null && (e.relatedTarget as Node).instanceOf(Node) && zone.contains(e.relatedTarget as Node)) return;
    zone.removeClass('is-over');
  });
  h.listen(zone, 'drop', (e) => {
    e.preventDefault();
    zone.removeClass('is-over');
    if (e.dataTransfer) h.onDrop(e.dataTransfer);
  });
}
