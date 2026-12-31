// Page logic for /tools/fit/: size of the model and, for every printer of the splitter, fits / fits when turned / parts.
// The rules and the part count come from the splitter itself (../split/knip.js via fit.js), so the numbers match it.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { PRINTERS, toManifold, usable, DEFAULTS } from "../split/knip.js";
import { closeModel, joinShells } from "../split/dicht.js";
import { readModel, ACCEPT } from "../split/formats.js";
import { putHandoff } from "../split/handoff.js";
import { extents } from "../scale/schaal.js";
import { fitStatus, partsFor, unitHint } from "./fit.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const fmt = (v) => (Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
const int = (v) => v.toLocaleString("en-US");
$("file").accept = ACCEPT;
$("form").addEventListener("submit", (e) => e.preventDefault());

let wasmP = null;
const engine = () => (wasmP ||= Module().then((w) => { w.setup(); return w; }));
engine().catch(() => {});

let tris = null, size = null, model = null, buffer = null, fileName = "model", run = 0, pick = "A1";
const rows = []; // { key, name, bed, el }
const counted = new Map(); // bed "x,y,z" -> { parts, pins } or { error }

async function setModel(buf, name) {
  const my = ++run;
  $("own").disabled = true;
  status("Reading the model...");
  try {
    ({ tris } = await readModel(buf, name));
    if (!tris.length) throw new Error("This file has no triangles in it.");
  } catch (e) { tris = null; status(e.message || String(e), true); return; }
  buffer = buf; fileName = name;
  size = extents(tris).size;
  counted.clear();
  model = null;
  $("fileinfo").textContent = `${name}: ${int(tris.length / 9)} triangles`;
  const hint = unitHint(size);
  const v = $("verdict");
  v.className = "sc-verdict";
  v.innerHTML = `<strong>${size.map(fmt).join(" x ")} mm</strong><span>X x Y x Z, the way it stands in the file.</span>` +
    (hint === "small" ? `<span class="sc-warn">That is very small. Was it made in inches or meters? <a href="/tools/scale/" data-umami-event="naar-tools-scale" data-umami-event-pagina="tools-fit">Fix the size with the free scale tool</a>.</span>` : "") +
    (hint === "huge" ? `<span class="sc-warn">That is over 3 meters. Was it made in cm or meters while your slicer reads mm? <a href="/tools/scale/" data-umami-event="naar-tools-scale" data-umami-event-pagina="tools-fit">Fix the size with the free scale tool</a>.</span>` : "") +
    (name === "example-sword.stl" ? `<span class="sc-tip">The example sword is 1 meter long, so it fits no printer in one piece. The list shows how many parts it takes on each one. Drop in your own file to check it.</span>` : "");
  rows.length = 0;
  $("list").innerHTML = "";
  for (const [key, pname, bed] of PRINTERS) addRow(key, pname, bed);
  $("own").disabled = false;
  show(pick);
  const soort = (name.match(/\.(stl|3mf|obj)$/i) || [, "stl"])[1].toLowerCase();
  track("fit-bestand-geladen", { soort, bron: name === "example-sword.stl" ? "voorbeeld" : "eigen", past: rows.filter((r) => r.st !== "split").length });
  await countAll(my);
}

function addRow(key, pname, bed) {
  const st = fitStatus(size, bed);
  const li = document.createElement("li");
  li.className = "ft-row";
  li.innerHTML = `<span class="ft-name"></span><span class="ft-res"></span>`;
  li.querySelector(".ft-name").innerHTML = `<button type="button" class="st-link"></button><span class="ft-bed">${bed.join(" x ")} mm</span>`;
  li.querySelector("button").textContent = pname;
  li.querySelector("button").addEventListener("click", () => { show(key); track("fit-printer-bekeken", { printer: key }); });
  $("list").append(li);
  const r = { key, name: pname, bed, el: li, st };
  rows.push(r);
  paint(r);
  return r;
}

function paint(r) {
  const res = r.el.querySelector(".ft-res");
  if (r.st === "fits") { res.className = "ft-res ft-ok"; res.innerHTML = `<span class="ft-tag">Fits</span>`; return; }
  if (r.st === "turned") { res.className = "ft-res ft-turn"; res.innerHTML = `<span class="ft-tag">Fits when turned</span>`; return; }
  const c = counted.get(r.bed.join(","));
  if (!c) { res.className = "ft-res ft-wait"; res.innerHTML = `<span class="ft-tag">Too big, counting parts...</span>`; return; }
  res.className = "ft-res ft-cut";
  if (c.error === "open") res.innerHTML = `<span class="ft-tag">Too big</span><a href="/tools/repair/" data-umami-event="naar-tools-repair" data-umami-event-pagina="tools-fit" data-umami-event-plek="rij">Close the model first to count parts</a>`;
  else if (c.error) res.innerHTML = `<span class="ft-tag">Too big</span><span class="ft-bed">${c.error}</span>`;
  else {
    res.innerHTML = `<span class="ft-tag">${int(c.parts)} parts</span><a href="#" data-split></a>`;
    const a = res.querySelector("[data-split]");
    a.textContent = `Split it for this printer${c.pins ? ` (${int(c.pins)} pins)` : ""}`;
    a.addEventListener("click", (e) => { e.preventDefault(); toSplitter(r); });
  }
}

async function countAll(my) {
  const todo = rows.filter((r) => r.st === "split" && !counted.has(r.bed.join(",")));
  if (!todo.length) { status(""); return; }
  let wasm;
  try { wasm = await engine(); } catch (e) { status("The geometry engine did not load. Check your connection and reload the page.", true); return; }
  if (!model) {
    try { model = joinShells(wasm, toManifold(wasm, tris)); }
    catch (e) { try { model = closeModel(wasm, tris).model; } catch (e2) { model = "open"; } } // the splitter closes it the same way
  }
  for (const r of todo) {
    if (my !== run) return; // a new model came in
    const k = r.bed.join(",");
    if (!counted.has(k)) {
      status(`Counting parts for ${r.name}...`);
      await new Promise((res) => setTimeout(res, 0));
      if (model === "open") counted.set(k, { error: "open" });
      else {
        try { counted.set(k, await partsFor(wasm, model, r.bed)); }
        catch (e) { counted.set(k, { error: /more than/.test(e.message || "") ? "More than 200 parts: scale it down first." : "Could not count the parts." }); }
      }
    }
    if (my !== run) return;
    rows.filter((x) => x.bed.join(",") === k).forEach(paint);
  }
  status(model === "open" ? "The model is not closed (holes or loose edges), so parts cannot be counted. The fits and fits when turned results are still right." : "");
}

$("own").addEventListener("click", async () => {
  if (!size) return;
  const bed = ["cx", "cy", "cz"].map((i) => Math.min(2000, Math.max(20, Math.round(+$(i).value || 0))));
  ["cx", "cy", "cz"].forEach((i, n) => ($(i).value = bed[n]));
  const k = bed.join(",");
  if (!rows.some((r) => r.key === "CUSTOM" && r.bed.join(",") === k)) addRow("CUSTOM", "Your printer", bed);
  const r = rows.filter((x) => x.key === "CUSTOM").pop();
  show("CUSTOM", r);
  track("fit-eigen-bed", { past: r.st });
  await countAll(run);
});

async function toSplitter(r) {
  status("Handing the model to the splitter (it stays in this browser)...");
  try { await putHandoff(fileName, buffer); }
  catch (e) { status("Your browser blocked local storage, so the model cannot be handed over. Open the splitter and drop the file in there.", true); return; }
  track("fit-naar-split", { printer: r.key });
  const q = r.key === "CUSTOM" ? `printer=CUSTOM&cx=${r.bed[0]}&cy=${r.bed[1]}&cz=${r.bed[2]}` : `printer=${r.key}`;
  location.href = `/tools/split/?from=fit&${q}`;
}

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

// 3D view: the model as it stands in the file, inside the build space of the picked printer (green fits, red does not)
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
const label = document.createElement("p");
label.style.cssText = "position:absolute;left:0.7rem;top:0.5rem;margin:0;font-size:0.85rem;color:var(--ink-2);background:rgba(255,255,255,0.8);padding:0.15rem 0.5rem;border-radius:6px";
view.append(label); label.hidden = true;
function resize() { const w = view.clientWidth, h = view.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
new ResizeObserver(resize).observe(view); resize();
(function loop() { controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); })();

function show(key, row) {
  if (!tris) return;
  const r = row || rows.find((x) => x.key === key) || rows.find((x) => x.key === "A1");
  pick = r.key === "CUSTOM" ? pick : r.key;
  rows.forEach((x) => (x.el.style.background = x === r ? "#f3f2ff" : ""));
  holder.clear();
  // "fits when turned": show it turned the way it fits (axes swapped; one axis flipped on odd swaps so the faces keep pointing out)
  const turn = r.st === "turned" ? turnFor(size, usable(r.bed, DEFAULTS.margin)) : { p: [0, 1, 2], s: [1, 1, 1] };
  const pos = new Float32Array(tris.length);
  for (let i = 0; i < tris.length; i += 3) for (let a = 0; a < 3; a++) pos[i + a] = turn.s[a] * tris[i + turn.p[a]];
  const vsize = turn.p.map((a) => size[a]);
  const vmin = [0, 1, 2].map((a) => { let m = Infinity; for (let i = a; i < pos.length; i += 3) m = Math.min(m, pos[i]); return m; });
  for (let i = 0; i < pos.length; i++) pos[i] -= vmin[i % 3];
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: "#5847d4", roughness: 0.6, metalness: 0.05, side: THREE.DoubleSide }));
  // model in the middle of the bed, standing on it
  mesh.position.set((r.bed[0] - vsize[0]) / 2, (r.bed[1] - vsize[1]) / 2, 0);
  holder.add(mesh);
  const col = r.st === "fits" ? "#2e9e6b" : r.st === "turned" ? "#3a3f8f" : "#d9534f";
  const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(...r.bed)), new THREE.LineBasicMaterial({ color: col }));
  box.position.set(r.bed[0] / 2, r.bed[1] / 2, r.bed[2] / 2);
  holder.add(box);
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(r.bed[0], r.bed[1]), new THREE.MeshBasicMaterial({ color: "#cfd3dd", transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
  plate.position.set(r.bed[0] / 2, r.bed[1] / 2, -0.01);
  holder.add(plate);
  $("empty").hidden = true;
  label.hidden = false;
  label.textContent = `${r.name}: ${r.st === "fits" ? "fits" : r.st === "turned" ? "fits when turned (shown turned)" : "too big"}`;
  const ext = [0, 1, 2].map((i) => Math.max(r.bed[i], i < 2 ? (r.bed[i] + vsize[i]) / 2 + Math.abs(r.bed[i] - vsize[i]) / 2 : vsize[i]));
  const c = new THREE.Vector3(r.bed[0] / 2, r.bed[1] / 2, ext[2] / 2);
  const rad = Math.hypot(...ext) / 2;
  controls.target.copy(c);
  camera.position.copy(c.clone().add(new THREE.Vector3(1.1, -1.6, 0.9).normalize().multiplyScalar(rad / Math.sin((camera.fov * Math.PI) / 360) * 1.05)));
  camera.near = rad / 100; camera.far = rad * 20; camera.updateProjectionMatrix();
}

// Which way to turn the model so it fits: new axis a takes old axis p[a]. Odd swaps get one flipped axis (a turn, not a mirror).
const TURNS = [[[0, 1, 2], 1], [[1, 0, 2], -1], [[0, 2, 1], -1], [[2, 1, 0], -1], [[1, 2, 0], 1], [[2, 0, 1], 1]];
function turnFor(sz, use) {
  for (const [p, par] of TURNS) if (p.every((o, a) => sz[o] <= use[a] + 1e-6)) return { p, s: [1, 1, par] };
  return { p: [0, 1, 2], s: [1, 1, 1] };
}
