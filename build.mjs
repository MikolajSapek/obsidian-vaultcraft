import { build } from 'esbuild';
import { builtinModules } from 'node:module';
import { writeStyles } from './scripts/concat-styles.mjs';
import { skillBundlePlugin } from './scripts/skill-bundle.mjs';

writeStyles('styles', 'styles.css');

await build({
  bundle: true,
  entryPoints: ['src/main.ts'],
  external: ['obsidian', 'electron', ...builtinModules],
  format: 'cjs',
  legalComments: 'none',
  minify: process.argv.includes('production'),
  logLevel: 'warning',
  outfile: 'main.js',
  platform: 'node',
  plugins: [skillBundlePlugin('skill')],
  target: 'es2020',
  banner: { js: '/* vaultcraft for Obsidian, Apache-2.0 */' },
});
