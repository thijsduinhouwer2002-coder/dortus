// Voxel engine for /tools/vrm-to-stl/: a copy of the parts of tools/hollow/hol.js (branch webtool-hollow) this tool needs,
// kept here so this page does not depend on that branch. Distance transform, marching tetrahedra, STL writer.
export function extents(tris) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i++) { const k = i % 3, v = tris[i]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  return { min, max, size: min.map((v, k) => max[k] - v) };
}

// Grid size: about `budget` voxels in the box, but no finer than a sixth of the wall (finer adds nothing you can see).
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
// Manifold result to a triangle soup
export function manifoldToTris(m) {
  const mesh = m.getMesh(), np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts;
  const out = new Float32Array(tv.length * 3);
  for (let i = 0; i < tv.length; i++) for (let j = 0; j < 3; j++) out[i * 3 + j] = vp[tv[i] * np + j];
  return out;
}

export function trisToSTL(tris) {
  const n = tris.length / 9, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
  const head = "Made with the free VRM to STL tool by Dortus, dortus.com/tools/vrm-to-stl";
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
