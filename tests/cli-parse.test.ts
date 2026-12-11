import { describe, expect, it } from 'vitest';
import { parseClaudeLine, parseCodexLine, type ParseCtx } from '../src/engine/cli-parse';

const ctx: ParseCtx = { outputAbs: '/v/Vaults/NLP', outputFolder: 'Vaults/NLP' };
const j = (o: unknown): string => JSON.stringify(o);
const tool = (name: string, input: unknown): string =>
  j({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });

describe('parseClaudeLine', () => {
  it('maps a Write inside the output folder to a file event', () => {
    const r = parseClaudeLine(tool('Write', { file_path: '/v/Vaults/NLP/Concepts/Bayes.md', content: 'x' }), ctx);
    expect(r.events).toContainEqual({ kind: 'file', path: 'Vaults/NLP/Concepts/Bayes.md' });
  });
  it('maps Edit and resolves relative paths against the output dir', () => {
    const r = parseClaudeLine(tool('Edit', { file_path: 'Index.md' }), ctx);
    expect(r.events).toContainEqual({ kind: 'file', path: 'Vaults/NLP/Index.md' });
  });
  it('ignores writes outside the output folder, hidden paths and non-notes', () => {
    for (const p of ['/v/Other/x.md', '/v/Vaults/NLP/.vaultcraft/tmp/a.md', '/v/Vaults/NLP/fig.png', '/v/Vaults/NLP-x/a.md', '/v/Vaults/NLP/../x.md']) {
      const r = parseClaudeLine(tool('Write', { file_path: p }), ctx);
      expect(r.events.some((e) => e.kind === 'file')).toBe(false);
    }
  });
  it('logs other tool calls', () => {
    const r = parseClaudeLine(tool('Bash', { command: 'pdftotext a.pdf -' }), ctx);
    expect(r.events).toEqual([{ kind: 'log', text: 'Running: pdftotext a.pdf -' }]);
  });
  it('turns a status footer into a phase event', () => {
    const line = j({ type: 'assistant', message: { content: [{ type: 'text', text: 'Done.\n─── vaultcraft · model: sonnet · phase 4/9 · 47 concept notes written ───' }] } });
    const r = parseClaudeLine(line, ctx);
    expect(r.events).toContainEqual({ kind: 'phase', label: 'Phase 4 of 9: 47 concept notes written' });
    expect(r.events).toContainEqual({ kind: 'log', text: 'Done.' });
  });
  it('flags an error result', () => {
    const r = parseClaudeLine(j({ type: 'result', is_error: true, result: 'Invalid API key. Please run /login' }), ctx);
    expect(r.error).toMatch(/login/i);
  });
  it('does not flag a clean result', () => {
    expect(parseClaudeLine(j({ type: 'result', is_error: false, result: 'ok' }), ctx).error).toBeUndefined();
  });
  it('tolerates garbage and empty lines', () => {
    for (const l of ['', '   ', 'not json', '{"type":', '[1,2]', 'null', '{"type":"assistant"}', '{"type":"assistant","message":{"content":"x"}}']) {
      expect(() => parseClaudeLine(l, ctx)).not.toThrow();
    }
    expect(parseClaudeLine('plain text line', ctx).events).toEqual([{ kind: 'log', text: 'plain text line' }]);
    expect(parseClaudeLine('', ctx).events).toEqual([]);
  });
  it('skips hook noise', () => {
    expect(parseClaudeLine(j({ type: 'system', subtype: 'hook_started' }), ctx).events).toEqual([]);
  });
});

describe('parseCodexLine', () => {
  it('maps file_change items', () => {
    const r = parseCodexLine(j({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: '/v/Vaults/NLP/A.md', kind: 'add' }] } }), ctx);
    expect(r.events).toContainEqual({ kind: 'file', path: 'Vaults/NLP/A.md' });
  });
  it('logs commands and agent messages', () => {
    const c = parseCodexLine(j({ type: 'item.started', item: { type: 'command_execution', command: '/bin/zsh -lc "ls"' } }), ctx);
    expect(c.events).toEqual([{ kind: 'log', text: 'Running: /bin/zsh -lc "ls"' }]);
    const m = parseCodexLine(j({ type: 'item.completed', item: { type: 'agent_message', text: 'Working on it' } }), ctx);
    expect(m.events).toEqual([{ kind: 'say', text: 'Working on it' }, { kind: 'log', text: 'Working on it' }]);
  });
  it('ignores config-warning error items but reports turn.failed', () => {
    expect(parseCodexLine(j({ type: 'item.completed', item: { type: 'error', message: 'deprecated' } }), ctx).error).toBeUndefined();
    expect(parseCodexLine(j({ type: 'turn.failed', error: { message: 'boom' } }), ctx).error).toBe('boom');
    expect(parseCodexLine(j({ type: 'error', message: 'bad' }), ctx).softError).toBe('bad');
  });
  it('tolerates garbage', () => {
    for (const l of ['', 'x', '{', '{"type":"item.completed"}', '{"type":"item.completed","item":5}']) {
      expect(() => parseCodexLine(l, ctx)).not.toThrow();
    }
  });
});

describe('parseCodexLine errors', () => {
  it('treats an error event as soft: the runner decides from turn.completed and the exit code', () => {
    const r = parseCodexLine(j({ type: 'error', message: 'Reconnecting... 1/5' }), ctx);
    expect(r.error).toBeUndefined();
    expect(r.softError).toBe('Reconnecting... 1/5');
  });
  it('keeps turn.failed fatal', () => {
    expect(parseCodexLine(j({ type: 'turn.failed', error: { message: 'boom' } }), ctx).error).toBe('boom');
  });
  it('flags turn.completed', () => {
    expect(parseCodexLine(j({ type: 'turn.completed', usage: {} }), ctx).completed).toBe(true);
  });
});

describe('say events', () => {
  it('emits the assistant prose of a Claude text block as one say event', () => {
    const line = j({ type: 'assistant', message: { content: [{ type: 'text', text: 'Light reactions are in two lectures.\nI will make one note each.' }] } });
    const r = parseClaudeLine(line, ctx);
    expect(r.events).toContainEqual({ kind: 'say', text: 'Light reactions are in two lectures. I will make one note each.' });
  });
  it('does not emit say for a tool call or a phase footer alone', () => {
    expect(parseClaudeLine(tool('Bash', { command: 'ls' }), ctx).events.some((e) => e.kind === 'say')).toBe(false);
    const footer = j({ type: 'assistant', message: { content: [{ type: 'text', text: '─── vaultcraft · phase 4/9 · x ───' }] } });
    expect(parseClaudeLine(footer, ctx).events.some((e) => e.kind === 'say')).toBe(false);
  });
  it('emits say for a completed Codex agent message', () => {
    const line = j({ type: 'item.completed', item: { type: 'agent_message', text: 'Reading the slides now.' } });
    expect(parseCodexLine(line, ctx).events).toContainEqual({ kind: 'say', text: 'Reading the slides now.' });
  });
});
