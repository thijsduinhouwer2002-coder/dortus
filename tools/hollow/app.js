// Page logic for /tools/hollow/: hollow a model with a wall you choose and drain holes from below.
// The math is in hol.js so the Node test checks the same geometry the page downloads.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { toManifold } from "../split/knip.js";
import { readModel, ACCEPT } from "../split/formats.js";
import { extents, hollow, manifoldToTris, trisToSTL } from "./hol.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };
const narrow = () => window.matchMedia("(max-width: 860px)").matches;
const bring = (id) => { if (narrow()) $(id).scrollIntoView({ behavior: "smooth", block: "start" }); };
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const f1 = (v) => (Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
const f2 = (v) => (Math.round(v * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
const f0 = (v) => Math.round(v).toLocaleString("en-US");
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
$("file").accept = ACCEPT;
$("form").addEventListener("submit", (e) => e.preventDefault());

let wasmP = null;
const engine = () => (wasmP ||= Module().then((w) => { w.setup(); return w; }));
engine().catch(() => {});

let tris = null, fileName = "model", src = "eigen", result = null, run = 0; // result: { tris, cut, ... }

async function setModel(buf, name) {
  const my = ++run;
  status("Reading the model...");
  try {
    ({ tris } = await readModel(buf, name));
    if (!tris.length) throw new Error("This file has no triangles in it.");
  } catch (e) { tris = null; result = null; setEnabled(false); status(e.message || String(e), true); bring("status"); return; }
  if (my !== run) return;
  fileName = name.replace(/\.(stl|3mf|obj)$/i, "").replace(/[^A-Za-z0-9 _.-]/g, "").trim() || "model";
  src = name === "example-arm.stl" ? "voorbeeld" : "eigen";
  $("fileinfo").textContent = `${name}: ${f0(tris.length / 9)} triangles, ${extents(tris).size.map(f1).join(" x ")} mm`;
  result = null; $("dl").disabled = true; syncDl2();
  setEnabled(true);
  const soort = (name.match(/\.(stl|3mf|obj)$/i) || [, "stl"])[1].toLowerCase();
  track("hollow-bestand-geladen", { soort, bron: src });
  await go();
}
function setEnabled(on) { $("go").disabled = !on; }
setEnabled(false);

const num = (id, lo, hi) => {
  const v = parseFloat(String($(id).value).replace(",", "."));
  const ok = Number.isFinite(v) && v >= lo && v <= hi;
  $(id).classList.toggle("is-bad", !ok);
  return ok ? v : null;
};

// settings changed: the old result no longer matches, so ask for a new run
["wall", "holes", "holed"].forEach((id) => $(id).addEventListener("input", () => {
  if (!result) return;
  result = null; $("dl").disabled = true; syncDl2();
  status("Settings changed. Press Hollow it to make the new version.");
}));
$("go").addEventListener("click", () => go());
$("cut").addEventListener("change", () => { if (result) draw(); });

async function go() {
  if (!tris) return;
  const wall = num("wall", 0.5, 20), holeD = num("holed", 1, 20), holes = +$("holes").value;
  if (wall === null) { status("Type a wall from 0.5 to 20 mm.", true); return; }
  if (holeD === null) { status("Type a hole size from 1 to 20 mm.", true); return; }
  const my = ++run;
  const v = $("verdict");
  $("torepair").hidden = true; $("toweight").hidden = true; $("nums").hidden = true;
  $("go").disabled = true;
  status("Hollowing... this takes a few seconds for a big model.");
  await new Promise((r) => setTimeout(r, 30)); // let the page show the message first
  let wasm = null;
  try { wasm = await engine(); } catch (e) { wasm = null; }
  if (my !== run) return;
  if (!wasm) { $("go").disabled = false; status("The geometry engine did not load. Check your connection and reload the page.", true); return; }
  let model = null;
  try { model = toManifold(wasm, tris); }
  catch (e) {
    $("go").disabled = false; result = null; draw();
    v.className = "sc-verdict is-big";
    v.innerHTML = "<strong>Your model has holes</strong><span>It is not watertight, so the tool cannot tell inside from outside. Close it first with the free repair tool, then come back.</span>";
    $("torepair").hidden = false; status(""); bring("results"); return;
  }
  const t0 = performance.now();
  let r = null;
  try { r = hollow(wasm, model, tris, { wall, holes, holeD }); }
  catch (e) { model.delete(); $("go").disabled = false; status("Something went wrong while hollowing: " + (e.message || e), true); return; }
  const ms = performance.now() - t0;
  $("go").disabled = false;
  if (my !== run) return;
  if (!r.out) {
    model.delete(); result = null; draw();
    v.className = "sc-verdict is-big";
    v.innerHTML = `<strong>Nothing to hollow</strong><span>Your model is nowhere thicker than two walls of ${esc(f1(wall))} mm, so there is no room for an empty space inside. Try a thinner wall.</span>`;
    status(""); bring("results"); return;
  }
  const out = manifoldToTris(r.out);
  const bb = r.out.boundingBox(), cy = (bb.min[1] + bb.max[1]) / 2;
  const cutM = r.out.trimByPlane([0, 1, 0], cy); // the back half, so you look into the cut from the front
  result = { tris: out, cut: manifoldToTris(cutM), cy, holes: r.holes.length, wall, v: r.v, before: r.before, after: r.after };
  cutM.delete(); r.out.delete(); if (r.inner) r.inner.delete(); model.delete();
  const saved = r.before - r.after, pct = (100 * saved) / r.before;
  $("n-before").textContent = f1(r.before / 1000);
  $("n-after").textContent = f1(r.after / 1000);
  $("n-saved").textContent = `${f1(saved / 1000)} cm³`;
  $("n-pct").textContent = `${f0(pct)}% less resin (1 cm³ is 1 ml)`;
  $("nums").hidden = false;
  const holeTxt = r.holes.length === holes
    ? (holes ? ` ${holes} drain hole${holes > 1 ? "s" : ""} of ${f1(holeD)} mm from the bottom.` : " No drain holes: resin stays trapped inside a closed resin print.")
    : ` Only room for ${r.holes.length} drain hole${r.holes.length === 1 ? "" : "s"} of ${f1(holeD)} mm.`;
  const coarse = r.v > wall / 2;
  v.className = coarse || !r.holes.length ? "sc-verdict is-big" : "sc-verdict is-ok";
  v.innerHTML = `<strong>${coarse ? "Hollow, but check the wall" : "Hollow and watertight, ready for your slicer"}</strong><span>Wall at least ${esc(f1(wall))} mm, at most about ${esc(f2(wall + r.v))} mm (grid step ${esc(f2(r.v))} mm for a model this size).${esc(holeTxt)} Checked with Manifold.${coarse ? " Your model is big next to the wall, so the grid is coarse: the wall can vary quite a bit. A thicker wall gives a more even result." : ""}</span>`;
  $("toweight").hidden = false;
  $("dl").disabled = false;
  status(`Done in ${f1(ms / 1000)} s.`);
  draw();
  syncDl2();
  bring("results");
  track("hollow-gemaakt", { gaten: String(r.holes.length), bron: src });
}

const outName = () => `${fileName}_hollow_${String(result.wall).replace(".", "-")}mm.stl`;
// on a phone the results sit below the form: a second download button right under the numbers
const syncDl2 = () => { $("dl2").hidden = $("dl").disabled || !result; };
$("dl2").addEventListener("click", () => $("dl").click());
$("dl").addEventListener("click", () => {
  if (!result) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([trisToSTL(result.tris)], { type: "model/stl" }));
  a.download = outName();
  document.body.append(a); a.click(); a.remove();
  status(`Downloaded ${outName()}.`);
  track("hollow-download", { gaten: String(result.holes), bron: src });
});

// file in
$("file").addEventListener("change", async () => { const f = $("file").files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));
drop.addEventListener("drop", async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
$("example").addEventListener("click", async () => {
  status("Loading the example arm...");
  const r = await fetch(new URL("../joint/example-arm.stl", import.meta.url));
  setModel(await r.arrayBuffer(), "example-arm.stl");
});

// 3D view: the hollow model in purple, cut through the middle so you see the wall
const view = $("view");
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
view.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 4 / 3, 0.1, 100000);
camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(1, -1.5, 2); scene.add(sun);
const holder = new THREE.Group(); scene.add(holder);
function resize() { const w = view.clientWidth, h = view.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
new ResizeObserver(resize).observe(view); resize();
(function loop() { controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); })();
const geom = (t) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(t, 3)); g.computeVertexNormals(); return g; };
function draw() {
  holder.clear();
  $("legend").hidden = !result || !$("cut").checked;
  if (!result) { $("empty").hidden = false; return; }
  if ($("cut").checked) {
    // the flat cut face is the wall: purple. Everything else you see through the cut is the inside: light grey.
    const t = result.cut, col = new Float32Array(t.length), eps = Math.max(0.01, result.v * 0.01);
    for (let i = 0; i < t.length; i += 9) {
      const flat = Math.abs(t[i + 1] - result.cy) < eps && Math.abs(t[i + 4] - result.cy) < eps && Math.abs(t[i + 7] - result.cy) < eps;
      const c = flat ? [0.345, 0.278, 0.831] : [0.86, 0.87, 0.9];
      for (let j = 0; j < 9; j += 3) col.set(c, i + j);
    }
    const g = geom(t); g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    holder.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.0, side: THREE.DoubleSide })));
  } else holder.add(new THREE.Mesh(geom(result.tris), new THREE.MeshStandardMaterial({ color: "#5847d4", roughness: 0.6, metalness: 0.05 })));
  const e = extents(result.tris);
  holder.position.set(-(e.min[0] + e.max[0]) / 2, -(e.min[1] + e.max[1]) / 2, -e.min[2]);
  $("empty").hidden = true;
  const r = Math.max(1, Math.hypot(...e.size) / 2), c = new THREE.Vector3(0, 0, e.size[2] / 2);
  controls.target.copy(c);
  camera.position.copy(c.clone().add(new THREE.Vector3(0.12, -1.3, 0.35).normalize().multiplyScalar(r / Math.sin((camera.fov * Math.PI) / 360) * 1.05)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
}
