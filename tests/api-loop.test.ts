import { describe, expect, it } from 'vitest';
import { createAnthropicAdapter } from '../src/engine/api/anthropic';
import { runAgent, type AgentArgs } from '../src/engine/api/loop';
import { createOpenAiAdapter } from '../src/engine/api/openai-compatible';
import { sendWithRetry } from '../src/engine/api/http';
import type { HttpRequest, HttpResponse } from '../src/engine/api/types';
import type { EngineEvent } from '../src/engine/types';
import { FakeVault } from './helpers/fake-vault';

const OUT = 'Vaults/T';
type Reply = HttpResponse | Error | (() => HttpResponse | Promise<HttpResponse>);

const ok = (body: unknown, headers: Record<string, string> = {}): HttpResponse => ({ status: 200, text: JSON.stringify(body), headers });
const fail = (status: number, message: string, headers: Record<string, string> = {}): HttpResponse =>
  ({ status, text: JSON.stringify({ error: { message } }), headers });
const turn = (calls: { name: string; input: Record<string, unknown> }[], text = '', stop = 'tool_use') => ok({
  stop_reason: stop,
  content: [...(text ? [{ type: 'text', text }] : []), ...calls.map((c, i) => ({ type: 'tool_use', id: `tu${i}`, name: c.name, input: c.input }))],
  usage: { input_tokens: 100, output_tokens: 50 },
});
const write = (path: string, content = '# n') => ({ name: 'write_file', input: { path, content } });
const done = { name: 'done', input: { summary: 'ok' } };

function rig(replies: Reply[], over: Partial<AgentArgs> = {}) {
  const requests: HttpRequest[] = [];
  const queue = [...replies];
  const vault = new FakeVault({ 'In/a.md': 'source text' });
  const events: EngineEvent[] = [];
  const sleeps: number[] = [];
  const ac = new AbortController();
  const args: AgentArgs = {
    adapter: createAnthropicAdapter({ baseUrl: 'https://api.anthropic.com', model: 'claude-opus-5-5', contextManagement: false }),
    apiKey: 'sk-test',
    skill: { 'SKILL.md': 'skill', 'references/principles.md': 'p', 'references/operations.md': 'o' },
    job: { prompt: 'VAULTCRAFT_HANDOFF', vaultRoot: '/v', outputFolder: OUT, sources: ['In/a.md'], skillDir: '/s' },
    deps: {
      http: async (req) => {
        requests.push(req);
        const next = queue.shift();
        if (next === undefined) throw new Error('no scripted reply left');
        if (next instanceof Error) throw next;
        return typeof next === 'function' ? next() : next;
      },
      sleep: (ms) => { sleeps.push(ms); return Promise.resolve(); },
      vault,
      pdfPages: () => Promise.resolve([]),
    },
    onEvent: (e) => events.push(e),
    signal: ac.signal,
    ...over,
  };
  return { args, requests, vault, events, sleeps, ac };
}

describe('runAgent', () => {
  it('runs tool calls, writes notes inside the output folder, and finishes on done', async () => {
    const r = rig([
      turn([write(`${OUT}/A.md`), write(`${OUT}/Concepts/B.md`)], 'Phase 2/9 · extraction'),
      turn([done]),
    ]);
    const res = await runAgent(r.args);
    expect(res).toEqual({ ok: true, cancelled: false, filesWritten: 2 });
    expect([...r.vault.text.keys()].filter((p) => p.startsWith(OUT))).toEqual([`${OUT}/A.md`, `${OUT}/Concepts/B.md`]);
    expect(r.events.filter((e) => e.kind === 'file')).toHaveLength(2);
    expect(r.events.some((e) => e.kind === 'phase' && /Phase 2/.test(e.label))).toBe(true);
  });
  it('sends the skill system prompt and the sources in the first request', async () => {
    const r = rig([turn([done], '', 'tool_use')]);
    await runAgent(r.args);
    const body = JSON.parse(r.requests[0]?.body ?? '') as { system: string; messages: { content: string }[]; tools: { name: string }[] };
    expect(body.system).toContain('skill');
    expect(body.messages[0]?.content).toContain('VAULTCRAFT_HANDOFF');
    expect(body.messages[0]?.content).toContain('source text');
    expect(body.tools.map((t) => t.name).sort()).toEqual(['done', 'list_dir', 'read_file', 'write_file']);
  });
  it('rejects escapes, tells the model, and still ends cleanly', async () => {
    const r = rig([
      turn([write(`${OUT}/../Evil.md`), write('.obsidian/x.json', '{}'), write('/abs.md'), write(`${OUT}/ok.md`)]),
      turn([done]),
    ]);
    const res = await runAgent(r.args);
    expect(res.filesWritten).toBe(1);
    expect(r.vault.writes).toEqual([`${OUT}/ok.md`]);
    const second = JSON.parse(r.requests[1]?.body ?? '') as { messages: { content: { is_error?: boolean }[] }[] };
    const results = second.messages.at(-1)?.content ?? [];
    expect(results.map((c) => c.is_error)).toEqual([true, true, true, false]);
  });
  it('fails when the model finishes without writing anything', async () => {
    const res = await runAgent(rig([turn([done])]).args);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/without writing any notes/i);
  });
  it('fails with the CLI wording and the last model text when done follows no notes', async () => {
    const res = await runAgent(rig([turn([done], `Nothing to build.\n${'x'.repeat(400)}`)]).args);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/finished without writing any notes/i);
    expect(res.error).toContain('Nothing to build.');
    expect(res.error?.length ?? 0).toBeLessThan(400);
  });
  it('does not count _progress.md as a note', async () => {
    const res = await runAgent(rig([turn([write(`${OUT}/_progress.md`)]), turn([done])]).args);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/finished without writing any notes/i);
  });
  it('counts real notes next to _progress.md', async () => {
    const res = await runAgent(rig([turn([write(`${OUT}/_progress.md`), write(`${OUT}/A.md`)]), turn([done])]).args);
    expect(res).toMatchObject({ ok: true, filesWritten: 1 });
  });
  it('nudges a model that stops without calling done, then gives up', async () => {
    const r = rig([turn([write(`${OUT}/A.md`)]), turn([], 'All done!', 'end_turn'), turn([], 'really', 'end_turn'), turn([], 'yes', 'end_turn')]);
    const res = await runAgent(r.args);
    expect(res.ok).toBe(true);
    expect(res.filesWritten).toBe(1);
    expect(r.requests.length).toBeLessThanOrEqual(4);
  });
  it('stops before the next request when aborted and reports cancelled', async () => {
    const r = rig([() => { r.ac.abort(); return turn([write(`${OUT}/A.md`)]); }, turn([done])]);
    const res = await runAgent(r.args);
    expect(res).toMatchObject({ ok: false, cancelled: true });
    expect(r.requests).toHaveLength(1);
    expect(r.vault.writes).toEqual([]);
  });
  it('does not call the API at all when already aborted', async () => {
    const r = rig([turn([done])]);
    r.ac.abort();
    const res = await runAgent(r.args);
    expect(res.cancelled).toBe(true);
    expect(r.requests).toHaveLength(0);
  });
  it('stops after an abort that arrives between tool calls', async () => {
    const r = rig([turn([write(`${OUT}/A.md`), write(`${OUT}/B.md`)])]);
    const orig = r.vault.write.bind(r.vault);
    r.vault.write = async (p, c) => { await orig(p, c); r.ac.abort(); };
    const res = await runAgent(r.args);
    expect(res.cancelled).toBe(true);
    expect(r.vault.writes).toEqual([`${OUT}/A.md`]);
  });
  it('turns a 401 into a clear key message without retrying', async () => {
    const r = rig([fail(401, 'invalid x-api-key')]);
    const res = await runAgent(r.args);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/api key.*(rejected|invalid)/i);
    expect(res.error).not.toContain('sk-test');
    expect(r.requests).toHaveLength(1);
  });
  it('explains 403, 400 and network failures', async () => {
    expect((await runAgent(rig([fail(403, 'forbidden')]).args)).error).toMatch(/403/);
    expect((await runAgent(rig([fail(400, 'model: not found')]).args)).error).toMatch(/400.*model: not found/);
    const net = await runAgent(rig([new Error('ENOTFOUND'), new Error('ENOTFOUND'), new Error('ENOTFOUND')]).args);
    expect(net.error).toMatch(/could not reach/i);
  });
  it('retries 429 and 5xx with backoff, at most twice, honouring retry-after', async () => {
    const r = rig([fail(429, 'slow down', { 'retry-after': '3' }), fail(529, 'overloaded'), turn([write(`${OUT}/A.md`), done])]);
    const res = await runAgent(r.args);
    expect(res.ok).toBe(true);
    expect(r.requests).toHaveLength(3);
    expect(r.sleeps[0]).toBe(3000);
    expect(r.sleeps).toHaveLength(2);
    const r2 = rig([fail(429, 'a'), fail(429, 'b'), fail(429, 'c'), turn([done])]);
    const res2 = await runAgent(r2.args);
    expect(res2.ok).toBe(false);
    expect(res2.error).toMatch(/rate limit/i);
    expect(r2.requests).toHaveLength(3);
  });
  it('stops at the token budget and keeps the notes', async () => {
    const r = rig([turn([write(`${OUT}/A.md`)]), turn([write(`${OUT}/B.md`)]), turn([done])], { limits: { tokenBudget: 200 } });
    const res = await runAgent(r.args);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/token budget/i);
    expect(res.filesWritten).toBeGreaterThan(0);
    expect(r.requests.length).toBeLessThan(3);
  });
  it('stops at the iteration cap', async () => {
    const replies = Array.from({ length: 10 }, (_, i) => turn([write(`${OUT}/N${i}.md`)]));
    const res = await runAgent(rig(replies, { limits: { maxIterations: 3 } }).args);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/3 steps/);
    expect(res.filesWritten).toBe(3);
  });
  it('does not execute tool calls from a response cut off at max_tokens', async () => {
    const r = rig([turn([write(`${OUT}/Cut.md`, 'half')], '', 'max_tokens'), turn([write(`${OUT}/A.md`), done])]);
    const res = await runAgent(r.args);
    expect(r.vault.text.has(`${OUT}/Cut.md`)).toBe(false);
    expect(res.ok).toBe(true);
  });
  it('reports a refusal clearly', async () => {
    const res = await runAgent(rig([turn([], '', 'refusal')]).args);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/declined|refus/i);
  });
  it('retries once without context management when the provider rejects it', async () => {
    const adapter = createAnthropicAdapter({ baseUrl: 'https://api.anthropic.com', model: 'm', contextManagement: true });
    const r = rig([fail(400, 'unknown field context_management'), turn([write(`${OUT}/A.md`), done])], { adapter });
    const res = await runAgent(r.args);
    expect(res.ok).toBe(true);
    expect(r.requests[0]?.body).toContain('context_management');
    expect(r.requests[1]?.body).not.toContain('context_management');
  });
  it('works with the OpenAI-compatible adapter and compacts old write_file bodies', async () => {
    const big = 'z'.repeat(5000);
    const oa = (calls: { name: string; input: Record<string, unknown> }[]) => ok({
      choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: calls.map((c, i) => ({ id: `c${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })) } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
    const replies = [...Array.from({ length: 10 }, (_, i) => oa([write(`${OUT}/N${i}.md`, big)])), oa([done])];
    const r = rig(replies, { adapter: createOpenAiAdapter({ baseUrl: 'https://api.openai.com/v1', model: 'm', maxTokensField: 'max_completion_tokens' }) });
    const res = await runAgent(r.args);
    expect(res.ok).toBe(true);
    expect(res.filesWritten).toBe(10);
    const last = r.requests.at(-1)?.body ?? '';
    expect(last.split('z'.repeat(5000)).length - 1).toBeLessThanOrEqual(4);
    expect(last).toContain(`${OUT}/N0.md`);
  });
});

describe('sendWithRetry', () => {
  it('returns non-retryable errors immediately', async () => {
    let n = 0;
    const res = await sendWithRetry(() => { n++; return Promise.resolve({ status: 404, text: '', headers: {} }); }, { url: 'u', method: 'POST', headers: {} }, { sleep: () => Promise.resolve(), signal: new AbortController().signal });
    expect(res.status).toBe(404);
    expect(n).toBe(1);
  });

  it('emits the assistant prose as a say event', async () => {
    const r = rig([turn([write(`${OUT}/A.md`)], 'I will start with the lecture notes.'), turn([done])]);
    await runAgent(r.args);
    expect(r.events).toContainEqual({ kind: 'say', text: 'I will start with the lecture notes.' });
  });
});
