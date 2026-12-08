// Core of /tools/text/: turn text into letter shapes and put them on a side of a model,
// raised (union) or engraved (difference), with the Manifold geometry engine.
// No DOM in here, so the Node test checks exactly what the page downloads.
export { manifoldToTris } from "../mirror/spiegel.js";

// The six sides. right x up = out, so the letters read the right way when you look at that side from outside.
export const FACES = {
  top:    { name: "Top",    right: [1, 0, 0],  up: [0, 1, 0],  out: [0, 0, 1] },
  front:  { name: "Front",  right: [1, 0, 0],  up: [0, 0, 1],  out: [0, -1, 0] },
  back:   { name: "Back",   right: [-1, 0, 0], up: [0, 0, 1],  out: [0, 1, 0] },
  right:  { name: "Right",  right: [0, 1, 0],  up: [0, 0, 1],  out: [1, 0, 0] },
  left:   { name: "Left",   right: [0, -1, 0], up: [0, 0, 1],  out: [-1, 0, 0] },
  bottom: { name: "Bottom", right: [-1, 0, 0], up: [0, 1, 0],  out: [0, 0, -1] },
};
const dot = (a, x, y, z) => a[0] * x + a[1] * y + a[2] * z;

// Text to closed outlines in mm. Capital letters are `height` mm tall. Lines are centered; the whole block sits around (0, 0).
export function textOutlines(font, text, height, spacing = 0) {
  const capUnits = (font.tables.os2 && font.tables.os2.sCapHeight) || font.unitsPerEm * 0.7;
  const size = (height * font.unitsPerEm) / capUnits; // font size that gives this cap height
  const lines = String(text).replace(/\r/g, "").split("\n").map((l) => l.trim()).filter((l, i, a) => l || a.length === 1);
  const lineGap = height * 1.6;
  const polys = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  lines.forEach((line, li) => {
    if (!line) return;
    const glyphs = font.stringToGlyphs(line);
    // own layout so we can add letter spacing; kerning from the font
    let x = 0; const parts = [];
    glyphs.forEach((g, i) => {
      parts.push({ g, x });
      x += g.advanceWidth * (size / font.unitsPerEm) + spacing;
      if (i < glyphs.length - 1) x += font.getKerningValue(g, glyphs[i + 1]) * (size / font.unitsPerEm);
    });
    const width = x - spacing, y0 = -li * lineGap;
    const start = polys.length;
    for (const { g, x: gx } of parts) {
      const path = g.getPath(gx - width / 2, 0, size);
      for (const c of flatten(path.commands)) polys.push(c.map(([px, py]) => [px, -py + y0])); // opentype y points down
    }
    for (let i = start; i < polys.length; i++) for (const [px, py] of polys[i]) {
      if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py;
    }
  });
  if (!polys.length) return { polys, width: 0, height: 0 };
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  for (const p of polys) for (const q of p) { q[0] -= cx; q[1] -= cy; }
  return { polys, width: maxX - minX, height: maxY - minY };
}

// Bezier curves to short straight pieces (about 0.25 mm at the sizes people use)
function flatten(cmds) {
  const out = []; let cur = null, x = 0, y = 0;
  const seg = (len) => Math.max(2, Math.min(16, Math.ceil(len / 0.25)));
  for (const c of cmds) {
    if (c.type === "M") { if (cur && cur.length > 2) out.push(cur); cur = [[c.x, c.y]]; x = c.x; y = c.y; }
    else if (c.type === "L") { cur.push([c.x, c.y]); x = c.x; y = c.y; }
    else if (c.type === "Q") {
      const n = seg(Math.hypot(c.x1 - x, c.y1 - y) + Math.hypot(c.x - c.x1, c.y - c.y1));
      for (let i = 1; i <= n; i++) { const t = i / n, s = 1 - t; cur.push([s * s * x + 2 * s * t * c.x1 + t * t * c.x, s * s * y + 2 * s * t * c.y1 + t * t * c.y]); }
      x = c.x; y = c.y;
    } else if (c.type === "C") {
      const n = seg(Math.hypot(c.x1 - x, c.y1 - y) + Math.hypot(c.x2 - c.x1, c.y2 - c.y1) + Math.hypot(c.x - c.x2, c.y - c.y2));
      for (let i = 1; i <= n; i++) {
        const t = i / n, s = 1 - t;
        cur.push([s * s * s * x + 3 * s * s * t * c.x1 + 3 * s * t * t * c.x2 + t * t * t * c.x, s * s * s * y + 3 * s * s * t * c.y1 + 3 * s * t * t * c.y2 + t * t * t * c.y]);
      }
      x = c.x; y = c.y;
    } else if (c.type === "Z") { if (cur && cur.length > 2) out.push(cur); cur = null; }
  }
  if (cur && cur.length > 2) out.push(cur);
  // drop the closing point if it repeats the first one
  for (const p of out) { const a = p[0], b = p[p.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) p.pop(); }
  return out;
}

// Model in the frame of a side: u to the right, v up, w out of the side.
export function frame(tris, face) {
  const f = FACES[face], n = tris.length / 3, L = new Float32Array(tris.length);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const x = tris[i * 3], y = tris[i * 3 + 1], z = tris[i * 3 + 2];
    const q = [dot(f.right, x, y, z), dot(f.up, x, y, z), dot(f.out, x, y, z)];
    for (let k = 0; k < 3; k++) { L[i * 3 + k] = q[k]; if (q[k] < min[k]) min[k] = q[k]; if (q[k] > max[k]) max[k] = q[k]; }
  }
  return { L, min, max, center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2] };
}

// Where is the surface under the letters? Shoot rays straight into the side at points inside the letters.
// Returns the highest and lowest hit (w) and how many rays missed the model (letters past the edge).
export function surfaceUnder(fr, polys, at, step) {
  const pts = samplePoints(polys, step).map(([x, y]) => [x + at[0], y + at[1]]);
  if (!pts.length) return { hi: fr.max[2], lo: fr.max[2], miss: 0, total: 0 };
  // bin the triangles on a grid in (u, v) so each ray only looks at a few
  const L = fr.L, nt = L.length / 9;
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const [x, y] of pts) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
  const G = 48, cw = Math.max(1e-6, (bx1 - bx0) / G), ch = Math.max(1e-6, (by1 - by0) / G);
  const bins = Array.from({ length: G * G }, () => []);
  for (let t = 0; t < nt; t++) {
    const o = t * 9;
    const u0 = Math.min(L[o], L[o + 3], L[o + 6]), u1 = Math.max(L[o], L[o + 3], L[o + 6]);
    const v0 = Math.min(L[o + 1], L[o + 4], L[o + 7]), v1 = Math.max(L[o + 1], L[o + 4], L[o + 7]);
    if (u1 < bx0 || u0 > bx1 || v1 < by0 || v0 > by1) continue;
    const i0 = Math.max(0, Math.floor((u0 - bx0) / cw)), i1 = Math.min(G - 1, Math.floor((u1 - bx0) / cw));
    const j0 = Math.max(0, Math.floor((v0 - by0) / ch)), j1 = Math.min(G - 1, Math.floor((v1 - by0) / ch));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) bins[j * G + i].push(t);
  }
  let hi = -Infinity, lo = Infinity, miss = 0;
  for (const [x, y] of pts) {
    const i = Math.min(G - 1, Math.max(0, Math.floor((x - bx0) / cw))), j = Math.min(G - 1, Math.max(0, Math.floor((y - by0) / ch)));
    let best = -Infinity;
    for (const t of bins[j * G + i]) {
      const o = t * 9;
      const ax = L[o], ay = L[o + 1], bx = L[o + 3], by = L[o + 4], cx = L[o + 6], cy = L[o + 7];
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(d) < 1e-12) continue;
      const a = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
      const b = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
      const c = 1 - a - b;
      if (a < -1e-9 || b < -1e-9 || c < -1e-9) continue;
      const w = a * L[o + 2] + b * L[o + 5] + c * L[o + 8];
      if (w > best) best = w;
    }
    if (best === -Infinity) miss++;
    else { if (best > hi) hi = best; if (best < lo) lo = best; }
  }
  if (hi === -Infinity) { hi = lo = fr.max[2]; }
  return { hi, lo, miss, total: pts.length };
}

// Points on the outlines and on a grid inside the letters
function samplePoints(polys, step) {
  const pts = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  for (let y = y0 + step / 2; y < y1; y += step) for (let x = x0 + step / 2; x < x1; x += step) if (inside(polys, x, y)) pts.push([x, y]);
  for (const p of polys) for (let i = 0; i < p.length; i += 3) pts.push(p[i]);
  return pts;
}
function inside(polys, x, y) { // nonzero winding, same rule as the letter shapes
  let wn = 0;
  for (const p of polys) for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if (yj <= y) { if (yi > y && (xi - xj) * (y - yj) - (x - xj) * (yi - yj) > 0) wn++; }
    else if (yi <= y && (xi - xj) * (y - yj) - (x - xj) * (yi - yj) < 0) wn--;
  }
  return wn !== 0;
}

// Put the text on the model. opts: { face, mode: "raise"|"engrave", height, depth, dx, dy, rot, spacing }
export function addText(wasm, model, tris, font, text, opts) {
  const { CrossSection } = wasm;
  const t = textOutlines(font, text, opts.height, opts.spacing || 0);
  if (!t.polys.length) throw new Error("Type some text first.");
  const f = FACES[opts.face], fr = frame(tris, opts.face);
  const at = [fr.center[0] + (opts.dx || 0), fr.center[1] + (opts.dy || 0)];
  const rot = ((opts.rot || 0) * Math.PI) / 180, cs = Math.cos(rot), sn = Math.sin(rot);
  const placed = t.polys.map((p) => p.map(([x, y]) => [x * cs - y * sn, x * sn + y * cs]));
  const surf = surfaceUnder(fr, placed, at, Math.max(0.3, opts.height / 8));
  const depth = opts.depth;
  // raised: from just under the lowest surface point to `depth` above the highest. engraved: from above the
  // surface to `depth` under the lowest point, so every letter is at least that deep.
  const z0 = opts.mode === "raise" ? surf.lo - 0.4 : surf.lo - depth;
  const z1 = opts.mode === "raise" ? surf.hi + depth : surf.hi + 1;
  let sec = new CrossSection(placed, "NonZero");
  const moved = sec.translate([at[0], at[1]]); sec.delete(); sec = moved;
  const letters0 = sec.extrude(z1 - z0); sec.delete();
  const letters1 = letters0.translate([0, 0, z0]); letters0.delete();
  const r = f.right, u = f.up, o = f.out;
  const letters = letters1.transform([r[0], r[1], r[2], 0, u[0], u[1], u[2], 0, o[0], o[1], o[2], 0, 0, 0, 0, 1]); letters1.delete();
  const out = opts.mode === "raise" ? model.add(letters) : model.subtract(letters);
  const res = {
    out, letters,
    before: model.volume(), after: out.volume(), lettersVolume: letters.volume(),
    parts: out.decompose().length, partsBefore: model.decompose().length,
    width: t.width, textHeight: t.height, spread: surf.hi - surf.lo, miss: surf.miss, rays: surf.total,
    size: (() => { const b = out.boundingBox(); return [0, 1, 2].map((k) => b.max[k] - b.min[k]); })(),
  };
  return res;
}

// A ready name tag as an example: rounded plate 70 x 26 x 3 mm with a keyring hole
export function exampleTag(wasm) {
  const { CrossSection } = wasm;
  const plate = CrossSection.square([62, 18], true).offset(4, "Round", 2, 32);
  const hole = CrossSection.circle(2.6, 40).translate([-28.5, 0]);
  const shape = plate.subtract(hole);
  const m = shape.extrude(3);
  plate.delete(); hole.delete(); shape.delete();
  return m;
}

export function trisToSTL(tris) {
  const n = tris.length / 9, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
  const head = "Text added with the free STL text tool by Dortus, dortus.com/tools/text";
  for (let i = 0; i < head.length && i < 80; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const p = t * 9, o = 84 + t * 50;
    const ux = tris[p + 3] - tris[p], uy = tris[p + 4] - tris[p + 1], uz = tris[p + 5] - tris[p + 2];
    const vx = tris[p + 6] - tris[p], vy = tris[p + 7] - tris[p + 1], vz = tris[p + 8] - tris[p + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
    for (let k = 0; k < 9; k++) dv.setFloat32(o + 12 + k * 4, tris[p + k], true);
  }
  return buf;
}
