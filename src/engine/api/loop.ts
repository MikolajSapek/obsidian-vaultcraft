// The agent loop: ask the model, run its tool calls against the vault, repeat until `done`.
import type { SkillFiles } from '../skill-unpack';
import type { EngineEvent, EngineJob, EngineResult } from '../types';
import { compactHistory } from './compact';
import { AbortedError, explainHttpError, sendWithRetry } from './http';
import { redactSecrets } from '../redact';
import { saidText } from '../../prose';
import { approxTokens, buildSystemPrompt, buildUserMessage } from './prompt';
import { extractSources, renderSources } from './sources';
import { executeTool, TOOLS, type ToolEnv } from './tools';
import { ApiError, type ApiDeps, type ChatMessage, type ModelTurn, type ProviderAdapter, type ToolResult } from './types';

export interface Limits {
  /** Model requests per run. */
  readonly maxIterations: number;
  /** Input plus output tokens summed over all requests. */
  readonly tokenBudget: number;
  /** Output cap per request. */
  readonly maxTokens: number;
  /** Times to prod a model that stops without calling done. */
  readonly maxNudges: number;
  /** Recent assistant turns kept whole when compacting client-side. */
  readonly keepRecent: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxIterations: 250,
  tokenBudget: 2_000_000,
  maxTokens: 16_000,
  maxNudges: 2,
  keepRecent: 4,
};

export interface AgentArgs {
  readonly adapter: ProviderAdapter;
  readonly apiKey: string | null;
  readonly skill: SkillFiles;
  readonly job: EngineJob;
  readonly deps: ApiDeps;
  readonly onEvent: (e: EngineEvent) => void;
  readonly signal: AbortSignal;
  readonly limits?: Partial<Limits>;
}

const PHASE = /phase\s+(\d+)\s*(?:\/|of)\s*(\d+)\s*·?\s*([^\n─]*)/i;
const NUDGE = 'Continue until every phase is finished. If the vault is complete and checked, call done now with a short report.';
const CUT_OFF = 'Error: your reply was cut off before this call finished, so it was not run. Send a smaller note, or split it.';

const redact = (text: string, key: string | null): string => redactSecrets(text, key);

function firstLine(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? '';
  return line.length > 200 ? `${line.slice(0, 199)}...` : line;
}

class Run {
  readonly written = new Set<string>();
  private readonly messages: ChatMessage[] = [];
  private adapter: ProviderAdapter;
  private tokens = 0;
  private phase = 'Working';
  private nudges = 0;
  private readonly limits: Limits;

  constructor(private readonly a: AgentArgs) {
    this.adapter = a.adapter;
    this.limits = { ...DEFAULT_LIMITS, ...a.limits };
  }

  /** Notes written, not counting the engine's own progress file. */
  get notes(): number {
    return [...this.written].filter((p) => !p.endsWith('/_progress.md') && p !== '_progress.md').length;
  }
  private lastText = '';
  private noNotes(): EngineResult {
    const said = this.lastText ? ` Its last message: "${this.lastText.length > 300 ? `${this.lastText.slice(0, 300)}...` : this.lastText}"` : '';
    return this.fail(`The model finished without writing any notes.${said}`);
  }
  private fail(error: string): EngineResult {
    return { ok: false, cancelled: false, filesWritten: this.notes, error: redact(error, this.a.apiKey) };
  }
  private cancelled(): EngineResult {
    return { ok: false, cancelled: true, filesWritten: this.notes };
  }
  private log(text: string): void { this.a.onEvent({ kind: 'log', text }); }

  async start(): Promise<EngineResult> {
    const { a } = this;
    a.onEvent({ kind: 'phase', label: 'Reading sources' });
    const docs = await extractSources(a.job.sources, a.deps, (l) => this.log(l), {}, a.signal);
    if (docs.length === 0) return this.fail('No readable sources. Add .md, .txt or .pdf files and try again.');
    const sys = buildSystemPrompt(a.skill);
    const rendered = renderSources(docs);
    const user = buildUserMessage(a.job, rendered.text);
    this.log(`Prompt: about ${sys.approxTokens} tokens of instructions and ${approxTokens(user)} tokens of sources.`);
    if (rendered.omitted.length > 0) this.log(`${rendered.omitted.length} source(s) did not fit; the model reads them with read_file.`);
    this.messages.push({ role: 'user', text: user });
    const env: ToolEnv = {
      job: a.job, skill: a.skill, vault: a.deps.vault, written: this.written, emit: a.onEvent,
      docs: new Map(docs.map((d) => [d.path, d.text])),
    };
    return this.loop(sys.text, env);
  }

  private async loop(system: string, env: ToolEnv): Promise<EngineResult> {
    const { a, limits } = this;
    for (let step = 1; step <= limits.maxIterations; step++) {
      if (a.signal.aborted) return this.cancelled();
      a.onEvent({ kind: 'phase', label: `${this.phase} (step ${step})` });
      const turn = await this.ask(system);
      if (turn === 'retry') { step--; continue; }
      this.tokens += turn.inputTokens + turn.outputTokens;
      this.messages.push({ role: 'assistant', text: turn.text, calls: turn.calls, raw: turn.raw });
      this.noteText(turn.text);
      if (this.tokens > limits.tokenBudget) {
        return this.fail(`Stopped at the token budget (${limits.tokenBudget.toLocaleString('en-US')} tokens). Notes written so far are kept.`);
      }
      if (turn.stop === 'refusal') return this.fail('The model declined this request (refusal). Try another model or different materials.');
      const next = await this.step(turn, env);
      if (next) return next;
    }
    return this.fail(`Stopped after ${limits.maxIterations} steps. Notes written so far are kept.`);
  }

  /** Returns a final result, or null to keep looping. */
  private async step(turn: ModelTurn, env: ToolEnv): Promise<EngineResult | null> {
    if (turn.calls.length === 0) return this.noCalls(turn);
    if (turn.stop === 'max_tokens') {
      this.messages.push({ role: 'tool', results: turn.calls.map((c) => ({ id: c.id, name: c.name, content: CUT_OFF, isError: true })) });
      return null;
    }
    const results: ToolResult[] = [];
    let summary: string | undefined;
    for (const call of turn.calls) {
      if (this.a.signal.aborted) return this.cancelled();
      if (call.name === 'read_file' || call.name === 'list_dir') this.log(`${call.name} ${typeof call.input.path === 'string' ? call.input.path : ''}`);
      const out = await executeTool(call, env);
      results.push(out.result);
      if (out.done !== undefined) summary = out.done;
    }
    this.messages.push({ role: 'tool', results });
    if (summary === undefined) return null;
    this.log(summary);
    if (this.notes === 0) return this.noNotes();
    return { ok: true, cancelled: false, filesWritten: this.notes };
  }

  private noCalls(turn: ModelTurn): EngineResult | null {
    if (turn.stop === 'max_tokens') {
      this.messages.push({ role: 'user', text: 'Your last reply was cut off. Continue with smaller steps.' });
      return null;
    }
    if (this.nudges < this.limits.maxNudges) {
      this.nudges++;
      this.messages.push({ role: 'user', text: NUDGE });
      return null;
    }
    if (this.notes > 0) return { ok: true, cancelled: false, filesWritten: this.notes };
    return this.noNotes();
  }

  private noteText(text: string): void {
    if (text.trim() !== '') this.lastText = text.trim().replace(/\s+/g, ' ');
    const m = PHASE.exec(text);
    if (m) {
      this.phase = `Phase ${m[1] ?? ''} of ${m[2] ?? ''}${m[3]?.trim() ? `: ${m[3].trim()}` : ''}`;
      this.a.onEvent({ kind: 'phase', label: this.phase });
    }
    const said = redact(saidText(text), this.a.apiKey);
    if (said) this.a.onEvent({ kind: 'say', text: said });
    const line = firstLine(text);
    if (line) this.log(line);
  }

  /** One request with retries. Returns 'retry' after switching to a simpler adapter. */
  private async ask(system: string): Promise<ModelTurn | 'retry'> {
    const { a } = this;
    const history = this.adapter.clientCompaction ? compactHistory(this.messages, this.limits.keepRecent) : this.messages;
    const req = this.adapter.buildRequest({ apiKey: a.apiKey, system, messages: history, tools: TOOLS, maxTokens: this.limits.maxTokens });
    const res = await sendWithRetry(a.deps.http, req, { sleep: a.deps.sleep, signal: a.signal });
    if (res.status >= 400) {
      const simpler = res.status === 400 && /context.management|anthropic-beta/i.test(res.text) ? this.adapter.degrade?.() ?? null : null;
      if (simpler) { this.adapter = simpler; return 'retry'; }
      throw explainHttpError(res.status, this.adapter.errorDetail(res.status, res.text), a.apiKey);
    }
    let body: unknown;
    try { body = JSON.parse(res.text); } catch { throw new ApiError('The provider sent a reply that is not JSON. Check the base URL.', 'other'); }
    return this.adapter.parseResponse(body);
  }
}

export async function runAgent(args: AgentArgs): Promise<EngineResult> {
  const run = new Run(args);
  if (args.signal.aborted) return { ok: false, cancelled: true, filesWritten: 0 };
  try {
    return await run.start();
  } catch (e: unknown) {
    const filesWritten = run.notes;
    if (e instanceof AbortedError || args.signal.aborted) return { ok: false, cancelled: true, filesWritten };
    const message = e instanceof Error ? e.message : 'The API run failed.';
    return { ok: false, cancelled: false, filesWritten, error: redact(message, args.apiKey) };
  }
}
