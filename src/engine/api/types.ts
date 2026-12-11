// Shared types for the API engine. No imports from 'obsidian': everything here is unit-testable.

export interface ToolSpec {
  readonly name: string;
  readonly description: string;
  /** JSON Schema of the tool input. */
  readonly schema: Readonly<Record<string, unknown>>;
}

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly input: Readonly<Record<string, unknown>>;
  /** Set when the provider sent arguments that were not valid JSON. */
  readonly badInput?: string;
}

export interface ToolResult {
  readonly id: string;
  readonly name: string;
  readonly content: string;
  readonly isError: boolean;
}

export type ChatMessage =
  | { readonly role: 'user'; readonly text: string }
  /** `raw` is the provider's own assistant content, replayed unchanged (thinking blocks). */
  | { readonly role: 'assistant'; readonly text: string; readonly calls: readonly ToolCall[]; readonly raw?: unknown }
  | { readonly role: 'tool'; readonly results: readonly ToolResult[] };

export type StopKind = 'tool_use' | 'end' | 'max_tokens' | 'refusal' | 'other';

export interface ModelTurn {
  readonly text: string;
  readonly calls: readonly ToolCall[];
  readonly stop: StopKind;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly raw?: unknown;
}

export interface HttpRequest {
  readonly url: string;
  readonly method: 'POST' | 'GET';
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

export interface HttpResponse {
  readonly status: number;
  readonly text: string;
  readonly headers: Readonly<Record<string, string>>;
}

export interface BuildArgs {
  readonly apiKey: string | null;
  readonly system: string;
  readonly messages: readonly ChatMessage[];
  readonly tools: readonly ToolSpec[];
  readonly maxTokens: number;
}

/** One provider API (Anthropic Messages, OpenAI-compatible chat completions). */
export interface ProviderAdapter {
  buildRequest(args: BuildArgs): HttpRequest;
  /** Throws ApiError when the body is not a usable completion. */
  parseResponse(body: unknown): ModelTurn;
  /** Short human-readable detail from an error response body. */
  errorDetail(status: number, text: string): string;
  /** True when the loop must shrink old tool traffic itself (the provider will not). */
  readonly clientCompaction: boolean;
  /** A simpler variant to retry with when the provider rejects an optional feature, or null. */
  degrade?(): ProviderAdapter | null;
}

/** The vault, as the engine sees it. Paths are vault-relative with forward slashes. */
export interface VaultPort {
  readText(path: string): Promise<string | null>;
  readBinary(path: string): Promise<ArrayBuffer | null>;
  /** Direct children (full paths), or null when `path` is not a folder. */
  list(path: string): Promise<{ files: string[]; folders: string[] } | null>;
  /** The file itself, or every file below a folder; empty when missing. */
  listFilesDeep(path: string): Promise<string[]>;
  /** Create or replace a note, creating parent folders. */
  write(path: string, content: string): Promise<void>;
}

export interface ApiDeps {
  http: (req: HttpRequest) => Promise<HttpResponse>;
  /** Resolves after `ms`, or early when the signal aborts. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  vault: VaultPort;
  /** Text of each page of a PDF. */
  pdfPages: (data: ArrayBuffer) => Promise<string[]>;
}

export type ApiErrorKind = 'auth' | 'forbidden' | 'bad-request' | 'not-found' | 'rate-limit' | 'server' | 'network' | 'refusal' | 'other';

export class ApiError extends Error {
  constructor(message: string, readonly kind: ApiErrorKind, readonly status?: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const asString = (v: unknown): string => (typeof v === 'string' ? v : '');
export const asNumber = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
