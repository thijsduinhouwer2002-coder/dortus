// Page logic for /tools/thread-in-stl/: put a threaded hole or a threaded stud on a side of your own model.
// The geometry is in draadstl.js so the Node test checks the same shapes the page downloads.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { toManifold } from "../split/knip.js";
import { readModel, ACCEPT } from "../split/formats.js";
import { FACES, SIZES, frame, addThread, exampleBlock, manifoldToTris, trisToSTL, maxClearance } from "./draadstl.js";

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

let model = null, tris = null, fileName = "model", face = "top", result = null, run = 0;
const kind = () => document.querySelector('input[name="kind"]:checked').value;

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
      ? "Your model has holes or loose edges, so a thread cannot be cut into it or joined to it cleanly. Close it first with the free repair tool, then come back."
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
  setEnabled(true);
  syncSliders(true);
  await update();
  bring("results");
  const soort = man ? "voorbeeld" : (name.match(/\.(stl|3mf|obj)$/i) || [, "stl"])[1].toLowerCase();
  track("threadstl-bestand-geladen", { soort, bron: man ? "voorbeeld" : "eigen" });
}
function setEnabled(on) {
  $("dl").disabled = !on || !result;
  document.querySelectorAll("#faces button").forEach((b) => (b.disabled = !on));
}
setEnabled(false);
function setFace(k) { face = k; document.querySelectorAll("#faces button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.k === k))); }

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
const showMoves = () => { $("dxv").textContent = `${f1(+$("dx").value)} mm`; $("dyv").textContent = `${f1(+$("dy").value)} mm`; };

// the clearance only matters for a hole (the stud is the true bolt size); cap it like the thread maker does
function syncKind() {
  const hole = kind() === "hole";
  $("clearbox").hidden = !hole;
  $("throughbox").hidden = !hole;
  const through = hole && $("through").checked;
  $("lenlabel").textContent = hole ? "Depth (mm)" : "Sticks out (mm)";
  $("length").disabled = through;
  const s = SIZES[$("size").value];
  $("clearhint").textContent = `Gap between your bolt and the printed thread. ${$("size").value} allows up to ${f2(maxClearance(s.p))} mm. Not sure? Print the fit test from the thread maker first.`;
  $("sizehint").textContent = /^M[345]$/.test($("size").value) ? "Very small teeth: hard to print well with a 0.4 mm nozzle. M6 or larger prints more reliably. For small sizes a heat-set insert is often the better choice." : "";
  $("dl").textContent = $("dl2").textContent = hole ? "Download STL with threaded hole" : "Download STL with threaded stud";
}
document.querySelectorAll('input[name="kind"]').forEach((r) => r.addEventListener("change", () => { syncKind(); update(); }));
$("through").addEventListener("change", () => { syncKind(); update(); });
$("size").addEventListener("change", () => {
  // keep the gap inside what this size allows (M3: 0.13 mm)
  const mx = maxClearance(SIZES[$("size").value].p);
  $("clearance").value = String(Math.min(wantGap, mx));
  syncKind(); update();
});
document.querySelectorAll("#faces button").forEach((b) => b.addEventListener("click", () => { setFace(b.dataset.k); syncSliders(true); update(); }));
let timer = 0;
const later = () => { clearTimeout(timer); timer = setTimeout(update, 300); };
let wantGap = 0.2; // the gap you typed; a small size caps it, a bigger size gives it back
$("clearance").addEventListener("input", () => { const g = parseFloat($("clearance").value.replace(",", ".")); if (Number.isFinite(g)) wantGap = g; });
["length", "clearance"].forEach((id) => $(id).addEventListener("input", later));
["dx", "dy"].forEach((id) => $(id).addEventListener("input", () => { showMoves(); later(); }));
syncKind();

async function update() {
  if (!model) return;
  const my = ++run;
  const v = $("verdict");
  const hole = kind() === "hole", through = hole && $("through").checked;
  const size = $("size").value, s = SIZES[size];
  const length = through ? 1 : num("length", 1, 150);
  const clearance = hole ? num("clearance", 0, maxClearance(s.p)) : 0;
  if (length === null || clearance === null) {
    result = null; $("dl").disabled = true;
    status(`Depth or length 1 to 150 mm, gap 0 to ${f2(maxClearance(s.p))} mm for ${size}.`, true); return;
  }
  status(hole ? "Cutting the thread..." : "Adding the stud...");
  let wasm;
  try { wasm = await engine(); }
  catch (e) { status("The geometry engine did not load. Check your connection and reload the page.", true); return; }
  if (my !== run) return;
  let r;
  try { r = addThread(wasm, model, tris, { face, kind: kind(), size, length, clearance, through, dx: +$("dx").value, dy: +$("dy").value }); }
  catch (e) { result = null; $("dl").disabled = true; status(e.message || String(e), true); return; }
  if (my !== run) { r.out.delete(); r.tool.delete(); return; }
  if (result && result.man) result.man.delete();
  const side = FACES[face].name.toLowerCase();
  const fail = (title, text) => {
    r.out.delete(); r.tool.delete(); result = null; $("dl").disabled = true; draw(tris);
    v.className = "sc-verdict is-big"; v.innerHTML = `<strong>${esc(title)}</strong><span>${esc(text)}</span>`; status("");
  };
  if (r.coreMiss === r.rays || Math.abs(r.after - r.before) < 0.001) return fail("The thread misses your model", `Move it back onto the ${side} side with the sliders, or pick another side.`);
  if (r.spread > 3) return fail("This spot is too uneven", `The surface here goes ${f1(r.spread)} mm up and down. A thread needs a fairly flat spot: pick a flatter side or move it.`);
  const warn = [];
  if (r.coreMiss > 0) warn.push(hole ? `The hole runs past the edge of the model, so the thread is open at the side. Move it inward.` : `The stud hangs past the edge of the model. Move it inward.`);
  else if (r.miss > 0) warn.push(`Less than 1.5 mm of wall around the thread on part of the edge. Thin walls around a thread can split; move it inward if you can (a rule of thumb, not something we measured).`);
  if (hole && !through && !r.coreMiss && r.genusAfter > r.genusBefore) warn.push(`The hole comes out on the other side of the model. Make it less deep, or tick "All the way through".`);
  if (r.parts > r.partsBefore) warn.push(`The thread cuts the model into ${r.parts} pieces. Make it smaller or move it.`);
  if (r.spread > 0.3) warn.push(`This spot is not flat (${f1(r.spread)} mm high and low). The thread starts at the lowest point.`);
  if (!hole && (face === "bottom")) warn.push(`A stud on the bottom points down into the bed. Turn the part in your slicer, or put the stud on another side.`);
  if (!hole && face !== "top" && face !== "bottom") warn.push(`A stud on a side wall prints lying down, with the thread flat on its side. It prints best pointing up, so turn the part if you can.`);
  const dims = hole
    ? `${size} threaded hole (${f2(s.d)} mm, pitch ${f2(s.p)} mm, gap ${f2(r.clearance)} mm), ${through ? "all the way through" : `${f1(length)} mm deep`}, on the ${side} side, ${f2((r.before - r.after) / 1000)} cm³ cut away.`
    : `${size} threaded stud (${f2(s.d)} mm, pitch ${f2(s.p)} mm), sticks out ${f1(length)} mm on the ${side} side.`;
  const line = `${dims} Model now ${r.size.map(f1).join(" x ")} mm, watertight (checked with Manifold).`;
  result = { tris: manifoldToTris(r.out), man: r.out, ...r };
  if (warn.length) {
    v.className = "sc-verdict is-big";
    v.innerHTML = `<strong>Done, but check this</strong><span>${warn.map(esc).join(" ")}</span><span>${esc(line)}</span>`;
  } else {
    v.className = "sc-verdict is-ok";
    v.innerHTML = `<strong>Watertight, ready for your slicer</strong><span>${esc(line)}</span>`;
  }
  $("dl").disabled = false;
  status("");
  if (!hole) { const ex = r.out.subtract(model); draw(result.tris, manifoldToTris(ex)); ex.delete(); }
  else draw(result.tris);
  r.tool.delete();
  syncDl2();
}

const outName = () => `${fileName}_${$("size").value}_${kind() === "hole" ? "hole" : "stud"}.stl`;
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
  track("threadstl-download", { soort: kind(), maat: $("size").value, kant: face, waarschuwing: $("verdict").classList.contains("is-big") ? "ja" : "nee" });
});

$("file").addEventListener("change", async () => { const f = $("file").files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));
drop.addEventListener("drop", async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
$("example").addEventListener("click", async () => {
  status("Making the example block...");
  try { const w = await engine(); setFace("top"); setModel(null, "block.stl", exampleBlock(w)); }
  catch (e) { status("The geometry engine did not load. Check your connection and reload the page.", true); }
});

// 3D view: the download in purple, a stud in orange, seen from the side you picked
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
  g.computeBoundingBox();
  if (extra && extra.length) {
    const ge = new THREE.BufferGeometry();
    ge.setAttribute("position", new THREE.BufferAttribute(extra, 3));
    // a hair outward so the orange stud shows on top of the purple copy of it in the download
    holder.add(new THREE.Mesh(ge, new THREE.MeshStandardMaterial({ color: "#f2a33a", roughness: 0.5, flatShading: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })));
  }
  const bb = g.boundingBox, c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
  holder.position.set(-c.x, -c.y, -bb.min.z);
  const key = `${fileName}|${face}|${tris.length}`;
  if (key === lastKey) return;
  lastKey = key;
  const f = FACES[face], o = new THREE.Vector3(...f.out), up = new THREE.Vector3(...f.up);
  const r = Math.max(1, sz.length() / 2), target = new THREE.Vector3(0, 0, sz.z / 2);
  // look into the side from outside and a bit above, so you can see down into a hole
  const dir = o.clone().add(up.clone().multiplyScalar(0.45)).add(new THREE.Vector3(...f.right).multiplyScalar(0.25)).normalize();
  if (face === "top") dir.set(0.3, -0.7, 1).normalize();
  if (face === "bottom") dir.set(0.3, -0.7, -1).normalize();
  controls.target.copy(target);
  camera.position.copy(target.clone().add(dir.multiplyScalar((r / Math.sin((camera.fov * Math.PI) / 360)) * 1.05)));
  sun.position.copy(target.clone().add(new THREE.Vector3(...f.right).multiplyScalar(-r)).add(up.clone().multiplyScalar(r * 1.6)).add(o.clone().multiplyScalar(r * 1.2)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
}
