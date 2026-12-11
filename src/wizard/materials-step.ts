import { FuzzySuggestModal, setIcon, type App, type TFile } from 'obsidian';
import type { StepCtx } from './ctx';
import { ACCEPT_ATTR, extractDrop, keepSupported, wireDropZone } from './drop-zone';
import {
  addMaterials, goToStep, removeMaterial, type Material, type VaultMaterial,
} from './state';
import { missingText } from './engine-text';
import { card, actionButton } from './ui';
import { classify, formatSize } from '../sources';

class VaultFilePicker extends FuzzySuggestModal<TFile> {
  constructor(app: App, private readonly pool: readonly TFile[], private readonly onPick: (f: TFile) => void) {
    super(app);
    this.setPlaceholder('Search slides, notes or papers in this vault');
  }
  getItems(): TFile[] { return [...this.pool]; }
  getItemText(f: TFile): string { return f.path; }
  onChooseItem(f: TFile): void { this.onPick(f); }
}

function vaultMaterial(f: TFile): VaultMaterial | null {
  const kind = classify(f.name);
  if (kind === null) return null;
  return { origin: 'vault', id: `vault:${f.path}`, name: f.name, kind, size: f.stat.size, path: f.path };
}

function osMaterial(file: File): Material | null {
  const kind = classify(file.name);
  if (kind === null) return null;
  return { origin: 'os', id: `os:${file.name}:${file.size}:${file.lastModified}`, name: file.name, kind, size: file.size, file };
}

function compact<T>(xs: readonly (T | null)[]): T[] {
  return xs.filter((x): x is T => x !== null);
}

function addFiles(ctx: StepCtx, files: readonly File[], vaultFiles: readonly TFile[]): void {
  const items = [
    ...compact(keepSupported(files).map(osMaterial)),
    ...compact(keepSupported(vaultFiles).map(vaultMaterial)),
  ];
  ctx.commit(addMaterials(ctx.state, items), true);
}

export function renderEngineStrip(ctx: StepCtx, parent: HTMLElement): void {
  const strip = parent.createDiv({ cls: 'vaultcraft-engine' });
  strip.createSpan({ cls: 'vaultcraft-engine-name', text: `Engine: ${ctx.engine.label}` });
  const st = ctx.engine.status;
  const text = st === null ? 'Checking...' : st.found ? `Ready${st.version ? `, v${st.version.replace(/^v/, '')}` : ''}` : missingText(st);
  const cls = st === null ? 'is-pending' : st.found ? 'is-ready' : 'is-missing';
  const status = strip.createSpan({ cls: `vaultcraft-engine-status ${cls}`, attr: { title: st?.error ?? '' } });
  if (st?.found) setIcon(status.createSpan({ cls: 'vaultcraft-engine-ok', attr: { 'aria-hidden': 'true' } }), 'check');
  status.createSpan({ text });
  actionButton(ctx, strip, 'Change', () => ctx.openSettings(), 'vaultcraft-link');
}

function renderZone(ctx: StepCtx, parent: HTMLElement): void {
  const zone = parent.createDiv({ cls: 'vaultcraft-dropzone' });
  zone.createDiv({ cls: 'vaultcraft-dropzone-title', text: 'Drop slides, notes or papers here' });
  zone.createDiv({ cls: 'vaultcraft-dropzone-sub', text: 'PDF, PPTX, DOCX, Markdown or text' });
  const row = zone.createDiv({ cls: 'vaultcraft-dropzone-actions' });
  const input = zone.createEl('input', {
    cls: 'vaultcraft-file-input',
    attr: { type: 'file', multiple: '', accept: ACCEPT_ATTR, tabindex: '-1', 'aria-hidden': 'true' },
  });
  actionButton(ctx, row, 'Browse files', () => input.click());
  actionButton(ctx, row, 'Pick from vault', () => {
    const pool = ctx.app.vault.getFiles().filter((f) => classify(f.name) !== null);
    new VaultFilePicker(ctx.app, pool, (f) => addFiles(ctx, [], [f])).open();
  });
  ctx.listen(input, 'change', () => {
    addFiles(ctx, Array.from(input.files ?? []), []);
    input.value = '';
  });
  wireDropZone(zone, {
    listen: (el, t, h) => ctx.listen(el, t, h),
    onDrop: (dt) => {
      const d = extractDrop(ctx.app, dt);
      addFiles(ctx, d.files, d.vaultFiles);
    },
  });
}

function renderRow(ctx: StepCtx, list: HTMLElement, m: Material): void {
  const li = list.createEl('li', { cls: 'vaultcraft-file' });
  li.createSpan({ cls: 'vaultcraft-file-type', text: m.kind.toUpperCase() });
  li.createSpan({ cls: 'vaultcraft-file-name', text: m.name, attr: { title: m.origin === 'vault' ? m.path : m.name } });
  li.createSpan({ cls: 'vaultcraft-file-size', text: formatSize(m.size) });
  const rm = li.createEl('button', {
    cls: 'vaultcraft-icon-btn', attr: { type: 'button', 'aria-label': `Remove ${m.name}` },
  });
  setIcon(rm, 'x');
  ctx.listen(rm, 'click', () => ctx.commit(removeMaterial(ctx.state, m.id), true));
}

function renderList(ctx: StepCtx, parent: HTMLElement): void {
  const n = ctx.state.materials.length;
  const body = card(parent, 'Materials', n === 0 ? 'Nothing added yet' : `${n} file${n === 1 ? '' : 's'} added`);
  if (n === 0) {
    body.createDiv({ cls: 'vaultcraft-empty', text: 'No materials yet' });
    return;
  }
  const list = body.createEl('ul', { cls: 'vaultcraft-files' });
  for (const m of ctx.state.materials) renderRow(ctx, list, m);
}

export function renderMaterials(ctx: StepCtx, parent: HTMLElement): void {
  renderEngineStrip(ctx, parent);
  renderZone(ctx, parent);
  renderList(ctx, parent);
  const foot = parent.createDiv({ cls: 'vaultcraft-footer' });
  const empty = ctx.state.materials.length === 0;
  if (empty) foot.createSpan({ cls: 'vaultcraft-hint', text: 'Add at least one file to continue.' });
  const next = actionButton(ctx, foot, 'Next', () => ctx.commit(goToStep(ctx.state, 1), true), 'vaultcraft-btn mod-cta');
  next.disabled = empty;
}
