import { describe, expect, it } from 'vitest';
import { statusForEngine } from '../src/wizard/engine-text';
import { keepStopping } from '../src/wizard/run-state';
import { existingFolderNotice, initialState, patchIntake, vaultStepError } from '../src/wizard/state';
import { optionLabel } from '../src/wizard/option-labels';
import { parseBudgetInput } from '../src/settings-model';

describe('statusForEngine', () => {
  it('drops a status that belongs to another engine', () => {
    const claude = { engine: 'claude' as const, found: true };
    expect(statusForEngine(claude, 'claude')).toBe(claude);
    expect(statusForEngine(claude, 'codex')).toBeNull();
    expect(statusForEngine(null, 'api')).toBeNull();
  });
});

describe('keepStopping', () => {
  it('resets once the run is no longer running', () => {
    expect(keepStopping(true, 'running')).toBe(true);
    expect(keepStopping(true, 'cancelled')).toBe(false);
    expect(keepStopping(true, 'failed')).toBe(false);
    expect(keepStopping(false, 'running')).toBe(false);
  });
});

describe('existingFolderNotice', () => {
  it('warns only when the folder holds notes', () => {
    expect(existingFolderNotice(null)).toBeNull();
    expect(existingFolderNotice(0)).toBeNull();
    expect(existingFolderNotice(1)).toBe('Folder exists, 1 note. New material is added and existing notes get update sections; nothing is deleted.');
    expect(existingFolderNotice(12)).toBe('Folder exists, 12 notes. New material is added and existing notes get update sections; nothing is deleted.');
  });
});

describe('vaultStepError', () => {
  it('blocks Next when no style is picked', () => {
    const s = initialState('vaultcraft');
    expect(vaultStepError(s)).toBeNull();
    expect(vaultStepError(patchIntake(s, { styles: [] }))).toBe('Pick at least one explanation style.');
  });
});

describe('optionLabel', () => {
  it('shows readable labels and keeps raw values for the rest', () => {
    expect(optionLabel('depth', 'standard')).toBe('Standard');
    expect(optionLabel('templates', 'Yes both')).toBe('Lecture and concept templates');
    expect(optionLabel('templates', 'No free format')).toBe('Free format');
    expect(optionLabel('styles', 'ELI5')).toBe('Simple explanations');
    expect(optionLabel('language', 'Polish')).toBe('Polish');
  });
});

describe('parseBudgetInput', () => {
  it('accepts whole numbers with separators and rejects the rest', () => {
    expect(parseBudgetInput('2,000,000')).toBe(2_000_000);
    expect(parseBudgetInput(' 500 000 ')).toBe(500_000);
    expect(parseBudgetInput('1_000')).toBe(1000);
    expect(parseBudgetInput('')).toBeNull();
    expect(parseBudgetInput('abc')).toBeNull();
    expect(parseBudgetInput('0')).toBeNull();
    expect(parseBudgetInput('-5')).toBeNull();
    expect(parseBudgetInput('1.5')).toBeNull();
  });
});
