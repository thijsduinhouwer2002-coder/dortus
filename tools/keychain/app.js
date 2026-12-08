// Page logic for /tools/keychain/: a keychain or name tag from nothing, with your name raised or engraved.
// The geometry is in sleutelhanger.js so the Node test checks the same shapes the page downloads.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import opentype from "https://cdn.jsdelivr.net/npm/opentype.js@1.3.4/dist/opentype.module.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { makeKeychain, manifoldToTris, trisToSTL } from "./sleutelhanger.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const f1 = (v) => (Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
const f2 = (v) => (Math.round(v * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
$("form").addEventListener("submit", (e) => e.preventDefault());

let wasmP = null, fontP = null;
const engine = () => (wasmP ||= Module().then((w) => { w.setup(); return w; }));
const loadFont = () => (fontP ||= fetch(new URL("Poppins-Bold.ttf", import.meta.url)).then((r) => r.arrayBuffer()).then((b) => opentype.parse(b)));

let result = null, run = 0, shape = "rounded", hole = "left";
const mode = () => document.querySelector('input[name="mode"]:checked').value;
function num(id, lo, hi) {
  const v = parseFloat(String($(id).value).replace(",", "."));
  const ok = Number.isFinite(v) && v >= lo && v <= hi;
  $(id).classList.toggle("is-bad", !ok);
  return ok ? v : null;
}
const pick = (group, k) => document.querySelectorAll(`#${group} button`).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === k)));
document.querySelectorAll("#shapes button").forEach((b) => b.addEventListener("click", () => { shape = b.dataset.k; pick("shapes", shape); update(); }));
document.querySelectorAll("#holes button").forEach((b) => b.addEventListener("click", () => { hole = b.dataset.k; pick("holes", hole); $("holed").disabled = hole === "none"; update(); }));
document.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener("change", () => { syncLabels(); update(); }));
let timer = 0;
const later = () => { clearTimeout(timer); timer = setTimeout(update, 300); };
["text", "height", "depth", "thick", "margin", "holed", "spacing"].forEach((id) => $(id).addEventListener("input", later));
function syncLabels() {
  const raise = mode() === "raise";
  $("depthlabel").textContent = raise ? "Letters stick out (mm)" : "Engrave depth (mm)";
  
  $("twocol").hidden = !raise;
}
syncLabels();

async function update() {
  const my = ++run;
  const v = $("verdict");
  const text = $("text").value.slice(0, 40);
  const height = num("height", 3, 60), depth = num("depth", 0.2, 10), thick = num("thick", 1, 20);
  const margin = num("margin", 0.5, 30), holeD = num("holed", 2, 20), spacing = num("spacing", -5, 20);
  const off = () => { result = null; setDl(false); };
  if ([height, depth, thick, margin, holeD, spacing].includes(null)) {
    off(); status("Letter height 3 to 60 mm, letters 0.2 to 10 mm, plate 1 to 20 mm, border 0.5 to 30 mm, hole 2 to 20 mm, spacing -5 to 20 mm.", true); return;
  }
  if (!text.trim()) { off(); draw(null); status("Type a name or a word."); return; }
  status("Making your keychain...");
  let wasm, font;
  try { [wasm, font] = await Promise.all([engine(), loadFont()]); }
  catch (e) { status("The geometry engine or the letters did not load. Check your connection and reload the page.", true); return; }
  if (my !== run) return;
  let r;
  try { r = makeKeychain(wasm, font, text, { shape, hole, holeD, margin, thick, mode: mode(), height, depth, spacing }); }
  catch (e) { off(); status(e.message || String(e), true); return; }
  if (my !== run) { r.out.delete(); r.plate.delete(); r.letters.delete(); return; }
  if (result) { result.out.delete(); result.plate.delete(); result.letters.delete(); }
  const raise = mode() === "raise";
  result = { ...r, tris: manifoldToTris(r.out) };
  const warn = [];
  if (r.platePieces > 1) warn.push(`The border does not join all letters into one piece, so the tag would print as ${r.platePieces} loose bits. Make the border wider, the spacing smaller, or pick another shape.`);
  else if (r.parts > 1) warn.push(raise ? `Some parts are loose. Make the border wider.` : `The engraving goes through the plate, so ${r.parts - 1} piece${r.parts > 2 ? "s fall" : " falls"} out (like the middle of an O). Make the depth smaller than the plate (${f1(thick)} mm).`);
  if (!raise && depth > thick - 0.8 && r.parts === 1) warn.push(`Only ${f1(thick - depth)} mm of plate is left under the letters. That can break; 1 mm or more is safer.`);
  if (height < 5) warn.push(`Letters under about 5 mm tall get hard to read on a keychain with a 0.4 mm nozzle (a common rule of thumb, not something we measured).`);
  if (hole !== "none" && holeD < 4) warn.push(`A ${f1(holeD)} mm hole is small for most key rings. Measure your ring wire; 4 to 6 mm suits many.`);
  if (thick < 2) warn.push(`A plate under 2 mm bends easily.`);
  const line = `Keychain ${result.size.map(f1).join(" x ")} mm, ${f2(r.volume / 1000)} cm³${hole !== "none" ? `, ${f1(holeD)} mm hole` : ""}. Watertight (checked with Manifold).`;
  if (warn.length) {
    v.className = "sc-verdict is-big";
    v.innerHTML = `<strong>${r.platePieces > 1 || r.parts > 1 ? "Check this before you print" : "Done, but check this"}</strong><span>${warn.map(esc).join(" ")}</span><span>${esc(line)}</span>`;
  } else {
    v.className = "sc-verdict is-ok";
    v.innerHTML = `<strong>Watertight, ready for your slicer</strong><span>${esc(line)}</span>`;
  }
  setDl(true);
  status("");
  if (raise) draw(manifoldToTris(r.plate), manifoldToTris(r.letters));
  else { // show the floor of the engraving in orange so the name reads on screen (the download is one piece)
    const b = r.out.boundingBox(), slab = wasm.Manifold.cube([b.max[0] - b.min[0] + 2, b.max[1] - b.min[1] + 2, 0.06]).translate([b.min[0] - 1, b.min[1] - 1, thick - depth]);
    const floor = r.letters.intersect(slab); draw(result.tris, manifoldToTris(floor)); floor.delete(); slab.delete();
  }
}
function setDl(on) { $("dl").disabled = $("dl2").disabled = $("dlp").disabled = $("dll").disabled = !on; $("dl2").hidden = !on; }
setDl(false);

const slug = () => $("text").value.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "keychain";
function save(tris, name, what) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([trisToSTL(tris)], { type: "model/stl" }));
  a.download = name; document.body.append(a); a.click(); a.remove();
  status(`Downloaded ${name}.`);
  track("keychain-download", { wat: what, vorm: shape, gat: hole, modus: mode(), waarschuwing: $("verdict").classList.contains("is-big") ? "ja" : "nee" });
}
$("dl").addEventListener("click", () => { if (result) save(result.tris, `keychain_${slug()}_${mode() === "raise" ? "raised" : "engraved"}.stl`, "een-stuk"); });
$("dl2").addEventListener("click", () => $("dl").click());
$("dlp").addEventListener("click", () => { if (result) save(manifoldToTris(result.plate), `keychain_${slug()}_base.stl`, "tweekleur-plaat"); });
$("dll").addEventListener("click", () => { if (result) save(manifoldToTris(result.letters), `keychain_${slug()}_letters.stl`, "tweekleur-letters"); });

// 3D view: plate in purple, raised letters in orange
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
let lastR = 0;
function mesh(t, color) {
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(t, 3)); g.computeVertexNormals(); g.computeBoundingBox();
  holder.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, flatShading: true }))); return g.boundingBox;
}
function draw(main, extra) {
  holder.clear();
  $("legend").hidden = !(extra && extra.length);
  $("legend").innerHTML = mode() === "raise" ? '<i style="background:#5847d4"></i>plate <i style="background:#f2a33a"></i>letters' : '<i style="background:#5847d4"></i>keychain <i style="background:#f2a33a"></i>bottom of the letters';
  if (!main) { $("empty").hidden = false; return; }
  $("empty").hidden = true;
  const bb = mesh(main, "#5847d4");
  if (extra && extra.length) bb.union(mesh(extra, "#f2a33a"));
  const c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
  holder.position.set(-c.x, -c.y, -bb.min.z);
  const r = Math.max(1, sz.length() / 2);
  // only move the camera when the size changes a lot, so people keep their own view while typing
  if (Math.abs(r - lastR) < lastR * 0.25) return;
  lastR = r;
  const target = new THREE.Vector3(0, 0, sz.z / 2), dir = new THREE.Vector3(0.1, -0.75, 1).normalize();
  controls.target.copy(target);
  camera.position.copy(target.clone().add(dir.multiplyScalar((r / Math.sin((camera.fov * Math.PI) / 360)) * 0.95)));
  sun.position.copy(target.clone().add(new THREE.Vector3(-r, r * 0.6, r * 1.4)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
}
update();
