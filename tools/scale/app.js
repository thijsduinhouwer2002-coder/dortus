// Page logic for the scale tool. Scaling is plain math on the triangles, so no geometry engine is needed.
// The reader (STL, 3MF, OBJ) and the printer list are shared with the splitter in ../split/.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { PRINTERS } from "../split/knip.js";
import { readModel, ACCEPT } from "../split/formats.js";
import { putHandoff } from "../split/handoff.js";
import { scaleTris, extents, trisToSTL, fitCheck, MARGIN } from "./schaal.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const fmt = (v) => (Math.round(v * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
const num = (v) => String(Math.round(v * 100) / 100); // for the number fields: no thousands comma
$("file").accept = ACCEPT;
$("form").addEventListener("submit", (e) => e.preventDefault());

// printers
for (const [key, name, [x, y, z]] of PRINTERS) $("printer").add(new Option(`${name} (${x} x ${y} x ${z} mm)`, key, key === "A1", key === "A1"));
$("printer").add(new Option("Custom size", "CUSTOM"));
$("printer").addEventListener("change", () => { $("custom").hidden = $("printer").value !== "CUSTOM"; update(); });
["cx", "cy", "cz"].forEach((i) => $(i).addEventListener("input", update));
const bed = () => {
  if ($("printer").value === "CUSTOM") return ["cx", "cy", "cz"].map((i) => Math.min(2000, Math.max(20, +$(i).value || 200)));
  return PRINTERS.find((p) => p[0] === $("printer").value)[2];
};
const printerName = () => $("printer").value === "CUSTOM" ? `your ${bed().join(" x ")} mm printer` : "the " + PRINTERS.find((p) => p[0] === $("printer").value)[1];

// model
let tris = null, box0 = null, ext0 = [1, 1, 1], fileName = "model", factors = [1, 1, 1];
async function setModel(buffer, name) {
  let kind;
  try {
    ({ tris, kind } = await readModel(buffer, name));
    if (!tris.length) throw new Error("This file has no triangles in it.");
  } catch (e) { tris = null; setEnabled(false); status(e.message || String(e), true); return; }
  fileName = name.replace(/\.(stl|3mf|obj)$/i, "").replace(/[^A-Za-z0-9 _.-]/g, "").trim() || "model";
  box0 = extents(tris); ext0 = box0.size;
  if (ext0.some((v) => !(v > 0))) { tris = null; setEnabled(false); status("This model is flat in one direction, so it cannot be scaled to a size.", true); return; }
  $("fileinfo").textContent = `${name} (${kind}): ${(tris.length / 9).toLocaleString("en-US")} triangles`;
  $("now").textContent = `Size now: ${ext0.map(fmt).join(" x ")} mm (X x Y x Z)`;
  setFactors([1, 1, 1]);
  setEnabled(true);
  status(Math.max(...ext0) < 5 ? "This model is tiny: was it made in meters or inches? Use the buttons below." : "");
  showModel();
  const soort = (name.match(/\.(stl|3mf|obj)$/i) || [, "stl"])[1].toLowerCase();
  track("schaal-bestand-geladen", { soort, bron: name === "example-sword.stl" ? "voorbeeld" : "eigen" });
}
function setEnabled(on) { ["x", "y", "z", "pct", "dl", "lock"].forEach((i) => ($(i).disabled = !on)); document.querySelectorAll("[data-mul]").forEach((b) => (b.disabled = !on)); }
setEnabled(false);

// the size fields: X, Y, Z in mm and one percentage
const FIELDS = ["x", "y", "z", "pct"], BAD = "Type a size above 0.";
function markBad(id, bad) {
  $(id).classList.toggle("is-bad", bad);
  $(id).setAttribute("aria-invalid", bad ? "true" : "false");
  const any = FIELDS.some((i) => $(i).classList.contains("is-bad"));
  $("dl").disabled = any || !tris;
  $("split").disabled = any;
  if (any) status(BAD, true);
  else if ($("status").textContent === BAD) status("");
}
// leaving a field with a wrong value puts the last good size back
FIELDS.forEach((id) => $(id).addEventListener("change", () => { if ($(id).classList.contains("is-bad")) setFactors(factors); }));
function setFactors(f, skip) {
  FIELDS.forEach((i) => markBad(i, false));
  factors = f.map((v) => Math.min(100000, Math.max(1e-4, v)));
  ["x", "y", "z"].forEach((id, k) => { if (id !== skip) $(id).value = num(ext0[k] * factors[k]); });
  if (skip !== "pct") $("pct").value = factors.every((v) => Math.abs(v - factors[0]) < 1e-9) ? num(factors[0] * 100) : "";
  update();
}
["x", "y", "z"].forEach((id, k) => $(id).addEventListener("input", () => {
  const v = +$(id).value;
  if (!($(id).value.trim() && v > 0)) { markBad(id, true); return; }
  const s = v / ext0[k];
  setFactors($("lock").checked ? [s, s, s] : factors.map((f, j) => (j === k ? s : f)), id);
}));
$("pct").addEventListener("input", () => {
  const v = +$("pct").value;
  if (!($("pct").value.trim() && v > 0)) { markBad("pct", true); return; }
  setFactors([v / 100, v / 100, v / 100], "pct");
});
$("lock").addEventListener("change", () => { if ($("lock").checked) setFactors([factors[0], factors[0], factors[0]]); });
document.querySelectorAll("[data-mul]").forEach((b) => b.addEventListener("click", () => {
  const m = +b.dataset.mul;
  setFactors(factors.map((f) => f * m));
  status("");
}));

// fit verdict and the bed box
let fit = null;
function update() {
  if (!tris) return;
  const size = ext0.map((v, k) => v * factors[k]);
  fit = fitCheck(size, bed());
  const v = $("verdict");
  v.className = "sc-verdict " + (fit.fits ? "is-ok" : "is-big");
  const s = size.map(fmt).join(" x ");
  if (fit.fits && !fit.turned) v.innerHTML = `<strong>Fits ${esc(printerName())}</strong><span>${s} mm, with at least ${MARGIN} mm to spare on every side.</span>`;
  else if (fit.fits) v.innerHTML = `<strong>Fits ${esc(printerName())} ${fit.turned === "flat" ? "if you lay it on its side" : "if you turn it 90 degrees"}</strong><span>${s} mm. ${fit.turned === "flat" ? "Use Lay on face in your slicer" : "Turn it on the plate in your slicer"}.</span>`;
  else v.innerHTML = `<strong>Too big for ${esc(printerName())}</strong><span>${s} mm does not fit a ${bed().join(" x ")} mm bed, even turned. Split it into parts that fit, with pin holes where the cut face is big enough (thin cuts get glued).</span>`;
  if (Math.max(...size) < 5) v.insertAdjacentHTML("beforeend", `<span class="sc-warn">That is under 5 mm. Is this the size you meant? If the model was made in meters or inches, use the buttons above.</span>`);
  $("split").hidden = fit.fits;
  $("splitnote").hidden = fit.fits;
  drawBed();
}
const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// download and hand over to the splitter
function scaledSTL() { return trisToSTL(scaleTris(tris, factors)); }
const outName = () => `${fileName}_${ext0.map((v, k) => Math.round(v * factors[k])).join("x")}mm.stl`;
$("dl").addEventListener("click", () => {
  if (!tris) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([scaledSTL()], { type: "model/stl" }));
  a.download = outName();
  document.body.append(a); a.click(); a.remove();
  status(`Downloaded ${outName()}.`);
  track("schaal-download", { past: fit && fit.fits ? "ja" : "nee", printer: $("printer").value });
});
$("split").addEventListener("click", async () => {
  if (!tris) return;
  status("Handing the scaled model to the splitter (it stays in this browser)...");
  try {
    await putHandoff(outName(), scaledSTL());
  } catch (e) { status("Your browser blocked local storage, so the model cannot be handed over. Download it and drop it into the splitter.", true); return; }
  track("schaal-naar-split", { printer: $("printer").value });
  const q = new URLSearchParams({ from: "scale", printer: $("printer").value });
  if ($("printer").value === "CUSTOM") bed().forEach((v, k) => q.set(["cx", "cy", "cz"][k], v));
  location.href = `/tools/split/?${q}`;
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

// 3D view: the model at its new size inside the build volume of the chosen printer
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
const holder = new THREE.Group(); scene.add(holder);
const bedGroup = new THREE.Group(); scene.add(bedGroup);
let mesh = null;
function resize() { const w = view.clientWidth, h = view.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
new ResizeObserver(resize).observe(view); resize();
(function loop() {
  if (mesh) {
    // keep the model standing on the plate, centered, at its new size
    mesh.scale.set(...factors);
    const b = box0;
    mesh.position.set(-(b.min[0] + b.size[0] / 2) * factors[0], -(b.min[1] + b.size[1] / 2) * factors[1], -b.min[2] * factors[2]);
  }
  controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop);
})();
function showModel() {
  holder.clear();
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(tris, 3));
  g.computeVertexNormals();
  mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: "#5847d4", roughness: 0.6, metalness: 0.05 }));
  holder.add(mesh);
  $("empty").hidden = true;
  frame();
}
function drawBed() {
  bedGroup.clear();
  if (!tris) return;
  const [bx, by, bz] = bed();
  const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(bx, by, bz)), new THREE.LineBasicMaterial({ color: fit && fit.fits ? "#2e9e6b" : "#b42318" }));
  box.position.set(0, 0, bz / 2);
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(bx, by), new THREE.MeshBasicMaterial({ color: "#cfd3dd", transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
  plate.position.z = -0.01;
  bedGroup.add(box, plate);
  frame();
}
function frame() {
  if (!mesh) return;
  const size = ext0.map((v, k) => v * factors[k]), [bx, by, bz] = bed();
  const w = Math.max(size[0], bx), d = Math.max(size[1], by), h = Math.max(size[2], bz);
  const r = Math.hypot(w, d, h) / 2, c = new THREE.Vector3(0, 0, h / 2);
  controls.target.copy(c);
  camera.position.copy(c.clone().add(new THREE.Vector3(1.1, -1.6, 0.9).normalize().multiplyScalar(r / Math.sin((camera.fov * Math.PI) / 360) * 1.05)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
}
