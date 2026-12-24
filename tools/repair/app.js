// Page logic for the repair tool: close holes, turn triangles outside out, lay the model flat on the side that touches the plate most.
// The repair math is in herstel.js; manifold-3d (WASM) checks if the result is closed and makes the hull for laying flat.
// The reader (STL, 3MF, OBJ) and the handoff to the splitter are shared with ../split/.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { readModel, ACCEPT } from "../split/formats.js";
import { putHandoff } from "../split/handoff.js";
import { trisToSTL, extents } from "../scale/schaal.js";
import { repair, flatRotation, placeOnBed, contactArea } from "./herstel.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const fmt = (v) => (Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
const int = (v) => v.toLocaleString("en-US");
const plural = (n, one, many) => `${int(n)} ${n === 1 ? one : many}`;
$("file").accept = ACCEPT;
$("form").addEventListener("submit", (e) => e.preventDefault());

let wasmP = null;
const engine = () => (wasmP ||= Module().then((w) => { w.setup(); return w; }));

let fixed = null, placed = null, patches = 0, fileName = "model", closed = false, flatInfo = null;
async function setModel(buffer, name) {
  setEnabled(false);
  status("Reading the model...");
  let tris, kind;
  try {
    ({ tris, kind } = await readModel(buffer, name));
    if (!tris.length) throw new Error("This file has no triangles in it.");
  } catch (e) { fixed = null; status(e.message || String(e), true); return; }
  fileName = name.replace(/\.(stl|3mf|obj)$/i, "").replace(/[^A-Za-z0-9 _.-]/g, "").trim() || "model";
  $("fileinfo").textContent = `${name} (${kind}): ${int(tris.length / 9)} triangles`;
  status("Repairing...");
  await new Promise((r) => setTimeout(r, 20));
  let wasm;
  try { wasm = await engine(); } catch (e) { status("The repair engine did not load. Check your connection and reload the page.", true); return; }
  const r = repair(tris);
  fixed = r.tris; patches = r.report.holeTriangles;
  // closed? manifold-3d is strict: every edge has exactly two faces, running opposite ways
  let m = null;
  try {
    const mesh = new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(fixed), triVerts: Uint32Array.from({ length: fixed.length / 3 }, (_, i) => i) });
    mesh.merge();
    m = new wasm.Manifold(mesh);
    const st = m.status();
    closed = (st === "NoError" || st === 0 || (st && st.value === 0)) && !m.isEmpty();
  } catch (e) { closed = false; }
  // lay flat: biggest flat sides of the hull (closed model, or the points if it is still open) against the current stand, most contact wins
  try {
    const h = (closed ? m.hull() : wasm.Manifold.hull(pointsOf(fixed))).getMesh();
    const hv = new Float32Array((h.vertProperties.length / h.numProp) * 3);
    for (let i = 0; i < hv.length; i++) hv[i] = h.vertProperties[Math.floor(i / 3) * h.numProp + (i % 3)];
    flatInfo = flatRotation(fixed, { verts: hv, tris: h.triVerts });
  } catch (e) { flatInfo = null; }
  showReport(r.report, m);
  update();
  setEnabled(true);
  status("");
  const soort = (name.match(/\.(stl|3mf|obj)$/i) || [, "stl"])[1].toLowerCase();
  track("repair-bestand-geladen", { soort, bron: name === "example-sword.stl" ? "voorbeeld" : "eigen", dicht: closed ? "ja" : "nee", gaten: r.report.holes });
}
function pointsOf(t) { const p = []; for (let i = 0; i < t.length; i += 3) p.push([t[i], t[i + 1], t[i + 2]]); return p; }
function setEnabled(on) { ["dl", "flat"].forEach((i) => ($(i).disabled = !on)); $("split").disabled = !on; }
setEnabled(false);

function showReport(rep, m) {
  const fixes = [];
  if (rep.holes) fixes.push(`closed ${plural(rep.holes, "hole", "holes")} with ${plural(rep.holeTriangles, "new triangle", "new triangles")}`);
  if (rep.flipped) fixes.push(`turned ${plural(rep.flipped, "triangle", "triangles")} the right way round`);
  if (rep.doubles) fixes.push(`removed ${plural(rep.doubles, "double triangle", "double triangles")}`);
  if (rep.broken) fixes.push(`removed ${plural(rep.broken, "triangle", "triangles")} without area`);
  const v = $("verdict");
  if (closed) {
    v.className = "sc-verdict is-ok";
    v.innerHTML = `<strong>${fixes.length ? "Repaired: the model is now closed" : "This model was already closed"}</strong>` +
      `<span>${fixes.length ? cap(fixes.join(", ")) + "." : "No holes, no flipped or double triangles found."} Volume ${fmt(m.volume() / 1000)} cm³.</span>`;
  } else {
    v.className = "sc-verdict is-big";
    const why = rep.badEdges ? `${plural(rep.badEdges, "edge is", "edges are")} shared by more than two faces (parts that cut through each other or touch at an edge).` : "Some open edges do not form a clean loop, so they could not be closed.";
    v.innerHTML = `<strong>Not fully closed yet</strong><span>${fixes.length ? cap(fixes.join(", ")) + ". " : ""}${why} The download has the repairs that worked; most slicers can print it, but the free splitter needs a closed model.</span>`;
  }
  if (closed && rep.badEdges) v.insertAdjacentHTML("beforeend", `<span class="sc-warn">${plural(rep.badEdges, "edge is", "edges are")} shared by more than two faces: two parts touch at an edge or a point. Check that spot before you print; a little overlap or a small gap there in a 3D program makes it clean.</span>`);
  if (rep.turnedShells && rep.parts > 1) v.insertAdjacentHTML("beforeend", `<span class="sc-warn">A loose shell was turned the right way round. Is your model hollow on purpose? Then check that the inside is still hollow before you print.</span>`);
  if (rep.bigHoles) v.insertAdjacentHTML("beforeend", `<span class="sc-warn">A big hole got a patch. Look at the orange part in the view: a patch is flat or a fan of triangles, not the shape that was missing.</span>`);
}
const cap = (s) => s[0].toUpperCase() + s.slice(1);

function update() {
  if (!fixed) return;
  const lay = $("flat").checked && flatInfo;
  placed = lay ? placeOnBed(fixed, flatInfo.R) : placeOnBed(fixed, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  const s = extents(placed).size;
  const touch = contactArea(placed);
  $("sizeinfo").textContent = `Size ${s.map(fmt).join(" x ")} mm (X x Y x Z). ` +
    (touch > 1 ? `${fmt(touch)} mm² sits flat on the plate.` : "No flat side touches the plate: use a brim or supports in your slicer.") +
    (lay && flatInfo.kept && touch >= 25 ? " It already stood on its flattest side, so it stays as it was." : "") +
    (lay && touch > 1 && touch < 25 ? " Only a small spot touches: a brim helps it stay put." : "");
  showModel();
}
$("flat").addEventListener("change", () => { update(); track("repair-plat", { aan: $("flat").checked ? "ja" : "nee" }); });

const outName = () => `${fileName}_repaired.stl`;
$("dl").addEventListener("click", () => {
  if (!placed) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([trisToSTL(placed)], { type: "model/stl" }));
  a.download = outName();
  document.body.append(a); a.click(); a.remove();
  status(`Downloaded ${outName()}.`);
  track("repair-download", { dicht: closed ? "ja" : "nee", plat: $("flat").checked ? "ja" : "nee" });
});
$("split").addEventListener("click", async () => {
  if (!placed) return;
  status("Handing the repaired model to the splitter (it stays in this browser)...");
  try { await putHandoff(outName(), trisToSTL(placed)); }
  catch (e) { status("Your browser blocked local storage, so the model cannot be handed over. Download it and drop it into the splitter.", true); return; }
  track("repair-naar-split", { dicht: closed ? "ja" : "nee" });
  location.href = "/tools/split/?from=repair";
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
engine().catch(() => {}); // start loading the engine right away

// 3D view: the repaired model on the plate, new patches in orange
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
function part(arr, color) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(arr, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, side: THREE.DoubleSide }));
}
function showModel() {
  holder.clear();
  const cut = placed.length - patches * 9;
  holder.add(part(placed.subarray(0, cut), "#5847d4"));
  if (patches) holder.add(part(placed.subarray(cut), "#e0a526"));
  const s = extents(placed).size;
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(s[0] * 1.4 + 10, s[1] * 1.4 + 10), new THREE.MeshBasicMaterial({ color: "#cfd3dd", transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
  plate.position.z = -0.01;
  holder.add(plate);
  $("empty").hidden = true;
  const r = Math.hypot(...s) / 2, c = new THREE.Vector3(0, 0, s[2] / 2);
  controls.target.copy(c);
  camera.position.copy(c.clone().add(new THREE.Vector3(1.1, -1.6, 0.9).normalize().multiplyScalar(r / Math.sin((camera.fov * Math.PI) / 360) * 1.05)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
}
