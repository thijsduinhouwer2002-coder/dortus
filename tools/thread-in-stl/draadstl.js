// Core of /tools/thread-in-stl/: put a threaded hole or a threaded stud on a side of your own model.
// Thread shape from ../thread/thread.js (ISO metric profile), place and surface from ../text/tekst.js.
// No DOM in here, so the Node test checks exactly what the page downloads.
import { SIZES, threadSolid, minorDia, maxClearance } from "../thread/thread.js";
import { FACES, frame, surfaceUnder, manifoldToTris } from "../text/tekst.js";
export { SIZES, FACES, frame, manifoldToTris, maxClearance };

const circle = (r, n = 48) => [Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)])];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// opts: { face, kind: "hole"|"stud", size: "M8", length, clearance, through, dx, dy }
// hole: the nut thread (grown by the clearance) cut `length` deep into the model, with a 45 degree entry chamfer.
// stud: the bolt thread sticking `length` out of the model, chamfered tip, rooted under the surface.
export function addThread(wasm, model, tris, opts) {
  const { Manifold } = wasm;
  const s = SIZES[opts.size] || SIZES.M8;
  const d = s.d, p = s.p;
  const clearance = clamp(+opts.clearance || 0, 0, maxClearance(p));
  const length = +opts.length;
  const fr = frame(tris, opts.face), f = FACES[opts.face];
  const at = [fr.center[0] + (opts.dx || 0), fr.center[1] + (opts.dy || 0)];
  const hole = opts.kind !== "stud";
  const R = d / 2 + (hole ? clearance : 0);
  const ch = hole ? Math.min(p * 0.6 + 0.2, 2) : 0; // entry chamfer of the hole
  // look at the surface under the thread and a 1.5 mm ring around it (thinner walls tear easily, a rule of thumb)
  const surf = surfaceUnder(fr, circle(R + ch + 1.5), at, Math.max(0.25, R / 6));
  const core = surfaceUnder(fr, circle(R + ch), at, Math.max(0.25, R / 6));
  let tool;
  if (hole) {
    const top = surf.hi + 1;
    const bottom = opts.through ? fr.min[2] - 1 : core.lo - length;
    const H = top - bottom;
    const th = threadSolid(wasm, d, p, H, clearance).translate([0, 0, bottom]);
    // chamfer: cone from the thread size at (surface - ch) to (R + ch) at the surface, open above
    const cone = Manifold.cylinder(ch + 0.01, R - 0.01, R + ch + 0.01, 96).translate([0, 0, core.lo - ch]);
    const open = Manifold.cylinder(top - core.lo, R + ch, R + ch, 96).translate([0, 0, core.lo]);
    tool = Manifold.union([th, cone, open]);
    if (opts.through) {
      const cone2 = Manifold.cylinder(ch + 0.01, R + ch + 0.01, R - 0.01, 96).translate([0, 0, fr.min[2] - 0.01]);
      tool = Manifold.union([tool, cone2]);
    }
  } else {
    // root the stud one pitch (at least 1 mm) under the lowest surface point, so it is one solid with the model
    const sunk = Math.max(1, p);
    const z0 = core.lo - sunk, tip = core.hi + length;
    const H = tip - z0;
    const rIn = minorDia(d, p) / 2 - 0.05, c = d / 2 - rIn + 0.1, wide = d / 2 + 1, e = 0.01;
    const keep = Manifold.union([
      Manifold.cylinder(H - c + e, wide, wide, 32).translate([0, 0, z0]),
      Manifold.cylinder(c, rIn + c, rIn, 96).translate([0, 0, tip - c]),
    ]);
    tool = threadSolid(wasm, d, p, H).translate([0, 0, z0]).intersect(keep);
  }
  const placed = tool.translate([at[0], at[1], 0]);
  const r = f.right, u = f.up, o = f.out;
  const world = placed.transform([r[0], r[1], r[2], 0, u[0], u[1], u[2], 0, o[0], o[1], o[2], 0, 0, 0, 0, 1]);
  const out = hole ? model.subtract(world) : model.add(world);
  const b = out.boundingBox();
  return {
    out, tool: world, d, p, clearance, hole,
    before: model.volume(), after: out.volume(),
    genusBefore: model.genus(), genusAfter: out.genus(),
    parts: out.decompose().length, partsBefore: model.decompose().length,
    spread: core.hi - core.lo, miss: surf.miss, rays: surf.total, coreMiss: core.miss,
    // axis in world space and the point where it meets the surface, for the test
    axis: o.slice(), at: [0, 1, 2].map((k) => r[k] * at[0] + u[k] * at[1] + o[k] * core.lo),
    size: [0, 1, 2].map((k) => b.max[k] - b.min[k]),
  };
}

// Example: a block 40 x 30 x 16 mm with round corners, like a small mount
export function exampleBlock(wasm) {
  const { CrossSection } = wasm;
  const sq = CrossSection.square([32, 22], true).offset(4, "Round", 2, 32);
  const m = sq.extrude(16); sq.delete();
  return m;
}

export function trisToSTL(tris) {
  const n = tris.length / 9, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
  const head = "Thread added with the free tool by Dortus, dortus.com/tools/thread-in-stl";
  for (let i = 0; i < head.length && i < 80; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const q = t * 9, w = 84 + t * 50;
    const ux = tris[q + 3] - tris[q], uy = tris[q + 4] - tris[q + 1], uz = tris[q + 5] - tris[q + 2];
    const vx = tris[q + 6] - tris[q], vy = tris[q + 7] - tris[q + 1], vz = tris[q + 8] - tris[q + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(w, nx / l, true); dv.setFloat32(w + 4, ny / l, true); dv.setFloat32(w + 8, nz / l, true);
    for (let k = 0; k < 9; k++) dv.setFloat32(w + 12 + k * 4, tris[q + k], true);
  }
  return buf;
}
