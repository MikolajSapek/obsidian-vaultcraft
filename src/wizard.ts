import { join } from 'node:path';
import { App, Modal, Notice, normalizePath } from 'obsidian';
import { detectCli, type EngineStatus } from './cli-detect';
import { apiReadiness } from './engine/api/readiness';
import { DEFAULT_API_SETTINGS, type ApiSettings } from './engine/api/config';
import SKILL_FILES from './engine/skill-files';
import { ensureSkill, nodeSkillFs } from './engine/skill-unpack';
import type { EngineId, EngineJob } from './engine/types';
import { buildHandoffPrompt, validateIntake, type Engine } from './intake';
import { ENGINE_LABELS } from './settings-model';
import { buildGate, type EngineView, type StepCtx } from './wizard/ctx';
import { countNotes, materialise, removeCopies, vaultRootPath } from './wizard/build';
import { statusForEngine } from './wizard/engine-text';
import { renderDetails } from './wizard/details-step';
import { renderMaterials } from './wizard/materials-step';
import { renderStepper } from './wizard/stepper';
import {
  STEP_HEADINGS, firstErrorStep, goToStep, initialState, sourcePaths, type WizardState,
} from './wizard/state';
import { renderVault } from './wizard/vault-step';
import { errorList } from './wizard/ui';

/** The slice of the plugin the wizard needs. */
export interface WizardSettings {
  readonly engine: EngineId;
  readonly api?: ApiSettings;
  readonly defaultOutputParent: string;
  readonly cliPaths?: Partial<Record<Engine, string>>;
  readonly models?: Partial<Record<Engine, string>>;
}

export interface WizardHost {
  readonly settings: WizardSettings;
  /** Vault-relative plugin folder (manifest.dir); the skill is unpacked beneath it. */
  readonly pluginDir?: string;
  getEngineStatus?(engine: Engine, force?: boolean): Promise<EngineStatus>;
  /** API key from SecretStorage; null when none is saved. */
  getApiKey?(): string | null;
  /** API host the user approved on this device; null when none. */
  getApprovedApiHost?(): string | null;
  /** True while a build is running; checked before any file is copied. */
  isRunning?(): boolean;
  /** Hand the job to the plugin, which runs it in the sidebar. False when a build is already running. */
  startRun?(job: EngineJob, status: EngineStatus | null, restoreSkill: () => Promise<unknown>): boolean;
}

interface SettingsApi {
  open(): void;
  openTabById(id: string): void;
}

const SETTINGS_MODAL = '.modal.mod-settings';

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : 'Unexpected error');

export class VaultcraftWizard extends Modal implements StepCtx {
  private current: WizardState;
  private status: EngineStatus | null = null;
  private busy = false;
  /** True from the click on Build until the build is handed over or fails. */
  private starting = false;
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
  /** What an API run may cost, shown before Build; null for the CLI engines. */
  get apiNote(): string | null {
    if (this.host.settings.engine !== 'api') return null;
    const api = this.host.settings.api ?? DEFAULT_API_SETTINGS;
    return `API run: ${api.model}. It stops after ${api.tokenBudget.toLocaleString('en-US')} tokens (input plus output) and you pay your provider for every token used. Change the model or budget in settings.`;
  }
  get engine(): EngineView {
    const engine = this.host.settings.engine;
    return { engine, label: ENGINE_LABELS[engine], status: statusForEngine(this.status, engine) };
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
    const edited = next.intake !== this.current.intake || next.materials !== this.current.materials;
    // A message about the old input no longer applies once the user changed something.
    this.current = edited && next.errors === this.current.errors && next.errors.length > 0 ? { ...next, errors: [] } : next;
    if (render) this.render(true);
  }

  openSettings(): void {
    const api = (this.app as unknown as { setting?: SettingsApi }).setting;
    if (!api) {
      new Notice('Open Settings, vaultcraft, Engines, to change the engine.');
      return;
    }
    api.open();
    api.openTabById('vaultcraft');
    this.watchSettingsClose();
  }

  /**
   * The settings modal opens on top of this one; when it closes the engine may have changed.
   * Obsidian may open Settings in another window, so watch the main and the active document,
   * and also check on layout changes and when a window regains focus.
   */
  private watchSettingsClose(): void {
    const settingsOpen = (): boolean => [document, activeDocument].some((d) => d.body.querySelector(SETTINGS_MODAL) !== null);
    let sawOpen = false;
    const done = new AbortController();
    const finish = (): void => {
      done.abort();
      if (this.body) { this.render(); void this.refreshEngine(); }
    };
    const check = (focused = false): void => {
      if (settingsOpen()) { sawOpen = true; return; }
      // A modal that was seen and is now gone is closed. A window focus also counts: Settings may live in a window we cannot see.
      if (sawOpen || focused) finish();
    };
    const observer = new MutationObserver(() => check());
    for (const d of new Set([document, activeDocument])) observer.observe(d.body, { childList: true });
    done.signal.addEventListener('abort', () => observer.disconnect());
    this.abort.signal.addEventListener('abort', () => done.abort());
    const { workspace } = this.app;
    const ref = workspace.on('layout-change', () => check());
    done.signal.addEventListener('abort', () => workspace.offref(ref));
    for (const w of new Set([window, activeWindow])) w.addEventListener('focus', () => check(true), { signal: done.signal });
    check();
  }

  private apiStatus(): EngineStatus {
    const ready = apiReadiness(this.host.settings.api ?? DEFAULT_API_SETTINGS, this.host.getApiKey?.() ?? null, this.host.getApprovedApiHost?.() ?? null);
    return { engine: 'api', found: ready.ready, ...(ready.error ? { error: ready.error } : {}) };
  }

  private async refreshEngine(): Promise<void> {
    const { engine, cliPaths } = this.host.settings;
    const before = this.status;
    if (engine === 'api') {
      this.status = this.apiStatus();
      if (this.body && (before?.engine !== this.status.engine || before?.found !== this.status.found)) this.render();
      return;
    }
    try {
      this.status = this.host.getEngineStatus
        ? await this.host.getEngineStatus(engine, true)
        : await detectCli(engine, cliPaths?.[engine] ?? '');
    } catch (error: unknown) {
      this.status = { engine, found: false, error: errorMessage(error) };
    }
    const changed = before?.engine !== this.status.engine || before?.found !== this.status.found || before?.version !== this.status.version;
    if (this.body && changed) this.render();
  }

  /** Re-render the active step, keeping keyboard focus on the same control when it has a key. */
  private render(focusHeading = false): void {
    const key = activeFocusKey(this.contentEl);
    const { contentEl } = this;
    contentEl.empty();
    renderStepper(this, contentEl);
    this.body = contentEl.createDiv({ cls: 'vaultcraft-step' });
    const heading = this.body.createEl('h2', { cls: 'vaultcraft-sr', text: STEP_HEADINGS[this.current.step] ?? '', attr: { tabindex: '-1' } });
    errorList(this.body, this.current.errors);
    const steps = [renderMaterials, renderVault, renderDetails];
    steps[this.current.step]?.(this, this.body);
    const keyed = key ? contentEl.querySelector<HTMLElement>(`[data-focus-key="${key}"]`) : null;
    if (keyed) keyed.focus();
    else if (focusHeading) heading.focus();
  }

  startBuild(): void {
    if (this.starting || buildGate(this).disabled) return;
    this.starting = true;
    void this.build().finally(() => { this.starting = false; });
  }

  private async build(): Promise<void> {
    if (this.host.isRunning?.()) {
      new Notice('A build is already running. Wait for it to finish or stop it first.');
      return;
    }
    // The engine may have changed in settings since the last check: look again before spending anything.
    await this.refreshEngine();
    const gate = buildGate(this);
    if (gate.disabled) {
      new Notice(gate.reason);
      return;
    }
    const s = this.current;
    const draft = { ...s.intake, sources: sourcePaths(s, s.intake.outputFolder.trim()) };
    const result = validateIntake(draft, this.app.vault.configDir);
    if (!result.ok) {
      this.commit({ ...goToStep(s, firstErrorStep(result.errors)), errors: result.errors }, true);
      return;
    }
    this.busy = true;
    this.commit({ ...s, errors: [] }, true);
    let copied: readonly string[] = [];
    // Count before copying sources in: a folder that already holds notes is grown, not rebuilt.
    const mode = (countNotes(this.app, result.intake.outputFolder) ?? 0) > 0 ? 'INCREMENTAL' : 'BOOTSTRAP';
    try {
      const sources = await materialise(this.app, s.materials, result.intake.outputFolder);
      copied = sources.filter((_, i) => s.materials[i]?.origin === 'os');
      const intake = { ...result.intake, outputFolder: normalizePath(result.intake.outputFolder), sources };
      const vaultRoot = vaultRootPath(this.app);
      const pluginDir = this.host.pluginDir ?? join(this.app.vault.configDir, 'plugins', 'vaultcraft');
      const skillDir = join(vaultRoot, pluginDir, 'skill');
      const restoreSkill = (): Promise<unknown> => ensureSkill(SKILL_FILES, skillDir, nodeSkillFs, join(vaultRoot, pluginDir));
      await restoreSkill();
      const prompt = buildHandoffPrompt(intake, skillDir, vaultRoot, this.app.vault.configDir, mode);
      const job: EngineJob = { prompt, vaultRoot, outputFolder: intake.outputFolder, sources, skillDir, configDir: this.app.vault.configDir };
      if (!this.host.startRun) throw new Error('This build cannot run here.');
      if (!this.host.startRun(job, statusForEngine(this.status, this.host.settings.engine), restoreSkill)) throw new Error('A build is already running. Wait for it to finish or stop it first.');
      this.close();
    } catch (error: unknown) {
      new Notice(errorMessage(error));
      await removeCopies(this.app, copied);
      this.busy = false;
      if (this.body) this.render();
    }
  }
}

function activeFocusKey(root: HTMLElement): string | null {
  const active = root.ownerDocument.activeElement;
  return active !== null && active.instanceOf(HTMLElement) && root.contains(active) ? active.getAttribute('data-focus-key') : null;
}
