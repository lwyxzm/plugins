# pstack model configuration (Antigravity)
# 1x standard quota: always run the default Antigravity primary agent and built-in `self` / `research` subagents with briefs in `docs/harness/briefs/` (never custom agents or `define_subagent`).
# Overlay precedence: Orca (`docs/harness/orca.md`, shared `~/.config/pstack/orca-models.md`) > T3 Code (`docs/harness/t3-code.md`, shared `~/.config/pstack/t3-models.md`) > this file.
# One line per role. Omitted roles follow upstream skill defaults (routed via ./orca.md in Orca, ./t3-code.md in T3 Code, or `inherit` in standalone Antigravity).
# Built-in subagents (`invoke_subagent` / `run_workflow`) only accept: `inherit`, `pro`, `flash`, `flash_lite`.
# Customize any role or panel seat individually using:
#   - `inherit` / `inherit-parent` / `auto` (parent model)
#   - Canonical pstack slugs (routed via `orca orchestration worker-start` in Orca or `delegate_task` in T3 Code)
#   - `orca:<agent>[/<model>[:<effort>]]` (explicit Orca worker target, e.g. `orca:codex/gpt-6.2-sol:high`)
#   - `t3:<providerInstanceId>/<model>[:<effort>[:fast]]` (explicit T3 Code target)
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
