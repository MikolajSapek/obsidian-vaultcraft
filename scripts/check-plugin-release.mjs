import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

function readJson(path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}

const version = readJson('package.json').version;
const manifest = readJson('manifest.json');
const versions = readJson('versions.json');

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`Plugin version must be x.y.z; received ${version}`);
}
if (manifest.version !== version) {
  throw new Error(`manifest.json has ${manifest.version}; package.json has ${version}`);
}
if (versions[version] !== manifest.minAppVersion) {
  throw new Error(`versions.json must map ${version} to ${manifest.minAppVersion}`);
}

const notes = resolve(root, `docs/release-notes/${version}.md`);
if (!existsSync(notes) || readFileSync(notes, 'utf8').trim() === '') {
  throw new Error(`docs/release-notes/${version}.md is missing or empty`);
}

const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
const stated = /\*\*Version (\d+\.\d+\.\d+)/.exec(readme);
if (stated?.[1] !== version) {
  throw new Error(`README says ${stated?.[1] ?? 'no version'}; manifest ships ${version}`);
}

console.log(`Plugin release metadata is consistent for ${version}.`);
