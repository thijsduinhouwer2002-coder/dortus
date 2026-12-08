// Page logic for the thread maker. Geometry lives in thread.js; STL and zip writing come from the split tool.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { makeSet, fileTag, name, minorDia, fitStep } from "./thread.js";
import { meshToSTL, makeZip } from "../split/knip.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };
const sizeHint = () => {
  const v = $("size").value;
  $("custom").hidden = v !== "custom";
  $("sizehint").textContent = /^M[345]$/.test(v) ? "Very small teeth: hard to print well with a 0.4 mm nozzle. M6 or larger prints more reliably." : "";
};
$("size").addEventListener("change", sizeHint); sizeHint();

// geometry engine
let wasm = null, built = false;
const ready = Module().then((w) => { w.setup(); wasm = w; }).catch(() => status("Could not load the geometry engine. Check your connection and reload the page.", true));

// 3D view
const view = $("view");
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
view.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 4 / 3, 0.1, 10000);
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
  let g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(mesh.triVerts, 1));
  g = toCreasedNormals(g, Math.PI / 5);
  g.computeBoundingBox();
  return g;
}
function show(set) {
  group.clear();
  const items = [[set.bolt, "#5847d4"], [set.nut, "#e0a526"], [set.test.solid, "#2e9e6b"]].map(([m, color]) => ({ g: geo(m), color }));
  // lay the three side by side on the bed, 6 mm apart, all standing on z = 0
  let x = 0;
  for (const it of items) {
    const b = it.g.boundingBox;
    const mesh = new THREE.Mesh(it.g, new THREE.MeshStandardMaterial({ color: it.color, roughness: 0.6, metalness: 0.05 }));
    mesh.position.set(x - b.min.x, -(b.min.y + b.max.y) / 2, -b.min.z);
    x += b.max.x - b.min.x + 6;
    group.add(mesh);
  }
  const box = new THREE.Box3().setFromObject(group);
  const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
  controls.target.copy(c);
  camera.position.copy(c.clone().add(new THREE.Vector3(0.6, -1.2, 1.9).normalize().multiplyScalar(r / Math.sin((camera.fov * Math.PI) / 360) * 0.85)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
  $("empty").hidden = true;
  $("legend").hidden = false;
}

let files = [], tag = "thread";
async function build(e) {
  if (e) e.preventDefault();
  $("go").disabled = true;
  status("Loading the geometry engine...");
  await ready;
  if (!wasm) { $("go").disabled = false; return; }
  status("Making the thread...");
  await new Promise((r) => setTimeout(r, 30)); // let the status show before the work starts
  try {
    // a fresh engine for every build: the old one, with all its shapes, is freed as a whole,
    // so making many big threads in a row cannot run the page out of memory
    if (built) { const w = await Module(); w.setup(); wasm = w; }
    built = true;
    const set = makeSet(wasm, { size: $("size").value, d: $("d").value, p: $("p").value, length: $("length").value, clearance: $("clear").value, head: $("head").value });
    const o = set.o;
    // show the values that were used, after limits
    $("length").value = o.length; $("clear").value = o.clearance.toFixed(2);
    if (o.size === "custom") { $("d").value = o.d; $("p").value = o.p; }
    tag = fileTag(o);
    const c = o.clearance.toFixed(2);
    files = [
      { name: `${tag}_${o.head === "hex" ? "bolt" : "rod"}.stl`, data: meshToSTL(set.bolt), color: "#5847d4" },
      { name: `${name(o)}_nut_${c}.stl`, data: meshToSTL(set.nut), color: "#e0a526" },
      { name: `${name(o)}_fit_test.stl`, data: meshToSTL(set.test.solid), color: "#2e9e6b" },
      { name: `${tag}_threaded_hole_shape_${c}.stl`, data: meshToSTL(set.hole) },
      { name: "README.txt", data: new TextEncoder().encode(readme(set)).buffer },
    ];
    show(set);
    $("sum").textContent = `${name(o)} ${o.head === "hex" ? "bolt" : "threaded rod"}, ${o.length} mm of thread, and a nut`;
    $("clearhint").textContent = `Up to ${o.maxClear.toFixed(2)} mm for this pitch. The fit test has nuts ${fitStep(o.p).toFixed(2)} mm apart, so one print tells you what your printer needs.`;
    $("sub").textContent = `Pitch ${o.p} mm, outside ${o.d} mm, core ${minorDia(o.d, o.p).toFixed(2)} mm. Nut ${o.s} mm across flats, ${o.m} mm high, thread ${c} mm wider all around.`;
    $("files").innerHTML = "";
    for (const f of files) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([f.data], { type: f.name.endsWith(".txt") ? "text/plain" : "model/stl" }));
      a.download = f.name; a.textContent = f.name;
      if (f.color) { const d = document.createElement("span"); d.className = "st-dot"; d.style.background = f.color; li.append(d); }
      li.append(a, Object.assign(document.createElement("span"), { textContent: ` ${Math.max(1, Math.round(f.data.byteLength / 1024))} KB` }));
      $("files").append(li);
    }
    const rows = set.test.clears.map((v, i) => `<tr><td>${"&#9679;".repeat(i + 1)}</td><td>${v.toFixed(2)} mm</td><td>${i === set.test.yours ? "your clearance" : i < set.test.yours ? "tighter" : "looser"}</td></tr>`);
    $("fit").innerHTML = `<tr><th>Fit test dots</th><th>Clearance</th><th></th></tr>${rows.join("")}`;
    $("result").hidden = false;
    status(o.capped ? `Done. Clearance set to ${c} mm: that is the most for a ${o.p} mm pitch, more and the nut has too little thread left to grip.` : "Done.");
  } catch (err) {
    status(err.message || String(err), true);
  }
  $("go").disabled = false;
}
$("form").addEventListener("submit", build);
build();

$("zip").addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(makeZip(files));
  a.download = `${tag}.zip`;
  document.body.append(a); a.click(); a.remove();
});

function readme(set) {
  const o = set.o;
  return [
    `${name(o)} thread, pitch ${o.p} mm, right-handed, ${o.clearance.toFixed(2)} mm clearance. Units: millimeters.`,
    "",
    o.head === "hex" ? `Bolt: hex head ${o.s} mm across flats, ${o.k} mm high, ${o.length} mm of thread. Print it standing on the head.` : `Threaded rod: ${o.length} mm long, chamfered on both ends. Print it standing up.`,
    `Nut: ${o.s} mm across flats, ${o.m} mm high, thread ${o.clearance.toFixed(2)} mm wider all around. Print it flat.`,
    "Fit test: three short nuts on one strip. Dots on the strip:",
    ...set.test.clears.map((c, i) => `  ${i + 1} dot${i ? "s" : ""}: ${c.toFixed(2)} mm${i === set.test.yours ? " (your clearance)" : ""}`),
    `Threaded hole shape: the nut thread at your clearance, ${o.length} mm long. Subtract it from your own part to get a threaded hole.`,
    "Every printer is different: print the fit test first and keep the clearance that turns the way you want.",
    "",
    "Made with the free thread maker by Dortus: https://dortus.com/tools/thread/",
    "Pins instead of screws: https://dortus.com/tools/pins/?utm_source=tool-thread-zip",
    "Model too big for your bed? The free split tool: https://dortus.com/tools/split/?utm_source=tool-thread-zip",
    "Click Cuts for Blender: https://duinhouwer8.gumroad.com/l/click-cuts?utm_source=tool-thread-zip&utm_medium=webtool",
    "",
  ].join("\r\n");
}
