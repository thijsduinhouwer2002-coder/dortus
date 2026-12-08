// Core of /tools/keychain/: a keychain or name tag from nothing. A plate (shape you pick) with a hole for the
// key ring, and your text raised on it or engraved into it, made with the Manifold geometry engine.
// No DOM in here, so the Node test checks exactly what the page downloads.
// The letter outlines are the same code as /tools/text/ (Poppins Bold via opentype.js).
export { manifoldToTris } from "../mirror/spiegel.js";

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

const count = (x) => { const d = x.decompose(); d.forEach((p) => p.delete()); return d.length; };

export const SHAPES = { rounded: "Rounded", tag: "Tag", round: "Round", outline: "Follows the letters" };

// opts: { shape, hole: "left"|"top"|"none", holeD, margin, thick, mode: "raise"|"engrave", height, depth, spacing }
// Returns Manifolds { out, plate, letters } (caller deletes them) and numbers for the page.
export function makeKeychain(wasm, font, text, opts) {
  const { CrossSection } = wasm;
  const t = textOutlines(font, text, opts.height, opts.spacing || 0);
  if (!t.polys.length) throw new Error("Type some text first.");
  const m = opts.margin, T = opts.thick, depth = opts.depth;
  const hole = opts.hole || "none", hr = opts.holeD / 2;
  const wall = Math.max(2, Math.min(4, opts.holeD * 0.5)); // ring around the hole, at least 2 mm
  const w = t.width, h = t.height;
  const keep = []; // cross sections to delete at the end
  const K = (c) => (keep.push(c), c);
  const text2d = K(new CrossSection(t.polys, "NonZero"));
  let plate, holeAt = null;

  if (opts.shape === "outline") {
    plate = K(text2d.offset(m, "Round", 2, 32));
    if (hole !== "none") {
      const R = hr + wall;
      // ring next to the text, overlapping the border, plus a bar into the text so it is always joined
      const c = hole === "left" ? [-w / 2 - m - hr + wall * 0.4, 0] : [0, h / 2 + m + hr - wall * 0.4];
      const ring = K(CrossSection.circle(R, 48).translate(c));
      const bar = hole === "left"
        ? K(CrossSection.square([Math.abs(c[0]) + Math.min(w / 2, 6), Math.min(2 * R, h + 2 * m) * 0.7], true).translate([c[0] / 2 + Math.min(w / 2, 6) / 2, 0]))
        : K(CrossSection.square([Math.min(2 * R, w + 2 * m) * 0.7, Math.abs(c[1]) + Math.min(h / 2, 4)], true).translate([0, c[1] / 2 + Math.min(h / 2, 4) / 2]));
      plate = K(plate.add(ring).add(bar));
      holeAt = c;
    }
  } else if (opts.shape === "round") {
    let R = Math.hypot(w / 2, h / 2) + m;
    if (hole === "top") R = Math.max(R, h / 2 + m * 0.5 + 2 * hr + 2 * wall);
    if (hole === "left") R = Math.max(R, w / 2 + m * 0.5 + 2 * hr + 2 * wall);
    plate = K(CrossSection.circle(R, 96));
    if (hole === "top") holeAt = [0, R - wall - hr];
    if (hole === "left") holeAt = [-(R - wall - hr), 0];
  } else { // rounded rectangle or tag, the hole in an extra strip on that side
    const extra = hole === "none" ? 0 : 2 * hr + wall;
    let x0 = -w / 2 - m, x1 = w / 2 + m, y0 = -h / 2 - m, y1 = h / 2 + m;
    if (hole === "left") x0 -= extra;
    if (hole === "top") y1 += extra;
    // the strip must be wide enough around the hole
    const need = 2 * hr + 2 * wall;
    if (hole === "left" && y1 - y0 < need) { y0 = -need / 2; y1 = need / 2; }
    if (hole === "top" && x1 - x0 < need) { x0 = -need / 2; x1 = need / 2; }
    const W = x1 - x0, H = y1 - y0;
    if (opts.shape === "tag") {
      const c = Math.min(W, H) * 0.32; // cut corners on the hole side, like a luggage tag
      const pts = hole === "top"
        ? [[x0, y0], [x1, y0], [x1, y1 - c], [x1 - c, y1], [x0 + c, y1], [x0, y1 - c]]
        : [[x0 + c, y0], [x1, y0], [x1, y1], [x0 + c, y1], [x0, y1 - c], [x0, y0 + c]];
      const raw = K(new CrossSection([pts], "NonZero"));
      plate = K(K(raw.offset(-1.2, "Round", 2, 24)).offset(1.2, "Round", 2, 24)); // soft corners
    } else {
      const r = Math.min(4, H / 2 - 0.01, W / 2 - 0.01);
      plate = K(K(CrossSection.square([W - 2 * r, H - 2 * r], true)).offset(r, "Round", 2, 32).translate([(x0 + x1) / 2, (y0 + y1) / 2]));
    }
    if (hole === "left") holeAt = [x0 + wall + hr, (y0 + y1) / 2];
    if (hole === "top") holeAt = [(x0 + x1) / 2, y1 - wall - hr];
  }
  if (holeAt) plate = K(plate.subtract(K(CrossSection.circle(hr, 48).translate(holeAt))));

  const platePieces = count(plate); // more than 1: the border does not join everything
  const base = plate.extrude(T);
  let letters, out;
  if (opts.mode === "engrave") {
    const l0 = text2d.extrude(depth + 1); letters = l0.translate([0, 0, T - depth]); l0.delete();
    out = base.subtract(letters);
  } else {
    // raised letters start 0.2 mm inside the plate so they join; the two-colour file starts on the surface
    const l0 = text2d.extrude(depth + 0.2); const l1 = l0.translate([0, 0, T - 0.2]); l0.delete();
    out = base.add(l1); l1.delete();
    const l2 = text2d.extrude(depth); letters = l2.translate([0, 0, T]); l2.delete();
  }
  // does the text stick out past the plate? (only possible with a small border and the round shape cut)
  const outside2d = text2d.subtract(plate), outsideArea = outside2d.area(); outside2d.delete();
  const b = out.boundingBox();
  const res = {
    out, plate: base, letters,
    width: w, textHeight: h, holeAt, wall, platePieces, outsideArea,
    volume: out.volume(), parts: count(out),
    size: [0, 1, 2].map((k) => b.max[k] - b.min[k]),
  };
  for (const c of keep) c.delete();
  return res;
}

export function trisToSTL(tris, head = "Keychain made with the free keychain maker by Dortus, dortus.com/tools/keychain") {
  const n = tris.length / 9, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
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
