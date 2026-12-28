/* A play button on top of the film's picture, so the browser's control bar does not cover the text in it.
   After the first click the normal controls take over. Without this script the film simply has its own controls. */
(function () {
  "use strict";
  Array.prototype.forEach.call(document.querySelectorAll("[data-film]"), function (box) {
    var film = box.querySelector("video");
    var button = box.querySelector("button");
    if (!film || !button) return;
    film.removeAttribute("controls");
    button.hidden = false;
    var start = function () {
      film.removeEventListener("click", start);
      button.hidden = true;
      film.setAttribute("controls", "");
      film.focus();
      film.play();
      if (window.umami) window.umami.track("film-start", { pagina: box.getAttribute("data-film") });
    };
    button.addEventListener("click", start);
    film.addEventListener("click", start);
  });
})();
