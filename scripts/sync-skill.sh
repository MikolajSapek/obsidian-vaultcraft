#!/usr/bin/env bash
# Copy the vaultcraft skill from a pinned tag into ./skill (committed, reproducible).
# Usage: scripts/sync-skill.sh [tag]   (default v0.6.28; repo via VAULTCRAFT_REPO, default ~/vaultcraft; dest via SKILL_DEST, default ./skill)
set -euo pipefail

TAG="${1:-v0.6.28}"
REPO="${VAULTCRAFT_REPO:-$HOME/vaultcraft}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${SKILL_DEST:-$ROOT/skill}"

if ! git -C "$REPO" rev-parse --git-dir >/dev/null 2>&1; then
  echo "FAIL: not a git repo: $REPO" >&2
  exit 1
fi
if ! SHA="$(git -C "$REPO" rev-parse --verify --quiet "refs/tags/$TAG^{commit}")"; then
  echo "FAIL: tag '$TAG' not found in $REPO" >&2
  exit 1
fi

# Stage next to DEST so the final mv stays on one filesystem.
STAGE="$(mktemp -d "$(dirname "$DEST")/.skill-sync.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

mkdir "$STAGE/raw" "$STAGE/new"
git -C "$REPO" archive "$TAG" skills/vaultcraft | tar -x -C "$STAGE/raw"
SRC="$STAGE/raw/skills/vaultcraft"

cp "$SRC/SKILL.md" "$STAGE/new/SKILL.md"
cp -R "$SRC/references" "$STAGE/new/references"
cp -R "$SRC/templates" "$STAGE/new/templates"
mkdir "$STAGE/new/scripts"
cp "$SRC/scripts/check_vault.py" "$STAGE/new/scripts/check_vault.py"
printf 'tag: %s\ncommit: %s\n' "$TAG" "$SHA" > "$STAGE/new/VERSION"

# Swap: move old aside, move new in, drop old.
if [[ -e "$DEST" ]]; then
  mv "$DEST" "$STAGE/old"
fi
if ! mv "$STAGE/new" "$DEST"; then
  [[ -e "$STAGE/old" ]] && mv "$STAGE/old" "$DEST"
  echo "FAIL: could not move new skill into $DEST (old copy restored)" >&2
  exit 1
fi

echo "Synced vaultcraft skill $TAG ($SHA) into $DEST"
