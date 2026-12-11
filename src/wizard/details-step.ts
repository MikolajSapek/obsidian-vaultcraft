import { Setting } from 'obsidian';
import { buildGate, type StepCtx } from './ctx';
import { countNotes } from './build';
import { existingFolderNotice, goToStep, patchIntake, withName, outputFor, type WizardState } from './state';
import { actionButton, card, markTextRows } from './ui';

const NO_RUSH = 'no rush';

/** Commit without re-rendering, then refresh the summary. */
type Quiet = (next: WizardState) => void;

function addText(
  parent: HTMLElement, name: string, value: string, placeholder: string,
  onInput: (v: string) => void,
): HTMLInputElement {
  let input!: HTMLInputElement;
  new Setting(parent).setName(name).addText((t) => {
    input = t.inputEl;
    t.setPlaceholder(placeholder).setValue(value).onChange(onInput);
  });
  return input;
}

function renderDeadline(ctx: StepCtx, parent: HTMLElement, quiet: Quiet): void {
  const noRush = ctx.state.intake.deadline === NO_RUSH;
  const setting = new Setting(parent).setName('Deadline').setDesc('Optional. Shapes how the notes are prioritised.');
  const date = setting.controlEl.createEl('input', {
    cls: 'vaultcraft-date', attr: { type: 'date', 'aria-label': 'Deadline date' },
  });
  date.value = noRush ? '' : ctx.state.intake.deadline;
  date.disabled = noRush;
  ctx.listen(date, 'input', () => quiet(patchIntake(ctx.state, { deadline: date.value })));
  const label = setting.controlEl.createEl('label', { cls: 'vaultcraft-check' });
  const box = label.createEl('input', { attr: { type: 'checkbox' } });
  box.checked = noRush;
  label.createSpan({ text: 'No rush' });
  ctx.listen(box, 'change', () =>
    ctx.commit(patchIntake(ctx.state, { deadline: box.checked ? NO_RUSH : '' }), true));
}

function renderForm(ctx: StepCtx, parent: HTMLElement, quiet: Quiet): void {
  const i = ctx.state.intake;
  const body = card(parent, 'About this vault', 'Name it and say what it is for.');
  let outputInput: HTMLInputElement | null = null;
  addText(body, 'Name', i.name, 'NLP', (v) => {
    const next = withName(ctx.state, v, ctx.defaultOutputParent);
    quiet(next);
    if (outputInput) outputInput.value = next.intake.outputFolder;
  });
  addText(body, 'Goal', i.goal, 'Pass the exam', (v) => quiet(patchIntake(ctx.state, { goal: v })));
  addText(body, 'Priority topics', i.priorityTopics, 'Leave empty to extract from materials',
    (v) => quiet(patchIntake(ctx.state, { priorityTopics: v })));
  renderDeadline(ctx, body, quiet);
  outputInput = addText(body, 'Output folder', i.outputFolder, outputFor(ctx.defaultOutputParent, 'Name'),
    (v) => quiet({ ...patchIntake(ctx.state, { outputFolder: v }), outputEdited: true }));
}

function summary(ctx: StepCtx): string {
  const { intake, materials } = ctx.state;
  const n = materials.length;
  const type = intake.vaultType.charAt(0).toUpperCase() + intake.vaultType.slice(1);
  return [
    `${n} file${n === 1 ? '' : 's'}.`,
    `${type} vault, ${intake.format.toLowerCase()}, ${intake.language}.`,
    `Saved to ${intake.outputFolder || '(no folder yet)'}.`,
  ].join(' ');
}

function folderNotice(ctx: StepCtx): string | null {
  return existingFolderNotice(countNotes(ctx.app, ctx.state.intake.outputFolder));
}

export function renderDetails(ctx: StepCtx, parent: HTMLElement): void {
  let refresh = (): void => undefined;
  const quiet: Quiet = (next) => {
    ctx.commit(next, false);
    refresh();
  };
  renderForm(ctx, parent, quiet);
  markTextRows(parent);
  const warnEl = parent.createDiv({ cls: 'vaultcraft-warning', attr: { role: 'status' } });
  const sumEl = card(parent, 'Summary').createDiv({ cls: 'vaultcraft-summary', text: summary(ctx) });
  refresh = () => {
    sumEl.setText(summary(ctx));
    const notice = folderNotice(ctx);
    warnEl.setText(notice ?? '');
    warnEl.toggleClass('is-empty', notice === null);
  };
  refresh();
  if (ctx.apiNote) parent.createDiv({ cls: 'vaultcraft-hint', text: ctx.apiNote });
  const foot = parent.createDiv({ cls: 'vaultcraft-footer' });
  actionButton(ctx, foot, 'Back', () => ctx.commit(goToStep(ctx.state, 1), true), 'vaultcraft-link');
  const gate = buildGate(ctx);
  if (gate.disabled) foot.createSpan({ cls: 'vaultcraft-hint', text: gate.reason });
  const st = ctx.engine.status;
  if (gate.disabled && st !== null && !st.found) {
    actionButton(ctx, foot, 'Change', () => ctx.openSettings(), 'vaultcraft-link vaultcraft-link-inline');
  }
  const build = actionButton(ctx, foot, 'Build vault', () => ctx.startBuild(), 'vaultcraft-btn mod-cta');
  build.disabled = gate.disabled;
}
