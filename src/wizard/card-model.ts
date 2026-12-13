// Pure text and state helpers for the build card. No DOM, no obsidian.
import type { RunStatus } from './run-state';
import { formatElapsed } from './thinking-model';

export type Marker = 'is-running' | 'is-done' | 'is-stopped' | 'is-failed';
export interface Tag { readonly label: string; readonly marker: Marker }

export function statusTag(status: RunStatus, stopping: boolean): Tag {
  switch (status) {
    case 'running': return { label: stopping ? 'Stopping' : 'Building', marker: 'is-running' };
    case 'done': return { label: 'Done', marker: 'is-done' };
    case 'cancelled': return { label: 'Stopped', marker: 'is-stopped' };
    case 'failed': return { label: 'Failed', marker: 'is-failed' };
  }
}

const noteCount = (n: number): string => `${n} ${n === 1 ? 'note' : 'notes'}`;

/** Folder name shown as the card title. */
export function vaultName(outputFolder: string): string {
  const parts = outputFolder.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? 'Vault';
}

export function noteTitle(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1);
  return base.replace(/\.(md|canvas|base)$/i, '');
}

/** Name of the folder that holds the note, or an empty string at the top level. */
export function noteFolder(path: string): string {
  const parts = path.split('/');
  return parts.length < 2 ? '' : (parts[parts.length - 2] ?? '');
}

// Rough run time per build, from timed runs: a few minutes of setup plus 2-4 min per source.
const EST_BASE_MIN = [2, 3] as const;
const EST_PER_SOURCE_MIN = [2, 4] as const;

/** Estimated run time for a build of `sources` files, e.g. "est. 4-7 min"; empty without sources. */
export function estimateLine(sources: number): string {
  if (sources <= 0) return '';
  const low = EST_BASE_MIN[0] + EST_PER_SOURCE_MIN[0] * sources;
  const high = EST_BASE_MIN[1] + EST_PER_SOURCE_MIN[1] * sources;
  return `est. ${low}-${high} min`;
}

/** Meta line under the animation while running: "2:14 · 9 notes · est. 6-11 min". */
export function cardMeta(elapsedMs: number, notes: number, sources = 0): string {
  const parts = [formatElapsed(elapsedMs)];
  if (notes > 0) parts.push(noteCount(notes));
  const est = estimateLine(sources);
  if (est !== '') parts.push(est);
  return parts.join(' · ');
}

/** The one result sentence for an ended run; empty while running or after a failure (the error box speaks). */
export function resultLine(status: RunStatus, elapsedMs: number, notes: number): string {
  if (status === 'done') return `${noteCount(notes)}, linked and checked.`;
  if (status !== 'cancelled') return '';
  const time = formatElapsed(elapsedMs);
  return notes === 0 ? `Stopped after ${time}. No notes written.` : `Stopped after ${time}. ${noteCount(notes)} written.`;
}

export interface RecentNote { readonly path: string; readonly index: number }

/** The newest `count` notes, newest first, with their position in the full list. */
export function recentNotes(files: readonly string[], count: number): RecentNote[] {
  const out: RecentNote[] = [];
  for (let i = files.length - 1; i >= 0 && out.length < count; i--) out.push({ path: files[i] ?? '', index: i });
  return out;
}

const INDEX_NOTE = /(^|\/)(00\s*[-_ ]?\s*)?(index|home|start( here)?|moc|readme)\.md$/i;

export function findIndexNote(files: readonly string[]): string | null {
  return files.find((f) => INDEX_NOTE.test(f)) ?? null;
}

/** Buttons that replace one another in the same spot ignore clicks for a moment, so a late click on the old one cannot hit the new one. */
export function isArmed(createdAt: number, now: number, delayMs: number): boolean {
  return now - createdAt >= delayMs;
}
