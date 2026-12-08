// Hinge box: a box and a lid with interleaved hinge knuckles and a hole for a piece of 1.75 mm filament as the pin.
// Fully in the browser (and in Node for the test). Geometry by manifold-3d (WASM).
// Frame: box from x -W/2..W/2, y 0 (back) .. D (front), z 0..H. Hinge axis along X behind the back wall,
// at y = -(R + c), z = H (the line where box and lid meet). Box knuckles are the outer segments, lid knuckles the inner ones.
// Every lid point that is not on a lid knuckle stays at least R + c from the axis, so it never meets a box knuckle;
// the knuckles of box and lid are apart along X by the clearance. So the lid swings open without touching the box.

export const DEFAULTS = { w: 60, d: 40, h: 30, lid: 12, wall: 2, clearance: 0.3, corner: 3 };
export const PIN = 1.75;          // filament pin diameter
export const PIN_PLAY = 0.35;     // hole = 1.75 + 0.35 = 2.1 mm
const SEG = 64;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// checked, rounded inputs: inner sizes w, d, box height h (inside), lid height (inside), wall, clearance, corner radius
export function clean(o) {
  const p = { ...DEFAULTS, ...o };
  const n = (v, a, b, def) => (Number.isFinite(+v) ? clamp(+v, a, b) : def);
  return {
    w: n(p.w, 20, 250, 60), d: n(p.d, 15, 250, 40), h: n(p.h, 5, 200, 30), lid: n(p.lid, 4, 60, 12),
    wall: n(p.wall, 1.2, 5, 2), clearance: n(p.clearance, 0.15, 0.8, 0.3), corner: n(p.corner, 0, 15, 3),
  };
}

// (a, b, c) -> (x = c, y = a, z = b): a 2D profile in (y, z), extruded along X
const ALONG_X = [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1];

function roundedRect(wasm, x, y, r) {
  const { CrossSection } = wasm;
  r = Math.min(r, x / 2 - 0.01, y / 2 - 0.01);
  if (r <= 0.05) return CrossSection.square([x, y], true);
  return CrossSection.square([x - 2 * r, y - 2 * r], true).offset(r, "Round", 2, SEG);
}

// open tray: outer X x Y x Z, cavity from z = wall up (open at the top)
function tray(wasm, X, Y, Z, wall, corner) {
  const outer = roundedRect(wasm, X, Y, corner).extrude(Z);
  const inner = roundedRect(wasm, X - 2 * wall, Y - 2 * wall, Math.max(corner - wall, 0)).extrude(Z).translate([0, 0, wall]);
  return outer.subtract(inner);
}

export function sizes(o) {
  const p = clean(o);
  const W = p.w + 2 * p.wall, Dp = p.d + 2 * p.wall, H = p.h + p.wall, L = p.lid + p.wall;
  const hole = PIN + PIN_PLAY;
  const R = clamp(hole / 2 + 1.8, 2.85, (L - 0.5) * 0.9);   // knuckle radius; the lid must be at least as tall as the knuckle
  const c = p.clearance;
  const flat = W - 2 * Math.min(p.corner, W / 2);            // straight part of the back wall
  const len = Math.max(Math.min(flat - 2, W * 0.8), 15);     // hinge length
  const n = len >= 45 ? 5 : 3;                                // knuckle count, box gets the outer ones
  const g = c;                                                // gap between knuckles along X
  const seg = (len - (n - 1) * g) / n;
  return { ...p, W, Dp, H, L, hole, R, c, len, n, g, seg, axis: [-(R + c), H] };
}

// one knuckle (cylinder + 45 degree web to the back wall) over x0..x1, pointing down (box) or up (lid)
function knuckle(wasm, s, x0, x1, up) {
  const { CrossSection, Manifold } = wasm;
  const [ya, za] = s.axis, R = s.R, k = Math.SQRT1_2;
  const sg = up ? 1 : -1;
  // web: from the axis to the wall at y = 0 (overlap 0.4 into the wall), tangent at 45 degrees below (box) or above (lid)
  const ty = ya - k * R, tz = za + sg * k * R;                 // tangent point
  const wz = tz + sg * (0.4 - ty);                              // where the 45 degree line meets y = 0.4
  let pts = [[0.4, za], [ya, za], [ty, tz], [0.4, wz]];
  if (up) pts = pts.reverse();
  const web = new CrossSection([pts], "NonZero");
  const prof = web.add(CrossSection.circle(R, SEG).translate([ya, za]));
  let m = prof.extrude(x1 - x0).transform(ALONG_X).translate([x0, 0, 0]);
  // keep it inside the part height: the box web not below the floor, the lid web not above the lid top
  const lo = up ? -50 : 0, hi = up ? s.H + s.L : s.H + 50;
  m = m.intersect(Manifold.cube([x1 - x0 + 2, 60 + s.R * 4, hi - lo], false).translate([x0 - 1, -30 - s.R * 4, lo]));
  return m;
}

function pinHole(wasm, s) {
  const { CrossSection } = wasm;
  return CrossSection.circle(s.hole / 2, 32).translate(s.axis).extrude(s.W + 4).transform(ALONG_X).translate([-s.W / 2 - 2, 0, 0]);
}

// Build both parts in the closed position (lid on top). Returns { box, lid, sizes }.
export function makeBox(wasm, o) {
  const s = sizes(o);
  let box = tray(wasm, s.W, s.Dp, s.H, s.wall, s.corner).translate([0, s.Dp / 2, 0]);
  let lid = tray(wasm, s.W, s.Dp, s.L, s.wall, s.corner).mirror([0, 0, 1]).translate([0, s.Dp / 2, s.H + s.L]);
  const x0 = -s.len / 2;
  for (let i = 0; i < s.n; i++) {
    const a = x0 + i * (s.seg + s.g), b = a + s.seg;
    if (i % 2 === 0) box = box.add(knuckle(wasm, s, a, b, false));
    else lid = lid.add(knuckle(wasm, s, a, b, true));
  }
  const hole = pinHole(wasm, s);
  box = box.subtract(hole); lid = lid.subtract(hole);
  return { box, lid, sizes: s };
}

// lid turned open by deg around the hinge axis (front goes up), for the swing test and the view
export function openLid(lid, s, deg) {
  const [ya, za] = s.axis;
  return lid.translate([0, -ya, -za]).rotate([deg, 0, 0]).translate([0, ya, za]);
}

// lid ready to print: flipped onto its top face, standing on z = 0
export function lidForPrint(lid, s) {
  return lid.rotate([180, 0, 0]).translate([0, s.Dp, s.H + s.L]);
}

export function meshToSTL(m) {
  const mesh = m.getMesh(), np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts;
  const nt = tv.length / 3, buf = new ArrayBuffer(84 + nt * 50), dv = new DataView(buf);
  dv.setUint32(80, nt, true);
  let o = 84;
  for (let t = 0; t < nt; t++) {
    const P = [0, 1, 2].map((k) => { const i = tv[t * 3 + k] * np; return [vp[i], vp[i + 1], vp[i + 2]]; });
    const u = P[1].map((v, i) => v - P[0][i]), w = P[2].map((v, i) => v - P[0][i]);
    let nx = u[1] * w[2] - u[2] * w[1], ny = u[2] * w[0] - u[0] * w[2], nz = u[0] * w[1] - u[1] * w[0];
    const l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true); o += 12;
    for (const p of P) { dv.setFloat32(o, p[0], true); dv.setFloat32(o + 4, p[1], true); dv.setFloat32(o + 8, p[2], true); o += 12; }
    o += 2;
  }
  return buf;
}
