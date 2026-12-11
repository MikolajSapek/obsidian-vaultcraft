import { Notice, Plugin, type WorkspaceLeaf } from 'obsidian';
import { killAllRuns } from './engine/cli-runner';
import { ICON_ID, registerIcon } from './icon';
import { detectCli, type EngineStatus } from './cli-detect';
import type { Engine } from './intake';
import { VaultcraftSettingTab, parseSettings, type VaultcraftSettings } from './settings';
import { VaultcraftWizard } from './wizard';
import { createObsidianApiDeps } from './engine/api/obsidian-deps';
import { pickRunner } from './engine/registry';
import SKILL_FILES from './engine/skill-files';
import type { EngineJob, EngineRunner } from './engine/types';
import { PROGRESS_VIEW_TYPE, VaultcraftProgressView } from './progress-view';
import { ENGINE_LABELS } from './settings-model';
import { RunSession } from './wizard/run-session';
import { cleanupEmptyOutput, cleanupRun } from './run-cleanup';
import { appCleanupDeps, appEmptyOutputDeps } from './run-cleanup-deps';

const STATUS_TTL_MS = 60_000;
/** Per-device storage (app.saveLocalStorage), never data.json, so a synced vault cannot set it. */
const APPROVED_HOST_KEY = 'vaultcraft-approved-api-host';

interface CachedStatus { readonly at: number; readonly path: string; readonly status: EngineStatus }

export default class VaultcraftPlugin extends Plugin {
  settings: VaultcraftSettings = parseSettings(null);
  private wizard: VaultcraftWizard | null = null;
  /** The current or last build. Lives here so closing the modal or the sidebar view never orphans it. */
  session: RunSession | null = null;
  private readonly statusCache = new Map<Engine, CachedStatus>();

  async onload(): Promise<void> {
    await this.loadSettings();
    registerIcon();
    this.addRibbonIcon(ICON_ID, 'Build vault with vaultcraft', () => this.openWizard());
    this.addCommand({ id: 'build-vault', name: 'Build vault', callback: () => this.openWizard() });
    this.registerView(PROGRESS_VIEW_TYPE, (leaf: WorkspaceLeaf) => new VaultcraftProgressView(leaf, this));
    this.addCommand({ id: 'show-build-progress', name: 'Show build progress', callback: () => { void this.revealProgress(); } });
    this.addSettingTab(new VaultcraftSettingTab(this.app, this));
    // onunload is not reliable when Obsidian quits: end running CLI process groups here too.
    this.registerDomEvent(window, 'beforeunload', () => killAllRuns());
  }

  onunload(): void {
    this.wizard?.close();
    this.wizard = null;
    this.session?.dispose();
    this.session = null;
    killAllRuns();
  }

  /** Vault-relative plugin folder; the skill is unpacked beneath it. */
  get pluginDir(): string {
    return this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
  }

  get engineLabel(): string { return ENGINE_LABELS[this.settings.engine]; }

  /** Engine and model for the progress card, e.g. "Claude Code, haiku". */
  get engineDetail(): string {
    const { engine, models, api } = this.settings;
    const model = engine === 'api' ? api.model : models[engine];
    return model ? `${ENGINE_LABELS[engine]} \u00b7 ${model}` : ENGINE_LABELS[engine];
  }

  /** Read a note for the card's excerpt; null on any failure. */
  async readNote(path: string): Promise<string | null> {
    try { return await this.app.vault.adapter.read(path); } catch { return null; }
  }

  isRunning(): boolean { return this.session?.running ?? false; }

  /** Start a build and show it in the right sidebar. False when one is already running. */
  startRun(job: EngineJob, status: EngineStatus | null, restoreSkill: () => Promise<unknown>): boolean {
    if (this.session?.running) return false;
    this.session?.dispose();
    const { engine } = this.settings;
    const statuses = status ? { [engine]: status } : {};
    // Settings, key and approved host are read per run, so a retry sees the current values.
    const makeRunner = (): EngineRunner => {
      const { models, api } = this.settings;
      return pickRunner({
        engine, models,
        api: engine === 'api'
          ? { settings: api, apiKey: this.getApiKey(), approvedHost: this.getApprovedApiHost(), skill: SKILL_FILES, deps: createObsidianApiDeps(this.app) }
          : undefined,
      }, statuses);
    };
    // Only a folder that does not exist yet was created by this run, so only that one may be trashed when empty.
    const createdByRun = this.app.vault.getAbstractFileByPath(job.outputFolder) === null;
    this.session = new RunSession(job, makeRunner, restoreSkill,
      () => cleanupRun(appCleanupDeps(this.app), job.outputFolder),
      () => cleanupEmptyOutput(appEmptyOutputDeps(this.app), job.outputFolder, createdByRun));
    this.session.start();
    void this.revealProgress();
    return true;
  }

  /** Open (or focus) the build progress view in the right sidebar. */
  async revealProgress(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(PROGRESS_VIEW_TYPE)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      await leaf?.setViewState({ type: PROGRESS_VIEW_TYPE, active: true });
    }
    if (!leaf) return;
    if (leaf.view instanceof VaultcraftProgressView) leaf.view.show();
    await workspace.revealLeaf(leaf);
  }

  private openWizard(): void {
    try {
      this.wizard?.close();
      this.wizard = new VaultcraftWizard(this.app, this);
      this.wizard.open();
    } catch (error: unknown) {
      new Notice(error instanceof Error ? error.message : 'Could not open the wizard');
    }
  }

  async loadSettings(): Promise<void> {
    this.settings = parseSettings(await this.loadData());
  }

  async updateSettings(patch: Partial<VaultcraftSettings>): Promise<void> {
    this.settings = parseSettings({ ...this.settings, ...patch });
    await this.saveData(this.settings);
  }

  /** The API key from SecretStorage, or null. Read at run time, never cached or saved. */
  getApiKey(): string | null {
    return this.app.secretStorage.getSecret(this.settings.api.secretName);
  }

  /** The API host the user approved on this device, or null. Not synced. */
  getApprovedApiHost(): string | null {
    const v: unknown = this.app.loadLocalStorage(APPROVED_HOST_KEY);
    return typeof v === 'string' && v !== '' ? v : null;
  }

  approveApiHost(host: string): void {
    this.app.saveLocalStorage(APPROVED_HOST_KEY, host);
  }

  /** CLI status for an engine, cached for 60 s (and until its CLI path changes). */
  async getEngineStatus(engine: Engine, force = false): Promise<EngineStatus> {
    const path = this.settings.cliPaths[engine];
    const hit = this.statusCache.get(engine);
    if (!force && hit && hit.path === path && Date.now() - hit.at < STATUS_TTL_MS) return hit.status;
    const status = await detectCli(engine, path);
    this.statusCache.set(engine, { at: Date.now(), path, status });
    return status;
  }
}
