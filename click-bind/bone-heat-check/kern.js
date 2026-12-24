/* Rekendeel van de Bone Heat-check. Geen bibliotheken; draait in de browser en in node.
 * Lezers voor GLB/VRM, OBJ en STL, daarna de meting. De zichttest volgt Blenders
 * eigen meshlaplacian.cc: een los deel waarvan geen enkel punt zijn dichtstbijzijnde
 * bot ziet, maakt het stelsel onoplosbaar. */
(function (root, maak) {
  if (typeof module === "object" && module.exports) module.exports = maak();
  else root.BoneHeat = maak();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const FLT_EPS = 1.1920929e-7;
  const GRENS = 500000; // driehoeken; daarboven duurt het te lang voor een webpagina
  const LAS = 1e-4; // Merge by Distance, standaardmaat in Blender (meter)

  /* ---------- matrices (kolommen, zoals glTF) ---------- */
  const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  function maal(a, b) {
    const o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
    return o;
  }
  function det3(m) {
    return m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
  }
  function omgekeerd(m) { // affien
    const d = det3(m);
    if (!isFinite(d) || Math.abs(d) < 1e-30) return null;
    const a = [
      (m[5] * m[10] - m[9] * m[6]) / d, (m[9] * m[2] - m[1] * m[10]) / d, (m[1] * m[6] - m[5] * m[2]) / d, 0,
      (m[8] * m[6] - m[4] * m[10]) / d, (m[0] * m[10] - m[8] * m[2]) / d, (m[4] * m[2] - m[0] * m[6]) / d, 0,
      (m[4] * m[9] - m[8] * m[5]) / d, (m[8] * m[1] - m[0] * m[9]) / d, (m[0] * m[5] - m[4] * m[1]) / d, 0, 0, 0, 0, 1];
    for (let r = 0; r < 3; r++) a[12 + r] = -(a[r] * m[12] + a[4 + r] * m[13] + a[8 + r] * m[14]);
    return a;
  }
  function trs(n) {
    if (n.matrix) return n.matrix;
    const [x, y, z, w] = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1], t = n.translation || [0, 0, 0];
    return [
      (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
      2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
      2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
      t[0], t[1], t[2], 1];
  }

  /* ---------- lezers: geven {soort, stukken:[{naam, punten, driehoeken, botten}]} ---------- */
  function fout(tekst) { const e = new Error(tekst); e.netjes = true; return e; }
  function tel(n, max) { if (n > max) throw fout(`This model has more than ${max.toLocaleString("en-US")} triangles, too many for this page. Export only the mesh that fails.`); }

  function leesGLB(buf, max) {
    const dv = new DataView(buf);
    if (buf.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw fout("This is not a binary .glb file.");
    let p = 12, js = null, bin = null;
    while (p + 8 <= buf.byteLength) {
      const len = dv.getUint32(p, true), typ = dv.getUint32(p + 4, true);
      if (p + 8 + len > buf.byteLength) throw fout("The file looks cut off. Try exporting it again.");
      if (typ === 0x4e4f534a) js = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, p + 8, len)));
      else if (typ === 0x004e4942 && !bin) bin = { van: p + 8, len };
      p += 8 + len;
    }
    if (!js) throw fout("No model found in this .glb file.");
    const eis = js.extensionsRequired || [];
    if (eis.some((e) => /draco|meshopt/i.test(e))) throw fout("This .glb is compressed. Open it in Blender and export it again with compression off.");

    // tellen voor het rekenen, uit de koptekst van het bestand
    let som = 0;
    for (const n of js.nodes || []) if (n.mesh !== undefined) for (const pr of js.meshes[n.mesh].primitives) {
      const a = js.accessors[pr.indices !== undefined ? pr.indices : pr.attributes.POSITION], modus = pr.mode === undefined ? 4 : pr.mode;
      if (a && modus > 3) som += modus === 4 ? a.count / 3 : a.count - 2;
    }
    tel(som, max);

    const MAAT = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }, NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
    const DEEL = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
    const LEES = { 5120: "getInt8", 5121: "getUint8", 5122: "getInt16", 5123: "getUint16", 5125: "getUint32", 5126: "getFloat32" };
    const bewaard = new Map();
    function acc(i) {
      if (bewaard.has(i)) return bewaard.get(i);
      const a = js.accessors[i], n = NC[a.type], m = MAAT[a.componentType], uit = new Float64Array(a.count * n);
      if (a.sparse) throw fout("This .glb uses sparse data, which this page cannot read yet.");
      if (a.bufferView !== undefined) {
        const bv = js.bufferViews[a.bufferView];
        if (!bin || (js.buffers[bv.buffer] || {}).uri) throw fout("The mesh data sits outside this file. Export as one .glb.");
        const stap = bv.byteStride || n * m, b0 = bin.van + (bv.byteOffset || 0) + (a.byteOffset || 0), f = LEES[a.componentType];
        for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
          let v = dv[f](b0 + k * stap + c * m, true);
          if (a.normalized && DEEL[a.componentType]) v = Math.max(v / DEEL[a.componentType], -1);
          uit[k * n + c] = v;
        }
      }
      bewaard.set(i, uit);
      return uit;
    }

    const nodes = js.nodes || [], ouder = new Int32Array(nodes.length).fill(-1), wereld = new Array(nodes.length);
    nodes.forEach((n, i) => (n.children || []).forEach((c) => { ouder[c] = i; }));
    const wm = (i) => wereld[i] || (wereld[i] = ouder[i] < 0 ? trs(nodes[i]) : maal(wm(ouder[i]), trs(nodes[i])));

    // Botten: alle joints van alle skins. Blenders export voegt soms een hulpbot "neutral_bone" toe; die telt niet.
    const bind = new Map(), skins = js.skins || [];
    const skinIbm = skins.map((s) => {
      const m = new Map(), d = s.inverseBindMatrices !== undefined ? acc(s.inverseBindMatrices) : null;
      s.joints.forEach((j, k) => {
        if (/^neutral_bone/.test(nodes[j].name || "")) return;
        const ib = d ? Array.from(d.subarray(k * 16, k * 16 + 16)) : omgekeerd(wm(j)) || I4;
        m.set(j, ib); bind.set(j, ib);
      });
      return m;
    });
    const aanBot = (i) => { while (ouder[i] >= 0) { i = ouder[i]; if (skins.some((s) => s.joints.includes(i))) return true; } return false; };
    // Alles in scenecoordinaten. si = skin van de mesh; zonder skin (mislukte binding, of Ctrl+Z) staan de botten waar hun node staat.
    function botten(si) {
      const info = new Map();
      let M = I4;
      if (si === undefined) bind.forEach((_, j) => info.set(j, { m: wm(j), k: [] }));
      else {
        for (const [j, ib] of skinIbm[si]) { const q = maal(wm(j), ib), d = det3(q); if (Math.abs(d) > 1e-27 && isFinite(d)) { M = q; break; } } // van bindruimte naar de scene
        const ibm = new Map(bind);
        skinIbm[si].forEach((v, k) => ibm.set(k, v));
        ibm.forEach((ib, j) => { const m = omgekeerd(ib); if (m) info.set(j, { m: maal(M, m), k: [] }); });
      }
      const wortels = [];
      info.forEach((o, j) => {
        let q = ouder[j];
        while (q >= 0 && !info.has(q)) q = ouder[q];
        if (q >= 0) info.get(q).k.push(j); else wortels.push(j);
      });
      const uit = [];
      const kol = (m, c) => { const l = Math.hypot(m[c * 4], m[c * 4 + 1], m[c * 4 + 2]) || 1; return [m[c * 4] / l, m[c * 4 + 1] / l, m[c * 4 + 2] / l]; };
      // Eindpunt van een bot: zoals Blenders import "Temperance" (glTF bewaart alleen het begin)
      const loop = (j, as, lengte) => {
        const o = info.get(j), kop = [o.m[12], o.m[13], o.m[14]], R = [kol(o.m, 0), kol(o.m, 1), kol(o.m, 2)];
        const v = o.k.map((c) => { const q = info.get(c).m; return [q[12] - kop[0], q[13] - kop[1], q[14] - kop[2]]; }).filter((d) => Math.hypot(...d) > 0.004);
        let L = lengte, a = as;
        if (v.length) {
          L = Math.min(...v.map((d) => Math.hypot(...d)));
          const som = [0, 1, 2].map((c) => v.reduce((t, d) => t + d[c], 0)), lok = R.map((r) => r[0] * som[0] + r[1] * som[1] + r[2] * som[2]);
          const g = lok.map(Math.abs), w = g.indexOf(Math.max(...g));
          a = [0, 0, 0]; a[w] = Math.sign(lok[w]) || 1;
        }
        if (L === null) L = 1;
        const b = a || [0, 0, -1];
        uit.push({ naam: nodes[j].name || "bone " + j, a: kop, b: [0, 1, 2].map((c) => kop[c] + L * (R[0][c] * b[0] + R[1][c] * b[1] + R[2][c] * b[2])) });
        o.k.forEach((c) => loop(c, a, L));
      };
      wortels.forEach((j) => loop(j, null, null));
      return { botten: uit, M };
    }

    const stukken = [];
    nodes.forEach((n, ni) => {
      if (n.mesh === undefined) return;
      const P = [], T = [], mesh = js.meshes[n.mesh];
      let zonderGewicht = null; // punten zonder gewicht in het bestand; null = het bestand zegt niets over gewichten
      for (const pr of mesh.primitives) {
        const modus = pr.mode === undefined ? 4 : pr.mode;
        if (modus < 4 || pr.attributes.POSITION === undefined) continue;
        const pos = acc(pr.attributes.POSITION), ix = pr.indices !== undefined ? acc(pr.indices) : null, nIx = ix ? ix.length : pos.length / 3;
        const nr = new Map(), JW = [];
        for (let k = 0; pr.attributes["JOINTS_" + k] !== undefined && pr.attributes["WEIGHTS_" + k] !== undefined; k++) JW.push([acc(pr.attributes["JOINTS_" + k]), acc(pr.attributes["WEIGHTS_" + k])]);
        const joints = n.skin !== undefined ? skins[n.skin].joints : null;
        // Blender zet punten zonder gewicht bij de export op "neutral_bone", en laat de skin weg als geen enkel punt gewicht heeft
        const heeftGewicht = (i) => !!joints && JW.some(([J, G]) => [0, 1, 2, 3].some((c) => G[i * 4 + c] > 1e-4 && !/^neutral_bone/.test((nodes[joints[J[i * 4 + c]]] || {}).name || "")));
        const pk = (k) => { // elke primitive krijgt eigen punten, net als bij de import in Blender
          const i = ix ? ix[k] : k;
          let q = nr.get(i);
          if (q === undefined) { q = P.length / 3; nr.set(i, q); P.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); if (JW.length) zonderGewicht = (zonderGewicht || 0) + (heeftGewicht(i) ? 0 : 1); }
          return q;
        };
        const tri = (a, b, c) => { if (a !== b && b !== c && a !== c) T.push(a, b, c); };
        if (modus === 4) for (let k = 0; k + 2 < nIx; k += 3) tri(pk(k), pk(k + 1), pk(k + 2));
        else if (modus === 5) for (let k = 0; k + 2 < nIx; k++) k & 1 ? tri(pk(k + 1), pk(k), pk(k + 2)) : tri(pk(k), pk(k + 1), pk(k + 2));
        else for (let k = 1; k + 1 < nIx; k++) tri(pk(0), pk(k), pk(k + 1));
      }
      if (!T.length) return;
      const b = skins.length ? botten(n.skin) : null, m = b && n.skin !== undefined ? b.M : wm(ni);
      for (let k = 0; k < P.length; k += 3) {
        const x = P[k], y = P[k + 1], z = P[k + 2];
        for (let c = 0; c < 3; c++) P[k + c] = m[c] * x + m[4 + c] * y + m[8 + c] * z + m[12 + c];
      }
      stukken.push({ naam: n.name || mesh.name || "mesh " + (stukken.length + 1), punten: Float64Array.from(P), driehoeken: Int32Array.from(T), botten: b && b.botten.length ? b.botten : null, spiegel: det3(m) < 0, aanBot: n.skin === undefined && aanBot(ni), zonderGewicht });
    });
    return { soort: "glb", uitBlender: /^Khronos glTF Blender I\/O/.test((js.asset || {}).generator || ""), stukken };
  }

  function* regels(tekst) { // regel voor regel, zodat een groot bestand niet twee keer in het geheugen staat
    let rest = "";
    for (let a = 0; a < tekst.length;) {
      let b = tekst.indexOf("\n", a); if (b < 0) b = tekst.length;
      const rij = rest + tekst.slice(a, b).trimEnd();
      a = b + 1;
      if (rij.endsWith("\\")) { rest = rij.slice(0, -1) + " "; continue; }
      rest = ""; yield rij;
    }
    if (rest) yield rest;
  }
  function leesOBJ(tekst, max) {
    const v = [], stukken = [];
    let nu = null, som = 0;
    const nieuw = (naam) => { nu = { naam, P: [], T: [], nr: new Map() }; stukken.push(nu); };
    for (const rij of regels(tekst)) {
      const d = rij.trim().split(/\s+/);
      if (d[0] === "v") v.push(+d[1], +d[2], +d[3]);
      else if (d[0] === "o") nieuw(d.slice(1).join(" ") || "object");
      else if (d[0] === "f") {
        if (!nu) nieuw("object");
        const h = d.slice(1).map((s) => { let i = parseInt(s, 10); i = i < 0 ? v.length / 3 + i : i - 1; let q = nu.nr.get(i); if (q === undefined) { q = nu.P.length / 3; nu.nr.set(i, q); nu.P.push(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]); } return q; });
        tel((som += Math.max(0, h.length - 2)), max);
        for (let k = 1; k + 1 < h.length; k++) if (h[0] !== h[k] && h[k] !== h[k + 1] && h[0] !== h[k + 1]) nu.T.push(h[0], h[k], h[k + 1]);
      }
    }
    return { soort: "obj", stukken: stukken.filter((s) => s.T.length).map((s) => ({ naam: s.naam, punten: Float64Array.from(s.P), driehoeken: Int32Array.from(s.T), botten: null })) };
  }

  function leesSTL(buf, max) {
    const KAPOT = "This .stl file is damaged or cut off. Try exporting it again.";
    const dv = new DataView(buf), n = buf.byteLength >= 84 ? dv.getUint32(80, true) : -1, P = [], T = [], samen = tabel(buf.byteLength / 100);
    const punt = (x, y, z) => { let q = samen.zoek(x, y, z, (k) => P[k * 3] === x && P[k * 3 + 1] === y && P[k * 3 + 2] === z); if (q < 0) { q = P.length / 3; samen.zet(x, y, z, q); P.push(x, y, z); } return q; };
    const tri = (a, b, c) => { if (a !== b && b !== c && a !== c) T.push(a, b, c); };
    if (n >= 0 && 84 + n * 50 === buf.byteLength) {
      tel(n, max);
      for (let i = 0, p = 96; i < n; i++, p += 50) {
        const g = [];
        for (let k = 0; k < 3; k++) g.push(punt(dv.getFloat32(p + k * 12, true), dv.getFloat32(p + k * 12 + 4, true), dv.getFloat32(p + k * 12 + 8, true)));
        tri(...g);
      }
    } else {
      if (!/^\s*solid/i.test(new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(buf.byteLength, 200))))) throw fout(KAPOT);
      let g = [], som = 0, einde = false;
      for (const rij of regels(new TextDecoder().decode(buf))) {
        const d = rij.trim().split(/\s+/), w = d[0].toLowerCase();
        if (w === "vertex") { if (d.length < 4 || g.length === 3) throw fout(KAPOT); g.push(punt(+d[1], +d[2], +d[3])); }
        else if (w === "endfacet") { if (g.length !== 3) throw fout(KAPOT); tel(++som, max); tri(...g); g = []; }
        else if (w === "endsolid") einde = true;
        else if (w === "facet" && g.length) throw fout(KAPOT);
      }
      if (g.length || !einde) throw fout(KAPOT);
    }
    return { soort: "stl", stukken: T.length ? [{ naam: "STL", punten: Float64Array.from(P), driehoeken: Int32Array.from(T), botten: null }] : [] };
  }

  function lees(naam, buf, max) {
    const e = naam.toLowerCase().split(".").pop(), g = max || GRENS;
    const m = e === "glb" || e === "vrm" ? leesGLB(buf, g) : e === "obj" ? leesOBJ(new TextDecoder().decode(buf), g) : e === "stl" ? leesSTL(buf, g) : null;
    if (!m) throw fout("Please use a .glb, .obj or .stl file." + (e === "fbx" || e === "blend" ? " Open it in Blender and choose File > Export > glTF 2.0." : ""));
    if (!m.stukken.length) throw fout("No faces found in this file.");
    for (const s of m.stukken) for (const x of s.punten) if (!isFinite(x)) throw fout("The file contains broken coordinates. Try exporting it again.");
    return m;
  }

  /* ---------- gereedschap voor meshes ---------- */
  function tabel(verwacht) { // vakkentabel op drie getallen, zonder tekstsleutels (scheelt veel geheugen)
    let m = 1024; while (m < verwacht) m *= 2;
    const kop = new Int32Array(m).fill(-1), volg = [], f = new Float64Array(1), u = new Uint32Array(f.buffer);
    const vak = (x, y, z) => { let h = 17; for (const v of [x, y, z]) { f[0] = v + 0; h = Math.imul(h ^ u[0], 0x9e3779b1); h = Math.imul(h ^ (h >>> 15) ^ u[1], 0x85ebca6b); h ^= h >>> 13; } return (h >>> 0) & (m - 1); };
    return {
      zoek(x, y, z, past) { for (let k = kop[vak(x, y, z)]; k >= 0; k = volg[k]) if (past(k)) return k; return -1; },
      zet(x, y, z, k) { const v = vak(x, y, z); volg[k] = kop[v]; kop[v] = k; },
    };
  }
  function las(s, maat) { // Merge by Distance, via een raster met buurvakjes
    const P = s.punten, n = P.length / 3, raster = tabel(n), naar = new Int32Array(n), Q = [];
    for (let i = 0; i < n; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], gx = Math.floor(x / maat), gy = Math.floor(y / maat), gz = Math.floor(z / maat);
      const past = (k) => Math.hypot(Q[k * 3] - x, Q[k * 3 + 1] - y, Q[k * 3 + 2] - z) <= maat;
      let q = -1;
      for (let a = -1; a < 2 && q < 0; a++) for (let b = -1; b < 2 && q < 0; b++) for (let c = -1; c < 2 && q < 0; c++) q = raster.zoek(gx + a, gy + b, gz + c, past);
      if (q < 0) { q = Q.length / 3; Q.push(x, y, z); raster.zet(gx, gy, gz, q); }
      naar[i] = q;
    }
    const T = [], D = s.driehoeken;
    for (let t = 0; t < D.length; t += 3) { const a = naar[D[t]], b = naar[D[t + 1]], c = naar[D[t + 2]]; if (a !== b && b !== c && a !== c) T.push(a, b, c); }
    return { naam: s.naam, punten: Float64Array.from(Q), driehoeken: Int32Array.from(T), botten: s.botten, spiegel: s.spiegel, gelast: n - Q.length / 3 };
  }
  function unie(n) {
    const o = new Int32Array(n).map((_, i) => i);
    const vind = (i) => { while (o[i] !== i) { o[i] = o[o[i]]; i = o[i]; } return i; };
    return { vind, voeg: (a, b) => { a = vind(a); b = vind(b); if (a !== b) o[a] = b; } };
  }
  function nummer(u, n) {
    const nr = new Map(), van = new Int32Array(n);
    for (let i = 0; i < n; i++) { const w = u.vind(i); if (!nr.has(w)) nr.set(w, nr.size); van[i] = nr.get(w); }
    return { van, aantal: nr.size };
  }
  function delen(s) { // losse delen zoals P > By Loose Parts
    const u = unie(s.punten.length / 3), D = s.driehoeken;
    for (let t = 0; t < D.length; t += 3) { u.voeg(D[t], D[t + 1]); u.voeg(D[t], D[t + 2]); }
    return nummer(u, s.punten.length / 3);
  }
  function normalen(s) {
    const P = s.punten, D = s.driehoeken, m = D.length / 3, F = new Float64Array(m * 3), A = new Float64Array(m), V = new Float64Array(P.length);
    for (let t = 0; t < m; t++) {
      const a = D[t * 3] * 3, b = D[t * 3 + 1] * 3, c = D[t * 3 + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z);
      A[t] = l; // twee keer de oppervlakte
      if (l > 0) { F[t * 3] = x / l; F[t * 3 + 1] = y / l; F[t * 3 + 2] = z / l; }
      for (const q of [a, b, c]) for (let k = 0; k < 3; k++) V[q + k] += F[t * 3 + k];
    }
    for (let i = 0; i < V.length; i += 3) { const l = Math.hypot(V[i], V[i + 1], V[i + 2]) || 1; V[i] /= l; V[i + 1] /= l; V[i + 2] /= l; }
    return { F, A, V };
  }
  function boom(s) { // BVH over de driehoeken
    const P = s.punten, D = s.driehoeken, m = D.length / 3, ix = new Int32Array(m).map((_, i) => i), M = new Float64Array(m * 3);
    const KB = new Float64Array(Math.max(1, m) * 6), KI = new Int32Array(Math.max(1, m) * 4); // per knoop: doos (lo, hi) en links, rechts, van, tot
    let nK = 0;
    for (let t = 0; t < m; t++) for (let k = 0; k < 3; k++) M[t * 3 + k] = P[D[t * 3] * 3 + k] + P[D[t * 3 + 1] * 3 + k] + P[D[t * 3 + 2] * 3 + k];
    const bouw = (a, b) => {
      const id = nK++, o = id * 6, ml = [1 / 0, 1 / 0, 1 / 0], mh = [-1 / 0, -1 / 0, -1 / 0];
      for (let k = 0; k < 3; k++) { KB[o + k] = 1 / 0; KB[o + 3 + k] = -1 / 0; }
      KI[id * 4] = KI[id * 4 + 1] = -1; KI[id * 4 + 2] = a; KI[id * 4 + 3] = b;
      for (let i = a; i < b; i++) for (let k = 0; k < 3; k++) {
        const c = M[ix[i] * 3 + k]; if (c < ml[k]) ml[k] = c; if (c > mh[k]) mh[k] = c;
        for (let h = 0; h < 3; h++) { const x = P[D[ix[i] * 3 + h] * 3 + k]; if (x < KB[o + k]) KB[o + k] = x; if (x > KB[o + 3 + k]) KB[o + 3 + k] = x; }
      }
      if (b - a > 4) {
        const g = [0, 1, 2].map((k) => mh[k] - ml[k]), as = g.indexOf(Math.max(...g));
        ix.subarray(a, b).sort((p, q) => M[p * 3 + as] - M[q * 3 + as]);
        const h = (a + b) >> 1;
        KI[id * 4] = bouw(a, h); KI[id * 4 + 1] = bouw(h, b);
      }
      return id;
    };
    if (m) bouw(0, m);
    // loopt alle driehoeken langs die de straal binnen max raakt; bij(t, afstand) mag true geven om te stoppen
    return (o, d, max, bij) => {
      if (!m) return false;
      const st = [0];
      while (st.length) {
        const id = st.pop(), kb = id * 6;
        let t0 = 0, t1 = max;
        for (let k = 0; k < 3 && t0 <= t1; k++) {
          if (Math.abs(d[k]) < 1e-15) { if (o[k] < KB[kb + k] || o[k] > KB[kb + 3 + k]) t0 = 1 / 0; continue; }
          let x = (KB[kb + k] - o[k]) / d[k], y = (KB[kb + 3 + k] - o[k]) / d[k];
          if (x > y) { const w = x; x = y; y = w; }
          if (x > t0) t0 = x; if (y < t1) t1 = y;
        }
        if (t0 > t1 + 1e-12) continue;
        if (KI[id * 4] >= 0) { st.push(KI[id * 4], KI[id * 4 + 1]); continue; }
        for (let i = KI[id * 4 + 2]; i < KI[id * 4 + 3]; i++) {
          const t = ix[i], a = D[t * 3] * 3, b = D[t * 3 + 1] * 3, c = D[t * 3 + 2] * 3;
          const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2], e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
          const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x, det = e1x * px + e1y * py + e1z * pz;
          if (det === 0) continue;
          const sx = o[0] - P[a], sy = o[1] - P[a + 1], sz = o[2] - P[a + 2], u = (sx * px + sy * py + sz * pz) / det;
          if (u < 0 || u > 1) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, w = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
          if (w < 0 || u + w > 1) continue;
          const z = (e2x * qx + e2y * qy + e2z * qz) / det;
          if (z >= 0 && z < max && bij(t, z)) return true;
        }
      }
      return false;
    };
  }

  /* ---------- de zichttest ---------- */
  // Eilanden zoals het stelsel ze ziet. Blender zet het gewicht van een driehoek op nul
  // als twee keer de oppervlakte onder FLT_EPSILON (m2) ligt; zo'n vlak verbindt dus niets.
  function eilanden(s, A, maal2) { // maal2: alsof het model (met rig) zoveel keer groter is, in oppervlakte
    const n = s.punten.length / 3, u = unie(n), D = s.driehoeken;
    for (let t = 0; t < D.length; t += 3) if (A[t / 3] * maal2 > FLT_EPS) { u.voeg(D[t], D[t + 1]); u.voeg(D[t], D[t + 2]); }
    return nummer(u, n);
  }
  function zicht(s) { // met botten: per punt of het dichtstbijzijnde bot vrij ligt
    const P = s.punten, n = P.length / 3, N = normalen(s), straal = boom(s), B = s.botten, af = new Float64Array(B.length), eind = new Float64Array(B.length * 3), ziet = new Uint8Array(n), heeftVlak = new Uint8Array(n);
    s.driehoeken.forEach((i) => { heeftVlak[i] = 1; });
    for (let i = 0; i < n; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      let min = 1e10;
      for (let j = 0; j < B.length; j++) {
        const a = B[j].a, b = B[j].b, dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l2 = dx * dx + dy * dy + dz * dz;
        const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy + (z - a[2]) * dz) / l2)) : 0;
        const ex = a[0] + t * dx, ey = a[1] + t * dy, ez = a[2] + t * dz, l = Math.hypot(x - ex, y - ey, z - ez);
        const cos = l > 0 ? ((x - ex) * N.V[i * 3] + (y - ey) * N.V[i * 3 + 1] + (z - ez) * N.V[i * 3 + 2]) / l : 0;
        eind[j * 3] = ex; eind[j * 3 + 1] = ey; eind[j * 3 + 2] = ez;
        af[j] = l / (0.5 * (cos + 1.001));
        if (af[j] < min) min = af[j];
      }
      if (!heeftVlak[i]) { ziet[i] = 1; continue; }
      for (let j = 0; j < B.length && !ziet[i]; j++) {
        if (af[j] > min * 1.0001) continue;
        const d = [eind[j * 3] - x, eind[j * 3 + 1] - y, eind[j * 3 + 2] - z], l = Math.hypot(...d);
        if (l === 0) { ziet[i] = 1; break; }
        const o = [x + d[0] * 1e-5, y + d[1] * 1e-5, z + d[2] * 1e-5], e = d.map((c) => c / l);
        if (!straal(o, e, l * (1 - 2e-5), (t) => N.F[t * 3] * e[0] + N.F[t * 3 + 1] * e[1] + N.F[t * 3 + 2] * e[2] < -1e-5)) ziet[i] = 1;
      }
    }
    return { ziet, A: N.A };
  }
  // Zonder botten: schatting. Een punt is bedekt als recht naar binnen eerst een ANDER deel met zijn buitenkant ligt,
  // binnen 3% van de modelmaat of nog voor de eigen achterkant. Mist kleine dichte delen, zoals een knoop.
  function zichtZonder(s, maat) {
    const P = s.punten, n = P.length / 3, N = normalen(s), straal = boom(s), L = delen(s).van, D = s.driehoeken, ziet = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const e = [-N.V[i * 3], -N.V[i * 3 + 1], -N.V[i * 3 + 2]], o = [0, 1, 2].map((k) => P[i * 3 + k] + e[k] * maat * 1e-5);
      if (!e[0] && !e[1] && !e[2]) continue;
      let ander = 1 / 0, eigen = 1 / 0;
      straal(o, e, maat, (t, z) => {
        const c = N.F[t * 3] * e[0] + N.F[t * 3 + 1] * e[1] + N.F[t * 3 + 2] * e[2], zelf = L[D[t * 3]] === L[i];
        if (!zelf && c < -1e-5) ander = Math.min(ander, z);
        if (zelf && c > 1e-5) eigen = Math.min(eigen, z);
        return false;
      });
      if (!(ander < 0.03 * maat || (ander < eigen && eigen < 1 / 0))) ziet[i] = 1;
    }
    return { ziet, A: N.A };
  }
  function blind(s, maat) { // hoeveel eilanden, en punten daarin, die geen enkel zicht op een bot hebben
    const z = s.botten ? zicht(s) : zichtZonder(s, maat), meet = (maal2) => {
      const e = eilanden(s, z.A, maal2), vrij = new Uint8Array(e.aantal), tel = new Int32Array(e.aantal);
      e.van.forEach((k, i) => { tel[k]++; if (z.ziet[i]) vrij[k] = 1; });
      let nDelen = 0, punten = 0;
      vrij.forEach((v, k) => { if (!v) { nDelen++; punten += tel[k]; } });
      return { delen: nDelen, punten, masker: e.van.map((k) => (vrij[k] ? 0 : 1)) };
    };
    return Object.assign(meet(1), { groter: meet(100).delen }); // groter = na 10 keer vergroten
  }
  function splits(s) {
    const d = delen(s), uit = Array.from({ length: d.aantal }, () => ({ P: [], T: [] })), nr = new Int32Array(d.van.length);
    d.van.forEach((k, i) => { nr[i] = uit[k].P.length / 3; uit[k].P.push(s.punten[i * 3], s.punten[i * 3 + 1], s.punten[i * 3 + 2]); });
    const D = s.driehoeken;
    for (let t = 0; t < D.length; t += 3) uit[d.van[D[t]]].T.push(nr[D[t]], nr[D[t + 1]], nr[D[t + 2]]);
    return uit.filter((x) => x.T.length).map((x) => ({ naam: s.naam, punten: Float64Array.from(x.P), driehoeken: Int32Array.from(x.T), botten: s.botten }));
  }
  function randen(s) { // op de gelaste mesh
    const D = s.driehoeken, m = D.length / 3, n = s.punten.length / 3, L = delen(s), N = normalen(s), vol = new Float64Array(L.aantal), open = new Int32Array(L.aantal), alle = new Int32Array(L.aantal), P = s.punten;
    // vlakken en randen in lijstjes per laagste punt
    const vk = new Int32Array(n).fill(-1), vv = new Int32Array(m), rk = new Int32Array(n).fill(-1), rv = new Int32Array(m * 3), rb = new Int32Array(m * 3), rn = new Int32Array(m * 3), rr = new Int32Array(m * 3);
    let nul = 0, dubbel = 0, nR = 0;
    const zelfde = (t, u) => { for (let i = 0; i < 3; i++) { const p = D[u + i]; if (D[t] !== p && D[t + 1] !== p && D[t + 2] !== p) return false; } return true; };
    for (let t = 0; t < D.length; t += 3) {
      if (N.A[t / 3] <= FLT_EPS * 1e-3) nul++;
      const laag = Math.min(D[t], D[t + 1], D[t + 2]);
      let q = vk[laag];
      while (q >= 0 && !zelfde(t, q * 3)) q = vv[q];
      if (q >= 0) dubbel++; else { vv[t / 3] = vk[laag]; vk[laag] = t / 3; }
      for (let k = 0; k < 3; k++) {
        const a = D[t + k], b = D[t + (k + 1) % 3], lo = Math.min(a, b), hi = Math.max(a, b);
        let e = rk[lo];
        while (e >= 0 && rb[e] !== hi) e = rv[e];
        if (e < 0) { e = nR++; rb[e] = hi; rv[e] = rk[lo]; rk[lo] = e; }
        rn[e]++; rr[e] += a < b ? 1 : -1;
      }
      const a = D[t] * 3, b = D[t + 1] * 3, c = D[t + 2] * 3;
      vol[L.van[D[t]]] += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
    }
    let nOpen = 0, veel = 0, tegen = 0;
    for (let e = 0; e < nR; e++) { const l = L.van[rb[e]]; alle[l]++; if (rn[e] === 1) { nOpen++; open[l]++; } else if (rn[e] > 2) veel++; else if (rr[e] !== 0) tegen++; }
    let binnen = 0, dicht = 0; // binnenstebuiten is alleen te zeggen bij een dicht deel
    vol.forEach((v, l) => { if (alle[l] && !open[l]) { dicht++; if (v < 0) binnen++; } });
    return { open: nOpen, veel, tegen, nul, dubbel, binnen, delen: L.aantal, dicht };
  }

  /* ---------- alles samen ---------- */
  function controleer(model, opties) {
    const zonder = opties && opties.zonderBotten, lo = [1 / 0, 1 / 0, 1 / 0], hi = [-1 / 0, -1 / 0, -1 / 0];
    for (const s of model.stukken) for (let i = 0; i < s.punten.length; i++) { const k = i % 3; if (s.punten[i] < lo[k]) lo[k] = s.punten[i]; if (s.punten[i] > hi[k]) hi[k] = s.punten[i]; }
    const maat = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    const rig = !zonder && model.stukken.some((s) => s.botten);
    const uit = { soort: model.soort, uitBlender: !!model.uitBlender, maat, rig, over: [], punten: 0, driehoeken: 0, stukken: [] };
    const lasmaat = Math.min(LAS, maat * 1e-3) || LAS; // bij een piepklein model niet het hele model samenvoegen
    for (const bron of model.stukken) {
      if (bron.aanBot && model.stukken.some((s) => !s.aanBot)) { uit.over.push(bron.naam); continue; } // hangt star aan een bot: melden, niet stil overslaan
      const s = zonder ? Object.assign({}, bron, { botten: null }) : bron, g = las(s, lasmaat), losse = splits(s);
      const r = { naam: s.naam, punten: s.punten.length / 3, driehoeken: s.driehoeken.length / 3, botten: s.botten ? s.botten.length : 0, delen: losse.length, dubbel: g.gelast, spiegel: !!s.spiegel, zonderGewicht: s.zonderGewicht === undefined ? null : s.zonderGewicht, randen: randen(g) };
      r.blind = blind(s, maat);
      r.blindGelast = g.gelast ? blind(g, maat) : r.blind;
      r.blindGesplitst = 0; // delen die ook los nog geen bot zien (alleen zinvol met botten)
      r.blindGelastGesplitst = 0; // hetzelfde na samenvoegen
      if (s.botten) {
        for (const d of losse) r.blindGesplitst += blind(d, maat).delen ? 1 : 0;
        if (g.gelast) for (const d of splits(g)) r.blindGelastGesplitst += blind(d, maat).delen ? 1 : 0; else r.blindGelastGesplitst = r.blindGesplitst;
      }
      r.beeld = { punten: s.punten, puntenGelast: g.punten };
      uit.punten += r.punten; uit.driehoeken += r.driehoeken;
      uit.stukken.push(r);
    }
    return uit;
  }
  return { lees, controleer, las, delen, LAS, GRENS };
});
