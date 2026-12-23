# Shared helpers for web scripts with `output: summary`: the raw output of a tool run in web/ goes to
# canif's log, the summaries are marked to be printed. A tool that fails without a summary needs
# nothing here: canif prints its last lines.

# The tools' output, for the summaries to read.
web_log=$(mktemp)
web_code=0
trap 'rm -f "$web_log"' EXIT
export NO_COLOR=1
cd "$CANIF_PROJECT/web"

# Marks the lines read on stdin, so canif prints them.
show() {
  sed "s/^/$CANIF_SHOW /"
}

# Runs the command, adding its output to web_log; sets web_code.
web_capture() {
  "$@" 2>&1 | tee -a "$web_log"
  web_code=${PIPESTATUS[0]}
}

# One line per type error, then a count.
typecheck() {
  web_capture npx tsc --noEmit --pretty false
  local errors
  errors=$(grep -cE '^[^ ].*\([0-9]+,[0-9]+\): error TS' "$web_log")
  grep -E '^[^ ].*\([0-9]+,[0-9]+\): error TS' "$web_log" | show
  if [[ $web_code -eq 0 ]]; then
    echo "$CANIF_SHOW types clean"
  elif [[ $errors -gt 0 ]]; then
    echo "$CANIF_SHOW $errors type errors"
  fi
}

# Failure details, then the file and test totals.
run_tests() {
  web_capture npx vitest run "$@"
  sed -n -E '/(Failed Tests|Failed Suites|Unhandled Error)/,/^ *Test Files /p' "$web_log" \
    | grep -vE '^ *Test Files ' | cat -s | head -150 | show
  grep -E '^ *(Test Files|Tests) ' "$web_log" | sed -E 's/^ +//' | show
}
