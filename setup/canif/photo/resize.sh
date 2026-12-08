#!/usr/bin/env bash
# ---
# description: Copy a photo into images/ of the current project as a JPEG with its longest side capped, upright per its EXIF orientation; the original is never touched
# args:
#   photo:
#     help: Path of the photo (JPEG, PNG, BMP, GIF, TIFF)
#   name:
#     pattern: '[A-Za-z0-9_][A-Za-z0-9_-]*'
#     optional: true
#     help: Output name without extension (default the photo's name)
#   max:
#     type: int
#     min: 200
#     max: 6000
#     optional: true
#     default: 2000
#     help: Longest side in pixels
# ---
set -euo pipefail
[[ -f "$CANIF_PHOTO" ]] || { echo "no such photo: $CANIF_PHOTO" >&2; exit 1; }
name=${CANIF_NAME:-$(basename "${CANIF_PHOTO%.*}")}
mkdir -p images
out="$PWD/images/$name.jpg"
[[ "$(cygpath -m "$(realpath "$CANIF_PHOTO")")" != "$(cygpath -m "$out")" ]] \
  || { echo "the copy would overwrite the original: pass --name" >&2; exit 1; }
size=$(powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$CANIF_DIR/_lib/resize.ps1")" \
  -Src "$(cygpath -w "$(realpath "$CANIF_PHOTO")")" -Out "$(cygpath -w "$out")" -Max "$CANIF_MAX")
size=${size//$'\r'/}
echo "$(cygpath -m "$out") ($size)"
