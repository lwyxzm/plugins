# pstack Harness (Orca Plugin)

Self-contained Orca plugin wrapper for this fork's custom `pstack` harness.

- **Antigravity (`~/.gemini`)**: installs the native 1x-quota plugin at `~/.gemini/config/plugins/pstack/` (zero `agents/` directory, `pstack-swarm` rename, explicit invocation guards, preserved custom `rules/AGENTS.md`) and syncs skill symlinks in `~/.gemini/config/skills/`.
- **Claude Code (`~/.claude`)**: installs the full bundle under `~/.pstack-harness/claude-code/` and marker-protected stubs under `~/.claude/skills/` (with automatic `general-purpose` brief fallback when the Claude plugin is not registered).
- **Codex (`~/.codex`)**: installs the full bundle under `~/.pstack-harness/codex/` and marker-protected stubs + `agents/openai.yaml` manual-invocation policies under `~/.agents/skills/`.
- **Shared Orca overlay**: all three hosts share `docs/harness/orca.md` and `~/.config/pstack/orca-models.md` inside Orca while keeping standalone adapters outside Orca.

## Install in Orca

```sh
orca plugin install ./harness/pstack/orca
```

Approve the trusted-worker access prompt, then run **pstack Harness: Install or update skills for my agents** from the Orca command palette. Future plugin updates refresh installed agents automatically on activation and display the installed version in the status bar.

## Standalone CLI & Doctor

```sh
node harness/pstack/orca/cli.mjs install
node harness/pstack/orca/cli.mjs status
node harness/pstack/orca/cli.mjs doctor
node harness/pstack/orca/cli.mjs uninstall
```
