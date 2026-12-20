---
name: verify
description: Run the obsidian-vaultcraft checks and see the built plugin files.
---

# Verify obsidian-vaultcraft

1. Run `bash scripts/check.sh`. It runs `npm ci`, typecheck, vitest, eslint, the production build, `npm run test:sh` and `node scripts/check-plugin-release.mjs`.
2. Working means exit code 0. One eslint warning about a hardcoded config path is known and is not a failure.
3. The build writes main.js and styles.css (both gitignored). Confirm both exist and main.js is not empty.
4. The plugin only runs inside Obsidian desktop, and installing it into a real vault is the owner's job (scripts/deploy-test-plugin.sh is blocked). Say so in the PR instead of claiming a manual UI test.
5. If check-plugin-release.mjs fails, compare versions in package.json, manifest.json, versions.json and README.md before changing anything.

Do not edit skill/: it is synced from the vaultcraft repo. If test:sh or the release check fails only on one OS, report it.
