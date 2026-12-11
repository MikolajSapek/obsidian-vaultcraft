// Pure helpers for wizard source files. No imports from 'obsidian'.

export const SOURCE_EXTENSIONS = ['pdf', 'pptx', 'docx', 'md', 'txt'] as const;
export type SourceKind = (typeof SOURCE_EXTENSIONS)[number];

export function classify(name: string): SourceKind | null {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  return (SOURCE_EXTENSIONS as readonly string[]).includes(ext) ? (ext as SourceKind) : null;
}

export function uniqueName(existing: ReadonlySet<string>, name: string): string {
  if (!existing.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!existing.has(candidate)) return candidate;
  }
}

export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(1)} ${units[i]}`;
}

// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

export function sanitizeName(name: string): string {
  const cleaned = name
    .replace(CONTROL_CHARS, '')
    .replace(/[/\\]+/g, '_')
    .replace(/[:*?"<>|]/g, '_')
    .replace(/^[._]+/, '')
    .replace(/[. ]+$/, '')
    .trim();
  return cleaned === '' ? 'file' : cleaned;
}

export function targetPathFor(outputFolder: string, name: string): string {
  return `${outputFolder}/_sources/${sanitizeName(name)}`;
}
