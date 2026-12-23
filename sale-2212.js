// Expire the Gumroad prices with XMAS30, even on a cached page.
(() => {
  const end = Date.parse('2026-12-27T05:59:00Z');
  const hideSale = () => document.querySelectorAll('.sale-xmas').forEach(el => el.remove());
  if (Date.now() >= end) return hideSale();
  if (!document.querySelector('.sale-xmas')) return;
  // Translated pages: how the price is written there, and the note under a price card.
  const local = {
    de: ['13,30', '34,30', p => `Bis zum 26. Dezember. Regul\u00e4rer Preis: ${p}.`],
    es: ['13.30', '34.30', p => `Hasta el 26 de diciembre. Precio normal: ${p}.`],
    fr: ['13,30', '34,30', p => `Jusqu'au 26 d\u00e9cembre inclus. Prix normal\u00a0: ${p}.`],
    id: ['13,30', '34,30', p => `Sampai 26 Desember. Harga normal ${p}.`],
    'pt-BR': ['13,30', '34,30', p => `At\u00e9 26 de dezembro. Pre\u00e7o normal: ${p}.`],
    ko: ['13.30', '34.30'],
    'zh-Hans': ['13.30', '34.30'],
    'zh-Hant': ['13.30', '34.30']
  }[document.documentElement.lang];
  // 19 or 49 next to a dollar sign or the Korean or Chinese word for dollar.
  const price = n => new RegExp(`(?<=US\\$\\s?)${n}(?![\\d.])|(?<![\\d.,])${n}(?=\\s?(?:\\$|\\ub2ec\\ub7ec|\\u7f8e\\u5143))`, 'g');
  const changes = [];
  const notes = [];
  document.querySelectorAll('a[href*="gumroad.com/l/click-joints-pro"], p.price, p:has(> a[href*="gumroad.com/l/click-joints-pro"])').forEach(el => {
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const original = node.nodeValue;
      const sale = local
        ? original.replace(price(19), local[0]).replace(price(49), local[1])
        : original.replace('$19 once', '$13.30 once until Dec 26 (regular $$19)').replace(/(?<!regular )\$19(?![\d.])/g, '$13.30').replace(/\$49(?![\d.])/g, '$34.30');
      if (sale !== original) {
        changes.push([node, original]);
        node.nodeValue = sale;
        if (el.matches('p.price')) {
          const note = document.createElement('p');
          note.className = 'note';
          note.textContent = local ? local[2](original.trim()) : `Until Dec 26. Regular price ${original.trim()}.`;
          el.after(note);
          notes.push(note);
        }
      }
    }
  });
  const restore = () => {
    if (Date.now() < end) return;
    changes.forEach(([node, text]) => { node.nodeValue = text; });
    notes.forEach(note => note.remove());
    hideSale();
  };
  setTimeout(restore, end - Date.now() + 100);
  window.addEventListener('pageshow', restore);
})();
