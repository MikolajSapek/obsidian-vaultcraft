// Right-sidebar view that shows the running build. The run itself lives in RunSession on the plugin.
import { ItemView, Notice, TFile, TFolder, type WorkspaceLeaf } from 'obsidian';
import { ICON_ID } from './icon';
import { ProgressView, type ProgressHost } from './wizard/progress';
import type { RunSession } from './wizard/run-session';

export const PROGRESS_VIEW_TYPE = 'vaultcraft-progress';
const INDEX_NOTE = /^(00\s*[-_ ]?\s*)?(index|home|start( here)?|moc|readme)\.md$/i;

interface ExplorerView { revealInFolder?(file: TFolder): void }

export interface ProgressOwner {
  readonly session: RunSession | null;
  readonly engineLabel: string;
  readonly engineDetail: string;
  readNote(path: string): Promise<string | null>;
}

export class VaultcraftProgressView extends ItemView {
  private ui: ProgressView | null = null;
  private unsub: (() => void) | null = null;
  private dom = new AbortController();

  constructor(leaf: WorkspaceLeaf, private readonly owner: ProgressOwner) {
    super(leaf);
  }

  getViewType(): string { return PROGRESS_VIEW_TYPE; }
  getDisplayText(): string { return 'Vault build'; }
  getIcon(): string { return ICON_ID; }

  onOpen(): Promise<void> {
    this.contentEl.addClass('vaultcraft-sidebar');
    this.show();
    return Promise.resolve();
  }

  onClose(): Promise<void> {
    this.release();
    this.contentEl.empty();
    if (this.owner.session?.running) {
      new Notice('The build keeps running. Run the "Show build progress" command to follow it.');
    }
    return Promise.resolve();
  }

  /** (Re)build the UI for the plugin's current session. */
  show(): void {
    this.release();
    this.contentEl.empty();
    const session = this.owner.session;
    if (!session) {
      this.contentEl.createDiv({ cls: 'vaultcraft-progress-phase', text: 'No build is running. Run the "Build vault" command to start one.' });
      return;
    }
    this.dom = new AbortController();
    const ui = new ProgressView(this.contentEl, this.host(session), {
      engineLabel: this.owner.engineLabel, engineDetail: this.owner.engineDetail, outputFolder: session.job.outputFolder,
      sourceCount: session.job.sources.length,
    });
    this.ui = ui;
    ui.update(session.state);
    this.unsub = session.subscribe((s) => ui.update(s));
  }

  private release(): void {
    this.unsub?.();
    this.unsub = null;
    this.ui?.destroy();
    this.ui = null;
    this.dom.abort();
  }

  private host(session: RunSession): ProgressHost {
    return {
      listen: (el, type, handler) => el.addEventListener(type, handler, { signal: this.dom.signal }),
      onStop: () => { session.stop(); this.ui?.markStopping(); },
      onRetry: (runId) => {
        session.retry(runId).catch((e: unknown) => new Notice(e instanceof Error ? e.message : 'Retry failed'));
      },
      onOpenVault: () => { void this.openVault(session.job.outputFolder); },
      readNote: (path) => this.owner.readNote(path),
      onCopyError: (text) => {
        navigator.clipboard.writeText(text).then(
          () => new Notice('Error copied.'),
          () => new Notice('Could not copy the error.'),
        );
      },
      onCopyPrompt: () => {
        navigator.clipboard.writeText(session.job.prompt).then(
          () => new Notice('Prompt copied.'),
          () => new Notice('Could not copy the prompt.'),
        );
      },
    };
  }

  /** Reveal the new vault folder and open its index note when there is one. */
  private async openVault(folder: string): Promise<void> {
    const target = this.app.vault.getAbstractFileByPath(folder);
    if (!(target instanceof TFolder)) {
      new Notice(`Built in ${folder}.`);
      return;
    }
    const explorer = this.app.workspace.getLeavesOfType('file-explorer')[0]?.view as unknown as ExplorerView | undefined;
    explorer?.revealInFolder?.(target);
    const index = target.children.find((c): c is TFile => c instanceof TFile && INDEX_NOTE.test(c.name));
    if (index) await this.app.workspace.getLeaf(false).openFile(index);
  }
}
