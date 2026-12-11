// Small DOM helpers shared by the wizard steps. No innerHTML.
import type { StepCtx } from './ctx';

export function card(parent: HTMLElement, title: string, desc?: string): HTMLElement {
  const el = parent.createDiv({ cls: 'vaultcraft-card' });
  const head = el.createDiv({ cls: 'vaultcraft-card-head' });
  head.createDiv({ cls: 'vaultcraft-card-title', text: title });
  if (desc) head.createDiv({ cls: 'vaultcraft-card-desc', text: desc });
  return el.createDiv({ cls: 'vaultcraft-card-body' });
}

export function actionButton(
  ctx: StepCtx, parent: HTMLElement, text: string, onClick: () => void,
  cls = 'vaultcraft-btn',
): HTMLButtonElement {
  const b = parent.createEl('button', { cls, text, attr: { type: 'button' } });
  ctx.listen(b, 'click', onClick);
  return b;
}

export function errorList(parent: HTMLElement, errors: readonly string[]): void {
  const list = parent.createEl('ul', {
    cls: 'vaultcraft-errors',
    attr: { 'aria-live': 'polite', role: 'status' },
  });
  for (const message of errors) list.createEl('li', { text: message });
  if (errors.length === 0) list.addClass('is-empty');
}

/** Tag setting rows that hold a text input, so CSS can stack them without :has(). */
export function markTextRows(root: HTMLElement): void {
  root.querySelectorAll('.setting-item').forEach((row) => {
    if (row.querySelector('input[type="text"]')) row.addClass('vaultcraft-text-row');
  });
}
