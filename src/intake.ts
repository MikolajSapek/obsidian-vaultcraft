// Intake model for the vaultcraft wizard. Mirrors Step 3 of the vaultcraft SKILL.md
// (Batch A, B, C). Pure module: no imports from 'obsidian', so it is unit-testable.

export const VAULT_TYPES = ['studies', 'work', 'research', 'personal', 'reference', 'teaching'] as const;
export const FORMATS = ['Detailed narrative', 'Study sheet', 'Golden template', 'Reference'] as const;
export const DEPTHS = ['standard', 'lean', 'thorough'] as const;
export const LANGUAGES = ['English', 'Polish', 'German', 'Spanish'] as const;
export const TEMPLATES = ['Yes both', 'Lecture only', 'Concept only', 'No free format'] as const;
export const STYLES = [
  'ELI5', 'Worked example', 'Historical', 'Real-world',
  'Counter-example', "Devil's advocate", 'Visual metaphor',
] as const;
export const FLASHCARDS = ['None', 'Key concepts only', 'Every concept'] as const;
export const ENGINES = ['claude', 'codex'] as const;

export type VaultType = (typeof VAULT_TYPES)[number];
export type Format = (typeof FORMATS)[number];
export type Depth = (typeof DEPTHS)[number];
export type Language = (typeof LANGUAGES)[number];
export type Templates = (typeof TEMPLATES)[number];
export type Style = (typeof STYLES)[number];
export type Flashcards = (typeof FLASHCARDS)[number];
export type Engine = (typeof ENGINES)[number];

export interface Intake {
  readonly vaultType: VaultType;
  readonly format: Format;
  readonly depth: Depth;
  readonly language: Language;
  /** Only used for studies/teaching; ignored otherwise. */
  readonly templates: Templates;
  readonly styles: readonly Style[];
  readonly flashcards: Flashcards;
  readonly urgency: string;
  readonly name: string;
  readonly goal: string;
  readonly priorityTopics: string;
  readonly deadline: string;
  /** Vault-relative folder where the new vault is written, e.g. "Vaults/NLP". */
  readonly outputFolder: string;
  /** Vault-relative paths of source files or folders. */
  readonly sources: readonly string[];
}

export type ValidationResult =
  | { readonly ok: true; readonly intake: Intake }
  | { readonly ok: false; readonly errors: readonly string[] };

const STYLES_BY_TYPE: Readonly<Record<VaultType, readonly Style[]>> = {
  studies: ['ELI5', 'Worked example', 'Historical', 'Real-world'],
  teaching: ['ELI5', 'Worked example', 'Historical', 'Real-world'],
  work: ['Real-world', 'Counter-example', 'Worked example', "Devil's advocate"],
  research: ['Counter-example', 'Historical', "Devil's advocate", 'Worked example'],
  reference: ['Counter-example', 'Historical', "Devil's advocate", 'Worked example'],
  personal: ['ELI5', 'Real-world', 'Historical', 'Visual metaphor'],
};

const hasTemplates = (t: VaultType): boolean => t === 'studies' || t === 'teaching';
const NO_RUSH = 'no rush';

/** Recommended answers for a vault type (SKILL.md defaults, styles by type). */
export function defaultIntake(vaultType: VaultType): Intake {
  return {
    vaultType,
    format: 'Detailed narrative',
    depth: 'standard',
    language: 'English',
    templates: 'Yes both',
    styles: [...STYLES_BY_TYPE[vaultType]],
    flashcards: 'None',
    urgency: hasTemplates(vaultType) ? '1-4 weeks' : 'monthly',
    name: '',
    goal: '',
    priorityTopics: '',
    deadline: '',
    outputFolder: '',
    sources: [],
  };
}

const dedupe = <T>(xs: readonly T[]): T[] => [...new Set(xs)];

const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const WIN_UNSAFE = /[:*?"<>|]/;
const MAX_ECHO = 40;

const nfkc = (s: string): string => (typeof s === 'string' ? s.normalize('NFKC') : String(s));
const clip = (v: unknown): string => JSON.stringify(String(v).slice(0, MAX_ECHO));
const isOneOf = <T extends string>(allowed: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v);

export function normaliseFolder(raw: string): string {
  return nfkc(raw).trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
}

/**
 * First problem with a vault-relative path, or null. `label` is e.g. "Output folder".
 * `configDir` is the vault's configuration folder (app.vault.configDir), named in the message when known.
 */
export function pathError(label: string, raw: string, configDir = ''): string | null {
  const s = nfkc(raw);
  if (CONTROL.test(s)) return `${label} contains control characters.`;
  const unified = s.trim().replace(/\\/g, '/');
  if (unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) {
    return `${label} must be relative to the vault, not an absolute path (leading slash, drive letter or UNC).`;
  }
  const segs = unified.split('/').filter((x) => x !== '');
  if (segs.some((seg) => seg.startsWith('.'))) {
    const example = configDir.trim() === '' ? '' : ` such as ${configDir.trim()}`;
    return `${label} must not contain ".." or hidden segments${example}.`;
  }
  if (WIN_UNSAFE.test(unified) || segs.some((seg) => /[. ]$/.test(seg))) {
    return `${label} must not contain any of : * ? " < > | or segments ending in "." or a space.`;
  }
  return null;
}

function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function oneOf<T extends string>(label: string, allowed: readonly T[], v: unknown): string[] {
  return isOneOf(allowed, v) ? [] : [`Invalid ${label}: ${clip(v)}.`];
}

function choiceErrors(i: Intake, styles: readonly string[]): string[] {
  return [
    ...oneOf('vault type', VAULT_TYPES, i.vaultType),
    ...oneOf('format', FORMATS, i.format),
    ...oneOf('depth', DEPTHS, i.depth),
    ...oneOf('language', LANGUAGES, i.language),
    ...oneOf('templates', TEMPLATES, i.templates),
    ...oneOf('flashcards', FLASHCARDS, i.flashcards),
    ...(styles.length === 0 ? ['Pick at least one style.'] : []),
    ...styles.flatMap((s) => oneOf('style', STYLES, s)),
  ];
}

function textErrors(fields: ReadonlyArray<readonly [string, string]>): string[] {
  return fields.filter(([, v]) => CONTROL.test(v)).map(([l]) => `${l} contains control characters.`);
}

function deadlineError(deadline: string, rawHasControl: boolean): string[] {
  if (rawHasControl) return [];
  return deadline === '' || deadline === NO_RUSH || isRealDate(deadline)
    ? [] : ['Deadline must be YYYY-MM-DD or "no rush".'];
}

/** Normalise and check an intake. Returns a new object, never mutates input. */
export function validateIntake(input: Intake, configDir = ''): ValidationResult {
  const text = (v: string): string => nfkc(v).trim();
  const rawSources = input.sources.map(nfkc).filter((s) => s.trim() !== '');
  const sourceErrors = dedupe(
    rawSources.map((s) => pathError('Source', s, configDir)).filter((e): e is string => e !== null),
  );
  const sources = dedupe(rawSources.map(normaliseFolder));
  const styles: string[] = dedupe(input.styles.map((s) => text(s)));
  const outputFolder = normaliseFolder(input.outputFolder);
  const rawDeadline = text(input.deadline);
  const deadline = rawDeadline.toLowerCase() === NO_RUSH ? NO_RUSH : rawDeadline;
  const base = {
    urgency: text(input.urgency), name: text(input.name), goal: text(input.goal),
    priorityTopics: text(input.priorityTopics),
  };
  const folderErr = outputFolder === '' && !CONTROL.test(nfkc(input.outputFolder))
    ? 'Output folder is required.' : pathError('Output folder', input.outputFolder, configDir);
  const errors = [
    ...(base.name === '' ? ['Name is required.'] : []),
    ...textErrors([
      ['Name', nfkc(input.name)], ['Goal', nfkc(input.goal)],
      ['Priority topics', nfkc(input.priorityTopics)], ['Urgency', nfkc(input.urgency)],
      ['Deadline', nfkc(input.deadline)],
    ]),
    ...(sources.length === 0 ? ['Add at least one source.'] : []),
    ...sourceErrors,
    ...(folderErr === null ? [] : [folderErr]),
    ...deadlineError(deadline, CONTROL.test(nfkc(input.deadline))),
    ...choiceErrors(input, styles),
  ];
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    intake: { ...input, ...base, deadline, outputFolder, sources, styles: styles.filter((s): s is Style => isOneOf(STYLES, s)) },
  };
}

const joinPath = (root: string, rel: string): string => `${root.replace(/[/\\]+$/, '')}/${rel}`;

/**
 * Build the prompt sent to the CLI: the SKILL.md VAULTCRAFT_HANDOFF block with
 * LOCKED PARAMETERS. skillDir and vaultRoot are absolute paths; configDir is the vault configuration folder name.
 */
export function buildHandoffPrompt(intake: Intake, skillDir: string, vaultRoot: string, configDir: string, mode: 'BOOTSTRAP' | 'INCREMENTAL' = 'BOOTSTRAP'): string {
  const params: ReadonlyArray<readonly [string, string]> = [
    ['SKILL_DIR', skillDir],
    ['vault_type', intake.vaultType],
    ['format', intake.format],
    ...(hasTemplates(intake.vaultType) ? [['templates', intake.templates] as const] : []),
    ['depth', intake.depth],
    ['language', intake.language],
    ['styles', intake.styles.join(', ')],
    ['flashcards', intake.flashcards],
    ['urgency', JSON.stringify(intake.urgency)],
    ['name', JSON.stringify(intake.name)],
    ['goal', JSON.stringify(intake.goal || 'none')],
    ['priority_topics', JSON.stringify(intake.priorityTopics || 'extract from materials')],
    ['deadline', JSON.stringify(intake.deadline || NO_RUSH)],
    ['vault_path', joinPath(vaultRoot, intake.outputFolder)],
    ['sources', JSON.stringify(intake.sources.map((s) => joinPath(vaultRoot, s)))],
    ['mode', mode],
  ];
  return [
    'VAULTCRAFT_HANDOFF: intake complete, banner already shown, do NOT reprint the banner,',
    'do NOT run Phase 1 AskUserQuestion. Start at Phase 0 with these LOCKED PARAMETERS:',
    ...params.map(([k, v]) => `- ${k}: ${v}`),
    'Never link to hidden files (names starting with ".", such as .vault-progress.md) from any note; keep scratch files only under <vault_path>/.vaultcraft/.',
    'Run the full phase pipeline and write the vault. Print status footers as specified.',
    `Write files only inside vault_path. Do not create or edit any ${configDir} folder.`,
  ].join('\n');
}
