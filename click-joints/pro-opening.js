/* Click Joints: bovenblok voor wie uit Blender komt (Website-knop in de voorkeuren, utm_source=blender).
   Zonder deze bron, of zonder JavaScript, blijft het blok verborgen en zie je de gewone pagina. */
(function () {
  "use strict";
  var bron = "";
  try { bron = new URLSearchParams(window.location.search).get("utm_source") || ""; } catch (e) { return; }
  if (bron !== "blender") return;
  var blok = document.getElementById("from-blender");
  if (!blok) return;
  blok.hidden = false;
  /* De kopknop "Install" is voor wie de gratis nog niet heeft; deze bezoeker heeft hem al. */
  var kop = document.querySelector('.site-header nav a[href="#pro"]');
  if (kop) {
    kop.href = "https://duinhouwer8.gumroad.com/l/click-joints-pro?option=1mHrvgaPRTHFGYM4QWZSCA%3D%3D&utm_source=blender&utm_medium=addon-prefs&utm_campaign=pro&utm_content=blender-landing-kop";
    kop.setAttribute("data-umami-event", "koop-gumroad-pro");
    kop.setAttribute("data-umami-event-pagina", "click-joints");
    kop.setAttribute("data-umami-event-plek", "blender-landing-kop");
    kop.textContent = "Get Pro";
  }
})();

/* Chapters use the original, silent Blender recording. Keep native controls as a fallback. */
(function () {
  "use strict";
  var motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var demo = document.getElementById("demo-video");
  var menu = document.querySelector(".pro-steps");
  function play(video) {
    var started = video.play();
    if (started && started.catch) started.catch(function () { /* Native controls remain available. */ });
  }

  if (demo && menu) {
    var buttons = Array.from(menu.querySelectorAll("button[data-seek]"));
    var active;
    function highlight() {
      var index = 0;
      while (index + 1 < buttons.length && demo.currentTime >= Number(buttons[index + 1].dataset.seek)) index++;
      if (active === buttons[index]) return;
      if (active) active.removeAttribute("aria-current");
      active = buttons[index];
      active.setAttribute("aria-current", "step");
    }
    buttons.forEach(function (button) {
      button.addEventListener("click", function () {
        demo.currentTime = Number(button.dataset.seek);
        play(demo);
        highlight();
      });
    });
    demo.addEventListener("timeupdate", highlight);
    demo.addEventListener("seeking", highlight);
    demo.addEventListener("error", function () { menu.hidden = true; });
    highlight();
    menu.hidden = !!demo.error;
  }

  if (!("IntersectionObserver" in window)) return;
  document.querySelectorAll("#demo-video, #from-blender:not([hidden]) video").forEach(function (video) {
    var visible = false;
    var pausedByVisitor = false;
    var pausedByPage = false;
    function sync() {
      if (!visible || document.hidden || motion.matches || (navigator.connection && navigator.connection.saveData)) {
        if (!video.paused) {
          pausedByPage = true;
          video.pause();
        }
      } else if (video.paused && !pausedByVisitor) {
        play(video);
      }
    }
    video.addEventListener("pause", function () {
      if (!pausedByPage) pausedByVisitor = true;
      pausedByPage = false;
    });
    video.addEventListener("play", function () { pausedByVisitor = false; });
    var observer = new IntersectionObserver(function (entries) {
      visible = entries[entries.length - 1].intersectionRatio >= 0.4;
      sync();
    }, { threshold: 0.4 });
    observer.observe(video);
    document.addEventListener("visibilitychange", sync);
    if (motion.addEventListener) motion.addEventListener("change", sync);
    else motion.addListener(sync);
  });
})();
