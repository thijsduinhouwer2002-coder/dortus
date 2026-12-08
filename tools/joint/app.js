// Page logic for the joint tool. Geometry lives in gewricht.js.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { parseSTL, toManifold, makeJoint, meshToSTL, range, heightOf, rotTo, autoDiameter, spot } from "./gewricht.js";
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };

// geometry engine
let wasm = null;
const ready = Module().then((w) => { w.setup(); wasm = w; }).catch(() => status("Could not load the cutting engine. Check your connection and reload the page.", true));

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
const plane = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshBasicMaterial({ color: 0x5847d4, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
plane.visible = false; scene.add(plane);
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
const mat = (color, opacity = 1) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, transparent: opacity < 1, opacity });
function frame() {
  const b = new THREE.Box3().setFromObject(group);
  const c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length() / 2;
  controls.target.copy(c);
  camera.position.copy(c.clone().add(new THREE.Vector3(1.1, -1.6, 0.8).normalize().multiplyScalar(r / Math.sin((camera.fov * Math.PI) / 360) * 1.05)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
}

// model and cut
let model = null, fileName = "model", hint = null, lo = 0, hi = 1;
const dir = () => $("dir").value;
const cutHeight = () => lo + (hi - lo) * (+$("height").value / 1000);
let shownParts = false;
function showModel(reframe = true) {
  group.clear();
  group.add(new THREE.Mesh(geo(model), mat(0xc9ccd6)));
  shownParts = false;
  if (reframe) frame();
  $("empty").hidden = true;
  $("result").hidden = true;
}
function setRange() {
  [lo, hi] = range(model, dir());
  updatePlane();
}
function updatePlane() {
  if (!model) return;
  const R = rotTo(dir());
  const h = cutHeight();
  // axis in world = third row of R
  const n = new THREE.Vector3(R[6], R[7], R[8]);
  if (shownParts) showModel(false);
  const b = new THREE.Box3().setFromObject(group);
  const p = hint ? new THREE.Vector3(...hint) : b.getCenter(new THREE.Vector3());
  plane.position.copy(p.clone().add(n.clone().multiplyScalar(h - p.dot(n))));
  plane.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
  plane.scale.setScalar(b.getSize(new THREE.Vector3()).length() * 0.3);
  plane.visible = true;
  let t = `Cut at ${(h - lo).toFixed(1)} mm of ${(hi - lo).toFixed(1)} mm.`;
  if (wasm) {
    try {
      const sp = spot(model.transform(m4(R)), h, hint ? apply3(R, hint) : null);
      if (sp) {
        t += ` Width here ${sp.width.toFixed(1)} mm`;
        if ($("auto").checked) { $("diam").value = autoDiameter(sp.width).toFixed(1); t += `, ball ${$("diam").value} mm.`; } else t += ".";
      } else t += " Nothing to cut here.";
    } catch { /* ignore */ }
  }
  $("where").textContent = t;
}
const m4 = (R) => [R[0], R[3], R[6], 0, R[1], R[4], R[7], 0, R[2], R[5], R[8], 0, 0, 0, 0, 1];
const apply3 = (R, p) => [R[0] * p[0] + R[1] * p[1] + R[2] * p[2], R[3] * p[0] + R[4] * p[1] + R[5] * p[2], R[6] * p[0] + R[7] * p[1] + R[8] * p[2]];

async function setModel(buffer, name) {
  status("Reading the model...");
  await ready;
  if (!wasm) return;
  try {
    model = toManifold(wasm, parseSTL(buffer));
  } catch (e) { model = null; status(e.message, true); return; }
  fileName = name.replace(/\.stl$/i, "").replace(/[^A-Za-z0-9 _.-]/g, "").trim() || "model";
  const bb = model.boundingBox();
  const e = [0, 1, 2].map((k) => bb.max[k] - bb.min[k]);
  $("fileinfo").textContent = `${name}: ${model.numTri().toLocaleString("en-US")} triangles, ${e.map((v) => v.toFixed(0)).join(" x ")} mm`;
  hint = null;
  $("height").disabled = false; $("go").disabled = false;
  showModel();
  setRange();
  status(Math.max(...e) < 5 ? "This model is very small: was it made in meters? Scale it to mm first." : "");
}
$("file").addEventListener("change", async () => { const f = $("file").files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));
drop.addEventListener("drop", async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setModel(await f.arrayBuffer(), f.name); });
$("example").addEventListener("click", async () => {
  status("Loading the example arm...");
  const r = await fetch("example-arm.stl");
  await setModel(await r.arrayBuffer(), "example-arm.stl");
  // a good first spot: the elbow
  $("height").value = String(Math.round(((46 - lo) / (hi - lo)) * 1000));
  updatePlane();
});
$("dir").addEventListener("change", () => { hint = null; setRange(); });
$("height").addEventListener("input", updatePlane);
$("auto").addEventListener("change", () => { $("diam").disabled = $("auto").checked; updatePlane(); });

// click on the model: put the cut there
const ray = new THREE.Raycaster();
let down = null;
renderer.domElement.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener("pointerup", (e) => {
  if (!model || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  if (shownParts) showModel(false);
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hit = ray.intersectObjects(group.children, false)[0];
  if (!hit) return;
  hint = [hit.point.x, hit.point.y, hit.point.z];
  const h = heightOf(dir(), hint);
  $("height").value = String(Math.round(((h - lo) / (hi - lo)) * 1000));
  updatePlane();
});

// make the joint
$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!model) return;
  $("go").disabled = true;
  await ready;
  try {
    status("Cutting...");
    await new Promise((r) => setTimeout(r, 30));
    const clearance = Math.min(0.6, Math.max(0.05, +$("clear").value || 0.2));
    const r = makeJoint(wasm, model, {
      dir: dir(), height: cutHeight(), hint, clearance, swing: +$("swing").value,
      diameter: $("auto").checked ? 0 : Math.min(30, Math.max(3, +$("diam").value || 6)),
    });
    $("diam").value = r.diameter.toFixed(1);
    // show both parts, pulled apart along the axis
    const R = rotTo(dir());
    const n = new THREE.Vector3(R[6], R[7], R[8]);
    group.clear();
    const a = new THREE.Mesh(geo(r.ballPart), mat(0x5847d4));
    const b = new THREE.Mesh(geo(r.socketPart), mat(0xe0a526));
    a.position.copy(n.clone().multiplyScalar(r.diameter * 1.6));
    group.add(a, b);
    plane.visible = false;
    shownParts = true;
    frame();
    const files = [
      { name: `${fileName}_ball.stl`, data: meshToSTL(r.ballPart), color: "#5847d4" },
      { name: `${fileName}_socket.stl`, data: meshToSTL(r.socketPart), color: "#e0a526" },
    ];
    $("sum").textContent = `Ball joint: ${r.diameter.toFixed(1)} mm ball, ${clearance.toFixed(2)} mm clearance`;
    $("sub").textContent = `Room to tilt ${r.swing} degrees in every direction before the parts meet (that is the stop). Socket opening ${(r.sizes.op * 2).toFixed(1)} mm. Print both parts, then press the ball straight into the socket.` + (r.notes.length ? " " + r.notes.join(" ") : "");
    $("files").innerHTML = "";
    for (const f of files) {
      const li = document.createElement("li");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([f.data], { type: "model/stl" }));
      link.download = f.name; link.textContent = f.name;
      link.addEventListener("click", () => track("joint-download", { deel: f.name.endsWith("_ball.stl") ? "kogel" : "kom" }));
      const d = document.createElement("span"); d.className = "st-dot"; d.style.background = f.color;
      li.append(d, link, Object.assign(document.createElement("span"), { textContent: ` ${(f.data.byteLength / 1024).toFixed(0)} KB` }));
      $("files").append(li);
    }
    $("result").hidden = false;
    const box = $("result").getBoundingClientRect();
    if (box.top < 0 || box.bottom > window.innerHeight) {
      const stacked = $("form").getBoundingClientRect().top > box.top; // smal scherm: beeld en uitslag boven het formulier
      $("result").scrollIntoView({ behavior: "smooth", block: stacked ? "center" : "nearest" });
    }
    track("joint-klaar", { kogel: r.diameter, stand: r.swing, richting: dir() });
    status("Done. Want another spot? Click on the model or move the slider and make it again.");
  } catch (err) {
    status(err.message || String(err), true);
  }
  $("go").disabled = false;
});
