// Page logic for /tools/orient/: try every side the model could stand on, show how much needs support on each,
// best first, and download the model turned that way, standing on the plate. The math is in richt.js
// so the Node test checks the same numbers the page shows. manifold-3d only makes the outer shape (hull).
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { readModel, ACCEPT } from "../split/formats.js";
import { rank, placeOnBed, overhangMask, size, trisToSTL } from "./richt.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };
const narrow = () => window.matchMedia("(max-width: 860px)").matches;
const bring = (id) => { if (narrow()) $(id).scrollIntoView({ behavior: "smooth", block: "start" }); };
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const f1 = (v) => (Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
const f0 = (v) => Math.round(v).toLocaleString("en-US");
const cm2 = (v) => (v < 5 ? "none" : `${f1(v / 100)} cm²`);
$("file").accept = ACCEPT;
$("form").addEventListener("submit", (e) => e.preventDefault());

let wasmP = null;
const engine = () => (wasmP ||= Module().then((w) => { w.setup(); return w; }));
engine().catch(() => {});

let tris = null, hull = null, fileName = "model", list = [], pick = 0, shown = null, run = 0;
const angle = () => +$("angle").value;

async function setModel(buf, name) {
  const my = ++run;
  status("Reading the model...");
  try {
    ({ tris } = await readModel(buf, name));
    if (!tris.length) throw new Error("This file has no triangles in it.");
  } catch (e) { tris = null; list = []; setEnabled(false); status(e.message || String(e), true); bring("status"); return; }
  fileName = name.replace(/\.(stl|3mf|obj)$/i, "").replace(/[^A-Za-z0-9 _.-]/g, "").trim() || "model";
  $("fileinfo").textContent = `${name}: ${f0(tris.length / 9)} triangles, ${size(tris).map(f1).join(" x ")} mm`;
  status("Trying every side...");
  hull = null;
  try {
    const w = await engine();
    const p = []; for (let i = 0; i < tris.length; i += 3) p.push([tris[i], tris[i + 1], tris[i + 2]]);
    const h = w.Manifold.hull(p).getMesh();
    const hv = new Float32Array((h.vertProperties.length / h.numProp) * 3);
    for (let i = 0; i < hv.length; i++) hv[i] = h.vertProperties[Math.floor(i / 3) * h.numProp + (i % 3)];
    hull = { verts: hv, tris: h.triVerts };
  } catch (e) { hull = null; } // without the engine we still try the six straight sides
  if (my !== run) return;
  setEnabled(true);
  update(true);
  status(hull ? "" : "The geometry engine did not load, so only the six straight sides were tried. Reload the page to try the slanted sides too.", !hull);
  bring("results");
  const soort = (name.match(/\.(stl|3mf|obj)$/i) || [, "stl"])[1].toLowerCase();
  track("orient-bestand-geladen", { soort, bron: name === "example-t-bracket.stl" ? "voorbeeld" : "eigen" });
}
function setEnabled(on) { $("dl").disabled = !on; $("angle").disabled = !on; }
setEnabled(false);
$("angle").addEventListener("change", () => update(false));

function update(fresh) {
  if (!tris) return;
  const prev = !fresh && list[pick] ? list[pick] : null;
  // sides that give the same numbers (front and back of a flat part) are shown once
  const all = rank(tris, hull, angle()), same = (a, b) => Math.abs(a.overhang - b.overhang) < 1 && Math.abs(a.contact - b.contact) < 1 && Math.abs(a.height - b.height) < 0.05;
  list = [];
  for (const c of all) { const twin = list.find((o) => same(o, c)); if (!twin) list.push(c); else if (c.now) twin.now = true; }
  // keep the side the user picked when only the angle changed
  pick = 0;
  if (prev) {
    const i = prev.now ? list.findIndex((c) => c.now) : list.findIndex((c) => c.dir && prev.dir && c.dir.every((x, k) => Math.abs(x - prev.dir[k]) < 1e-9));
    if (i >= 0) pick = i;
  }
  drawList();
  show();
}

function drawList() {
  const box = $("sides");
  box.innerHTML = "";
  const top = list.slice(0, 4);
  const nowIdx = list.findIndex((c) => c.now);
  if (nowIdx >= 4) top.push(list[nowIdx]);
  if (pick >= 4 && !list[pick].now) top.push(list[pick]);
  for (const c of top) {
    const i = list.indexOf(c);
    const b = document.createElement("button");
    b.type = "button"; b.className = "or-side"; b.setAttribute("aria-pressed", String(i === pick));
    const tag = i === 0 ? "Least support" : c.now ? "As loaded" : `Option ${i + 1}`;
    const extra = i === 0 && c.now ? " (as loaded)" : "";
    b.innerHTML = `<b>${tag}${extra}</b><span>Support: ${cm2(c.overhang)} &middot; on the plate: ${cm2(c.contact)} &middot; ${f1(c.height)} mm tall</span>`;
    b.addEventListener("click", () => { pick = i; drawList(); show(); track("orient-kant-gekozen", { plek: String(i + 1) }); });
    box.appendChild(b);
  }
}

function show() {
  const c = list[pick];
  shown = placeOnBed(tris, c.R);
  const s = size(shown), now = list.find((x) => x.now), v = $("verdict");
  const save = now && now.overhang - c.overhang;
  let msg;
  if (c.now && pick === 0) msg = "Your model already stands on the side that needs the least support. You can print it as it is.";
  else if (c.now) msg = "This is how your file stands now.";
  else if (save > 5) msg = `${cm2(save)} less surface that needs support than the way your file stands now.`;
  else msg = "About as much support as the way your file stands now.";
  const wobble = c.contact < 25 ? " Very little touches the plate: use a brim so it stays put." : "";
  v.className = c.overhang < 5 ? "sc-verdict is-ok" : "sc-verdict";
  v.innerHTML = `<strong>${c.overhang < 5 ? "No support needed on this side" : `About ${cm2(c.overhang)} needs support`}</strong><span>${msg}${wobble} ${s.map(f1).join(" x ")} mm, standing on the plate.</span>`;
  $("dl").textContent = c.now && pick === 0 ? "Download STL (on the plate)" : "Download turned STL";
  syncDl2();
  draw(shown, overhangMask(shown, angle()));
}

const outName = () => `${fileName}_oriented.stl`;
const syncDl2 = () => { $("dl2").hidden = $("dl").disabled || !shown; $("dl2").textContent = $("dl").textContent; };
$("dl2").addEventListener("click", () => $("dl").click());
$("dl").addEventListener("click", () => {
  if (!shown) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([trisToSTL(shown)], { type: "model/stl" }));
  a.download = outName();
  document.body.append(a); a.click(); a.remove();
  status(`Downloaded ${outName()}.`);
  track("orient-download", { plek: String(pick + 1), hoek: String(angle()) });
});

// file in
$("file").addEventListener("change", async () => { const f = $("file").files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));
drop.addEventListener("drop", async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
$("example").addEventListener("click", async () => {
  status("Loading the example T-bracket...");
  const r = await fetch(new URL("example-t-bracket.stl", import.meta.url));
  setModel(await r.arrayBuffer(), "example-t-bracket.stl");
});

// 3D view: the model as it will stand, parts that need support in orange, the plate as a grey square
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
const violet = new THREE.Color("#5847d4"), orange = new THREE.Color("#f08a24");
function draw(t, mask) {
  holder.clear();
  $("legend").hidden = !t;
  if (!t) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(t, 3));
  const col = new Float32Array(t.length);
  for (let f = 0; f < mask.length; f++) { const c = mask[f] ? orange : violet; for (let k = 0; k < 3; k++) { col[f * 9 + k * 3] = c.r; col[f * 9 + k * 3 + 1] = c.g; col[f * 9 + k * 3 + 2] = c.b; } }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  holder.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.05, flatShading: true })));
  const s = size(t), r = Math.max(1, Math.hypot(...s) / 2);
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(s[0], s[1]) * 1.6, Math.max(s[0], s[1]) * 1.6), new THREE.MeshStandardMaterial({ color: "#c9ccd6", roughness: 0.9, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
  plate.position.z = -0.01; holder.add(plate);
  $("empty").hidden = true;
  const c = new THREE.Vector3(0, 0, s[2] / 2);
  controls.target.copy(c);
  // with overhang: look a little from below (through the see-through plate) so the orange undersides are in view
  const low = mask.some((x) => x);
  camera.position.copy(c.clone().add(new THREE.Vector3(0.45, -1.2, low ? -0.35 : 0.75).normalize().multiplyScalar(r / Math.sin((camera.fov * Math.PI) / 360) * 1.15)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
}
