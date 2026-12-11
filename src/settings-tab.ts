import { App, Notice, PluginSettingTab, Setting, ToggleComponent, setIcon } from 'obsidian';
import type { EngineStatus } from './cli-detect';
import { ENGINES, type Engine } from './intake';
import type VaultcraftPlugin from './main';
import { CLAUDE_MODELS, ENGINE_LABELS, sanitizeOutputParent } from './settings-model';

type MainTab = 'general' | 'engines';

interface TabItem<T extends string> { readonly id: T; readonly label: string }

const MAIN_TABS: readonly TabItem<MainTab>[] = [
  { id: 'general', label: 'General' },
  { id: 'engines', label: 'Engines' },
];
const ENGINE_TABS: readonly TabItem<Engine>[] = ENGINES.map((id) => ({ id, label: ENGINE_LABELS[id] }));

const STEPS = [
  'Pick an engine on the Engines tab and check it is ready.',
  'Open the vaultcraft panel from the crystal icon or the "Build vault" command.',
  'Drop your slides, notes or papers and press Build.',
];

let uid = 0;

/** Accessible tab list: roving tabindex, arrow keys, selection follows focus. */
function renderTabs<T extends string>(
  parent: HTMLElement, label: string, items: readonly TabItem<T>[], selected: T,
  panel: HTMLElement, onSelect: (id: T) => void,
): void {
  const prefix = `vaultcraft-tab-${uid++}`;
  const list = parent.createDiv({ cls: 'vaultcraft-tablist', attr: { role: 'tablist', 'aria-label': label } });
  const tabs = items.map((item) =>
    list.createEl('button', {
      text: item.label,
      cls: 'vaultcraft-tab',
      attr: { type: 'button', role: 'tab', id: `${prefix}-${item.id}` },
    }));
  const select = (index: number, focus: boolean): void => {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
    });
    const tab = tabs[index];
    const item = items[index];
    if (!tab || !item) return;
    panel.setAttribute('aria-labelledby', tab.id);
    if (focus) tab.focus();
    onSelect(item.id);
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(i, false));
    tab.addEventListener('keydown', (ev: KeyboardEvent) => {
      const last = tabs.length - 1;
      const next: Record<string, number> = {
        ArrowRight: i === last ? 0 : i + 1,
        ArrowLeft: i === 0 ? last : i - 1,
        Home: 0,
        End: last,
      };
      const target = next[ev.key];
      if (target === undefined) return;
      ev.preventDefault();
      select(target, true);
    });
  });
  select(Math.max(0, items.findIndex((it) => it.id === selected)), false);
}

function card(parent: HTMLElement, title: string, desc: string): HTMLElement {
  const el = parent.createDiv({ cls: 'vaultcraft-card' });
  const head = el.createDiv({ cls: 'vaultcraft-card-head' });
  head.createDiv({ cls: 'vaultcraft-card-title', text: title });
  head.createDiv({ cls: 'vaultcraft-card-desc', text: desc });
  return el.createDiv({ cls: 'vaultcraft-card-body' });
}

export class VaultcraftSettingTab extends PluginSettingTab {
  private mainTab: MainTab = 'general';
  private engineTab: Engine;
  /** Bumped on every render so late status replies cannot paint stale DOM. */
  private renderId = 0;

  constructor(app: App, private readonly plugin: VaultcraftPlugin) {
    super(app, plugin);
    this.engineTab = plugin.settings.engine;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass('vaultcraft-settings');
    this.engineTab = this.plugin.settings.engine;
    const panel = createDiv({ cls: 'vaultcraft-panel', attr: { role: 'tabpanel' } });
    renderTabs(containerEl, 'Settings sections', MAIN_TABS, this.mainTab, panel, (id) => {
      this.mainTab = id;
      this.renderMain(panel);
    });
    containerEl.appendChild(panel);
  }

  private renderMain(panel: HTMLElement): void {
    this.renderId++;
    panel.empty();
    if (this.mainTab === 'general') this.renderGeneral(panel);
    else this.renderEngines(panel);
  }

  private renderGeneral(panel: HTMLElement): void {
    const start = card(panel, 'Get started', 'Three steps from files to a linked vault.');
    const steps = start.createEl('ol', { cls: 'vaultcraft-steps' });
    for (const step of STEPS) steps.createEl('li', { text: step });
    new Setting(start)
      .setName('Build vault')
      .setDesc('Open the vaultcraft panel now.')
      .addButton((btn) =>
        btn.setButtonText('Build vault').setCta().onClick(() => this.runBuildCommand()));

    const output = card(panel, 'Output', 'Where new vaults are created.');
    new Setting(output)
      .setName('Default output folder')
      .setDesc('Parent folder for new vaults, relative to this vault.')
      .addText((text) =>
        text
          .setPlaceholder('vaultcraft')
          .setValue(this.plugin.settings.defaultOutputParent)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ defaultOutputParent: sanitizeOutputParent(value) });
          }));
  }

  private runBuildCommand(): void {
    const commands = (this.app as unknown as { commands?: { executeCommandById(id: string): boolean } }).commands;
    if (!commands?.executeCommandById('vaultcraft:build-vault')) new Notice('Could not open the vaultcraft panel.');
  }

  private renderEngines(panel: HTMLElement): void {
    const sub = panel.createDiv({ cls: 'vaultcraft-subtabs' });
    const body = panel.createDiv({ cls: 'vaultcraft-subpanel', attr: { role: 'tabpanel' } });
    renderTabs(sub, 'Engines', ENGINE_TABS, this.engineTab, body, (id) => {
      this.engineTab = id;
      this.renderEngine(body, id);
    });
    panel.createEl('p', { cls: 'vaultcraft-note', text: 'Your own API key mode is planned for version 0.2.' });
  }

  private renderEngine(body: HTMLElement, engine: Engine): void {
    const renderId = ++this.renderId;
    body.empty();
    const settings = this.plugin.settings;
    const label = ENGINE_LABELS[engine];
    const active = settings.engine === engine;

    const engineCard = body.createDiv({ cls: 'vaultcraft-card' });
    const head = engineCard.createDiv({ cls: 'vaultcraft-engine-head' });
    const title = head.createDiv({ cls: 'vaultcraft-engine-title' });
    title.createSpan({ cls: 'vaultcraft-engine-name', text: label });
    const versionEl = title.createSpan({ cls: 'vaultcraft-mono' });
    title.createSpan({ cls: 'vaultcraft-muted', text: 'Detected automatically' });
    const dot = title.createSpan({ cls: 'vaultcraft-dot', attr: { 'aria-hidden': 'true' } });
    setIcon(dot, 'circle');
    const controls = head.createDiv({ cls: 'vaultcraft-engine-controls' });
    const chevron = controls.createEl('button', {
      cls: 'vaultcraft-chevron',
      attr: { type: 'button', 'aria-expanded': 'true', 'aria-label': `Show details for ${label}` },
    });
    setIcon(chevron, 'chevron-down');
    const toggle = new ToggleComponent(controls);
    toggle.toggleEl.setAttribute('aria-label', `Use ${label} as the active engine`);
    toggle.setValue(active).onChange(async (on) => {
      if (on && !active) await this.plugin.updateSettings({ engine });
      this.renderEngine(body, engine);
    });

    const details = engineCard.createDiv({ cls: 'vaultcraft-card-body' });
    chevron.addEventListener('click', () => {
      const open = chevron.getAttribute('aria-expanded') !== 'true';
      chevron.setAttribute('aria-expanded', String(open));
      details.toggleClass('is-collapsed', !open);
      chevron.toggleClass('is-collapsed', !open);
    });

    const pathRow = details.createDiv({ cls: 'vaultcraft-path-row' });
    const cliSetting = new Setting(details).setName('CLI path').setDesc('Leave empty to detect automatically.');
    let pathInput: HTMLInputElement | undefined;
    cliSetting.addText((text) => {
      pathInput = text.inputEl;
      text.setPlaceholder(`/usr/local/bin/${engine}`)
        .setValue(settings.cliPaths[engine])
        .onChange(async (value) => {
          await this.plugin.updateSettings({ cliPaths: { ...this.plugin.settings.cliPaths, [engine]: value.trim() } });
        });
      text.inputEl.addEventListener('blur', () => {
        paint(undefined);
        void load(true);
      });
    });
    const readiness = details.createDiv({ cls: 'vaultcraft-readiness' });
    const versionRow = new Setting(details).setName('Current version');
    versionRow.addButton((btn) => btn.setButtonText('Check again').onClick(() => {
      paint(undefined);
      void load(true);
    }));

    const paint = (status: EngineStatus | undefined): void => {
      const found = status?.found === true;
      const version = status?.version ?? '';
      versionEl.setText(version ? `v${version}` : '');
      dot.toggleClass('is-ok', found);
      dot.setAttribute('title', found ? 'Ready' : 'Not ready');
      pathRow.empty();
      if (status?.path) pathRow.createEl('code', { cls: 'vaultcraft-mono', text: status.path });
      else pathRow.createSpan({ cls: 'vaultcraft-muted', text: status ? (status.error ?? 'Not found') : 'Checking' });
      if (pathInput && status?.path) pathInput.placeholder = status.path;
      versionRow.setDesc(version || (status ? (status.error ?? 'Unknown') : 'Checking'));
      readiness.empty();
      const checks: readonly [string, boolean][] = [
        ['Engine active', this.plugin.settings.engine === engine],
        ['CLI found', Boolean(status?.path)],
        ['Version readable', version !== ''],
      ];
      readiness.toggleClass('is-ready', checks.every(([, ok]) => ok));
      readiness.createDiv({ cls: 'vaultcraft-readiness-title', text: 'Readiness' });
      const list = readiness.createEl('ul', { cls: 'vaultcraft-checks' });
      for (const [name, ok] of checks) {
        const li = list.createEl('li', { cls: ok ? 'is-ok' : 'is-missing' });
        const icon = li.createSpan({ cls: 'vaultcraft-check-icon', attr: { 'aria-hidden': 'true' } });
        setIcon(icon, ok ? 'check' : 'minus');
        li.createSpan({ cls: 'vaultcraft-check-label', text: name });
        li.createSpan({ cls: 'vaultcraft-check-state', text: ok ? 'Ready' : 'Missing' });
      }
    };
    const load = async (force: boolean): Promise<void> => {
      const status = await this.plugin.getEngineStatus(engine, force);
      if (renderId === this.renderId) paint(status);
    };
    paint(undefined);
    void load(false);

    const model = card(body, 'Model', `Model ${label} uses for builds.`);
    const modelSetting = new Setting(model).setName('Model');
    if (engine === 'claude') {
      modelSetting.setDesc('Passed to the CLI as --model.').addDropdown((dd) => {
        for (const m of CLAUDE_MODELS) dd.addOption(m.value, m.label);
        dd.setValue(settings.models.claude).onChange(async (value) => {
          await this.plugin.updateSettings({ models: { ...this.plugin.settings.models, claude: value } });
        });
      });
    } else {
      modelSetting.setDesc('Leave empty for the Codex default. Otherwise enter a model id.').addText((text) =>
        text.setPlaceholder('Default').setValue(settings.models.codex).onChange(async (value) => {
          await this.plugin.updateSettings({ models: { ...this.plugin.settings.models, codex: value.trim() } });
        }));
    }
  }
}
