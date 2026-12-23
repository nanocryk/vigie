#!/usr/bin/env bash
# ---
# description: Render a static HTML page or image of the current project to PNG with headless Edge (Chrome fallback), in a given state (--query) and animation time (--at)
# args:
#   page:
#     pattern: '[A-Za-z0-9_][A-Za-z0-9_/-]*'
#     help: Page path from the project folder, without .html (affiche, cartes/invitation)
#   width:
#     type: int
#     min: 200
#     max: 4000
#     optional: true
#     default: 1280
#   height:
#     type: int
#     min: 200
#     max: 6000
#     optional: true
#     default: 800
#   scale:
#     type: int
#     min: 1
#     max: 4
#     optional: true
#     default: 1
#     help: Device scale factor; 3 gives print quality for a sheet sized at 96 dpi
#   query:
#     pattern: '[A-Za-z0-9_-]+=[A-Za-z0-9_-]+(&[A-Za-z0-9_-]+=[A-Za-z0-9_-]+)*'
#     optional: true
#     help: URL query for the page (sheet=2, tab=photos); its values join the output file name
#   at:
#     type: int
#     min: 0
#     max: 60000
#     optional: true
#     help: Milliseconds into the CSS animations, frozen there by render.js
#   out:
#     choices: [renders, exports]
#     optional: true
#     default: renders
#     help: renders/ beside the page for checks, exports/ for a PNG handed to the user
# ---
set -euo pipefail
source "$CANIF_DIR/_lib/browser.sh"
url="$(page_url "$CANIF_PAGE")${CANIF_QUERY:+?$CANIF_QUERY}${CANIF_AT:+#t=$CANIF_AT}"

suffix=""
if [[ -n "${CANIF_QUERY:-}" ]]; then
  # sheet=2&theme=ink -> -2-ink
  for pair in ${CANIF_QUERY//&/ }; do suffix+="-${pair#*=}"; done
fi
suffix+=${CANIF_AT:+-t$CANIF_AT}

# Check renders land beside the page, numbered past its folder's highest
# prefix so a batch reads as one range: cartes/invitation ->
# cartes/renders/invitation/007-2.png. Exports keep one name.
if [[ "$CANIF_OUT" == renders ]]; then
  dir="$(dirname "$PWD/$CANIF_PAGE")/renders/$(basename "$CANIF_PAGE")"
  mkdir -p "$dir"
  last=0
  for f in "$dir"/[0-9][0-9][0-9]*.png; do
    [[ -e "$f" ]] || continue
    n=$(basename "$f"); n=${n%%[-.]*}
    [[ "$n" =~ ^[0-9]+$ ]] && (( 10#$n > last )) && last=$((10#$n))
  done
  out="$dir/$(printf '%03d' $((last + 1)))$suffix.png"
else
  out="$PWD/exports/$CANIF_PAGE$suffix.png"
  mkdir -p "$(dirname "$out")"
  rm -f "$out"
fi

# Virtual time lets fonts and images load before the capture.
"$browser" --headless=new --disable-gpu --hide-scrollbars \
  --force-device-scale-factor="$CANIF_SCALE" --virtual-time-budget=5000 \
  --window-size="$CANIF_WIDTH,$CANIF_HEIGHT" \
  --screenshot="$(cygpath -w "$out")" "$url" >/dev/null 2>&1
[[ -f "$out" ]] || { echo "the browser wrote no screenshot" >&2; exit 1; }
cygpath -m "$out"
