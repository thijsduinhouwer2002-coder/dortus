/* Dortus site. CSS does the animating, JS only flips state. */
(function () {
  "use strict";

  document.documentElement.classList.remove("no-js");

  /* Header picks up a hairline border once you leave the top of the page. */
  var header = document.querySelector(".site-header");
  if (header) {
    var syncHeader = function () {
      header.classList.toggle("is-scrolled", window.scrollY > 8);
    };
    syncHeader();
    window.addEventListener("scroll", syncHeader, { passive: true });
  }

  /* A link to a closed FAQ item (#faq-...) also opens it. */
  var openTarget = function () {
    var item = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
    if (item && item.tagName === "DETAILS" && !item.open) {
      item.open = true;
      item.scrollIntoView();
    }
  };
  openTarget();
  window.addEventListener("hashchange", openTarget);
  document.addEventListener("click", function (event) {
    var link = event.target.closest && event.target.closest('a[href^="#"]');
    if (link && link.getAttribute("href") === location.hash) openTarget();
  });

  /* No scroll reveal: content is visible as soon as the page loads, with or
     without JavaScript (29 October 2026). */
})();
