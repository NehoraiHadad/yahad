/* Sets data-scheme on <html> before the first paint, so a dark device never flashes light.
 * A classic, render-blocking file because the CSP allows no inline script. Keep in step with
 * web/ui/scheme.ts (same key, same rules); tests/ui-scheme.test.ts runs this file. */
(function () {
  var root = document.documentElement, scheme = 'light', pref = null;
  try {
    pref = localStorage.getItem('yachad-scheme');
    // 0.7 stored yachad-dark as "true"/"false" on every visit, so only "true" was a choice.
    var old = localStorage.getItem('yachad-dark');
    if (old !== null) {
      if (old === 'true' && pref === null) localStorage.setItem('yachad-scheme', (pref = 'dark'));
      localStorage.removeItem('yachad-dark');
    }
  } catch (e) { /* Storage blocked: follow the system. */ }
  if (pref === 'light' || pref === 'dark') scheme = pref;
  else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) scheme = 'dark';
  root.setAttribute('data-scheme', scheme);
  if (!root.hasAttribute('data-theme')) root.setAttribute('data-theme', 'mint');
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', scheme === 'dark' ? '#17221E' : '#FFFFFF');
})();
