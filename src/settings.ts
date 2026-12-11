import { App, PluginSettingTab, Setting } from 'obsidian';
import type VaultcraftPlugin from './main';
import { ENGINES, type Engine } from './intake';

export interface VaultcraftSettings {
  engine: Engine;
  /** Empty string means auto-detect. */
  cliPath: string;
  defaultOutputParent: string;
}

export const DEFAULT_SETTINGS: VaultcraftSettings = {
  engine: 'claude',
  cliPath: '',
  defaultOutputParent: 'vaultcraft',
};

export function isEngine(value: unknown): value is Engine {
  return typeof value === 'string' && (ENGINES as readonly string[]).includes(value);
}

const ENGINE_LABELS: Readonly<Record<Engine, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
};

/** Trim; reject empty, absolute, or parent-escaping paths and fall back to the default. */
export function sanitizeOutputParent(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!trimmed || trimmed.startsWith('/') || /^[A-Za-z]:/.test(trimmed)) return DEFAULT_SETTINGS.defaultOutputParent;
  if (trimmed.split('/').some((part) => part === '..')) return DEFAULT_SETTINGS.defaultOutputParent;
  return trimmed;
}

export class VaultcraftSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: VaultcraftPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    this.addEngine(containerEl);
    this.addCliPath(containerEl);
    this.addOutputParent(containerEl);
  }

  private addEngine(el: HTMLElement): void {
    new Setting(el)
      .setName('Engine')
      .setDesc('Command line tool that builds the vault.')
      .addDropdown((dd) => {
        for (const e of ENGINES) dd.addOption(e, ENGINE_LABELS[e]);
        dd.setValue(this.plugin.settings.engine).onChange(async (value) => {
          if (!isEngine(value)) return;
          await this.plugin.updateSettings({ engine: value });
        });
      });
  }

  private addCliPath(el: HTMLElement): void {
    new Setting(el)
      .setName('Command line path')
      .setDesc('Leave empty to detect automatically.')
      .addText((text) =>
        text
          .setPlaceholder('/usr/local/bin/claude')
          .setValue(this.plugin.settings.cliPath)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ cliPath: value.trim() });
          }),
      );
  }

  private addOutputParent(el: HTMLElement): void {
    new Setting(el)
      .setName('Default output folder')
      .setDesc('Parent folder for new vaults, relative to this vault.')
      .addText((text) =>
        text
          .setPlaceholder('vaultcraft')
          .setValue(this.plugin.settings.defaultOutputParent)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ defaultOutputParent: sanitizeOutputParent(value) });
          }),
      );
  }
}
