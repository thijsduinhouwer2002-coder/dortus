// Kerstprijs (code XMAS30, staat vanzelf aan op Gumroad) tot 27 dec 2026 05:59 UTC, gelijk aan /sale-2212.js.
// De HTML zelf toont altijd de gewone prijs. Dit script toont de kerstprijs en haalt hem op tijd weer weg.
(() => {
  const end = Date.parse('2026-12-27T05:59:00Z');
  const prices = document.querySelectorAll('[data-sale]');
  const extras = document.querySelectorAll('[data-sale-only]');
  prices.forEach(el => { el.dataset.regular = el.textContent; });
  const update = () => {
    const on = Date.now() < end;
    prices.forEach(el => { el.textContent = on ? el.dataset.sale : el.dataset.regular; });
    extras.forEach(el => { el.hidden = !on; });
  };
  update();
  if (Date.now() < end) setTimeout(update, end - Date.now() + 100);
  window.addEventListener('pageshow', update);
})();
