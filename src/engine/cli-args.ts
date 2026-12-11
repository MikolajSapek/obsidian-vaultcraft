// Pure argv builders for the CLI engines. The prompt never goes in argv (it is sent on stdin).
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { EngineJob } from './types';

/** Flags and values that would switch off the permission system. Never emitted. */
export const FORBIDDEN_FLAGS: readonly string[] = [
  '--dangerously-skip-permissions',
  '--allow-dangerously-skip-permissions',
  '--dangerously-bypass-approvals-and-sandbox',
  'bypassPermissions',
];

const FORBIDDEN_PATTERN = /dangerously|bypassPermissions|bypass-approvals/i;

function assertSafe(args: readonly string[]): readonly string[] {
  if (args.some((a) => FORBIDDEN_PATTERN.test(a) || FORBIDDEN_FLAGS.includes(a))) {
    throw new Error('Refusing to build a command that bypasses permissions.');
  }
  return args;
}

const isInside = (parent: string, child: string): boolean => {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
};

/** Absolute parent folders of the sources that lie outside the output folder, deduped, in order. */
export function sourceParentDirs(job: EngineJob, outputAbs: string): string[] {
  const out = resolve(outputAbs);
  const dirs = job.sources
    .map((s) => dirname(resolve(job.vaultRoot, s)))
    .filter((d) => !isInside(out, d));
  return [...new Set(dirs)];
}

/** Model ids that may reach argv: no spaces, no leading dash, no shell or flag tricks. */
const MODEL_PATTERN = /^[A-Za-z0-9][\w.:/@-]*$/;

export const isValidModel = (model: string): boolean => MODEL_PATTERN.test(model);

export function assertModel(model: string): void {
  if (model !== '' && !isValidModel(model)) throw new Error('The model name has characters that are not allowed.');
}

/** Permission-rule form of an absolute path: `//abs/path` (POSIX) or `//c/path` (Windows). */
export function ruleAbs(abs: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    const p = abs.replace(/\\/g, '/');
    const m = /^([A-Za-z]):(\/.*)?$/.exec(p);
    return m ? `//${(m[1] ?? '').toLowerCase()}${m[2] ?? ''}` : `/${p}`;
  }
  return `/${abs}`;
}

/** Glob metacharacters and backslashes in a real path must not widen or break a rule. Spaces and parentheses are safe. */
const escapeGlob = (p: string): string => p.replace(/[[\]*?\\]/g, '\\$&');

const rulePath = (abs: string): string => escapeGlob(ruleAbs(abs));

/** Absolute paths the Claude rules name: readable ones, and ones whose writes are denied. */
export function claudeRulePaths(job: EngineJob, outputAbs: string): { read: string[]; deny: string[] } {
  const out = resolve(outputAbs);
  const sources = job.sources.map((s) => resolve(job.vaultRoot, s)).filter((s) => !isInside(out, s));
  const config = job.configDir ? [join(job.vaultRoot, job.configDir)] : [];
  // A source folder is denied whole, so sibling notes stay safe too. When that folder holds the
  // output folder (a source at the vault root), deny the file itself: a folder rule would win over
  // everything and block the output.
  const guarded = sources.map((s) => (isInside(dirname(s), out) ? s : dirname(s)));
  return {
    read: [...new Set([job.skillDir, ...sources])],
    deny: [...new Set([job.skillDir, join(out, '_sources'), ...config, ...sources, ...guarded])],
  };
}

export interface ClaudePermissions {
  readonly allow: string[];
  readonly deny: string[];
}

/**
 * Permission rules for Claude. They travel in --settings JSON, not in --allowedTools or
 * --disallowedTools, because those flags split on spaces and silently drop rules for
 * paths such as "My Vault". Only Edit(path) rules match file writes (Write, NotebookEdit and
 * MultiEdit rules never match), and deny beats allow from every settings source.
 *
 * Read is granted per path (skill and sources) instead of --add-dir, which would also make
 * those folders writable under acceptEdits. Writes are denied on the skill, the copied
 * sources, every source outside the output folder, the vault config folder and any .claude.
 */
export function claudePermissions(
  job: EngineJob, outputAbs: string, aliases: ReadonlyMap<string, string> = new Map(),
  platform: NodeJS.Platform = process.platform,
): ClaudePermissions {
  const { read, deny: denied } = claudeRulePaths(job, outputAbs);
  const withAlias = (p: string): string[] => {
    const real = aliases.get(p);
    return real && real !== p ? [p, real] : [p];
  };
  // The default macOS volume ignores case: a deny rule must also match the lowercase spelling.
  const caseVariants = (p: string): string[] => (platform === 'darwin' && p.toLowerCase() !== p ? [p, p.toLowerCase()] : [p]);
  const both = (verb: string, paths: readonly string[], folded = false): string[] =>
    paths.flatMap(withAlias).flatMap((p) => (folded ? caseVariants(p) : [p]))
      .flatMap((p) => [`${verb}(${rulePath(p)})`, `${verb}(${rulePath(p)}/**)`]);
  // Quoted too: the model quotes a skill path that contains spaces, and rules match the raw command.
  const script = `${job.skillDir}/scripts/check_vault.py`;
  const allow = [...both('Read', read), `Bash(python3 ${script} *)`, `Bash(python3 "${script}" *)`];
  // No Bash(*) deny: deny beats allow, so it would also block the check_vault allow above. Bash stays
  // unapproved by default in print mode. Network tools are denied outright.
  const deny = [...both('Edit', denied, true), 'Edit(**/.claude/**)', 'WebFetch', 'WebSearch'];
  return { allow, deny };
}

export function buildClaudeArgs(
  job: EngineJob, outputAbs: string, model: string, aliases: ReadonlyMap<string, string> = new Map(),
  platform: NodeJS.Platform = process.platform,
): string[] {
  assertModel(model);
  return [...assertSafe([
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--permission-mode', 'acceptEdits',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--settings', JSON.stringify({ permissions: claudePermissions(job, outputAbs, aliases, platform) }),
    ...(model ? ['--model', model] : []),
  ])];
}

/**
 * Codex: workspace-write already allows reading the whole disk (skill and sources) and
 * writes only inside the output dir, so no --add-dir (it would widen write access).
 * --ignore-rules skips user and project execpolicy .rules files. The project is never
 * trusted (no --trust), so Codex does not load project config or hooks from the output
 * folder. There is no flag to drop user config without dropping auth settings.
 * The trailing "-" makes codex read the prompt from stdin.
 */
export function buildCodexArgs(_job: EngineJob, outputAbs: string, model: string): string[] {
  assertModel(model);
  return [...assertSafe([
    'exec',
    '--json',
    '-C', join(outputAbs),
    '-s', 'workspace-write',
    '--ignore-rules',
    '--skip-git-repo-check',
    ...(model ? ['-m', model] : []),
    '-',
  ])];
}
