#!/usr/bin/env bash
# Runs sync-skill.sh against a temporary fixture repo and a temporary destination.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
fail() { echo "FAIL: $1" >&2; exit 1; }

REPO="$TMP/repo"
S="$REPO/skills/vaultcraft"
mkdir -p "$S/references" "$S/templates" "$S/scripts"
echo "# skill" > "$S/SKILL.md"
echo "x" > "$S/references/x.md"
echo "y" > "$S/templates/y.md"
echo "print('ok')" > "$S/scripts/check_vault.py"
git -C "$REPO" init -q
git -C "$REPO" add -A
git -C "$REPO" -c user.name=t -c user.email=t@t commit -q -m fixture
git -C "$REPO" tag v9.9.9

export VAULTCRAFT_REPO="$REPO"
export SKILL_DEST="$TMP/dest/skill"
mkdir -p "$TMP/dest"

"$ROOT/scripts/sync-skill.sh" v9.9.9 >/dev/null
D="$SKILL_DEST"
[[ -f "$D/SKILL.md" ]] || fail "SKILL.md missing"
[[ -f "$D/references/x.md" ]] || fail "references/x.md missing"
[[ -f "$D/templates/y.md" ]] || fail "templates/y.md missing"
[[ -f "$D/scripts/check_vault.py" ]] || fail "check_vault.py missing"
grep -q "v9.9.9" "$D/VERSION" || fail "VERSION lacks v9.9.9"

BEFORE="$(cat "$D/VERSION")"
if "$ROOT/scripts/sync-skill.sh" v0.0.0-bogus >/dev/null 2>&1; then
  fail "bogus tag exited 0"
fi
[[ "$(cat "$D/VERSION")" == "$BEFORE" ]] || fail "failed sync altered dest"
ls "$TMP/dest" | grep -q '^\.skill-sync' && fail "stage dir left behind"

echo "PASS: sync-skill"
