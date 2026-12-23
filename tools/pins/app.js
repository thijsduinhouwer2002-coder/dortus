// Page logic for the pin and connector maker. Geometry lives in pins.js; STL and zip writing come from the split tool.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { makeSet, fileTag } from "./pins.js";
import { meshToSTL, makeZip } from "../split/knip.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };
const shape = () => document.querySelector('input[name="shape"]:checked').value;

const HINTS = {
  round: "A round pin lines two parts up. Use two per joint so they cannot turn.",
  d: "A D-pin has one flat side, so one pin is enough to stop a part from turning.",
  square: "A square peg cannot turn and can lie on a flat side in your slicer.",
};
document.querySelectorAll('input[name="shape"]').forEach((r) => r.addEventListener("change", () => { $("shapehint").textContent = HINTS[shape()]; }));

// geometry engine
let wasm = null;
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
  // keep sharp edges sharp: pins, holes and the test block are straight shapes, not organic models
  g = toCreasedNormals(g, Math.PI / 6);
  g.computeBoundingBox();
  return g;
}
function show(set) {
  group.clear();
  const items = [[set.pins.all, "#5847d4"], [set.hole, "#e0a526"], [set.block.solid, "#2e9e6b"]].map(([m, color]) => ({ g: geo(m), color }));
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

const NAMES = { round: "round pins", d: "D-pins", square: "square pegs" };
let files = [], tag = "pins";
async function build(e) {
  if (e) e.preventDefault();
  $("go").disabled = true;
  status("Loading the geometry engine...");
  await ready;
  if (!wasm) { $("go").disabled = false; return; }
  try {
    const set = makeSet(wasm, { shape: shape(), d: $("d").value, length: $("length").value, clearance: $("clear").value, count: $("count").value });
    const o = set.o;
    // show the values that were used, after limits
    $("d").value = o.d; $("length").value = o.length; $("count").value = o.count; $("clear").value = o.clearance.toFixed(2);
    tag = fileTag(o);
    files = [
      { name: `${tag}_pins_x${o.count}.stl`, data: meshToSTL(set.pins.all), color: "#5847d4" },
      { name: `${tag}_hole_shape_${o.clearance.toFixed(2)}.stl`, data: meshToSTL(set.hole), color: "#e0a526" },
      { name: `${tag}_fit_test_block.stl`, data: meshToSTL(set.block.solid), color: "#2e9e6b" },
      { name: "README.txt", data: new TextEncoder().encode(readme(set)).buffer },
    ];
    show(set);
    const depth = o.length / 2 + 0.3;
    $("sum").textContent = `${o.count} ${o.count === 1 ? NAMES[o.shape].replace(/s$/, "") : NAMES[o.shape]}, ${o.d} x ${o.length} mm`;
    $("sub").textContent = `Holes ${o.clearance.toFixed(2)} mm wider on each side and ${depth.toFixed(1)} mm deep in each part. Test block ${set.block.size.map((v) => v.toFixed(0)).join(" x ")} mm.`;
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
    // one click per clearance to the split tool, with that clearance filled in (/tools/split/ reads ?clearance=)
    const toSplit = (c) => `<a href="/tools/split/?clearance=${c.toFixed(2)}" data-umami-event="pins-naar-split" data-umami-event-speling="${c.toFixed(2)}">Use in split tool</a>`;
    // the split tool only makes round 5 mm pins and takes 0 to 1 mm, so only those rows get a link
    const linkable = o.shape === "round" && o.d === 5;
    const rows = set.block.clears.map((c, i) => `<tr><td>${"&#9679;".repeat(i + 1)}</td><td>${c.toFixed(2)} mm</td><td>${i === set.block.yours ? "your clearance" : i < set.block.yours ? "tighter" : "looser"}</td><td>${linkable && c <= 1 ? toSplit(c) : ""}</td></tr>`);
    $("fit").innerHTML = `<tr><th>Test block dots</th><th>Clearance</th><th></th><th></th></tr>${rows.join("")}`;
    $("fitnote").hidden = linkable;
    $("result").hidden = false;
    status("Done.");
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
  const o = set.o, depth = o.length / 2 + 0.3;
  return [
    `${NAMES[o.shape][0].toUpperCase() + NAMES[o.shape].slice(1)}, ${o.d} mm wide, ${o.length} mm long, ${o.clearance.toFixed(2)} mm clearance. Units: millimeters.`,
    "",
    `Pins: ${o.count}, standing up, with a small chamfer on both ends.`,
    `Hole shape: ${(2 * depth).toFixed(1)} mm long, centered. Put its middle on the seam between two parts and subtract it from both: each part gets a hole ${depth.toFixed(1)} mm deep.`,
    "Fit test block: three holes, as deep as one real hole. Dots beside each hole:",
    ...set.block.clears.map((c, i) => `  ${i + 1} dot${i ? "s" : ""}: ${c.toFixed(2)} mm${i === set.block.yours ? " (your clearance)" : ""}`),
    "Every printer is different: print the test block with one pin first and keep the clearance that fits.",
    "",
    "Made with the free pin maker by Dortus: https://dortus.com/tools/pins/",
    "Model too big for your bed? The free split tool cuts it and adds these pin holes: https://dortus.com/tools/split/?utm_source=tool-pins-zip",
    "Click Cuts for Blender: https://duinhouwer8.gumroad.com/l/click-cuts?option=9PE0po3PU8LOic8gCAvr7w%3D%3D&utm_source=tool-pins-zip&utm_medium=webtool",
    "",
  ].join("\r\n");
}
