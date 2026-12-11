import type { App } from 'obsidian';
import type { EngineStatus } from '../cli-detect';
import type { EngineId } from '../engine/types';
import type { WizardState } from './state';

export interface EngineView {
  readonly engine: EngineId;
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
  /** Cost line for an API run (model and token budget); null for the CLI engines. */
  readonly apiNote: string | null;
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
    const reason = ctx.engine.engine === 'api'
      ? (st.error ?? 'The API key engine is not set up. Change it in settings.')
      : `${ctx.engine.label} not found. Change the engine in settings.`;
    return { disabled: true, reason };
  }
  if (ctx.building) return { disabled: true, reason: 'Preparing files...' };
  return { disabled: false, reason: '' };
}
