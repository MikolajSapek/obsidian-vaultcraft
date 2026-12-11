# vaultcraft for Obsidian

vaultcraft for Obsidian turns your slides, lecture notes, papers and project documents into a linked, richly visual knowledge vault. It wraps the vaultcraft skill: you answer a few questions in a wizard, and the plugin builds a prompt for the skill.

Status: 0.1.0-dev. Today the wizard collects your answers and copies the finished prompt to the clipboard. Running Claude Code or Codex from inside Obsidian arrives in the 0.1.0 release.

## Requirements

- Obsidian 1.11.4 or newer
- Desktop only (Windows, macOS, Linux); mobile is not supported
- Claude Code or Codex installed and signed in on your computer

## Installation

Community plugins: search for "vaultcraft" in Settings, Community plugins, Browse (available once the plugin is listed).

Manual, from a GitHub release:

1. Download `main.js`, `manifest.json` and `styles.css` from the latest release.
2. Put them in `<your vault>/.obsidian/plugins/vaultcraft/`.
3. Reload Obsidian and enable vaultcraft under Community plugins.

## Usage

1. In Settings, vaultcraft, choose the engine: Claude Code or Codex.
2. Click the crystal icon in the ribbon, or run the command "Build vault" from the command palette.
3. The wizard asks, in order: vault type, format, depth, language, templates (studies and teaching only), explanation styles, flashcards, urgency, name, goal, priority topics, deadline, output folder and sources.
4. Click Build. In this version the prompt is copied to the clipboard.

## Privacy and network

- The plugin itself makes no network calls and sends no telemetry.
- When the CLI engine ships, the plugin will start the CLI you chose (Claude Code or Codex) as a child process, with your vault folder as the working directory.
- When the CLI engine ships, your materials and prompts will go to that CLI's provider (Anthropic or OpenAI) under your own account and subject to that provider's terms.
- The output-folder restriction is an instruction to the agent plus path checks in the plugin. It is not a sandbox, and the CLI keeps the permissions your own account gives it.

## Roadmap

A bring-your-own API key engine is planned for 0.2.

## License

Apache-2.0. The bundled skill comes from the open-source [vaultcraft](https://github.com/MikolajSapek/vaultcraft) repository.
