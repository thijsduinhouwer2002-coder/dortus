// Thread maker: bolt or threaded rod, nut, a fit test with three nuts and a threaded hole shape.
// Runs fully in the browser (and in Node for the test). Geometry by manifold-3d (WASM).
// Thread form: ISO metric basic profile (60 degree flanks, flat crest P/8 at the major diameter,
// flat root P/4 at the minor diameter D - 1.0825 P). The nut gets the same profile, moved outward by your clearance.
// The helix is made by extruding one cross section with a twist of 360 degrees per pitch, mirrored to a right-hand thread.

// ISO 261/262 coarse pitch, ISO 4032 nut (across flats s, height m), ISO 4017 bolt head height k.
export const SIZES = {
  M3: { d: 3, p: 0.5, s: 5.5, m: 2.4, k: 2 },
  M4: { d: 4, p: 0.7, s: 7, m: 3.2, k: 2.8 },
  M5: { d: 5, p: 0.8, s: 8, m: 4.7, k: 3.5 },
  M6: { d: 6, p: 1, s: 10, m: 5.2, k: 4 },
  M8: { d: 8, p: 1.25, s: 13, m: 6.8, k: 5.3 },
  M10: { d: 10, p: 1.5, s: 16, m: 8.4, k: 6.4 },
  M12: { d: 12, p: 1.75, s: 18, m: 10.8, k: 7.5 },
  M16: { d: 16, p: 2, s: 24, m: 14.8, k: 10 },
  M20: { d: 20, p: 2.5, s: 30, m: 18, k: 12.5 },
  M24: { d: 24, p: 3, s: 36, m: 21.5, k: 15 },
  M30: { d: 30, p: 3.5, s: 46, m: 25.6, k: 18.7 },
};
export const LIMITS = { d: [3, 60], p: [0.5, 6], length: [4, 150], clearance: [0, 1] };
const TOL = 0.02; // mm: largest gap between the true helix and the slices

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
const num = (v, def) => (v === "" || v == null || !Number.isFinite(+v) ? def : +v);
const r2 = (v) => Math.round(v * 100) / 100;

export function cleanOptions(o) {
  const size = o.size in SIZES || o.size === "custom" ? o.size : "M8";
  let d, p, s, m, k;
  if (size === "custom") {
    d = clamp(num(o.d, 8), LIMITS.d);
    // the teeth must stay smaller than the bolt: pitch at most d / 4
    p = clamp(num(o.p, 1.25), [LIMITS.p[0], Math.min(LIMITS.p[1], d / 4)]);
    s = r2(1.5 * d + 1); m = r2(0.85 * d); k = r2(0.62 * d);
  } else ({ d, p, s, m, k } = SIZES[size]);
  // the chamfers need room: at least 3 pitches of thread (and 4 mm)
  const length = clamp(num(o.length, 20), [Math.max(LIMITS.length[0], Math.ceil(3 * p)), LIMITS.length[1]]);
  // the clearance moves the nut thread outward; past half the thread depth the nut has too little left to grip
  const maxClear = maxClearance(p);
  const asked = clamp(num(o.clearance, 0.2), LIMITS.clearance);
  const clearance = Math.min(asked, maxClear);
  const head = o.head === "none" ? "none" : "hex";
  return { size, d, p, s, m, k, length, clearance, head, maxClear, capped: asked > maxClear };
}

export const minorDia = (d, p) => d - 1.0825 * p;
// thread depth is 0.5413 x pitch; the clearance may use at most half of it (M3: 0.13 mm, M6: 0.27 mm)
export const maxClearance = (p) => Math.floor(0.5413 * p * 50) / 100;
// fit test step: 0.1 mm, smaller for fine threads so all three nuts still grip
export const fitStep = (p) => Math.min(0.1, Math.floor((maxClearance(p) / 3) * 100) / 100);
export const name = (o) => (o.size === "custom" ? `M${r2(o.d)}x${r2(o.p)}` : o.size);

// Radius of the thread surface at axial position u (one pitch long, periodic).
// u = 0 is the middle of the crest. grow moves the whole profile outward (nut clearance).
function radiusAt(u, d, p, grow) {
  const R = d / 2 + grow, r = minorDia(d, p) / 2 + grow;
  const t = ((u / p) % 1 + 1) % 1; // 0..1
  const crest = 1 / 16, flank = 5 / 16; // half crest P/16 each side, flank 5P/16, root P/4
  let f; // 1 at the crest, 0 at the root
  if (t <= crest || t >= 1 - crest) f = 1;
  else if (t <= crest + flank) f = 1 - (t - crest) / flank;
  else if (t < 1 - crest - flank) f = 0;
  else f = (t - (1 - crest - flank)) / flank;
  return r + (R - r) * f;
}

// Cross section at z = 0 of a right-hand thread; extruded with twist 360 * h / p it gives the helix.
// Points per turn: 48 or 96, both put the profile corners (steps of P/16) exactly on a point.
// The flat triangles between points cut inside the true round shape; each point is pushed out by half that
// chord gap (k), so the printed thread is on average the true size instead of always a bit thin.
function threadSection(wasm, d, p, grow, perTurn) {
  const N = d / 2 + grow < 5 ? 48 : 96;
  const half = (Math.PI / N + Math.PI / perTurn) / 2; // half the widest angle a triangle spans
  const k = 2 / (1 + Math.cos(half));
  const pts = [];
  for (let i = 0; i < N; i++) {
    const a = (2 * Math.PI * i) / N;
    const rr = k * radiusAt(-(i / N) * p, d, p, grow);
    pts.push([rr * Math.cos(a), rr * Math.sin(a)]);
  }
  return wasm.CrossSection.ofPolygons([pts]);
}

// Threaded cylinder from z = 0 to z = h.
export function threadSolid(wasm, d, p, h, grow = 0) {
  const turns = h / p;
  const R = d / 2 + grow;
  const perTurn = Math.min(96, Math.max(16, Math.ceil(Math.PI / Math.acos(1 - TOL / R))));
  const div = Math.max(4, Math.ceil(turns * perTurn));
  // the twisted extrude comes out left-handed; mirroring in x makes it a normal right-hand thread (checked in the test)
  return wasm.Manifold.extrude(threadSection(wasm, d, p, grow, perTurn), h, div, -360 * turns).mirror([1, 0, 0]);
}

function hexPrism(wasm, s, h) {
  const R = s / Math.sqrt(3); // corner radius of a hexagon with across flats s
  const prism = wasm.Manifold.extrude(wasm.CrossSection.circle(R, 6), h);
  // small 30 degree style chamfer on both faces, like a real nut: cut the corners with two cones
  const c = Math.min(0.15 * s, h / 2.5);
  const top = wasm.Manifold.cylinder(h / 2, R + c * 2, s / 2, 96).translate([0, 0, h / 2]);
  const bot = wasm.Manifold.cylinder(h / 2, s / 2, R + c * 2, 96);
  return prism.intersect(wasm.Manifold.union([top, bot]));
}

// Bolt: hex head on the bed (z = 0..k) and the thread above it, with a 45 degree chamfered tip
// so the nut starts easily. Or a threaded rod, chamfered on both ends.
export function bolt(wasm, o) {
  const { Manifold } = wasm;
  const R = o.d / 2, rIn = minorDia(o.d, o.p) / 2 - 0.05;
  const base = o.head === "hex" ? o.k : 0;
  const top = base + o.length;
  const ch = R - rIn + 0.1; // chamfer height: from a little past the crest down to just under the root
  const wide = R + 1;
  // the straight part overlaps the chamfer cones by 0.01 mm, so they join into one solid (no face-to-face touch)
  const e = 0.01;
  const keep = [null, Manifold.cylinder(ch, rIn + ch, rIn, 96).translate([0, 0, top - ch])];
  if (o.head === "none") {
    keep[0] = Manifold.cylinder(o.length - 2 * ch + 2 * e, wide, wide, 32).translate([0, 0, ch - e]);
    keep.push(Manifold.cylinder(ch, rIn, rIn + ch, 96));
  }
  // with a head the thread starts half a pitch inside it, so head and thread are one solid
  const sunk = o.head === "hex" ? o.p / 2 : 0;
  if (sunk) keep[0] = Manifold.cylinder(top - ch - base + sunk + e, wide, wide, 32).translate([0, 0, base - sunk]);
  const th = threadSolid(wasm, o.d, o.p, o.length + sunk).translate([0, 0, base - sunk]).intersect(Manifold.union(keep));
  if (o.head === "none") return th;
  return Manifold.union([hexPrism(wasm, o.s, o.k), th]);
}

// Nut: hex, thread grown by the clearance, chamfered on both faces.
export function nut(wasm, o, clearance = o.clearance, height = o.m) {
  const { Manifold } = wasm;
  const R = o.d / 2 + clearance;
  const body = hexPrism(wasm, o.s, height);
  const cutter = threadSolid(wasm, o.d, o.p, height + 2 * o.p, clearance).translate([0, 0, -o.p]);
  const c = Math.min(o.p * 0.6, height / 4);
  const sinkB = Manifold.cylinder(c + 0.01, R + c, R - 0.01, 96).translate([0, 0, -0.01]);
  const sinkT = Manifold.cylinder(c + 0.01, R - 0.01, R + c, 96).translate([0, 0, height - c]);
  return body.subtract(Manifold.union([cutter, sinkB, sinkT]));
}

// Fit test: three short nuts side by side on one strip: one step tighter, yours, one step looser, kept between
// 0 and the largest clearance for this pitch (then yours sits at one end). Dots on the strip count from tight (1) to loose (3).
export function fitTest(wasm, o) {
  const { Manifold } = wasm;
  const c = o.clearance;
  const st = fitStep(o.p);
  // yours in the middle; shift up near 0, shift down near the cap (st is at most a third of the cap, so it fits)
  let steps = [-1, 0, 1];
  if (c - st < 0) steps = [0, 1, 2];
  else if (c + st > o.maxClear + 1e-9) steps = [-2, -1, 0];
  const clears = steps.map((k) => Math.round((c + k * st) * 1000) / 1000);
  const h = Math.max(3 * o.p, Math.min(o.m, 4 * o.p + 1)); // a few turns is enough to feel the fit
  const pitch = o.s + 3;
  const parts = [];
  const dotR = Math.max(0.6, Math.min(1.2, o.s * 0.06));
  const stripW = 2 * dotR + 3;
  const strip = Manifold.cube([2 * pitch + o.s / 2 + o.s / 2 + 4, stripW, Math.min(2, h)]).translate([-o.s / 2 - 2, -o.s / 2 - stripW + 0.5, 0]);
  let base = strip;
  const dots = [];
  for (let i = 0; i < 3; i++) {
    parts.push(nut(wasm, o, clears[i], h).translate([i * pitch, 0, 0]));
    for (let j = 0; j <= i; j++) {
      const dx = (j - i / 2) * (2 * dotR + 0.8);
      dots.push(Manifold.sphere(dotR, 16).translate([i * pitch + dx, -o.s / 2 - stripW / 2 + 0.5, Math.min(2, h)]));
    }
  }
  base = base.subtract(Manifold.union(dots));
  // the strip must not close the threads: cut the thread holes through it again
  const holes = clears.map((cl, i) => Manifold.cylinder(h + 2, o.d / 2 + cl + o.p, o.d / 2 + cl + o.p, 64).translate([i * pitch, 0, -1]));
  base = base.subtract(Manifold.union(holes));
  return { solid: Manifold.union([base, ...parts]), clears, yours: clears.indexOf(Math.round(c * 1000) / 1000), h };
}

// Threaded hole shape for CAD or a slicer: the nut thread at your clearance, as long as the bolt thread, z = 0 up.
export function holeShape(wasm, o) {
  return threadSolid(wasm, o.d, o.p, o.length, o.clearance);
}

export function makeSet(wasm, raw) {
  const o = cleanOptions(raw);
  return { o, bolt: bolt(wasm, o), nut: nut(wasm, o), test: fitTest(wasm, o), hole: holeShape(wasm, o) };
}

export function fileTag(o) {
  return `${name(o).replace(".", "p")}_x${String(r2(o.length)).replace(".", "p")}`;
}
