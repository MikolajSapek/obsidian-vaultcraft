#!/usr/bin/env bash
# Build vaultcraft and install the exact artefacts in the local test vault.
# Reload the plugin in Obsidian after this script finishes.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="${VAULTCRAFT_TEST_PLUGIN_DIR:-$HOME/ObsidianVaults/Testvault/Testvault/.obsidian/plugins/vaultcraft}"
REQUIRED=(main.js manifest.json)
OPTIONAL=(styles.css)

echo "==> Building plugin"
(cd "$ROOT" && npm run build)

for f in "${REQUIRED[@]}"; do
  [[ -f "$ROOT/$f" ]] || { echo "FAIL: missing build artefact $f" >&2; exit 1; }
done

ARTIFACTS=("${REQUIRED[@]}")
for f in "${OPTIONAL[@]}"; do
  [[ -f "$ROOT/$f" ]] && ARTIFACTS+=("$f")
done

mkdir -p "$TARGET"
echo "==> Installing in $TARGET"
for f in "${ARTIFACTS[@]}"; do
  cp "$ROOT/$f" "$TARGET/$f"
done

echo "==> Verifying identical installs"
for f in "${ARTIFACTS[@]}"; do
  a="$(shasum -a 256 "$ROOT/$f" | awk '{print $1}')"
  b="$(shasum -a 256 "$TARGET/$f" | awk '{print $1}')"
  [[ "$a" == "$b" ]] || { echo "FAIL: $f differs in $TARGET" >&2; exit 1; }
done

echo "Done. In Obsidian: Settings > Community plugins > reload vaultcraft (or run 'Reload app without saving')."
