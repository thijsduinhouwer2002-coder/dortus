/* Pass the visitor's own source on to Gumroad, so a sale shows where the visitor came from.
   A visitor who arrives with utm_source (a post, a mail, a video) keeps it for this visit, also on the next page.
   Every link to our shop (shop.dortus.com, or gumroad.com) then gets that utm_source, utm_medium and utm_campaign; the link's own three values move
   to utm_content (unless the link already has one), so we still see which button it was.
   No utm on arrival: the links keep their own values. Nothing is stored after the tab closes (sessionStorage). */
(function () {
  "use strict";
  var KEYS = ["utm_source", "utm_medium", "utm_campaign"];
  var STORE = "dortus-utm";
  // links between our own pages carry utm_source too (tool-weight, split-clearance, ...): those are not a source
  var own = function (ref) { try { return !!ref && new URL(ref).hostname.replace(/^www\./, "") === location.hostname.replace(/^www\./, ""); } catch (e) { return false; } };

  var got = null;
  try {
    var q = new URLSearchParams(location.search);
    if (q.get("utm_source") && !own(document.referrer)) {
      got = {};
      KEYS.forEach(function (k) { if (q.get(k)) got[k] = q.get(k); });
      // The Digital Production article links to Click Joints with only utm_source.
      if (location.pathname === "/click-joints/" && q.get("van") === "digitalproduction" &&
          got.utm_source === "digitalproduction.com" && !got.utm_medium && !got.utm_campaign) {
        got.utm_medium = "referral";
        got.utm_campaign = "click-joints-article";
      }
      sessionStorage.setItem(STORE, JSON.stringify(got));
    } else {
      got = JSON.parse(sessionStorage.getItem(STORE) || "null");
    }
  } catch (e) { got = null; }
  if (!got || !got.utm_source) return;

  var fix = function (a) {
    if (!a || !a.href) return;
    var u;
    try { u = new URL(a.href); } catch (e) { return; }
    if (!/(^|\.)gumroad\.com$|^shop\.dortus\.com$/.test(u.hostname)) return;
    // the click counter gets the source too, so we see per film who clicked through to the shop
    if (a.getAttribute("data-umami-event")) a.setAttribute("data-umami-event-bron", String(got.utm_source).slice(0, 60));
    var p = u.searchParams;
    // already done (a script may set the link again later; then it no longer matches and is fixed again)
    if (KEYS.every(function (k) { return (p.get(k) || "") === (got[k] || ""); })) return;
    if (!p.get("utm_content")) {
      var mine = [p.get("utm_source"), p.get("utm_medium"), p.get("utm_campaign")].filter(Boolean).join("-");
      if (mine) p.set("utm_content", mine);
    }
    KEYS.forEach(function (k) { if (got[k]) p.set(k, got[k]); else p.delete(k); });
    a.href = u.href;
  };
  var all = function () { Array.prototype.forEach.call(document.querySelectorAll('a[href*="gumroad.com"], a[href*="//shop.dortus.com"]'), fix); };
  // links that scripts add or change later (Pro card after a split, header button for Blender visitors):
  // fix the link at the moment it is clicked, before the browser follows it
  var onUse = function (e) { var a = e.target && e.target.closest && e.target.closest("a[href]"); if (a) fix(a); };
  ["mousedown", "click", "auxclick", "contextmenu", "keydown", "touchstart"].forEach(function (t) { document.addEventListener(t, onUse, { capture: true, passive: true }); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", all); else all();
  window.addEventListener("load", all);
})();
