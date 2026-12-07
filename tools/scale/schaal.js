// Scale tool math. Runs in the browser and in Node (the test). Triangle soup: 9 floats per triangle, mm.
export const MARGIN = 2; // mm free on every side of the bed, the same as the splitter

export function extents(tris) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i++) { const k = i % 3, v = tris[i]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  return { min, max, size: min.map((v, k) => max[k] - v) };
}

// Scale around the lowest corner of the model, so it keeps standing where it stood.
export function scaleTris(tris, f) {
  const { min } = extents(tris);
  const out = new Float32Array(tris.length);
  for (let i = 0; i < tris.length; i++) { const k = i % 3; out[i] = min[k] + (tris[i] - min[k]) * f[k]; }
  // a mirror (negative factor) is not possible here, so the winding of the triangles stays right
  return out;
}

export function trisToSTL(tris) {
  const n = tris.length / 9, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
  const head = "Scaled with the free scale tool by Dortus, dortus.com/tools/scale";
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

// Does a box of this size fit the bed? First as it stands, then turned 90 degrees on the plate,
// then laid on a side. Returns { fits, turned: false | "90" | "flat" }.
export function fitCheck(size, bed) {
  const room = bed.map((v) => v - 2 * MARGIN);
  const ok = (s) => s[0] <= room[0] && s[1] <= room[1] && s[2] <= room[2];
  const [x, y, z] = size;
  if (ok([x, y, z])) return { fits: true, turned: false };
  if (ok([y, x, z])) return { fits: true, turned: "90" };
  for (const s of [[x, z, y], [z, x, y], [y, z, x], [z, y, x]]) if (ok(s)) return { fits: true, turned: "flat" };
  return { fits: false, turned: false };
}
