// Click Cuts web: split a model into parts that fit a printer bed, with pin holes on every cut face.
// Runs fully in the browser (and in Node for the test). Geometry by manifold-3d (WASM).
// Defaults follow Click Cuts for Blender: 2 mm margin, 5 mm pins, 0.20 mm clearance, 12 mm pin,
// holes half the pin length plus 0.3 mm deep, 1.2 mm wall, a D-pin where only one pin fits.

// Source for every bed size: the printer profiles of OrcaSlicer (and Bambu Studio for Bambu Lab),
// printable_area and printable_height, the same list as Click Cuts (printers.py). Checked 8 Dec 2026.
// O = https://github.com/SoftFever/OrcaSlicer/tree/main/resources/profiles
// B = https://github.com/bambulab/BambuStudio/tree/master/resources/profiles/BBL/machine
// X1 / P1: Bambu sells them as 256 x 256 x 256 mm (https://us.store.bambulab.com/products/x1-carbon, /p1s), but their profiles (in O and B) set no own height,
// so they take printable_height 250 from fdm_machine_common.json. The slicer stops at 250, so do we.
// The A1 profile sets printable_height 256 itself.
export const PRINTERS = [
  ["A1MINI", "Bambu Lab A1 mini", [180, 180, 180]],         // O+B: BBL/machine/Bambu Lab A1 mini 0.4 nozzle.json
  ["A1", "Bambu Lab A1", [256, 256, 256]],                  // O+B: BBL/machine/Bambu Lab A1 0.4 nozzle.json
  ["X1P1", "Bambu Lab X1 / P1 series", [256, 256, 250]],    // O+B: BBL/machine/fdm_bbl_3dp_001_common.json + fdm_machine_common.json
  ["H2D", "Bambu Lab H2D", [350, 320, 325]],                // O: BBL/machine/Bambu Lab H2D 0.4 nozzle.json + fdm_bbl_3dp_002_common.json (height 325, both nozzles together)
  ["MK4", "Prusa MK4", [250, 210, 220]],                    // O: Prusa/machine/Prusa MK4 0.4 nozzle.json
  ["COREONE", "Prusa Core One", [250, 220, 270]],           // O: Prusa/machine/Prusa CORE One HF 0.4 nozzle.json
  ["MINI", "Prusa MINI", [180, 180, 180]],                  // O: Prusa/machine/Prusa MINI 0.4 nozzle.json
  ["ENDER3", "Creality Ender 3 / Ender 3 V3 SE", [220, 220, 250]], // O: Creality/machine/Creality Ender-3 V3 SE 0.4 nozzle.json
  ["K1", "Creality K1", [220, 220, 250]],                   // O: Creality/machine/Creality K1 (0.4 nozzle).json
  // Below: build volume from the maker's own product page, read 31 Dec 2026. Not in Click Cuts yet, see settings() in app.js.
  ["P2S", "Bambu Lab P2S", [256, 256, 256]],                // us.store.bambulab.com/products/p2s
  ["H2S", "Bambu Lab H2S", [340, 320, 340]],                // us.store.bambulab.com/products/h2s
  ["H2C", "Bambu Lab H2C", [300, 320, 325]],                // us.store.bambulab.com/products/h2c (area both nozzles reach)
  ["XL", "Prusa XL", [360, 360, 360]],                      // prusa3d.com, Original Prusa XL
  ["K2PLUS", "Creality K2 Plus", [350, 350, 350]],          // creality.com/products/creality-k2-plus-cfs-combo
  ["HI", "Creality Hi", [260, 260, 300]],                   // creality.com/products/creality-hi-combo
  ["CC", "Elegoo Centauri Carbon", [256, 256, 256]],        // elegoo.com/products/centauri-carbon
  ["N4PRO", "Elegoo Neptune 4 Pro", [225, 225, 265]],       // us.elegoo.com/products/elegoo-neptune-4-pro-fdm-3d-printer
  ["KOBRAS1", "Anycubic Kobra S1", [250, 250, 250]],        // store.anycubic.com/products/kobra-s1-combo
  ["Q2", "Qidi Q2", [270, 270, 256]],                       // qidi3d.com/products/qidi-q2
  ["PLUS4", "Qidi Plus 4", [305, 305, 280]],                // qidi3d.com/products/plus4-3d-printer
  ["U1", "Snapmaker U1", [270, 270, 270]],                  // snapmaker.com/snapmaker-u1
  ["SV08", "Sovol SV08", [350, 350, 345]],                  // sovol3d.com/products/sovol-sv08-3d-printer
];

export const DEFAULTS = {
  margin: 2.0, pinD: 5.0, clearance: 0.2, pinLength: 12.0, wall: 1.2, maxPins: 4, maxParts: 200,
  // Split Pro: holes for disc magnets instead of pins, and parts laid on their biggest flat face
  magnets: false, magD: 6.0, magH: 2.0, flat: false,
  // Split Pro: the same label (like "2-3") engraved on both cut faces of every joint
  labels: false, labelDepth: 0.6,
};

const D_FLAT = 0.35; // flat side of a D-pin: 0.35 x diameter from the axis, as in Click Cuts

// ---------- STL in and out ----------

export function parseSTL(buffer) {
  const dv = new DataView(buffer);
  let tris;
  const binary = buffer.byteLength >= 84 && 84 + 50 * dv.getUint32(80, true) === buffer.byteLength;
  if (binary) {
    const n = dv.getUint32(80, true);
    tris = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) {
      const o = 84 + i * 50 + 12;
      for (let k = 0; k < 9; k++) tris[i * 9 + k] = dv.getFloat32(o + k * 4, true);
    }
  } else {
    const text = new TextDecoder().decode(buffer);
    const nums = [];
    const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
    let m;
    while ((m = re.exec(text))) nums.push(+m[1], +m[2], +m[3]);
    if (nums.length < 9) throw new Error("This file has no triangles. Is it an STL file?");
    tris = new Float32Array(nums.slice(0, nums.length - (nums.length % 9)));
  }
  return tris; // 9 floats per triangle
}

// Number every different triple of integers (0, 1, 2, ...): a hash table on typed arrays, because a Map with
// text keys takes many seconds on a model of a million triangles.
function tripleIds(n, get) {
  let cap = 16;
  while (cap < n * 2) cap *= 2;
  const slot = new Int32Array(cap).fill(-1), keys = new Int32Array(n * 3), k = new Int32Array(3), ids = new Uint32Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    get(i, k);
    let h = Math.imul(k[0], 73856093) ^ Math.imul(k[1], 19349663) ^ Math.imul(k[2], 83492791);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h ^= h >>> 13;
    for (h &= cap - 1; ; h = (h + 1) & (cap - 1)) {
      const s = slot[h];
      if (s < 0) { slot[h] = count; keys.set(k, count * 3); ids[i] = count++; break; }
      if (keys[s * 3] === k[0] && keys[s * 3 + 1] === k[1] && keys[s * 3 + 2] === k[2]) { ids[i] = s; break; }
    }
  }
  return { ids, count };
}

// Weld the triangle soup into shared vertices (STL stores every corner separately).
export function weld(tris) {
  const src = Float32Array.from(tris, (v) => v + 0); // + 0 turns -0 into 0
  const bits = new Int32Array(src.buffer);
  const { ids: idx, count } = tripleIds(src.length / 3, (i, k) => { k[0] = bits[i * 3]; k[1] = bits[i * 3 + 1]; k[2] = bits[i * 3 + 2]; });
  const verts = new Float32Array(count * 3);
  for (let i = 0; i < idx.length; i++) for (let j = 0; j < 3; j++) verts[idx[i] * 3 + j] = src[i * 3 + j];
  // drop triangles with two equal corners, and double-sided flat pairs (a triangle and its mirror twin):
  // they hold no volume and make edges with four faces
  const tri = new Uint32Array(idx.length);
  let n = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    if (a === b || b === c || a === c) continue;
    tri[n++] = a; tri[n++] = b; tri[n++] = c;
  }
  const same = tripleIds(n / 3, (i, k) => {
    const a = tri[i * 3], b = tri[i * 3 + 1], c = tri[i * 3 + 2], lo = Math.min(a, b, c), hi = Math.max(a, b, c);
    k[0] = lo; k[1] = a + b + c - lo - hi; k[2] = hi;
  });
  const times = new Uint32Array(same.count);
  for (const s of same.ids) times[s]++;
  let m = 0;
  for (let i = 0; i < n / 3; i++) if (times[same.ids[i]] !== 2) { tri[m++] = tri[i * 3]; tri[m++] = tri[i * 3 + 1]; tri[m++] = tri[i * 3 + 2]; }
  return { verts, tris: tri.slice(0, m) };
}

export function toManifold(wasm, tris, scale = 1) {
  const { Manifold, Mesh } = wasm;
  const w = weld(tris);
  if (scale !== 1) for (let i = 0; i < w.verts.length; i++) w.verts[i] *= scale;
  const mesh = new Mesh({ numProp: 3, vertProperties: w.verts, triVerts: w.tris });
  mesh.merge();
  let m = null;
  try { m = new Manifold(mesh); } catch (e) { m = null; } // manifold-3d throws "Not manifold" on an open model
  const st = m && m.status();
  if (!m || (st !== "NoError" && st !== 0 && !(st && st.value === 0))) {
    throw new Error("The model is not watertight (it has holes or loose edges), so it cannot be cut cleanly. " +
      "Close it first with the free repair tool, or with Click Cuts in Blender, which does this for you.");
  }
  if (m.isEmpty()) throw new Error("The model has no volume.");
  // fold away sliver triangles (thinner than 0.01 mm): they make edges that slicers see as not closed
  return m.simplify(0.01);
}

export function meshToSTL(m) {
  const mesh = m.getMesh();
  const np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts;
  const n = tv.length / 3;
  const buf = new ArrayBuffer(84 + 50 * n);
  const dv = new DataView(buf);
  const head = "Click Cuts web, units mm";
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50;
    const p = [0, 1, 2].map((k) => [vp[tv[t * 3 + k] * np], vp[tv[t * 3 + k] * np + 1], vp[tv[t * 3 + k] * np + 2]]);
    const u = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const v = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    let nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
    const l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) dv.setFloat32(o + 12 + k * 12 + c * 4, p[k][c], true);
  }
  return buf;
}

// ---------- helpers ----------

// Rotation that brings axis a to Z (cyclic, so no mirror). Mat4 is column-major.
function toZ(a) {
  if (a === 2) return null;
  // a=0: (x,y,z) -> (y,z,x): new x = y, new y = z, new z = x
  if (a === 0) return [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1];
  // a=1: (x,y,z) -> (z,x,y)
  return [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1];
}
function fromZ(a) {
  if (a === 2) return null;
  if (a === 0) return [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1];
  return [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1];
}
const tf = (m, mat) => (mat ? m.transform(mat) : m);

function bbox(m) {
  const b = m.boundingBox();
  return { min: [b.min[0], b.min[1], b.min[2]], max: [b.max[0], b.max[1], b.max[2]] };
}
const extents = (b) => [0, 1, 2].map((i) => b.max[i] - b.min[i]);

export function usable(bed, margin) {
  return [Math.max(1, bed[0] - 2 * margin), Math.max(1, bed[1] - 2 * margin), Math.max(1, bed[2] - margin)];
}

export function fits(ext, bed) {
  const a = [...ext].sort((p, q) => p - q), b = [...bed].sort((p, q) => p - q);
  return a.every((v, i) => v <= b[i] + 1e-6);
}

// Which axis to cut and in how many slabs: pair the longest side with the largest bed side, and so on.
function cutPlan(ext, bed) {
  const ax = [0, 1, 2].sort((p, q) => ext[q] - ext[p]);
  const bd = [...bed].sort((p, q) => q - p);
  let best = -1, ratio = 1;
  ax.forEach((a, i) => {
    const r = ext[a] / bd[i];
    if (r > ratio + 1e-9) { ratio = r; best = i; }
  });
  if (best < 0) return null;
  const a = ax[best];
  return { axis: a, n: Math.ceil(ext[a] / bd[best] - 1e-9) };
}

function pointInPolys(x, y, polys) {
  let inside = false;
  for (const poly of polys) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}
function distToEdges(x, y, polys) {
  let d = Infinity;
  for (const poly of polys) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const ax = poly[j][0], ay = poly[j][1], bx = poly[i][0], by = poly[i][1];
      const dx = bx - ax, dy = by - ay;
      const l2 = dx * dx + dy * dy || 1e-12;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
      d = Math.min(d, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
  }
  return d;
}

// Pin spots on one island of a cut face. `room` is the area where a pin axis may go (already inset by
// hole radius + wall, on the face and at both hole ends). Returns [{u, v}] (1 to maxPins).
function pinSpots(room, islandArea, o) {
  const polys = room.toPolygons();
  if (!polys.length) return [];
  const r = room.bounds();
  const w = r.max[0] - r.min[0], h = r.max[1] - r.min[1];
  const step = Math.max(0.25, Math.sqrt((w * h) / 1600));
  const cand = [];
  for (let x = r.min[0] + step / 2; x <= r.max[0]; x += step)
    for (let y = r.min[1] + step / 2; y <= r.max[1]; y += step)
      if (pointInPolys(x, y, polys)) cand.push([x, y, distToEdges(x, y, polys)]);
  if (!cand.length) {
    const p = polys[0][0];
    cand.push([p[0], p[1], 0]);
  }
  const d = o.pinD;
  let want = islandArea < 36 * d * d ? 1 : Math.min(o.maxPins, Math.max(2, Math.round(islandArea / (100 * d * d)) + 1));
  // magnets: always try two, one round magnet alone lets the part turn
  if (o.magnets) want = Math.max(want, 2);
  const minGap = 2 * (d / 2 + o.clearance) + o.wall + 1.0;
  // first spot: deepest point; next spots: farthest from the ones already chosen
  cand.sort((p, q) => q[2] - p[2]);
  const spots = [cand[0]];
  while (spots.length < want) {
    let best = null, bd = -1;
    for (const c of cand) {
      const dmin = Math.min(...spots.map((s) => Math.hypot(c[0] - s[0], c[1] - s[1])));
      if (dmin > bd) { bd = dmin; best = c; }
    }
    if (!best || bd < minGap) break;
    spots.push(best);
  }
  // two spots too close to each other for a second pin: keep one D-pin at the deepest point
  return spots.map((s) => ({ u: s[0], v: s[1] }));
}

function dProfile(CrossSection, r, flat, n = 40) {
  const a0 = Math.acos(Math.max(-1, Math.min(1, flat / r)));
  const pts = [];
  for (let k = 0; k <= n; k++) {
    const a = a0 + ((2 * Math.PI - 2 * a0) * k) / n;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return CrossSection.ofPolygons([pts]);
}

// Hole depth on each side of a cut: half a pin plus 0.3 mm, or one magnet plus 0.2 mm.
function holeDepth(o) { return o.magnets ? o.magH + 0.2 : o.pinLength / 2 + 0.3; }

// Hole tool (in the Z frame) for one pin spot at height t: round, or D-shaped when single.
function holeTool(wasm, spot, t, d, o) {
  const { Manifold, CrossSection } = wasm;
  const rh = d / 2 + o.clearance;
  const depth = holeDepth(o);
  const prof = spot.single && !o.magnets ? dProfile(CrossSection, rh, D_FLAT * d + o.clearance) : o.magnets ? CrossSection.circle(rh, 48) : spot.single ? dProfile(CrossSection, rh, D_FLAT * d + o.clearance) : CrossSection.circle(rh, 40);
  return Manifold.extrude(prof, 2 * depth).translate([spot.u, spot.v, t - depth]);
}

function pinSolid(wasm, d, single, o) {
  const { Manifold, CrossSection } = wasm;
  const prof = single ? dProfile(CrossSection, d / 2, D_FLAT * d) : CrossSection.circle(d / 2, 40);
  return Manifold.extrude(prof, o.pinLength);
}

// Cut one piece (already in the Z frame) at height t, with pin holes. Returns {lo, hi, pins}.
function cutWithPins(wasm, m, t, o, note, bare = { n: 0 }) {
  const { Manifold, CrossSection } = wasm;
  const depth = holeDepth(o);
  const face = m.slice(t);
  const islands = face.decompose();
  const tools = [];
  const pins = [];
  for (const isl of islands) {
    const area = isl.area();
    let placed = false, got = 0;
    // try the default pin, then smaller pins down to 3 mm (as Click Cuts does on small faces)
    const sizes = o.magnets ? [o.magD] : [o.pinD, 4, 3].filter((x, i, a) => x <= o.pinD && a.indexOf(x) === i);
    for (const d of sizes) {
      const inset = d / 2 + o.clearance + o.wall;
      const ends = [-1, -0.66, -0.33, 0.33, 0.66, 1].map((f) => m.slice(t + f * (depth - 0.05)));
      let room = CrossSection.intersection([isl, ...ends]).offset(-inset, "Round");
      if (room.isEmpty()) continue;
      const spots = pinSpots(room, area, { ...o, pinD: d });
      if (!spots.length) continue;
      const single = spots.length === 1 && !o.magnets;
      for (const s of spots) {
        s.single = single;
        tools.push(holeTool(wasm, s, t, d, o));
        pins.push({ d, single, u: s.u, v: s.v, t });
      }
      placed = true; got = spots.length;
      break;
    }
    if (placed && o.magnets && got === 1) note.push("A cut face had room for only one magnet: that joint can turn, so line it up by hand when you glue or join it.");
    if (!placed && area > 1) bare.n++;
    if (!placed && area > 1) note.push(o.magnets ? `A small cut face got no magnet hole (too thin for a ${o.magD} mm magnet). Glue it flat.` : "A small cut face got no pin (too thin for a 3 mm pin). Glue it flat.");
  }
  let cut = m;
  if (tools.length) cut = Manifold.difference(m, Manifold.union(tools));
  const [hi, lo] = cut.splitByPlane([0, 0, 1], t);
  return { lo, hi, pins };
}

// Split Pro: turn a part so its biggest flat face (after a split that is nearly always a cut face) is on
// the bed. Tries the six faces of its box, each also turned 90 degrees, and keeps the one with the most
// area touching the bed that still fits. Returns null when no turn fits.
function flatTurn(m, use) {
  let best = null, bestArea = -1;
  for (const r of [[0, 0, 0], [180, 0, 0], [90, 0, 0], [-90, 0, 0], [0, 90, 0], [0, -90, 0]]) {
    for (const z of [0, 90]) {
      const c = m.rotate(r).rotate([0, 0, z]);
      const b = bbox(c), ce = extents(b);
      if (!(ce[0] <= use[0] + 1e-6 && ce[1] <= use[1] + 1e-6 && ce[2] <= use[2] + 1e-6)) continue;
      const area = c.slice(b.min[2] + 0.05).area();
      if (area > bestArea + 1e-3) { best = c; bestArea = area; }
    }
  }
  return best;
}

// Lay a part on the bed: turn it 90 degrees where needed so it fits, then put it on the bed centre.
function layOnBed(m, bedFull, use, margin, flat = false) {
  if (flat) {
    const f = flatTurn(m, use);
    if (f) { const fb = bbox(f), fe = extents(fb); return f.translate([(bedFull[0] - fe[0]) / 2 - fb.min[0], (bedFull[1] - fe[1]) / 2 - fb.min[1], -fb.min[2]]); }
  }
  let b = bbox(m), e = extents(b);
  const rots = [
    null,
    [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1], // about X
    [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1], // about Y
    [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], // about Z
  ];
  const tryOrder = [[null], [rots[3]], [rots[1]], [rots[2]], [rots[1], rots[3]], [rots[2], rots[3]]];
  let best = m;
  for (const seq of tryOrder) {
    let c = m;
    for (const r of seq) if (r) c = c.transform(r);
    const ce = extents(bbox(c));
    if (ce[0] <= use[0] + 1e-6 && ce[1] <= use[1] + 1e-6 && ce[2] <= use[2] + 1e-6) { best = c; break; }
  }
  b = bbox(best); e = extents(b);
  return best.translate([
    (bedFull[0] - e[0]) / 2 - b.min[0],
    (bedFull[1] - e[1]) / 2 - b.min[1],
    -b.min[2],
  ]);
}

// ---------- Split Pro: labels engraved on the cut faces ----------

// Seven-segment glyphs: only digits and a dash, so no font is needed. Segments a b c d e f g.
const SEG = { "0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc", "5": "afgcd", "6": "afgedc", "7": "abc", "8": "abcdefg", "9": "abcdfg", "-": "g" };

// Rectangles [x0, y0, x1, y1] for a text of height h, centred on (0, 0).
export function labelRects(text, h) {
  const w = 0.6 * h, s = Math.max(0.8, 0.16 * h), gap = 0.3 * h;
  const seg = {
    a: [0, h - s, w, h], d: [0, 0, w, s], g: [0, h / 2 - s / 2, w, h / 2 + s / 2],
    f: [0, h / 2, s, h], b: [w - s, h / 2, w, h], e: [0, 0, s, h / 2], c: [w - s, 0, w, h / 2],
  };
  const total = text.length * w + (text.length - 1) * gap;
  const out = [];
  [...text].forEach((ch, i) => {
    const x0 = -total / 2 + i * (w + gap);
    for (const k of SEG[ch] || "") { const r = seg[k]; out.push([x0 + r[0], r[1] - h / 2, x0 + r[2], r[3] - h / 2]); }
  });
  return { rects: out, width: total, height: h };
}

function labelShape(CrossSection, text, h, u, v, mirror, turn) {
  const sq = labelRects(text, h).rects.map(([x0, y0, x1, y1]) => {
    if (turn) [x0, y0, x1, y1] = [-y1, x0, -y0, x1]; // a quarter turn: text runs along v
    if (mirror) [x0, x1] = [-x1, -x0];
    return CrossSection.square([x1 - x0, y1 - y0]).translate([u + x0, v + y0]);
  });
  return CrossSection.union(sq);
}

// Where the centre of a w x h box (plus `pad` all round) fits inside `face`: the face shifted to every
// point of a fine grid over the box, intersected. The grid step (1 mm) is smaller than the smallest hole.
function boxRoom(CrossSection, face, w, h, pad) {
  const W = w / 2 + pad, H = h / 2 + pad;
  const nx = Math.max(1, Math.ceil((2 * W) / 1.0)), ny = Math.max(1, Math.ceil((2 * H) / 1.0));
  const shifted = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) shifted.push(face.translate([-(-W + (2 * W * i) / nx), -(-H + (2 * H * j) / ny)]));
  return CrossSection.intersection(shifted);
}

// Engrave `text` on both faces of the joint between done[a] and done[b] (cut `c` = {axis, t}).
// The spot is the deepest point of the shared face, away from the edge and from pin or magnet holes
// (they show as holes in the slices). Tries 8 mm text down to 3.5 mm, straight and a quarter turned.
// The bottom part gets the text as is, the top part mirrored, so both read right seen from outside.
// Returns [newA, newB] or null when no spot is big enough.
// Where the label goes on the joint between parts ma and mb: {aLow, lo, hi, face, h, turn, spot} or null.
function labelSpot(wasm, ma, mb, c, text, o) {
  const { CrossSection } = wasm;
  const za = tf(ma, toZ(c.axis)), zb = tf(mb, toZ(c.axis));
  const ba = bbox(za), bb = bbox(zb);
  const aLow = (ba.min[2] + ba.max[2]) / 2 < (bb.min[2] + bb.max[2]) / 2;
  const lo = aLow ? za : zb, hi = aLow ? zb : za;
  const dp = o.labelDepth, t = c.t;
  const face = CrossSection.intersection([lo.slice(t - 0.1), lo.slice(t - dp - 0.1), hi.slice(t + 0.1), hi.slice(t + dp + 0.1)]);
  if (face.isEmpty()) return null;
  const wall = 0.8; // solid rim around the label
  for (const h of [8, 6, 5, 4, 3.5]) {
    const L = labelRects(text, h);
    for (const turn of [false, true]) {
      const room = turn ? boxRoom(CrossSection, face, L.height, L.width, wall) : boxRoom(CrossSection, face, L.width, L.height, wall);
      if (room.isEmpty() || room.area() < 1e-4) continue;
      const spot = pinSpots(room, 1, { ...o, pinD: 1, magnets: false, maxPins: 1 })[0];
      if (!spot) continue;
      return { aLow, lo, hi, face, h, turn, spot };
    }
  }
  return null;
}

function engraveJoint(wasm, done, a, b, c, text, o) {
  const { Manifold, CrossSection } = wasm;
  const s = labelSpot(wasm, done[a], done[b], c, text, o);
  if (!s) return null;
  const { aLow, lo, hi, h, turn, spot } = s;
  const dp = o.labelDepth, t = c.t;
  const up = Manifold.extrude(labelShape(CrossSection, text, h, spot.u, spot.v, false, turn), dp + 0.5).translate([0, 0, t - dp]);
  const down = Manifold.extrude(labelShape(CrossSection, text, h, spot.u, spot.v, true, turn), dp + 0.5).translate([0, 0, t - 0.5]);
  const nlo = Manifold.difference(lo, up), nhi = Manifold.difference(hi, down);
  const back = (m) => tf(m, fromZ(c.axis));
  return aLow ? [back(nlo), back(nhi)] : [back(nhi), back(nlo)];
}

// After a split without labels: which joints would get a label with the same pins and clearance,
// found the same way as the real engraving but without cutting anything. For each joint in r.joins:
// {text, fits, face?, rects?} with face = polygons of the lower cut face and rects = the label on it
// (both in mm, seen from outside), for a small drawing on the page.
export function planLabels(wasm, r, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  return r.joins.map((j) => {
    const text = `${j.a + 1}-${j.b + 1}`;
    if (!j.cut) return { text, fits: false };
    const s = labelSpot(wasm, r.parts[j.a].original, r.parts[j.b].original, j.cut, text, o);
    if (!s) return { text, fits: false };
    const rects = labelRects(text, s.h).rects.map(([x0, y0, x1, y1]) => {
      if (s.turn) [x0, y0, x1, y1] = [-y1, x0, -y0, x1];
      return [s.spot.u + x0, s.spot.v + y0, s.spot.u + x1, s.spot.v + y1];
    });
    // turn: the text runs along v; cut and low (lower part of the joint) place the face in the model
    return { text, fits: true, face: s.face.toPolygons(), rects, turn: s.turn, cut: j.cut, low: s.aLow ? j.a : j.b };
  });
}

// ---------- main ----------

export async function splitModel(wasm, model, bedFull, opts = {}, progress = () => {}) {
  const o = { ...DEFAULTS, ...opts };
  const use = usable(bedFull, o.margin);
  const note = [];
  const done = [];
  const pins = [];
  let todo = [model];
  let cuts = 0;
  const bare = { n: 0 }; // cut faces without a pin or magnet hole
  while (todo.length) {
    const m = todo.pop();
    const ext = extents(bbox(m));
    const plan = fits(ext, use) ? null : cutPlan(ext, use);
    if (!plan) { done.push(m); continue; }
    if (done.length + todo.length + plan.n > o.maxParts) {
      throw new Error(`Too big: this needs more than ${o.maxParts} parts. Scale the model down or pick a bigger printer.`);
    }
    const a = plan.axis;
    const zm = tf(m, toZ(a));
    const zb = bbox(zm);
    const t = zb.min[2] + (zb.max[2] - zb.min[2]) / plan.n;
    const r = cutWithPins(wasm, zm, t, o, note, bare);
    for (const p of r.pins) {
      p.at = a === 2 ? [p.u, p.v, p.t] : a === 0 ? [p.t, p.u, p.v] : [p.v, p.t, p.u];
      p.axis = a;
    }
    pins.push(...r.pins);
    cuts++;
    for (const half of [r.hi, r.lo]) {
      for (const part of tf(half, fromZ(a)).decompose()) {
        if (part.volume() > 1e-3) todo.push(part);
      }
    }
    progress(`Cut ${cuts}: ${done.length} parts ready`);
    await new Promise((res) => setTimeout(res, 0));
  }
  // order the parts from bottom to top, then left to right
  done.sort((p, q) => {
    const a = bbox(p), b = bbox(q);
    return a.min[2] - b.min[2] || a.min[0] - b.min[0] || a.min[1] - b.min[1];
  });
  // which parts a pin joins: test a speck of wall next to each pin, on both sides of the cut
  const boxes = done.map(bbox);
  const links = new Map(); // "i-j" -> pin count
  const linkCut = new Map(); // "i-j" -> {axis, t} of the cut that made that joint
  for (const p of pins) {
    const lat = [p.axis === 2 ? 1 : 0, p.axis === 0 ? 1 : 0, p.axis === 1 ? 1 : 0];
    const r = p.d / 2 + o.clearance + o.wall / 2;
    const side = [];
    for (const sgn of [-1, 1]) {
      const q = [0, 1, 2].map((k) => p.at[k] + lat[k] * r + (k === p.axis ? sgn * 2 : 0));
      const speck = wasm.Manifold.cube([0.3, 0.3, 0.3], true).translate(q);
      const hit = done.findIndex((m, i) => {
        const b = boxes[i];
        if (q.some((v, k) => v < b.min[k] - 0.2 || v > b.max[k] + 0.2)) return false;
        return wasm.Manifold.intersection(m, speck).volume() > 1e-6;
      });
      side.push(hit);
    }
    if (side[0] >= 0 && side[1] >= 0 && side[0] !== side[1]) {
      const k = Math.min(...side) + "-" + Math.max(...side);
      links.set(k, (links.get(k) || 0) + 1);
      if (!linkCut.has(k)) linkCut.set(k, { axis: p.axis, t: p.t });
    }
  }
  // number the parts so you can build in order: start at the lowest part, each next part joins one you already have
  const adj = done.map(() => new Set());
  for (const k of links.keys()) { const [a, b] = k.split("-").map(Number); adj[a].add(b); adj[b].add(a); }
  const order = [], seen = new Set();
  for (let s = 0; s < done.length; s++) {
    if (seen.has(s)) continue;
    const front = [s]; seen.add(s);
    while (front.length) {
      front.sort((a, b) => a - b);
      const c = front.shift(); order.push(c);
      for (const nb of adj[c]) if (!seen.has(nb)) { seen.add(nb); front.push(nb); }
    }
  }
  const newNo = new Map(order.map((old, i) => [old, i]));
  const joins = [...links].map(([k, n]) => { const [a, b] = k.split("-").map((x) => newNo.get(+x)); return { a: Math.min(a, b), b: Math.max(a, b), pins: n, cut: linkCut.get(k) }; })
    .sort((x, y) => x.a - y.a || x.b - y.b);
  let labelCount = 0;
  const unlabelled = []; // joints (like "3-4") whose cut face had no room for a label
  if (o.labels) {
    for (const [k, c] of linkCut) {
      const [a, b] = k.split("-").map(Number);
      const text = `${Math.min(newNo.get(a), newNo.get(b)) + 1}-${Math.max(newNo.get(a), newNo.get(b)) + 1}`;
      const res = engraveJoint(wasm, done, a, b, c, text, o);
      if (res) { done[a] = res[0]; done[b] = res[1]; labelCount++; }
      else unlabelled.push(text);
    }
  }
  const parts = order.map((i) => ({ original: done[i], onBed: layOnBed(done[i], bedFull, use, o.margin, o.flat) }));
  // pins grouped by size and shape, laid in a row on the bed
  const groups = {};
  for (const p of pins) {
    const k = `${p.d}-${p.single ? "D" : "R"}`;
    (groups[k] = groups[k] || { d: p.d, single: p.single, n: 0 }).n++;
  }
  const pinFiles = o.magnets ? [] : Object.values(groups).map((g) => {
    const one = pinSolid(wasm, g.d, g.single, o);
    const row = [];
    for (let i = 0; i < g.n; i++) row.push(one.translate([o.margin + g.d / 2 + (i % 20) * (g.d + 3), o.margin + g.d / 2 + Math.floor(i / 20) * (g.d + 3), 0]));
    const name = `${g.single ? "dpins" : "pins"}_${g.d}mm_x${g.n}.stl`;
    return { name, solid: wasm.Manifold.union(row), count: g.n, d: g.d, single: g.single };
  });
  return { parts, joins, pinFiles, pinCount: pins.length, bareFaces: bare.n, holes: pins.map((p) => ({ at: p.at, axis: p.axis, d: p.d, single: p.single })), notes: [...new Set(note)], usable: use, labelCount, unlabelled: unlabelled.sort((x, y) => parseInt(x) - parseInt(y) || parseInt(x.split("-")[1]) - parseInt(y.split("-")[1])) };
}

// ---------- tiny zip (store, no compression) ----------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(u8) {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function makeZip(files) {
  // files: [{name, data: ArrayBuffer}]
  const enc = new TextEncoder();
  const chunks = [], central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = enc.encode(f.name), data = new Uint8Array(f.data), crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const csize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: "application/zip" });
}
