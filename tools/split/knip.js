// Click Cuts web: split a model into parts that fit a printer bed, with pin holes on every cut face.
// Runs fully in the browser (and in Node for the test). Geometry by manifold-3d (WASM).
// Defaults follow Click Cuts for Blender: 2 mm margin, 5 mm pins, 0.20 mm clearance, 12 mm pin,
// holes half the pin length plus 0.3 mm deep, 1.2 mm wall, a D-pin where only one pin fits.

// Source for every bed size: the printer profiles of OrcaSlicer, the same list as Click Cuts (printers.py).
export const PRINTERS = [
  ["A1MINI", "Bambu Lab A1 mini", [180, 180, 180]],
  ["A1", "Bambu Lab A1", [256, 256, 256]],
  ["X1P1", "Bambu Lab X1 / P1 series", [256, 256, 250]],
  ["H2D", "Bambu Lab H2D", [350, 320, 325]],
  ["MK4", "Prusa MK4", [250, 210, 220]],
  ["COREONE", "Prusa Core One", [250, 220, 270]],
  ["MINI", "Prusa MINI", [180, 180, 180]],
  ["ENDER3", "Creality Ender 3 / Ender 3 V3 SE", [220, 220, 250]],
  ["K1", "Creality K1", [220, 220, 250]],
];

export const DEFAULTS = {
  margin: 2.0, pinD: 5.0, clearance: 0.2, pinLength: 12.0, wall: 1.2, maxPins: 4, maxParts: 200,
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

// Weld the triangle soup into shared vertices (STL stores every corner separately).
export function weld(tris) {
  const map = new Map();
  const verts = [];
  const idx = new Uint32Array(tris.length / 3);
  for (let i = 0; i < tris.length; i += 3) {
    const key = tris[i] + "," + tris[i + 1] + "," + tris[i + 2];
    let v = map.get(key);
    if (v === undefined) {
      v = verts.length / 3;
      map.set(key, v);
      verts.push(tris[i], tris[i + 1], tris[i + 2]);
    }
    idx[i / 3] = v;
  }
  // drop triangles with two equal corners, and double-sided flat pairs (a triangle and its mirror twin):
  // they hold no volume and make edges with four faces
  const seen = new Map();
  const tri = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    if (a === b || b === c || a === c) continue;
    const key = [a, b, c].sort((p, q) => p - q).join(",");
    (seen.get(key) || seen.set(key, []).get(key)).push(tri.length);
    tri.push([a, b, c]);
  }
  const drop = new Set();
  for (const list of seen.values()) if (list.length === 2) { drop.add(list[0]); drop.add(list[1]); }
  const keep = [];
  tri.forEach((t, i) => { if (!drop.has(i)) keep.push(...t); });
  return { verts: new Float32Array(verts), tris: new Uint32Array(keep) };
}

const isOk = (st) => st === "NoError" || st === 0 || (st && st.value === 0);

function build(wasm, verts, tris, scale) {
  const v = Float32Array.from(verts);
  if (scale !== 1) for (let i = 0; i < v.length; i++) v[i] *= scale;
  const mesh = new wasm.Mesh({ numProp: 3, vertProperties: v, triVerts: Uint32Array.from(tris) });
  mesh.merge();
  let m;
  try { m = new wasm.Manifold(mesh); } catch (e) { return null; } // manifold-3d throws "Not manifold" on an open model
  return isOk(m.status()) && !m.isEmpty() ? m : null;
}

// Bodies that were modelled separately and stick into each other become one solid, so they get cut and pinned together.
function joinBodies(wasm, m) {
  const bodies = m.decompose();
  if (bodies.length < 2 || bodies.length > 500 || bodies.some((b) => b.volume() <= 0)) return m;
  return wasm.Manifold.union(bodies);
}

export const REFUSED = "We could not close this model safely: it has holes or loose edges that are too big or too tangled to fix here. " +
  "Repair it first, for example with the repair option in your slicer, Windows 3D Builder or the 3D Print Toolbox in Blender (Make Manifold), then load it again.";

// Make a model from STL triangles. A model that is not closed gets a repair first (see repairSoup).
// Returns the Manifold with .repair = {gaps, loose} when something was fixed; throws REFUSED when it cannot be fixed.
export function toManifold(wasm, tris, scale = 1) {
  const w = weld(tris);
  let m = build(wasm, w.verts, w.tris, scale);
  let repair = null;
  if (!m) {
    const r = repairSoup(tris);
    if (r) {
      m = build(wasm, r.verts, r.tris, scale);
      if (!m) m = fromPieces(wasm, r, scale);
      if (m) repair = { gaps: r.gaps, loose: r.loose + (m.dropped || 0) };
    }
    if (!m) { const e = new Error(REFUSED); e.refused = true; throw e; }
  }
  m = joinBodies(wasm, m);
  if (m.isEmpty()) throw new Error("The model has no volume.");
  // fold away sliver triangles (thinner than 0.01 mm): they make edges that slicers see as not closed
  const out = m.simplify(0.01);
  out.repair = repair;
  return out;
}

// ---------- repair of open models ----------
// 1. corners closer than 0.01 mm become one point; 2. flat, double and loose triangles go;
// 3. every open edge loop gets closed with a fan of triangles. Returns null when that is not safe.
export function repairSoup(tris, tol = 0.01) {
  const nIn = tris.length / 9;
  // 1. weld with a tolerance (grid of tol, looking in the neighbour cells too)
  const cells = new Map(), verts = [];
  const vid = new Uint32Array(tris.length / 3);
  const key = (a, b, c) => a + "," + b + "," + c;
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i], y = tris[i + 1], z = tris[i + 2];
    const cx = Math.round(x / tol), cy = Math.round(y / tol), cz = Math.round(z / tol);
    let found = -1;
    for (let dx = -1; dx <= 1 && found < 0; dx++) for (let dy = -1; dy <= 1 && found < 0; dy++) for (let dz = -1; dz <= 1 && found < 0; dz++) {
      const list = cells.get(key(cx + dx, cy + dy, cz + dz));
      if (list) for (const v of list) {
        if (Math.abs(verts[v * 3] - x) <= tol && Math.abs(verts[v * 3 + 1] - y) <= tol && Math.abs(verts[v * 3 + 2] - z) <= tol) { found = v; break; }
      }
    }
    if (found < 0) {
      found = verts.length / 3;
      verts.push(x, y, z);
      const k = key(cx, cy, cz);
      (cells.get(k) || cells.set(k, []).get(k)).push(found);
    }
    vid[i / 3] = found;
  }
  // 2a. flat triangles (two equal corners or no area) and doubles; a triangle with its mirror twin holds no volume
  const P = (v) => [verts[v * 3], verts[v * 3 + 1], verts[v * 3 + 2]];
  const area2 = (a, b, c) => {
    const p = P(a), q = P(b), r = P(c);
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], w = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    return Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]);
  };
  const groups = new Map();
  for (let t = 0; t < vid.length; t += 3) {
    const a = vid[t], b = vid[t + 1], c = vid[t + 2];
    if (a === b || b === c || a === c || area2(a, b, c) < 1e-10) continue;
    const s = [a, b, c].sort((p, q) => p - q);
    const k = s.join(",");
    // orientation: is (a,b,c) an even turn of the sorted order?
    const even = (a === s[0] && b === s[1]) || (b === s[0] && c === s[1]) || (c === s[0] && a === s[1]);
    const g = groups.get(k) || groups.set(k, { tri: [a, b, c], plus: 0, minus: 0, triMinus: null }).get(k);
    if (even) { g.plus++; g.tri = [a, b, c]; } else { g.minus++; g.triMinus = [a, b, c]; }
  }
  let faces = [];
  for (const g of groups.values()) {
    if (g.plus > g.minus) faces.push(g.plus ? g.tri : g.triMinus);
    else if (g.minus > g.plus) faces.push(g.triMinus);
  }
  // 2b. peel off loose triangles and fins: a triangle with two or three open edges, or hanging on an edge with 3+ faces
  const ek = (a, b) => (a < b ? a + "," + b : b + "," + a);
  let loose = 0;
  for (let round = 0; round < 50; round++) {
    const cnt = new Map();
    for (const f of faces) for (let k = 0; k < 3; k++) { const e = ek(f[k], f[(k + 1) % 3]); cnt.set(e, (cnt.get(e) || 0) + 1); }
    const keep = [];
    for (const f of faces) {
      let open = 0, crowded = 0;
      for (let k = 0; k < 3; k++) { const c = cnt.get(ek(f[k], f[(k + 1) % 3])); if (c === 1) open++; else if (c > 2) crowded++; }
      if (open >= 2 || (open >= 1 && crowded >= 1)) loose++; else keep.push(f);
    }
    if (keep.length === faces.length) break;
    faces = keep;
    if (loose > Math.max(20, nIn * 0.05)) return null; // eating away a large part of the model: not a small repair
  }
  if (faces.length < 4) return null;
  // 3. close every open loop. An open half-edge a->b has no twin b->a; the fill must hold b->a.
  const half = new Set();
  for (const f of faces) for (let k = 0; k < 3; k++) half.add(f[k] + ">" + f[(k + 1) % 3]);
  const next = new Map();
  for (const f of faces) for (let k = 0; k < 3; k++) {
    const a = f[k], b = f[(k + 1) % 3];
    if (half.has(b + ">" + a)) continue;
    if (next.has(a)) return null; // two open edges leave the same corner: a pinched hole, not safe to guess
    next.set(a, b);
  }
  let surface = 0;
  for (const f of faces) surface += area2(f[0], f[1], f[2]) / 2;
  let filled = 0;
  let gaps = 0;
  const done = new Set();
  for (const startV of next.keys()) {
    if (done.has(startV)) continue;
    const loop = [startV];
    done.add(startV);
    let v = next.get(startV);
    while (v !== startV) {
      if (v === undefined || done.has(v) || loop.length > 2000) return null;
      loop.push(v); done.add(v); v = next.get(v);
    }
    if (loop.length === 3) faces.push([loop[0], loop[2], loop[1]]);
    else {
      const c = [0, 0, 0];
      for (const u of loop) { const p = P(u); c[0] += p[0] / loop.length; c[1] += p[1] / loop.length; c[2] += p[2] / loop.length; }
      const ci = verts.length / 3;
      verts.push(...c);
      for (let i = 0; i < loop.length; i++) {
        faces.push([loop[(i + 1) % loop.length], loop[i], ci]);
        filled += area2(loop[(i + 1) % loop.length], loop[i], ci) / 2;
      }
    }
    if (loop.length === 3) filled += area2(loop[0], loop[1], loop[2]) / 2;
    gaps++;
  }
  // the new patches may be at most 5% of the surface: more would invent a big piece of model that was never there
  if (filled > 0.05 * surface) return null;
  return { verts, tris: faces.flat(), gaps, loose };
}

// Last try: build every connected piece on its own and keep the closed ones (loose bits with no volume go).
function fromPieces(wasm, r, scale) {
  const nf = r.tris.length / 3;
  const parent = Int32Array.from({ length: nf }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const byV = new Map();
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) {
    const v = r.tris[f * 3 + k];
    if (byV.has(v)) parent[find(f)] = find(byV.get(v)); else byV.set(v, f);
  }
  const pieces = new Map();
  for (let f = 0; f < nf; f++) { const p = find(f); (pieces.get(p) || pieces.set(p, []).get(p)).push(f); }
  const good = [];
  let droppedFaces = 0, dropped = 0;
  for (const fs of pieces.values()) {
    const t = [];
    for (const f of fs) t.push(r.tris[f * 3], r.tris[f * 3 + 1], r.tris[f * 3 + 2]);
    const m = build(wasm, r.verts, t, scale);
    if (m && m.volume() > 0) good.push(m); else { dropped++; droppedFaces += fs.length; }
  }
  if (!good.length || droppedFaces > Math.max(20, nf * 0.05)) return null;
  const m = good.length === 1 ? good[0] : wasm.Manifold.union(good);
  m.dropped = dropped;
  return m;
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

// Hole tool (in the Z frame) for one pin spot at height t: round, or D-shaped when single.
function holeTool(wasm, spot, t, d, o) {
  const { Manifold, CrossSection } = wasm;
  const rh = d / 2 + o.clearance;
  const depth = o.pinLength / 2 + 0.3;
  const prof = spot.single ? dProfile(CrossSection, rh, D_FLAT * d + o.clearance) : CrossSection.circle(rh, 40);
  return Manifold.extrude(prof, 2 * depth).translate([spot.u, spot.v, t - depth]);
}

function pinSolid(wasm, d, single, o) {
  const { Manifold, CrossSection } = wasm;
  const prof = single ? dProfile(CrossSection, d / 2, D_FLAT * d) : CrossSection.circle(d / 2, 40);
  return Manifold.extrude(prof, o.pinLength);
}

// Cut one piece (already in the Z frame) at height t, with pin holes. Returns {lo, hi, pins}.
function cutWithPins(wasm, m, t, o, note) {
  const { Manifold, CrossSection } = wasm;
  const depth = o.pinLength / 2 + 0.3;
  const face = m.slice(t);
  const islands = face.decompose();
  const tools = [];
  const pins = [];
  for (const isl of islands) {
    const area = isl.area();
    let placed = false;
    // try the default pin, then smaller pins down to 3 mm (as Click Cuts does on small faces)
    for (const d of [o.pinD, 4, 3].filter((x, i, a) => x <= o.pinD && a.indexOf(x) === i)) {
      const inset = d / 2 + o.clearance + o.wall;
      const ends = [-1, -0.66, -0.33, 0.33, 0.66, 1].map((f) => m.slice(t + f * (depth - 0.05)));
      let room = CrossSection.intersection([isl, ...ends]).offset(-inset, "Round");
      if (room.isEmpty()) continue;
      const spots = pinSpots(room, area, { ...o, pinD: d });
      if (!spots.length) continue;
      const single = spots.length === 1;
      for (const s of spots) {
        s.single = single;
        tools.push(holeTool(wasm, s, t, d, o));
        pins.push({ d, single, u: s.u, v: s.v, t });
      }
      placed = true;
      break;
    }
    if (!placed && area > 1) note.push("A small cut face got no pin (too thin for a 3 mm pin). Glue it flat.");
  }
  let cut = m;
  if (tools.length) cut = Manifold.difference(m, Manifold.union(tools));
  const [hi, lo] = cut.splitByPlane([0, 0, 1], t);
  return { lo, hi, pins };
}

// Lay a part on the bed: turn it 90 degrees where needed so it fits, then put it on the bed centre.
function layOnBed(m, bedFull, use, margin) {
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

// ---------- main ----------

export async function splitModel(wasm, model, bedFull, opts = {}, progress = () => {}) {
  const o = { ...DEFAULTS, ...opts };
  const use = usable(bedFull, o.margin);
  const note = [];
  const done = [];
  const pins = [];
  let todo = [model];
  let cuts = 0;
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
    const r = cutWithPins(wasm, zm, t, o, note);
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
  const joins = [...links].map(([k, n]) => { const [a, b] = k.split("-").map((x) => newNo.get(+x)); return { a: Math.min(a, b), b: Math.max(a, b), pins: n }; })
    .sort((x, y) => x.a - y.a || x.b - y.b);
  const parts = order.map((i) => ({ original: done[i], onBed: layOnBed(done[i], bedFull, use, o.margin) }));
  // pins grouped by size and shape, laid in a row on the bed
  const groups = {};
  for (const p of pins) {
    const k = `${p.d}-${p.single ? "D" : "R"}`;
    (groups[k] = groups[k] || { d: p.d, single: p.single, n: 0 }).n++;
  }
  const pinFiles = Object.values(groups).map((g) => {
    const one = pinSolid(wasm, g.d, g.single, o);
    const row = [];
    for (let i = 0; i < g.n; i++) row.push(one.translate([o.margin + g.d / 2 + (i % 20) * (g.d + 3), o.margin + g.d / 2 + Math.floor(i / 20) * (g.d + 3), 0]));
    const name = `${g.single ? "dpins" : "pins"}_${g.d}mm_x${g.n}.stl`;
    return { name, solid: wasm.Manifold.union(row), count: g.n, d: g.d, single: g.single };
  });
  return { parts, joins, pinFiles, pinCount: pins.length, holes: pins.map((p) => ({ at: p.at, axis: p.axis, d: p.d, single: p.single })), notes: [...new Set(note)], usable: use };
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
