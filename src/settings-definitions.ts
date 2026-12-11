// Declarative settings (Obsidian 1.13+). Values route through plugin.updateSettings via the tab's
// getControlValue/setControlValue; rows with live state (status, readiness, buttons) use render.
import { Notice, SecretComponent, setIcon, type App, type Setting, type SettingDefinition, type SettingDefinitionItem } from 'obsidian';
import type { EngineStatus } from './cli-detect';
import {
  API_PRESETS, PRESET_INFO, PROVIDER_LABELS, SECRET_PREFIX, apiHost, defaultsFor, hostNeedsApproval, isOwnSecretName,
  checkApiSettings,
} from './engine/api/config';
import { createObsidianApiDeps } from './engine/api/obsidian-deps';
import { apiReadiness } from './engine/api/readiness';
import { testConnection } from './engine/api/test-connection';
import type { Engine } from './intake';
import type VaultcraftPlugin from './main';
import { API_KEYS, KEY_OUTPUT, cliPathKey, controlError, controlPatch, modelKey, readControl } from './settings-keys';
import { CLAUDE_MODELS, ENGINE_LABELS } from './settings-model';
import { paintChecks, type Check } from './settings-ui';

const STEPS = [
  'Pick an engine below and check it is ready.',
  'Open the Build vault window from the crystal icon or the "Build vault" command.',
  'Drop your slides, notes or papers and select Build vault.',
];

const HOST_NOTE = 'Your API key is sent there only after you approve it on this device. Settings can sync between devices, so check that you trust this address.';

export interface DefinitionHost {
  readonly app: App;
  readonly containerEl: HTMLElement;
  readonly plugin: VaultcraftPlugin;
  /** Rebuild and re-render the definitions (structure or descriptions changed). */
  update(): void;
  /** Re-evaluate visible and disabled predicates in place. */
  refreshDomState(): void;
}

export class SettingsDefinitions {
  /** Live-state painters of the rows currently on screen; each row removes its own on teardown. */
  private readonly painters = new Set<() => void>();
  private readonly statuses = new Map<Engine, EngineStatus>();

  constructor(private readonly host: DefinitionHost) {}

  private get settings() { return this.host.plugin.settings; }
  private get api() { return this.host.plugin.settings.api; }

  getValue(key: string): unknown { return readControl(this.settings, key); }

  async setValue(key: string, value: unknown): Promise<void> {
    const patch = controlPatch(this.settings, key, value, this.host.app.vault.configDir);
    if (!patch) return;
    await this.host.plugin.updateSettings(patch);
    if (key === API_KEYS.provider || key === API_KEYS.preset) this.host.update();
    else this.repaint();
    if (key.startsWith('cliPath:')) void this.loadStatus(key.slice('cliPath:'.length) as Engine, true);
  }

  private repaint(): void {
    for (const paint of this.painters) paint();
    this.host.refreshDomState();
  }

  /** Register a painter for the lifetime of a row; returns the row cleanup. */
  private track(paint: () => void): () => void {
    this.painters.add(paint);
    paint();
    return () => { this.painters.delete(paint); };
  }

  private async loadStatus(engine: Engine, force: boolean): Promise<void> {
    this.statuses.delete(engine);
    this.repaint();
    this.statuses.set(engine, await this.host.plugin.getEngineStatus(engine, force));
    this.repaint();
  }

  build(): SettingDefinitionItem[] {
    return [this.start(), this.output(), this.cliEngine('claude'), this.cliEngine('codex'), this.apiEngine()];
  }

  private start(): SettingDefinitionItem {
    return {
      type: 'group', heading: 'Get started', cls: 'vaultcraft-defs',
      items: [
        {
          name: 'Steps', desc: 'Turn your files into a linked vault.', aliases: ['Get started', 'How it works'],
          render: (setting) => {
            this.host.containerEl.addClass('vaultcraft-settings');
            const steps = setting.infoEl.createEl('ol', { cls: 'vaultcraft-steps' });
            for (const step of STEPS) steps.createEl('li', { text: step });
          },
        },
        {
          name: 'Build vault', desc: 'Open the Build vault window now.',
          render: (setting) => {
            setting.addButton((btn) => btn.setButtonText('Build vault').setCta().onClick(() => this.runBuildCommand()));
          },
        },
      ],
    };
  }

  private output(): SettingDefinitionItem {
    return {
      type: 'group', heading: 'Output', cls: 'vaultcraft-defs',
      items: [{
        name: 'Default output folder', desc: 'Parent folder for new vaults, relative to this vault.',
        aliases: ['Where new vaults are created'],
        control: { type: 'text', key: KEY_OUTPUT, placeholder: 'vaultcraft' },
      }],
    };
  }

  private runBuildCommand(): void {
    const commands = (this.host.app as unknown as { commands?: { executeCommandById(id: string): boolean } }).commands;
    if (!commands?.executeCommandById('vaultcraft:build-vault')) new Notice('Could not open the Build vault window.');
  }

  /** Row at the head of an engine group: status dot, version and the active-engine switch. */
  private engineRow(engine: 'claude' | 'codex' | 'api', desc: string): SettingDefinition {
    const label = ENGINE_LABELS[engine];
    return {
      name: `${label} engine`, desc, aliases: [label, 'Engine', 'Use this engine', 'Active engine'],
      render: (setting) => {
        const version = setting.controlEl.createSpan({ cls: 'vaultcraft-mono' });
        const dot = setting.controlEl.createSpan({ cls: 'vaultcraft-dot', attr: { 'aria-hidden': 'true' } });
        setIcon(dot, 'circle');
        const slot = setting.controlEl.createSpan({ cls: 'vaultcraft-engine-controls' });
        if (this.settings.engine === engine) slot.createSpan({ cls: 'vaultcraft-active-label', text: 'Active' });
        else {
          const use = slot.createEl('button', {
            text: 'Use this engine', attr: { type: 'button', 'aria-label': `Use ${label} as the active engine` },
          });
          use.addEventListener('click', () => {
            void this.host.plugin.updateSettings({ engine }).then(() => this.host.update());
          });
        }
        return this.track(() => {
          const status = engine === 'api' ? undefined : this.statuses.get(engine);
          const ready = engine === 'api'
            ? apiReadiness(this.api, this.host.plugin.getApiKey(), this.host.plugin.getApprovedApiHost()).ready
            : status?.found === true;
          version.setText(status?.version ? `v${status.version}` : '');
          dot.toggleClass('is-ok', ready);
          dot.setAttribute('title', ready ? 'Ready' : 'Not ready');
        });
      },
    };
  }

  private readinessRow(checks: () => readonly Check[]): SettingDefinition {
    return {
      name: 'Readiness', desc: 'Whether this engine can run a build.',
      render: (setting) => {
        setting.settingEl.addClass('vaultcraft-readiness-row');
        const list = setting.controlEl.createDiv({ cls: 'vaultcraft-readiness' });
        return this.track(() => paintChecks(list, checks(), false));
      },
    };
  }

  private cliChecks(engine: Engine): readonly Check[] {
    const status = this.statuses.get(engine);
    return [
      ['Engine active', this.settings.engine === engine, 'Off'],
      ['CLI found', Boolean(status?.path)],
      ['Version readable', (status?.version ?? '') !== ''],
    ];
  }

  private cliEngine(engine: Engine): SettingDefinitionItem {
    const label = ENGINE_LABELS[engine];
    const model: SettingDefinition = engine === 'claude'
      ? {
        name: 'Model', desc: 'Model for builds. Default uses your Claude Code setting.', aliases: ['Claude model'],
        control: { type: 'dropdown', key: modelKey(engine), options: Object.fromEntries(CLAUDE_MODELS.map((m) => [m.value, m.label])) },
      }
      : {
        name: 'Model', desc: 'Model for builds. Leave empty to use the Codex default, or enter a model id.', aliases: ['Codex model'],
        control: { type: 'text', key: modelKey(engine), placeholder: 'Default' },
      };
    return {
      type: 'group', heading: label, cls: 'vaultcraft-defs',
      items: [
        this.engineRow(engine, 'Detected automatically'),
        {
          name: 'CLI path', desc: 'Leave empty to detect automatically.', aliases: [`${label} path`, 'Executable'],
          control: { type: 'text', key: cliPathKey(engine), placeholder: `/usr/local/bin/${engine}` },
        },
        {
          name: 'Detect again', desc: 'Look for the CLI again, for example after installing or updating it.',
          aliases: ['Check again', 'Detected CLI'],
          render: (setting) => {
            const found = setting.infoEl.createDiv({ cls: 'vaultcraft-path-row' });
            setting.addButton((btn) => btn.setButtonText('Check again').onClick(() => { void this.loadStatus(engine, true); }));
            const cleanup = this.track(() => {
              found.empty();
              const status = this.statuses.get(engine);
              if (status?.path) found.createEl('code', { cls: 'vaultcraft-mono', text: status.path });
              else found.createSpan({ cls: 'vaultcraft-muted', text: status ? (status.error ?? 'Not found') : 'Checking' });
            });
            if (!this.statuses.has(engine)) void this.loadStatus(engine, false);
            return cleanup;
          },
        },
        this.readinessRow(() => this.cliChecks(engine)),
        model,
      ],
    };
  }

  private apiEngine(): SettingDefinitionItem {
    return {
      type: 'group', heading: ENGINE_LABELS.api, cls: 'vaultcraft-defs',
      items: [
        this.engineRow('api', 'Bring your own key'),
        {
          name: 'Provider', desc: 'Anthropic, or any server that speaks the OpenAI chat API.',
          control: { type: 'dropdown', key: API_KEYS.provider, options: { ...PROVIDER_LABELS } },
        },
        {
          name: 'Preset',
          desc: 'Fills in the base URL. Type the model id yourself: vaultcraft ships no default for OpenAI, OpenRouter or Ollama.',
          visible: () => this.api.provider === 'openai-compatible',
          control: { type: 'dropdown', key: API_KEYS.preset, options: Object.fromEntries(API_PRESETS.map((id) => [id, PRESET_INFO[id].label])) },
        },
        {
          name: 'Base URL', desc: 'https only. http is allowed for localhost and 127.0.0.1.', aliases: ['Endpoint', 'Server address'],
          control: {
            type: 'text', key: API_KEYS.baseUrl,
            placeholder: defaultsFor(this.api.provider, this.api.preset).baseUrl || 'https://api.example.com/v1',
            validate: (value) => controlError(this.settings, API_KEYS.baseUrl, value),
          },
        },
        this.hostRow(),
        {
          name: 'Model', desc: this.modelDesc(), aliases: ['Model id'],
          control: {
            type: 'text', key: API_KEYS.model,
            placeholder: defaultsFor(this.api.provider, this.api.preset).model || 'model-id',
          },
        },
        {
          name: 'Token budget per run',
          desc: 'A run stops when input plus output tokens reach this number. Notes written so far are kept.',
          aliases: ['Token limit', 'Budget'],
          control: {
            type: 'text', key: API_KEYS.tokenBudget, placeholder: '2000000',
            validate: (value) => controlError(this.settings, API_KEYS.tokenBudget, value),
          },
        },
        this.keyRow(),
        this.readinessRow(() => this.apiChecks()),
        this.testRow(),
      ],
    };
  }

  private modelDesc(): string {
    const { provider, preset } = this.api;
    if (provider === 'anthropic') return 'Default is claude-sonnet-5-5. claude-opus-5-5 is stronger and costs about twice as much.';
    if (preset === 'ollama') return 'Required. Type a model you have pulled in Ollama (run "ollama list" to see them).';
    return 'The model id your provider expects. Required before a build.';
  }

  private apiChecks(): readonly Check[] {
    const key = this.host.plugin.getApiKey();
    const approved = this.host.plugin.getApprovedApiHost();
    return [
      ['Engine active', this.settings.engine === 'api', 'Off'],
      ['Settings valid', checkApiSettings(this.api) === null, 'Not valid'],
      ['Host approved', !hostNeedsApproval(this.api, approved), 'Not approved'],
      ['API key saved', Boolean(key?.trim())],
    ];
  }

  private hostRow(): SettingDefinition {
    return {
      name: 'Approve this host',
      desc: `This address is not a provider vaultcraft knows. ${HOST_NOTE}`,
      visible: () => hostNeedsApproval(this.api, this.host.plugin.getApprovedApiHost()),
      render: (setting: Setting) => {
        let approve: { setButtonText(t: string): unknown; setDisabled(d: boolean): unknown } | undefined;
        setting.addButton((btn) => {
          approve = btn;
          btn.setCta().onClick(() => {
            const host = apiHost(this.api.baseUrl);
            if (!host) return;
            this.host.plugin.approveApiHost(host);
            new Notice(`Approved ${host} on this device.`);
            this.repaint();
          });
        });
        return this.track(() => {
          const host = apiHost(this.api.baseUrl);
          setting.setDesc(`${host || 'This address'} is not a provider vaultcraft knows. ${HOST_NOTE}`);
          approve?.setButtonText(host ? `Approve ${host}` : 'Approve');
          approve?.setDisabled(host === '');
        });
      },
    };
  }

  private keyRow(): SettingDefinition {
    return {
      name: 'API key',
      desc: `Kept in Obsidian secret storage, never in this plugin's data file. Name it ${SECRET_PREFIX}something: other secrets cannot be used. Optional for a local server.`,
      aliases: ['Secret', 'Token'],
      render: (setting) => {
        setting.addComponent((el) => new SecretComponent(this.host.app, el)
          .setValue(this.api.secretName)
          .onChange(async (name) => {
            if (!isOwnSecretName(name)) {
              new Notice(`Pick or create a secret whose name starts with ${SECRET_PREFIX}.`);
              return;
            }
            await this.host.plugin.updateSettings({ api: { ...this.api, secretName: name } });
            this.repaint();
          }));
      },
    };
  }

  private testRow(): SettingDefinition {
    return {
      name: 'Test connection',
      desc: 'Sends one tiny request to check the key, URL and model. It costs a fraction of a cent.',
      render: (setting) => {
        let alive = true;
        const result = setting.infoEl.createDiv({ cls: 'vaultcraft-test-result is-empty', attr: { role: 'status' } });
        setting.addButton((btn) => btn.setButtonText('Test connection').onClick(async () => {
          btn.setDisabled(true);
          result.removeClass('is-empty', 'is-ok', 'is-error');
          result.setText('Testing...');
          const outcome = await testConnection(this.api, this.host.plugin.getApiKey(), {
            ...createObsidianApiDeps(this.host.app), approvedHost: this.host.plugin.getApprovedApiHost(),
          });
          if (!alive) return;
          result.setText(outcome.message);
          result.addClass(outcome.ok ? 'is-ok' : 'is-error');
          btn.setDisabled(false);
        }));
        return () => { alive = false; };
      },
    };
  }
}
