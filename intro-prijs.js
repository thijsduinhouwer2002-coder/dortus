/* Introprijs Click Joints Pro en Click Cuts ($12 in plaats van $19 op Gumroad, dortus-hq#821).
   De HTML toont de introprijs. Na het einde (zo 6 dec 2026 23:59 NL = 22:59 UTC, gelijk aan de
   kortingscode op Gumroad) zet dit script overal de gewone prijs uit data-regular terug.
   Ma 7 dec haalt Bram de introprijs ook uit de HTML en dit script weg. */
(function () {
  "use strict";
  var els = document.querySelectorAll("[data-intro-until]");
  var nu = Date.now();
  for (var i = 0; i < els.length; i++) {
    var tot = Date.parse(els[i].getAttribute("data-intro-until"));
    if (!isNaN(tot) && nu >= tot) els[i].textContent = els[i].getAttribute("data-regular");
  }
})();
