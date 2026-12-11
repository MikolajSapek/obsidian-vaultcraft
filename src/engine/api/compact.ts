// Client-side shrinking of old tool traffic, for providers that do not clear it server-side.
import type { ChatMessage } from './types';

const KEEP_RESULT_CHARS = 300;

/**
 * Replace note bodies in old write_file calls and long old tool results with short stubs.
 * The first message (handoff and sources) and the last `keepRecent` assistant turns stay whole.
 * Returns a new array; the input is not changed.
 */
export function compactHistory(messages: readonly ChatMessage[], keepRecent: number): ChatMessage[] {
  const assistantAt = messages.flatMap((m, i) => (m.role === 'assistant' ? [i] : []));
  const cutoff = assistantAt.length > keepRecent ? (assistantAt[assistantAt.length - keepRecent] ?? 0) : 0;
  return messages.map((m, i) => {
    if (i === 0 || i >= cutoff) return m;
    if (m.role === 'assistant') {
      const calls = m.calls.map((c) => {
        const content = c.input.content;
        if (c.name !== 'write_file' || typeof content !== 'string') return c;
        return { ...c, input: { ...c.input, content: `[${content.length} characters, written]` } };
      });
      return { ...m, calls };
    }
    if (m.role === 'tool') {
      return {
        ...m,
        results: m.results.map((r) => (r.content.length > KEEP_RESULT_CHARS
          ? { ...r, content: `[old result cleared: ${r.content.length} characters]` } : r)),
      };
    }
    return m;
  });
}
