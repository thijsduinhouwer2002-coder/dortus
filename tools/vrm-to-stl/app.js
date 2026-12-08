// Page logic for /tools/vrm-to-stl/: read the VRM, pose and scale it, optionally make it one solid, download an STL.
// The geometry is in vrm.js (and vox.js) so the Node test checks the same code the page runs.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { readVRM, buildTris, makeSolid, solidStep } from "./vrm.js";
import { extents, manifoldToTris, trisToSTL } from "./vox.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };
const narrow = () => window.matchMedia("(max-width: 860px)").matches;
const bring = (id) => { if (narrow()) $(id).scrollIntoView({ behavior: "smooth", block: "start" }); };
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const f1 = (v) => (Math.round(v * 10) / 10).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f0 = (v) => Math.round(v).toLocaleString("en-US");
const nice = (n) => n.replace(/^F\d+_\d+(_\d+)*_/, "").replace(/_/g, " ");
$("form").addEventListener("submit", (e) => e.preventDefault());

let wasmP = null;
const engine = () => (wasmP ||= Module().then((w) => { w.setup(); return w; }));
engine().catch(() => {});

let vrm = null, baseName = "avatar", url = null;

async function setFile(buf, name) {
  status("Reading the avatar...");
  try { vrm = readVRM(buf); }
  catch (e) { vrm = null; $("go").disabled = true; status(e.message || String(e), true); bring("status"); return; }
  baseName = name.replace(/\.(vrm|glb)$/i, "") || "avatar";
  const nb = Object.keys(vrm.bones).length;
  $("fileinfo").textContent = `${name}: VRM ${vrm.version || "(no humanoid map)"}, ${vrm.parts.length} parts${nb ? "" : ", no bones, so arms down is not possible"}`;
  const ul = $("parts"); ul.textContent = "";
  vrm.parts.forEach((p, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<label><input type="checkbox" data-part="${i}" ${p.on ? "checked" : ""} /> <span></span><small>${f0(p.tris)} tri</small></label>`;
    li.querySelector("span").textContent = nice(p.name);
    ul.append(li);
  });
  $("go").disabled = false;
  status("Ready. Press Make the STL.");
  track("vrm-bestand-geladen", { versie: vrm.version || "geen" });
}

$("go").addEventListener("click", async () => {
  if (!vrm) return;
  const h = parseFloat(String($("height").value).replace(",", "."));
  const okH = h >= 10 && h <= 2000;
  $("height").classList.toggle("is-bad", !okH);
  if (!okH) { status("Height must be a number from 10 to 2000 mm.", true); return; }
  const include = new Set([...document.querySelectorAll("[data-part]")].filter((c) => c.checked).map((c) => vrm.parts[+c.dataset.part].name));
  $("go").disabled = true;
  status("Posing and scaling...");
  await new Promise((r) => setTimeout(r, 30));
  try {
    const pose = $("pose").value;
    let { tris, moved } = buildTris(vrm, { pose, include, heightMM: h });
    let closed = false, note = "", step = 0, keptN = 1;
    if (pose === "down" && moved.length < 2) note += "This file has no arm bones the page can find, so the arms stay as they are. ";
    if ($("solid").checked) {
      status("Making one solid shape (10 to 40 seconds)...");
      await new Promise((r) => setTimeout(r, 30));
      const wasm = await engine();
      step = solidStep(extents(tris).size);
      const m = makeSolid(wasm, tris, step);
      tris = manifoldToTris(m); closed = true; keptN = m.kept;
      note += `Grid step ${step.toFixed(2)} mm: details smaller than that are lost or thicker.` + (m.dropped ? ` ${f0(m.dropped)} tiny loose bits left out.` : "") + (m.kept > 1 ? ` The file has ${f0(m.kept)} parts that do not touch (for example a hand not joined to the arm). They stay in the STL as separate pieces; glue them after printing.` : "");
      m.delete();
    } else note += "Loose and open parts, as in the file. Switch on Make solid for a closed shape your slicer can print.";
    const e = extents(tris);
    $("size").textContent = `${e.size.map(f1).join(" x ")} mm`;
    $("ntri").textContent = f0(tris.length / 9);
    $("closed").textContent = closed ? (keptN > 1 ? `Yes, ${keptN} pieces` : "Yes, one solid") : "No, loose parts";
    $("note").textContent = note;
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(new Blob([trisToSTL(tris)], { type: "model/stl" }));
    $("download").href = url;
    $("download").download = `${baseName}-${f0(h)}mm${closed ? "-solid" : ""}.stl`;
    $("results").hidden = false;
    show(tris);
    status("Done. Download the STL below the view.");
    bring("view");
    track("vrm-stl-gemaakt", { houding: pose, dicht: closed ? "ja" : "nee" });
  } catch (err) { status(err.message || String(err), true); }
  $("go").disabled = false;
});
$("download").addEventListener("click", () => track("vrm-download", {}));

$("file").addEventListener("change", async () => { const f = $("file").files[0]; if (f) setFile(await f.arrayBuffer(), f.name); });
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));
drop.addEventListener("drop", async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setFile(await f.arrayBuffer(), f.name); });

// 3D view: the figure standing on a plate, seen from the front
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

function show(tris) {
  holder.clear();
  const { size } = extents(tris);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(tris), 3));
  g.computeVertexNormals();
  holder.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: "#5847d4", roughness: 0.6, metalness: 0.05, side: THREE.DoubleSide })));
  const pw = Math.max(size[0], size[1]) * 1.6;
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(pw, pw), new THREE.MeshBasicMaterial({ color: "#cfd3dd", transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
  plate.position.z = -0.01; holder.add(plate);
  $("empty").hidden = true;
  const c = new THREE.Vector3(0, 0, size[2] / 2), rad = Math.hypot(...size) / 2 || 1;
  controls.target.copy(c);
  camera.position.copy(c.clone().add(new THREE.Vector3(0.45, -1.6, 0.35).normalize().multiplyScalar(rad / Math.sin((camera.fov * Math.PI) / 360) * 1.05)));
  camera.near = rad / 100; camera.far = rad * 20; camera.updateProjectionMatrix();
}
