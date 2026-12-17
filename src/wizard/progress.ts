// Build card: status tag, title, canvas, thinking or new notes, result and the run controls.
// Built once, then updated in place so the log scrolls and keyboard focus survives.
import {
  cardMeta, findIndexNote, isArmed, noteFolder, noteTitle, recentNotes, resultLine, statusTag, vaultName,
} from './card-model';
import { firstSentence } from '../prose';
import { keepStopping, type RunState, type RunStatus } from './run-state';
import { ThinkingView } from './thinking-view';
import { formatElapsed, truncate } from './thinking-model';

export interface ProgressHost {
  listen<K extends keyof HTMLElementEventMap>(
    el: HTMLElement, type: K, handler: (ev: HTMLElementEventMap[K]) => void,
  ): void;
  onStop(): void;
  /** `runId` is the run whose end screen was clicked; the session drops a retry aimed at an older run. */
  onRetry(runId: number): void;
  onOpenVault(): void;
  /** Note text for the excerpt; null when it cannot be read. */
  readNote(path: string): Promise<string | null>;
}

export interface ProgressInfo {
  /** "Claude Code", used in labels. */
  readonly engineLabel: string;
  /** Engine and model, shown at the top right. */
  readonly engineDetail: string;
  /** Vault-relative output folder. */
  readonly outputFolder: string;
  /** Number of source files, for the run-time estimate. */
  readonly sourceCount?: number;
  /** Prompt sent to the engine, shown read-only under Details. */
  readonly prompt?: string;
}

const STICK_PX = 24;
const ARM_MS = 450;
const READ_DELAYS_MS = [700, 2500] as const;
const THOUGHT_FALLBACK_MAX = 120;
const EXCERPT_MAX = 160;
const ROWS_BEFORE_NEWEST = 3;

export class ProgressView {
  private readonly root: HTMLElement;
  private readonly tagText: HTMLElement;
  private readonly title: HTMLElement;
  private readonly thinking: ThinkingView;
  private readonly mosaic: HTMLElement;
  private readonly result: HTMLElement;
  private readonly meta: HTMLElement;
  private readonly metaRight: HTMLElement;
  private readonly thinkSection: HTMLElement;
  private readonly thinkText: HTMLElement;
  private readonly notesSection: HTMLElement;
  private readonly notesBox: HTMLElement;
  private readonly log: HTMLElement;
  private readonly errorEl: HTMLElement;
  private readonly foot: HTMLElement;
  private readonly promptBox: HTMLTextAreaElement;
  private readonly excerpts = new Map<string, string>();
  private readonly requested = new Set<string>();
  private blurb: HTMLElement | null = null;
  private seen = 0;
  private shownStatus: RunStatus | null = null;
  private shownFiles = -1;
  private runId = 0;
  private stopping = false;
  private last: RunState | null = null;
  private tick: number | null = null;
  private destroyed = false;
  private readonly sourceCount: number;

  constructor(parent: HTMLElement, private readonly host: ProgressHost, info: ProgressInfo) {
    this.sourceCount = info.sourceCount ?? 0;
    this.root = parent.createDiv({ cls: 'vaultcraft-progress is-running' });
    const top = this.root.createDiv({ cls: 'vaultcraft-progress-top' });
    const tag = top.createDiv({ cls: 'vaultcraft-progress-tag' });
    tag.createSpan({ cls: 'vaultcraft-progress-marker', attr: { 'aria-hidden': 'true' } });
    this.tagText = tag.createSpan();
    top.createSpan({ cls: 'vaultcraft-progress-engine', text: info.engineDetail });
    this.title = this.root.createDiv({ cls: 'vaultcraft-progress-title', text: vaultName(info.outputFolder), attr: { role: 'heading', 'aria-level': '2', tabindex: '-1' } });
    this.root.createDiv({ cls: 'vaultcraft-progress-path', text: info.outputFolder });
    this.thinking = new ThinkingView(this.root);
    this.mosaic = this.root.createDiv({ cls: 'vaultcraft-progress-mosaic', attr: { 'aria-hidden': 'true' } });
    this.result = this.root.createEl('p', { cls: 'vaultcraft-progress-result' });
    const meta = this.root.createDiv({ cls: 'vaultcraft-progress-meta' });
    this.meta = meta.createSpan();
    this.metaRight = meta.createSpan({ cls: 'vaultcraft-progress-meta-right' });
    this.thinkSection = this.root.createDiv({ cls: 'vaultcraft-progress-section' });
    this.thinkSection.createDiv({ cls: 'vaultcraft-progress-k', text: 'Thinking' });
    this.thinkText = this.thinkSection.createEl('p', { cls: 'vaultcraft-progress-think' });
    this.notesSection = this.root.createDiv({ cls: 'vaultcraft-progress-section' });
    this.notesSection.createDiv({ cls: 'vaultcraft-progress-k', text: 'New notes' });
    this.notesBox = this.notesSection.createDiv({ cls: 'vaultcraft-progress-notes' });
    this.errorEl = this.root.createDiv({ cls: 'vaultcraft-progress-error', attr: { role: 'alert' } });
    const details = this.root.createEl('details', { cls: 'vaultcraft-progress-details' });
    details.createEl('summary', { text: 'Details' });
    this.log = details.createDiv({
      cls: 'vaultcraft-progress-log',
      attr: { role: 'log', tabindex: '0', 'aria-label': `${info.engineLabel} output` },
    });
    this.promptBox = details.createEl('textarea', {
      cls: 'vaultcraft-progress-prompt',
      attr: { readonly: '', rows: '4', spellcheck: 'false', 'aria-label': 'Prompt (select and copy)' },
    });
    this.promptBox.value = info.prompt ?? '';
    this.promptBox.hidden = !info.prompt;
    this.host.listen(this.promptBox, 'focus', () => this.promptBox.select());
    this.foot = this.root.createDiv({ cls: 'vaultcraft-footer' });
  }

  update(s: RunState): void {
    if (this.destroyed) return;
    if (s.runId !== this.runId) this.resetForRun(s.runId);
    this.last = s;
    this.stopping = keepStopping(this.stopping, s.status);
    const tag = statusTag(s.status, this.stopping);
    this.tagText.setText(tag.label);
    for (const m of ['is-running', 'is-done', 'is-stopped', 'is-failed'] as const) this.root.toggleClass(m, m === tag.marker);
    this.thinking.sync({ status: s.status, notes: s.notes, phase: s.phase });
    const running = s.status === 'running';
    this.thinkSection.toggleClass('is-hidden', !(running && s.notes === 0));
    this.notesSection.toggleClass('is-hidden', !(running && s.notes > 0));
    this.paintThought(s);
    this.paintMosaic(s);
    this.paintMeta(s);
    this.paintNotes(s);
    const line = resultLine(s.status, this.elapsed(s), s.notes);
    this.result.setText(line);
    this.result.toggleClass('is-hidden', line === '');
    this.root.toggleClass('is-stopped', s.status === 'cancelled');
    this.root.toggleClass('is-failed', s.status === 'failed');
    this.appendLog(s);
    this.errorEl.toggleClass('is-empty', !s.error);
    this.errorEl.setText(s.error ?? '');
    this.syncTimer(running);
    if (s.status !== this.shownStatus) {
      this.shownStatus = s.status;
      this.renderFooter(s);
    }
  }

  /** Release timers and observers; call when the view goes away. */
  destroy(): void {
    this.destroyed = true;
    this.stopTimer();
    this.thinking.destroy();
  }

  markStopping(): void {
    this.stopping = true;
    this.tagText.setText('Stopping');
    this.foot.findAll('button.vaultcraft-stop').forEach((b) => { (b as HTMLButtonElement).disabled = true; });
  }

  private get win(): Window { return this.root.win; }

  private elapsed(s: RunState): number { return (s.endedAt ?? Date.now()) - s.startedAt; }

  /** A new run (Retry) starts with a clean card. */
  private resetForRun(runId: number): void {
    this.runId = runId;
    this.seen = 0;
    this.shownFiles = -1;
    this.excerpts.clear();
    this.requested.clear();
    this.log.empty();
    this.notesBox.empty();
    this.blurb = null;
  }

  private paintThought(s: RunState): void {
    const said = s.thought !== '' ? s.thought : truncate(s.action, THOUGHT_FALLBACK_MAX);
    this.thinkText.setText(said);
    this.thinkText.createSpan({ cls: 'vaultcraft-progress-caret', attr: { 'aria-hidden': 'true' } });
    this.thinkText.setCssProps({ '--vc-tint': this.thinking.tintOfColor(1) });
  }

  private paintMosaic(s: RunState): void {
    if (this.mosaic.childElementCount > s.notes) this.mosaic.empty();
    for (let n = this.mosaic.childElementCount; n < s.notes; n++) {
      this.mosaic.createEl('i').setCssProps({ '--vc-tint': this.thinking.tintFor(n) });
    }
    this.mosaic.toggleClass('is-hidden', s.notes === 0);
  }

  private paintMeta(s: RunState): void {
    const running = s.status === 'running';
    // The stopped result line already says the time.
    this.meta.parentElement?.toggleClass('is-hidden', s.status === 'cancelled');
    this.meta.setText(running ? cardMeta(this.elapsed(s), s.notes, this.sourceCount) : formatElapsed(this.elapsed(s)));
    const start = s.status === 'done' ? findIndexNote(s.files) : null;
    this.metaRight.setText(start ? `start here: ${noteTitle(start)}` : '');
  }

  private paintNotes(s: RunState): void {
    if (s.status !== 'running' || s.notes === 0 || s.files.length === this.shownFiles) return;
    this.shownFiles = s.files.length;
    this.notesBox.empty();
    this.blurb = null;
    const [newest, ...older] = recentNotes(s.files, ROWS_BEFORE_NEWEST + 1);
    if (!newest) return;
    const block = this.notesBox.createDiv({ cls: 'vaultcraft-progress-newest' });
    block.setCssProps({ '--vc-tint': this.thinking.tintFor(newest.index) });
    block.createEl('b', { text: noteTitle(newest.path) });
    this.blurb = block.createEl('p');
    this.showBlurb(newest.path);
    older.forEach((n, i) => {
      const row = this.notesBox.createDiv({ cls: `vaultcraft-progress-row is-fade-${i}` });
      row.createEl('i').setCssProps({ '--vc-tint': this.thinking.tintFor(n.index) });
      row.createSpan({ text: noteTitle(n.path) });
      row.createEl('small', { text: noteFolder(n.path) });
    });
    this.fetchExcerpt(newest.path);
  }

  private showBlurb(path: string): void {
    const text = this.excerpts.get(path) ?? '';
    this.blurb?.setText(text);
    this.blurb?.toggleClass('is-hidden', text === '');
  }

  /** The engine reports a write before the file exists, so read after a short wait and once more if it is still empty. */
  private fetchExcerpt(path: string, attempt = 0): void {
    if (this.requested.has(path) && attempt === 0) return;
    this.requested.add(path);
    const delay = READ_DELAYS_MS[attempt];
    if (delay === undefined) return;
    const runId = this.runId;
    this.win.setTimeout(() => {
      if (this.destroyed || runId !== this.runId) return;
      const newest = this.last?.files[this.last.files.length - 1];
      if (newest !== path) return;
      this.host.readNote(path).then((text) => {
        const sentence = text === null ? '' : firstSentence(text, EXCERPT_MAX);
        if (this.destroyed || runId !== this.runId) return;
        if (sentence === '') { this.fetchExcerpt(path, attempt + 1); return; }
        this.excerpts.set(path, sentence);
        if (this.last?.files[this.last.files.length - 1] === path) this.showBlurb(path);
      }, () => { this.fetchExcerpt(path, attempt + 1); });
    }, delay);
  }

  private syncTimer(running: boolean): void {
    if (running && this.tick === null) {
      this.tick = this.win.setInterval(() => { if (this.last) this.paintMeta(this.last); }, 1000);
    } else if (!running) {
      this.stopTimer();
    }
  }

  private stopTimer(): void {
    if (this.tick !== null) this.win.clearInterval(this.tick);
    this.tick = null;
  }

  private appendLog(s: RunState): void {
    const fresh = Math.min(s.logCount - this.seen, s.log.length);
    if (fresh <= 0) return;
    const atBottom = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight <= STICK_PX;
    for (const text of s.log.slice(s.log.length - fresh)) this.log.createDiv({ cls: 'vaultcraft-progress-line', text });
    while (this.log.childElementCount > s.log.length) this.log.firstElementChild?.remove();
    this.seen = s.logCount;
    if (atBottom) this.log.scrollTop = this.log.scrollHeight;
  }

  /** Buttons that take each other's place ignore clicks for a moment: a late second click must not hit the new one. */
  private button(parent: HTMLElement, text: string, cls: string, onClick: () => void): HTMLButtonElement {
    const b = parent.createEl('button', { cls, text, attr: { type: 'button' } });
    const born = Date.now();
    this.host.listen(b, 'click', () => { if (isArmed(born, Date.now(), ARM_MS)) onClick(); });
    return b;
  }

  private renderFooter(s: RunState): void {
    const hadFocus = this.root.contains(this.root.doc.activeElement);
    this.foot.empty();
    this.promptBox.hidden = s.status === 'done' || this.promptBox.value === '';
    if (hadFocus) this.title.focus();
    if (s.status === 'running') {
      this.button(this.foot, 'Stop', 'vaultcraft-btn vaultcraft-stop', () => this.host.onStop());
    } else if (s.status === 'done') {
      this.button(this.foot, 'Open vault', 'vaultcraft-btn mod-cta vaultcraft-open', () => this.host.onOpenVault());
    } else if (s.status === 'cancelled') {
      this.button(this.foot, 'Retry', 'vaultcraft-btn vaultcraft-retry', () => this.host.onRetry(s.runId));
    } else {
      this.button(this.foot, 'Retry', 'vaultcraft-btn mod-cta vaultcraft-retry', () => this.host.onRetry(s.runId));
    }
  }
}
