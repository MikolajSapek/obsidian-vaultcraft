# Obsidian community directory: submission checklist

Sources (fetched 2026-12-11 from obsidianmd/obsidian-developer-docs, main):
`en/Community directory/Developer policies.md`, `en/Community directory/Submission requirements for plugins.md`,
`en/Plugins/Releasing/Submit your plugin.md`, `en/Plugins/Releasing/Plugin guidelines.md`.
Submission itself is at https://community.obsidian.md (sign in, link GitHub, add plugin). Automated review runs after submission.

Status: met / not met / needs owner. Updated 2026-12-11 after the API key engine and the review fixes landed (`src/engine/api/`). Line numbers are not given where code moved; grep the named symbol.

## Submit your plugin: repository and release

| Requirement | Status | Evidence |
|---|---|---|
| README.md in repo root, describes purpose and use (excerpt shown on listing; relative image links are rewritten) | met | README.md top. Screenshot placeholder under the version line |
| LICENSE in repo root | met | LICENSE (Apache-2.0), NOTICE |
| manifest.json in repo root, accurate at HEAD of default branch | met | manifest.json |
| manifest `version` is x.y.z | met | manifest.json `version`; checked by scripts/check-plugin-release.mjs |
| GitHub release tag equals manifest version, no `v` prefix | met in workflow | .github/workflows/release.yml (tag trigger, "Tag matches manifest.json version") |
| Release assets main.js, manifest.json, styles.css attached as binaries | met in workflow | .github/workflows/release.yml (softprops step, `fail_on_unmatched_files`) |
| `id` unique across directory, no "obsidian" in it | needs owner | id `vaultcraft` (manifest.json `id`). Uniqueness is only confirmed by the directory at submit time |
| Source repo public on GitHub | needs owner | repo MikolajSapek/obsidian-vaultcraft is local only. Create it, push, then tag 0.1.0 |
| Obsidian account and linked GitHub account | needs owner | owner action at community.obsidian.md |

## Submission requirements for plugins

| Requirement | Status | Evidence |
|---|---|---|
| `fundingUrl` only for real financial-support links; remove otherwise | met | no `fundingUrl` in manifest.json |
| Appropriate `minAppVersion` | met | 1.11.4 (manifest.json `minAppVersion`), same in versions.json. Owner: confirm SecretStorage API needs no higher version (README claims SecretStorage) |
| Description: action statement, no "This is a plugin" | met | manifest.json `description` starts "Build a linked study vault" |
| Description max 250 chars, ends with a period, no emoji, correct capitalisation | met | manifest.json `description` is about 108 chars, ends with "." |
| Description matches what the plugin does | met | manifest.json description: "Build a linked study vault from your slides, notes and papers, using Claude Code, Codex or your own API key." (about 106 chars) |
| `isDesktopOnly: true` if Node or Electron APIs are used | met | manifest.json `isDesktopOnly`; Node use in src/cli-detect.ts (`detectCli`, `nodeDeps`) |
| Command ID does not contain the plugin ID | met | src/main.ts `addCommand` id `build-vault` |
| Remove all sample code | met | no `MyPlugin`, `SampleSettingTab` or sample commands in src/ |

## Developer policies

| Policy | Status | Evidence |
|---|---|---|
| No obfuscated code | met | build.mjs bundles with `minify` only on `production`, no obfuscator. Source is public |
| No dynamic or static ads | met | none in src/ |
| No client-side telemetry | met | the only network call is `requestUrl` in src/engine/api/obsidian-deps.ts, sent to the user's configured base URL. No other call sites; no `fetch` |
| Does not install or update itself or its dependencies | met | no download or install logic in src/; the engines only spawn the user's CLI or call the configured API |
| Disclose network use in README | met | README.md "Privacy and network use": API engine uses `requestUrl` only to the configured base URL; keys come from SecretStorage |
| Disclose payment or account needs | met | README.md "Privacy and network use" (own subscription or API credits, no vaultcraft account) |
| Disclose access to files outside the vault, with reason | needs owner | README.md says the CLI may touch other places per account permissions. src/cli-detect.ts reads PATH and home directory (`homedir()` in src/cli-detect.ts) to find the CLI binary. Confirm wording covers this; also `FileSystemAdapter.getBasePath()` in src/wizard/build.ts is used as the CLI working directory. README now states the API engine reads only wizard-added files |
| Server-side telemetry needs a privacy policy link | met (n/a) | none collected |
| Closed-source disclosure | met (n/a) | fully open source |
| LICENSE present, licenses of used code respected, attribution in README if required | met | LICENSE, NOTICE. README.md "License" credits the vaultcraft skill repo |
| Do not use "Obsidian" trademark so it looks first-party | met | plugin name "vaultcraft" (manifest.json `name`); README title "vaultcraft" |
| Not a fork | met | original code |

## Plugin guidelines (review checks these)

| Guideline | Status | Evidence |
|---|---|---|
| No global `app`, use `this.app` | met | grep for bare `app.` finds only `ctx.app` / parameter `app` (src/wizard/*.ts) |
| No unnecessary console logging | met | three `console.error` calls: two in src/wizard/run-session.ts (failed post-run cleanup, throwing progress listener) and one in `removeCopies` in src/wizard/build.ts (a copied source that could not be removed after a failed start) |
| More than one .ts file organised in folders | met | src/wizard/, src/engine/ |
| Sample class names renamed | met | `VaultcraftPlugin` (src/main.ts), `VaultcraftSettingTab` |
| Avoid Node/Electron APIs unless desktop only | met | desktop only, see above |
| No lookbehind in regex | met | `grep -rn "(?<" src` returns nothing |
| Settings: no top-level heading with plugin name or "Settings"; headings only when more than one section; sentence case; use `Setting.setHeading()` not h1/h2 | met | no h-elements in src/settings-tab.ts. Titles "Get started", "Output" are sentence case. Card titles use `new Setting(head).setName(title).setDesc(desc).setHeading()` (settings-tab.ts `card()`); styles/settings.css removes the row padding and border inside the card head. The engine card head is a custom row (engine name, version, status dot, Active label or Use this engine button), not a heading |
| No `innerHTML`, `outerHTML`, `insertAdjacentHTML` | met | none in src/ (src/wizard/ui.ts notes the rule) |
| Use `el.empty()` to clear | met | grep for `textContent = ''` in src/ finds nothing |
| Release resources on unload; use `addCommand`, `registerEvent` | met | src/main.ts `onload` and `onunload`. `onunload` calls `wizard.close()`, `session.dispose()` (aborts the run controller and silences listeners) and `killAllRuns()`: the CLI process group is killed, the API loop stops before the next call. A single in-flight `requestUrl` cannot be cancelled and finishes, its result is discarded; the connection test is the same |
| No default hotkeys | met | no `hotkeys` in src/ |
| Correct command callback type | met | src/main.ts `addCommand` `callback` (always runs) |
| No `workspace.activeLeaf` | met | none |
| Editing notes: Editor API or `Vault.process()` rather than `Vault.modify()` | met | no `.modify(` in src/; the API engine overwrites existing files with `vault.process` (src/engine/api/obsidian-deps.ts) |
| Prefer Vault API over Adapter API | met | src/wizard/build.ts uses `getFolderByPath`, `getAbstractFileByPath`, `createFolder`. Only `FileSystemAdapter.getBasePath()` remains (accepted way to get the CLI working directory) |
| No loops over all files to find one by path | not met (minor) | src/wizard/materials-step.ts filters `vault.getFiles()` to build a picker list (a listing, not a lookup by path). Acceptable; src/wizard/drop-zone.ts correctly uses `getFileByPath()` |
| Run constructed paths through `normalizePath()` | met | src/wizard/build.ts (dir and file paths), src/wizard.ts (output folder), src/engine/api/tools.ts (`checkWritePath`) |
| No hardcoded inline styles; classes in CSS; Obsidian CSS variables | met | styles/*.css; the thinking canvas reads its palette from the `vaultcraft-probe-*` classes in styles/thinking.css. `grep -rn "\.style\b\|setAttr.*style" src` finds nothing (only the word "style" in intake option names and the API sanitiser regexes). Re-run it after wizard edits |
| `const`/`let` not `var`; prefer async/await | met | no `var` in src/; `.then(` only in src/wizard/run-session.ts, where it ends a floating run promise (no `await` at that call site) |
| Hardcoded `.obsidian` config folder | met | `.obsidian` appears only inside the validation message in src/intake.ts (`pathError`), never as a path. The handoff prompt takes `app.vault.configDir` (`buildHandoffPrompt` 4th argument). Lint still warns once on the message text |
| UI text sentence case | met | "Build vault", "Default output folder", "CLI path" (src/settings-tab.ts). Ribbon tooltip "Build vault with vaultcraft" (src/main.ts `addRibbonIcon`) is fine |
| Automated lint | met | `npm run lint` uses eslint-plugin-obsidianmd recommended (eslint.config.mjs). Run `npm run verify` before tagging |

## Not verifiable here

- No live API call was made (no key available). Request shapes for Anthropic and OpenAI-compatible are checked against docs and mocked tests only. Owner: run Test connection and one small build with a real key before tagging.
- API key storage: `app.secretStorage` / `SecretComponent` (src/main.ts `getApiKey`, src/settings-tab.ts). `data.json` holds only the secret's name; `parseApiSettings` drops any stray key field.
- Settings UI (Engines, API key sub-tab, SecretComponent "Link...", Approve button) was viewed in Obsidian 1.15.1 on macOS on 2026-12-11 (dark theme): the API key sub-tab, including the Approve button and the empty-model state, was judged with no overlap or clipping; see HANDOFF for which other tabs were viewed. Screenshots are not committed (some show a local path).
- Platforms: tested on macOS only. Windows and Linux are untested; Claude Code and Codex on Windows are untested (`.cmd` shims are refused because the CLI is spawned without a shell).
- Live CLI builds: Claude Code (Haiku, PDF source) built 32 notes; Codex built one note from a short Markdown source. Claude Code needs poppler for PDFs (`brew install poppler`); PowerPoint and Word sources are unsupported with Claude Code and skipped in API mode. Claude runs with `--setting-sources ""`; the CLI's PATH gets its own folder first and `/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin` appended.

## Owner decisions

1. Run a real API-key build once with a real key (see above).
2. Create the public GitHub repo MikolajSapek/obsidian-vaultcraft, push, tag 0.1.0 (matches manifest, versions.json, docs/release-notes/0.1.0.md).
3. Add screenshots under docs/images/ and link them from README.md (placeholder under the version line).
4. Submit at community.obsidian.md; address automated review by releasing 0.1.1 or higher.
