/* Click Joints: right after a click on the free download, show what to do next and the free Pro demo, at that spot.
   The download itself is a plain link and is never touched: no preventDefault, no waiting, no form, nothing stored.
   Without JavaScript the block does not exist and the link just works. */
(function () {
  "use strict";
  var MAIL = "mailto:thijs@dortus.com?subject=Pro%20demo%20-%20download&body=" +
    encodeURIComponent("My character (attached, or a download link):\r\n\r\nWhat I want to make with it:\r\n");
  var CSS =
    ".na-gratis.open{margin:0 0 16px;padding:18px 20px;border:1px solid var(--line-2,var(--line-strong,#c6cbd4));border-radius:14px;" +
    "background:var(--bg-2,#fff);color:var(--ink);font-size:15px;line-height:1.55;text-align:left}" +
    "p + .na-gratis.open{margin-top:16px}" +
    ".na-gratis .kop{font-weight:700;font-size:17px;margin:0 0 8px}" +
    ".na-gratis ol{margin:0 0 14px;padding-left:1.3em;list-style:decimal}" +
    ".na-gratis li{margin:0 0 6px;padding:0}" +
    ".na-gratis p{margin:0 0 10px;font-size:15px;color:inherit;max-width:none}" +
    ".na-gratis .pro{border-top:1px solid var(--line);padding-top:12px}" +
    ".na-gratis .klein{font-size:14px;line-height:1.5;margin:0}" +
    ".site-header .na-gratis.open{position:relative;margin-bottom:16px;max-height:calc(100vh - 90px);overflow:auto}" +
    ".na-gratis .dicht{font:inherit;font-weight:600;color:inherit;background:none;border:0;padding:6px;position:absolute;top:12px;right:14px;text-decoration:underline;cursor:pointer}" +
    "@media (min-width:900px){.site-header .na-gratis .rij{display:grid;grid-template-columns:1fr 1.25fr;gap:28px}" +
    ".site-header .na-gratis .kop{padding-right:70px}.site-header .na-gratis .pro{border-top:0;padding-top:0}}";

  var open = null; // at most one block on the page
  var back = null; // the download link that opened it

  function close() {
    if (!open) return;
    open.className = "na-gratis";
    open.querySelector(".kop").textContent = "";
    open.querySelector(".rest").textContent = "";
    open = null;
  }

  function show(link, holder) {
    if (open === holder) return;
    close();
    if (!document.getElementById("na-gratis-css")) {
      var style = document.createElement("style");
      style.id = "na-gratis-css";
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    var inMenu = !!link.closest("header");
    holder.querySelector(".rest").innerHTML =
      (inMenu ? '<button type="button" class="dicht">Close</button>' : "") +
      '<div class="rij"><ol>' +
      "<li><strong>Install it</strong> in Blender 4.2 or newer: <em>Edit &gt; Preferences &gt; Get Extensions</em>, arrow at the top right, <em>Install from Disk</em>. Don&rsquo;t unzip it.</li>" +
      '<li><strong>Make two moving knees</strong> on the sample character: <a data-umami-event="naar-gratis-hulp" href="/click-joints/free/#start">follow the 9 steps</a>.</li>' +
      '</ol><div class="pro">' +
      "<p><strong>Want to see Pro on your own character, free?</strong> Email us your model with its rig (bones). We run Click Joints Pro, our paid version, on it and send you pictures of the joints it placed and a list of any it skipped.</p>" +
      '<p><a class="btn btn-line" data-umami-event="demo-na-gratis">Email my character</a></p>' +
      '<p class="klein">The pictures are made in Blender, and results vary by character. We use your file only for this. No mail app? Write to thijs@dortus.com, subject &ldquo;Pro demo&rdquo;.</p>' +
      "</div></div>";
    var pagina = link.getAttribute("data-umami-event-pagina") || "";
    var vanaf = link.getAttribute("data-umami-event-plek") || "";
    var mail = holder.querySelector('[data-umami-event="demo-na-gratis"]');
    mail.href = MAIL;
    mail.setAttribute("data-umami-event-pagina", pagina);
    mail.setAttribute("data-umami-event-plek", vanaf);
    var hulp = holder.querySelector('[data-umami-event="naar-gratis-hulp"]');
    hulp.setAttribute("data-umami-event-pagina", pagina);
    hulp.setAttribute("data-umami-event-plek", "na-gratis");
    holder.querySelector(".kop").textContent = "Your zip is on its way";
    holder.className = "na-gratis open";
    open = holder;
    var dicht = holder.querySelector(".dicht");
    if (dicht) dicht.addEventListener("click", function () { close(); link.focus({ preventScroll: true }); });
    back = link;
  }

  Array.prototype.forEach.call(document.querySelectorAll('a[data-umami-event="gratis-zip"]'), function (link) {
    var holder = document.createElement("div");
    holder.className = "na-gratis";
    holder.innerHTML = '<div class="kop" role="status"></div><div class="rest"></div>';
    var menu = link.closest("header");
    if (menu) {
      // under the menu row, inside the sticky header: it stays where the visitor clicked, also halfway down the page
      var wrap = document.createElement("div");
      wrap.className = "na-gratis-wrap";
      wrap.style.cssText = "max-width:var(--wrap,1120px);margin:0 auto;padding:0 var(--gut,1rem)";
      wrap.appendChild(holder);
      menu.appendChild(wrap);
    } else {
      (link.closest(".cta, p") || link).insertAdjacentElement("afterend", holder);
    }
    link.addEventListener("click", function () { show(link, holder); });
  });

  // A jump within the page: do not leave a tall menu over the heading.
  document.addEventListener("click", function (e) {
    var a = open && open.closest("header") && e.target.closest && e.target.closest('a[href^="#"]');
    if (a) close();
  });

  // Escape closes the block in the menu, just like its Close button.
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || !open || !open.closest("header")) return;
    close();
    back.focus({ preventScroll: true });
  });
})();
