/* The guide moved to /click-cuts/docs/ on 31 Dec 2026. The Help button in the add-on, also in older versions,
   opens /click-cuts/#fit-test and the like: send those visitors on to the same place in the guide. */
(function () {
  "use strict";
  var h = location.hash.slice(1);
  if (/^(start|install|first-split|fit-test|magnets|free-cut|flat|panel|big|privacy|film|faq.*)$/.test(h)) {
    location.replace("/click-cuts/docs/" + location.search + "#" + h);
  }
})();
