/* One question for free Click Joints users (14 Dec 2026).
   A click on an answer sends one Amami event "feedback-<answer>"; Send sends "feedback-tekst" with the answer and the
   text as event data. Both carry "bron" = the utm_source of the link the visitor came from. Nothing else is stored.
   If the counter is blocked, the text can go by email instead. */
(function () {
  "use strict";
  var q = new URLSearchParams(location.search);
  var bron = (q.get("utm_source") || "geen").slice(0, 60);
  var keuze = "";
  var more = document.getElementById("fb-more");
  var title = document.getElementById("fb-more-title");
  var sub = document.getElementById("fb-more-sub");
  var help = document.getElementById("fb-help");
  var text = document.getElementById("fb-text");
  var send = document.getElementById("fb-send");
  var thanks = document.getElementById("fb-thanks");
  var fallback = document.getElementById("fb-fallback");
  var mail = document.getElementById("fb-mail");
  if (!more || !send) return;

  var VRAGEN = {
    "geprint": ["Great to hear. How did it go?", "Which part or figure, which printer, did the joint click?",
      'Got a photo? <a href="/click-joints/prints/?utm_source=feedback-geprint">Send it to the prints page</a>.'],
    "vast-blender": ["Where did you get stuck?", "Which step, and what did Blender or Click Joints show?",
      'The <a href="/click-joints/docs/?utm_source=feedback-vast#first-figure">beginner guide</a> names every menu. Found a bug? <a href="https://github.com/thijsduinhouwer2002-coder/click-joints/issues/new">Report it on GitHub</a>.'],
    "twijfel-model": ["What kind of model is it?", "For example VRoid, Mixamo, a model from Meshy or Tripo, a sculpt, a scan.",
      'Tip: the button <strong>Load sample character</strong> at the top of the Click Joints panel gives you a test figure to try a joint on first.'],
    "geen-printer": ["Thanks. Anything to add?", "Optional. Are you planning to get one, or use a print service?", ""],
    "gratis-genoeg": ["Thanks. What did you make with it?", "Optional. One sentence is plenty.",
      'If it helped you, a <a href="https://extensions.blender.org/add-ons/click-joints/reviews/">rating on Blender Extensions</a> helps others find it.'],
    "anders": ["What was it?", "Optional, but this is the one we learn most from.", ""]
  };

  var spoor = function (naam, data) {
    try {
      if (window.umami && typeof window.umami.track === "function") { window.umami.track(naam, data); return true; }
    } catch (e) { /* counter blocked or not loaded */ }
    return false;
  };

  Array.prototype.forEach.call(document.querySelectorAll(".fb-choice"), function (b) {
    b.addEventListener("click", function () {
      var nieuw = b.getAttribute("data-keuze");
      Array.prototype.forEach.call(document.querySelectorAll(".fb-choice"), function (x) {
        x.setAttribute("aria-pressed", x === b ? "true" : "false");
      });
      if (nieuw !== keuze) spoor("feedback-" + nieuw, { bron: bron });
      keuze = nieuw;
      var v = VRAGEN[keuze] || VRAGEN.anders;
      title.textContent = v[0];
      sub.textContent = v[1];
      help.innerHTML = v[2];
      help.hidden = !v[2];
      thanks.hidden = true;
      fallback.hidden = true;
      send.disabled = false;
      more.hidden = false;
      more.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  });

  send.addEventListener("click", function () {
    var t = (text.value || "").trim().slice(0, 450);
    if (!t) { text.focus(); return; }
    var ok = spoor("feedback-tekst", { keuze: keuze, bron: bron, tekst: t });
    mail.href = "mailto:support@dortus.com?subject=" + encodeURIComponent("Click Joints feedback: " + keuze) +
      "&body=" + encodeURIComponent(t);
    // Amami gives no answer back (it can drop the event without an error), so always offer the email way too
    thanks.hidden = false;
    fallback.hidden = false;
    if (ok) send.disabled = true;
  });
})();
