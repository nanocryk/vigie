// Render helper, loaded first in <head> as a classic script (modules are
// blocked on file://). Query pairs land as data-<key> on <html>; sheet=<n>
// shows only the n-th .sheet; #t=<ms> freezes every CSS animation at that time.
(() => {
  const root = document.documentElement;
  for (const [key, value] of new URLSearchParams(location.search)) {
    root.dataset[key] = value;
  }

  document.addEventListener("DOMContentLoaded", () => {
    const sheet = Number(root.dataset.sheet);
    if (Number.isInteger(sheet) && sheet >= 1) {
      // Removed rather than hidden, so sibling selectors (.sheet + .sheet)
      // stop matching the kept sheet.
      document.querySelectorAll(".sheet").forEach((el, i) => {
        if (i + 1 !== sheet) el.remove();
      });
    }
  });

  const frozen = /^#t=(\d+)$/.exec(location.hash);
  if (frozen !== null) {
    const t = Number(frozen[1]);
    window.addEventListener("load", async () => {
      await document.fonts.ready;
      requestAnimationFrame(() => {
        for (const animation of document.getAnimations()) {
          animation.pause();
          animation.currentTime = t;
        }
      });
    });
  }
})();
