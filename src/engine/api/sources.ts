// Turn the user's sources into text for the model. .md/.txt as is, .pdf per page, the rest skipped.
import { AbortedError } from './http';
import type { VaultPort } from './types';

export interface SourceDoc {
  readonly path: string;
  readonly kind: 'text' | 'pdf';
  /** Extracted text, capped at maxFileChars. */
  readonly text: string;
  /** True when the extraction hit maxFileChars. */
  readonly truncated: boolean;
}

export interface ExtractLimits {
  /** Cap on the text kept per file (the model can page through it with read_file). */
  readonly maxFileChars: number;
  readonly maxPdfPages: number;
}

export const DEFAULT_EXTRACT_LIMITS: ExtractLimits = { maxFileChars: 1_000_000, maxPdfPages: 600 };

export interface ExtractDeps {
  readonly vault: Pick<VaultPort, 'readText' | 'readBinary' | 'listFilesDeep'>;
  pdfPages: (data: ArrayBuffer) => Promise<string[]>;
}

const extOf = (path: string): string => /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';

function cap(text: string, max: number): { text: string; truncated: boolean } {
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

async function readPdf(path: string, deps: ExtractDeps, limits: ExtractLimits): Promise<{ text: string; truncated: boolean } | null> {
  const data = await deps.vault.readBinary(path);
  if (data === null) return null;
  const pages = await deps.pdfPages(data);
  const kept = pages.slice(0, limits.maxPdfPages);
  const joined = kept.map((p, i) => `--- page ${i + 1} ---\n${p.trim()}`).join('\n\n');
  const c = cap(joined, limits.maxFileChars);
  return { text: c.text, truncated: c.truncated || kept.length < pages.length };
}

export async function extractSources(
  paths: readonly string[], deps: ExtractDeps, log: (line: string) => void,
  limits: Partial<ExtractLimits> = {}, signal?: AbortSignal,
): Promise<SourceDoc[]> {
  const lim = { ...DEFAULT_EXTRACT_LIMITS, ...limits };
  const files: string[] = [];
  for (const p of paths) {
    const found = await deps.vault.listFilesDeep(p);
    if (found.length === 0) log(`Skipped ${p}: not found in the vault.`);
    files.push(...found);
  }
  const docs: SourceDoc[] = [];
  for (const path of [...new Set(files)]) {
    if (signal?.aborted) throw new AbortedError();
    const ext = extOf(path);
    try {
      if (ext === 'md' || ext === 'txt') {
        const raw = await deps.vault.readText(path);
        if (raw === null) { log(`Skipped ${path}: could not be read.`); continue; }
        docs.push({ path, kind: 'text', ...cap(raw, lim.maxFileChars) });
      } else if (ext === 'pdf') {
        const r = await readPdf(path, deps, lim);
        if (r === null) { log(`Skipped ${path}: could not be read.`); continue; }
        if (r.text.trim() === '') { log(`Skipped ${path}: no text found (a scanned PDF needs OCR first).`); continue; }
        docs.push({ path, kind: 'pdf', ...r });
      } else {
        log(`Skipped ${path}: .${ext || 'file'} is not supported by the API engine. Export it as PDF or text.`);
      }
    } catch (e: unknown) {
      log(`Skipped ${path}: ${e instanceof Error ? e.message : 'could not be read'}.`);
    }
  }
  return docs;
}

/** Make text safe inside a <source> element: it cannot close the tag or open another. */
export const escapeSourceText = (text: string): string => text.replace(/<(\/?)source\b/gi, '<$1\u200bsource');
export const escapeAttr = (v: string): string => v.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c] ?? c);

export interface RenderLimits {
  readonly perFileChars: number;
  readonly totalChars: number;
}

export const DEFAULT_RENDER_LIMITS: RenderLimits = { perFileChars: 40_000, totalChars: 160_000 };

export interface RenderedSources {
  readonly text: string;
  /** Paths whose text did not fit and was left out entirely. */
  readonly omitted: readonly string[];
}

/** The <source> blocks for the first user message, within per-file and total caps; says what was cut. */
export function renderSources(docs: readonly SourceDoc[], limits: Partial<RenderLimits> = {}): RenderedSources {
  const lim = { ...DEFAULT_RENDER_LIMITS, ...limits };
  const blocks: string[] = [];
  const omitted: string[] = [];
  let used = 0;
  for (const d of docs) {
    const room = lim.totalChars - used;
    if (room <= 0) {
      omitted.push(d.path);
      blocks.push(`<source path="${escapeAttr(d.path)}" kind="${d.kind}" chars="${d.text.length}" included="0">\n[not included: size budget used up. Use read_file on this path.]\n</source>`);
      continue;
    }
    const take = Math.min(lim.perFileChars, room, d.text.length);
    const cut = take < d.text.length;
    const note = cut
      ? `\n[truncated: ${take} of ${d.text.length} characters shown. Use read_file with offset=${take} for the rest.]`
      : d.truncated ? '\n[the source itself was cut at the extraction limit]' : '';
    used += take;
    blocks.push(`<source path="${escapeAttr(d.path)}" kind="${d.kind}" chars="${d.text.length}">\n${escapeSourceText(d.text.slice(0, take))}${note}\n</source>`);
  }
  return { text: blocks.join('\n\n'), omitted };
}
