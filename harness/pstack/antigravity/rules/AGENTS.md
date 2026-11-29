# pstack model configuration (Antigravity)
# 1x standard quota: always run the default Antigravity primary agent and built-in `self` / `research` subagents with briefs in `docs/harness/briefs/` (never custom agents or `define_subagent`).
# In Orca-managed sessions, `docs/harness/orca.md` and `${XDG_CONFIG_HOME:-$HOME/.config}/pstack/orca-models.md` take precedence over this file.
# One line per role. Omitted roles follow upstream skill defaults (routed via ./orca.md in Orca, or `inherit` in standalone Antigravity).
# Built-in subagents (`invoke_subagent` / `run_workflow`) only accept: `inherit`, `pro`, `flash`, `flash_lite`.
# Customize any role or panel seat individually using:
#   - `inherit` / `inherit-parent` / `auto` (parent model)
#   - Canonical pstack slugs (routed via `orca orchestration worker-start` in Orca)
#   - `orca:<agent>[/<model>[:<effort>]]` (explicit Orca worker target, e.g. `orca:codex/gpt-6.2-sol:high`)
#   - `cli:codex[:<model>]` or `cli:claude[:<model>[:<effort>]]` (standalone CLI runner; mapped to Orca workers inside Orca)
#   - `swarm:<agy-model-slug>` (Antigravity `swarm` tool)
#
# defaults: 3
# budget: large (xhigh)
feature, refactoring: inherit
bug-fix: inherit
perf-issue: inherit
hillclimb: inherit
judgment and prose: inherit
swarm workers: inherit
