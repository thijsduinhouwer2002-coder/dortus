// Click Joints web: cut a model in two and give it a ball joint, fully in the browser (and in Node for the test).
// Geometry by manifold-3d (WASM). Joint sizes follow Click Joints Pro (maat.py) and the MakerWorld generator:
// socket opening 0.85 x ball radius, neck from the swing (20/25/30 degrees, +0.5 margin), funnel 3 degrees wider,
// Auto ball = 0.6 x the narrowest width of the cut, rounded to 0.5 mm.
// Swing room: the socket side is cut back as a cone, so the ball side can tilt up to the swing in every direction
// without touching it. The cut sits far enough from the ball centre that the cone stays above the lip (the ball stays held).

export const DEFAULTS = { clearance: 0.2, swing: 30, segments: 96 };

const OPENING = 0.85;
const MARGE_STAND = 0.5;
const MARGE_HOEK = 3.0;
const DEG = Math.PI / 180;

// All sizes of one ball joint, from ball diameter d, clearance s and swing t (degrees).
export function sizes(d, s, t) {
  const r = d / 2, rk = r + s, op = OPENING * r;
  const lip = Math.sqrt(Math.max(rk * rk - op * op, 0));
  const a = Math.atan2(lip, op) / DEG;
  const neck = rk * Math.cos((t + MARGE_STAND + a) * DEG);
  const limit = Math.acos(Math.min(neck / rk, 1)) / DEG - a;
  // the cut above the ball centre: the swing cone (slope = swing) must pass the lip edge with 0.25 r to spare
  const top = lip * Math.cos(t * DEG) + op * Math.sin(t * DEG) + 0.25 * r;
  return { r, rk, op, lip, neck, limit, funnel: limit + MARGE_HOEK, top, wall: Math.max(1.6, 0.3 * r) };
}

// Rotation that turns direction key into +Z (the ball side), and back.
const DIRS = {
  "+Z": [1, 0, 0, 0, 1, 0, 0, 0, 1],
  "-Z": [1, 0, 0, 0, -1, 0, 0, 0, -1],
  "+X": [0, 0, -1, 0, 1, 0, 1, 0, 0],
  "-X": [0, 0, 1, 0, 1, 0, -1, 0, 0],
  "+Y": [1, 0, 0, 0, 0, -1, 0, 1, 0],
  "-Y": [1, 0, 0, 0, 0, 1, 0, -1, 0],
};
// manifold transform takes a 4x4 column-major matrix
const mat = (R) => [R[0], R[3], R[6], 0, R[1], R[4], R[7], 0, R[2], R[5], R[8], 0, 0, 0, 0, 1];
const inv = (R) => [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
export const rotTo = (key) => DIRS[key] || DIRS["+Z"];
export function apply(R, p) {
  return [R[0] * p[0] + R[1] * p[1] + R[2] * p[2], R[3] * p[0] + R[4] * p[1] + R[5] * p[2], R[6] * p[0] + R[7] * p[1] + R[8] * p[2]];
}

// Largest circle that fits inside the island: shrink the cross-section until it is gone.
function inscribed(cs) {
  let lo = 0, hi = 0;
  const b = cs.bounds();
  hi = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) / 2 + 0.01;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const o = cs.offset(-mid, "Round");
    if (o.isEmpty() || o.area() < 1e-6) hi = mid; else lo = mid;
  }
  const o = cs.offset(-lo * 0.98, "Round");
  const ob = o.bounds();
  return { radius: lo, centre: [(ob.min[0] + ob.max[0]) / 2, (ob.min[1] + ob.max[1]) / 2] };
}

// Where the joint goes on a cut at height h (in the turned frame): the island nearest the hint point
// (or the biggest one), its centre and its narrowest width.
export function spot(model, h, hint) {
  const cs = model.slice(h);
  if (cs.isEmpty()) return null;
  const islands = cs.decompose().filter((c) => c.area() > 1);
  if (!islands.length) return null;
  let best = islands[0];
  if (hint) {
    let bd = Infinity;
    for (const c of islands) {
      const b = c.bounds();
      const dx = Math.max(b.min[0] - hint[0], 0, hint[0] - b.max[0]), dy = Math.max(b.min[1] - hint[1], 0, hint[1] - b.max[1]);
      const dd = Math.hypot(dx, dy) - c.area() * 1e-9;
      if (dd < bd) { bd = dd; best = c; }
    }
  } else for (const c of islands) if (c.area() > best.area()) best = c;
  const ins = inscribed(best);
  const bb = best.bounds();
  const reach = Math.max(...[[bb.min[0], bb.min[1]], [bb.max[0], bb.min[1]], [bb.min[0], bb.max[1]], [bb.max[0], bb.max[1]]]
    .map(([x, y]) => Math.hypot(x - ins.centre[0], y - ins.centre[1])));
  return { centre: ins.centre, width: 2 * ins.radius, islands: islands.length, reach };
}

export const autoDiameter = (width) => Math.max(3, Math.min(30, Math.floor((0.6 * width) / 0.5) * 0.5));

// Cut the model at height h (along the chosen direction) and add a ball joint.
// opts: { dir: "+Z", height (mm along dir), hint: [x,y,z] world point or null, diameter (0 = Auto), clearance, swing }
export function makeJoint(wasm, model, opts) {
  const { Manifold } = wasm;
  const o = { ...DEFAULTS, ...opts };
  const R = rotTo(o.dir);
  const m = model.transform(mat(R));
  const bb = m.boundingBox();
  const h = o.height;
  if (!(h > bb.min[2] + 0.5 && h < bb.max[2] - 0.5)) throw new Error("The cut is outside the model. Pick a spot on the model.");
  const hint = o.hint ? apply(R, o.hint) : null;
  const sp = spot(m, h, hint);
  if (!sp) throw new Error("Nothing to cut at this height. Pick a spot on the model.");
  const d = o.diameter > 0 ? o.diameter : autoDiameter(sp.width);
  const z = sizes(d, o.clearance, o.swing);
  const cz = h - z.top;
  const [cx, cy] = sp.centre;
  const seg = o.segments;
  const notes = [];
  // wall around the socket: narrowest half-width minus the cavity
  const wall = sp.width / 2 - z.rk;
  if (wall < 0.8) throw new Error(`Too thin here for a ${d.toFixed(1)} mm ball (wall ${Math.max(wall, 0).toFixed(1)} mm). Try a thicker spot or a smaller ball.`);
  if (wall < z.wall) notes.push(`Thin wall around the socket: ${wall.toFixed(1)} mm.`);
  if (cz - z.rk < bb.min[2] + 0.8) throw new Error("Too close to the end of the model for the socket. Move the cut up.");
  if (sp.reach > 2.5 * (sp.width / 2)) notes.push("This cut is much wider than the joint, so the socket side is cut back a lot to make room to tilt. A narrower spot works better.");
  if (sp.islands > 1) notes.push(`The cut goes through ${sp.islands} separate pieces; the joint is on the one you picked, the others are cut flat.`);

  const below = m.trimByPlane([0, 0, -1], -h); // z < h
  const above = m.trimByPlane([0, 0, 1], h);   // z > h
  // part A (ball side, above the cut): ball + neck
  const ball = Manifold.sphere(z.r, seg).translate([cx, cy, cz]);
  const neck = Manifold.cylinder(h - cz + 0.6, z.neck, z.neck, seg).translate([cx, cy, cz]);
  let a = above.add(neck).add(ball);
  // part B (socket side, below the cut): cavity + funnel
  const cav = Manifold.sphere(z.rk, seg).translate([cx, cy, cz]);
  const tf = Math.tan(z.funnel * DEG);
  const fh = h - cz + 0.6;
  const funnel = Manifold.cylinder(fh, Math.max(z.op - z.lip * tf, 0.05), z.op + (fh - z.lip) * tf, seg).translate([cx, cy, cz]);
  let b = below.subtract(cav.add(funnel));
  // swing room: keep the socket side under every plane that the ball side's cut face reaches when it tilts up to
  // the swing (+1 degree) around the ball centre, with the clearance as gap. That is a cone with a flat top.
  const ts = (o.swing + 1) * DEG, T = z.top - o.clearance;
  const r0 = T * Math.tan(ts / 2);
  const isl = sp.reach + 1; // only around the joint's own piece
  const deep = isl * Math.tan(ts) + 1;
  const cone = Manifold.cylinder(deep + 1, r0 + (deep + 1) / Math.tan(ts), r0, seg).translate([cx, cy, cz + T - deep - 1]);
  const room = Manifold.cylinder(deep + 2, isl, isl, seg).translate([cx, cy, cz + T - deep - 1]).subtract(cone);
  b = b.subtract(room);
  const back = mat(inv(R));
  // fold away sliver edges from the cone cut (thinner than 0.01 mm), so the STL stays closed after float rounding
  a = a.transform(back).simplify(0.01); b = b.transform(back).simplify(0.01);
  const centre = apply(inv(R), [cx, cy, cz]);
  return {
    ballPart: a, socketPart: b, diameter: d, clearance: o.clearance, swing: o.swing, sizes: z,
    centre, width: sp.width, notes, height: h,
  };
}

// Height range of the model along a direction, and the height of a world point.
export function range(model, dir) {
  const bb = model.transform(mat(rotTo(dir))).boundingBox();
  return [bb.min[2], bb.max[2]];
}
export const heightOf = (dir, p) => apply(rotTo(dir), p)[2];

// ---------- STL in and out (same as the split tool) ----------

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

export function toManifold(wasm, tris, scale = 1) {
  const { Manifold, Mesh } = wasm;
  const w = weld(tris);
  if (scale !== 1) for (let i = 0; i < w.verts.length; i++) w.verts[i] *= scale;
  const mesh = new Mesh({ numProp: 3, vertProperties: w.verts, triVerts: w.tris });
  mesh.merge();
  const m = new Manifold(mesh);
  const st = m.status();
  if (st !== "NoError" && st !== 0 && !(st && st.value === 0)) {
    throw new Error("The model is not watertight (it has holes or loose edges), so it cannot be cut cleanly. " +
      "Close it first in your 3D tool or slicer (repair mesh).");
  }
  if (m.isEmpty()) throw new Error("The model has no volume.");
  // fold away sliver triangles (thinner than 0.01 mm): they make edges that slicers see as not closed
  return m.simplify(0.01);
}

export function meshToSTL(m) {
  const mesh = m.getMesh();
  const np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts;
  const f = Math.fround;
  // skip zero-area triangles (cuts that graze an edge leave flat pairs of them; slicers count those as open edges)
  const keep = [];
  for (let t = 0; t < tv.length / 3; t++) {
    const p = [0, 1, 2].map((k) => [f(vp[tv[t * 3 + k] * np]), f(vp[tv[t * 3 + k] * np + 1]), f(vp[tv[t * 3 + k] * np + 2])]);
    const u = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const v = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
    const l = Math.hypot(nx, ny, nz);
    if (l > 2e-9) keep.push([p, nx / l, ny / l, nz / l]);
  }
  const n = keep.length;
  const buf = new ArrayBuffer(84 + 50 * n);
  const dv = new DataView(buf);
  const head = "Click Joints web, units mm";
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, n, true);
  keep.forEach(([p, nx, ny, nz], t) => {
    const o = 84 + t * 50;
    dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true);
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) dv.setFloat32(o + 12 + k * 12 + c * 4, p[k][c], true);
  });
  return buf;
}

// ---------- helpers ----------

