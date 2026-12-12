// The four tools the model gets, and the path rules that keep it inside the output folder.
import type { SkillFiles } from '../skill-unpack';
import type { EngineEvent } from '../types';
import { escapeAttr, escapeSourceText } from './sources';
import type { ToolCall, ToolResult, ToolSpec, VaultPort } from './types';

export const WRITE_EXTENSIONS = ['md', 'canvas', 'base', 'json'] as const;
export const MAX_WRITE_CHARS = 200_000;
export const READ_CHUNK_CHARS = 30_000;
const SKILL_ROOT = 'skill';

export const TOOLS: readonly ToolSpec[] = [
  {
    name: 'list_dir',
    description: `List a folder. Allowed: "${SKILL_ROOT}" (the bundled skill), your source folders, and the output folder. Folders end with "/".`,
    schema: { type: 'object', properties: { path: { type: 'string', description: 'Vault-relative folder, or "skill" / "skill/references".' } }, required: ['path'] },
  },
  {
    name: 'read_file',
    description: 'Read a skill file ("skill/references/phase-4-notes.md"), a source (its extracted text) or a note you wrote. Long files come in chunks: pass offset to continue.',
    schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Vault-relative path, or starting with "skill/".' },
        offset: { type: 'integer', minimum: 0, description: 'Character offset to continue a long file.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    description: `Create one note, or replace one you wrote earlier in this run. Notes from earlier runs can only be appended to: set append to true and send only the new section. The path must be vault-relative and inside the output folder; .md, .canvas, .base and .json only. Parent folders are created.`,
    schema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string', description: 'Full file content, or with append only the new section.' },
        append: { type: 'boolean', description: 'Add content to the end of an existing note from an earlier run.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'done',
    description: 'Call once, when the whole vault is written and checked. Ends the run.',
    schema: { type: 'object', properties: { summary: { type: 'string', description: 'Short final report.' } }, required: ['summary'] },
  },
];

export type PathCheck = { readonly ok: true; readonly path: string } | { readonly ok: false; readonly error: string };

// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const CONTROL = /[\u0000-\u001f\u007f]/;
/** Invisible format characters (bidi overrides, zero-width) and line or paragraph separators. */
const INVISIBLE = /[\p{Cf}\p{Zl}\p{Zp}]/u;
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** Split a vault-relative path into clean segments, or say what is wrong with it. */
function segments(input: unknown, configDir = ''): { ok: true; segs: string[] } | { ok: false; error: string } {
  if (typeof input !== 'string' || input.trim() === '') return { ok: false, error: 'path must be a non-empty string.' };
  const raw = input.normalize('NFC');
  if (CONTROL.test(raw) || INVISIBLE.test(raw)) return { ok: false, error: 'path must not contain control or invisible characters.' };
  if (raw.includes('\\')) return { ok: false, error: 'path must use forward slashes.' };
  if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return { ok: false, error: 'path must be vault-relative, not absolute.' };
  const segs = raw.split('/').filter((s) => s !== '');
  if (segs.length === 0) return { ok: false, error: 'path must name a file or folder.' };
  for (const s of segs) {
    if (s.startsWith('.')) return { ok: false, error: 'path must not contain ".." or hidden segments (names starting with a dot).' };
    if (WINDOWS_RESERVED.test(s.split('.')[0] ?? s)) return { ok: false, error: `"${s}" is a reserved name on Windows.` };
    if (configDir !== '' && s.toLowerCase() === configDir.toLowerCase()) return { ok: false, error: 'path must not use the Obsidian configuration folder name.' };
    if (/[:*?"<>|]/.test(s) || /[. ]$/.test(s)) return { ok: false, error: `"${s}" is not a valid name (no : * ? " < > |, no trailing dot or space).` };
  }
  return { ok: true, segs };
}

const norm = (folder: string): string => folder.normalize('NFC').split('/').filter((s) => s !== '').join('/');
const inside = (path: string, root: string): boolean => path === root || path.startsWith(`${root}/`);

export function checkWritePath(outputFolder: string, raw: unknown, configDir = ''): PathCheck {
  const s = segments(raw, configDir);
  if (!s.ok) return { ok: false, error: s.error };
  const path = s.segs.join('/');
  const root = norm(outputFolder);
  if (!path.startsWith(`${root}/`)) return { ok: false, error: `path must be inside the output folder "${root}/". Example: ${root}/Concepts/Note.md` };
  const ext = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
  if (!(WRITE_EXTENSIONS as readonly string[]).includes(ext)) return { ok: false, error: `only ${WRITE_EXTENSIONS.map((e) => `.${e}`).join(', ')} files can be written.` };
  return { ok: true, path };
}

export type ReadRoot = 'skill' | 'source' | 'output';
export type ReadCheck = { readonly ok: true; readonly root: ReadRoot; readonly path: string } | { readonly ok: false; readonly error: string };

export function checkReadPath(raw: unknown, job: { readonly outputFolder: string; readonly sources: readonly string[]; readonly configDir?: string }): ReadCheck {
  const s = segments(raw, job.configDir);
  if (!s.ok) return { ok: false, error: s.error };
  const path = s.segs.join('/');
  if (s.segs[0] === SKILL_ROOT) return { ok: true, root: 'skill', path: s.segs.slice(1).join('/') };
  // Sources first: copied files live under <output>/_sources but are read as extracted text.
  if (job.sources.some((src) => inside(path, norm(src)))) return { ok: true, root: 'source', path };
  if (inside(path, norm(job.outputFolder))) return { ok: true, root: 'output', path };
  return { ok: false, error: 'path is not readable. Allowed: skill/..., the source files and the output folder.' };
}

export interface ToolEnv {
  readonly job: { readonly outputFolder: string; readonly sources: readonly string[]; readonly configDir?: string };
  readonly skill: SkillFiles;
  readonly vault: VaultPort;
  /** Extracted text of every source, by vault-relative path. */
  readonly docs: ReadonlyMap<string, string>;
  /** Paths written so far; shared with the loop to count notes. */
  readonly written: Set<string>;
  readonly emit: (e: EngineEvent) => void;
}

export interface ToolOutcome {
  readonly result: ToolResult;
  /** Set by the `done` tool. */
  readonly done?: string;
}

const base = (p: string): string => p.split('/').pop() ?? p;

function skillListing(files: SkillFiles, dir: string): string | null {
  const prefix = dir === '' ? '' : `${dir}/`;
  const names = new Set<string>();
  for (const key of Object.keys(files)) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    const slash = rest.indexOf('/');
    names.add(slash === -1 ? rest : `${rest.slice(0, slash)}/`);
  }
  return names.size === 0 ? null : [...names].sort().join('\n');
}

function chunk(text: string, offset: number): string {
  if (offset >= text.length && text.length > 0) return `[offset ${offset} is past the end: the file has ${text.length} characters]`;
  const end = Math.min(text.length, offset + READ_CHUNK_CHARS);
  const body = text.slice(offset, end);
  return end < text.length
    ? `${body}\n[truncated: showing characters ${offset}-${end} of ${text.length}; call read_file again with offset=${end}]`
    : body;
}

async function listDir(raw: unknown, env: ToolEnv): Promise<string> {
  const c = checkReadPath(raw, env.job);
  if (!c.ok) throw new Error(c.error);
  if (c.root === 'skill') {
    const out = skillListing(env.skill, c.path);
    if (out === null) throw new Error('no such skill folder.');
    return out;
  }
  const listing = await env.vault.list(c.path);
  if (listing === null) throw new Error('not a folder, or it does not exist yet.');
  const lines = [...listing.folders.map((f) => `${base(f)}/`), ...listing.files.map(base)].sort();
  return lines.length === 0 ? '(empty)' : lines.join('\n');
}

async function readFile(call: ToolCall, env: ToolEnv): Promise<string> {
  const c = checkReadPath(call.input.path, env.job);
  if (!c.ok) throw new Error(c.error);
  const offset = typeof call.input.offset === 'number' && call.input.offset > 0 ? Math.floor(call.input.offset) : 0;
  let text: string | null | undefined;
  if (c.root === 'skill') text = env.skill[c.path];
  else if (c.root === 'source') text = env.docs.get(c.path);
  else text = await env.vault.readText(c.path);
  if (text === undefined || text === null) {
    throw new Error(c.root === 'source' ? 'not available: only .md, .txt and .pdf sources are extracted.' : 'file not found.');
  }
  const body = chunk(text, offset);
  return c.root === 'source' ? `<source path="${escapeAttr(c.path)}">\n${escapeSourceText(body)}\n</source>` : body;
}

const FENCE_JS = /(`{3,}|~{3,})[ \t]*dataviewjs\b/gi;
const INLINE_DV = /(`+\s*)(\$|dataviewjs)(=|:)/gi;
const TEMPLATER = /<%|%>/g;
const HTML_ACTIVE = /<(\/?)(img|iframe|script|object|embed|link|meta|style|base|form|svg|video|audio|source|frame|applet)\b/gi;
/** Image syntaxes that cannot reach the network: `![[note-or-file]]` and `![alt](relative/path)`. */
const SAFE_WIKI = /!\[\[(?!\s*(?:[a-z][a-z0-9+.-]*:|\/\/))[^\]\n]*\]\]/iy;
const SAFE_MD = /!\[[^[\]\\\n]*\]\((?!\s*\/\/)[^()&:<>"\n]*\)/y;

/** A style value that can fetch a resource or hide an escape: removed whole. */
const STYLE_ATTR = /(\bstyle\s*=\s*)("[^"]*"|'[^']*'|[^\s>"']+)/gi;
const STYLE_ACTIVE = /url\s*\(|image-set\s*\(|@import|\\|expression\s*\(|-moz-binding|behavior\s*:/i;
/** `scheme:` after stripping whitespace, control characters and entity tricks. */
const BAD_SCHEME = /^(?:javascript|vbscript|data):/i;
// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const squash = (v: string): string => v.replace(/&#\d+;?|&#x[0-9a-f]+;?|&(?:tab|newline|colon);?/gi, decodeEntity).replace(/[\s\u0000-\u001f\u007f\u00ad\u200b-\u200f\u2060\ufeff<>]/g, '');
function decodeEntity(e: string): string {
  const named: Record<string, string> = { '&tab;': '', '&newline;': '', '&colon;': ':' };
  const key = e.toLowerCase().replace(/;?$/, ';');
  if (key in named) return named[key] ?? '';
  const m = /^&#(x[0-9a-f]+|\d+);?$/i.exec(e);
  if (!m) return e;
  const code = m[1]?.toLowerCase().startsWith('x') ? parseInt(m[1].slice(1), 16) : parseInt(m[1] ?? '', 10);
  return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : '';
}
const isBadTarget = (v: string): boolean => BAD_SCHEME.test(squash(v));
/** href/src style attributes and `](target)`, `[ref]: target`, `<scheme:...>`. */
const HTML_URL_ATTR = /(\b(?:href|src|xlink:href|action|formaction|poster|srcset|data)\s*=\s*)("[^"]*"|'[^']*'|[^\s>"']+)/gi;
const MD_TARGET = /(\]\(\s*)(<[^>\n]*>|[^)\n]*)(\))/g;
const MD_REFERENCE = /^([ \t]{0,3}\[[^\]\n]+\]:[ \t]*)(\S+)/gm;
const AUTOLINK = /<([a-z][a-z0-9+.-]*:[^>\s]*)>/gi;

/** Drop the `!` of every image that is not provably local, leaving a plain link. Returns the new text and how many. */
function stripRemoteImages(text: string): { text: string; changes: number } {
  let changes = 0;
  const out = text.replace(/!(?=\[)/g, (m, offset: number) => {
    for (const safe of [SAFE_WIKI, SAFE_MD]) {
      safe.lastIndex = offset;
      if (safe.test(text)) return m;
    }
    changes += 1;
    return '';
  });
  return { text: out, changes };
}

/** Neutralise active content in model-written text. `changes` counts the rewrites. */
function sanitizeMarkdown(input: string): { text: string; changes: number } {
  let changes = 0;
  const swap = (re: RegExp, to: (...m: string[]) => string): void => {
    text = text.replace(re, (...m: string[]) => { const next = to(...m); if (next !== m[0]) changes += 1; return next; });
  };
  let text = input;
  swap(FENCE_JS, (_m, fence) => `${fence}text`);
  swap(INLINE_DV, (_m, tick, word, mark) => `${tick}${word} ${mark}`);
  swap(TEMPLATER, (m) => (m === '<%' ? '< %' : '% >'));
  swap(HTML_ACTIVE, (_m, slash, tag) => `&lt;${slash}${tag}`);
  const imgs = stripRemoteImages(text);
  text = imgs.text;
  changes += imgs.changes;
  swap(STYLE_ATTR, (m, head, value) => (STYLE_ACTIVE.test(value) ? `${head}""` : m));
  swap(HTML_URL_ATTR, (m, head, value) => (isBadTarget(value.replace(/^["']|["']$/g, '')) ? `${head}"#"` : m));
  swap(MD_TARGET, (m, open, target, close) => (isBadTarget(target) ? `${open}#${close}` : m));
  swap(MD_REFERENCE, (m, head, target) => (isBadTarget(target) ? `${head}#` : m));
  swap(AUTOLINK, (m, target) => (isBadTarget(target) ? '' : m));
  return { text, changes };
}

function sanitizeCanvas(raw: string): { text: string; changes: number } {
  let doc: unknown;
  try { doc = JSON.parse(raw); } catch { return sanitizeMarkdown(raw); }
  let changes = 0;
  const nodes = isObj(doc) && Array.isArray(doc.nodes) ? (doc.nodes as unknown[]) : [];
  const edges = isObj(doc) && Array.isArray(doc.edges) ? (doc.edges as unknown[]) : [];
  for (const e of edges) {
    if (!isObj(e) || typeof e.label !== 'string') continue;
    const r = sanitizeMarkdown(e.label);
    e.label = r.text;
    changes += r.changes;
  }
  for (const n of nodes) {
    if (!isObj(n)) continue;
    // A group background is an image path: only a vault-relative one is allowed.
    if (typeof n.background === 'string' && (/^[a-z][a-z0-9+.-]*:/i.test(n.background.trim()) || n.background.trim().startsWith('//'))) {
      delete n.background;
      changes += 1;
    }
    if (typeof n.label === 'string') {
      const r = sanitizeMarkdown(n.label);
      n.label = r.text;
      changes += r.changes;
    }
    if (n.type === 'link') {
      const url = typeof n.url === 'string' ? n.url : '';
      n.type = 'text';
      n.text = url ? `Link (not embedded): ${url}` : 'Link removed';
      delete n.url;
      changes += 1;
    }
    if (typeof n.text === 'string') {
      const r = sanitizeMarkdown(n.text);
      n.text = r.text;
      changes += r.changes;
    }
  }
  return changes === 0 ? { text: raw, changes } : { text: JSON.stringify(doc), changes };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Notes are rendered by Obsidian, which also runs dataviewjs, Templater and loads remote images.
 * Source text can steer the model into writing those, so every written file is cleaned here.
 */
export function sanitizeNote(content: string, ext: string): { text: string; changes: number } {
  return ext.toLowerCase() === 'canvas' ? sanitizeCanvas(content) : sanitizeMarkdown(content);
}

const PROGRESS_FILE = '_progress.md';

async function writeFile(call: ToolCall, env: ToolEnv): Promise<string> {
  const check = checkWritePath(env.job.outputFolder, call.input.path, env.job.configDir);
  if (!check.ok) throw new Error(check.error);
  const content = call.input.content;
  if (typeof content !== 'string') throw new Error('content must be a string.');
  if (content.length > MAX_WRITE_CHARS) throw new Error(`content is ${content.length} characters; the limit is ${MAX_WRITE_CHARS}. Split it into several notes.`);
  const root = norm(env.job.outputFolder);
  const rel = check.path.slice(root.length + 1);
  if (rel.toLowerCase().startsWith('_sources/')) throw new Error('_sources is read-only: it holds the copied source files.');
  const fresh = !env.written.has(check.path);
  const ext = /\.([A-Za-z0-9]+)$/.exec(check.path)?.[1] ?? '';
  const existing = fresh && rel !== PROGRESS_FILE ? await env.vault.readText(check.path) : null;
  if (existing !== null) return appendToExisting(check.path, existing, content, call.input.append === true, ext, env);
  const clean = sanitizeNote(content, ext);
  await env.vault.write(check.path, clean.text);
  env.written.add(check.path);
  if (fresh) env.emit({ kind: 'file', path: check.path });
  const note = clean.changes > 0 ? ` Neutralised ${clean.changes} active element(s) (dataviewjs, Templater, remote images or HTML); write plain Markdown.` : '';
  return `${fresh ? 'Wrote' : 'Replaced'} ${check.path} (${clean.text.length} characters).${note}`;
}

/** A note from an earlier run may only grow: append adds a new section at the end, once per heading. */
async function appendToExisting(path: string, existing: string, content: string, append: boolean, ext: string, env: ToolEnv): Promise<string> {
  if (!append) {
    throw new Error('this note is from an earlier run, so it is never replaced. To add to it, call write_file again with append: true and only the new section (for example "## Update from [[<source note>]]").');
  }
  const heading = /^#{1,6} .+$/m.exec(content)?.[0];
  if (heading !== undefined && existing.split('\n').includes(heading)) {
    throw new Error(`the note already has the section "${heading}"; it was appended before, so nothing was added.`);
  }
  const tail = sanitizeNote(content.trim(), ext);
  if (tail.text === '') throw new Error('content is empty.');
  await env.vault.write(path, `${existing.replace(/\s+$/, '')}\n\n${tail.text}\n`);
  const note = tail.changes > 0 ? ` Neutralised ${tail.changes} active element(s); write plain Markdown.` : '';
  return `Appended ${tail.text.length} characters to ${path}.${note}`;
}

export async function executeTool(call: ToolCall, env: ToolEnv): Promise<ToolOutcome> {
  const reply = (content: string, isError: boolean): ToolResult => ({ id: call.id, name: call.name, content, isError });
  if (call.badInput) return { result: reply(`Error: ${call.badInput}`, true) };
  try {
    switch (call.name) {
      case 'list_dir': return { result: reply(await listDir(call.input.path, env), false) };
      case 'read_file': return { result: reply(await readFile(call, env), false) };
      case 'write_file': return { result: reply(await writeFile(call, env), false) };
      case 'done': {
        const summary = typeof call.input.summary === 'string' ? call.input.summary : 'Done.';
        return { result: reply('Finished.', false), done: summary };
      }
      default: return { result: reply(`Error: unknown tool "${call.name}". Use list_dir, read_file, write_file or done.`, true) };
    }
  } catch (e: unknown) {
    return { result: reply(`Error: ${e instanceof Error ? e.message : 'the tool failed.'}`, true) };
  }
}
