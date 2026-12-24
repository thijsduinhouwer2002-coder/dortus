/* The click itself is counted by the data-umami-event attributes. This only says thanks, one vote per page view. */
(function () {
  "use strict";
  var done = document.getElementById("dank");
  var poses = document.querySelectorAll("#poses button");
  poses.forEach(function (button) {
    button.addEventListener("click", function () {
      button.setAttribute("aria-pressed", "true");
      done.textContent = "Noted, thank you.";
      setTimeout(function () { poses.forEach(function (b) { b.disabled = true; }); }, 0);
    });
  });
})();
