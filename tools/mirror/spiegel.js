// Mirror math for /tools/mirror/. Runs in the browser and in Node (the test). Triangle soup: 9 floats per triangle, mm.
// A mirror turns a model inside out unless the order of the corners of every triangle is swapped too. We swap them.

export const AXES = ["X", "Y", "Z"];

export function extents(tris) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i++) { const k = i % 3, v = tris[i]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  return { min, max, size: min.map((v, k) => max[k] - v) };
}

// Mirror across the plane axis = plane (k = 0, 1, 2). Corners 2 and 3 of every triangle swap places.
export function mirrorAt(tris, k, plane) {
  const out = new Float32Array(tris.length);
  for (let t = 0; t < tris.length; t += 9) {
    for (const [to, from] of [[0, 0], [3, 6], [6, 3]]) {
      for (let j = 0; j < 3; j++) out[t + to + j] = tris[t + from + j];
      out[t + to + k] = 2 * plane - tris[t + from + k];
    }
  }
  return out;
}

// Mirrored copy that stays where the model was (mirror through its own middle).
export function mirrorInPlace(tris, k) {
  const { min, max } = extents(tris);
  return mirrorAt(tris, k, (min[k] + max[k]) / 2);
}

// Left and right: the model plus its mirror image next to it, `gap` mm apart, in one file.
// X and Y: the mirror image sits next to the model along that axis. Z: the mirror image is upside down by nature,
// so it goes next to the model along X, on the same bed level (same lowest point), not floating above it.
export function mirrorPair(tris, k, gap) {
  const { min, max } = extents(tris);
  let m;
  if (k === 2) {
    m = mirrorAt(tris, 2, (min[2] + max[2]) / 2); // same box, so the same lowest point
    const dx = max[0] - min[0] + gap;
    for (let i = 0; i < m.length; i += 3) m[i] += dx;
  } else m = mirrorAt(tris, k, max[k] + gap / 2);
  const out = new Float32Array(tris.length * 2);
  out.set(tris, 0); out.set(m, tris.length);
  return out;
}

// For "make a half whole": which side of the model is cut flat? Area of triangles that lie in the low or the high
// plane of axis k and face outwards. The bigger one is the cut. Returns { side: "low" | "high", low, high } (mm2).
export function flatSide(tris, k, tol = 0.01) {
  const { min, max, size } = extents(tris);
  const eps = Math.max(tol, size[k] * 1e-5);
  let low = 0, high = 0;
  for (let t = 0; t < tris.length; t += 9) {
    const a = [tris[t], tris[t + 1], tris[t + 2]], b = [tris[t + 3], tris[t + 4], tris[t + 5]], c = [tris[t + 6], tris[t + 7], tris[t + 8]];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const area = Math.hypot(...n) / 2;
    if (!(area > 0)) continue;
    const along = n[k] / (2 * area); // +1 or -1 when the triangle faces straight along the axis
    if (along < -0.999 && [a, b, c].every((p) => Math.abs(p[k] - min[k]) <= eps)) low += area;
    if (along > 0.999 && [a, b, c].every((p) => Math.abs(p[k] - max[k]) <= eps)) high += area;
  }
  return { side: high > low ? "high" : "low", low, high };
}

// Is the flat side on axis k small next to the model itself? Where a model was cut in half, the cut is about as big as
// the widest slice of the model along that axis. A small flat spot (the flat top of a dome, say) is not a cut, and
// mirroring across it gives an odd shape. Small = under `ratio` of the widest of 15 slices along axis k.
// `man` is the model as a Manifold. Returns { small, widest } (mm2).
export function smallCut(man, k, area, ratio = 0.25) {
  const r = k === 2 ? man : man.rotate(k === 0 ? [0, -90, 0] : [90, 0, 0]); // turn axis k to Z, low stays low
  const bb = r.boundingBox(), lo = bb.min[2], hi = bb.max[2], n = 15;
  let widest = 0;
  for (let i = 0; i < n; i++) {
    const cs = r.slice(lo + ((i + 0.5) / n) * (hi - lo));
    widest = Math.max(widest, cs.area());
    cs.delete();
  }
  if (r !== man) r.delete();
  return { small: widest > 0 && area < ratio * widest, widest };
}

// The mirror image for "make a half whole": mirrored across the flat side, so the two halves touch there.
export function mirrorHalf(tris, k, side) {
  const { min, max } = extents(tris);
  return mirrorAt(tris, k, side === "high" ? max[k] : min[k]);
}

// "Make a half whole" without a boolean: drop the triangles that lie in the cut plane, add the mirror image without
// them too. Points on the cut plane mirror onto themselves exactly, so the two open edges meet and close the model.
// (A Manifold union of two halves that touch exactly can leave a pinch where they meet; this way it cannot.)
export function joinHalf(tris, k, side, tol = 0.01) {
  const { min, max, size } = extents(tris);
  const plane = side === "high" ? max[k] : min[k], eps = Math.max(tol, size[k] * 1e-5);
  const keep = [];
  for (let t = 0; t < tris.length; t += 9) {
    if (Math.abs(tris[t + k] - plane) <= eps && Math.abs(tris[t + 3 + k] - plane) <= eps && Math.abs(tris[t + 6 + k] - plane) <= eps) continue;
    for (let j = 0; j < 9; j++) keep.push(tris[t + j]);
  }
  const a = new Float32Array(keep);
  // snap points that sit on the cut plane exactly onto it, so they mirror onto themselves
  for (let i = k; i < a.length; i += 3) if (Math.abs(a[i] - plane) <= eps) a[i] = plane;
  const b = mirrorAt(a, k, plane);
  for (let i = k; i < b.length; i += 3) if (Math.abs(b[i] - plane) <= eps) b[i] = plane;
  const out = new Float32Array(a.length * 2);
  out.set(a, 0); out.set(b, a.length);
  return out;
}

// Signed volume (mm3) straight from the triangles: positive when the model faces outwards, negative when inside out.
export function signedVolume(tris) {
  let v = 0;
  for (let i = 0; i < tris.length; i += 9) {
    const ax = tris[i], ay = tris[i + 1], az = tris[i + 2], bx = tris[i + 3], by = tris[i + 4], bz = tris[i + 5], cx = tris[i + 6], cy = tris[i + 7], cz = tris[i + 8];
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return v / 6;
}

// Manifold result to a triangle soup
export function manifoldToTris(m) {
  const mesh = m.getMesh(), np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts;
  const out = new Float32Array(tv.length * 3);
  for (let i = 0; i < tv.length; i++) for (let j = 0; j < 3; j++) out[i * 3 + j] = vp[tv[i] * np + j];
  return out;
}

export function trisToSTL(tris) {
  const n = tris.length / 9, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
  const head = "Mirrored with the free STL mirror tool by Dortus, dortus.com/tools/mirror";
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
