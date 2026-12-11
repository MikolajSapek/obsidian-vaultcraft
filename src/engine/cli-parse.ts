// Turn one stdout line of a CLI engine into EngineEvents. Never throws.
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { EngineEvent } from './types';
import { saidText } from '../prose';

export interface ParseCtx {
  /** Absolute output folder. */
  readonly outputAbs: string;
  /** Symlink-resolved output folder; engines often report real paths (macOS /var vs /private/var). */
  readonly outputReal?: string;
  /** Vault-relative output folder (forward slashes). */
  readonly outputFolder: string;
}

export interface LineResult {
  readonly events: readonly EngineEvent[];
  /** A fatal engine-reported error, when the line carries one. */
  readonly error?: string;
  /** Codex `error` events: transient noise unless the run never completes a turn. */
  readonly softError?: string;
  /** The engine reported a completed turn. */
  readonly completed?: boolean;
}

const NONE: LineResult = { events: [] };
const MAX_LINE = 240;
const MAX_TEXT_LINES = 6;
const NOTE_EXT = /\.(md|canvas|base)$/i;
const FOOTER = /phase\s+(\d+)\s*\/\s*(\d+)\s*·?\s*([^─\n]*)/i;
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

const clip = (s: string): string => (s.length > MAX_LINE ? `${s.slice(0, MAX_LINE - 1)}...` : s);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function parseJson(line: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(line);
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

/** Vault-relative note path for a file the engine wrote, or null if it is not a visible note in the output folder. */
export function notePath(raw: string, ctx: ParseCtx): string | null {
  if (!raw) return null;
  for (const root of [ctx.outputAbs, ctx.outputReal]) {
    const note = noteUnder(raw, root, ctx.outputFolder);
    if (note) return note;
  }
  return null;
}

function noteUnder(raw: string, root: string | undefined, outputFolder: string): string | null {
  if (!root) return null;
  const abs = resolve(root, raw);
  const rel = relative(resolve(root), abs);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  const parts = rel.split(sep);
  if (parts.some((p) => p.startsWith('.'))) return null;
  if (!NOTE_EXT.test(rel)) return null;
  return [outputFolder, ...parts].filter(Boolean).join('/');
}

/** Log and phase events from free text the model printed. */
function textEvents(text: string): EngineEvent[] {
  const events: EngineEvent[] = [];
  const said = saidText(text);
  if (said !== '') events.push({ kind: 'say', text: said });
  let logged = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = FOOTER.exec(line);
    if (m && line.includes('vaultcraft')) {
      const stat = (m[3] ?? '').trim();
      events.push({ kind: 'phase', label: `Phase ${m[1]} of ${m[2]}${stat ? `: ${stat}` : ''}` });
    } else if (logged < MAX_TEXT_LINES) {
      events.push({ kind: 'log', text: clip(line) });
      logged += 1;
    }
  }
  return events;
}

function claudeTool(block: Record<string, unknown>, ctx: ParseCtx): EngineEvent[] {
  const name = str(block.name);
  const input = isRecord(block.input) ? block.input : {};
  if (WRITE_TOOLS.has(name)) {
    const target = str(input.file_path) || str(input.notebook_path);
    const note = notePath(target, ctx);
    const events: EngineEvent[] = [{ kind: 'log', text: clip(`${name === 'Write' ? 'Writing' : 'Editing'} ${target}`) }];
    if (note) events.push({ kind: 'file', path: note });
    return events;
  }
  if (name === 'Bash') return [{ kind: 'log', text: clip(`Running: ${str(input.command)}`) }];
  if (name === 'Read') return [{ kind: 'log', text: clip(`Reading ${str(input.file_path)}`) }];
  return name ? [{ kind: 'log', text: clip(`Tool: ${name}`) }] : [];
}

export function parseClaudeLine(line: string, ctx: ParseCtx): LineResult {
  const trimmed = line.trim();
  if (!trimmed) return NONE;
  const obj = parseJson(trimmed);
  if (!obj) return { events: [{ kind: 'log', text: clip(trimmed) }] };
  const type = str(obj.type);
  if (type === 'result') {
    return obj.is_error === true ? { events: [], error: str(obj.result) || 'Claude Code reported an error.' } : NONE;
  }
  if (type === 'system') {
    return str(obj.subtype) === 'init' ? { events: [{ kind: 'phase', label: 'Claude Code started' }] } : NONE;
  }
  if (type !== 'assistant') return NONE;
  const message = isRecord(obj.message) ? obj.message : {};
  const content = Array.isArray(message.content) ? (message.content as unknown[]) : [];
  const events = content.flatMap((b): EngineEvent[] => {
    if (!isRecord(b)) return [];
    if (b.type === 'text') return textEvents(str(b.text));
    return b.type === 'tool_use' ? claudeTool(b, ctx) : [];
  });
  return { events };
}

export function parseCodexLine(line: string, ctx: ParseCtx): LineResult {
  const trimmed = line.trim();
  if (!trimmed) return NONE;
  const obj = parseJson(trimmed);
  if (!obj) return { events: [{ kind: 'log', text: clip(trimmed) }] };
  const type = str(obj.type);
  if (type === 'thread.started') return { events: [{ kind: 'phase', label: 'Codex started' }] };
  if (type === 'turn.failed') {
    const err = isRecord(obj.error) ? str(obj.error.message) : '';
    return { events: [], error: err || 'Codex reported an error.' };
  }
  if (type === 'error') return { events: [], softError: str(obj.message) || 'Codex reported an error.' };
  if (type === 'turn.completed') return { events: [], completed: true };
  if (!type.startsWith('item.') || !isRecord(obj.item)) return NONE;
  const item = obj.item;
  const kind = str(item.type);
  if (kind === 'agent_message' && type === 'item.completed') return { events: textEvents(str(item.text)) };
  if (kind === 'command_execution' && type === 'item.started') {
    return { events: [{ kind: 'log', text: clip(`Running: ${str(item.command)}`) }] };
  }
  if (kind === 'file_change' && type === 'item.completed') {
    const changes = Array.isArray(item.changes) ? (item.changes as unknown[]) : [];
    const events = changes.flatMap((c): EngineEvent[] => {
      const note = isRecord(c) ? notePath(str(c.path), ctx) : null;
      return note ? [{ kind: 'file', path: note }] : [];
    });
    return { events };
  }
  return NONE;
}
