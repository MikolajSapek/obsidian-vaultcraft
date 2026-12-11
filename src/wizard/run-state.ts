// Immutable state of one engine run, as shown in the progress view. No DOM, no obsidian.
import type { EngineEvent, EngineResult } from '../engine/types';
import { saidText, tailText } from '../prose';
import { INITIAL_ACTION, actionFor } from './thinking-model';

export const MAX_THOUGHT = 300;

export const MAX_LOG = 300;

export type RunStatus = 'running' | 'done' | 'failed' | 'cancelled';

export interface RunState {
  /** Which run of the session this state belongs to; a Retry aimed at an older run is ignored. */
  readonly runId: number;
  readonly status: RunStatus;
  readonly phase: string;
  /** Newest meaningful action, e.g. "Writing Light reactions.md". */
  readonly action: string;
  /** The model's latest prose message, last MAX_THOUGHT chars; empty until it says something. */
  readonly thought: string;
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly log: readonly string[];
  /** Lines ever logged; lets the view append only what is new when the log is capped. */
  readonly logCount: number;
  /** Distinct vault-relative note paths written so far. */
  readonly files: readonly string[];
  /** Final note count (the larger of live events and the runner's total). */
  readonly notes: number;
  readonly error?: string;
}

export function initialRun(now: number = Date.now()): RunState {
  return { runId: 0, status: 'running', phase: 'Starting...', action: INITIAL_ACTION, thought: '', startedAt: now, log: [], logCount: 0, files: [], notes: 0 };
}

export function applyEvent(s: RunState, e: EngineEvent, skillDir?: string): RunState {
  if (e.kind === 'phase') {
    // A phase label is only a fallback: it never replaces a real action (Writing X, Reading Y).
    const stale = s.action === INITIAL_ACTION || s.action === s.phase;
    return { ...s, phase: e.label, action: stale ? e.label : s.action };
  }
  if (e.kind === 'say') {
    const said = saidText(e.text);
    return said === '' ? s : { ...s, thought: tailText(said, MAX_THOUGHT) };
  }
  if (e.kind === 'log') {
    return { ...s, action: actionFor(e, s.action, skillDir), log: [...s.log, e.text].slice(-MAX_LOG), logCount: s.logCount + 1 };
  }
  if (s.files.includes(e.path)) return s;
  const files = [...s.files, e.path];
  return { ...s, files, action: actionFor(e, s.action, skillDir), notes: Math.max(s.notes, files.length) };
}

export function finishRun(s: RunState, r: EngineResult, now: number = Date.now()): RunState {
  const notes = Math.max(s.files.length, r.filesWritten);
  const endedAt = now;
  if (r.cancelled) return { ...s, status: 'cancelled', notes, endedAt };
  if (r.ok) return { ...s, status: 'done', notes, phase: 'Done', endedAt };
  return { ...s, status: 'failed', notes, endedAt, error: r.error ?? 'The build failed.' };
}

/** "Stopping" only makes sense while the run is still running; a retry starts clean. */
export function keepStopping(stopping: boolean, status: RunStatus): boolean {
  return stopping && status === 'running';
}
