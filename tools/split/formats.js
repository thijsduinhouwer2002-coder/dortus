// Read STL, 3MF and OBJ into a triangle soup (9 floats per triangle, mm), and write one 3MF with every part.
// Runs in the browser and in Node 18+ (the test). No libraries: 3MF is a zip, unpacked with DecompressionStream.
import { parseSTL } from "./knip.js";

export const ACCEPT = ".stl,.3mf,.obj,model/stl,model/3mf,model/obj";

export async function readModel(buffer, name) {
  const ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
  const u8 = new Uint8Array(buffer);
  const isZip = u8[0] === 0x50 && u8[1] === 0x4b;
  if (ext === "3mf" || isZip) return { tris: await parse3MF(buffer), kind: "3MF" };
  if (ext === "obj") return { tris: parseOBJ(buffer), kind: "OBJ" };
  return { tris: parseSTL(buffer), kind: "STL" };
}

// ---------- OBJ ----------

export function parseOBJ(buffer) {
  const text = new TextDecoder().decode(buffer);
  const v = [];
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("v ")) {
      const p = line.split(/\s+/);
      v.push(+p[1], +p[2], +p[3]);
    } else if (line.startsWith("f ")) {
      const ids = line.split(/\s+/).slice(1).map((s) => {
        const i = parseInt(s, 10);
        return i < 0 ? v.length / 3 + i : i - 1;
      });
      for (let k = 1; k + 1 < ids.length; k++) {
        for (const i of [ids[0], ids[k], ids[k + 1]]) out.push(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]);
      }
    }
  }
  if (out.length < 9 || out.some((x) => !Number.isFinite(x))) throw new Error("This OBJ file has no readable faces.");
  return new Float32Array(out);
}

// ---------- zip in ----------

async function unzip(buffer) {
  const dv = new DataView(buffer);
  let eocd = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("This 3MF file could not be opened (it is not a valid zip).");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = new Map();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buffer, p + 46, nlen));
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    files.set(name.replace(/^\//, "").toLowerCase(), { method, data: new Uint8Array(buffer, start, csize) });
    p += 46 + nlen + xlen + clen;
  }
  return {
    has: (n) => files.has(n.replace(/^\//, "").toLowerCase()),
    names: () => [...files.keys()],
    async text(n) {
      const f = files.get(n.replace(/^\//, "").toLowerCase());
      if (!f) return null;
      if (f.method === 0) return dec.decode(f.data);
      if (f.method !== 8) throw new Error("This 3MF file uses a zip method the tool cannot read.");
      const s = new Blob([f.data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return dec.decode(await new Response(s).arrayBuffer());
    },
  };
}

// ---------- 3MF in ----------

const UNITS = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function attr(s, k) {
  const m = new RegExp(`(?:^|\\s)(?:\\w+:)?${k}\\s*=\\s*"([^"]*)"`).exec(s);
  return m ? m[1] : null;
}
function matrix(s) {
  if (!s) return ID;
  const a = s.trim().split(/\s+/).map(Number);
  return a.length === 12 && a.every(Number.isFinite) ? a : ID;
}
// row-vector 3MF matrices: first a, then b
function mul(a, b) {
  const r = new Array(12);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
    r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j] + (i === 3 ? b[9 + j] : 0);
  }
  return r;
}

function parseModelXML(xml) {
  const objects = new Map();
  const re = /<(?:\w+:)?object\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?object>/g;
  let m;
  while ((m = re.exec(xml))) {
    const id = attr(m[1], "id");
    const body = m[2];
    const o = { verts: null, tris: null, comps: [] };
    if (/<(?:\w+:)?mesh\b/.test(body)) {
      const verts = [];
      const vr = /<(?:\w+:)?vertex\b([^>]*)\/?>/g;
      let v;
      while ((v = vr.exec(body))) verts.push(+attr(v[1], "x"), +attr(v[1], "y"), +attr(v[1], "z"));
      const tris = [];
      const tr = /<(?:\w+:)?triangle\b([^>]*)\/?>/g;
      let t;
      while ((t = tr.exec(body))) tris.push(+attr(t[1], "v1"), +attr(t[1], "v2"), +attr(t[1], "v3"));
      o.verts = verts; o.tris = tris;
    }
    const cr = /<(?:\w+:)?component\b([^>]*)\/?>/g;
    let c;
    while ((c = cr.exec(body))) o.comps.push({ id: attr(c[1], "objectid"), path: attr(c[1], "path"), m: matrix(attr(c[1], "transform")) });
    objects.set(id, o);
  }
  const items = [];
  const build = /<(?:\w+:)?build\b[^>]*>([\s\S]*?)<\/(?:\w+:)?build>/.exec(xml);
  if (build) {
    const ir = /<(?:\w+:)?item\b([^>]*)\/?>/g;
    let it;
    while ((it = ir.exec(build[1]))) items.push({ id: attr(it[1], "objectid"), path: attr(it[1], "path"), m: matrix(attr(it[1], "transform")) });
  }
  const unit = attr((/<(?:\w+:)?model\b([^>]*)>/.exec(xml) || ["", ""])[1], "unit") || "millimeter";
  return { objects, items, scale: UNITS[unit] || 1 };
}

export async function parse3MF(buffer) {
  const zip = await unzip(buffer);
  let root = null;
  const rels = await zip.text("_rels/.rels");
  if (rels) {
    const r = /<Relationship\b[^>]*>/g;
    let m;
    while ((m = r.exec(rels))) if (/\/3dmodel$/.test(attr(m[0], "Type") || "")) root = attr(m[0], "Target");
  }
  if (!root || !zip.has(root)) root = zip.names().find((n) => n.startsWith("3d/") && n.endsWith(".model"));
  if (!root) throw new Error("This 3MF file has no 3D model inside.");
  root = "/" + root.replace(/^\//, "");
  const models = new Map();
  const load = async (path) => {
    const key = path.toLowerCase();
    if (!models.has(key)) {
      const xml = await zip.text(path);
      if (xml == null) throw new Error(`This 3MF file points to a part that is missing (${path}).`);
      models.set(key, parseModelXML(xml));
    }
    return models.get(key);
  };
  const top = await load(root);
  const out = [];
  const add = async (path, id, mtx, depth) => {
    if (depth > 16) return;
    const doc = await load(path);
    const o = doc.objects.get(id);
    if (!o) return;
    if (o.verts) {
      const V = o.verts, T = o.tris, a = mtx;
      for (let i = 0; i < T.length; i++) {
        const k = T[i] * 3, x = V[k], y = V[k + 1], z = V[k + 2];
        out.push(x * a[0] + y * a[3] + z * a[6] + a[9], x * a[1] + y * a[4] + z * a[7] + a[10], x * a[2] + y * a[5] + z * a[8] + a[11]);
      }
    }
    for (const c of o.comps) await add(c.path || path, c.id, mul(c.m, mtx), depth + 1);
  };
  const items = top.items.length ? top.items : [...top.objects.keys()].map((id) => ({ id, m: ID }));
  for (const it of items) await add(it.path || root, it.id, it.m, 0);
  if (out.length < 9) throw new Error("This 3MF file has no triangles the tool can read.");
  const s = top.scale;
  const tris = new Float32Array(out.length);
  for (let i = 0; i < out.length; i++) tris[i] = out[i] * s;
  return tris;
}

// ---------- 3MF out ----------

// parts: [{ name, mesh: manifold Mesh (getMesh()) }]. Lays the parts out on beds of size bed (mm), side by side in X.
export function make3MF(parts, bed, title, makeZip) {
  const gap = 5, bedGap = 30;
  // shelf packing by footprint, in part order
  let beds = 0, x = 0, y = 0, row = 0;
  const placed = [];
  for (const p of parts) {
    const vp = p.mesh.vertProperties, np = p.mesh.numProp;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vp.length; i += np) for (let k = 0; k < 3; k++) { if (vp[i + k] < mn[k]) mn[k] = vp[i + k]; if (vp[i + k] > mx[k]) mx[k] = vp[i + k]; }
    const w = mx[0] - mn[0], h = mx[1] - mn[1];
    if (!placed.length) beds = 1;
    if (x > 0 && x + w > bed[0]) { x = 0; y += row + gap; row = 0; }
    if (y > 0 && y + h > bed[1]) { beds++; x = 0; y = 0; row = 0; }
    const ox = (beds - 1) * (bed[0] + bedGap) + x;
    placed.push({ ...p, t: [ox - mn[0], y - mn[1], -mn[2]] });
    x += w + gap; row = Math.max(row, h);
  }
  const f = (n) => String(Math.round(n * 10000) / 10000);
  const esc = (s) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
  const xml = ['<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    `<metadata name="Title">${esc(title)}</metadata><metadata name="Application">Dortus split tool</metadata><resources>`];
  placed.forEach((p, i) => {
    const vp = p.mesh.vertProperties, np = p.mesh.numProp, tv = p.mesh.triVerts;
    const s = [`<object id="${i + 1}" type="model" name="${esc(p.name)}"><mesh><vertices>`];
    for (let k = 0; k < vp.length; k += np) s.push(`<vertex x="${f(vp[k])}" y="${f(vp[k + 1])}" z="${f(vp[k + 2])}"/>`);
    s.push("</vertices><triangles>");
    for (let k = 0; k < tv.length; k += 3) s.push(`<triangle v1="${tv[k]}" v2="${tv[k + 1]}" v3="${tv[k + 2]}"/>`);
    s.push("</triangles></mesh></object>");
    xml.push(s.join(""));
  });
  xml.push("</resources><build>");
  placed.forEach((p, i) => xml.push(`<item objectid="${i + 1}" transform="1 0 0 0 1 0 0 0 1 ${f(p.t[0])} ${f(p.t[1])} ${f(p.t[2])}"/>`));
  xml.push("</build></model>");
  const enc = new TextEncoder();
  const ct = '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
  const blob = makeZip([
    { name: "[Content_Types].xml", data: enc.encode(ct).buffer },
    { name: "_rels/.rels", data: enc.encode(rels).buffer },
    { name: "3D/3dmodel.model", data: enc.encode(xml.join("\n")).buffer },
  ]);
  return { blob, beds };
}
