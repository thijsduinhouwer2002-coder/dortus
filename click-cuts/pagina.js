/* /click-cuts/: the loop in the hero, "Send to my computer", and the buy bar on a phone. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };

  var loop = $("cc-loop"), pause = $("cc-pause");
  if (loop && pause) {
    var toggle = function () { if (loop.paused) loop.play(); else loop.pause(); };
    var label = function () { pause.textContent = loop.paused ? "Play" : "Pause"; };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { loop.removeAttribute("autoplay"); loop.pause(); }
    loop.addEventListener("click", toggle);
    pause.addEventListener("click", toggle);
    loop.addEventListener("play", label);
    loop.addEventListener("pause", label);
    label();
    pause.hidden = false;
  }

  /* Send to my computer. The link keeps the film the visitor came from; utm_medium says it went through this button. */
  var box = $("cc-send"), openers = document.querySelectorAll(".cc-send-open");
  if (box && box.showModal) {
    var from = null;
    try { from = JSON.parse(sessionStorage.getItem("dortus-utm") || "null"); } catch (e) { from = null; }
    var q = new URLSearchParams();
    q.set("utm_source", (from && from.utm_source) || "to-computer");
    q.set("utm_medium", "to-computer");
    q.set("utm_campaign", (from && from.utm_campaign) || "click-cuts");
    var link = "https://dortus.com/click-cuts/?" + q;
    var title = "Click Cuts for Blender";
    var typed = "dortus.com/cuts";
    /* A film with its own short address keeps that address, so the visit on the computer still counts for that film. */
    var film = from && /^film-([a-z0-9]+)$/.exec(from.utm_source || "");
    if (film) typed = "dortus.com/" + film[1];
    $("cc-typed").textContent = typed;
    $("cc-mail").href = "mailto:?subject=" + encodeURIComponent(title) + "&body=" + encodeURIComponent("Open this on the computer with Blender:\n" + link);
    var share = $("cc-share");
    if (navigator.share) {
      share.hidden = false;
      share.addEventListener("click", function () { navigator.share({ title: title, url: link }).catch(function () {}); });
    }
    $("cc-copy").addEventListener("click", function () {
      var done = $("cc-copied");
      var ok = function () { done.textContent = "Link copied."; };
      var no = function () { done.textContent = "Copying did not work here. Type the address on your computer."; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(ok, no); else no();
    });
    openers.forEach(function (b) {
      b.hidden = false;
      b.addEventListener("click", function () { box.showModal(); });
    });
    box.addEventListener("click", function (e) { if (e.target === box) box.close(); });
  }

  /* The bar with the buy button shows while no other buy button is on the screen. Only on a phone (CSS). */
  var bar = $("cc-bar");
  if (bar && "IntersectionObserver" in window) {
    var seen = new Set();
    var io = new IntersectionObserver(function (list) {
      list.forEach(function (x) { if (x.isIntersecting) seen.add(x.target); else seen.delete(x.target); });
      var show = seen.size === 0 && window.scrollY > 300;
      bar.classList.toggle("on", show);
      bar.inert = !show;
    });
    document.querySelectorAll("main .btn.gold").forEach(function (b) { io.observe(b); });
  }
})();
