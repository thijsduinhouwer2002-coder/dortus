// Lithophane math for /tools/lithophane/: grey values in, a closed triangle mesh out.
// No browser APIs here, so the Node test checks exactly the triangles the page downloads.
//
// gray: Float32Array of cols*rows values from 0 (black) to 1 (white), row 0 = top of the picture.
// Dark becomes thick (lets little light through), white becomes thin.
// Shapes: "flat" lies on the bed with the relief on top; "curved" is a standing arc
// (cylinder around the Z axis), relief on the outside, picture bottom on the bed; "lamp" is a full
// closed tube with a solid floor, for an LED tea light inside (buildLamp).

export function thicknessMap(gray, cols, rows, o) {
  const { thin, thick, frame = 0, pixel, sides = true } = o;
  const fr = Math.max(0, Math.round(frame / pixel));
  const t = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const k = j * cols + i;
    const edge = j < fr || j >= rows - fr || (sides && (i < fr || i >= cols - fr));
    const g = Math.min(1, Math.max(0, gray[k]));
    t[k] = edge ? thick : thin + (1 - g) * (thick - thin);
  }
  return t;
}

// grid size for a picture of w x h pixels at a print width in mm: at most maxPts points on the
// longest side (also for a tall photo), points at least minPixel mm apart, so the file stays small
export function gridFor(w, h, widthMm, maxPts = 400, minPixel = 0.2) {
  const heightWanted = (widthMm * h) / w;
  const longMm = Math.max(widthMm, heightWanted);
  const pixel = Math.max(minPixel, longMm / (maxPts - 1));
  const cols = Math.min(maxPts, Math.max(3, Math.round(widthMm / pixel) + 1));
  const px = widthMm / (cols - 1);
  const rows = Math.min(maxPts, Math.max(2, Math.round(heightWanted / px) + 1));
  return { cols, rows, pixel: px, heightMm: (rows - 1) * px };
}

// brightness (-1 to 1, 0 = as is) and contrast (0.2 to 3, 1 = as is) on grey values 0..1
export function adjust(gray, brightness = 0, contrast = 1) {
  const out = new Float32Array(gray.length);
  for (let n = 0; n < gray.length; n++) out[n] = Math.min(1, Math.max(0, (gray[n] - 0.5) * contrast + 0.5 + brightness * 0.5));
  return out;
}

// build the closed mesh; returns Float32Array of triangles (9 floats each), outward facing
export function buildMesh(t, cols, rows, o) {
  const { pixel, shape = "flat", arc = 120 } = o;
  const W = (cols - 1) * pixel, H = (rows - 1) * pixel;
  let pos; // (u index, v index, depth) -> [x, y, z]; depth 0 = back, d = front
  if (shape === "curved") {
    const ang = (Math.min(300, Math.max(10, arc)) * Math.PI) / 180;
    const R = W / ang; // the back (inside) has the picture width as its arc length
    pos = (i, j, d) => {
      const a = -ang / 2 + (i / (cols - 1)) * ang, r = R + d;
      return [r * Math.sin(a), -r * Math.cos(a), (rows - 1 - j) * pixel];
    };
  } else {
    pos = (i, j, d) => [i * pixel - W / 2, (rows - 1 - j) * pixel - H / 2, d];
  }
  const out = [];
  const tri = (a, b, c) => out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  const F = (i, j) => pos(i, j, t[j * cols + i]); // front (relief)
  const B = (i, j) => pos(i, j, 0); // back (smooth)
  // front: full grid, split each cell along the shorter diagonal
  for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
    const a = F(i, j), b = F(i + 1, j), c = F(i + 1, j + 1), d = F(i, j + 1);
    const ac = Math.abs(t[j * cols + i] - t[(j + 1) * cols + i + 1]);
    const bd = Math.abs(t[j * cols + i + 1] - t[(j + 1) * cols + i]);
    if (ac <= bd) { tri(a, b, c); tri(a, c, d); } else { tri(a, b, d); tri(b, c, d); }
  }
  // back: one strip per column (a column is a straight line, also on the arc); the first and last
  // strip fan out to every point of the side edge, so there are no gaps against the side walls
  const R0 = 0, R1 = rows - 1;
  for (let i = 0; i < cols - 1; i++) {
    if (i === 0) {
      const apex = B(1, R0);
      for (let j = 0; j < rows - 1; j++) tri(apex, B(0, j), B(0, j + 1));
      tri(apex, B(0, R1), B(1, R1));
    } else if (i === cols - 2) {
      const apex = B(i, R1);
      for (let j = 0; j < rows - 1; j++) tri(apex, B(i + 1, j + 1), B(i + 1, j));
      tri(apex, B(i + 1, R0), B(i, R0));
    } else {
      tri(B(i, R0), B(i, R1), B(i + 1, R1));
      tri(B(i, R0), B(i + 1, R1), B(i + 1, R0));
    }
  }
  // side walls
  for (let i = 0; i < cols - 1; i++) {
    tri(B(i, R0), B(i + 1, R0), F(i + 1, R0)); tri(B(i, R0), F(i + 1, R0), F(i, R0)); // picture top edge
    tri(B(i, R1), F(i + 1, R1), B(i + 1, R1)); tri(B(i, R1), F(i, R1), F(i + 1, R1)); // picture bottom edge
  }
  for (let j = 0; j < rows - 1; j++) {
    tri(B(0, j), F(0, j + 1), B(0, j + 1)); tri(B(0, j), F(0, j), F(0, j + 1)); // left edge
    const c = cols - 1;
    tri(B(c, j), B(c, j + 1), F(c, j + 1)); tri(B(c, j), F(c, j + 1), F(c, j)); // right edge
  }
  let m = new Float32Array(out);
  if (signedVolume(m) < 0) flip(m);
  // stand on the bed: lowest z = 0
  let zmin = Infinity;
  for (let k = 2; k < m.length; k += 3) zmin = Math.min(zmin, m[k]);
  for (let k = 2; k < m.length; k += 3) m[k] -= zmin;
  return m;
}

// Lamp: the picture wraps once around a tube (column i at angle 2*pi*i/cols - pi, the last column meets
// the first, so there is no seam edge). Inside radius rIn, relief on the outside, a solid floor of
// floor mm at the bottom. Picture bottom sits on top of the floor. One closed surface:
// outer relief, outer skirt down to the bed, bottom disc, floor top disc, inside wall, top ring.
export function buildLamp(t, cols, rows, o) {
  const { pixel, rIn, floor = 2 } = o;
  const H = (rows - 1) * pixel, z0 = floor, z1 = floor + H;
  // middle of the picture faces the front (-Y), the place where its edges meet is at the back
  const ang = (i) => (2 * Math.PI * (i % cols)) / cols - Math.PI;
  const at = (i, r, z) => { const a = ang(i); return [r * Math.sin(a), -r * Math.cos(a), z]; };
  const F = (i, j) => at(i, rIn + t[j * cols + (i % cols)], z1 - j * pixel); // outer relief
  const Ib = (i) => at(i, rIn, z0), It = (i) => at(i, rIn, z1); // inside wall bottom and top
  const S = (i) => at(i, rIn + t[(rows - 1) * cols + (i % cols)], 0); // outer skirt on the bed
  const out = [];
  const tri = (a, b, c) => out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  const C0 = [0, 0, 0], C1 = [0, 0, z0];
  for (let i = 0; i < cols; i++) {
    const n = i + 1;
    // outer relief, seen from outside: going right = growing i, going down = growing j
    for (let j = 0; j < rows - 1; j++) {
      const a = F(i, j), b = F(n, j), c = F(n, j + 1), d = F(i, j + 1);
      const ac = Math.abs(t[j * cols + i] - t[(j + 1) * cols + (n % cols)]);
      const bd = Math.abs(t[j * cols + (n % cols)] - t[(j + 1) * cols + i]);
      if (ac <= bd) { tri(a, d, c); tri(a, c, b); } else { tri(a, d, b); tri(b, d, c); }
    }
    const L = rows - 1;
    tri(F(i, L), S(i), S(n)); tri(F(i, L), S(n), F(n, L)); // skirt
    tri(C0, S(n), S(i)); // bottom disc, faces down
    tri(C1, Ib(i), Ib(n)); // floor top, faces up
    tri(Ib(i), It(i), It(n)); tri(Ib(i), It(n), Ib(n)); // inside wall, faces the middle
    tri(It(i), F(i, 0), F(n, 0)); tri(It(i), F(n, 0), It(n)); // top ring
  }
  const m = new Float32Array(out);
  if (signedVolume(m) < 0) flip(m);
  return m;
}

export function flip(m) {
  for (let k = 0; k < m.length; k += 9) for (let c = 0; c < 3; c++) { const s = m[k + 3 + c]; m[k + 3 + c] = m[k + 6 + c]; m[k + 6 + c] = s; }
  return m;
}

export function signedVolume(m) {
  let v = 0;
  for (let k = 0; k < m.length; k += 9) {
    const ax = m[k], ay = m[k + 1], az = m[k + 2], bx = m[k + 3], by = m[k + 4], bz = m[k + 5], cx = m[k + 6], cy = m[k + 7], cz = m[k + 8];
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return v / 6;
}

export function extents(m) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < m.length; k += 3) for (let c = 0; c < 3; c++) { const v = m[k + c]; if (v < min[c]) min[c] = v; if (v > max[c]) max[c] = v; }
  return { min, max, size: max.map((v, c) => v - min[c]) };
}

// estimate of how the print looks with a light behind it: light through plastic drops off with
// thickness; this is only a picture on screen, the real result depends on filament and light
export function backlit(t, thin, thick, k = 1.2) {
  const out = new Uint8ClampedArray(t.length);
  const lo = Math.exp(-k * thick), hi = Math.exp(-k * thin);
  for (let n = 0; n < t.length; n++) out[n] = Math.round((255 * (Math.exp(-k * t[n]) - lo)) / (hi - lo || 1));
  return out;
}

export function trisToSTL(m) {
  const n = m.length / 9, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
  const head = "Lithophane by dortus.com/tools/lithophane/";
  for (let i = 0; i < head.length; i++) dv.setUint8(i, head.charCodeAt(i));
  dv.setUint32(80, n, true);
  let o = 84;
  for (let k = 0; k < m.length; k += 9) {
    const ux = m[k + 3] - m[k], uy = m[k + 4] - m[k + 1], uz = m[k + 5] - m[k + 2];
    const vx = m[k + 6] - m[k], vy = m[k + 7] - m[k + 1], vz = m[k + 8] - m[k + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true); o += 12;
    for (let c = 0; c < 9; c++, o += 4) dv.setFloat32(o, m[k + c], true);
    dv.setUint16(o, 0, true); o += 2;
  }
  return buf;
}
