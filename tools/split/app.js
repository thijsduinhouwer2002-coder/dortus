// Page logic for the split tool. Geometry lives in knip.js.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { PRINTERS, parseSTL, toManifold, splitModel, meshToSTL, makeZip } from "./knip.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };

// printers (a printer page sets its own with <body data-printer="...">)
const start = document.body.dataset.printer || "A1";
for (const [key, name, [x, y, z]] of PRINTERS) $("printer").add(new Option(`${name} (${x} x ${y} x ${z} mm)`, key, key === start, key === start));
$("printer").add(new Option("Custom size", "CUSTOM"));
$("printer").addEventListener("change", () => { $("custom").hidden = $("printer").value !== "CUSTOM"; });
const bed = () => {
  if ($("printer").value === "CUSTOM") return ["cx", "cy", "cz"].map((i) => Math.max(20, +$(i).value || 200));
  return PRINTERS.find((p) => p[0] === $("printer").value)[2];
};

// geometry engine
let wasm = null;
const ready = Module().then((w) => { w.setup(); wasm = w; }).catch(() => status("Could not load the cutting engine. Check your connection and reload the page.", true));

// model
let tris = null, fileName = "model";
function setModel(buffer, name) {
  try {
    tris = parseSTL(buffer);
  } catch (e) { tris = null; status(e.message, true); return; }
  fileName = name.replace(/\.stl$/i, "").replace(/[^A-Za-z0-9 _.-]/g, "").trim() || "model";
  $("fileinfo").textContent = `${name}: ${(tris.length / 9).toLocaleString("en-US")} triangles`;
  showSize();
  $("go").disabled = false;
  status("");
}
function showSize() {
  if (!tris) return;
  const s = (+$("scale").value || 100) / 100;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i++) { const k = i % 3; if (tris[i] < mn[k]) mn[k] = tris[i]; if (tris[i] > mx[k]) mx[k] = tris[i]; }
  const e = mn.map((v, k) => (mx[k] - v) * s);
  let t = `Model: ${e.map((v) => v.toFixed(0)).join(" x ")} mm.`;
  if (Math.max(...e) < 5) t += " That is very small: was it made in meters? Try Size 100000 %.";
  $("size").textContent = t;
}
$("scale").addEventListener("input", showSize);
$("file").addEventListener("change", async () => {
  const f = $("file").files[0];
  if (f) setModel(await f.arrayBuffer(), f.name);
});
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));
drop.addEventListener("drop", async (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f) setModel(await f.arrayBuffer(), f.name);
});
$("example").addEventListener("click", async () => {
  status("Loading the example sword...");
  const r = await fetch(new URL("example-sword.stl", import.meta.url));
  setModel(await r.arrayBuffer(), "example-sword.stl");
});

// 3D view
const view = $("view");
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
view.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 4 / 3, 1, 100000);
camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(1, -1.5, 2); scene.add(sun);
const group = new THREE.Group(); scene.add(group);
function size() {
  const w = view.clientWidth, h = view.clientHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
new ResizeObserver(size).observe(view); size();
(function loop() { controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); })();

const COLORS = ["#5847d4", "#e0a526", "#2e9e6b", "#d9534f", "#2d7fd3", "#9b59b6", "#e67e22", "#16a2a5", "#c0392b", "#7f8c2a"];
function geo(m) {
  const mesh = m.getMesh(), np = mesh.numProp, vp = mesh.vertProperties;
  const pos = new Float32Array((vp.length / np) * 3);
  for (let i = 0, j = 0; i < vp.length; i += np, j += 3) { pos[j] = vp[i]; pos[j + 1] = vp[i + 1]; pos[j + 2] = vp[i + 2]; }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(mesh.triVerts, 1));
  g.computeVertexNormals();
  return g;
}
function show(parts) {
  group.clear();
  const box = new THREE.Box3();
  const items = parts.map((p, i) => {
    const g = geo(p.original); g.computeBoundingBox();
    const c = new THREE.Vector3(); g.boundingBox.getCenter(c);
    box.union(g.boundingBox);
    return { g, c, color: COLORS[i % COLORS.length] };
  });
  const mid = new THREE.Vector3(); box.getCenter(mid);
  for (const it of items) {
    const mesh = new THREE.Mesh(it.g, new THREE.MeshStandardMaterial({ color: it.color, roughness: 0.6, metalness: 0.05, flatShading: false }));
    mesh.position.copy(it.c.clone().sub(mid).multiplyScalar(0.12)); // pull the parts a little apart
    group.add(mesh);
  }
  const b2 = new THREE.Box3().setFromObject(group);
  const c2 = b2.getCenter(new THREE.Vector3()), r = b2.getSize(new THREE.Vector3()).length() / 2;
  controls.target.copy(c2);
  camera.position.copy(c2.clone().add(new THREE.Vector3(1.1, -1.6, 0.8).normalize().multiplyScalar(r / Math.sin((camera.fov * Math.PI) / 360) * 1.05)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
  $("empty").hidden = true;
}

// meten (Amami): alleen tellen, geen bestandsnamen of modeldata
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const printerKey = () => $("printer").value;

// split
let files = [];
$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!tris) return;
  $("go").disabled = true;
  status("Loading the cutting engine...");
  await ready;
  if (!wasm) { $("go").disabled = false; return; }
  try {
    status("Splitting...");
    await new Promise((r) => setTimeout(r, 30));
    const model = toManifold(wasm, tris, (+$("scale").value || 100) / 100);
    const b = bed();
    const clearance = Math.min(1, Math.max(0, +$("clear").value || 0));
    const r = await splitModel(wasm, model, b, { clearance }, (t) => status(t));
    files = r.parts.map((p, i) => ({ name: `piece_${String(i + 1).padStart(2, "0")}.stl`, data: meshToSTL(p.onBed), color: COLORS[i % COLORS.length] }));
    for (const p of r.pinFiles) files.push({ name: p.name, data: meshToSTL(p.solid) });
    files.push({ name: "README.txt", data: new TextEncoder().encode(readme(r, b, clearance)).buffer });
    show(r.parts);
    const n = r.parts.length;
    $("sum").textContent = n === 1 ? "It already fits: 1 part, no cuts needed." : `${n} parts, all fit the bed`;
    $("sub").textContent = `${r.pinCount} pins, ${clearance.toFixed(2)} mm clearance, bed ${b.join(" x ")} mm.` + (r.notes.length ? " " + r.notes.join(" ") : "");
    $("files").innerHTML = "";
    for (const f of files) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([f.data], { type: "model/stl" }));
      a.download = f.name; a.textContent = f.name;
      if (f.color) { const d = document.createElement("span"); d.className = "st-dot"; d.style.background = f.color; li.append(d); }
      li.append(a, Object.assign(document.createElement("span"), { textContent: ` ${(f.data.byteLength / 1024).toFixed(0)} KB` }));
      $("files").append(li);
    }
    $("result").hidden = false;
    status("Done.");
    track("split-klaar", { printer: printerKey(), delen: n });
  } catch (err) {
    status(err.message || String(err), true);
  }
  $("go").disabled = false;
});
$("zip").addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(makeZip(files));
  a.download = `${fileName}_split.zip`;
  track("split-zip", { printer: printerKey(), delen: files.filter((f) => f.color).length });
  document.body.append(a); a.click(); a.remove();
});
function readme(r, b, clearance) {
  return [
    `${fileName}, split to fit a ${b.join(" x ")} mm printer bed`,
    "",
    `${r.parts.length} parts (piece_01.stl and up) and ${r.pinCount} pins. Units: millimeters.`,
    `Pins: 5 mm (smaller on small faces, see the file names), 12 mm long. Holes: ${clearance.toFixed(2)} mm clearance, 6.3 mm deep on each side of a cut.`,
    "Files named dpins have one flat side: they go in the D-shaped holes.",
    "Every printer is different: print one pin and two small parts first and check the fit.",
    "",
    "Split with the free split tool by Dortus. Want part numbers, magnets and your own cut lines?",
    "Click Cuts for Blender: https://duinhouwer8.gumroad.com/l/click-cuts?utm_source=webtool-zip&utm_medium=split-proef",
    "",
  ].join("\r\n");
}
