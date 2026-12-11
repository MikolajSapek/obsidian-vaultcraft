import { setIcon } from 'obsidian';

/** Name, state, and the label shown when it is not satisfied (default "Missing"). */
export type Check = readonly [name: string, ok: boolean, off?: string];

/** Readiness list: the success colour is on the icon only, the words stay in the normal text colour. */
export function paintChecks(host: HTMLElement, checks: readonly Check[], title = true): void {
  host.empty();
  host.toggleClass('is-ready', checks.every(([, ok]) => ok));
  if (title) host.createDiv({ cls: 'vaultcraft-readiness-title', text: 'Readiness' });
  const list = host.createEl('ul', { cls: 'vaultcraft-checks' });
  for (const [name, ok, off] of checks) {
    const li = list.createEl('li', { cls: ok ? 'is-ok' : 'is-missing' });
    const icon = li.createSpan({ cls: 'vaultcraft-check-icon', attr: { 'aria-hidden': 'true' } });
    setIcon(icon, ok ? 'check' : 'minus');
    li.createSpan({ cls: 'vaultcraft-check-label', text: name });
    li.createSpan({ cls: 'vaultcraft-check-state', text: ok ? 'Ready' : (off ?? 'Missing') });
  }
}
