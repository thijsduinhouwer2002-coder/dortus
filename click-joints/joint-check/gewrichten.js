/* Rekendeel van de gewrichten-check. Los bestand: geen bibliotheken, geen DOM; browser (GewrichtenCheck), worker en node.
 *   const m = GewrichtenCheck.meet(stukken)     een keer per figuur, duurt een paar seconden
 *   GewrichtenCheck.oordeel(m, hoogteMm)        meteen, dus geschikt voor een schuif
 * stukken = [{punten, driehoeken, botten: [{naam, a, b}]}], zoals lezer.js (BoneHeat.lees) ze geeft; y is omhoog.
 * Het figuur wordt in blokjes gezet, net als Make watertight in Pro. Per gewricht wordt op de plekken waar Pro zoekt de
 * doorsnede weggehaald en gekeken of het lid dan echt los is. De snede zelf wordt niet gemaakt: het blijft een schatting. */
(function (root, maak) {
  if (typeof module === "object" && module.exports) module.exports = maak();
  else root.GewrichtenCheck = maak();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  /* ---------- botnamen, overgenomen uit kern/botten.py ---------- */
  const KERNEN = {
    SHOULDER: ["upper_arm", "upperarm", "arm", "upper arm", "shldrbend", "shldr", "腕", "うで"],
    ELBOW: ["forearm", "lowerarm", "lower_arm", "fore_arm", "lower arm", "forearmbend", "elbow", "ひじ", "肘"],
    HIP: ["thigh", "upleg", "upperleg", "upper_leg", "up_leg", "upper leg", "thighbend", "足"],
    KNEE: ["shin", "calf", "leg", "lowerleg", "lower_leg", "lower leg", "knee", "ひざ", "膝"],
    ANKLE: ["foot", "ankle", "足首"],
    NECK: ["neck", "spine.004", "spine_004", "neck_01", "neck01", "necktwist01", "neck1", "necklower", "首"],
    HAND: ["hand", "wrist", "手首"], HEAD: ["head", "頭"],
  };
  const ALLE = new Set(Object.values(KERNEN).flat());
  const VOOR = ["def-", "org-", "mch-", "bip01 ", "bip ", "cc_base_", "j_bip_"];
  function kantKern(naam) {
    let n = naam.trim().toLowerCase().split(":").pop().replace(/^mixamorig\d*_?/, "").trim(), m;
    if ("左右".includes(n[0])) return [n[0] === "左" ? "L" : "R", n.slice(1).replace(/^[._ ]+|[._ ]+$/g, "")];
    if ((m = n.match(/^(c_)?([a-z]+?)(_stretch|_fk|_ref)?\.([lrx])$/)) && ALLE.has(m[2]) && (m[3] || m[4] === "x" || !m[1])) return [m[4] === "x" ? "" : m[4].toUpperCase(), m[2]];
    for (const v of VOOR) if (n.startsWith(v)) n = n.slice(v.length);
    if ((m = n.match(/^([lrc])[._ ]/))) return [m[1] === "c" ? "" : m[1].toUpperCase(), n.slice(m[0].length).replace(/^[._ ]+|[._ ]+$/g, "")];
    if (!ALLE.has(n) && /^[lr]/.test(n) && ALLE.has(n.slice(1))) return [n[0].toUpperCase(), n.slice(1)];
    let kant = "";
    if ((m = n.match(/[._ ]([lr])(\.\d+)?$/))) { kant = m[1].toUpperCase(); n = n.slice(0, m.index) + (m[2] || ""); }
    else if ((m = n.match(/^(left|right)[_ .]?/))) { kant = m[1] === "left" ? "L" : "R"; n = n.slice(m[0].length); }
    n = n.replace(/^[._ ]+|[._ ]+$/g, "");
    if ((m = n.match(/^(.+?)_\d+$/)) && !ALLE.has(n) && ALLE.has(m[1])) n = m[1];
    if (n.endsWith("01") && !ALLE.has(n) && ALLE.has(n.slice(0, -2))) n = n.slice(0, -2);
    return [kant, n];
  }
  function herken(botten) { // {"L KNEE": {a, b, naam}, "NECK": ...}; de eerste van elke soort telt, zoals in Pro
    const knie = new Set(), uit = {};
    for (const b of botten) { const [k, n] = kantKern(b.naam); if (k && ["knee", "ひざ", "膝"].includes(n)) knie.add(k); }
    for (const b of botten) {
      const [k, n] = kantKern(b.naam);
      let s = Object.keys(KERNEN).find((q) => KERNEN[q].includes(n));
      if (n === "leg" && knie.has(k)) s = "HIP";
      if (!s) continue;
      if (s === "NECK" || s === "HEAD") { if (!uit[s]) uit[s] = b; } else if (k && !uit[k + " " + s]) uit[k + " " + s] = b;
    }
    return uit;
  }

  /* ---------- vectoren ---------- */
  const min = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], plus = (a, b, t) => [a[0] + b[0] * t, a[1] + b[1] * t, a[2] + b[2] * t];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a) => Math.hypot(a[0], a[1], a[2]);
  const een = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const kruis = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

  /* ---------- blokjes: 1 is massief ---------- */
  const FIJN = 300; // blokjes over de hoogte; Pro neemt er op 30 cm 600. Bij 250 gaan er benen ten onrechte af (keuring D76)
  const RUIMTE = 4e7; // hooguit zoveel blokjes in het raster, dus hooguit 40 MB
  const fout = (tekst) => Object.assign(new Error(tekst), { netjes: true }); // tekst voor de bezoeker

  /* Voor het zware werk: is het een figuur, staat het rechtop, en ligt er niets ver weg? Anders stoppen met uitleg. */
  function vooraf(stukken, H) {
    // twee figuren: hoofd en minstens twee van vier ledematen komen dubbel voor (zelfde botnaam, of een andere plek)
    const maat = H.HEAD && H["L KNEE"] ? len(min(H.HEAD.a, H["L KNEE"].a)) : 1 / 0;
    for (const s of stukken) {
      const zien = {};
      for (const b of s.botten || []) {
        const naam = b.naam.replace(/[._ ]\d{1,3}$/, ""), [k, n] = kantKern(naam), soort = ["HEAD", "ELBOW", "KNEE"].find((q) => KERNEN[q].includes(n));
        if (soort) { const q = soort === "HEAD" ? soort : k + " " + soort; (zien[q] = zien[q] || []).push({ naam: naam.toLowerCase(), a: b.a }); }
      }
      const dubbel = (q) => (zien[q] || []).some((x, i, l) => l.slice(0, i).some((y) => x.naam === y.naam || len(min(x.a, y.a)) > maat / 4));
      if (dubbel("HEAD") && ["L KNEE", "R KNEE", "L ELBOW", "R ELBOW"].filter(dubbel).length > 1) throw fout("There is more than one character in this file, and this page checks one at a time. Export them one by one and drop the first one here.");
    }
    const been = ["L ANKLE", "R ANKLE", "L KNEE", "R KNEE", "L HIP", "R HIP"].map((q) => H[q]).filter(Boolean), kop = H.HEAD || H.NECK;
    if (!kop || !been.length) return;
    const op = min(kop.a, been[0].a), lang = len(op);
    if (!(lang > 0)) return;
    if (op[1] < 0.7 * lang) throw fout("This character is lying down, tilted or upside down. This page needs it standing up, the way VRoid Studio exports it. Stand it up, export it again and drop the new file here.");
    // verder dan een lichaamslengte buiten het skelet hoort niet bij het figuur
    const B = Object.values(H).map((b) => b.a), lo = [0, 1, 2].map((c) => Math.min(...B.map((a) => a[c])) - lang), hi = [0, 1, 2].map((c) => Math.max(...B.map((a) => a[c])) + lang);
    for (const s of stukken) for (let i = 0; i < s.punten.length; i++) if (s.punten[i] < lo[i % 3] || s.punten[i] > hi[i % 3]) {
      throw fout(`Something in this file lies far away from the character${s.naam ? ` (the part is called "${s.naam.slice(0, 40)}")` : ""}, so the check would go wrong. Remove it, export again and drop the new file here.`);
    }
  }
  function blokjes(stukken, fijn) {
    const lo = [1 / 0, 1 / 0, 1 / 0], hi = [-1 / 0, -1 / 0, -1 / 0];
    for (const s of stukken) for (let i = 0; i < s.punten.length; i++) { const c = i % 3, v = s.punten[i]; if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; }
    const f = fijn / (hi[1] - lo[1]);
    if (!isFinite(f)) throw fout("This model is completely flat, so there is nothing to check.");
    const N = [0, 1, 2].map((c) => Math.ceil((hi[c] - lo[c]) * f) + 5);
    if (N[0] * N[1] * N[2] > RUIMTE) throw fout("This model is very wide or deep for its height, too big for this page. It works with one standing character, without a scene, a big weapon or large wings around it.");
    const X = N[0], Y = N[1], sy = X, sz = X * Y, L = sz * N[2], V = new Uint8Array(L);
    const naar = (p) => [0, 1, 2].map((c) => (p[c] - lo[c]) * f + 2.5);
    for (const s of stukken) {
      const P = s.punten, D = s.driehoeken;
      for (let t = 0; t < D.length; t += 3) {
        const a = D[t] * 3, b = D[t + 1] * 3, c = D[t + 2] * 3;
        const ax = (P[a] - lo[0]) * f + 2.5, ay = (P[a + 1] - lo[1]) * f + 2.5, az = (P[a + 2] - lo[2]) * f + 2.5;
        const bx = (P[b] - P[a]) * f, by = (P[b + 1] - P[a + 1]) * f, bz = (P[b + 2] - P[a + 2]) * f, cx = (P[c] - P[a]) * f, cy = (P[c + 1] - P[a + 1]) * f, cz = (P[c + 2] - P[a + 2]) * f;
        const n = Math.max(1, Math.ceil(Math.max(Math.hypot(bx, by, bz), Math.hypot(cx, cy, cz), Math.hypot(cx - bx, cy - by, cz - bz)) / 0.6));
        for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) { const u = i / n, v = j / n; V[((ax + bx * u + cx * v) | 0) + ((ay + by * u + cy * v) | 0) * sy + ((az + bz * u + cz * v) | 0) * sz] = 1; }
      }
    }
    // van buiten volgieten; wat droog blijft is massief (de rand van het raster is altijd leeg)
    let rij = new Int32Array(1 << 18), n = 1; V[0] = 2; rij[0] = 0;
    while (n) {
      const q = rij[--n], x = q % X, y = ((q / X) | 0) % Y;
      if (n + 6 > rij.length) { const g = new Int32Array(rij.length * 2); g.set(rij); rij = g; }
      if (x + 1 < X && !V[q + 1]) { V[q + 1] = 2; rij[n++] = q + 1; }
      if (x > 0 && !V[q - 1]) { V[q - 1] = 2; rij[n++] = q - 1; }
      if (y + 1 < Y && !V[q + sy]) { V[q + sy] = 2; rij[n++] = q + sy; }
      if (y > 0 && !V[q - sy]) { V[q - sy] = 2; rij[n++] = q - sy; }
      if (q + sz < L && !V[q + sz]) { V[q + sz] = 2; rij[n++] = q + sz; }
      if (q >= sz && !V[q - sz]) { V[q - sz] = 2; rij[n++] = q - sz; }
    }
    for (let i = 0; i < L; i++) V[i] = V[i] === 2 ? 0 : 1;
    return { V, N, sy, sz, naar, hoog: (hi[1] - lo[1]) * f };
  }
  const nr = (G, x, y, z) => (x >= 0 && y >= 0 && z >= 0 && x < G.N[0] && y < G.N[1] && z < G.N[2] ? (x | 0) + (y | 0) * G.sy + (z | 0) * G.sz : -1);
  const vast = (G, x, y, z) => { const i = nr(G, x, y, z); return i >= 0 && G.V[i] === 1; };

  /* Doorsnede dwars op het lid: het stuk dat aan het bot vastzit. metMouw: ook een mouw, broekspijp of rok die er los omheen ligt. */
  const STAP = 0.25, COS = Array.from({ length: 16 }, (_, a) => Math.cos((a * Math.PI) / 8)); // dikte in kwart blokjes, anders springt hij bij 300 met 1 mm tegelijk
  function snede(G, p, n, metMouw) {
    const u = een(kruis(n, Math.abs(n[1]) > 0.8 ? [1, 0, 0] : [0, 1, 0])), v = kruis(n, u), R = Math.max(G.N[0], G.N[2], 200) | 0, W = 2 * R + 1;
    const op = (i, j) => vast(G, p[0] + u[0] * i + v[0] * j, p[1] + u[1] * i + v[1] * j, p[2] + u[2] * i + v[2] * j);
    const gez = new Uint8Array(W * W), cel = [], BUUR = [1, 0, -1, 0, 0, 1, 0, -1];
    const groei = (i0, j0) => {
      const rij = [i0, j0]; gez[(i0 + R) * W + j0 + R] = 1;
      while (rij.length) {
        const j = rij.pop(), i = rij.pop(); cel.push([i, j]);
        for (let k = 0; k < 8; k += 2) { const x = i + BUUR[k], y = j + BUUR[k + 1]; if (x < -R || y < -R || x > R || y > R) continue; const q = (x + R) * W + y + R; if (!gez[q] && op(x, y)) { gez[q] = 1; rij.push(x, y); } }
      }
    };
    let b = op(0, 0) ? [0, 0] : null; // het bot kan net naast de huid liggen
    if (!b) for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) if (op(i, j) && (!b || i * i + j * j < b[0] * b[0] + b[1] * b[1])) b = [i, j];
    if (!b) return null;
    groei(b[0], b[1]);
    let kaal = 0; for (const [i, j] of cel) kaal = Math.max(kaal, Math.hypot(i, j));
    // halve dikte: de grootste cirkel die in de doorsnede van het lid past
    const eigen = cel.slice(), past = (i, j, d) => { for (let a = 0; a < 16; a++) { const x = Math.round(i + d * COS[a]), y = Math.round(j + d * COS[(a + 12) & 15]); if (x < -R || y < -R || x > R || y > R || !gez[(x + R) * W + y + R]) return false; } return true; };
    let dik = 0; for (const [i, j] of eigen) if (!((i + j) & 1)) while (past(i, j, dik + STAP)) dik += STAP;
    for (let ronde = 0; metMouw && ronde < 5; ronde++) {
      const lucht = new Uint8Array(W * W), ring = [];
      for (const [ci, cj] of cel.slice()) for (let k = 0; k < 8; k += 2) {
        const i0 = ci + BUUR[k], j0 = cj + BUUR[k + 1]; if (i0 < -R || j0 < -R || i0 > R || j0 > R) continue;
        const q0 = (i0 + R) * W + j0 + R; if (gez[q0] || lucht[q0]) continue;
        const rij = [i0, j0], raak = []; let open = false; lucht[q0] = 1;
        while (rij.length) {
          const j = rij.pop(), i = rij.pop();
          for (let m = 0; m < 8; m += 2) { const x = i + BUUR[m], y = j + BUUR[m + 1]; if (x < -R || y < -R || x > R || y > R) { open = true; continue; } const q = (x + R) * W + y + R; if (gez[q] || lucht[q]) continue; if (op(x, y)) raak.push(x, y); else { lucht[q] = 1; rij.push(x, y); } }
        }
        if (!open) for (let m = 0; m < raak.length; m += 2) ring.push([raak[m], raak[m + 1]]);
      }
      if (!ring.length) break;
      for (const [i, j] of ring) if (!gez[(i + R) * W + j + R]) groei(i, j);
    }
    return { cel, u, v, p, n, kaal, dik: dik + STAP / 2 };
  }

  /* Haal de doorsnede weg. Welke doelen hangen dan nog vast aan het stuk voorbij de snede? */
  function hangtVast(G, s, zaad, doelen) {
    const V = G.V, weg = [], bez = [];
    for (const [i, j] of s.cel) for (let d = -1; d <= 1; d += 0.5) for (let e = -0.5; e <= 0.5; e += 0.5) for (let f = -0.5; f <= 0.5; f += 0.5) {
      const q = nr(G, s.p[0] + s.u[0] * (i + e) + s.v[0] * (j + f) + s.n[0] * d, s.p[1] + s.u[1] * (i + e) + s.v[1] * (j + f) + s.n[1] * d, s.p[2] + s.u[2] * (i + e) + s.v[2] * (j + f) + s.n[2] * d);
      if (q >= 0 && V[q] === 1) { V[q] = 3; weg.push(q); }
    }
    const dichtbij = (p) => { let b = -1, bd = 1 / 0; for (let x = -7; x <= 7; x++) for (let y = -7; y <= 7; y++) for (let z = -7; z <= 7; z++) { const d = x * x + y * y + z * z, q = d < bd ? nr(G, p[0] + x, p[1] + y, p[2] + z) : -1; if (q >= 0 && V[q] === 1) { bd = d; b = q; } } return b; };
    const start = dichtbij(zaad), doel = doelen.map((d) => (d ? dichtbij(d) : -1)), B = [1, -1, G.sy, -G.sy, G.sz, -G.sz];
    if (start >= 0) { V[start] = 4; bez.push(start); for (let i = 0; i < bez.length; i++) for (const b of B) { const r = bez[i] + b; if (V[r] === 1) { V[r] = 4; bez.push(r); } } }
    const uit = doel.map((d) => d >= 0 && V[d] === 4);
    for (const q of bez) V[q] = 1; for (const q of weg) V[q] = 1;
    return start < 0 ? null : uit;
  }

  /* ---------- meten: een keer per figuur, alles als deel van de hoogte ---------- */
  const LIJST = [["NECK", "HEAD", [0, 0.25, 0.5]], ["L SHOULDER", "L ELBOW", [0, 0.1, 0.2]], ["R SHOULDER", "R ELBOW", [0, 0.1, 0.2]], ["L ELBOW", "L HAND", [0, 0.1, 0.2]], ["R ELBOW", "R HAND", [0, 0.1, 0.2]],
    ["L HIP", "L KNEE", [0.1, 0.2, 0.3]], ["R HIP", "R KNEE", [0.1, 0.2, 0.3]], ["L KNEE", "L ANKLE", [0, 0.1, 0.2]], ["R KNEE", "R ANKLE", [0, 0.1, 0.2]]];
  const anders = (s) => (s[0] === "L" ? "R" : "L") + s.slice(1);
  /* 3ds Max Biped ("Bip01 L UpperArm"). Nagemeten op 1 jan 2027 met winkelversie 1.2.34, 30 cm: vrouw 7 voorspeld, 2 echt; bij de man
   * zaagde de rechterschouder schuin door de borst en kwam de nek in de linkerbovenarm. Daarom geen schatting. Gaat Pro 1.2.38 live: dit blok weg, en de regel in teksten.js (ja). */
  const BIPED = /^bip(?:\d+[ _.]| )(?:[lr][ _.])?(?:pelvis|spine|neck|head|upperarm|forearm|thigh|calf)/i;
  const isBiped = (stukken) => stukken.some((s) => (s.botten || []).some((b) => BIPED.test(b.naam.trim().split(":").pop())));
  function meet(stukken, opties) {
    if (isBiped(stukken)) throw fout("This character has a 3ds Max Biped skeleton. Click Joints Pro 1.2.34, the version on sale now, does not work well with it yet: it can cut through the chest or place no joints at all. So we give no estimate here.");
    const lijsten = stukken.map((s) => s.botten).filter(Boolean).map(herken).sort((a, b) => Object.keys(b).length - Object.keys(a).length), H = lijsten[0] || {};
    if (!LIJST.some(([naam]) => H[naam])) return { gewrichten: [], vroid: false, herkend: 0 };
    vooraf(stukken, H);
    const G = blokjes(stukken, (opties && opties.fijn) || FIJN), g = (s) => (H[s] ? G.naar(H[s].a) : null), M = [];
    const hl = g("L HIP"), hr = g("R HIP"), bekken = hl && hr ? hl.map((x, i) => (x + hr[i]) / 2) : null;
    for (const [naam, eind, plekken] of LIJST) {
      const a = g(naam), z = g(eind) || (H[naam] ? G.naar(H[naam].b) : null), nek = naam === "NECK", been = /KNEE|HIP/.test(naam);
      if (!a) { M.push({ naam, bot: null, plekken: [] }); continue; }
      const d = min(z, a), L = len(d) || 1, n = een(d), oa = nek ? null : g(anders(naam)), oz = nek ? null : g(anders(eind)), uit = [];
      for (const t of plekken) {
        const s = snede(G, plus(a, d, t), n, !nek);
        if (!s) { uit.push({ t, leeg: true }); continue; }
        const r = hangtVast(G, s, plus(a, d, nek ? 1.2 : 0.85), [been ? bekken : hl, oz]); // verre kant tegen romp, en tegen het andere lid
        const zij = oa && oz ? len(min(plus(oa, min(oz, oa), t), s.p)) : 1 / 0; // hoe ver ligt het andere lid?
        uit.push({ t, straal: s.kaal / G.hoog, dik: s.dik / G.hoog, romp: r ? r[0] : true, ander: (r ? r[1] : true) || (been && s.kaal >= zij) });
      }
      M.push({ naam, bot: H[naam].naam, plek: a.map((x) => (x - 2.5) / G.hoog), lang: L / G.hoog, plekken: uit });
    }
    // vooraanzicht voor het plaatje: per kolom en rij of er iets staat
    const [X, Y] = G.N, beeld = new Uint8Array(X * Y);
    for (let q = 0; q < G.V.length; q++) if (G.V[q]) beeld[q % G.sz] = 1;
    return { gewrichten: M, vroid: Object.values(H).some((b) => /j_bip_/i.test(b.naam)), herkend: M.filter((x) => x.bot).length, beeld, breed: X, hoog: Y, schaal: G.hoog };
  }

  /* ---------- oordeel bij een hoogte in mm ----------
   * ELLEBOOG en BEEN volgen uit scharnier_vorm.maten van Pro (speling 0,2 mm). NEK, DIJ en SCHOUDER zijn geijkt op de figuren in LEESMIJ.md. */
  const ELLEBOOG = 4.0, BEEN = 1.8, NEK = 5.0, DIJ = 45, SCHOUDER = 0.5;
  function oordeel(m, mm) {
    return m.gewrichten.map((g) => {
      const uit = (ja, reden) => ({ naam: g.naam, ja, reden: reden || null, plek: g.plek || null });
      if (!g.bot) return uit(false, "bot");
      const s = g.naam.split(" ").pop(), P = g.plekken.filter((p) => !p.leeg), dik = (p) => p.dik * mm;
      if (!P.length) return uit(false, "leeg");
      const los = P.filter((p) => !p.romp && !p.ander);
      if (!los.length) return uit(false, P.some((p) => p.ander) && (s === "KNEE" || s === "HIP") ? "benen" : s === "NECK" ? "haar" : "vast");
      if (s === "ELBOW" && !los.some((p) => dik(p) >= ELLEBOOG)) return uit(false, "dun");
      if (s === "KNEE" && !los.some((p) => dik(p) >= BEEN)) return uit(false, "dun");
      if (s === "NECK" && !los.some((p) => p.t > 0 && dik(p) >= NEK)) return uit(false, "dun");
      if (s === "HIP" && g.lang * mm < DIJ) return uit(false, "kort");
      if (s === "SHOULDER" && !los.some((p) => p.straal <= SCHOUDER * g.lang)) return uit(false, "romp");
      return uit(true);
    });
  }
  return { meet, oordeel, herken, FIJN };
});
