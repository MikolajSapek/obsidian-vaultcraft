// One build run, owned by the plugin so it outlives the wizard modal and the sidebar view.
// No DOM, no obsidian: the runner and the skill restore are injected.
import type { EngineJob, EngineRunner } from '../engine/types';
import { applyEvent, finishRun, initialRun, type RunState } from './run-state';

export type SessionListener = (state: RunState) => void;

const errorText = (e: unknown): string => (e instanceof Error ? e.message : 'Unexpected error');

export class RunSession {
  private current: RunState = initialRun();
  private ctl = new AbortController();
  private readonly listeners = new Set<SessionListener>();
  private generation = 0;
  private disposed = false;
  private started = false;
  private retrying = false;

  constructor(
    readonly job: EngineJob,
    private readonly makeRunner: () => EngineRunner,
    /** Restores the bundled skill folder; run again before a retry. */
    private readonly restore: () => Promise<unknown> = () => Promise.resolve(),
    /** Runs after a successful build only, before the session reports done. Failures are logged, never fatal. */
    private readonly afterSuccess: () => Promise<unknown> = () => Promise.resolve(),
    /** Runs when a run was stopped or failed with no notes written (e.g. to drop the empty output folder). */
    private readonly afterEmpty?: () => Promise<unknown>,
  ) {}

  get state(): RunState { return this.current; }
  get running(): boolean { return this.started && this.current.status === 'running'; }

  subscribe(fn: SessionListener): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  /** Starts a run. No-op while one is running, being retried, or after dispose. */
  start(): void {
    if (this.disposed || this.running || this.retrying) return;
    this.begin();
  }

  private begin(): void {
    this.ctl.abort();
    this.started = true;
    const gen = ++this.generation;
    this.ctl = new AbortController();
    this.push({ ...initialRun(), runId: gen });
    const apply = (next: RunState): void => { if (gen === this.generation) this.push(next); };
    const fail = (e: unknown): void => { apply(finishRun(this.current, { ok: false, cancelled: false, filesWritten: 0, error: errorText(e) })); };
    let runner: EngineRunner;
    try {
      runner = this.makeRunner();
    } catch (e: unknown) {
      fail(e);
      return;
    }
    runner.run(this.job, (e) => apply(applyEvent(this.current, e, this.job.skillDir)), this.ctl.signal).then(
      async (r) => {
        if (gen === this.generation) {
          const hook = r.ok ? this.afterSuccess : r.filesWritten === 0 ? this.afterEmpty : undefined;
          if (hook) await hook().catch((e: unknown) => { console.error('vaultcraft: cleanup failed', e); });
        }
        apply(finishRun(this.current, r));
      },
      fail,
    );
  }

  /** Abort the run; the runner reports 'cancelled' itself. */
  stop(): void {
    this.ctl.abort();
  }

  /** Abort and drop late events; used when the plugin unloads. */
  dispose(): void {
    this.disposed = true;
    this.generation++;
    this.ctl.abort();
    this.listeners.clear();
  }

  /**
   * Restore the skill, then run again. No-op while running, already retrying, or after dispose.
   * `runId` is the run whose end screen the click came from; a click aimed at an older run is dropped.
   */
  async retry(runId?: number): Promise<void> {
    if (this.disposed || this.running || this.retrying) return;
    if (runId !== undefined && runId !== this.generation) return;
    this.retrying = true;
    try {
      await this.restore();
    } catch (e: unknown) {
      this.retrying = false;
      if (!this.disposed) this.push(finishRun(this.current, { ok: false, cancelled: false, filesWritten: 0, error: errorText(e) }));
      return;
    }
    this.retrying = false;
    if (!this.disposed) this.begin();
  }

  private push(next: RunState): void {
    this.current = next;
    for (const fn of [...this.listeners]) {
      try { fn(next); } catch (e: unknown) { console.error('vaultcraft: progress listener failed', e); }
    }
  }
}
