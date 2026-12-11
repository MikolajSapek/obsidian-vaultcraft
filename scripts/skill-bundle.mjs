import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Every file under `dir` as { 'rel/path': text }, sorted. The skill is text only. */
export function readSkillFiles(dir) {
  const out = {};
  const walk = (rel) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r);
      else out[r] = readFileSync(join(dir, r), 'utf8');
    }
  };
  walk('');
  return out;
}

/** esbuild plugin: `import files from 'virtual:skill-bundle'` yields the skill as a path to text map. */
export function skillBundlePlugin(dir) {
  return {
    name: 'skill-bundle',
    setup(build) {
      build.onResolve({ filter: /^virtual:skill-bundle$/ }, () => ({ path: 'skill-bundle', namespace: 'skill-bundle' }));
      build.onLoad({ filter: /.*/, namespace: 'skill-bundle' }, () => ({
        contents: `export default ${JSON.stringify(readSkillFiles(dir))};`,
        loader: 'js',
        watchDirs: [dir],
      }));
    },
  };
}
