// Kopieerknoppen voor de posttekstjes: kopieert de tekst uit het blok met het id in data-copy.
(function () {
  var knoppen = document.querySelectorAll("button[data-copy]");
  for (var i = 0; i < knoppen.length; i++) {
    knoppen[i].hidden = false;
    knoppen[i].addEventListener("click", function (e) {
      var k = e.currentTarget, el = document.getElementById(k.getAttribute("data-copy"));
      if (!el || !navigator.clipboard) return;
      navigator.clipboard.writeText(el.textContent.trim()).then(function () {
        var oud = k.textContent; k.textContent = k.getAttribute("data-copied") || "Copied"; setTimeout(function () { k.textContent = oud; }, 1500);
      });
    });
  }
})();
