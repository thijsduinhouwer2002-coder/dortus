// Pin and connector maker: pins, a matching hole shape and a small fit test block.
// Runs fully in the browser (and in Node for the test). Geometry by manifold-3d (WASM).
// Defaults match the free split tool and Click Cuts for Blender: 5 mm pin, 12 mm long, 0.20 mm clearance,
// holes half the pin length plus 0.3 mm deep, D-pin flat at 0.35 x diameter from the axis.

export const LIMITS = {
  d: [2, 20], length: [4, 60], clearance: [0, 1], count: [1, 50],
};
export const D_FLAT = 0.35;
const SEG = 48;

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));

export function cleanOptions(o) {
  const shape = ["round", "d", "square"].includes(o.shape) ? o.shape : "round";
  const d = clamp(+o.d || 5, LIMITS.d);
  const length = clamp(+o.length || 12, LIMITS.length);
  const clearance = clamp(o.clearance === "" || o.clearance == null || !Number.isFinite(+o.clearance) ? 0.2 : +o.clearance, LIMITS.clearance);
  const count = Math.round(clamp(+o.count || 1, LIMITS.count));
  return { shape, d, length, clearance, count };
}

function dProfile(CrossSection, r, flat, n = SEG) {
  const a0 = Math.acos(Math.max(-1, Math.min(1, flat / r)));
  const pts = [];
  for (let k = 0; k <= n; k++) {
    const a = a0 + ((2 * Math.PI - 2 * a0) * k) / n;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return CrossSection.ofPolygons([pts]);
}

// Cross section of the pin (grow = 0) or of the hole (grow = clearance), centered on the axis.
export function profile(wasm, shape, d, grow = 0) {
  const { CrossSection } = wasm;
  if (shape === "d") return dProfile(CrossSection, d / 2 + grow, D_FLAT * d + grow);
  if (shape === "square") return CrossSection.square([d + 2 * grow, d + 2 * grow], true);
  return CrossSection.circle(d / 2 + grow, SEG);
}

// One pin standing on z = 0, with a small chamfer on both ends so it starts easily in the hole.
export function pinSolid(wasm, o) {
  const { Manifold } = wasm;
  const prof = profile(wasm, o.shape, o.d);
  const c = Math.min(0.5, o.d * 0.1, o.length * 0.1);
  const k = (o.d - 2 * c) / o.d; // the chamfer shrinks the end face to this share
  const mid = Manifold.extrude(prof, o.length - 2 * c).translate([0, 0, c]);
  const top = Manifold.extrude(prof, c, 0, 0, [k, k]).translate([0, 0, o.length - c]);
  const bot = Manifold.extrude(prof, c, 0, 0, [k, k]).mirror([0, 0, 1]).translate([0, 0, c]);
  return Manifold.union([bot, mid, top]);
}

// Hole shape for a slicer or CAD program: one solid as long as both holes together (pin length + 0.6 mm),
// centered on z = 0. Put its middle on the seam between two parts and subtract it from both.
export function holeShape(wasm, o, clearance = o.clearance) {
  const { Manifold } = wasm;
  const depth = o.length / 2 + 0.3;
  return Manifold.extrude(profile(wasm, o.shape, o.d, clearance), 2 * depth).translate([0, 0, -depth]);
}

// Fit test block: three holes with clearance -0.1, yours, +0.1 mm (yours, +0.1, +0.2 when yours is under 0.1),
// each as deep as one real hole. Dots next to each hole count from tight (1 dot) to loose (3 dots).
export function testBlock(wasm, o) {
  const { Manifold } = wasm;
  const depth = o.length / 2 + 0.3;
  const floor = 2;
  const c = o.clearance;
  const clears = (c < 0.1 ? [c, c + 0.1, c + 0.2] : [c - 0.1, c, c + 0.1]).map((v) => Math.round(v * 1000) / 1000);
  const holeW = o.d + 2 * clears[2];
  const pitch = holeW + Math.max(3, o.d * 0.6);
  const wall = Math.max(2.4, o.d * 0.4);
  const dotR = Math.max(0.5, Math.min(1.0, o.d * 0.2));
  const dotRow = 2 * dotR + 1.2;
  const w = 3 * pitch - (pitch - holeW) + 2 * wall;
  const dp = holeW + 2 * wall + dotRow;
  const h = depth + floor;
  let block = Manifold.cube([w, dp, h]);
  const cuts = [];
  for (let i = 0; i < 3; i++) {
    const x = wall + holeW / 2 + i * pitch;
    const y = wall + holeW / 2 + dotRow;
    cuts.push(Manifold.extrude(profile(wasm, o.shape, o.d, clears[i]), depth + 1).translate([x, y, floor]));
    for (let j = 0; j <= i; j++) {
      const dx = (j - i / 2) * (2 * dotR + 0.8);
      cuts.push(Manifold.sphere(dotR, 16).translate([x + dx, wall * 0.6 + dotR, h]));
    }
  }
  block = block.subtract(Manifold.union(cuts));
  return { solid: block, clears, yours: clears.indexOf(Math.round(c * 1000) / 1000), size: [w, dp, h] };
}

// Several pins standing on the bed in a grid, 3 mm apart.
export function pinGrid(wasm, o) {
  const { Manifold } = wasm;
  const one = pinSolid(wasm, o);
  const cols = Math.ceil(Math.sqrt(o.count));
  const step = o.d + 3;
  const all = [];
  for (let i = 0; i < o.count; i++) all.push(one.translate([(i % cols) * step, Math.floor(i / cols) * step, 0]));
  return { one, all: Manifold.compose(all) };
}

export function makeSet(wasm, raw) {
  const o = cleanOptions(raw);
  const pins = pinGrid(wasm, o);
  const hole = holeShape(wasm, o);
  const block = testBlock(wasm, o);
  return { o, pins, hole, block };
}

export function fileTag(o) {
  const n = (v) => String(+v.toFixed(2)).replace(".", "p");
  return `${o.shape === "d" ? "dpin" : o.shape === "square" ? "square" : "round"}_${n(o.d)}mm_x${n(o.length)}`;
}
