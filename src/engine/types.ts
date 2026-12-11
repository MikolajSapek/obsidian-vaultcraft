/**
 * Shared contract between the wizard and every engine (CLI or API).
 * The wizard builds an EngineJob, picks a runner, and renders EngineEvents live.
 */

/** Engines a user can pick in settings. 'api' = own model via API key. */
export type EngineId = 'claude' | 'codex' | 'api';

export type EngineEvent =
  | { kind: 'phase'; label: string }
  | { kind: 'log'; text: string }
  /** The model's own prose (not a tool call), whitespace collapsed; shown as its current thinking. */
  | { kind: 'say'; text: string }
  /** A note was written; path is vault-relative. */
  | { kind: 'file'; path: string };

export interface EngineJob {
  /** The VAULTCRAFT_HANDOFF prompt from buildHandoffPrompt. */
  prompt: string;
  /** Absolute filesystem path of the open Obsidian vault. */
  vaultRoot: string;
  /** Vault-relative folder the new vault is written into. */
  outputFolder: string;
  /** Vault-relative source paths, in list order. */
  sources: readonly string[];
  /** Absolute path of the unpacked vaultcraft skill (SKILL.md, references/, templates/). */
  skillDir: string;
  /** Obsidian config folder name (app.vault.configDir), when known. Writes there are denied. */
  configDir?: string;
}

export interface EngineResult {
  ok: boolean;
  cancelled: boolean;
  filesWritten: number;
  /** User-facing message when ok is false. */
  error?: string;
}

export interface EngineRunner {
  run(job: EngineJob, onEvent: (event: EngineEvent) => void, signal: AbortSignal): Promise<EngineResult>;
}
