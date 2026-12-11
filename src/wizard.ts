import { App, FileSystemAdapter, Modal, Notice, Setting, type DropdownComponent } from 'obsidian';
import {
  DEPTHS, FLASHCARDS, FORMATS, LANGUAGES, STYLES, TEMPLATES, VAULT_TYPES,
  buildHandoffPrompt, defaultIntake, validateIntake,
  type Intake, type Style, type VaultType,
} from './intake';
import type { VaultcraftSettings } from './settings';

const SKILL_DIR_PLACEHOLDER = '<skill dir TBD>';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unexpected error';
}

function includes<T extends string>(list: readonly T[], value: string): value is T {
  return (list as readonly string[]).includes(value);
}

function fillDropdown<T extends string>(
  dd: DropdownComponent, list: readonly T[], current: T, onPick: (v: T) => void,
): void {
  for (const item of list) dd.addOption(item, item);
  dd.setValue(current).onChange((v) => {
    if (includes(list, v)) onPick(v);
  });
}

export class VaultcraftWizard extends Modal {
  private intake: Intake;
  private outputEdited = false;
  private outputInput: HTMLInputElement | null = null;
  private sourcesArea: HTMLTextAreaElement | null = null;
  private errorsEl: HTMLElement | null = null;

  constructor(app: App, private readonly settings: VaultcraftSettings) {
    super(app);
    this.intake = this.withOutput(defaultIntake('studies'));
  }

  onOpen(): void {
    this.modalEl.addClass('vaultcraft-wizard');
    this.render();
  }

  onClose(): void {
    this.outputInput = null;
    this.sourcesArea = null;
    this.errorsEl = null;
    this.contentEl.empty();
  }

  private update(patch: Partial<Intake>): void {
    this.intake = { ...this.intake, ...patch };
  }

  private outputFor(name: string): string {
    const parent = this.settings.defaultOutputParent.trim().replace(/^\/+|\/+$/g, '');
    const trimmed = name.trim().replace(/^\/+/, '');
    return [parent, trimmed].filter(Boolean).join('/');
  }

  private withOutput(intake: Intake): Intake {
    return { ...intake, outputFolder: this.outputFor(intake.name) };
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl('h2', { text: 'Build vault' });
    this.renderChoices(contentEl);
    this.renderStyles(contentEl);
    this.renderDetails(contentEl);
    this.renderSources(contentEl);
    this.errorsEl = contentEl.createEl('ul', { cls: 'vaultcraft-errors' });
    this.renderButtons(contentEl);
  }

  private renderChoices(el: HTMLElement): void {
    new Setting(el).setName('Vault type').addDropdown((dd) =>
      fillDropdown(dd, VAULT_TYPES, this.intake.vaultType, (v) => this.changeType(v)));
    new Setting(el).setName('Format').addDropdown((dd) =>
      fillDropdown(dd, FORMATS, this.intake.format, (v) => this.update({ format: v })));
    new Setting(el).setName('Depth').addDropdown((dd) =>
      fillDropdown(dd, DEPTHS, this.intake.depth, (v) => this.update({ depth: v })));
    new Setting(el).setName('Language').addDropdown((dd) =>
      fillDropdown(dd, LANGUAGES, this.intake.language, (v) => this.update({ language: v })));
    if (this.intake.vaultType === 'studies' || this.intake.vaultType === 'teaching') {
      new Setting(el).setName('Templates').addDropdown((dd) =>
        fillDropdown(dd, TEMPLATES, this.intake.templates, (v) => this.update({ templates: v })));
    }
    new Setting(el).setName('Flashcards').addDropdown((dd) =>
      fillDropdown(dd, FLASHCARDS, this.intake.flashcards, (v) => this.update({ flashcards: v })));
  }

  private changeType(type: VaultType): void {
    const d = defaultIntake(type);
    this.intake = {
      ...this.intake,
      vaultType: type,
      format: d.format,
      depth: d.depth,
      language: d.language,
      templates: d.templates,
      styles: d.styles,
      flashcards: d.flashcards,
      urgency: d.urgency,
    };
    this.render();
  }

  private renderStyles(el: HTMLElement): void {
    el.createEl('h4', { text: 'Explanation styles' });
    for (const style of STYLES) {
      new Setting(el).setName(style).addToggle((t) =>
        t.setValue(this.intake.styles.includes(style)).onChange((on) => this.toggleStyle(style, on)));
    }
  }

  private toggleStyle(style: Style, on: boolean): void {
    const rest = this.intake.styles.filter((s) => s !== style);
    this.update({ styles: on ? [...rest, style] : rest });
  }

  private renderDetails(el: HTMLElement): void {
    this.addText(el, 'Urgency', this.intake.urgency, (v) => this.update({ urgency: v }));
    new Setting(el).setName('Name').addText((t) =>
      t.setValue(this.intake.name).onChange((v) => this.changeName(v)));
    this.addText(el, 'Goal', this.intake.goal, (v) => this.update({ goal: v }));
    this.addText(el, 'Priority topics', this.intake.priorityTopics, (v) => this.update({ priorityTopics: v }));
    this.addText(el, 'Deadline', this.intake.deadline, (v) => this.update({ deadline: v }));
    new Setting(el).setName('Output folder').setDesc('Relative to this vault.').addText((t) => {
      this.outputInput = t.inputEl;
      t.setValue(this.intake.outputFolder).onChange((v) => {
        this.outputEdited = true;
        this.update({ outputFolder: v });
      });
    });
  }

  private addText(el: HTMLElement, name: string, value: string, onChange: (v: string) => void): void {
    new Setting(el).setName(name).addText((t) => t.setValue(value).onChange(onChange));
  }

  private changeName(name: string): void {
    this.update({ name });
    if (this.outputEdited) return;
    const folder = this.outputFor(name);
    this.update({ outputFolder: folder });
    if (this.outputInput) this.outputInput.value = folder;
  }

  private renderSources(el: HTMLElement): void {
    new Setting(el)
      .setName('Sources')
      .setDesc('One vault-relative path per line.')
      .addButton((b) => b.setButtonText('Add current file').onClick(() => this.addCurrentFile()));
    const area = el.createEl('textarea', { cls: 'vaultcraft-sources' });
    area.value = this.intake.sources.join('\n');
    area.addEventListener('input', () => this.readSources());
    this.sourcesArea = area;
  }

  private readSources(): void {
    const lines = (this.sourcesArea?.value ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
    this.update({ sources: lines });
  }

  private addCurrentFile(): void {
    const path = this.app.workspace.getActiveFile()?.path;
    if (!path || !this.sourcesArea) {
      new Notice('No active file');
      return;
    }
    this.sourcesArea.value = [...this.intake.sources, path].join('\n');
    this.readSources();
  }

  private renderButtons(el: HTMLElement): void {
    const row = el.createDiv({ cls: 'vaultcraft-buttons' });
    new Setting(row)
      .addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()))
      .addButton((b) => b.setButtonText('Build').setCta().onClick(() => { void this.build(); }));
  }

  private showErrors(errors: readonly string[]): void {
    const list = this.errorsEl;
    if (!list) return;
    list.empty();
    for (const message of errors) list.createEl('li', { text: message });
  }

  private vaultRootPath(): string {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) {
      throw new Error('This feature needs a local vault on disk');
    }
    return adapter.getBasePath();
  }

  private async build(): Promise<void> {
    try {
      const result = validateIntake(this.intake);
      if (!result.ok) {
        this.showErrors(result.errors);
        return;
      }
      this.showErrors([]);
      const prompt = buildHandoffPrompt(result.intake, SKILL_DIR_PLACEHOLDER, this.vaultRootPath());
      await navigator.clipboard.writeText(prompt);
      new Notice('Engine arrives in the next build. Prompt copied to the clipboard.');
    } catch (error: unknown) {
      new Notice(errorMessage(error));
    }
  }
}
