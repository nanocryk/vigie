#!/usr/bin/env bash
# ---
# description: Format the web app with prettier, or list unformatted files with --check; the changed or unformatted files, then a count
# output: summary
# args:
#   check:
#     type: flag
#     help: List files needing formatting without writing
# ---
set -uo pipefail
source "$CANIF_DIR/_lib/web.sh"

if [[ -n "${CANIF_CHECK:-}" ]]; then
  web_capture npx prettier --check --log-level warn .
  files=$(grep -E '^\[warn\] [^ ]+$' "$web_log" | sed -E 's/^\[warn\] //')
  if [[ $web_code -eq 0 ]]; then
    echo "$CANIF_SHOW all formatted"
  elif [[ -n "$files" ]]; then
    echo "$files" | show
    echo "$CANIF_SHOW $(echo "$files" | wc -l) unformatted files"
  fi
else
  web_capture npx prettier --write --list-different .
  if [[ $web_code -eq 0 ]]; then
    show <"$web_log"
    echo "$CANIF_SHOW $(grep -c . "$web_log") files changed"
  fi
fi
exit "$web_code"
