// STL repair math. Runs in the browser and in Node (the test). Triangle soup in and out: 9 floats per triangle, mm.
// Steps: weld corners that are the same point, drop broken and double triangles, turn all triangles the same way
// round (outside out), close every open hole with new triangles. manifold-3d then says if the result is closed.

const Q = 1e4; // corners closer than 0.0001 mm are the same point

export function repair(tris) {
  // 1. weld
  const map = new Map(), V = [];
  const corner = new Uint32Array(tris.length / 3);
  for (let i = 0; i < tris.length; i += 3) {
    const key = Math.round(tris[i] * Q) + "," + Math.round(tris[i + 1] * Q) + "," + Math.round(tris[i + 2] * Q);
    let v = map.get(key);
    if (v === undefined) { v = V.length / 3; map.set(key, v); V.push(tris[i], tris[i + 1], tris[i + 2]); }
    corner[i / 3] = v;
  }
  const report = { trianglesIn: tris.length / 9, broken: 0, doubles: 0, flipped: 0, holes: 0, holeTriangles: 0, badEdges: 0, bigHoles: 0 };

  // 2. drop triangles with two equal corners or no area, and exact doubles
  const seen = new Set(), F = [];
  for (let t = 0; t < corner.length; t += 3) {
    const a = corner[t], b = corner[t + 1], c = corner[t + 2];
    if (a === b || b === c || a === c || area(V, a, b, c) < 1e-12) { report.broken++; continue; }
    const key = [a, b, c].sort((p, q) => p - q).join(",");
    if (seen.has(key)) { report.doubles++; continue; }
    seen.add(key); F.push([a, b, c]);
  }

  // 3. same way round: walk over shared edges, a neighbour must run the edge the other way
  const edges = edgeMap(F);
  const done = new Uint8Array(F.length), comp = new Int32Array(F.length).fill(-1);
  let nComp = 0;
  for (let s = 0; s < F.length; s++) {
    if (done[s]) continue;
    const stack = [s]; done[s] = 1; comp[s] = nComp;
    while (stack.length) {
      const f = stack.pop(), [a, b, c] = F[f];
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        const list = edges.get(ek(p, q));
        if (list.length !== 2) continue; // open edge or more than two faces: no neighbour to follow
        const g = list[0] === f ? list[1] : list[0];
        if (done[g]) continue;
        if (runs(F[g], p, q)) { F[g].reverse(); report.flipped++; }
        done[g] = 1; comp[g] = nComp; stack.push(g);
      }
    }
    nComp++;
  }
  for (const list of edges.values()) if (list.length > 2) report.badEdges++;

  // 4. close holes: chain the open edges into loops and fill each loop
  const next = new Map();
  for (const f of F) {
    const [a, b, c] = f;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) if (edges.get(ek(p, q)).length === 1) {
      (next.get(p) || next.set(p, []).get(p)).push(q);
    }
  }
  const scale = Math.max(1, ...size(V));
  for (const start of [...next.keys()]) {
    while ((next.get(start) || []).length) {
      const loop = [start];
      let cur = next.get(start).pop();
      while (cur !== start && loop.length < 1e6) {
        loop.push(cur);
        const outs = next.get(cur);
        if (!outs || !outs.length) break;
        cur = outs.pop();
      }
      if (cur !== start || loop.length < 3) continue; // a loose end that does not come back: leave it
      report.holes++;
      const newTris = fill(V, loop, scale);
      if (loop.length > 200) report.bigHoles++;
      for (const t of newTris) F.push(t);
      report.holeTriangles += newTris.length;
    }
  }

  // 5. outside out: per connected part, the volume must come out positive
  const vol = new Float64Array(nComp + 1);
  const holeComp = nComp; // patches belong to the part they close; count them via their edges below
  const triComp = new Int32Array(F.length);
  for (let f = 0; f < F.length; f++) triComp[f] = f < comp.length ? comp[f] : -1;
  // a patch triangle takes the part of the triangle across one of its edges
  const e2 = edgeMap(F);
  let changed = true;
  while (changed) {
    changed = false;
    for (let f = comp.length; f < F.length; f++) {
      if (triComp[f] >= 0) continue;
      const [a, b, c] = F[f];
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        for (const g of e2.get(ek(p, q))) if (g !== f && triComp[g] >= 0) { triComp[f] = triComp[g]; changed = true; break; }
        if (triComp[f] >= 0) break;
      }
    }
  }
  for (let f = 0; f < F.length; f++) vol[triComp[f] >= 0 ? triComp[f] : holeComp] += signedVol(V, F[f]);
  for (let f = 0; f < F.length; f++) if (vol[triComp[f] >= 0 ? triComp[f] : holeComp] < 0) { F[f].reverse(); if (f < comp.length) report.flipped++; }

  // whole shells that were turned: next to other shells this can be the inside of a hollow model
  report.turnedShells = vol.reduce((n, v) => n + (v < 0 ? 1 : 0), 0);

  const out = new Float32Array(F.length * 9);
  F.forEach((t, i) => { for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) out[i * 9 + k * 3 + j] = V[t[k] * 3 + j]; });
  const left = edgeMap(F);
  report.openEdges = 0;
  for (const list of left.values()) if (list.length === 1) report.openEdges++;
  report.parts = nComp;
  report.trianglesOut = F.length;
  return { tris: out, verts: new Float32Array(V), faces: F, report };
}

const ek = (p, q) => (p < q ? p + "_" + q : q + "_" + p);
function runs(f, p, q) { const [a, b, c] = f; return (a === p && b === q) || (b === p && c === q) || (c === p && a === q); }
function edgeMap(F) {
  const m = new Map();
  F.forEach(([a, b, c], i) => { for (const [p, q] of [[a, b], [b, c], [c, a]]) { const k = ek(p, q); (m.get(k) || m.set(k, []).get(k)).push(i); } });
  return m;
}
function sub(V, a, b) { return [V[a * 3] - V[b * 3], V[a * 3 + 1] - V[b * 3 + 1], V[a * 3 + 2] - V[b * 3 + 2]]; }
function cross(u, v) { return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; }
function area(V, a, b, c) { const n = cross(sub(V, b, a), sub(V, c, a)); return Math.hypot(...n) / 2; }
function signedVol(V, [a, b, c]) {
  const A = [V[a * 3], V[a * 3 + 1], V[a * 3 + 2]], B = [V[b * 3], V[b * 3 + 1], V[b * 3 + 2]], C = [V[c * 3], V[c * 3 + 1], V[c * 3 + 2]];
  return (A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0])) / 6;
}
function size(V) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < V.length; i++) { const k = i % 3; mn[k] = Math.min(mn[k], V[i]); mx[k] = Math.max(mx[k], V[i]); }
  return mx.map((v, k) => v - mn[k]);
}

// Fill one hole. The loop runs the way the open edges run in their own triangles, so the patch runs it backwards.
// Flat-ish holes get ear clipping in the plane of the hole (no new points); if that fails, a fan from the middle.
function fill(V, loop, scale) {
  const n = loop.length;
  const rev = loop.slice().reverse();
  if (n === 3) return [rev];
  // plane of the hole (Newell)
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n; i++) {
    const a = rev[i] * 3, b = rev[(i + 1) % n] * 3;
    nx += (V[a + 1] - V[b + 1]) * (V[a + 2] + V[b + 2]);
    ny += (V[a + 2] - V[b + 2]) * (V[a] + V[b]);
    nz += (V[a] - V[b]) * (V[a + 1] + V[b + 1]);
  }
  const l = Math.hypot(nx, ny, nz);
  if (l > 1e-12) {
    const N = [nx / l, ny / l, nz / l];
    const U = Math.abs(N[0]) < 0.9 ? cross(N, [1, 0, 0]) : cross(N, [0, 1, 0]);
    const ul = Math.hypot(...U); U[0] /= ul; U[1] /= ul; U[2] /= ul;
    const W = cross(N, U);
    const P = rev.map((v) => [V[v * 3] * U[0] + V[v * 3 + 1] * U[1] + V[v * 3 + 2] * U[2], V[v * 3] * W[0] + V[v * 3 + 1] * W[1] + V[v * 3 + 2] * W[2]]);
    const ears = earClip(P);
    if (ears) return ears.map(([i, j, k]) => [rev[i], rev[j], rev[k]]);
  }
  // fan from a new point in the middle
  let cx = 0, cy = 0, cz = 0;
  for (const v of rev) { cx += V[v * 3]; cy += V[v * 3 + 1]; cz += V[v * 3 + 2]; }
  const c = V.length / 3;
  V.push(cx / n, cy / n, cz / n);
  const out = [];
  for (let i = 0; i < n; i++) out.push([rev[i], rev[(i + 1) % n], c]);
  return out;
}

// Ear clipping of a simple polygon given counterclockwise in 2D. Returns index triples or null.
function earClip(P) {
  const n = P.length;
  let A = 0;
  for (let i = 0; i < n; i++) { const [x1, y1] = P[i], [x2, y2] = P[(i + 1) % n]; A += x1 * y2 - x2 * y1; }
  if (!(A > 0)) return null;
  const idx = [...Array(n).keys()], out = [];
  const crs = (o, a, b) => (P[a][0] - P[o][0]) * (P[b][1] - P[o][1]) - (P[a][1] - P[o][1]) * (P[b][0] - P[o][0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i = idx[(k + idx.length - 1) % idx.length], j = idx[k], m = idx[(k + 1) % idx.length];
      if (crs(i, j, m) <= 0) continue;
      let inside = false;
      for (const p of idx) {
        if (p === i || p === j || p === m) continue;
        if (crs(i, j, p) >= 0 && crs(j, m, p) >= 0 && crs(m, i, p) >= 0) { inside = true; break; }
      }
      if (inside) continue;
      out.push([i, j, m]); idx.splice(k, 1); cut = true; break;
    }
    if (!cut) return null;
  }
  if (idx.length === 3) out.push(idx);
  return out;
}

// Lay flat. Candidates are the biggest flat sides of the convex hull (hull = { verts, tris }, flat arrays)
// plus the way the model stands now. For each, we measure how much of the real model would touch the plate
// and keep the one that touches most; the current stand wins a tie, so a figure on its own foot stays upright.
// 32 sides: on a figure in T-pose the foot can sit far down the list (place 10 on our test figure), Daan #1196.
// Returns { R (3x3 rows), contact (mm² on the plate), kept (true if the current stand won) }.
export function flatRotation(tris, hull, maxCandidates = 32) {
  const I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const groups = new Map();
  const { verts: hv, tris: ht } = hull;
  for (let t = 0; t < ht.length; t += 3) {
    const a = ht[t], b = ht[t + 1], c = ht[t + 2];
    const n = cross(sub(hv, b, a), sub(hv, c, a)), l = Math.hypot(...n);
    if (l < 1e-12) continue;
    const u = n.map((x) => x / l);
    const key = u.map((x) => Math.round(x * 500)).join(",");
    const g = groups.get(key) || groups.set(key, { n: [0, 0, 0], area: 0 }).get(key);
    g.area += l / 2; g.n = g.n.map((x, k) => x + u[k] * l);
  }
  const sides = [...groups.values()].sort((p, q) => q.area - p.area).slice(0, maxCandidates);
  let best = { R: I, contact: contactFor(tris, I), kept: true };
  for (const g of sides) {
    const l = Math.hypot(...g.n), n = g.n.map((x) => x / l);
    const R = rotTo(n, [0, 0, -1]), contact = contactFor(tris, R);
    if (contact > best.contact * 1.02 + 1) best = { R, contact, kept: false };
  }
  return best;
}

// contactArea of the model after turning it with R and putting it on the plate, without making a copy.
export function contactFor(tris, R, tol = 0.05) {
  let mn = Infinity;
  const z = (i) => R[2][0] * tris[i] + R[2][1] * tris[i + 1] + R[2][2] * tris[i + 2];
  for (let i = 0; i < tris.length; i += 3) { const v = z(i); if (v < mn) mn = v; }
  let a = 0;
  for (let t = 0; t < tris.length; t += 9) {
    if (z(t) - mn > tol || z(t + 3) - mn > tol || z(t + 6) - mn > tol) continue;
    const u = [tris[t + 3] - tris[t], tris[t + 4] - tris[t + 1], tris[t + 5] - tris[t + 2]];
    const v = [tris[t + 6] - tris[t], tris[t + 7] - tris[t + 1], tris[t + 8] - tris[t + 2]];
    const n = cross(u, v);
    if (R[2][0] * n[0] + R[2][1] * n[1] + R[2][2] * n[2] < 0) a += Math.hypot(...n) / 2;
  }
  return a;
}

// rotation that turns unit vector a onto unit vector b
function rotTo(a, b) {
  const v = cross(a, b), c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (c > 1 - 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (c < -1 + 1e-12) return [[1, 0, 0], [0, -1, 0], [0, 0, -1]]; // a points straight up: turn over around X
  const k = 1 / (1 + c);
  return [
    [v[0] * v[0] * k + c, v[0] * v[1] * k - v[2], v[0] * v[2] * k + v[1]],
    [v[1] * v[0] * k + v[2], v[1] * v[1] * k + c, v[1] * v[2] * k - v[0]],
    [v[2] * v[0] * k - v[1], v[2] * v[1] * k + v[0], v[2] * v[2] * k + c],
  ];
}

// Turn the soup with R, then put it on the plate (lowest point at z = 0) and in the middle of X and Y.
export function placeOnBed(tris, R) {
  const out = new Float32Array(tris.length);
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i], y = tris[i + 1], z = tris[i + 2];
    for (let k = 0; k < 3; k++) { const v = R[k][0] * x + R[k][1] * y + R[k][2] * z; out[i + k] = v; mn[k] = Math.min(mn[k], v); mx[k] = Math.max(mx[k], v); }
  }
  const off = [-(mn[0] + mx[0]) / 2, -(mn[1] + mx[1]) / 2, -mn[2]];
  for (let i = 0; i < out.length; i++) out[i] += off[i % 3];
  return out;
}

// How much of the model really touches the plate (triangles facing down and lying at z = 0), in mm².
export function contactArea(tris, tol = 0.05) {
  let a = 0;
  for (let t = 0; t < tris.length; t += 9) {
    if (tris[t + 2] > tol || tris[t + 5] > tol || tris[t + 8] > tol) continue;
    const u = [tris[t + 3] - tris[t], tris[t + 4] - tris[t + 1], tris[t + 5] - tris[t + 2]];
    const v = [tris[t + 6] - tris[t], tris[t + 7] - tris[t + 1], tris[t + 8] - tris[t + 2]];
    const n = cross(u, v);
    if (n[2] < 0) a += Math.hypot(...n) / 2;
  }
  return a;
}
