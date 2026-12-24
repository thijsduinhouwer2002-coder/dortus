/* The clicks are counted by the data-umami-event attributes. This only shows the next step. */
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
  var prices = thanks.querySelectorAll("button");
  prices.forEach(function (button) {
    button.addEventListener("click", function () {
      button.setAttribute("aria-pressed", "true");
      done.textContent = "Noted, thank you.";
      done.focus();
      setTimeout(function () { prices.forEach(function (b) { b.disabled = true; }); }, 0);
    });
  });
})();
