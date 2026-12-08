// Page logic for /tools/weight/: volume of the model (Manifold), then weight, meters of filament and cost.
// The math is in weger.js so the Node test checks the same numbers the page shows.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { toManifold } from "../split/knip.js";
import { readModel, ACCEPT } from "../split/formats.js";
import { putHandoff } from "../split/handoff.js";
import { extents } from "../scale/schaal.js";
import { MATERIALS, measure, printedVolume, usage, num } from "./weger.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };
// on a narrow screen the results sit below the form, out of sight: bring them into view (Lotte #1214)
const narrow = () => window.matchMedia("(max-width: 860px)").matches;
const bring = (id) => { if (narrow()) $(id).scrollIntoView({ behavior: "smooth", block: "start" }); };
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const f1 = (v) => (Math.round(v * 10) / 10).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f0 = (v) => Math.round(v).toLocaleString("en-US");
const money = (v) => (Math.round(v * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
$("file").accept = ACCEPT;
$("form").addEventListener("submit", (e) => e.preventDefault());

let wasmP = null;
const engine = () => (wasmP ||= Module().then((w) => { w.setup(); return w; }));
engine().catch(() => {});

// materials in the list; "Other" lets you type your own density
const sel = $("material");
for (const [name, d] of MATERIALS) { const o = document.createElement("option"); o.value = String(d); o.textContent = `${name} (${d.toFixed(2)} g/cm³)`; sel.append(o); }
{ const o = document.createElement("option"); o.value = "other"; o.textContent = "Other: type the density"; sel.append(o); }
sel.addEventListener("change", () => { if (sel.value !== "other") $("density").value = sel.value; else $("density").focus(); update(); });
$("density").addEventListener("input", () => { const m = MATERIALS.find(([, d]) => Math.abs(d - parseFloat($("density").value)) < 1e-9); sel.value = m ? String(m[1]) : "other"; });

let tris = null, buffer = null, fileName = "model", geo = null, run = 0; // geo: { volume, area, closed, size }

async function setModel(buf, name) {
  const my = ++run;
  status("Reading the model...");
  try {
    ({ tris } = await readModel(buf, name));
    if (!tris.length) throw new Error("This file has no triangles in it.");
  } catch (e) { tris = null; status(e.message || String(e), true); bring("status"); return; }
  buffer = buf; fileName = name;
  $("fileinfo").textContent = `${name}: ${f0(tris.length / 9)} triangles`;
  const size = extents(tris).size;
  status("Measuring the volume...");
  let closed = false, m = measure(tris);
  try {
    const wasm = await engine();
    const solid = toManifold(wasm, tris);
    m = { volume: solid.volume(), area: solid.surfaceArea() };
    solid.delete();
    closed = true;
  } catch (e) { /* open model or no engine: keep the plain triangle numbers and say they are rough */ }
  if (my !== run) return;
  geo = { ...m, closed, size };
  status(closed ? "" : "The model is not closed (holes or loose edges), so the volume is a rough number. Close it first with the free repair tool for an exact one.", !closed);
  $("repairhint").hidden = closed;
  show();
  update();
  bring("results");
  const soort = (name.match(/\.(stl|3mf|obj)$/i) || [, "stl"])[1].toLowerCase();
  track("weight-bestand-geladen", { soort, bron: name === "example-sword.stl" ? "voorbeeld" : "eigen", dicht: closed ? "ja" : "nee" });
}

function settings() {
  const density = num($("density").value, 0.3, 10, 1.24);
  const infill = num($("infill").value, 0, 100, 15);
  const wall = num($("wall").value, 0, 20, 1.2);
  const diameter = num($("diameter").value, 1, 4, 1.75);
  const spoolGrams = num($("spoolg").value, 1, 100000, 1000);
  const spoolPrice = num($("price").value, 0, 100000, 20);
  const copies = Math.round(num($("copies").value, 1, 1000, 1));
  return { density, infill, wall, diameter, spoolGrams, spoolPrice, copies };
}

// mark a field red when its text is not a usable number (the math then uses the starting value)
function check(id, lo, hi) { const el = $(id); const ok = num(el.value, lo, hi, null) !== null; el.classList.toggle("is-bad", !ok); return ok; }

function update() {
  const ok = [["density", 0.3, 10], ["infill", 0, 100], ["wall", 0, 20], ["spoolg", 1, 100000], ["price", 0, 100000], ["copies", 1, 1000]].map((a) => check(...a)).every(Boolean);
  $("infillout").textContent = `${f0(settings().infill)}%`;
  if (!geo) return;
  const s = settings();
  const solid = usage(geo.volume * s.copies, s);
  const pv = printedVolume(geo.volume, geo.area, s.wall, s.infill / 100) * s.copies;
  const printed = usage(pv, s);
  const each = s.copies > 1 ? ` for ${f0(s.copies)} copies` : "";
  $("size").textContent = `${geo.size.map(f1).join(" x ")} mm`;
  $("volume").textContent = `${f1(geo.volume / 1000)} cm³${geo.closed ? "" : " (rough, model not closed)"}`;
  $("area").textContent = `${f1(geo.area / 100)} cm²`;
  $("p-g").textContent = `${f0(printed.grams)} g`;
  $("p-m").textContent = `${f1(printed.meters)} m`;
  $("p-c").textContent = money(printed.cost);
  $("s-g").textContent = `${f0(solid.grams)} g`;
  $("s-m").textContent = `${f1(solid.meters)} m`;
  $("s-c").textContent = money(solid.cost);
  $("p-note").textContent = `Estimate${each}: ${f1(s.wall)} mm skin, ${f0(s.infill)}% infill, no supports. Your slicer gives the exact number.`;
  $("s-note").textContent = `Exact from the volume${each}${geo.closed ? "" : " (rough: the model is not closed)"}: the most it can weigh at 100% infill.`;
  $("results").hidden = false;
  $("empty-res").hidden = true;
  if (!ok) status("A red field is not a number in range; the page uses the starting value there.", true);
  else if (geo.closed) status("");
}

for (const id of ["density", "infill", "infilln", "wall", "diameter", "spoolg", "price", "copies"]) $(id).addEventListener("input", () => {
  if (id === "infilln") $("infill").value = $("infilln").value;
  if (id === "infill") $("infilln").value = $("infill").value;
  update();
});
let tracked = false;
$("form").addEventListener("change", () => { if (geo && !tracked) { tracked = true; track("weight-instelling-veranderd", {}); } });

$("tosplit").addEventListener("click", async (e) => {
  if (!buffer) return; // no model yet: just open the splitter
  e.preventDefault();
  status("Handing the model to the splitter (it stays in this browser)...");
  try { await putHandoff(fileName, buffer); }
  catch (err) { status("Your browser blocked local storage, so the model cannot be handed over. Open the splitter and drop the file in there.", true); return; }
  track("weight-naar-split", {});
  location.href = "/tools/split/?from=weight&utm_source=tool-weight";
});

// file in
$("file").addEventListener("change", async () => { const f = $("file").files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));
drop.addEventListener("drop", async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
$("example").addEventListener("click", async () => {
  status("Loading the example sword...");
  const r = await fetch(new URL("../split/example-sword.stl", import.meta.url));
  setModel(await r.arrayBuffer(), "example-sword.stl");
});

// 3D view: the model standing on a plate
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

function show() {
  holder.clear();
  const { min, size } = extents(tris);
  const pos = new Float32Array(tris.length);
  for (let i = 0; i < tris.length; i++) pos[i] = tris[i] - min[i % 3] - (i % 3 < 2 ? size[i % 3] / 2 : 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  holder.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: "#5847d4", roughness: 0.6, metalness: 0.05, side: THREE.DoubleSide })));
  const pw = Math.max(size[0], size[1]) * 1.3;
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(pw, pw), new THREE.MeshBasicMaterial({ color: "#cfd3dd", transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
  plate.position.z = -0.01;
  holder.add(plate);
  $("empty").hidden = true;
  const c = new THREE.Vector3(0, 0, size[2] / 2);
  const rad = Math.hypot(...size) / 2 || 1;
  controls.target.copy(c);
  camera.position.copy(c.clone().add(new THREE.Vector3(1.1, -1.6, 0.9).normalize().multiplyScalar(rad / Math.sin((camera.fov * Math.PI) / 360) * 1.05)));
  camera.near = rad / 100; camera.far = rad * 20; camera.updateProjectionMatrix();
}

update();
