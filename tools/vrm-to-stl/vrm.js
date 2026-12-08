// VRM (VRoid) to STL for /tools/vrm-to-stl/. Runs in the browser and in Node (the test), so both use the same code.
// A .vrm file is a glTF binary (GLB) with a humanoid map. We read it ourselves: meshes, skins and the humanoid bones.
// Out: a triangle soup in mm (9 floats per triangle), Z up, the figure facing -Y (the front of a printer bed).
import { extents, distanceField, cavity } from "./vox.js";

const TYPE_N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const COMP = { 5120: [1, "getInt8", 127], 5121: [1, "getUint8", 255], 5122: [2, "getInt16", 32767], 5123: [2, "getUint16", 65535], 5125: [4, "getUint32", 0], 5126: [4, "getFloat32", 0] };

export function parseGLB(buf) {
  const dv = new DataView(buf);
  if (dv.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error("This is not a VRM or GLB file (no glTF header).");
  let off = 12, json = null, bin = null;
  while (off + 8 <= dv.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, off + 8, len)));
    else if (type === 0x004e4942) bin = new DataView(buf, off + 8, len);
    off += 8 + len;
  }
  if (!json || !bin) throw new Error("The file is missing its model data.");
  return { json, bin };
}

function accessor(g, i) {
  const a = g.json.accessors[i], n = TYPE_N[a.type], [size, fn, max] = COMP[a.componentType];
  const out = new Float32Array(a.count * n);
  if (a.bufferView === undefined) return out;
  const bv = g.json.bufferViews[a.bufferView];
  const stride = bv.byteStride || size * n, base = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const norm = a.normalized && max;
  for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
    let v = g.bin[fn](base + k * stride + c * size, true);
    if (norm) v = Math.max(v / max, -1);
    out[k * n + c] = v;
  }
  return out;
}

// 4x4 matrices, column-major like glTF
const I4 = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; }
function trs(n) {
  if (n.matrix) return n.matrix.slice();
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], [tx, ty, tz] = n.translation || [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
}
const apply = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

// Parts a print does not want by default: flat see-through cards on the face (highlights, eye lines, lashes).
export const SKIP_DEFAULT = /highlight|eyeline|eyelash|eyeextra|_hl\b/i;

// Everything the page needs: the parts (one per material) and the humanoid bones. Throws a plain error for bad files.
export function readVRM(buf) {
  const g = parseGLB(buf), J = g.json;
  const ext = J.extensions || {};
  const v1 = ext.VRMC_vrm, v0 = ext.VRM;
  const bones = {};
  if (v1 && v1.humanoid) for (const [k, b] of Object.entries(v1.humanoid.humanBones || {})) bones[k] = b.node;
  else if (v0 && v0.humanoid) for (const b of v0.humanoid.humanBones || []) bones[b.bone] = b.node;
  const version = v1 ? "1.0" : v0 ? "0.x" : null;
  // world matrices of the rest pose
  const parent = new Array(J.nodes.length).fill(-1);
  J.nodes.forEach((n, i) => (n.children || []).forEach((c) => (parent[c] = i)));
  const world = new Array(J.nodes.length);
  const W = (i) => world[i] || (world[i] = parent[i] < 0 ? trs(J.nodes[i]) : mul(W(parent[i]), trs(J.nodes[i])));
  J.nodes.forEach((_, i) => W(i));
  const mats = J.materials || [];
  const parts = new Map(); // name -> { name, tris, on }
  const prims = [];
  J.nodes.forEach((n, ni) => {
    if (n.mesh === undefined) return;
    const mesh = J.meshes[n.mesh];
    mesh.primitives.forEach((p) => {
      if (p.mode !== undefined && p.mode !== 4) return; // only plain triangles
      if (p.attributes.POSITION === undefined) return;
      const mname = (mats[p.material] && mats[p.material].name) || mesh.name || "part";
      const name = mname.replace(/\s*\(Instance\)\s*/g, "").trim() || "part";
      const count = p.indices !== undefined ? J.accessors[p.indices].count / 3 : J.accessors[p.attributes.POSITION].count / 3;
      if (!parts.has(name)) parts.set(name, { name, tris: 0, on: !SKIP_DEFAULT.test(name) });
      parts.get(name).tris += count;
      prims.push({ node: ni, p, name });
    });
  });
  if (!prims.length) throw new Error("No meshes found in this file.");
  return { g, version, bones, parent, world, prims, parts: [...parts.values()] };
}

// Rotation matrix that turns unit vector a onto unit vector b (Rodrigues), around point p
function turnAround(a, b, p) {
  const c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let k = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const s = Math.hypot(...k);
  if (s < 1e-9) return I4();
  k = k.map((x) => x / s);
  const ang = Math.atan2(s, c), C = Math.cos(ang), S = Math.sin(ang), t = 1 - C, [x, y, z] = k;
  const R = [t * x * x + C, t * x * y + S * z, t * x * z - S * y, 0, t * x * y - S * z, t * y * y + C, t * y * z + S * x, 0, t * x * z + S * y, t * y * z - S * x, t * z * z + C, 0, 0, 0, 0, 1];
  const T = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, p[0], p[1], p[2], 1], Ti = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1];
  return mul(T, mul(R, Ti));
}

// Extra matrix per node for the chosen pose: "rest" (as in the file, usually a T pose) or "down" (arms hang
// down, 12 degrees out from the body, so the arms do not need support and the figure is narrower).
export function poseMatrices(vrm, pose) {
  const n = vrm.g.json.nodes.length, D = new Array(n).fill(null);
  if (pose !== "down") return { D, moved: [] };
  const moved = [];
  for (const side of ["left", "right"]) {
    const u = vrm.bones[side + "UpperArm"], l = vrm.bones[side + "LowerArm"];
    if (u === undefined || l === undefined) continue;
    const pu = apply(vrm.world[u], 0, 0, 0), pl = apply(vrm.world[l], 0, 0, 0);
    let d = [pl[0] - pu[0], pl[1] - pu[1], pl[2] - pu[2]];
    const dl = Math.hypot(...d); if (dl < 1e-6) continue;
    d = d.map((x) => x / dl);
    const hl = Math.hypot(d[0], d[2]) || 1, out = [d[0] / hl, 0, d[2] / hl];
    const a = (12 * Math.PI) / 180, t = [out[0] * Math.sin(a), -Math.cos(a), out[2] * Math.sin(a)];
    const M = turnAround(d, t, pu);
    // this bone and everything under it. VRoid also hangs helper bones next to the upper arm under the shoulder
    // (J_Roll_*_UpperArm, J_Aim_*_TopsUpperArm in VRM 1.0 exports); they carry skin of the arm and must turn too.
    const sh = vrm.bones[side + "Shoulder"];
    const roots = sh !== undefined && vrm.parent[u] === sh ? (vrm.g.json.nodes[sh].children || []) : [u];
    const stack = [...roots];
    while (stack.length) { const i = stack.pop(); D[i] = M; (vrm.g.json.nodes[i].children || []).forEach((c) => stack.push(c)); }
    moved.push(side);
  }
  return { D, moved };
}

// The triangle soup in mm, Z up, facing -Y, standing on z = 0, scaled to heightMM tall.
export function buildTris(vrm, { pose = "down", include = null, heightMM = 150 } = {}) {
  const J = vrm.g.json, { D, moved } = poseMatrices(vrm, pose);
  const on = include || new Set(vrm.parts.filter((p) => p.on).map((p) => p.name));
  const chunks = [];
  let total = 0;
  for (const { node, p, name } of vrm.prims) {
    if (!on.has(name)) continue;
    const pos = accessor(vrm.g, p.attributes.POSITION);
    const nv = pos.length / 3, out = new Float32Array(nv * 3);
    const skin = J.nodes[node].skin !== undefined ? J.skins[J.nodes[node].skin] : null;
    if (skin && p.attributes.JOINTS_0 !== undefined && p.attributes.WEIGHTS_0 !== undefined) {
      const jt = accessor(vrm.g, p.attributes.JOINTS_0), wt = accessor(vrm.g, p.attributes.WEIGHTS_0);
      const ibm = skin.inverseBindMatrices !== undefined ? accessor(vrm.g, skin.inverseBindMatrices) : null;
      const S = skin.joints.map((jn, k) => {
        const B = ibm ? Array.from(ibm.subarray(k * 16, k * 16 + 16)) : I4();
        const m = mul(vrm.world[jn], B);
        return D[jn] ? mul(D[jn], m) : m;
      });
      for (let v = 0; v < nv; v++) {
        let x = 0, y = 0, z = 0, ws = 0;
        for (let c = 0; c < 4; c++) {
          const w = wt[v * 4 + c]; if (!w) continue;
          const q = apply(S[jt[v * 4 + c]], pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
          x += w * q[0]; y += w * q[1]; z += w * q[2]; ws += w;
        }
        if (ws > 0) { out[v * 3] = x / ws; out[v * 3 + 1] = y / ws; out[v * 3 + 2] = z / ws; }
        else { const q = apply(vrm.world[node], pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); out.set(q, v * 3); }
      }
    } else {
      const M = D[node] ? mul(D[node], vrm.world[node]) : vrm.world[node];
      for (let v = 0; v < nv; v++) out.set(apply(M, pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]), v * 3);
    }
    const idx = p.indices !== undefined ? accessor(vrm.g, p.indices) : Float32Array.from({ length: nv }, (_, i) => i);
    const t = new Float32Array(idx.length * 3);
    for (let i = 0; i < idx.length; i++) { const k = idx[i] * 3; t[i * 3] = out[k]; t[i * 3 + 1] = out[k + 1]; t[i * 3 + 2] = out[k + 2]; }
    chunks.push(t); total += t.length;
  }
  if (!total) throw new Error("All parts are switched off. Switch at least one part on.");
  const tris = new Float32Array(total);
  let o = 0; for (const c of chunks) { tris.set(c, o); o += c.length; }
  // glTF is Y up. VRM 1.0 faces +Z, VRM 0.x faces -Z. Turn so the figure faces -Y with Z up.
  const flip = vrm.version === "1.0" ? 1 : -1;
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i], y = tris[i + 1], z = tris[i + 2];
    tris[i] = x * flip; tris[i + 1] = -z * flip; tris[i + 2] = y;
  }
  const e = extents(tris), s = heightMM / (e.size[2] || 1);
  const cx = (e.min[0] + e.max[0]) / 2, cy = (e.min[1] + e.max[1]) / 2;
  for (let i = 0; i < tris.length; i += 3) { tris[i] = (tris[i] - cx) * s; tris[i + 1] = (tris[i + 1] - cy) * s; tris[i + 2] = (tris[i + 2] - e.min[2]) * s; }
  return { tris, moved };
}

// Grid step for "make solid": about `budget` voxels in the box, never finer than 0.15 mm.
export function solidStep(size, budget = 8e6) {
  const box = (size[0] + 4) * (size[1] + 4) * (size[2] + 4);
  return Math.max(Math.cbrt(box / budget), 0.15);
}

// Make one closed solid from many loose and open shells (hair cards, clothes, body): mark every voxel a triangle
// touches, grow that by one voxel so small gaps close, fill the outside from the edge of the box, and keep the rest.
// Then shrink back by one voxel and mesh the surface (marching tetrahedra). Precise to about one grid step.
export function makeSolid(wasm, tris, v) {
  const e = extents(tris), pad = 3;
  const n = e.size.map((s) => Math.ceil(s / v) + 2 * pad), o = e.min.map((m) => m - pad * v);
  const nx = n[0], ny = n[1], nz = n[2], nxy = nx * ny, N = nxy * nz;
  const wall = new Uint8Array(N);
  const mark = (x, y, z) => { const i = Math.floor((x - o[0]) / v), j = Math.floor((y - o[1]) / v), k = Math.floor((z - o[2]) / v); wall[i + j * nx + k * nxy] = 1; };
  for (let t = 0; t < tris.length; t += 9) {
    const ax = tris[t], ay = tris[t + 1], az = tris[t + 2], bx = tris[t + 3], by = tris[t + 4], bz = tris[t + 5], cx = tris[t + 6], cy = tris[t + 7], cz = tris[t + 8];
    const L = Math.max(Math.hypot(bx - ax, by - ay, bz - az), Math.hypot(cx - ax, cy - ay, cz - az), Math.hypot(cx - bx, cy - by, cz - bz));
    const m = Math.max(1, Math.ceil(L / (v * 0.5)));
    for (let a = 0; a <= m; a++) for (let b = 0; a + b <= m; b++) {
      const u = a / m, w = b / m, r = 1 - u - w;
      mark(r * ax + u * bx + w * cx, r * ay + u * by + w * cy, r * az + u * bz + w * cz);
    }
  }
  // grow by one voxel (6 neighbours)
  const grown = wall.slice();
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const c = i + j * nx + k * nxy;
    if (!wall[c]) continue;
    grown[c - 1] = grown[c + 1] = grown[c - nx] = grown[c + nx] = grown[c - nxy] = grown[c + nxy] = 1;
  }
  // fill the outside from the box edge
  const outside = new Uint8Array(N), q = new Int32Array(N);
  let h = 0, tl = 0;
  const push = (c) => { if (!outside[c] && !grown[c]) { outside[c] = 1; q[tl++] = c; } };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) push(i + j * nx + k * nxy);
  while (h < tl) {
    const c = q[h++], i = c % nx, j = ((c / nx) | 0) % ny, k = (c / nxy) | 0;
    if (i > 0) push(c - 1); if (i < nx - 1) push(c + 1); if (j > 0) push(c - nx); if (j < ny - 1) push(c + nx); if (k > 0) push(c - nxy); if (k < nz - 1) push(c + nxy);
  }
  const inside = new Uint8Array(N);
  for (let c = 0; c < N; c++) inside[c] = outside[c] ? 0 : 1;
  const g = { n, o, v, inside };
  const dist = distanceField(g);
  // surface where the distance to the outside is 1.5 voxels: that undoes the one voxel we grew
  const m = cavity(wasm, g, dist, v * 0.5);
  if (!m) throw new Error("Nothing solid came out. Is the figure very small? Try a bigger height.");
  // drop loose crumbs (tips of hair cards, bits floating in front of the eyes): keep pieces of at least 0.25% of the biggest (a loose hand is about 0.5%, hair tips about 0.1%)
  const pieces = m.decompose(); m.delete();
  const vols = pieces.map((p) => p.volume()), big = Math.max(...vols);
  const keep = pieces.filter((p, i) => vols[i] >= big * 0.0025);
  const res = wasm.Manifold.compose(keep);
  pieces.forEach((p) => p.delete());
  res.dropped = pieces.length - keep.length; res.kept = keep.length;
  return res;
}
