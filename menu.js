/* The Menu button on small screens. Loaded in the head, so the menu is closed before the first paint.
   Escape, a click outside and tabbing out close it; Escape gives the focus back to the button. */
(function () {
  "use strict";
  document.documentElement.classList.add("menu-js");
  var btn = function () { return document.querySelector(".menu-btn"); };
  var panel = function () { return document.getElementById("menu"); };
  function set(open) {
    var b = btn(), p = panel();
    if (!b || !p) return;
    b.setAttribute("aria-expanded", String(open));
    p.classList.toggle("open", open);
  }
  var isOpen = function () { var b = btn(); return !!b && b.getAttribute("aria-expanded") === "true"; };
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest(".menu-btn")) { set(!isOpen()); return; }
    if (isOpen() && (!t.closest("#menu") || t.closest("a"))) set(false);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && isOpen()) { set(false); btn().focus(); }
  });
  document.addEventListener("focusin", function (e) {
    if (isOpen() && !e.target.closest(".menu-wrap")) set(false);
  });
})();
