// Hollow math for /tools/hollow/. Runs in the browser and in Node (the test). Triangle soup: 9 floats per triangle, mm.
// Why not Manifold's minkowskiDifference: far too slow for real models (16k triangles took 33 s in our test).
// How it works instead: a voxel grid says inside or outside, a distance transform gives every inside voxel its
// distance to the outside, and everything deeper than the wall becomes the inner shape. The model minus
// that inner shape is the hollow model (the inner shape is made with marching tetrahedra on the grid). The wall is as precise as the grid (one voxel, shown on the page).

export function extents(tris) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i++) { const k = i % 3, v = tris[i]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  return { min, max, size: min.map((v, k) => max[k] - v) };
}

// Grid size: about `budget` voxels in the box, but no finer than a sixth of the wall (finer adds nothing you can see).
// 12 million voxels is about 60 MB of memory in the browser.
export function voxelSize(size, wall, budget = 12e6) {
  const box = (size[0] + 4) * (size[1] + 4) * (size[2] + 4);
  return Math.max(Math.cbrt(box / budget), wall / 6, Math.max(...size) / 1000, 0.05);
}

// Inside or outside for every voxel center, by counting crossings along Z (winding number, so overlapping shells
// count as inside). Returns { n: [nx, ny, nz], o: origin, v: voxel size, inside: Uint8Array }.
export function voxelize(tris, v) {
  const { min, size } = extents(tris);
  const pad = 2;
  const n = size.map((s) => Math.ceil(s / v) + 2 * pad);
  const o = min.map((m) => m - pad * v);
  const cols = new Array(n[0] * n[1]);
  // a tiny odd shift so a column never runs exactly along an edge shared by two triangles
  const jx = v * 0.000137, jy = v * 0.000291;
  for (let t = 0; t < tris.length; t += 9) {
    const ax = tris[t], ay = tris[t + 1], az = tris[t + 2], bx = tris[t + 3], by = tris[t + 4], bz = tris[t + 5], cx = tris[t + 6], cy = tris[t + 7], cz = tris[t + 8];
    const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); // twice the signed area seen from above
    if (d === 0) continue;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - o[0] - jx) / v - 0.5)), i1 = Math.min(n[0] - 1, Math.floor((Math.max(ax, bx, cx) - o[0] - jx) / v - 0.5));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - o[1] - jy) / v - 0.5)), j1 = Math.min(n[1] - 1, Math.floor((Math.max(ay, by, cy) - o[1] - jy) / v - 0.5));
    const w = d > 0 ? -1 : 1; // facing up: going up you leave the solid
    for (let i = i0; i <= i1; i++) {
      const px = o[0] + (i + 0.5) * v + jx;
      for (let j = j0; j <= j1; j++) {
        const py = o[1] + (j + 0.5) * v + jy;
        const l1 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / d;
        const l2 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / d;
        const l3 = 1 - l1 - l2;
        if (l1 < 0 || l2 < 0 || l3 < 0) continue;
        const z = l1 * az + l2 * bz + l3 * cz;
        const c = i + j * n[0];
        (cols[c] ||= []).push(z, w);
      }
    }
  }
  const inside = new Uint8Array(n[0] * n[1] * n[2]);
  const nxy = n[0] * n[1];
  for (let c = 0; c < cols.length; c++) {
    const a = cols[c];
    if (!a) continue;
    const idx = [];
    for (let q = 0; q < a.length; q += 2) idx.push(q);
    idx.sort((p, q) => a[p] - a[q]);
    let wind = 0, q = 0;
    for (let k = 0; k < n[2]; k++) {
      const z = o[2] + (k + 0.5) * v;
      while (q < idx.length && a[idx[q]] < z) { wind += a[idx[q] + 1]; q++; }
      if (wind !== 0) inside[c + k * nxy] = 1;
    }
  }
  return { n, o, v, inside };
}

// 1D squared distance transform (Felzenszwalb and Huttenlocher), in place on f with stride. "Far" is BIG, not Infinity.
const BIG = 1e20;
function edt1(f, start, stride, len, d, zArr, vArr) {
  let k = 0;
  vArr[0] = 0; zArr[0] = -Infinity; zArr[1] = Infinity;
  for (let q = 1; q < len; q++) {
    const fq = f[start + q * stride];
    let s;
    while (true) {
      const p = vArr[k], fp = f[start + p * stride];
      s = ((fq + q * q) - (fp + p * p)) / (2 * q - 2 * p);
      if (s <= zArr[k] && k > 0) k--; else break;
    }
    if (s <= zArr[k]) { vArr[k] = q; zArr[k] = -Infinity; zArr[k + 1] = Infinity; continue; }
    k++; vArr[k] = q; zArr[k] = s; zArr[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < len; q++) {
    while (zArr[k + 1] < q) k++;
    const p = vArr[k];
    d[q] = (q - p) * (q - p) + f[start + p * stride];
  }
  for (let q = 0; q < len; q++) f[start + q * stride] = d[q];
}

// Distance (mm) from every voxel center to the nearest outside voxel center. 0 outside.
export function distanceField(g) {
  const [nx, ny, nz] = g.n, N = nx * ny * nz;
  const f = new Float32Array(N);
  for (let i = 0; i < N; i++) f[i] = g.inside[i] ? BIG : 0;
  const L = Math.max(nx, ny, nz) + 2;
  const d = new Float64Array(L), zA = new Float64Array(L + 1), vA = new Int32Array(L);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) edt1(f, j * nx + k * nx * ny, 1, nx, d, zA, vA);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) edt1(f, i + k * nx * ny, nx, ny, d, zA, vA);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) edt1(f, i + j * nx, nx * ny, nz, d, zA, vA);
  for (let i = 0; i < N; i++) f[i] = f[i] >= BIG ? 1e9 : Math.sqrt(f[i]) * g.v;
  return f;
}

// The inner shape (the cavity) as a Manifold: every point deeper than `wall` mm. null when nothing is that deep.
// Distance to the surface ~ distance between voxel centers minus half a voxel; we take a whole voxel, so the wall
// comes out at least as thick as asked (up to one voxel thicker), never thinner.
export function cavity(wasm, g, dist, wall) {
  const [nx, ny, nz] = g.n, v = g.v, o = g.o, nxy = nx * ny;
  const lim = wall + v;
  // only the box where the cavity can be, plus one voxel
  const lo = [Infinity, Infinity, Infinity], hi = [-1, -1, -1];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (dist[i + j * nx + k * nxy] > lim) {
      if (i < lo[0]) lo[0] = i; if (j < lo[1]) lo[1] = j; if (k < lo[2]) lo[2] = k;
      if (i > hi[0]) hi[0] = i; if (j > hi[1]) hi[1] = j; if (k > hi[2]) hi[2] = k;
    }
  }
  if (hi[0] < 0) return null;
  const at = (i, j, k) => (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? 0 : dist[i + j * nx + k * nxy]);
  // Marching tetrahedra on the voxel centers, in the box where the cavity is. (We first used Manifold.levelSet, but
  // manifold-3d 3.5.4 and 3.5.5 crashed on some boxes in our test.) Every cube is cut into the same 6 tetrahedra
  // around its long diagonal, so neighbouring cubes share their cut faces and the surface is closed. A point on an
  // edge is made once and shared, so the mesh is watertight.
  const s = (i, j, k) => at(i, j, k) - lim - v * 7.371e-6; // never exactly 0 on a grid point, and never > 0 outside the box
  const i0 = Math.max(0, lo[0] - 1), j0 = Math.max(0, lo[1] - 1), k0 = Math.max(0, lo[2] - 1);
  const i1 = Math.min(nx - 1, hi[0] + 1), j1 = Math.min(ny - 1, hi[1] + 1), k1 = Math.min(nz - 1, hi[2] + 1);
  const verts = [], tri = [], edgeMap = new Map();
  const gid = (i, j, k) => i + j * nx + k * nxy;
  const pos = (i, j, k) => [o[0] + (i + 0.5) * v, o[1] + (j + 0.5) * v, o[2] + (k + 0.5) * v];
  const vert = (A, B) => { // A, B: [id, value, [i,j,k]]; A inside, B outside
    const [lo2, hi2] = A[0] < B[0] ? [A, B] : [B, A];
    const key = lo2[0] * 4294967296 + hi2[0];
    let id = edgeMap.get(key);
    if (id !== undefined) return id;
    let t = lo2[1] / (lo2[1] - hi2[1]);
    t = Math.min(0.98, Math.max(0.02, t));
    const p = pos(...lo2[2]), q = pos(...hi2[2]);
    id = verts.length / 3; verts.push(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t);
    edgeMap.set(key, id);
    return id;
  };
  const face = (a, b, c, inPt, outPt) => { // orient so the normal points from inside to outside
    const P = (n) => verts.slice(n * 3, n * 3 + 3);
    const pa = P(a), pb = P(b), pc = P(c);
    const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]], w = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const d = [outPt[0] - inPt[0], outPt[1] - inPt[1], outPt[2] - inPt[2]];
    if (n[0] * d[0] + n[1] * d[1] + n[2] * d[2] >= 0) tri.push(a, b, c); else tri.push(a, c, b);
  };
  const TET = [[0, 1, 3, 7], [0, 3, 2, 7], [0, 2, 6, 7], [0, 6, 4, 7], [0, 4, 5, 7], [0, 5, 1, 7]];
  const mean = (list) => { const m = [0, 0, 0]; for (const c of list) { const p = pos(...c[2]); m[0] += p[0]; m[1] += p[1]; m[2] += p[2]; } return m.map((x) => x / list.length); };
  const cc = new Array(8);
  for (let k = k0; k < k1; k++) for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
    let any = 0;
    for (let q = 0; q < 8; q++) {
      const ii = i + (q & 1), jj = j + ((q >> 1) & 1), kk = k + ((q >> 2) & 1);
      const val = s(ii, jj, kk);
      cc[q] = [gid(ii, jj, kk), val, [ii, jj, kk]];
      if (val > 0) any |= 1; else any |= 2;
    }
    if (any !== 3) continue;
    for (const T of TET) {
      const c4 = T.map((q) => cc[q]);
      const ins = c4.filter((c) => c[1] > 0), out = c4.filter((c) => c[1] <= 0);
      if (!ins.length || !out.length) continue;
      const pi = mean(ins), po = mean(out);
      if (ins.length === 1) face(vert(ins[0], out[0]), vert(ins[0], out[1]), vert(ins[0], out[2]), pi, po);
      else if (out.length === 1) face(vert(ins[0], out[0]), vert(ins[1], out[0]), vert(ins[2], out[0]), pi, po);
      else {
        const a1 = vert(ins[0], out[0]), b1 = vert(ins[0], out[1]), c1 = vert(ins[1], out[1]), d1 = vert(ins[1], out[0]);
        face(a1, b1, c1, pi, po); face(a1, c1, d1, pi, po);
      }
    }
  }
  if (!tri.length) return null;
  const mesh = new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(verts), triVerts: new Uint32Array(tri) });
  const raw = new wasm.Manifold(mesh); // no merge(): every point is shared already, merge could glue near points
  const m = raw.simplify(v * 0.05); raw.delete();
  if (m.isEmpty() || !(m.volume() > 0)) { m.delete(); return null; }
  return m;
}

// Where the drain holes go: straight up from the bottom of the model into the cavity, where the cavity is lowest
// and wide enough for the hole. A second hole (air vent) goes as far as possible from the first.
// Returns [{ x, y, z0, z1 }] in mm: the hole runs from z0 (just below the model there) to z1 (inside the cavity).
export function holeSpots(g, dist, wall, d, count) {
  if (!count) return [];
  const [nx, ny, nz] = g.n, v = g.v, o = g.o, nxy = nx * ny;
  const lim = wall + v, r = d / 2;
  const cand = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let k = 0;
    while (k < nz && !(dist[i + j * nx + k * nxy] > lim)) k++;
    if (k >= nz) continue;
    // the cavity in this column: from k up while deeper than the wall
    let kTop = k, deep = 0;
    while (kTop + 1 < nz && dist[i + j * nx + (kTop + 1) * nxy] > lim) kTop++;
    for (let q = k; q <= kTop; q++) deep = Math.max(deep, dist[i + j * nx + q * nxy] - lim);
    // walk down from the cavity through the wall to the bottom of the solid
    let kb = k;
    while (kb > 0 && g.inside[i + j * nx + (kb - 1) * nxy]) kb--;
    cand.push({ i, j, k, kTop, kb, deep });
  }
  if (!cand.length) return [];
  const wide = cand.filter((c) => c.deep >= r * 0.5);
  const pool = wide.length ? wide : cand;
  const cx = pool.reduce((s, c) => s + c.i, 0) / pool.length, cy = pool.reduce((s, c) => s + c.j, 0) / pool.length;
  const lowK = Math.min(...pool.map((c) => c.k));
  // lowest cavity bottom first (drains best), then closest to the middle
  const first = pool.filter((c) => c.k <= lowK + Math.max(1, Math.round(r / v))).sort((a, b) => Math.hypot(a.i - cx, a.j - cy) - Math.hypot(b.i - cx, b.j - cy))[0];
  const spots = [first];
  if (count > 1) {
    const sep = (c) => Math.hypot(c.i - first.i, c.j - first.j) * v;
    const far = pool.filter((c) => sep(c) >= d * 2).sort((a, b) => (b.k <= lowK + 3 ? 1 : 0) - (a.k <= lowK + 3 ? 1 : 0) || sep(b) - sep(a))[0];
    if (far) spots.push(far);
  }
  return spots.map((c) => ({
    // a small odd shift off the grid, so the hole's walls never line up with the inner shape's grid points
    x: o[0] + (c.i + 0.5 + 0.137) * v, y: o[1] + (c.j + 0.5 + 0.291) * v,
    z0: o[2] + c.kb * v - v * 1.5, z1: o[2] + ((c.k + c.kTop) / 2 + 0.5) * v,
  }));
}

// The whole job. Returns { out: Manifold, inner: Manifold|null, holes, v, before, after }. Caller deletes Manifolds.
export function hollow(wasm, model, tris, opts) {
  const { wall, holes = 1, holeD = 4, budget } = opts;
  const e = extents(tris);
  const v = voxelSize(e.size, wall, budget);
  const g = voxelize(tris, v);
  const dist = distanceField(g);
  const inner = cavity(wasm, g, dist, wall);
  const before = model.volume();
  if (!inner) return { out: null, inner: null, holes: [], v, before, after: before };
  let out = model.subtract(inner);
  const spots = holeSpots(g, dist, wall, holeD, holes);
  for (const s of spots) {
    const cyl = wasm.Manifold.cylinder(s.z1 - s.z0, holeD / 2, holeD / 2, 32).rotate([0, 0, 7.3]).translate([s.x, s.y, s.z0]);
    const nxt = out.subtract(cyl); out.delete(); cyl.delete(); out = nxt;
  }
  // fold away slivers thinner than 0.01 mm (where the hole meets the cavity): in a float STL they can touch and
  // make edges that slicers see as not closed
  const clean = out.simplify(0.01); out.delete(); out = clean;
  return { out, inner, holes: spots, v, before, after: out.volume() };
}

// Manifold result to a triangle soup
export function manifoldToTris(m) {
  const mesh = m.getMesh(), np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts;
  const out = new Float32Array(tv.length * 3);
  for (let i = 0; i < tv.length; i++) for (let j = 0; j < 3; j++) out[i * 3 + j] = vp[tv[i] * np + j];
  return out;
}

export function trisToSTL(tris) {
  const n = tris.length / 9, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
  const head = "Hollowed with the free STL hollow tool by Dortus, dortus.com/tools/hollow";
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
