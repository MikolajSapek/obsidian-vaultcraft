import { Notice, Plugin } from 'obsidian';
import { ICON_ID, registerIcon } from './icon';
import {
  DEFAULT_SETTINGS, VaultcraftSettingTab, isEngine, sanitizeOutputParent,
  type VaultcraftSettings,
} from './settings';
import { VaultcraftWizard } from './wizard';

function validateStored(raw: unknown): Partial<VaultcraftSettings> {
  if (typeof raw !== 'object' || raw === null) return {};
  const r = raw as Record<string, unknown>;
  const out: { -readonly [K in keyof VaultcraftSettings]?: VaultcraftSettings[K] } = {};
  if (isEngine(r.engine)) out.engine = r.engine;
  if (typeof r.cliPath === 'string') out.cliPath = r.cliPath.trim();
  if (typeof r.defaultOutputParent === 'string') out.defaultOutputParent = sanitizeOutputParent(r.defaultOutputParent);
  return out;
}

export default class VaultcraftPlugin extends Plugin {
  settings: VaultcraftSettings = { ...DEFAULT_SETTINGS };

  async onload(): Promise<void> {
    await this.loadSettings();
    registerIcon();
    this.addRibbonIcon(ICON_ID, 'Build vault with vaultcraft', () => this.openWizard());
    this.addCommand({ id: 'build-vault', name: 'Build vault', callback: () => this.openWizard() });
    this.addSettingTab(new VaultcraftSettingTab(this.app, this));
  }

  private openWizard(): void {
    try {
      new VaultcraftWizard(this.app, this.settings).open();
    } catch (error: unknown) {
      new Notice(error instanceof Error ? error.message : 'Could not open the wizard');
    }
  }

  async loadSettings(): Promise<void> {
    const stored: unknown = await this.loadData();
    this.settings = { ...DEFAULT_SETTINGS, ...validateStored(stored) };
  }

  async updateSettings(patch: Partial<VaultcraftSettings>): Promise<void> {
    this.settings = { ...this.settings, ...patch };
    await this.saveData(this.settings);
  }
}
