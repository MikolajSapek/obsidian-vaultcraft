# obsidian-vaultcraft

Public Obsidian plugin (desktop).

## Cloud sessions

- Test command: `bash scripts/check.sh`. It runs typecheck, tests, lint, build, the shell test and the release metadata check.
- Done means check.sh passes and a PR is open. Claude never merges, tags or releases.
- skill/ is synced from the vaultcraft repo at a pinned tag and ships inside main.js. Do not edit it; changes belong in the vaultcraft repo.
- Do not run scripts/deploy-test-plugin.sh or scripts/sync-skill.sh: they write into the owner's vault or change the pinned skill.
- docs/HANDOFF.md is private and gitignored. Do not read it.
- scripts/check-plugin-release.mjs and tests/ are owner-only: they decide what passes.
