/* Gap calculator: scaling a model scales the gap between ball and socket by the same factor. */
(function () {
  'use strict';
  function sums(file, percent, want) {
    var s = percent / 100;
    return { real: file * s, needed: want / s };
  }
  if (typeof module !== 'undefined') { module.exports = sums; return; }

  var ids = ['g-file', 'g-scale', 'g-want'];
  var fields = ids.map(function (id) { return document.getElementById(id); });
  var out = document.getElementById('gap-out');

  function mm(n) { return n.toFixed(n > 0 && n < 0.1 ? 3 : 2) + ' mm'; }
  function strong(text) {
    var el = document.createElement('strong');
    el.textContent = text;
    return el;
  }
  function show() {
    var v = fields.map(function (f) { return f.value === '' ? NaN : Number(f.value); });
    out.textContent = '';
    if (!(v[0] >= 0) || !(v[1] > 0) || !(v[2] >= 0)) {
      out.append('Fill in all three fields. The size must be more than 0%.');
      return;
    }
    var r = sums(v[0], v[1], v[2]);
    out.append('At ' + v[1] + '%, a gap of ' + mm(v[0]) + ' becomes ', strong(mm(r.real)),
      '. To end up with ' + mm(v[2]) + ', the gap in the file must be ', strong(mm(r.needed)), '.');
  }
  fields.forEach(function (f) { f.addEventListener('input', show); });
  document.getElementById('gap-form').addEventListener('submit', function (e) { e.preventDefault(); });
  show();
})();
