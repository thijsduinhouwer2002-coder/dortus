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
  var film = blok.querySelector("video");
  if (film && film.play) { var p = film.play(); if (p && p.catch) p.catch(function () {}); }
})();
