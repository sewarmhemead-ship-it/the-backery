/* Bowls: werden beim Reinscrollen "serviert" (fallen auf den Tisch, NEW-Sticker stempelt).
   Versteckt wird erst, wenn dieses Skript läuft – ohne JS bleibt alles sichtbar. */
(() => {
  const items = [...document.querySelectorAll('.bp')];
  if (!items.length || !('IntersectionObserver' in window)) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const io = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (!e.isIntersecting) return;
      e.target.classList.add('in');
      io.unobserve(e.target);
    });
  }, { threshold: 0.25 });
  document.documentElement.classList.add('reveal-ready');
  items.forEach(el => io.observe(el));
})();
