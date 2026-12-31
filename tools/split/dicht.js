// From triangle soup to one closed solid, also when the file is not a clean single shell.
// Many models are a pile of loose shells (rivets on a shield, hair on a head) that overlap. Here every shell is
// closed on its own and then joined, so one open or badly drawn shell no longer stops the whole model.
// Runs in the browser and in Node (the test).
import { repair } from "../repair/herstel.js";
import { toManifold, weld } from "./knip.js";

const MAX_LOST = 0.02; // shells that cannot be closed may be left out, up to 2% of the surface together

const flip = (wasm, m) => { // the same solid with its faces the other way round
  const g = m.getMesh(), t = g.triVerts.slice();
  for (let i = 0; i < t.length; i += 3) { const x = t[i]; t[i] = t[i + 1]; t[i + 1] = x; }
  return new wasm.Manifold(new wasm.Mesh({ numProp: g.numProp, vertProperties: g.vertProperties, triVerts: t }));
};

// Put closed shells together, big ones first. list = [{ m, inner }]: m has positive volume, inner says the file
// drew it inside out. Inside out and fully inside what is there already: the hollow of a model, taken away.
// Inside out anywhere else: just drawn the wrong way round, added. Big first, so a loose part inside a hollow stays.
function assemble(wasm, list) {
  const v = new Map(list.map((x) => [x, x.m.volume()]));
  const sorted = [...list].sort((p, q) => v.get(q) - v.get(p));
  const turned = sorted[0].inner; // the biggest shell is the outside: is that inside out, then the whole file is
  let model = null, add = [], hollow = 0;
  const join = () => { if (add.length) { model = wasm.Manifold.union(model ? [model, ...add] : add); add = []; } };
  for (const x of sorted) {
    if (x.inner === turned) { add.push(x.m); continue; }
    join();
    if (wasm.Manifold.intersection(model, x.m).volume() > 0.98 * v.get(x)) { model = wasm.Manifold.difference(model, x.m); hollow++; }
    else add.push(x.m);
  }
  join();
  return { model: model.simplify(0.01), hollow };
}

// A model that is closed already: join its overlapping shells into one solid.
export function joinShells(wasm, model) {
  const parts = model.decompose();
  if (parts.length < 2 && model.volume() > 0) return model;
  return assemble(wasm, parts.map((p) => (p.volume() < 0 ? { m: flip(wasm, p), inner: true } : { m: p, inner: false }))).model;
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
  const list = [];
  let holes = 0, bigHoles = 0, lost = 0, lostArea = 0, area = 0;
  for (const s of shells(tris)) {
    const a = surface(s);
    area += a;
    let m = null, rep = null;
    try { rep = closeShell(wasm, s, scale); m = rep.m; } catch (e) { m = null; }
    if (!m || !(m.volume() > 0)) { lost++; lostArea += a; continue; }
    holes += rep.report.holes; bigHoles += rep.report.bigHoles;
    list.push({ m, inner: rep.report.turnedShells > 0 });
  }
  if (lostArea > MAX_LOST * area) throw new Error("not closed");
  if (!list.length) throw new Error("not closed");
  return { ...assemble(wasm, list), holes, bigHoles, lost };
}
