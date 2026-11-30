# pstack harness tree

This folder is generated from `pstack/skills`, `cursor-team-kit/skills/deslop`, `pstack/agents`, `pstack/docs/guide`, `pstack/docs/harness`, `pstack/README.md`, `pstack/LICENSE`, `pstack/plugin.json`, and `scripts/orca-plugin`. Do not edit it by hand.

Cursor uses `pstack/` directly. Claude Code, Antigravity, and Codex install from `claude-code/`, `antigravity/`, and `codex/`. Orca can install and auto-refresh all three hosts via the self-contained Orca plugin in `orca/`. The generated trees omit files such as `pstack/automations`. Links to omitted pstack files point to GitHub.

After editing those sources, run `node scripts/generate-pstack-harness-trees.mjs` from the repository root and commit the result.
