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
