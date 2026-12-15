#!/usr/bin/env bash
# Gets or renews the Tailscale certificate and points config.json at it, with the
# copy of vigie that serve.sh runs. A running server loads the new certificate on
# its next restart.
set -uo pipefail
cd "$(dirname "$0")"
exe=""
[[ $OSTYPE == msys* || $OSTYPE == cygwin* ]] && exe=.exe
running=target/serve/vigie$exe
if [[ ! -f $running ]]; then
  echo "$running not found: run serve.sh once first"
  exit 1
fi
"$running" tailscale
