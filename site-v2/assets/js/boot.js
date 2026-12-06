// Ladebildschirm nur, wenn JavaScript läuft. Ohne JS (oder wenn main.js scheitert)
// bleibt die Speisekarte sichtbar und scrollbar.
(() => {
  const root = document.documentElement;
  root.classList.add('js', 'is-loading');
  // Notbremse: spätestens nach 6 s ist die Seite frei, auch wenn main.js nie fertig wird
  setTimeout(() => {
    if (!root.classList.contains('is-loading')) return;
    root.classList.remove('is-loading');
    const l = document.getElementById('loader');
    if (l) l.classList.add('done');
  }, 6000);
})();
