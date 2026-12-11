import { App, Modal, Notice } from 'obsidian';
import { detectCli, type EngineStatus } from './cli-detect';
import { buildHandoffPrompt, validateIntake, type Engine } from './intake';
import { buildGate, type EngineView, type StepCtx } from './wizard/ctx';
import { materialise, vaultRootPath } from './wizard/build';
import { renderDetails } from './wizard/details-step';
import { renderMaterials } from './wizard/materials-step';
import { renderStepper } from './wizard/stepper';
import {
  firstErrorStep, goToStep, initialState, sourcePaths, type WizardState,
} from './wizard/state';
import { renderVault } from './wizard/vault-step';

const SKILL_DIR_PLACEHOLDER = '<skill dir TBD>';

const ENGINE_LABELS: Readonly<Record<Engine, string>> = { claude: 'Claude Code', codex: 'Codex' };

/** The slice of the plugin the wizard needs. */
export interface WizardSettings {
  readonly engine: Engine;
  readonly defaultOutputParent: string;
  readonly cliPaths?: Partial<Record<Engine, string>>;
}

export interface WizardHost {
  readonly settings: WizardSettings;
  getEngineStatus?(engine: Engine, force?: boolean): Promise<EngineStatus>;
}

interface SettingsApi {
  open(): void;
  openTabById(id: string): void;
}

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : 'Unexpected error');

export class VaultcraftWizard extends Modal implements StepCtx {
  private current: WizardState;
  private status: EngineStatus | null = null;
  private busy = false;
  private abort = new AbortController();
  private readonly host: WizardHost;
  private body: HTMLElement | null = null;

  constructor(app: App, host: WizardHost | WizardSettings) {
    super(app);
    this.host = 'settings' in host ? host : { settings: host };
    this.current = initialState(this.host.settings.defaultOutputParent);
  }

  get state(): WizardState { return this.current; }
  get building(): boolean { return this.busy; }
  get defaultOutputParent(): string { return this.host.settings.defaultOutputParent; }
  get engine(): EngineView {
    const engine = this.host.settings.engine;
    return { engine, label: ENGINE_LABELS[engine], status: this.status };
  }

  onOpen(): void {
    this.abort = new AbortController();
    this.modalEl.addClass('vaultcraft-wizard');
    this.setTitle('Build vault');
    this.render();
    void this.refreshEngine();
    window.addEventListener('focus', () => { void this.refreshEngine(); }, { signal: this.abort.signal });
  }

  onClose(): void {
    this.abort.abort();
    this.body = null;
    this.contentEl.empty();
  }

  listen<K extends keyof HTMLElementEventMap>(
    el: HTMLElement, type: K, handler: (ev: HTMLElementEventMap[K]) => void,
  ): void {
    el.addEventListener(type, handler, { signal: this.abort.signal });
  }

  commit(next: WizardState, render: boolean): void {
    this.current = next;
    if (render) this.render();
  }

  openSettings(): void {
    const api = (this.app as unknown as { setting?: SettingsApi }).setting;
    if (!api) {
      new Notice('Open Settings, then Vaultcraft, to change the engine.');
      return;
    }
    api.open();
    api.openTabById('vaultcraft');
  }

  private async refreshEngine(): Promise<void> {
    const { engine, cliPaths } = this.host.settings;
    const before = this.status;
    try {
      this.status = this.host.getEngineStatus
        ? await this.host.getEngineStatus(engine, true)
        : await detectCli(engine, cliPaths?.[engine] ?? '');
    } catch (error: unknown) {
      this.status = { engine, found: false, error: errorMessage(error) };
    }
    const changed = before?.found !== this.status.found || before?.version !== this.status.version;
    if (this.body && changed) this.render();
  }

  /** Re-render the active step, keeping keyboard focus on the same control when it has a key. */
  private render(): void {
    const key = activeFocusKey(this.contentEl);
    const { contentEl } = this;
    contentEl.empty();
    renderStepper(this, contentEl);
    this.body = contentEl.createDiv({ cls: 'vaultcraft-step' });
    const steps = [renderMaterials, renderVault, renderDetails];
    steps[this.current.step]?.(this, this.body);
    if (key) contentEl.querySelector<HTMLElement>(`[data-focus-key="${key}"]`)?.focus();
  }

  startBuild(): void {
    if (buildGate(this).disabled) return;
    void this.build();
  }

  private async build(): Promise<void> {
    const s = this.current;
    const draft = { ...s.intake, sources: sourcePaths(s, s.intake.outputFolder.trim()) };
    const result = validateIntake(draft);
    if (!result.ok) {
      this.commit({ ...goToStep(s, firstErrorStep(result.errors)), errors: result.errors }, true);
      return;
    }
    this.busy = true;
    this.commit({ ...s, errors: [] }, true);
    try {
      const sources = await materialise(this.app, s.materials, result.intake.outputFolder);
      const intake = { ...result.intake, sources };
      const prompt = buildHandoffPrompt(intake, SKILL_DIR_PLACEHOLDER, vaultRootPath(this.app));
      await navigator.clipboard.writeText(prompt);
      new Notice('Engine run arrives in the next build. Prompt copied.');
      this.close();
    } catch (error: unknown) {
      new Notice(errorMessage(error));
    } finally {
      this.busy = false;
      if (this.body) this.render();
    }
  }
}

function activeFocusKey(root: HTMLElement): string | null {
  const active = root.ownerDocument.activeElement;
  return active !== null && active.instanceOf(HTMLElement) && root.contains(active) ? active.getAttribute('data-focus-key') : null;
}
