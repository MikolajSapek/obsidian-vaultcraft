#!/usr/bin/env bash
# Single entry point for local, hook and CI checks. Any failure exits non-zero.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

npm ci
npm run typecheck
npm test
npm run lint
npm run build
npm run test:sh
node scripts/check-plugin-release.mjs
