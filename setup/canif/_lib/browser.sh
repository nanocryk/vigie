# Sets $browser to a headless-capable browser: Edge first (present on every
# Windows), then Chrome.
browser=""
for candidate in \
  "/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" \
  "/c/Program Files/Microsoft/Edge/Application/msedge.exe" \
  "/c/Program Files/Google/Chrome/Application/chrome.exe" \
  "/c/Program Files (x86)/Google/Chrome/Application/chrome.exe"; do
  if [[ -x "$candidate" ]]; then browser=$candidate; break; fi
done
[[ -n "$browser" ]] || { echo "neither Edge nor Chrome found" >&2; exit 1; }

# Page path (relative, no .html) to its file:// URL, failing when missing.
page_url() {
  local src="$PWD/$1.html"
  [[ -f "$src" ]] || { echo "no such page: $src" >&2; exit 1; }
  echo "file:///$(cygpath -m "$src")"
}
