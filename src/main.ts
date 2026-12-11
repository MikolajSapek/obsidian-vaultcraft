import { Notice, Plugin } from 'obsidian';
import { ICON_ID, registerIcon } from './icon';
import { detectCli, type EngineStatus } from './cli-detect';
import type { Engine } from './intake';
import { VaultcraftSettingTab, parseSettings, type VaultcraftSettings } from './settings';
import { VaultcraftWizard } from './wizard';

const STATUS_TTL_MS = 60_000;

interface CachedStatus { readonly at: number; readonly path: string; readonly status: EngineStatus }

export default class VaultcraftPlugin extends Plugin {
  settings: VaultcraftSettings = parseSettings(null);
  private readonly statusCache = new Map<Engine, CachedStatus>();

  async onload(): Promise<void> {
    await this.loadSettings();
    registerIcon();
    this.addRibbonIcon(ICON_ID, 'Build vault with vaultcraft', () => this.openWizard());
    this.addCommand({ id: 'build-vault', name: 'Build vault', callback: () => this.openWizard() });
    this.addSettingTab(new VaultcraftSettingTab(this.app, this));
  }

  private openWizard(): void {
    try {
      new VaultcraftWizard(this.app, this).open();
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
