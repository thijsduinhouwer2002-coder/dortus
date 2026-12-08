// Page logic for the hinge box tool. Geometry lives in doos.js.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { makeBox, openLid, lidForPrint, meshToSTL, clean } from "./doos.js";
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };

// 3D view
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
const group = new THREE.Group(); scene.add(group);
function size() {
  const w = view.clientWidth, h = view.clientHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
new ResizeObserver(size).observe(view); size();
(function loop() { controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); })();

function geo(m) {
  const mesh = m.getMesh(), np = mesh.numProp, vp = mesh.vertProperties;
  const pos = new Float32Array((vp.length / np) * 3);
  for (let i = 0, j = 0; i < vp.length; i += np, j += 3) { pos[j] = vp[i]; pos[j + 1] = vp[i + 1]; pos[j + 2] = vp[i + 2]; }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(mesh.triVerts, 1));
  g.computeVertexNormals();
  return g;
}
const mat = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05 });
function frame() {
  const b = new THREE.Box3().setFromObject(group);
  const c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length() / 2;
  controls.target.copy(c);
  camera.position.copy(c.clone().add(new THREE.Vector3(1.2, 1.7, 1.0).normalize().multiplyScalar(r / Math.sin((camera.fov * Math.PI) / 360) * 1.2)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
}

let wasm = null, part = null, lidMesh = null, framed = false;
const vals = () => clean({ w: $("w").value, d: $("d").value, h: $("h").value, lid: $("lid").value, wall: $("wall").value, corner: $("corner").value, clearance: $("clear").value });

// lid shown turned open around the hinge axis
function showOpen() {
  const deg = +$("open").value;
  $("openval").textContent = `${deg}°`;
  if (!lidMesh || !part) return;
  const [ya, za] = part.sizes.axis;
  lidMesh.position.set(0, ya, za);
  lidMesh.rotation.set((deg * Math.PI) / 180, 0, 0);
}
$("open").addEventListener("input", showOpen);

function build(download) {
  const p = vals();
  for (const [k, v] of Object.entries(p)) { const el = $(k === "clearance" ? "clear" : k); if (el && +el.value !== v) el.value = String(v); }
  if (part) { part.box.delete?.(); part.lid.delete?.(); }
  part = makeBox(wasm, p);
  const s = part.sizes;
  group.clear();
  group.add(new THREE.Mesh(geo(part.box), mat(0x5847d4)));
  // lid geometry relative to the hinge axis, so the slider can turn it
  const lg = geo(part.lid); lg.translate(0, -s.axis[0], -s.axis[1]);
  lidMesh = new THREE.Mesh(lg, mat(0xe0a526)); group.add(lidMesh);
  showOpen();
  if (!framed || download) { frame(); framed = true; }
  if (!download) return s;
  const name = `hinge-box-${s.w}x${s.d}x${s.h}`;
  const files = [
    { name: `${name}_box.stl`, data: meshToSTL(part.box), color: "#5847d4" },
    { name: `${name}_lid.stl`, data: meshToSTL(lidForPrint(part.lid, s)), color: "#e0a526" },
  ];
  $("files").replaceChildren();
  for (const f of files) {
    const li = document.createElement("li");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([f.data], { type: "model/stl" }));
    link.download = f.name; link.textContent = f.name;
    link.addEventListener("click", () => track("hingebox-download", { deel: f.name.endsWith("_box.stl") ? "doos" : "deksel" }));
    const d = document.createElement("span"); d.className = "st-dot"; d.style.background = f.color;
    li.append(d, link, Object.assign(document.createElement("span"), { textContent: ` ${(f.data.byteLength / 1024).toFixed(0)} KB` }));
    $("files").append(li);
  }
  $("sum").textContent = `Box: ${s.W.toFixed(1)} x ${(s.Dp + s.R * 2 + s.c).toFixed(1)} x ${(s.H + s.L).toFixed(1)} mm closed`;
  $("sub").textContent = `Inside ${s.w} x ${s.d} x ${s.h} mm, lid ${s.lid} mm inside, ${s.n} hinge knuckles, ${s.clearance.toFixed(2)} mm clearance. Print both files, then push a piece of 1.75 mm filament through the hinge and trim it.`;
  $("result").hidden = false;
  const box = $("result").getBoundingClientRect();
  if (box.top < 0 || box.bottom > window.innerHeight) {
    const stacked = $("form").getBoundingClientRect().top > box.top;
    $("result").scrollIntoView({ behavior: "smooth", block: stacked ? "center" : "nearest" });
  }
  track("hingebox-klaar", { breed: s.w, diep: s.d, hoog: s.h });
  return s;
}

// live preview while typing, files only on Make box
let timer = 0;
$("form").addEventListener("input", (e) => {
  if (!wasm || e.target.id === "open") return;
  $("result").hidden = true;
  clearTimeout(timer); timer = setTimeout(() => { try { build(false); status("Preview updated. Click Make box for the files."); } catch (err) { status(err.message || String(err), true); } }, 250);
});
$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!wasm) return;
  try { build(true); status("Done. Change a size and make it again any time."); } catch (err) { status(err.message || String(err), true); }
});

Module().then((w) => {
  w.setup(); wasm = w;
  build(false);
  $("go").disabled = false;
  status("Preview of the default box. Change the sizes or click Make box.");
}).catch(() => status("Could not load the geometry engine. Check your connection and reload the page.", true));
