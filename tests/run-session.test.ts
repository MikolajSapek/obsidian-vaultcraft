import { describe, expect, it } from 'vitest';
import { RunSession } from '../src/wizard/run-session';
import type { EngineEvent, EngineJob, EngineResult, EngineRunner } from '../src/engine/types';

const job: EngineJob = { prompt: 'p', vaultRoot: '/v', outputFolder: 'Out', sources: [], skillDir: '/s' };

function runner(script: (emit: (e: EngineEvent) => void, signal: AbortSignal) => Promise<EngineResult>): EngineRunner {
  return { run: (_j, onEvent, signal) => script(onEvent, signal) };
}

describe('run session', () => {
  it('streams events to subscribers and finishes', async () => {
    const seen: string[] = [];
    const s = new RunSession(job, () => runner(async (emit) => {
      emit({ kind: 'file', path: 'Out/A.md' });
      return { ok: true, cancelled: false, filesWritten: 1 };
    }));
    s.subscribe((st) => seen.push(st.status));
    s.start();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.state.status).toBe('done');
    expect(s.state.files).toEqual(['Out/A.md']);
    expect(seen[0]).toBe('running');
  });

  it('stop aborts the signal of the running runner', async () => {
    let signal: AbortSignal | null = null;
    const s = new RunSession(job, () => runner((_e, sig) => {
      signal = sig;
      return new Promise((res) => sig.addEventListener('abort', () => res({ ok: false, cancelled: true, filesWritten: 0 })));
    }));
    s.start();
    expect(s.running).toBe(true);
    s.stop();
    await Promise.resolve();
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    expect(s.state.status).toBe('cancelled');
  });

  it('turns a thrown runner into a failed state', async () => {
    const s = new RunSession(job, () => runner(() => Promise.reject(new Error('boom'))));
    s.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(s.state).toMatchObject({ status: 'failed', error: 'boom' });
  });

  it('retry restores first, resets state and ignores the dropped run', async () => {
    const order: string[] = [];
    let n = 0;
    const s = new RunSession(job, () => runner(async () => {
      order.push(`run${++n}`);
      return { ok: false, cancelled: false, filesWritten: 0, error: 'x' };
    }), () => { order.push('restore'); return Promise.resolve(); });
    s.start();
    await Promise.resolve();
    await Promise.resolve();
    await s.retry();
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['run1', 'restore', 'run2']);
  });

  it('dispose aborts and silences listeners', () => {
    let calls = 0;
    const s = new RunSession(job, () => runner((_e, sig) => new Promise((res) => sig.addEventListener('abort', () => res({ ok: false, cancelled: true, filesWritten: 0 })))));
    s.subscribe(() => { calls++; });
    s.start();
    const before = calls;
    s.dispose();
    expect(calls).toBe(before);
  });

  it('runs afterSuccess only for a successful run, before done', async () => {
    const calls: string[] = [];
    const ok = new RunSession(job, () => runner(() => Promise.resolve({ ok: true, cancelled: false, filesWritten: 1 })), undefined, () => { calls.push(`ok:${ok.state.status}`); return Promise.resolve(); });
    ok.start();
    await new Promise((r) => setTimeout(r, 0));
    const bad = new RunSession(job, () => runner(() => Promise.resolve({ ok: false, cancelled: false, filesWritten: 0, error: 'x' })), undefined, () => { calls.push('bad'); return Promise.resolve(); });
    bad.start();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual(['ok:running']);
    expect(ok.state.status).toBe('done');
    expect(bad.state.status).toBe('failed');
  });

  it('still finishes when afterSuccess throws', async () => {
    const s = new RunSession(job, () => runner(() => Promise.resolve({ ok: true, cancelled: false, filesWritten: 1 })), undefined, () => Promise.reject(new Error('boom')));
    s.start();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.state.status).toBe('done');
  });

  it('start while running is a no-op (no second runner)', () => {
    let made = 0;
    const s = new RunSession(job, () => { made++; return runner(() => new Promise<EngineResult>(() => undefined)); });
    s.start();
    s.start();
    expect(made).toBe(1);
  });

  it('start and retry do nothing after dispose', async () => {
    let made = 0;
    const s = new RunSession(job, () => { made++; return runner(() => Promise.resolve({ ok: true, cancelled: false, filesWritten: 1 })); });
    s.dispose();
    s.start();
    await s.retry();
    expect(made).toBe(0);
  });

  it('overlapping retries start one run; retry while running is ignored', async () => {
    let made = 0;
    let release: () => void = () => undefined;
    const s = new RunSession(job, () => { made++; return runner(() => Promise.resolve({ ok: false, cancelled: false, filesWritten: 0, error: 'x' })); },
      () => new Promise<void>((res) => { release = res; }));
    s.start();
    await new Promise((r) => setTimeout(r, 0));
    const a = s.retry();
    const b = s.retry();
    release();
    await Promise.all([a, b]);
    await new Promise((r) => setTimeout(r, 0));
    expect(made).toBe(2);
  });

  it('a retry that is disposed while restoring never starts', async () => {
    let made = 0;
    let release: () => void = () => undefined;
    const s = new RunSession(job, () => { made++; return runner(() => Promise.resolve({ ok: false, cancelled: false, filesWritten: 0, error: 'x' })); },
      () => new Promise<void>((res) => { release = res; }));
    s.start();
    await new Promise((r) => setTimeout(r, 0));
    const p = s.retry();
    s.dispose();
    release();
    await p;
    expect(made).toBe(1);
  });

  it('a makeRunner that throws finishes with an error and does not stay running', () => {
    const s = new RunSession(job, () => { throw new Error('no runner'); });
    s.start();
    expect(s.state).toMatchObject({ status: 'failed', error: 'no runner' });
    expect(s.running).toBe(false);
  });

  it('skips afterSuccess for a superseded run', async () => {
    let cleaned = 0;
    let finish: (r: EngineResult) => void = () => undefined;
    const s = new RunSession(job, () => runner(() => new Promise<EngineResult>((res) => { finish = res; })), undefined, () => { cleaned++; return Promise.resolve(); });
    s.start();
    s.dispose();
    finish({ ok: true, cancelled: false, filesWritten: 1 });
    await new Promise((r) => setTimeout(r, 0));
    expect(cleaned).toBe(0);
  });

  it('survives a listener that throws', () => {
    const s = new RunSession(job, () => runner(() => new Promise<EngineResult>(() => undefined)));
    const seen: string[] = [];
    s.subscribe(() => { throw new Error('bad listener'); });
    s.subscribe((st) => seen.push(st.status));
    s.start();
    expect(seen).toEqual(['running']);
  });

  it('stop then a burst of retries starts exactly one more run', async () => {
    let made = 0;
    const s = new RunSession(job, () => { made++; return runner((_e, sig) => new Promise((res) => sig.addEventListener('abort', () => res({ ok: false, cancelled: true, filesWritten: 0 })))); });
    s.start();
    s.stop();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.state.status).toBe('cancelled');
    await Promise.all([s.retry(s.state.runId), s.retry(s.state.runId), s.retry(s.state.runId)]);
    await s.retry(s.state.runId);
    expect(made).toBe(2);
    expect(s.state.status).toBe('running');
  });

  it('a retry aimed at an older run is ignored once a newer run exists', async () => {
    let made = 0;
    const s = new RunSession(job, () => { made++; return runner(() => Promise.resolve({ ok: false, cancelled: false, filesWritten: 0, error: 'x' })); });
    s.start();
    await new Promise((r) => setTimeout(r, 0));
    const stale = s.state.runId;
    await s.retry(stale);
    await new Promise((r) => setTimeout(r, 0));
    expect(made).toBe(2);
    expect(s.state.status).toBe('failed');
    await s.retry(stale);
    await new Promise((r) => setTimeout(r, 0));
    expect(made).toBe(2);
    await s.retry(s.state.runId);
    expect(made).toBe(3);
  });

  it('runs afterEmpty for a stopped or failed run with no notes only', async () => {
    const calls: string[] = [];
    const mk = (r: EngineResult, tag: string): RunSession => new RunSession(job, () => runner(() => Promise.resolve(r)), undefined, undefined, () => { calls.push(`${tag}:${tag === 'x' ? '' : 'seen'}`); return Promise.resolve(); });
    for (const [r, tag] of [
      [{ ok: false, cancelled: true, filesWritten: 0 }, 'stopped'],
      [{ ok: false, cancelled: false, filesWritten: 0, error: 'e' }, 'failed'],
      [{ ok: false, cancelled: true, filesWritten: 3 }, 'stopped-with-notes'],
      [{ ok: true, cancelled: false, filesWritten: 2 }, 'done'],
    ] as const) {
      const s = mk(r, tag);
      s.start();
      await new Promise((res) => setTimeout(res, 0));
    }
    expect(calls).toEqual(['stopped:seen', 'failed:seen']);
  });

  it('still reports the end when afterEmpty throws', async () => {
    const s = new RunSession(job, () => runner(() => Promise.resolve({ ok: false, cancelled: true, filesWritten: 0 })), undefined, undefined, () => Promise.reject(new Error('x')));
    s.start();
    await new Promise((r) => setTimeout(r, 0));
    expect(s.state.status).toBe('cancelled');
  });
});
