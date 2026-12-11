import { Setting, type DropdownComponent } from 'obsidian';
import type { StepCtx } from './ctx';
import {
  DEPTHS, FLASHCARDS, FORMATS, LANGUAGES, STYLES, TEMPLATES, VAULT_TYPES, type Intake, type VaultType,
} from '../intake';
import { optionLabel } from './option-labels';
import { goToStep, patchIntake, toggleStyle, vaultStepError, withType } from './state';
import { actionButton, card } from './ui';

const TYPE_TEXT: Readonly<Record<VaultType, readonly [string, string]>> = {
  studies: ['Studies', 'Exam prep from lectures and readings'],
  work: ['Work', 'Project docs, meetings and decisions'],
  research: ['Research', 'Papers and literature notes'],
  personal: ['Personal', 'Hobbies, skills and side projects'],
  reference: ['Reference', 'Technical docs you look up often'],
  teaching: ['Teaching', 'Course prep and lesson material'],
};

const hasTemplates = (t: VaultType): boolean => t === 'studies' || t === 'teaching';

function isOneOf<T extends string>(list: readonly T[], v: string): v is T {
  return (list as readonly string[]).includes(v);
}

function renderTypes(ctx: StepCtx, parent: HTMLElement): void {
  const body = card(parent, 'Vault type', 'Sets sensible defaults for everything below.');
  const grid = body.createDiv({ cls: 'vaultcraft-types', attr: { role: 'group', 'aria-label': 'Vault type' } });
  for (const type of VAULT_TYPES) {
    const [title, desc] = TYPE_TEXT[type];
    const on = ctx.state.intake.vaultType === type;
    const b = grid.createEl('button', {
      cls: `vaultcraft-type${on ? ' is-selected' : ''}`,
      attr: { type: 'button', 'aria-pressed': String(on), 'data-focus-key': `type-${type}` },
    });
    b.createSpan({ cls: 'vaultcraft-type-title', text: title });
    b.createSpan({ cls: 'vaultcraft-type-desc', text: desc });
    ctx.listen(b, 'click', () => ctx.commit(withType(ctx.state, type), true));
  }
}

function dropdown<T extends string>(
  ctx: StepCtx, parent: HTMLElement, name: string, list: readonly T[], value: T,
  key: keyof Intake,
): void {
  new Setting(parent).setName(name).addDropdown((dd: DropdownComponent) => {
    for (const item of list) dd.addOption(item, optionLabel(key, item));
    dd.setValue(value).onChange((v) => {
      if (isOneOf(list, v)) ctx.commit(patchIntake(ctx.state, { [key]: v }), false);
    });
  });
}

function renderChoices(ctx: StepCtx, parent: HTMLElement): void {
  const i = ctx.state.intake;
  const body = card(parent, 'Note style', 'How the notes are written.');
  dropdown(ctx, body, 'Format', FORMATS, i.format, 'format');
  dropdown(ctx, body, 'Depth', DEPTHS, i.depth, 'depth');
  dropdown(ctx, body, 'Language', LANGUAGES, i.language, 'language');
  if (hasTemplates(i.vaultType)) dropdown(ctx, body, 'Templates', TEMPLATES, i.templates, 'templates');
  dropdown(ctx, body, 'Flashcards', FLASHCARDS, i.flashcards, 'flashcards');
}

function renderStyles(ctx: StepCtx, parent: HTMLElement): void {
  const body = card(parent, 'Explanation styles', 'Pick the ways concepts get explained.');
  const row = body.createDiv({ cls: 'vaultcraft-chips', attr: { role: 'group', 'aria-label': 'Explanation styles' } });
  for (const style of STYLES) {
    const on = ctx.state.intake.styles.includes(style);
    const chip = row.createEl('button', {
      cls: `vaultcraft-chip${on ? ' is-on' : ''}`, text: optionLabel('styles', style),
      attr: { type: 'button', 'aria-pressed': String(on), 'data-focus-key': `style-${style}` },
    });
    ctx.listen(chip, 'click', () => ctx.commit(toggleStyle(ctx.state, style), true));
  }
}

export function renderVault(ctx: StepCtx, parent: HTMLElement): void {
  renderTypes(ctx, parent);
  renderChoices(ctx, parent);
  renderStyles(ctx, parent);
  const foot = parent.createDiv({ cls: 'vaultcraft-footer' });
  actionButton(ctx, foot, 'Back', () => ctx.commit(goToStep(ctx.state, 0), true), 'vaultcraft-link');
  const blocker = vaultStepError(ctx.state);
  if (blocker) foot.createSpan({ cls: 'vaultcraft-hint', text: blocker });
  const next = actionButton(ctx, foot, 'Next', () => ctx.commit(goToStep(ctx.state, 2), true), 'vaultcraft-btn mod-cta');
  next.disabled = blocker !== null;
}
