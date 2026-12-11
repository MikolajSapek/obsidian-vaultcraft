import { describe, expect, it } from 'vitest';
import { createAnthropicAdapter } from '../src/engine/api/anthropic';
import { createOpenAiAdapter } from '../src/engine/api/openai-compatible';
import type { ChatMessage, ToolSpec } from '../src/engine/api/types';

type Json = Record<string, unknown>;
/** Walk a parsed JSON value by keys and indexes. */
const at = (v: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((cur, k) => (typeof cur === 'object' && cur !== null ? (cur as Json)[k] : undefined), v);
const parse = (body: string | undefined): Json => JSON.parse(body ?? '{}') as Json;

const tools: ToolSpec[] = [{ name: 'read_file', description: 'Read.', schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }];
const history: ChatMessage[] = [
  { role: 'user', text: 'go' },
  { role: 'assistant', text: 'ok', calls: [{ id: 't1', name: 'read_file', input: { path: 'a.md' } }] },
  { role: 'tool', results: [{ id: 't1', name: 'read_file', content: 'hello', isError: false }] },
];

describe('anthropic adapter', () => {
  const a = createAnthropicAdapter({ baseUrl: 'https://api.anthropic.com', model: 'claude-opus-5-5', contextManagement: true });
  const req = a.buildRequest({ apiKey: 'sk-ant-x', system: 'SYS', messages: history, tools, maxTokens: 16000 });
  const body = parse(req.body);

  it('posts to /v1/messages with key and version headers', () => {
    expect(req.url).toBe('https://api.anthropic.com/v1/messages');
    expect(req.method).toBe('POST');
    expect(req.headers['x-api-key']).toBe('sk-ant-x');
    expect(req.headers['anthropic-version']).toBe('2026-10-21');
    expect(req.headers['content-type']).toBe('application/json');
  });
  it('sends model, max_tokens, system, tools, and no sampling or forced tool choice', () => {
    expect(body.model).toBe('claude-opus-5-5');
    expect(body.max_tokens).toBe(16000);
    expect(body.system).toBe('SYS');
    expect(body.tools).toEqual([{ name: 'read_file', description: 'Read.', input_schema: tools[0]?.schema }]);
    for (const k of ['temperature', 'top_p', 'top_k', 'tool_choice', 'thinking']) expect(body).not.toHaveProperty(k);
  });
  it('maps the history to tool_use and tool_result blocks', () => {
    expect(at(body, 'messages', 0)).toEqual({ role: 'user', content: 'go' });
    expect(at(body, 'messages', 1, 'content')).toEqual([
      { type: 'text', text: 'ok' },
      { type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'a.md' } },
    ]);
    expect(at(body, 'messages', 2)).toEqual({
      role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'hello', is_error: false }],
    });
  });
  it('replays the raw assistant content unchanged when present (thinking blocks)', () => {
    const raw = [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'a.md' } }];
    const r = a.buildRequest({ apiKey: 'k', system: 's', tools, maxTokens: 10, messages: [history[0]!, { role: 'assistant', text: '', calls: [], raw }, history[2]!] });
    expect(at(parse(r.body), 'messages', 1, 'content')).toEqual(raw);
  });
  it('enables server-side clearing of old tool use, and can degrade without it', () => {
    expect(req.headers['anthropic-beta']).toContain('context-management-2025-06-27');
    expect(at(body, 'context_management', 'edits', 0)).toMatchObject({ type: 'clear_tool_uses_20250919', clear_tool_inputs: true });
    const plain = a.degrade?.();
    const r = plain?.buildRequest({ apiKey: 'k', system: 's', messages: history, tools, maxTokens: 10 });
    expect(r?.headers['anthropic-beta']).toBeUndefined();
    expect(parse(r?.body)).not.toHaveProperty('context_management');
    expect(plain?.degrade?.()).toBeNull();
  });
  it('parses text and tool calls', () => {
    const t = a.parseResponse({
      stop_reason: 'tool_use',
      content: [{ type: 'text', text: 'Phase 2/9' }, { type: 'tool_use', id: 'x', name: 'write_file', input: { path: 'p', content: 'c' } }],
      usage: { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 1, output_tokens: 7 },
    });
    expect(t).toMatchObject({ text: 'Phase 2/9', stop: 'tool_use', inputTokens: 16, outputTokens: 7 });
    expect(t.calls).toEqual([{ id: 'x', name: 'write_file', input: { path: 'p', content: 'c' } }]);
    expect(Array.isArray(t.raw)).toBe(true);
  });
  it('maps stop reasons', () => {
    const stop = (r: string) => a.parseResponse({ stop_reason: r, content: [], usage: {} }).stop;
    expect(stop('end_turn')).toBe('end');
    expect(stop('max_tokens')).toBe('max_tokens');
    expect(stop('refusal')).toBe('refusal');
    expect(stop('pause_turn')).toBe('other');
  });
  it('throws a readable error on a malformed body', () => {
    expect(() => a.parseResponse({ nope: true })).toThrow(/unexpected/i);
  });
  it('extracts the error message from an error body', () => {
    expect(a.errorDetail(400, JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'bad model' } }))).toBe('bad model');
    expect(a.errorDetail(500, 'plain text')).toBe('plain text');
  });
  it('rejects a bad base URL at build time', () => {
    expect(() => createAnthropicAdapter({ baseUrl: 'http://evil.com', model: 'm', contextManagement: false })).toThrow();
  });
});

describe('openai-compatible adapter', () => {
  const a = createOpenAiAdapter({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-x', maxTokensField: 'max_completion_tokens' });
  const req = a.buildRequest({ apiKey: 'sk-o', system: 'SYS', messages: history, tools, maxTokens: 8000 });
  const body = parse(req.body);

  it('posts to /chat/completions with a bearer token', () => {
    expect(req.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(req.headers.authorization).toBe('Bearer sk-o');
  });
  it('uses the configured token field and function tools', () => {
    expect(body.max_completion_tokens).toBe(8000);
    expect(body).not.toHaveProperty('max_tokens');
    expect(body.tools).toEqual([{ type: 'function', function: { name: 'read_file', description: 'Read.', parameters: tools[0]?.schema } }]);
  });
  it('maps history to system, tool_calls and tool messages', () => {
    expect(at(body, 'messages', 0)).toEqual({ role: 'system', content: 'SYS' });
    expect(at(body, 'messages', 2)).toEqual({
      role: 'assistant', content: 'ok',
      tool_calls: [{ id: 't1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.md"}' } }],
    });
    expect(at(body, 'messages', 3)).toEqual({ role: 'tool', tool_call_id: 't1', content: 'hello' });
  });
  it('omits the Authorization header when there is no key (local servers)', () => {
    const r = createOpenAiAdapter({ baseUrl: 'http://localhost:11434/v1', model: 'm', maxTokensField: 'max_tokens' })
      .buildRequest({ apiKey: null, system: 's', messages: history, tools, maxTokens: 10 });
    expect(r.headers).not.toHaveProperty('authorization');
    expect(parse(r.body)).toHaveProperty('max_tokens', 10);
  });
  it('parses tool calls with JSON arguments', () => {
    const t = a.parseResponse({
      choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'done', arguments: '{"summary":"ok"}' } }] } }],
      usage: { prompt_tokens: 20, completion_tokens: 4 },
    });
    expect(t).toMatchObject({ text: '', stop: 'tool_use', inputTokens: 20, outputTokens: 4 });
    expect(t.calls).toEqual([{ id: 'c1', name: 'done', input: { summary: 'ok' } }]);
  });
  it('flags unparsable arguments instead of throwing', () => {
    const t = a.parseResponse({
      choices: [{ finish_reason: 'tool_calls', message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'write_file', arguments: '{"path": "a' } }] } }],
    });
    expect(t.calls[0]?.badInput).toMatch(/json/i);
  });
  it('treats stop with tool calls as tool_use and length as max_tokens', () => {
    const call = { id: 'c', type: 'function', function: { name: 'done', arguments: '{}' } };
    expect(a.parseResponse({ choices: [{ finish_reason: 'stop', message: { content: '', tool_calls: [call] } }] }).stop).toBe('tool_use');
    expect(a.parseResponse({ choices: [{ finish_reason: 'length', message: { content: 'x' } }] }).stop).toBe('max_tokens');
    expect(a.parseResponse({ choices: [{ finish_reason: 'stop', message: { content: 'x' } }] }).stop).toBe('end');
  });
  it('throws on a malformed body and reads error messages', () => {
    expect(() => a.parseResponse({ choices: [] })).toThrow(/unexpected/i);
    expect(a.errorDetail(401, JSON.stringify({ error: { message: 'Incorrect API key' } }))).toBe('Incorrect API key');
  });
  it('requests client-side history compaction', () => {
    expect(a.clientCompaction).toBe(true);
    expect(createAnthropicAdapter({ baseUrl: 'https://api.anthropic.com', model: 'm', contextManagement: true }).clientCompaction).toBe(false);
  });
});
