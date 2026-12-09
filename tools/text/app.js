// Page logic for /tools/text/: type a name or number, put it raised or engraved on a side of your model.
// The geometry is in tekst.js so the Node test checks the same shapes the page downloads.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import opentype from "https://cdn.jsdelivr.net/npm/opentype.js@1.3.4/dist/opentype.module.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { toManifold } from "../split/knip.js";
import { readModel, ACCEPT } from "../split/formats.js";
import { FACES, frame, addText, exampleTag, manifoldToTris, trisToSTL } from "./tekst.js";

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

let wasmP = null, fontP = null;
const engine = () => (wasmP ||= Module().then((w) => { w.setup(); return w; }));
const loadFont = () => (fontP ||= fetch(new URL("Poppins-Bold.ttf", import.meta.url)).then((r) => r.arrayBuffer()).then((b) => opentype.parse(b)));
engine().catch(() => {}); loadFont().catch(() => {});

let model = null, tris = null, fileName = "model", face = "top", result = null, run = 0;
const mode = () => document.querySelector('input[name="mode"]:checked').value;

function num(id, lo, hi) {
  const v = parseFloat(String($(id).value).replace(",", "."));
  const ok = Number.isFinite(v) && v >= lo && v <= hi;
  $(id).classList.toggle("is-bad", !ok);
  return ok ? v : null;
}

async function setModel(buf, name, man) {
  const my = ++run;
  status("Reading the model...");
  let wasm;
  try {
    wasm = await engine();
    if (model) { model.delete(); model = null; }
    if (man) { model = man; tris = manifoldToTris(man); }
    else {
      ({ tris } = await readModel(buf, name));
      if (!tris.length) throw new Error("This file has no triangles in it.");
      model = toManifold(wasm, tris);
      tris = manifoldToTris(model);
    }
  } catch (e) {
    tris = null; model = null; result = null; setEnabled(false); draw(null);
    const msg = /not watertight/.test(e.message || "")
      ? "Your model has holes or loose edges, so letters cannot be joined to it or cut into it cleanly. Close it first with the free repair tool, then come back."
      : (e.message || String(e));
    $("verdict").className = "sc-verdict is-big";
    $("verdict").innerHTML = `<strong>Cannot use this model yet</strong><span>${esc(msg)}</span>`;
    $("torepair").hidden = !/holes/.test(msg);
    status(""); bring("results"); return;
  }
  if (my !== run) return;
  fileName = name.replace(/\.(stl|3mf|obj)$/i, "").replace(/[^A-Za-z0-9 _.-]/g, "").trim() || "model";
  const b = model.boundingBox(), size = [0, 1, 2].map((k) => b.max[k] - b.min[k]);
  $("fileinfo").textContent = `${name}: ${f0(tris.length / 9)} triangles, ${size.map(f1).join(" x ")} mm`;
  $("torepair").hidden = true;
  if (man) { $("text").value = $("text").value || "Hello"; }
  setEnabled(true);
  syncSliders(true);
  await update();
  bring("results");
  const soort = man ? "voorbeeld" : (name.match(/\.(stl|3mf|obj)$/i) || [, "stl"])[1].toLowerCase();
  track("text-bestand-geladen", { soort, bron: man ? "voorbeeld" : "eigen" });
}
function setEnabled(on) {
  $("dl").disabled = !on || !result;
  document.querySelectorAll("#faces button").forEach((b) => (b.disabled = !on));
}
setEnabled(false);
function setFace(k) { face = k; document.querySelectorAll("#faces button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === k))); }

// the move sliders run across the side you picked
function syncSliders(reset) {
  if (!tris) return;
  const fr = frame(tris, face);
  const hw = (fr.max[0] - fr.min[0]) / 2, hh = (fr.max[1] - fr.min[1]) / 2;
  for (const [id, h] of [["dx", hw], ["dy", hh]]) {
    const s = $(id); s.min = String(-Math.ceil(h)); s.max = String(Math.ceil(h)); s.step = h > 50 ? "1" : "0.5";
    if (reset) s.value = "0";
  }
  showMoves();
}
const showMoves = () => { $("dxv").textContent = `${f1(+$("dx").value)} mm`; $("dyv").textContent = `${f1(+$("dy").value)} mm`; $("rotv").textContent = `${$("rot").value}°`; };

document.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener("change", () => { syncLabels(); update(); }));
document.querySelectorAll("#faces button").forEach((b) => b.addEventListener("click", () => { setFace(b.dataset.k); syncSliders(true); update(); }));
let timer = 0;
const later = () => { clearTimeout(timer); timer = setTimeout(update, 300); };
["text", "height", "depth", "spacing"].forEach((id) => $(id).addEventListener("input", later));
["dx", "dy", "rot"].forEach((id) => $(id).addEventListener("input", () => { showMoves(); later(); }));
function syncLabels() {
  const raise = mode() === "raise";
  $("depthlabel").textContent = raise ? "Sticks out (mm)" : "Depth (mm)";
  $("dl").textContent = $("dl2").textContent = raise ? "Download STL with raised text" : "Download STL with engraved text";
}
syncLabels();

async function update() {
  if (!model) return;
  const my = ++run;
  const v = $("verdict");
  const text = $("text").value.slice(0, 80);
  const height = num("height", 1, 200), depth = num("depth", 0.1, 50), spacing = num("spacing", -5, 50);
  if (height === null || depth === null || spacing === null) {
    result = null; $("dl").disabled = true;
    status("Letter height 1 to 200 mm, depth 0.1 to 50 mm, spacing -5 to 50 mm.", true); return;
  }
  if (!text.trim()) { result = null; $("dl").disabled = true; draw(tris); status("Type some text."); return; }
  status("Shaping the letters...");
  let wasm, font;
  try { [wasm, font] = await Promise.all([engine(), loadFont()]); }
  catch (e) { status("The geometry engine or the letters did not load. Check your connection and reload the page.", true); return; }
  if (my !== run) return;
  let r;
  try {
    r = addText(wasm, model, tris, font, text, { face, mode: mode(), height, depth, spacing, dx: +$("dx").value, dy: +$("dy").value, rot: +$("rot").value });
  } catch (e) {
    result = null; $("dl").disabled = true; status(e.message || String(e), true); return;
  }
  if (my !== run) { r.out.delete(); r.letters.delete(); return; }
  if (result && result.man) result.man.delete();
  const out = manifoldToTris(r.out);
  r.letters.delete();
  result = { tris: out, man: r.out, ...r };
  const raise = mode() === "raise";
  const changed = Math.abs(r.after - r.before);
  const warn = [];
  if (changed < 0.001) {
    r.out.delete(); result = null; $("dl").disabled = true; draw(tris);
    v.className = "sc-verdict is-big";
    v.innerHTML = `<strong>The letters miss your model</strong><span>Move them back onto the ${FACES[face].name.toLowerCase()} side with the sliders, or pick another side.</span>`;
    status(""); return;
  }
  if (r.spread > 3) {
    r.out.delete(); result = null; $("dl").disabled = true; draw(tris);
    v.className = "sc-verdict is-big";
    v.innerHTML = `<strong>This spot is too uneven for flat letters</strong><span>The surface under the text goes ${f1(r.spread)} mm up and down, so the letters would become a big block. Pick a flatter side, make the text smaller, or move it to a flat spot.</span>`;
    status(""); return;
  }
  if (r.miss > 0) warn.push(raise
    ? `Some letters hang past the edge of the model (${f0((100 * r.miss) / r.rays)}% of the text has nothing under it). Move them, or make them smaller.`
    : `Some letters run past the edge of the model, so they are cut open at the side. Move them, or make them smaller.`);
  if (r.parts > r.partsBefore) warn.push(raise
    ? `Some letters do not touch the model and would print as loose bits. Move them onto the model.`
    : `The engraving cuts all the way through, so ${r.parts - r.partsBefore} loose piece${r.parts - r.partsBefore > 1 ? "s fall" : " falls"} out (like the middle of an O). Make the depth smaller than the wall.`);
  if (r.spread > 0.3) warn.push(raise
    ? `This spot is not flat (${f1(r.spread)} mm high and low). The letters get a flat top, so they stick out more where the surface is lower.`
    : `This spot is not flat (${f1(r.spread)} mm high and low). The letters are cut to a flat bottom: at least ${f1(depth)} mm deep, deeper where the surface is higher.`);
  if (height < 4) warn.push(`Letters under about 4 mm tall are hard to print cleanly with a 0.4 mm nozzle (a common rule of thumb, not something we measured).`);
  const size = `${result.size.map(f1).join(" x ")} mm`;
  const what = raise ? `${f2(changed / 1000)} cm³ of letters added` : `${f2(changed / 1000)} cm³ cut away`;
  const line = `Text ${f1(r.width)} x ${f1(r.textHeight)} mm on the ${FACES[face].name.toLowerCase()} side, ${what}. Model now ${size}, watertight (checked with Manifold).`;
  if (warn.length) {
    v.className = "sc-verdict is-big";
    v.innerHTML = `<strong>Done, but check this</strong><span>${warn.map(esc).join(" ")}</span><span style="margin-top:0.4rem">${esc(line)}</span>`;
  } else {
    v.className = "sc-verdict is-ok";
    v.innerHTML = `<strong>Watertight, ready for your slicer</strong><span>${esc(line)}</span>`;
  }
  $("dl").disabled = false;
  status("");
  // on screen: raised letters in a lighter colour on your model, so they stand out (the download is one piece)
  if (raise) { const ex = r.out.subtract(model); draw(tris, manifoldToTris(ex)); ex.delete(); } else draw(out);
  syncDl2();
}

const outName = () => {
  const t = $("text").value.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "text";
  return `${fileName}_${mode() === "raise" ? "raised" : "engraved"}_${t}.stl`;
};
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
  track("text-download", { modus: mode(), kant: face, waarschuwing: $("verdict").classList.contains("is-big") ? "ja" : "nee" });
});

// file in
$("file").addEventListener("change", async () => { const f = $("file").files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));
drop.addEventListener("drop", async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
$("example").addEventListener("click", async () => {
  status("Making the example name tag...");
  try { const w = await engine(); setFace("top"); setModel(null, "name-tag.stl", exampleTag(w)); }
  catch (e) { status("The geometry engine did not load. Check your connection and reload the page.", true); }
});

// 3D view: the download in purple, seen from the side the text is on
const view = $("view");
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
view.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 4 / 3, 0.1, 100000);
camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 2.0));
const sun = new THREE.DirectionalLight(0xffffff, 1.8); scene.add(sun);
const holder = new THREE.Group(); scene.add(holder);
function resize() { const w = view.clientWidth, h = view.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
new ResizeObserver(resize).observe(view); resize();
(function loop() { controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); })();
let lastKey = "";
function draw(out, extra) {
  holder.clear();
  $("legend").hidden = !(extra && extra.length);
  if (!out) { $("empty").hidden = false; lastKey = ""; return; }
  $("empty").hidden = true;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(out, 3));
  g.computeVertexNormals();
  holder.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: "#5847d4", roughness: 0.55, metalness: 0.05, flatShading: true })));
  if (extra && extra.length) {
    const ge = new THREE.BufferGeometry();
    ge.setAttribute("position", new THREE.BufferAttribute(extra, 3));
    holder.add(new THREE.Mesh(ge, new THREE.MeshStandardMaterial({ color: "#f2a33a", roughness: 0.5, flatShading: true })));
    ge.computeBoundingBox(); g.computeBoundingBox(); g.boundingBox.union(ge.boundingBox);
  } else g.computeBoundingBox();
  const bb = g.boundingBox, c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
  holder.position.set(-c.x, -c.y, -bb.min.z);
  // only move the camera when the model or the side changes, so people can keep their own view while typing
  const key = `${fileName}|${face}|${tris.length}`;
  if (key === lastKey) return;
  lastKey = key;
  const f = FACES[face], o = new THREE.Vector3(...f.out), up = new THREE.Vector3(...f.up);
  const r = Math.max(1, sz.length() / 2), target = new THREE.Vector3(0, 0, sz.z / 2);
  // look at the side from outside, a bit from below the text so the letters show depth
  const dir = o.clone().multiplyScalar(1).add(up.clone().multiplyScalar(-0.35)).add(new THREE.Vector3(...f.right).multiplyScalar(0.15)).normalize();
  if (face === "top") dir.set(0.12, -0.55, 1).normalize();
  if (face === "bottom") dir.set(0.12, -0.55, -1).normalize();
  controls.target.copy(target);
  camera.position.copy(target.clone().add(dir.multiplyScalar((r / Math.sin((camera.fov * Math.PI) / 360)) * 1.05)));
  // light from low over the side, so raised and engraved letters cast clear shading
  sun.position.copy(target.clone().add(new THREE.Vector3(...f.right).multiplyScalar(-r)).add(up.clone().multiplyScalar(r * 1.6)).add(o.clone().multiplyScalar(r * 0.9)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
}
