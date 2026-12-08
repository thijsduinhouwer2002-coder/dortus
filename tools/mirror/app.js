// Page logic for /tools/mirror/: mirror a model (corners of every triangle swapped, so it is not inside out),
// left and right in one file, or a half made whole. Manifold checks that the result is watertight.
// The math is in spiegel.js so the Node test checks the same triangles the page downloads.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { toManifold } from "../split/knip.js";
import { readModel, ACCEPT } from "../split/formats.js";
import { AXES, extents, mirrorInPlace, mirrorPair, flatSide, smallCut, joinHalf, manifoldToTris, trisToSTL } from "./spiegel.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };
const narrow = () => window.matchMedia("(max-width: 860px)").matches;
const bring = (id) => { if (narrow()) $(id).scrollIntoView({ behavior: "smooth", block: "start" }); };
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const f1 = (v) => (Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
const f0 = (v) => Math.round(v).toLocaleString("en-US");
$("file").accept = ACCEPT;
$("form").addEventListener("submit", (e) => e.preventDefault());

let wasmP = null;
const engine = () => (wasmP ||= Module().then((w) => { w.setup(); return w; }));
engine().catch(() => {});

let tris = null, fileName = "model", axis = 0, result = null, run = 0; // result: { tris, closed, volume, size }
const mode = () => document.querySelector('input[name="mode"]:checked').value;

async function setModel(buf, name) {
  const my = ++run;
  status("Reading the model...");
  try {
    ({ tris } = await readModel(buf, name));
    if (!tris.length) throw new Error("This file has no triangles in it.");
  } catch (e) { tris = null; result = null; setEnabled(false); status(e.message || String(e), true); bring("status"); return; }
  if (my !== run) return;
  fileName = name.replace(/\.(stl|3mf|obj)$/i, "").replace(/[^A-Za-z0-9 _.-]/g, "").trim() || "model";
  $("fileinfo").textContent = `${name}: ${f0(tris.length / 9)} triangles, ${extents(tris).size.map(f1).join(" x ")} mm`;
  // a half model? then start on "Make a half whole" along the axis with the biggest flat side
  if (name === "example-half-shield.stl") { setMode("whole"); setAxis(0); }
  setEnabled(true);
  await update();
  bring("results");
  const soort = (name.match(/\.(stl|3mf|obj)$/i) || [, "stl"])[1].toLowerCase();
  track("mirror-bestand-geladen", { soort, bron: name === "example-half-shield.stl" ? "voorbeeld" : "eigen" });
}
function setEnabled(on) { $("dl").disabled = !on; document.querySelectorAll("#axes button").forEach((b) => (b.disabled = !on)); }
setEnabled(false);
function setMode(v) { document.querySelector(`input[name="mode"][value="${v}"]`).checked = true; }
function setAxis(k) { axis = k; document.querySelectorAll("#axes button").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.k === k))); }

document.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener("change", () => update()));
document.querySelectorAll("#axes button").forEach((b) => b.addEventListener("click", () => { setAxis(+b.dataset.k); update(); }));
$("side").addEventListener("change", () => update());
let gapTimer = 0;
$("gap").addEventListener("input", () => { clearTimeout(gapTimer); gapTimer = setTimeout(update, 250); });
const gap = () => {
  const v = parseFloat(String($("gap").value).replace(",", "."));
  const ok = Number.isFinite(v) && v >= 0 && v <= 500;
  $("gap").classList.toggle("is-bad", !ok);
  return ok ? v : null;
};

async function update() {
  const m = mode();
  $("gapbox").hidden = m !== "pair";
  $("sidebox").hidden = m !== "whole";
  if (!tris) return;
  const my = ++run;
  const v = $("verdict");
  $("torepair").hidden = true;
  status("Mirroring...");
  let out = null, closed = false, note = "", warn = "";
  let wasm = null;
  try { wasm = await engine(); } catch (e) { wasm = null; }
  if (my !== run) return;
  if (m === "flip" || m === "pair") {
    const g = m === "pair" ? gap() : 0;
    if (g === null) { result = null; $("dl").disabled = true; status("Type a gap from 0 to 500 mm.", true); return; }
    out = m === "flip" ? mirrorInPlace(tris, axis) : mirrorPair(tris, axis, g);
    if (!wasm) result = { tris: out, closed: false, volume: null, unchecked: true };
    else try { const s = toManifold(wasm, out); closed = true; result = { tris: out, closed, volume: s.volume() }; s.delete(); }
    catch (e) { result = { tris: out, closed: false, volume: null }; }
  } else {
    const fs = flatSide(tris, axis);
    const side = $("side").value === "auto" ? fs.side : $("side").value;
    const area = side === "high" ? fs.high : fs.low;
    $("sidehint").textContent = fs.low + fs.high > 0
      ? `Flat area found: ${f0(fs.low)} mm² on the low side, ${f0(fs.high)} mm² on the high side of ${AXES[axis]}.`
      : `No flat side found along ${AXES[axis]}.`;
    if (!(area > 0)) {
      result = null; $("dl").disabled = true; draw(null);
      v.className = "sc-verdict is-big";
      v.innerHTML = `<strong>No flat side to mirror across</strong><span>Along ${AXES[axis]} this model is not cut flat on the ${side} side, so the two halves would not touch. Try another axis, or use Left and right.</span>`;
      status(""); return;
    }
    try {
      if (!wasm) throw new Error("The geometry engine did not load. Check your connection and reload the page.");
      const a = toManifold(wasm, tris), u = toManifold(wasm, joinHalf(tris, axis, side));
      const parts = u.decompose().length;
      out = manifoldToTris(u); closed = true;
      result = { tris: out, closed, volume: u.volume() };
      if (parts > 1) note = ` The two halves only touch in a few spots, so they stay ${parts} loose parts. Is this the cut side?`;
      const sc = smallCut(a, axis, area);
      if (sc.small) $("sidehint").textContent += " That is small for a cut: check the warning below.";
      if (sc.small) warn = `This flat side is only ${f0(area)} mm², while a slice through your model along ${AXES[axis]} is up to ${f0(sc.widest)} mm², so this is probably not where your model was cut in half. Look at the 3D view before you print, or try another axis.`;
      a.delete(); u.delete();
    } catch (e) {
      result = null; $("dl").disabled = true; draw(null);
      v.className = "sc-verdict is-big";
      const msg = /not watertight/.test(e.message || "") ? "Your model has holes or loose edges, so the two halves cannot be joined into one closed model. Close it first with the free repair tool, then come back." : (e.message || String(e));
      v.innerHTML = `<strong>Cannot join the halves</strong><span>${esc(msg)}</span>`;
      $("torepair").hidden = false;
      status(""); return;
    }
  }
  if (my !== run) return;
  result.size = extents(out).size;
  $("dl").disabled = false;
  const size = `${result.size.map(f1).join(" x ")} mm`;
  if (result.closed && warn) {
    v.className = "sc-verdict is-big";
    v.innerHTML = `<strong>Joined, but check the shape</strong><span>${esc(warn)} ${size}, ${f1(result.volume / 1000)} cm³, watertight (checked with Manifold).</span>`;
  } else if (result.unchecked) {
    v.className = "sc-verdict is-big";
    v.innerHTML = `<strong>Mirrored, but not checked</strong><span>${size}. The geometry engine did not load, so the watertight check did not run. The mirror itself is fine to download; reload the page to run the check.</span>`;
  } else if (result.closed) {
    v.className = "sc-verdict is-ok";
    v.innerHTML = `<strong>Watertight, ready for your slicer</strong><span>${size}, ${f1(result.volume / 1000)} cm³, ${f0(out.length / 9)} triangles. Checked with Manifold.${esc(note)}</span>`;
  } else {
    v.className = "sc-verdict is-big";
    v.innerHTML = `<strong>Mirrored, but not watertight</strong><span>${size}. Your model has holes or loose edges, so the mirror image has them too. Many slicers fix small holes; to be sure, close them first.</span>`;
    $("torepair").hidden = false;
  }
  status("");
  draw(out);
  syncDl2();
}
const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const outName = () => `${fileName}_${{ flip: "mirrored", pair: "left-right", whole: "whole" }[mode()]}_${AXES[axis]}.stl`;
// on a phone the results sit below the form: a second download button right under the verdict
const syncDl2 = () => { $("dl2").hidden = $("dl").disabled || !result; };
new MutationObserver(syncDl2).observe($("dl"), { attributes: true, attributeFilter: ["disabled"] });
$("dl2").addEventListener("click", () => $("dl").click());
$("dl").addEventListener("click", () => {
  if (!result) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([trisToSTL(result.tris)], { type: "model/stl" }));
  a.download = outName();
  document.body.append(a); a.click(); a.remove();
  status(`Downloaded ${outName()}.`);
  track("mirror-download", { modus: mode(), as: AXES[axis], dicht: result.closed ? "ja" : "nee" });
});

// file in
$("file").addEventListener("change", async () => { const f = $("file").files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));
drop.addEventListener("drop", async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
$("example").addEventListener("click", async () => {
  status("Loading the example half shield...");
  const r = await fetch(new URL("example-half-shield.stl", import.meta.url));
  setModel(await r.arrayBuffer(), "example-half-shield.stl");
});

// 3D view: the download in purple, your own model as a light ghost where it does not overlap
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
function draw(out) {
  holder.clear();
  $("legend").hidden = !out;
  if (!out) return;
  const ghost = mode() === "flip";
  $("ghostkey").hidden = !ghost;
  holder.add(new THREE.Mesh(geom(out), new THREE.MeshStandardMaterial({ color: "#5847d4", roughness: 0.6, metalness: 0.05 })));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const grow = (e, dx) => { for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], e.min[k] + (k ? 0 : dx)); max[k] = Math.max(max[k], e.max[k] + (k ? 0 : dx)); } };
  const eo = extents(out); grow(eo, 0);
  if (ghost) {
    // your own model in light grey to the left of the mirror image, so you can compare them (only on screen)
    const ei = extents(tris), dx = eo.min[0] - ei.max[0] - Math.max(eo.size[0], eo.size[1]) * 0.2;
    const g = new THREE.Mesh(geom(tris), new THREE.MeshStandardMaterial({ color: "#b9bdc9", roughness: 0.8 }));
    g.position.x = dx; holder.add(g); grow(ei, dx);
  }
  // center on what is shown, standing on the plate
  holder.position.set(-(min[0] + max[0]) / 2, -(min[1] + max[1]) / 2, -min[2]);
  $("empty").hidden = true;
  const size = max.map((v, k) => v - min[k]);
  const r = Math.max(1, Math.hypot(...size) / 2), c = new THREE.Vector3(0, 0, size[2] / 2);
  controls.target.copy(c);
  camera.position.copy(c.clone().add(new THREE.Vector3(0.35, -1.2, 1.3).normalize().multiplyScalar(r / Math.sin((camera.fov * Math.PI) / 360) * 1.1)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
}
