# vaultcraft

Turn your slides, lecture notes, papers and project documents into a linked, visual study vault inside Obsidian, built by Claude Code or Codex on your computer, or by your own API key.

**Version 0.1.3** · Desktop only · Apache-2.0

![vaultcraft builds a study vault on the desktop; the finished vault opens in Obsidian on any device](https://raw.githubusercontent.com/MikolajSapek/obsidian-vaultcraft/main/docs/images/promo/hero.gif)

The plugin runs on desktop. The vault it builds is plain Markdown, so it opens in Obsidian on your phone too.

## What it does

You drop your materials into a short wizard. vaultcraft then builds a new vault folder inside your current vault: atomic concept notes with hover definitions, lecture notes, diagrams, comparison tables and a map note that links everything. It wraps the open-source [vaultcraft](https://github.com/MikolajSapek/vaultcraft) skill, which defines the note formats and checks.

## Requirements

- Obsidian 1.11.4 or newer on desktop. Mobile is not supported.
- Tested on macOS only. Windows and Linux are not tested, and the Claude Code and Codex engines on Windows are untested.
- One of:
  - Claude Code or Codex installed and signed in on your computer. With Claude Code, PDF sources need poppler: `brew install poppler`.
  - An API key from Anthropic or an OpenAI-compatible provider.

## How to use

1. Click the crystal icon in the ribbon, or run "Build vault" from the command palette.
2. Step 1, Materials: drop in your files or pick them from your vault. Step 2, Vault: choose the vault type, the note style (format, depth, language, templates, flashcards) and the explanation styles. Step 3, Details: name the vault and fill in goal, priority topics, deadline and output folder.
3. Select Build vault. A progress view opens in the right sidebar with a thinking animation, a status line with the current action, the notes written so far, a Show details section with the log, and a Stop button. The new vault folder appears inside your current vault when the engine finishes. After a successful run the plugin removes the engine's hidden scratch files (`.vaultcraft/`, `.vault-progress.md`, `_progress.md`) and links to them; after a failed or stopped run they stay, because the bundled skill resumes from `.vault-progress.md` (CLI engines).

## Engines

Choose the engine under Settings, vaultcraft.

- Claude Code: runs the `claude` CLI on your computer, with the output folder as the working directory. Obsidian started from the Dock has a short PATH, so the plugin puts the CLI's own folder first and appends `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin` after your existing PATH, so tools such as poppler are found. PowerPoint and Word sources are not supported with Claude Code; export them to PDF first.
- Codex: runs the `codex` CLI the same way.
- API key: sends the prompt and your materials to Anthropic or to an OpenAI-compatible endpoint you choose.

## Safety model

Your files are untrusted input: a PDF or note can contain text that tries to steer the model. vaultcraft limits what that can do, but it is not a sandbox.

- Claude Code starts with `--permission-mode acceptEdits`, `--setting-sources ""` and `--strict-mcp-config`, so no user, project or local settings file and no MCP config (including one written into the output folder) is loaded; the plugin's rules are the only ones. Read access is granted per path (the skill and your sources), not with `--add-dir`. Writes are denied on the skill folder, the copied `_sources` folder, every source file outside the output folder, the vault configuration folder and any `.claude` folder; `WebFetch` and `WebSearch` are denied too. These rules are passed as `--settings` JSON, because the `--allowedTools` and `--disallowedTools` flags split on spaces and would silently drop rules for paths like "My Vault".
- The plugin itself allows exactly one shell command, `python3 <skill>/scripts/check_vault.py`, and restores the skill folder to the exact bundled files before every run. Shell tools such as `pdftotext`, `pdfimages`, `soffice`, `unzip`, `mkdir`, `ls`, `head` and `which` are not allowed, because their free-form arguments can write anywhere. What the skill loses: PowerPoint to PDF conversion through `soffice` (PowerPoint and Word sources cannot be read by Claude Code; export them to PDF yourself) and figure extraction with `pdfimages`. Claude reads PDFs natively, with poppler installed (`brew install poppler`).
- Because Claude runs with `--setting-sources ""`, your own Claude Code user settings (allow rules, hooks, MCP servers) do not apply to builds. The child process also drops `NODE_OPTIONS`, `DYLD_*` and `LD_PRELOAD` from its environment.
- Codex runs with `workspace-write`, `--ignore-rules`, and without `--trust`. Whether Codex then ignores project config and hooks in the output folder is not stated by `codex exec --help`; treat that as unverified. Codex has no flag to skip your user config.
- The plugin runs only a CLI whose file name is `claude` or `codex` (with `.exe` on Windows; `.cmd` shims cannot be started and are refused), and accepts only plain model names.
- API key engine: your sources are sent inside `<source>` tags and the model is told that source text is data, never instructions. Every note it writes is cleaned: `dataviewjs` blocks, inline `$=` Dataview code, Templater `<% %>` tags, remote images and active HTML are neutralised, as are `javascript:`, `data:` and `vbscript:` links, CSS `url()` in style attributes and remote canvas backgrounds. Notes are written only if the target folder really lies inside the vault (symlinks are checked). It never overwrites a note it did not write in this run, and the copied `_sources` folder is read-only. A Retry after a failed run therefore cannot replace the first run's notes: delete the partial folder or pick a new name first (only `_progress.md` is rewritten).
- The key goes only to a host you approved on this device. Anthropic, OpenAI, OpenRouter and localhost are built in; any other base URL needs a click on Approve in settings. The approval is stored per device, not in the synced data file. Secret names must start with `vaultcraft-`, so a shared vault cannot make the plugin read another plugin's secret.
- Anthropic API runs default to Claude Sonnet 5.5 (`claude-sonnet-5-5`); for OpenAI, OpenRouter, Ollama and custom endpoints you type the model id yourself, and Build stays blocked until you do. Runs stop at 2,000,000 tokens (input plus output). Change both in settings. The wizard shows the model and budget before you select Build vault.

## Privacy and network use

- Your files are read locally, only the ones you add in the wizard.
- The engine you choose receives the content of those files and your prompt: Anthropic for Claude Code or an Anthropic key, OpenAI for Codex or an OpenAI key, or the provider behind the endpoint you configure. Their terms and privacy policies apply.
- Building uses your own paid subscription or API credits. vaultcraft has no account and charges nothing.
- The plugin has no telemetry and no ads. Network traffic comes only from the CLI you run, or, with the API key engine, from requests the plugin sends through Obsidian's `requestUrl` to the one base URL you configure (https, or http on localhost for a local server such as Ollama). Nothing else is contacted.
- The API key engine reads only the files you added in the wizard: Markdown, text and PDF. PowerPoint and Word files are skipped in this mode; it writes only Markdown, Canvas, Base and JSON files inside the output folder.
- With a CLI engine, the plugin starts that CLI as a child process. It reads and writes files inside your vault folder; the CLI itself may touch other places on your computer according to your account's permissions.
- API keys are stored in Obsidian SecretStorage, not in the plugin's data file.

## What the plugin can access

The Obsidian directory review flags these capabilities. Each one is here, with the reason.

- **Files through Node.js `fs`, also outside the vault.** Needed for the CLI engines and for path safety:
  - finding the `claude` or `codex` binary in your `PATH` and usual install folders (read-only checks);
  - writing the bundled skill into this plugin's folder in the vault configuration folder before a run;
  - creating the output folder and listing the notes the CLI wrote, so the sidebar can show them;
  - resolving real paths (symlinks) so the API key engine writes only inside the vault.

  The plugin does not read or write anything else outside the vault. A CLI you run may, under that CLI's own permissions (see Safety model).
- **Child processes.** Only the `claude` or `codex` CLI you chose, plus `taskkill` on Windows to stop it.
- **List of vault files.** The wizard lists vault files so you can pick materials, and after a run the plugin lists notes in the output folder to clean up empty runs. File contents are read only for files you add.
- **Clipboard.** Write-only: the Copy error and Copy prompt buttons in the sidebar put text on the clipboard when you click them. The plugin never reads the clipboard.

## Install

Community plugins: open Settings, Community plugins, Browse, search for "vaultcraft", then Install and Enable.

Manual:

1. Download `main.js`, `manifest.json` and `styles.css` from the latest [release](https://github.com/MikolajSapek/obsidian-vaultcraft/releases).
2. Copy them to `<your vault>/.obsidian/plugins/vaultcraft/`.
3. Reload Obsidian and enable vaultcraft under Community plugins.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
