#!/bin/sh
# Antigravity SessionStart hook: in an Orca-managed session, inject the shared
# pstack role/model table so every coordinator sees it without reading docs first.
cat >/dev/null 2>&1

models="${XDG_CONFIG_HOME:-$HOME/.config}/pstack/orca-models.md"

if [ -z "${ORCA_AGENT_SESSION_ID-}${ORCA_TERMINAL_HANDLE-}${ORCA_PANE_KEY-}" ] || [ ! -r "$models" ]; then
  printf '{}\n'
  exit 0
fi

overlay="${PLUGIN_ROOT:-$(pwd)}/docs/harness/orca.md"

json_escape() {
  tr -d '\r\000-\010\013\014\016-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e "s/$(printf '\t')/\\\\t/g" | awk 'BEGIN { ORS = "\\n" } { print }'
}

message=$(
  {
    printf 'pstack in Orca: the shared role/model config below (%s) is authoritative for every `orca orchestration worker-start` you run in this session, with or without a pstack skill. ' "$models"
    printf 'For a role listed here, pass the `--agent`/`--model`/`--effort` that %s section 4 maps it to; a configured role counts as the user naming the model. ' "$overlay"
    printf 'Read %s before your first dispatch.\n\n' "$overlay"
    cat "$models"
  } | json_escape
)

printf '{"injectSteps":[{"systemMessage":{"systemMessage":"%s"}}]}\n' "$message"
