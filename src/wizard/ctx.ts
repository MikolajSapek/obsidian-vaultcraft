import type { App } from 'obsidian';
import type { EngineStatus } from '../cli-detect';
import type { Engine } from '../intake';
import type { WizardState } from './state';

export interface EngineView {
  readonly engine: Engine;
  readonly label: string;
  /** null while detection is running. */
  readonly status: EngineStatus | null;
}

/** What each step renderer may do. Implemented by the modal. */
export interface StepCtx {
  readonly app: App;
  readonly state: WizardState;
  readonly engine: EngineView;
  readonly defaultOutputParent: string;
  /** Replace the state. `render: false` for keystrokes, so inputs keep focus. */
  commit(next: WizardState, render: boolean): void;
  /** Add a DOM listener that is removed when the modal closes. */
  listen<K extends keyof HTMLElementEventMap>(
    el: HTMLElement, type: K, handler: (ev: HTMLElementEventMap[K]) => void,
  ): void;
  openSettings(): void;
  startBuild(): void;
  /** True while pending files are being copied into the vault. */
  readonly building: boolean;
}

export type Disabled = { readonly disabled: boolean; readonly reason: string };

export function buildGate(ctx: StepCtx): Disabled {
  const st = ctx.engine.status;
  if (st === null) return { disabled: true, reason: `Checking ${ctx.engine.label}...` };
  if (!st.found) {
    return { disabled: true, reason: `${ctx.engine.label} not found. Change the engine in settings.` };
  }
  if (ctx.building) return { disabled: true, reason: 'Preparing files...' };
  return { disabled: false, reason: '' };
}
