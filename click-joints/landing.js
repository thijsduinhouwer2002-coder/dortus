/* Click Joints: bovenblok voor wie uit Blender komt (Website-knop in de voorkeuren, utm_source=blender).
   Zonder deze bron, of zonder JavaScript, blijft het blok verborgen en zie je de gewone pagina. */
(function () {
  "use strict";
  var bron = "";
  try { bron = new URLSearchParams(window.location.search).get("utm_source") || ""; } catch (e) { return; }
  if (bron !== "blender") return;
  var blok = document.getElementById("from-blender");
  if (!blok) return;
  blok.hidden = false;
  /* De kopknop "Install" is voor wie de gratis nog niet heeft; deze bezoeker heeft hem al. */
  var kop = document.querySelector('.site-header a.btn[href="#install"]');
  if (kop) {
    kop.href = "https://duinhouwer8.gumroad.com/l/click-joints-pro?option=1mHrvgaPRTHFGYM4QWZSCA%3D%3D&utm_source=blender&utm_medium=addon-prefs&utm_campaign=pro&utm_content=blender-landing-kop";
    kop.setAttribute("data-umami-event", "koop-gumroad-pro");
    kop.setAttribute("data-umami-event-pagina", "click-joints");
    kop.setAttribute("data-umami-event-plek", "blender-landing-kop");
    kop.innerHTML = 'Get Pro <span class="arrow" aria-hidden="true">&rarr;</span>';
  }
  var film = blok.querySelector("video");
  if (film && film.play) { var p = film.play(); if (p && p.catch) p.catch(function () {}); }
})();

// Hoofdvideo: bij prefers-reduced-motion niet afspelen, alleen de poster tonen.
(function () {
  var v = document.getElementById("droom-hero");
  if (v && v.tagName === "VIDEO" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    v.removeAttribute("autoplay"); v.pause(); v.preload = "none"; v.load();
  }
})();
