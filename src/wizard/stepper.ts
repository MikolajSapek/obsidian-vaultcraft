import type { StepCtx } from './ctx';
import { goToStep, STEP_LABELS } from './state';

/** Ordered list of steps. Reached steps are buttons; the current one has aria-current="step". */
export function renderStepper(ctx: StepCtx, parent: HTMLElement): void {
  const { step, reached } = ctx.state;
  const list = parent.createEl('ol', { cls: 'vaultcraft-stepper', attr: { 'aria-label': 'Progress' } });
  STEP_LABELS.forEach((label, i) => {
    const li = list.createEl('li', { cls: 'vaultcraft-stepper-item' });
    if (i === step) li.addClass('is-current');
    if (i < step) li.addClass('is-done');
    const btn = li.createEl('button', { cls: 'vaultcraft-stepper-btn', attr: { type: 'button' } });
    btn.createSpan({ cls: 'vaultcraft-stepper-num', text: String(i + 1) });
    btn.createSpan({ cls: 'vaultcraft-stepper-label', text: label });
    if (i === step) btn.setAttribute('aria-current', 'step');
    if (i > reached) {
      btn.disabled = true;
    } else if (i !== step) {
      ctx.listen(btn, 'click', () => ctx.commit(goToStep(ctx.state, i), true));
    }
  });
}
