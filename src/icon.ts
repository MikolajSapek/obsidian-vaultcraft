import { addIcon } from 'obsidian';

export const ICON_ID = 'vaultcraft-crystal';

const CRYSTAL_SVG =
  '<g stroke="currentColor" fill="none" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M50 6 L78 28 L78 72 L50 94 L22 72 L22 28 Z"/>' +
  '<path d="M22 28 L50 46 L78 28"/>' +
  '<path d="M50 46 L50 94"/>' +
  '</g>';

export function registerIcon(): void {
  addIcon(ICON_ID, CRYSTAL_SVG);
}
