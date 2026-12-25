/* The click itself is counted by the data-umami-event attributes. This only shows the next step. */
(function () {
  "use strict";
  var want = document.getElementById("wil");
  var thanks = document.getElementById("dank");
  var done = document.getElementById("dank2");
  // One vote per page view. Disabled after the counter has seen the click.
  want.addEventListener("click", function () {
    thanks.hidden = false;
    document.getElementById("vraag").focus();
    setTimeout(function () { want.disabled = true; }, 0);
  });
  var poses = thanks.querySelectorAll("button");
  poses.forEach(function (button) {
    button.addEventListener("click", function () {
      button.setAttribute("aria-pressed", "true");
      done.textContent = done.getAttribute("data-dank") || "Noted, thank you.";
      setTimeout(function () { poses.forEach(function (b) { b.disabled = true; }); }, 0);
    });
  });
})();

/* The clip plays by itself while it is on screen. Not when someone asked for less motion or less data: then the still stays, with a play button. */
(function () {
  "use strict";
  var clip = document.getElementById("clip");
  if (!clip || !("IntersectionObserver" in window)) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (navigator.connection && navigator.connection.saveData) return;
  var byUs = false;
  var stopped = false;
  clip.addEventListener("play", function () { stopped = false; });
  clip.addEventListener("pause", function () { if (!byUs) { stopped = true; } byUs = false; });
  new IntersectionObserver(function (entries) {
    var visible = entries[entries.length - 1].isIntersecting;
    if (visible && clip.paused && !stopped) {
      clip.muted = true;
      var started = clip.play();
      if (started) { started.catch(function () {}); }
    } else if (!visible && !clip.paused) {
      byUs = true;
      clip.pause();
    }
  }, { threshold: 0.4 }).observe(clip);
})();
