// Anthropic Messages API over plain HTTP (no SDK).
import { errorDetailFromBody } from './http';
import { validateBaseUrl } from './config';
import {
  ApiError, asNumber, asString, isRecord, type ChatMessage, type ModelTurn, type ProviderAdapter, type StopKind, type ToolCall,
} from './types';

export const ANTHROPIC_VERSION = '2026-10-21';
const CONTEXT_BETA = 'context-management-2025-06-27';

export interface AnthropicConfig {
  readonly baseUrl: string;
  readonly model: string;
  /** Ask the server to clear old tool inputs and results as the context grows. */
  readonly contextManagement: boolean;
}

function toWire(m: ChatMessage): Record<string, unknown> {
  if (m.role === 'user') return { role: 'user', content: m.text };
  if (m.role === 'assistant') {
    if (m.raw !== undefined) return { role: 'assistant', content: m.raw };
    const blocks: Record<string, unknown>[] = [
      ...(m.text ? [{ type: 'text', text: m.text }] : []),
      ...m.calls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.input })),
    ];
    return { role: 'assistant', content: blocks };
  }
  return {
    role: 'user',
    content: m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, is_error: r.isError })),
  };
}

const STOPS: Readonly<Record<string, StopKind>> = {
  tool_use: 'tool_use', end_turn: 'end', stop_sequence: 'end', max_tokens: 'max_tokens', refusal: 'refusal',
};

export function createAnthropicAdapter(cfg: AnthropicConfig): ProviderAdapter {
  const checked = validateBaseUrl(cfg.baseUrl, 'anthropic');
  if (!checked.ok) throw new ApiError(checked.error, 'bad-request');
  const url = `${checked.url}/v1/messages`;
  return {
    clientCompaction: false,
    buildRequest({ apiKey, system, messages, tools, maxTokens }) {
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        'anthropic-version': ANTHROPIC_VERSION,
        ...(apiKey ? { 'x-api-key': apiKey } : {}),
        ...(cfg.contextManagement ? { 'anthropic-beta': CONTEXT_BETA } : {}),
      };
      const body = {
        model: cfg.model,
        max_tokens: maxTokens,
        system,
        messages: messages.map(toWire),
        ...(tools.length > 0 ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema })) } : {}),
        ...(cfg.contextManagement ? { context_management: { edits: [{ type: 'clear_tool_uses_20250919', clear_tool_inputs: true }] } } : {}),
      };
      return { url, method: 'POST', headers, body: JSON.stringify(body) };
    },
    parseResponse(body): ModelTurn {
      if (!isRecord(body) || !Array.isArray(body.content)) throw new ApiError('Unexpected response from Anthropic: no content.', 'other');
      const blocks: unknown[] = body.content;
      const text = blocks.map((b) => (isRecord(b) && b.type === 'text' ? asString(b.text) : '')).join('');
      const calls: ToolCall[] = [];
      for (const b of blocks) {
        if (!isRecord(b) || b.type !== 'tool_use') continue;
        calls.push({ id: asString(b.id), name: asString(b.name), input: isRecord(b.input) ? b.input : {} });
      }
      const usage = isRecord(body.usage) ? body.usage : {};
      return {
        text,
        calls,
        stop: STOPS[asString(body.stop_reason)] ?? 'other',
        inputTokens: asNumber(usage.input_tokens) + asNumber(usage.cache_read_input_tokens) + asNumber(usage.cache_creation_input_tokens),
        outputTokens: asNumber(usage.output_tokens),
        raw: blocks,
      };
    },
    errorDetail: (_status, text) => errorDetailFromBody(text),
    degrade: () => (cfg.contextManagement ? createAnthropicAdapter({ ...cfg, contextManagement: false }) : null),
  };
}
