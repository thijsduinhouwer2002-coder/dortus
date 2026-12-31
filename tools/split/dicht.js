// From triangle soup to one closed solid, also when the file is not a clean single shell.
// Many models are a pile of loose shells (rivets on a shield, hair on a head) that overlap. Here every shell is
// closed on its own and then joined, so one open or badly drawn shell no longer stops the whole model.
// Runs in the browser and in Node (the test).
import { repair } from "../repair/herstel.js";
import { toManifold, weld } from "./knip.js";

const MAX_LOST = 0.02; // shells that cannot be closed may be left out, up to 2% of the surface together

// Join overlapping shells into one solid. A shell with negative volume is the inside of a hollow model: then
// leave the model as it is, because it is already right.
export function joinShells(wasm, model) {
  const parts = model.decompose();
  if (parts.length < 2 || parts.some((p) => p.volume() <= 0)) return model;
  return wasm.Manifold.union(parts).simplify(0.01);
}

// Triangles per shell. Edges with more than two triangles (shells that only touch) do not connect shells.
export function shells(tris) {
  const w = weld(tris), F = w.tris, n = F.length / 3, nv = w.verts.length / 3;
  const edge = new Map();
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const a = F[t * 3 + k], b = F[t * 3 + ((k + 1) % 3)], key = Math.min(a, b) * nv + Math.max(a, b);
    const l = edge.get(key);
    if (l) l.push(t); else edge.set(key, [t]);
  }
  const up = new Int32Array(n).map((_, i) => i);
  const top = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  for (const l of edge.values()) if (l.length === 2) up[top(l[0])] = top(l[1]);
  const list = new Map();
  for (let t = 0; t < n; t++) { const r = top(t); (list.get(r) || list.set(r, []).get(r)).push(t); }
  return [...list.values()].map((ts) => {
    const out = new Float32Array(ts.length * 9);
    ts.forEach((t, i) => { for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) out[i * 9 + k * 3 + j] = w.verts[F[t * 3 + k] * 3 + j]; });
    return out;
  });
}

function surface(t) {
  let s = 0;
  for (let i = 0; i < t.length; i += 9) {
    const ux = t[i + 3] - t[i], uy = t[i + 4] - t[i + 1], uz = t[i + 5] - t[i + 2], vx = t[i + 6] - t[i], vy = t[i + 7] - t[i + 1], vz = t[i + 8] - t[i + 2];
    s += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return s;
}

// A few corners where the closing went wrong (three triangles on one edge, a loose end): take away the small ring of
// triangles around them, so repair() can close that spot with a clean patch. Returns null when nothing is wrong
// or when too much would go.
function clearBad(tris) {
  const w = weld(tris), F = w.tris, n = F.length / 3, nv = w.verts.length / 3, edge = new Map();
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const a = F[t * 3 + k], b = F[t * 3 + ((k + 1) % 3)], key = Math.min(a, b) * nv + Math.max(a, b);
    edge.set(key, (edge.get(key) || 0) + 1);
  }
  const bad = new Set();
  for (const [key, c] of edge) if (c !== 2) { bad.add(Math.floor(key / nv)); bad.add(key % nv); }
  if (!bad.size) return null;
  const keep = [];
  for (let t = 0; t < n; t++) if (![0, 1, 2].some((k) => bad.has(F[t * 3 + k]))) for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) keep.push(w.verts[F[t * 3 + k] * 3 + j]);
  const out = Float32Array.from(keep);
  return surface(out) > (1 - MAX_LOST) * surface(tris) ? out : null;
}
function closeShell(wasm, s, scale) {
  let rep = repair(s);
  const first = rep.report;
  for (let round = 0; ; round++) {
    try { return { m: toManifold(wasm, rep.tris, scale), report: first }; } catch (e) {
      const t = round < 4 ? clearBad(rep.tris) : null;
      if (!t) throw e;
      rep = repair(t);
    }
  }
}

// Close every shell on its own and put them together. Returns { model, holes, bigHoles, lost, hollow }.
// Throws when too much of the surface cannot be closed.
export function closeModel(wasm, tris, scale = 1) {
  const solid = [], turned = [];
  let holes = 0, bigHoles = 0, lost = 0, lostArea = 0, area = 0;
  for (const s of shells(tris)) {
    const a = surface(s);
    area += a;
    let m = null, rep = null;
    try { rep = closeShell(wasm, s, scale); m = rep.m; } catch (e) { m = null; }
    if (!m || !(m.volume() > 0)) { lost++; lostArea += a; continue; }
    holes += rep.report.holes; bigHoles += rep.report.bigHoles;
    // drawn inside out: the inside of a hollow model, or just a shell with its faces the wrong way round
    (rep.report.turnedShells ? turned : solid).push(m);
  }
  if (lostArea > MAX_LOST * area) throw new Error("not closed");
  // every shell the wrong way round: the whole file is inside out
  if (!solid.length) solid.push(...turned.splice(0));
  if (!solid.length) throw new Error("not closed");
  let model = wasm.Manifold.union(solid), hollow = 0;
  for (const t of turned) {
    const v = t.volume(), inside = wasm.Manifold.intersection(model, t).volume();
    if (inside > 0.98 * v) { model = wasm.Manifold.difference(model, t); hollow++; }
    else model = wasm.Manifold.union(model, t);
  }
  return { model: model.simplify(0.01), holes, bigHoles, lost, hollow };
}
