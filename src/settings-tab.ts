import { App, Notice, PluginSettingTab, SecretComponent, Setting, setIcon } from 'obsidian';
import type { EngineStatus } from './cli-detect';
import {
  API_PRESETS, PRESET_INFO, PROVIDER_LABELS, SECRET_PREFIX, apiHost, defaultsFor, hostNeedsApproval, isOwnSecretName, validateBaseUrl, type ApiPreset, type ApiProvider, type ApiSettings,
  checkApiSettings,
} from './engine/api/config';
import { createObsidianApiDeps } from './engine/api/obsidian-deps';
import { apiReadiness } from './engine/api/readiness';
import { testConnection } from './engine/api/test-connection';
import type { EngineId } from './engine/types';
import type { Engine } from './intake';
import type VaultcraftPlugin from './main';
import { markTextRows } from './wizard/ui';
import { CLAUDE_MODELS, ENGINE_IDS, ENGINE_LABELS, parseBudgetInput, sanitizeOutputParent } from './settings-model';

type MainTab = 'general' | 'engines';

interface TabItem<T extends string> { readonly id: T; readonly label: string }

const MAIN_TABS: readonly TabItem<MainTab>[] = [
  { id: 'general', label: 'General' },
  { id: 'engines', label: 'Engines' },
];
const ENGINE_TABS: readonly TabItem<EngineId>[] = ENGINE_IDS.map((id) => ({ id, label: ENGINE_LABELS[id] }));

const STEPS = [
  'Pick an engine on the Engines tab and check it is ready.',
  'Open the Build vault window from the crystal icon or the "Build vault" command.',
  'Drop your slides, notes or papers and select Build vault.',
];

let uid = 0;

/** Name, state, and the label shown when it is not satisfied (default "Missing"). */
type Check = readonly [name: string, ok: boolean, off?: string];

/** Readiness list: the success colour is on the icon only, the words stay in the normal text colour. */
function paintChecks(host: HTMLElement, checks: readonly Check[]): void {
  host.empty();
  host.toggleClass('is-ready', checks.every(([, ok]) => ok));
  host.createDiv({ cls: 'vaultcraft-readiness-title', text: 'Readiness' });
  const list = host.createEl('ul', { cls: 'vaultcraft-checks' });
  for (const [name, ok, off] of checks) {
    const li = list.createEl('li', { cls: ok ? 'is-ok' : 'is-missing' });
    const icon = li.createSpan({ cls: 'vaultcraft-check-icon', attr: { 'aria-hidden': 'true' } });
    setIcon(icon, ok ? 'check' : 'minus');
    li.createSpan({ cls: 'vaultcraft-check-label', text: name });
    li.createSpan({ cls: 'vaultcraft-check-state', text: ok ? 'Ready' : (off ?? 'Missing') });
  }
}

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
  new Setting(head).setName(title).setDesc(desc).setHeading();
  return el.createDiv({ cls: 'vaultcraft-card-body' });
}

export class VaultcraftSettingTab extends PluginSettingTab {
  private mainTab: MainTab = 'general';
  private engineTab: EngineId;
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
    markTextRows(panel);
  }

  private renderGeneral(panel: HTMLElement): void {
    const start = card(panel, 'Get started', 'Turn your files into a linked vault.');
    const steps = start.createEl('ol', { cls: 'vaultcraft-steps' });
    for (const step of STEPS) steps.createEl('li', { text: step });
    new Setting(start)
      .setName('Build vault')
      .setDesc('Open the Build vault window now.')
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
            await this.plugin.updateSettings({ defaultOutputParent: sanitizeOutputParent(value, this.app.vault.configDir) });
          }));
  }

  private runBuildCommand(): void {
    const commands = (this.app as unknown as { commands?: { executeCommandById(id: string): boolean } }).commands;
    if (!commands?.executeCommandById('vaultcraft:build-vault')) new Notice('Could not open the Build vault window.');
  }

  private renderEngines(panel: HTMLElement): void {
    const sub = panel.createDiv({ cls: 'vaultcraft-subtabs' });
    const body = panel.createDiv({ cls: 'vaultcraft-subpanel', attr: { role: 'tabpanel' } });
    renderTabs(sub, 'Engines', ENGINE_TABS, this.engineTab, body, (id) => {
      this.engineTab = id;
      this.renderEngine(body, id);
    });
  }

  /** Card head shared by every engine: name, status dot, collapse chevron and the "active engine" toggle. */
  private engineHead(body: HTMLElement, engine: EngineId, hint: string): {
    versionEl: HTMLElement; dot: HTMLElement; details: HTMLElement;
  } {
    const label = ENGINE_LABELS[engine];
    const active = this.plugin.settings.engine === engine;
    const engineCard = body.createDiv({ cls: 'vaultcraft-card' });
    const head = engineCard.createDiv({ cls: 'vaultcraft-engine-head' });
    const title = head.createDiv({ cls: 'vaultcraft-engine-title' });
    title.createSpan({ cls: 'vaultcraft-engine-name', text: label });
    const versionEl = title.createSpan({ cls: 'vaultcraft-mono' });
    title.createSpan({ cls: 'vaultcraft-muted', text: hint });
    const dot = title.createSpan({ cls: 'vaultcraft-dot', attr: { 'aria-hidden': 'true' } });
    setIcon(dot, 'circle');
    const controls = head.createDiv({ cls: 'vaultcraft-engine-controls' });
    const chevron = controls.createEl('button', {
      cls: 'vaultcraft-chevron',
      attr: { type: 'button', 'aria-expanded': 'true', 'aria-label': `Show details for ${label}` },
    });
    setIcon(chevron, 'chevron-down');
    if (active) {
      controls.createSpan({ cls: 'vaultcraft-active-label', text: 'Active' });
    } else {
      const use = controls.createEl('button', {
        text: 'Use this engine',
        attr: { type: 'button', 'aria-label': `Use ${label} as the active engine` },
      });
      use.addEventListener('click', () => {
        void this.plugin.updateSettings({ engine }).then(() => this.renderEngine(body, engine));
      });
    }

    const details = engineCard.createDiv({ cls: 'vaultcraft-card-body' });
    chevron.addEventListener('click', () => {
      const open = chevron.getAttribute('aria-expanded') !== 'true';
      chevron.setAttribute('aria-expanded', String(open));
      details.toggleClass('is-collapsed', !open);
      chevron.toggleClass('is-collapsed', !open);
    });
    return { versionEl, dot, details };
  }

  private renderEngine(body: HTMLElement, engine: EngineId): void {
    if (engine === 'api') this.renderApi(body);
    else this.renderCli(body, engine);
    markTextRows(body);
  }

  private renderCli(body: HTMLElement, engine: Engine): void {
    const renderId = ++this.renderId;
    body.empty();
    const settings = this.plugin.settings;
    const { versionEl, dot, details } = this.engineHead(body, engine, 'Detected automatically');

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
    new Setting(details).setName('Detect again').setDesc('Look for the CLI again, for example after installing or updating it.')
      .addButton((btn) => btn.setButtonText('Check again').onClick(() => {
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
      const checks: readonly Check[] = [
        ['Engine active', this.plugin.settings.engine === engine, 'Off'],
        ['CLI found', Boolean(status?.path)],
        ['Version readable', version !== ''],
      ];
      paintChecks(readiness, checks);
    };
    const load = async (force: boolean): Promise<void> => {
      const status = await this.plugin.getEngineStatus(engine, force);
      if (renderId === this.renderId) paint(status);
    };
    paint(undefined);
    void load(false);

    const modelSetting = new Setting(details).setName('Model');
    if (engine === 'claude') {
      modelSetting.setDesc('Model for builds. Default uses your Claude Code setting.').addDropdown((dd) => {
        for (const m of CLAUDE_MODELS) dd.addOption(m.value, m.label);
        dd.setValue(settings.models.claude).onChange(async (value) => {
          await this.plugin.updateSettings({ models: { ...this.plugin.settings.models, claude: value } });
        });
      });
    } else {
      modelSetting.setDesc('Model for builds. Leave empty to use the Codex default, or enter a model id.').addText((text) =>
        text.setPlaceholder('Default').setValue(settings.models.codex).onChange(async (value) => {
          await this.plugin.updateSettings({ models: { ...this.plugin.settings.models, codex: value.trim() } });
        }));
    }
  }

  private renderApi(body: HTMLElement): void {
    const renderId = ++this.renderId;
    body.empty();
    const { dot, details } = this.engineHead(body, 'api', 'Bring your own key');
    const cur = (): ApiSettings => this.plugin.settings.api;
    const save = (patch: Partial<ApiSettings>): Promise<void> => this.plugin.updateSettings({ api: { ...cur(), ...patch } });
    const refill = async (patch: Partial<ApiSettings>): Promise<void> => {
      await save(patch);
      if (renderId === this.renderId) {
        this.renderApi(body);
        markTextRows(body);
      }
    };

    new Setting(details).setName('Provider').setDesc('Anthropic, or any server that speaks the OpenAI chat API.')
      .addDropdown((dd) => {
        for (const [id, text] of Object.entries(PROVIDER_LABELS)) dd.addOption(id, text);
        dd.setValue(cur().provider).onChange((value) => {
          const provider = value as ApiProvider;
          void refill({ provider, ...defaultsFor(provider, cur().preset) });
        });
      });
    if (cur().provider === 'openai-compatible') {
      new Setting(details).setName('Preset').setDesc('Fills in the base URL. Type the model id yourself: vaultcraft ships no default for OpenAI, OpenRouter or Ollama.')
        .addDropdown((dd) => {
          for (const id of API_PRESETS) dd.addOption(id, PRESET_INFO[id].label);
          dd.setValue(cur().preset).onChange((value) => {
            const preset = value as ApiPreset;
            void refill({ preset, ...defaultsFor('openai-compatible', preset) });
          });
        });
    }
    const urlSetting = new Setting(details).setName('Base URL')
      .setDesc('https only. http is allowed for localhost and 127.0.0.1.');
    const urlError = details.createDiv({ cls: 'vaultcraft-field-error', attr: { role: 'alert' } });
    urlSetting.addText((text) => text
      .setPlaceholder(defaultsFor(cur().provider, cur().preset).baseUrl || 'https://api.example.com/v1')
      .setValue(cur().baseUrl)
      .onChange(async (value) => {
        const check = validateBaseUrl(value, cur().provider);
        urlError.setText(check.ok ? '' : check.error);
        urlError.toggleClass('is-empty', check.ok);
        if (check.ok) await save({ baseUrl: check.url });
        paintHost();
        paint();
      }));
    urlError.addClass('is-empty');
    const hostRow = details.createDiv({ cls: 'vaultcraft-host-approval' });
    const paintHost = (): void => {
      hostRow.empty();
      if (!hostNeedsApproval(cur(), this.plugin.getApprovedApiHost())) return;
      const host = apiHost(cur().baseUrl);
      new Setting(hostRow).setName('Approve this host')
        .setDesc(`${host || 'This address'} is not a provider vaultcraft knows. Your API key is sent there only after you approve it on this device. Settings can sync between devices, so check that you trust this address.`)
        .addButton((btn) => btn.setButtonText(`Approve ${host}`).setCta().setDisabled(host === '').onClick(() => {
          this.plugin.approveApiHost(host);
          new Notice(`Approved ${host} on this device.`);
          paintHost();
          paint();
        }));
    };
    new Setting(details).setName('Model')
      .setDesc(cur().provider === 'anthropic'
        ? 'Default is claude-sonnet-5-5. claude-opus-5-5 is stronger and costs about twice as much.'
        : cur().preset === 'ollama' && cur().provider === 'openai-compatible'
          ? 'Required. Type a model you have pulled in Ollama (run "ollama list" to see them).'
          : 'The model id your provider expects. Required before a build.')
      .addText((text) => text
        .setPlaceholder(defaultsFor(cur().provider, cur().preset).model || 'model-id')
        .setValue(cur().model)
        .onChange(async (value) => {
          await save({ model: value.trim() });
          paint();
        }));
    const budgetSetting = new Setting(details).setName('Token budget per run')
      .setDesc('A run stops when input plus output tokens reach this number. Notes written so far are kept.');
    const budgetError = details.createDiv({ cls: 'vaultcraft-field-error is-empty', attr: { role: 'alert' } });
    budgetSetting.addText((text) => text
      .setPlaceholder('2000000')
      .setValue(String(cur().tokenBudget))
      .onChange(async (value) => {
        const n = parseBudgetInput(value);
        budgetError.setText(n === null ? 'Enter a whole number above 0.' : '');
        budgetError.toggleClass('is-empty', n !== null);
        if (n !== null) await save({ tokenBudget: n });
      }));
    new Setting(details).setName('API key')
      .setDesc(`Kept in Obsidian secret storage, never in this plugin's data file. Name it ${SECRET_PREFIX}something: other secrets cannot be used. Optional for a local server.`)
      .addComponent((el) => new SecretComponent(this.app, el)
        .setValue(cur().secretName)
        .onChange(async (name) => {
          if (!isOwnSecretName(name)) {
            new Notice(`Pick or create a secret whose name starts with ${SECRET_PREFIX}.`);
            return;
          }
          await save({ secretName: name });
          paint();
        }));

    const readiness = details.createDiv({ cls: 'vaultcraft-readiness' });
    const paint = (): void => {
      const key = this.plugin.getApiKey();
      const status = apiReadiness(cur(), key, this.plugin.getApprovedApiHost());
      dot.toggleClass('is-ok', status.ready);
      dot.setAttribute('title', status.ready ? 'Ready' : 'Not ready');
      paintChecks(readiness, [
        ['Engine active', this.plugin.settings.engine === 'api', 'Off'],
        ['Settings valid', checkApiSettings(cur()) === null, 'Not valid'],
        ['Host approved', !hostNeedsApproval(cur(), this.plugin.getApprovedApiHost()), 'Not approved'],
        ['API key saved', Boolean(key?.trim())],
      ]);
    };
    paintHost();
    paint();

    const result = details.createDiv({ cls: 'vaultcraft-test-result is-empty', attr: { role: 'status' } });
    new Setting(details).setName('Test connection')
      .setDesc('Sends one tiny request to check the key, URL and model. It costs a fraction of a cent.')
      .addButton((btn) => btn.setButtonText('Test connection').onClick(async () => {
        btn.setDisabled(true);
        result.removeClass('is-empty', 'is-ok', 'is-error');
        result.setText('Testing...');
        const outcome = await testConnection(cur(), this.plugin.getApiKey(), { ...createObsidianApiDeps(this.app), approvedHost: this.plugin.getApprovedApiHost() });
        if (renderId !== this.renderId) return;
        result.setText(outcome.message);
        result.addClass(outcome.ok ? 'is-ok' : 'is-error');
        btn.setDisabled(false);
      }));
  }
}
