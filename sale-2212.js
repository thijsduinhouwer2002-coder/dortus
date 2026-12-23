// Expire the Gumroad prices with XMAS30, even on a cached page.
(() => {
  const end = Date.parse('2026-12-27T05:59:00Z');
  const hideSale = () => document.querySelectorAll('.sale-xmas').forEach(el => el.remove());
  if (Date.now() >= end) return hideSale();
  if (!document.querySelector('.sale-xmas')) return;
  const changes = [];
  const notes = [];
  document.querySelectorAll('a[href*="gumroad.com/l/click-joints-pro"], p.price, p:has(> a[href*="gumroad.com/l/click-joints-pro"])').forEach(el => {
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const original = node.nodeValue;
      const sale = original.replace('$19 once', '$13.30 once until Dec 26 (regular $$19)').replace(/(?<!regular )\$19(?![\d.])/g, '$13.30').replace(/\$49(?![\d.])/g, '$34.30');
      if (sale !== original) {
        changes.push([node, original]);
        node.nodeValue = sale;
        if (el.matches('p.price')) {
          const note = document.createElement('p');
          note.className = 'note';
          note.textContent = `Until Dec 26. Regular price ${original.trim()}.`;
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
