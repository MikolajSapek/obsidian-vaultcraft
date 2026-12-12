// Immutable wizard state and pure transitions. No imports from 'obsidian'.
import { defaultIntake, normaliseFolder, type Intake, type VaultType } from '../intake';
import { sanitizeName, targetPathFor, type SourceKind } from '../sources';

export interface VaultMaterial {
  readonly origin: 'vault';
  readonly id: string;
  readonly name: string;
  readonly kind: SourceKind;
  readonly size: number;
  readonly path: string;
}

export interface OsMaterial {
  readonly origin: 'os';
  readonly id: string;
  readonly name: string;
  readonly kind: SourceKind;
  readonly size: number;
  readonly file: File;
}

export type Material = VaultMaterial | OsMaterial;

export const STEP_LABELS = ['Materials', 'Vault', 'Details'] as const;
/** Visually hidden heading of each step; it takes focus after a step renders. */
export const STEP_HEADINGS = ['Add your materials', 'Choose the vault type and style', 'Name your vault'] as const;
export const LAST_STEP = STEP_LABELS.length - 1;

export interface WizardState {
  readonly step: number;
  /** Highest step the user has reached; steps up to it are clickable. */
  readonly reached: number;
  readonly intake: Intake;
  readonly outputEdited: boolean;
  readonly materials: readonly Material[];
  readonly errors: readonly string[];
}

export function outputFor(parent: string, name: string): string {
  const base = normaliseFolder(parent);
  const leaf = name.trim().replace(/^\/+/, '');
  return [base, leaf].filter(Boolean).join('/');
}

export function initialState(parent: string): WizardState {
  return {
    step: 0,
    reached: 0,
    intake: { ...defaultIntake('studies'), outputFolder: outputFor(parent, '') },
    outputEdited: false,
    materials: [],
    errors: [],
  };
}

/** Switch type: keep what the user typed, reset only the type-dependent fields. */
export function withType(state: WizardState, type: VaultType): WizardState {
  const d = defaultIntake(type);
  return {
    ...state,
    intake: {
      ...state.intake,
      vaultType: type,
      format: d.format,
      depth: d.depth,
      language: d.language,
      templates: d.templates,
      styles: d.styles,
      flashcards: d.flashcards,
      urgency: d.urgency,
    },
  };
}

export function patchIntake(state: WizardState, patch: Partial<Intake>): WizardState {
  return { ...state, intake: { ...state.intake, ...patch } };
}

export function withName(state: WizardState, name: string, parent: string): WizardState {
  const next = patchIntake(state, { name });
  return state.outputEdited ? next : patchIntake(next, { outputFolder: outputFor(parent, name) });
}

export function goToStep(state: WizardState, step: number): WizardState {
  const clamped = Math.max(0, Math.min(LAST_STEP, step));
  return { ...state, step: clamped, reached: Math.max(state.reached, clamped) };
}

export function addMaterials(state: WizardState, items: readonly Material[]): WizardState {
  const known = new Set(state.materials.map((m) => m.id));
  const fresh = items.filter((m, i) => !known.has(m.id) && items.findIndex((x) => x.id === m.id) === i);
  return fresh.length === 0 ? state : { ...state, materials: [...state.materials, ...fresh] };
}

export function removeMaterial(state: WizardState, id: string): WizardState {
  return { ...state, materials: state.materials.filter((m) => m.id !== id) };
}

export function toggleStyle(state: WizardState, style: Intake['styles'][number]): WizardState {
  const has = state.intake.styles.includes(style);
  const styles = has ? state.intake.styles.filter((s) => s !== style) : [...state.intake.styles, style];
  return patchIntake(state, { styles });
}

export function sourcePaths(state: WizardState, outputFolder: string): string[] {
  return state.materials.map((m) =>
    m.origin === 'vault' ? m.path : targetPathFor(outputFolder, sanitizeName(m.name)));
}

/** Earliest step an inline validation message belongs to. */
export function stepForError(message: string): number {
  if (/^(Add at least one source|Source)/.test(message)) return 0;
  if (/^(Invalid|Pick at least)/.test(message)) return 1;
  return 2;
}

export function firstErrorStep(errors: readonly string[]): number {
  return errors.length === 0 ? 0 : Math.min(...errors.map(stepForError));
}

/** Why the Vault step cannot continue, or null. Mirrors the style rule of intake validation. */
export function vaultStepError(state: WizardState): string | null {
  return state.intake.styles.length === 0 ? 'Pick at least one explanation style.' : null;
}

/** Warning for an output folder that already holds notes; null when there is nothing to warn about. */
export function existingFolderNotice(noteCount: number | null): string | null {
  if (noteCount === null || noteCount === 0) return null;
  return `Folder exists, ${noteCount} ${noteCount === 1 ? 'note' : 'notes'}. New material is added and existing notes get update sections; nothing is deleted.`;
}
