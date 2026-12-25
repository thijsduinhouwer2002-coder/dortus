/* The looping film in the hero stops for visitors who ask for less motion, and with the button or a click.
   The helmet film counts its first play once per visit. */
(function () {
  "use strict";

  var loop = document.getElementById("cc-loop");
  var button = document.getElementById("cc-pause");
  if (loop && button) {
    var toggle = function () {
      if (loop.paused) loop.play();
      else loop.pause();
    };
    var label = function () { button.textContent = loop.paused ? "Play" : "Pause"; };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      loop.removeAttribute("autoplay");
      loop.pause();
    }
    loop.addEventListener("click", toggle);
    button.addEventListener("click", toggle);
    loop.addEventListener("play", label);
    loop.addEventListener("pause", label);
    label();
    button.hidden = false;
  }

  var helmet = document.getElementById("cc-helmet");
  if (helmet) {
    helmet.addEventListener("play", function () {
      if (window.umami) window.umami.track("cuts-film-start", { pagina: "click-cuts" });
    }, { once: true });
  }
})();
