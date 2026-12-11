import { describe, expect, it } from 'vitest';
import { MAX_LOG, applyEvent, finishRun, initialRun } from '../src/wizard/run-state';

describe('run state', () => {
  it('tracks phase, log and unique files', () => {
    let s = initialRun();
    s = applyEvent(s, { kind: 'phase', label: 'Phase 1 of 9' });
    s = applyEvent(s, { kind: 'file', path: 'a/A.md' });
    s = applyEvent(s, { kind: 'file', path: 'a/A.md' });
    s = applyEvent(s, { kind: 'file', path: 'a/B.md' });
    s = applyEvent(s, { kind: 'log', text: 'hi' });
    expect(s.phase).toBe('Phase 1 of 9');
    expect(s.files).toHaveLength(2);
    expect(s.log.at(-1)).toBe('hi');
  });
  it('caps the log without mutating the previous state', () => {
    let s = initialRun();
    const first = s;
    for (let i = 0; i < MAX_LOG + 50; i++) s = applyEvent(s, { kind: 'log', text: `l${i}` });
    expect(s.log).toHaveLength(MAX_LOG);
    expect(s.log.at(-1)).toBe(`l${MAX_LOG + 49}`);
    expect(first.log).toHaveLength(0);
    expect(s.logCount).toBe(MAX_LOG + 50);
  });
  it('finishes into done, failed or cancelled', () => {
    const s = applyEvent(initialRun(), { kind: 'file', path: 'A.md' });
    expect(finishRun(s, { ok: true, cancelled: false, filesWritten: 3 })).toMatchObject({ status: 'done' });
    expect(finishRun(s, { ok: false, cancelled: true, filesWritten: 1 })).toMatchObject({ status: 'cancelled' });
    const f = finishRun(s, { ok: false, cancelled: false, filesWritten: 0, error: 'boom' });
    expect(f).toMatchObject({ status: 'failed', error: 'boom' });
  });
  it('uses the runner count when it exceeds the live count', () => {
    const s = finishRun(initialRun(), { ok: true, cancelled: false, filesWritten: 7 });
    expect(s.notes).toBe(7);
  });
  it('keeps the newest action and the run timestamps', () => {
    let s = initialRun(1000);
    expect(s.action).toBe('Starting...');
    s = applyEvent(s, { kind: 'log', text: 'Reading Calvin cycle.pdf' });
    expect(s.action).toBe('Reading Calvin cycle.pdf');
    s = applyEvent(s, { kind: 'file', path: 'V/Light reactions.md' });
    expect(s.action).toBe('Writing Light reactions.md');
    s = applyEvent(s, { kind: 'log', text: 'noise' });
    expect(s.action).toBe('Writing Light reactions.md');
    const done = finishRun(s, { ok: true, cancelled: false, filesWritten: 1 }, 5000);
    expect(done).toMatchObject({ startedAt: 1000, endedAt: 5000 });
  });

  it('lets the latest action replace a stale phase text', () => {
    let s = initialRun();
    s = applyEvent(s, { kind: 'phase', label: 'Claude Code started' });
    expect(s.action).toBe('Claude Code started');
    s = applyEvent(s, { kind: 'phase', label: 'Phase 2 of 9: 2 sources extracted' });
    expect(s.action).toBe('Phase 2 of 9: 2 sources extracted');
    s = applyEvent(s, { kind: 'log', text: 'Writing /v/Out/Light.md' });
    expect(s.action).toBe('Writing Light.md');
    s = applyEvent(s, { kind: 'phase', label: 'Phase 3 of 9' });
    expect(s.action).toBe('Writing Light.md');
  });
  it('keeps the latest prose, last 300 chars, and clears it on a new run', () => {
    let s = initialRun();
    expect(s.thought).toBe('');
    s = applyEvent(s, { kind: 'say', text: 'First.' });
    s = applyEvent(s, { kind: 'say', text: 'x'.repeat(500) });
    expect(s.thought.length).toBeLessThanOrEqual(303);
    expect(s.thought.startsWith('...')).toBe(true);
    expect(initialRun().thought).toBe('');
  });
  it('a say event does not count as a note or change the action', () => {
    const s = applyEvent(initialRun(), { kind: 'say', text: 'Hello' });
    expect(s.notes).toBe(0);
    expect(s.files).toEqual([]);
    expect(s.logCount).toBe(0);
  });
});
