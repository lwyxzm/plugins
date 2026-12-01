# pstack in Orca

Apply this overlay on top of the host adapter (`antigravity.md`, `claude-code.md`, or `codex.md`) ONLY in an Orca-managed session. An Orca worker preamble with Task and Dispatch IDs, an injected `ORCA_AGENT_SESSION_ID` in a chat, or `ORCA_TERMINAL_HANDLE` in an Orca terminal identifies the session, and `ORCA_CLI_COMMAND` locates the executable. A bare `orca` binary on `PATH` alone does not establish an Orca session. Outside Orca, skip this file completely and follow the host adapter as written.

## 1. Precedence & Executable Discovery

1. **Orca worker preamble** (when you are a dispatched worker), then repository and user rules.
2. **This Orca overlay** (`./orca.md`), for cross-vendor seats, isolated worktrees, supervised workers, and `/setup-pstack`.
3. **Host adapter** (`./antigravity.md`, `./claude-code.md`, or `./codex.md`), for everything inside the host process (tool names, built-in subagents, paths, and Antigravity's 1x quota rules).

Resolve the executable with Orca's discovery rules: use `$ORCA_CLI_COMMAND` when set, else `orca-dev` inside an Orca dev checkout (`ORCA_DEV_REPO_ROOT` set), else `orca-ide` on Linux outside an Orca terminal, else `orca`. Below, `ORCA` stands for that resolved executable; quote its path if it contains spaces. Read `ORCA skills get orchestration` once per session before dispatching (and `ORCA skills get orca-cli` for workspace/terminal operations or one-way handoffs). When this overlay disagrees with the live version-matched `orchestration` guide, the live guide wins, except for model choice: a role configured in `orca-models.md` (§4) counts as the user naming that model, so its `--model`/`--effort` are passed even though the guide says to add `--model` only when the user named one.

## 2. Routing: Built-In Subagents (1x Quota) vs Orca Workers

Keep work in the host's built-in subagents whenever no other vendor or separate worktree is needed. They stay at 1x quota, start fast, and share the session's rules.

| Work | Route |
| --- | --- |
| Same-vendor read-only exploration and short helpers in the current workspace (`poteto-agent` delegates, `readonly: true` research, `generalPurpose`) | Host built-in subagent per the host adapter. In Antigravity, always use built-in `TypeName: "research"` (read-only) or `TypeName: "self"` (write/command) — never custom agents or `define_subagent` (see `antigravity.md` Standard quota). |
| `comment-sicko` (`/no-comments`) | Host built-in write-capable subagent in the parent working tree (Antigravity: `TypeName: "self"`, `Workspace: "inherit"`) because it deletes comments in place and `/no-comments` reviews its diff. Never route it to read-only `research`. |
| `/arena` Phase B candidates | One Orca worker per seat with `--worktree new-child --name <short-name>`. |
| `/arena` Phase C cross-judge, `/interrogate` reviewers, named second opinions ("Have Codex/Claude/Antigravity review this") | Orca worker of the target vendor with `--worktree current` and `Read-only review: do not edit any files.` as its first rule (verify `git status --porcelain` stays unchanged afterward), or `--worktree new-child` when the reviewer must run builds/repros that mutate files. |
| `/pstack-swarm` / `/swarm` arms needing isolated checkouts or another vendor | One Orca worker per arm with `--worktree new-child --name <short-name>`. Same-vendor read-only sweeps can stay on host built-in subagents. |
| Any role configured for another vendor, or explicit user request for Orca workers | Orca worker of that vendor's agent (`--worktree current` unless isolation / `environment: "cloud"` requires `new-child`). |
| One-way handoffs (nothing expected back) | Do not use `worker-start`; use `ORCA worktree create --name <name> --no-parent --agent <agent> --prompt "<brief>" --json` or `ORCA agent launch --agent <agent> --prompt "<brief>" --json`. |

- **Antigravity 1x quota invariant:** Orca's `--agent antigravity` selects the Antigravity provider runtime (a fresh top-level default-agent session at 1x quota). It is NOT Antigravity's custom-agent `agy --agent <name>` flag. Never pass a custom agent name to `agy` or invoke custom agents / `define_subagent` from an Orca Antigravity coordinator or worker.
- **Antigravity Plan Mode:** When `exit_plan_mode` is present, start no Orca workers during Plan Mode; plan them and launch them in the Execute turn.
- **No silent fallback:** Verify target agents via `ORCA agent installed --environment local --json`. If a configured Orca agent, model, or required option is unavailable or refused, report the affected seat and ask the user instead of silently collapsing a cross-vendor panel or falling back to `run-external-agent.mjs`.

## 3. Starting Workers & Collecting Results

1. **Pin local execution:** Pass `--environment local` on local `agent installed`, `worker-start`, `run-create`, `task-create`, `task-list`, and `worker-list` commands so `ORCA_ENVIRONMENT` or a pairing code cannot misroute them. Use `--on <server>` only for paired servers (read `ORCA skills get orchestration --reference references/placement-and-remote.md` first).
2. **Group multi-worker phases under one Run:** When a phase starts more than one worker (such as `/arena`, `/interrogate`, or multi-arm `/pstack-swarm`), create a shared Run first with `ORCA orchestration run-create --environment local --objective "<goal>" --json` and pass `--run <run_id>` to every `worker-start` in that phase so all seats can be listed and cleaned up together via `ORCA orchestration worker-list --environment local --run <run_id>`.
3. **Write specs to files, never heredocs:** Write each worker's self-contained brief with a file tool and pass `--spec-file <path>`. Never use heredocs (`<<`) or here-strings (`<<<`), which can hang the shell.
4. **Worker kickoff contract:** Workers see no parent history. State the target, deliverable, editable scope, constraints, and verification commands. Under `/poteto-mode`, line 1 of every spec is `Read <pstack>/skills/poteto-mode/worker.md before anything else.` (absolute path) plus a one-line inline fallback (work solo without subagents unless authorized, hold to kickoff bar, report only verified runs). When a worker takes a `poteto-agent` or `comment-sicko` brief, reference the host's brief path (`<pstack>/docs/harness/briefs/<name>.md` in Antigravity; `<pstack>/agents/<name>.md` in Claude Code and Codex) or inline it for remote hosts. If the user named the execution machine, end the spec with `Placement: this machine (local), the user named it.`.
5. **Worktree rules:**
   - Never run raw `git worktree add`; let `worker-start` create worktrees.
   - For `--worktree new-child`, pass an explicit branch name or commit SHA for `--base-branch` (e.g., `git rev-parse HEAD`) when branching from the coordinator's current commit, because bare `--base-branch HEAD` can resolve against the repository's primary checkout instead of a secondary worktree.
   - Because `new-child` checks out a Git ref without uncommitted edits, if `git status --porcelain` is dirty and those edits are in scope, write `git diff --binary HEAD` to a patch file outside the repo (and copy in-scope untracked files beside it) and instruct each worker to apply them in its own child worktree. Respect Expo/mobile cache rules (never `--clean` or delete `ios/`, `android/`, or native build caches).
   - Never pass creation flags (`--name`, `--repo`, `--base-branch`, `--display-name`, `--comment`, `--setup`) with `--worktree current`.
6. **Parallel launch in one shell command (up to ~4 workers per group):** Separate tool calls run sequentially and each `worker-start` waits for agent readiness. Follow `ORCA skills get orchestration --reference references/parallel-start.md` with per-worker receipt and error files (passing `--run "$run_id"` from `run-create`):

```sh
receipts=$(mktemp -d)
ORCA orchestration worker-start --environment local --run "$run_id" --spec-file seat-a.md --worktree new-child --name seat-a --agent codex --json >"$receipts/a.out" 2>"$receipts/a.err" & a_pid=$!
ORCA orchestration worker-start --environment local --run "$run_id" --spec-file seat-b.md --worktree new-child --name seat-b --agent antigravity --json >"$receipts/b.out" 2>"$receipts/b.err" & b_pid=$!
a_status=0; wait "$a_pid" || a_status=$?
b_status=0; wait "$b_pid" || b_status=$?
printf 'seat-a exit %s\nseat-b exit %s\n' "$a_status" "$b_status"
cat "$receipts/a.out" "$receipts/a.err" "$receipts/b.out" "$receipts/b.err"
```

Read every receipt and follow `next` or printed recovery steps. If a receipt is missing or cut off, check `ORCA orchestration worker-list --environment local` before doing anything else — never re-launch the same spec blindly.

7. **Reactive wakeup (never poll):** End your turn after launching workers. Orca wakes you with `worker_done`, `question`, and `escalation` messages. Never run `sleep`, polling loops, or ad-hoc `orca orchestration check` scripts (calling `check` drains the mail that wakes you); run `check` only when a wake explicitly prints that command.
8. **Steering, reading, cross-judge & worker mode:**
   - Never steer or read workers via `orca terminal` (structured chat workers have none). Use `ORCA orchestration worker-read --dispatch <dispatch_id>` (pass `--source transcript` when a step needs exact commands and output), `ORCA orchestration send --to dispatch:<dispatch_id> --subject "<topic>" --body-file <path>` (maps Cursor `resume`), and `ORCA orchestration reply --id <message_id> --body-file <path>`.
   - Start a fresh worker for re-reviews or fix checks so the reviewer keeps fresh eyes.
   - For `/arena` Phase C cross-judge, pick an eligible model from a vendor different from the coordinator's and give anonymous candidate labels (`candidate-1`, `candidate-2`, ...).
   - When you are the dispatched worker: `AskQuestion` maps to `ORCA orchestration ask` (then end your turn), do delegated skill steps inline unless the task authorizes sub-workers, and report completion once with `worker_done`.

## 4. Models & `/setup-pstack` in Orca

- **Shared config file:** Inside Orca, Antigravity, Claude Code, and Codex share `${XDG_CONFIG_HOME:-$HOME/.config}/pstack/orca-models.md` as the single source of truth for role and panel-seat overrides. Its lines take precedence over standalone host rule files and apply to every `worker-start`, whether or not a pstack skill is running. Read it before your first dispatch in a session; Antigravity's plugin also injects it at session start through its `SessionStart` hook. For any omitted role, use the host adapter default for native delegation and the skill's default for cross-vendor panels. Keep `orca-models.md` separate from standalone rule files.
- **Spec mapping:**

| Role value | Orca `worker-start` flags |
| --- | --- |
| `orca:<agent>` | `--agent <agent>` (omit `--model` and `--effort`; uses that agent's default). |
| `orca:<agent>/<model>[:<effort>]` | `--agent <agent> --model <model>` (+ `--effort <effort>` when present). |
| `gpt-<id>[-<effort>]` (or `gpt-<id> <effort>`) | `--agent codex --model gpt-<id>` (+ `--effort <effort>` when present). |
| `claude-<family>-<ver>-<effort>[-fast]` | `--agent claude --model claude-<family>-<ver> --effort <effort>`. Prefer `claude` over Antigravity's Claude mirror. `worker-start` has no per-launch fast-mode flag: if `-fast` is required, verify fast-mode configuration or ask the user to confirm before dispatching without it. |
| `gemini-<ver>-<variant>-<effort>` | `--agent antigravity --model gemini-<ver>-<variant> --effort <effort>` (or exact host-confirmed model ID if the execution host encodes tier in the ID). |
| `cli:codex[:<model>]`, `cli:claude[:<model>[:<effort>]]` | Map to `--agent codex` / `--agent claude` Orca workers instead of `run-external-agent.mjs` inside Orca. |
| `inherit`, `inherit-parent`, `auto` | Host built-in subagent when no separate worktree is needed; if isolation forces an Orca worker, pass the confirmed parent agent/model/effort (or confirm with the user if agent defaults might differ). |

- **`--effort` requires `--model`.** Never pass `--effort` without `--model`.
- **Vendor classification:** Classify by model family, not launcher: `claude-*` (including `claude-fable-*`) -> `anthropic`; `gemini-*` -> `google`; `gpt-*` -> `openai`.
- **Reporting worker effort:** Read `--effort` or process argv, never raw numeric `reasoning_effort` (it is not on a 0–100 scale).
- **`/setup-pstack` in Orca:**
  1. Run `ORCA agent installed --environment local --json` (`result.agents[].id`). Pair installed agents with confirmed/entitled model IDs and efforts (`xhigh` or below) plus `inherit-parent`, `auto`, and `orca:<agent>`. Treat any unentitled or unavailable default (such as an unentitled model) as unresolved and ask the user.
  2. Load `${XDG_CONFIG_HOME:-$HOME/.config}/pstack/orca-models.md` if present; otherwise start from upstream `setup-pstack` Step 5 defaults (applying Step 2 retirement/migration rules) and Step 3 budget ladder (`large` / `medium` / `small` on `xhigh > high > medium > low`).
  3. Confirm the role table, create `${XDG_CONFIG_HOME:-$HOME/.config}/pstack/` if needed, and write `orca-models.md` as plain Markdown (no frontmatter, `# defaults: 3`, `# budget: ...`, one line per role). Do NOT overwrite standalone host rule files during an Orca `/setup-pstack` run.

## 5. Clean Up Created Worktrees

Each `--worktree new-child` or `new-top-level` dispatch leaves a worktree and a branch behind. Removing them is part of finishing, not optional.

1. Record the created worktree identifier (`result.workspace` / path) and execution host (`--environment local` or `--on <server>`) from each `worker-start` receipt that used `new-child` or `new-top-level`. Never include pre-existing or `--worktree current` workspaces in the cleanup list.
2. Clean up once the worker(s) or Run have settled and their result is safe: merged, cherry-picked, or reported to the user who confirmed what to keep. For a multi-worker Run, you may cross-check against `ORCA orchestration worker-list --environment local --run <run_id>`, still removing only the created worktree IDs recorded from launch receipts.
3. Remove **child worktrees before their parent** on their recorded host, each with `ORCA worktree rm --environment local --worktree "id:<workspace_id>" --delete-branch` (or `--worktree "path:<path>"` when only the path was recorded; substitute the recorded `--environment <selector>` for remote hosts). Orca stops sessions inside the worktree and preserves any branch whose commits it cannot prove are merged.
4. Never use `git worktree remove`, `rm -rf`, or `--force` for Orca-managed worktrees. If Orca refuses a removal, report the worktree path and reason to the user as a decision.
5. End your final reply with the worktrees removed and any branches Orca kept, including the commit SHA each branch holds.

| Cursor | Orca |
| --- | --- |
| The Worktree cleanup playbook (`git worktree list`, `git worktree remove --force <path>`) | `ORCA worktree list --environment local --json` and `ORCA worktree rm --environment local --worktree "path:<path>" --delete-branch`, keeping the same gates (pinned or active chats win; uncommitted work needs the user's decision first). |
| `/deslop` from `cursor-team-kit` | Bundled at `<pstack>/skills/deslop/SKILL.md`; read and follow it locally. |
