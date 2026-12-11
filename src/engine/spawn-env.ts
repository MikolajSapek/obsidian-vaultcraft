/**
 * Obsidian started from the Dock gets a bare PATH (/usr/bin:/bin:...), so tools the CLI needs
 * (poppler for PDFs, node, python) are not found. Prepend only the CLI's own folder; append the
 * usual install folders after the existing PATH, so they can never shadow a system tool.
 * POSIX only; Windows PATH is kept.
 */
const EXTRA_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];

export function spawnPath(current: string | undefined, cliPath: string, home: string, platform: string): string {
  if (platform === 'win32') return current ?? '';
  const cliDir = cliPath.includes('/') ? cliPath.slice(0, cliPath.lastIndexOf('/')) : '';
  const existing = (current ?? '').split(':').filter(Boolean);
  const unique = (dirs: readonly string[]): string[] => dirs.filter((d, i) => d !== '' && dirs.indexOf(d) === i);
  const front = unique([cliDir]).filter((d) => !existing.includes(d));
  const back = unique([...EXTRA_DIRS, home ? `${home}/.local/bin` : '']).filter((d) => !front.includes(d) && !existing.includes(d));
  return [...front, ...existing, ...back].join(':');
}

/** Variables that make a child process load code from a path the user did not choose. */
const DROPPED_ENV = /^(NODE_OPTIONS|DYLD_.*|LD_PRELOAD)$/;

/** Child environment: the parent's, minus loader-injection variables, with the adjusted PATH. */
export function childEnv(
  parent: Readonly<Record<string, string | undefined>>, cliPath: string, home: string, platform: string,
): Record<string, string | undefined> {
  const kept = Object.fromEntries(Object.entries(parent).filter(([k]) => !DROPPED_ENV.test(k)));
  return { ...kept, PATH: spawnPath(parent.PATH, cliPath, home, platform) };
}
