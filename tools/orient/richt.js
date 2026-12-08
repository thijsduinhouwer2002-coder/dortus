// Orientation math for /tools/orient/. Runs in the browser and in Node (the test). Triangle soup in: 9 floats per triangle, mm.
// For every side the model could stand on (the flat sides of its outer shape, plus the six straight ways and the
// way it stands now) we turn it, put it on the plate and measure: how much area hangs over (needs support),
// how much touches the plate, and how tall it gets. The side with the least overhang comes first.

const I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

function cross(u, v) { return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; }

// rotation that turns unit vector a onto unit vector b
export function rotTo(a, b) {
  const v = cross(a, b), c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (c > 1 - 1e-12) return I.map((r) => r.slice());
  if (c < -1 + 1e-12) return [[1, 0, 0], [0, -1, 0], [0, 0, -1]]; // a points straight up: turn over around X
  const k = 1 / (1 + c);
  return [
    [v[0] * v[0] * k + c, v[0] * v[1] * k - v[2], v[0] * v[2] * k + v[1]],
    [v[1] * v[0] * k + v[2], v[1] * v[1] * k + c, v[1] * v[2] * k - v[0]],
    [v[2] * v[0] * k - v[1], v[2] * v[1] * k + v[0], v[2] * v[2] * k + c],
  ];
}

// Directions the model could stand on (the direction that will point down), biggest flat hull sides first.
// hull = { verts: Float32Array xyz, tris: index array } from manifold-3d, or null.
export function candidates(hull, maxHull = 24) {
  const dirs = [];
  if (hull) {
    const groups = new Map();
    const { verts: hv, tris: ht } = hull;
    for (let t = 0; t < ht.length; t += 3) {
      const a = ht[t] * 3, b = ht[t + 1] * 3, c = ht[t + 2] * 3;
      const n = cross([hv[b] - hv[a], hv[b + 1] - hv[a + 1], hv[b + 2] - hv[a + 2]], [hv[c] - hv[a], hv[c + 1] - hv[a + 1], hv[c + 2] - hv[a + 2]]);
      const l = Math.hypot(...n);
      if (l < 1e-12) continue;
      const u = n.map((x) => x / l);
      const key = u.map((x) => Math.round(x * 200)).join(",");
      const g = groups.get(key) || groups.set(key, { n: [0, 0, 0], area: 0 }).get(key);
      g.area += l / 2; g.n = g.n.map((x, k) => x + u[k] * l);
    }
    for (const g of [...groups.values()].sort((p, q) => q.area - p.area).slice(0, maxHull)) {
      const l = Math.hypot(...g.n); dirs.push(g.n.map((x) => x / l));
    }
  }
  dirs.push([0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]);
  // drop directions within about 3 degrees of one already in the list
  const out = [];
  for (const d of dirs) if (!out.some((o) => o[0] * d[0] + o[1] * d[1] + o[2] * d[2] > 0.9986)) out.push(d);
  return out;
}

// Measure the model turned with R and put on the plate. angle = overhang angle in degrees from vertical
// (45 means: a surface that leans out more than 45 degrees needs support).
export function measure(tris, R, angle = 45, tol = 0.05) {
  const lim = -Math.sin((angle * Math.PI) / 180); // a downward face with normal z below this hangs over
  const z = (i) => R[2][0] * tris[i] + R[2][1] * tris[i + 1] + R[2][2] * tris[i + 2];
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < tris.length; i += 3) { const v = z(i); if (v < mn) mn = v; if (v > mx) mx = v; }
  let overhang = 0, contact = 0, support = 0;
  for (let t = 0; t < tris.length; t += 9) {
    const u = [tris[t + 3] - tris[t], tris[t + 4] - tris[t + 1], tris[t + 5] - tris[t + 2]];
    const v = [tris[t + 6] - tris[t], tris[t + 7] - tris[t + 1], tris[t + 8] - tris[t + 2]];
    const n = cross(u, v), l = Math.hypot(...n);
    if (l < 1e-12) continue;
    const nz = (R[2][0] * n[0] + R[2][1] * n[1] + R[2][2] * n[2]) / l;
    const z0 = z(t) - mn, z1 = z(t + 3) - mn, z2 = z(t + 6) - mn;
    if (z0 <= tol && z1 <= tol && z2 <= tol) { if (nz < 0) contact += l / 2; continue; } // lies on the plate
    if (nz < lim) {
      const flat = (l / 2) * -nz; // area seen from below
      overhang += flat;
      support += flat * (z0 + z1 + z2) / 3; // rough: support straight down to the plate
    }
  }
  return { overhang, contact, height: mx - mn, support };
}

// All sides measured, best first: least overhang; within 5% (or 1 mm²) more contact wins, then lower.
export function rank(tris, hull, angle = 45) {
  const list = [];
  for (const d of candidates(hull)) {
    const R = rotTo(d, [0, 0, -1]);
    list.push({ dir: d, R, ...measure(tris, R, angle) });
  }
  const now = { dir: null, R: I, now: true, ...measure(tris, I, angle) };
  // the current stand counts as one of the sides: if a candidate is the same as now, keep the "now" label on it
  const same = list.findIndex((c) => Math.abs(c.overhang - now.overhang) < 0.01 && Math.abs(c.contact - now.contact) < 0.01 && Math.abs(c.height - now.height) < 0.001);
  if (same >= 0) list[same].now = true; else list.push(now);
  list.sort((a, b) => {
    const tolA = Math.max(1, 0.05 * Math.min(a.overhang, b.overhang));
    if (Math.abs(a.overhang - b.overhang) > tolA) return a.overhang - b.overhang;
    if (Math.abs(a.contact - b.contact) > Math.max(1, 0.05 * Math.max(a.contact, b.contact))) return b.contact - a.contact;
    return a.height - b.height;
  });
  return list;
}

// Overhang per triangle (1 = needs support) for the 3D view, on the turned model.
export function overhangMask(tris, angle = 45, tol = 0.05) {
  const lim = -Math.sin((angle * Math.PI) / 180);
  let mn = Infinity;
  for (let i = 2; i < tris.length; i += 3) if (tris[i] < mn) mn = tris[i];
  const m = new Uint8Array(tris.length / 9);
  for (let t = 0; t < tris.length; t += 9) {
    if (tris[t + 2] - mn <= tol && tris[t + 5] - mn <= tol && tris[t + 8] - mn <= tol) continue;
    const u = [tris[t + 3] - tris[t], tris[t + 4] - tris[t + 1], tris[t + 5] - tris[t + 2]];
    const v = [tris[t + 6] - tris[t], tris[t + 7] - tris[t + 1], tris[t + 8] - tris[t + 2]];
    const n = cross(u, v), l = Math.hypot(...n);
    if (l > 1e-12 && n[2] / l < lim) m[t / 9] = 1;
  }
  return m;
}

// Turn the soup with R, then put it on the plate (lowest point at z = 0) and in the middle of X and Y.
export function placeOnBed(tris, R) {
  const out = new Float32Array(tris.length);
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i], y = tris[i + 1], zz = tris[i + 2];
    for (let k = 0; k < 3; k++) { const v = R[k][0] * x + R[k][1] * y + R[k][2] * zz; out[i + k] = v; mn[k] = Math.min(mn[k], v); mx[k] = Math.max(mx[k], v); }
  }
  const off = [-(mn[0] + mx[0]) / 2, -(mn[1] + mx[1]) / 2, -mn[2]];
  for (let i = 0; i < out.length; i++) out[i] += off[i % 3];
  return out;
}

export function size(tris) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i++) { const k = i % 3; if (tris[i] < mn[k]) mn[k] = tris[i]; if (tris[i] > mx[k]) mx[k] = tris[i]; }
  return mx.map((v, k) => v - mn[k]);
}

export function trisToSTL(tris) {
  const n = tris.length / 9, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
  dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50;
    for (let i = 0; i < 9; i++) dv.setFloat32(o + 12 + i * 4, tris[t * 9 + i], true);
  }
  return buf;
}
