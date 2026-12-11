// OpenAI-style chat completions with function tools (OpenAI, OpenRouter, Ollama, other compatible servers).
import { validateBaseUrl } from './config';
import { errorDetailFromBody } from './http';
import {
  ApiError, asNumber, asString, isRecord, type ChatMessage, type ModelTurn, type ProviderAdapter, type StopKind, type ToolCall,
} from './types';

export interface OpenAiConfig {
  readonly baseUrl: string;
  readonly model: string;
  readonly maxTokensField: 'max_tokens' | 'max_completion_tokens';
}

function toWire(m: ChatMessage): Record<string, unknown>[] {
  if (m.role === 'user') return [{ role: 'user', content: m.text }];
  if (m.role === 'assistant') {
    return [{
      role: 'assistant',
      content: m.text === '' && m.calls.length > 0 ? null : m.text,
      ...(m.calls.length > 0
        ? { tool_calls: m.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })) }
        : {}),
    }];
  }
  return m.results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: r.content }));
}

function parseCall(raw: unknown): ToolCall | null {
  if (!isRecord(raw) || !isRecord(raw.function)) return null;
  const id = asString(raw.id);
  const name = asString(raw.function.name);
  const args = raw.function.arguments;
  if (typeof args !== 'string') return { id, name, input: isRecord(args) ? args : {} };
  try {
    const parsed: unknown = args.trim() === '' ? {} : JSON.parse(args);
    return isRecord(parsed) ? { id, name, input: parsed } : { id, name, input: {}, badInput: 'The arguments were not a JSON object.' };
  } catch {
    return { id, name, input: {}, badInput: 'The arguments were not valid JSON (the reply may have been cut off). Send smaller content.' };
  }
}

export function createOpenAiAdapter(cfg: OpenAiConfig): ProviderAdapter {
  const checked = validateBaseUrl(cfg.baseUrl, 'openai-compatible');
  if (!checked.ok) throw new ApiError(checked.error, 'bad-request');
  const url = `${checked.url}/chat/completions`;
  return {
    clientCompaction: true,
    buildRequest({ apiKey, system, messages, tools, maxTokens }) {
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      };
      const body = {
        model: cfg.model,
        [cfg.maxTokensField]: maxTokens,
        messages: [{ role: 'system', content: system }, ...messages.flatMap(toWire)],
        ...(tools.length > 0
          ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) }
          : {}),
      };
      return { url, method: 'POST', headers, body: JSON.stringify(body) };
    },
    parseResponse(body): ModelTurn {
      const choice = isRecord(body) && Array.isArray(body.choices) ? (body.choices as unknown[])[0] : undefined;
      if (!isRecord(choice) || !isRecord(choice.message)) throw new ApiError('Unexpected response from the provider: no choices.', 'other');
      const msg = choice.message;
      const calls = (Array.isArray(msg.tool_calls) ? (msg.tool_calls as unknown[]) : [])
        .map(parseCall).filter((c): c is ToolCall => c !== null);
      const finish = asString(choice.finish_reason);
      let stop: StopKind = 'other';
      if (finish === 'length') stop = 'max_tokens';
      else if (finish === 'content_filter') stop = 'refusal';
      else if (calls.length > 0) stop = 'tool_use';
      else if (finish === 'stop' || finish === '' || finish === 'end_turn') stop = 'end';
      const usage = isRecord(body) && isRecord(body.usage) ? body.usage : {};
      return {
        text: asString(msg.content),
        calls,
        stop,
        inputTokens: asNumber(usage.prompt_tokens),
        outputTokens: asNumber(usage.completion_tokens),
      };
    },
    errorDetail: (_status, text) => errorDetailFromBody(text),
  };
}
