#!/usr/bin/env bash
# ---
# description: Export a static HTML page of the current project to PDF with headless Edge (Chrome fallback); paper size comes from the page's @page rule
# args:
#   page:
#     pattern: '[A-Za-z0-9_][A-Za-z0-9_/-]*'
#     help: Page path from the project folder, without .html (affiche, cartes/invitation)
# ---
set -euo pipefail
source "$CANIF_DIR/_lib/browser.sh"
url=$(page_url "$CANIF_PAGE")

out="$PWD/exports/$CANIF_PAGE.pdf"
mkdir -p "$(dirname "$out")"
rm -f "$out"
"$browser" --headless=new --disable-gpu --no-pdf-header-footer \
  --virtual-time-budget=5000 --print-to-pdf="$(cygpath -w "$out")" "$url" >/dev/null 2>&1
[[ -f "$out" ]] || { echo "the browser wrote no PDF" >&2; exit 1; }
cygpath -m "$out"
