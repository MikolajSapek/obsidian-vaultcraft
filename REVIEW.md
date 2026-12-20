# Review rules

- A failure here means the plugin breaks inside a user's vault: lost or overwritten notes, a leaked API key, a spawned engine that is not cleaned up, or a release whose metadata disagrees.
- Every finding needs file:line evidence. No evidence, no finding.
- Skip what scripts/check.sh already checks (types, tests, lint, build, release metadata).
- skill/ is synced from the vaultcraft repo and ships inside main.js: flag any hand edit.
- API keys and vault paths must never reach logs or error messages.
- At most 5 nits.
