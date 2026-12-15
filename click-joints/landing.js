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
  var kop = document.querySelector('.site-header nav a[href="#pro"]');
  if (kop) {
    kop.href = "https://duinhouwer8.gumroad.com/l/click-joints-pro?option=1mHrvgaPRTHFGYM4QWZSCA%3D%3D&utm_source=blender&utm_medium=addon-prefs&utm_campaign=pro&utm_content=blender-landing-kop";
    kop.setAttribute("data-umami-event", "koop-gumroad-pro");
    kop.setAttribute("data-umami-event-pagina", "click-joints");
    kop.setAttribute("data-umami-event-plek", "blender-landing-kop");
    kop.textContent = "Get Pro";
  }
  var film = blok.querySelector("video");
  if (film && film.play) { var p = film.play(); if (p && p.catch) p.catch(function () {}); }
})();

// Demovideo (onder Quick Start): pas laden en afspelen als hij in beeld komt, zodat het droombeeld bovenaan snel laadt.
// Bij prefers-reduced-motion niet vanzelf afspelen, alleen de poster tonen (de knoppen blijven).
(function () {
  var v = document.getElementById("demo-video");
  if (!v || v.tagName !== "VIDEO") return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    if (v.autoplay) { v.removeAttribute("autoplay"); v.pause(); v.preload = "none"; v.load(); }
    return;
  }
  if (v.autoplay || !("IntersectionObserver" in window)) return;
  var io = new IntersectionObserver(function (items) {
    items.forEach(function (it) {
      if (it.isIntersecting) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
      else if (!v.paused) { v.pause(); }
    });
  }, { threshold: 0.4 });
  io.observe(v);
})();
