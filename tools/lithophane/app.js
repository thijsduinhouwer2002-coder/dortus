// Page logic for /tools/lithophane/: photo in, closed lithophane STL out, all in the browser.
// The math is in litho.js so the Node test checks the same triangles the page downloads.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { thicknessMap, gridFor, adjust, buildMesh, buildLamp, extents, backlit, trisToSTL } from "./litho.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };
const narrow = () => window.matchMedia("(max-width: 860px)").matches;
const bring = (id) => { if (narrow()) $(id).scrollIntoView({ behavior: "smooth", block: "start" }); };
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const f1 = (v) => (Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
const f0 = (v) => Math.round(v).toLocaleString("en-US");
$("form").addEventListener("submit", (e) => e.preventDefault());

let img = null, fileName = "photo", result = null, source = "eigen"; // img: ImageBitmap or canvas
const shape = () => document.querySelector('input[name="shape"]:checked').value;
const num = (id, lo, hi) => {
  const v = parseFloat(String($(id).value).replace(",", "."));
  const ok = Number.isFinite(v) && v >= lo && v <= hi;
  $(id).classList.toggle("is-bad", !ok);
  return ok ? v : null;
};

async function setImage(blob, name) {
  status("Reading the photo...");
  try { img = await createImageBitmap(blob); }
  catch (e) { img = null; result = null; $("dl").disabled = true; status("This file is not a photo the browser can read. Try a JPG, PNG or WebP.", true); bring("status"); return; }
  fileName = name.replace(/\.[a-z0-9]+$/i, "").replace(/[^A-Za-z0-9 _.-]/g, "").trim() || "photo";
  source = "eigen";
  $("fileinfo").textContent = `${name}: ${img.width} x ${img.height} pixels`;
  afterImage();
}
function afterImage() {
  update();
  bring("results");
  track("litho-foto-geladen", { bron: source });
}

// grey values of the photo on the grid; transparent parts count as white (thin)
// cover: crop the photo in the middle to the shape of the grid (the lamp has its own height)
function grayGrid(cols, rows, mirror, cover) {
  const c = document.createElement("canvas"); c.width = cols; c.height = rows;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.fillStyle = "#fff"; x.fillRect(0, 0, cols, rows);
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
  if (mirror) { x.translate(cols, 0); x.scale(-1, 1); }
  if (cover) {
    const want = cols / rows, have = img.width / img.height;
    const sw = have > want ? img.height * want : img.width, sh = have > want ? img.height : img.width / want;
    x.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, cols, rows);
  } else x.drawImage(img, 0, 0, cols, rows);
  const d = x.getImageData(0, 0, cols, rows).data, g = new Float32Array(cols * rows);
  for (let n = 0; n < g.length; n++) g[n] = (0.299 * d[4 * n] + 0.587 * d[4 * n + 1] + 0.114 * d[4 * n + 2]) / 255;
  return g;
}

let timer = 0;
["width", "arc", "diam", "lheight", "thin", "thick", "frame"].forEach((id) => $(id).addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(update, 300); }));
$("mirror").addEventListener("change", () => update());
const showPic = () => { $("brightv").textContent = (+$("bright").value).toFixed(2).replace(/\.?0+$/, "") || "0"; $("contrastv").textContent = (+$("contrast").value).toFixed(1); };
["bright", "contrast"].forEach((id) => $(id).addEventListener("input", () => { showPic(); clearTimeout(timer); timer = setTimeout(update, 150); }));
$("reset").addEventListener("click", () => { $("bright").value = 0; $("contrast").value = 1; showPic(); update(); });
document.querySelectorAll('input[name="shape"]').forEach((r) => r.addEventListener("change", () => update()));

function update() {
  const s = shape();
  const lamp = s === "lamp";
  $("arcbox").hidden = s !== "curved";
  $("diambox").hidden = !lamp; $("lheightbox").hidden = !lamp; $("widthbox").hidden = lamp;
  $("mirrorbox").hidden = lamp;
  const diam = lamp ? num("diam", 30, 150) : 60, lheight = lamp ? num("lheight", 30, 250) : 100;
  // lamp: the picture goes once around the inside of the tube, so its width is the inside circumference
  const width = lamp ? (diam === null ? null : Math.PI * diam) : num("width", 20, 400), arc = s === "curved" ? num("arc", 10, 300) : 120;
  const thin = num("thin", 0.3, 5), thick = num("thick", 0.5, 10), frame = num("frame", 0, 20);
  if (!img) return;
  const bad = (t) => { result = null; $("dl").disabled = true; $("tosplit").hidden = true; status(t, true); };
  if (lamp && diam === null) return bad("Type an inside diameter from 30 to 150 mm.");
  if (lamp && lheight === null) return bad("Type a height from 30 to 250 mm.");
  if (width === null) return bad("Type a width from 20 to 400 mm.");
  if (arc === null) return bad("Type an arc from 10 to 300 degrees.");
  if (thin === null || thick === null) return bad("Type a thickness: light parts 0.3 to 5 mm, dark parts 0.5 to 10 mm.");
  if (thick <= thin) { $("thick").classList.add("is-bad"); return bad("Dark parts must be thicker than light parts."); }
  if (frame === null) return bad("Type a border from 0 to 20 mm.");
  // lamp: the grid has the tube's own shape (circumference x height); the photo is cropped to fit
  const g = lamp ? gridFor(width, lheight - FLOOR, width) : gridFor(img.width, img.height, width);
  if (frame * 2 >= Math.min(width, g.heightMm)) { $("frame").classList.add("is-bad"); return bad("The border is wider than the picture. Make it smaller."); }
  status("Building the lithophane...");
  const gray = adjust(grayGrid(g.cols, g.rows, !lamp && $("mirror").checked, lamp), +$("bright").value, +$("contrast").value);
  const t = thicknessMap(gray, g.cols, g.rows, { thin, thick, frame, pixel: g.pixel, sides: !lamp });
  const tris = lamp
    ? buildLamp(t, g.cols, g.rows, { pixel: g.pixel, rIn: diam / 2, floor: FLOOR })
    : buildMesh(t, g.cols, g.rows, { pixel: g.pixel, shape: s, arc });
  const e = extents(tris);
  result = { tris, size: e.size, shape: s };
  $("dl").disabled = false;
  $("sizehint").textContent = lamp
    ? `Tube ${f1(diam)} mm wide inside, ${f1(diam + 2 * thick)} mm outside at most, ${f1(g.heightMm + FLOOR)} mm tall with a ${FLOOR} mm floor. The photo goes once around (${f0(width)} mm) and is cropped in the middle to fit; its edges meet at the back.`
    : s === "curved"
    ? `Picture ${f0(width)} x ${f1(g.heightMm)} mm around an arc of ${f0(arc)} degrees (inside radius ${f1(width / ((arc * Math.PI) / 180))} mm).`
    : `Picture ${f0(width)} x ${f1(g.heightMm)} mm.`;
  const mb = (84 + (tris.length / 9) * 50) / 1e6;
  const big = Math.max(...e.size) > 256; // bigger than a common 256 mm bed (Bambu X1, P1, A1)
  $("tosplit").hidden = !big;
  $("verdict").className = big ? "sc-verdict is-big" : "sc-verdict is-ok";
  $("verdict").innerHTML = big
    ? `<strong>Closed STL, but big</strong><span>${e.size.map(f1).join(" x ")} mm is more than 256 mm, bigger than many printer beds. Make it smaller, or cut it into parts with the free splitter. ${f0(tris.length / 9)} triangles, ${f1(mb)} MB.</span>`
    : `<strong>Closed STL, ready for your slicer</strong><span>${e.size.map(f1).join(" x ")} mm, ${f0(tris.length / 9)} triangles, ${f1(mb)} MB. Print with white filament and 100% infill.${lamp ? " Use an LED tea light inside, never a flame." : ""}</span>`;
  status("");
  drawLit(t, g.cols, g.rows, thin, thick);
  draw(tris);
  syncDl2();
}

function drawLit(t, cols, rows, thin, thick) {
  const v = backlit(t, thin, thick), c = $("lit");
  c.width = cols; c.height = rows;
  const x = c.getContext("2d"), im = x.createImageData(cols, rows);
  for (let n = 0; n < v.length; n++) { // warm lamp colour
    im.data[4 * n] = v[n]; im.data[4 * n + 1] = Math.round(v[n] * 0.86); im.data[4 * n + 2] = Math.round(v[n] * 0.62); im.data[4 * n + 3] = 255;
  }
  x.putImageData(im, 0, 0);
  $("litbox").hidden = false;
}

const FLOOR = 2; // mm, solid floor of the lamp
const outName = () => `${fileName}_lithophane_${result.shape}.stl`;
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
  track("litho-download", { vorm: result.shape, bron: source });
});

// photo in
$("file").addEventListener("change", () => { const f = $("file").files[0]; if (f) setImage(f, f.name); });
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));
drop.addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setImage(f, f.name); });

// example: a landscape drawn here on a canvas (sky, sun, mountains, trees), so it needs no download
$("example").addEventListener("click", () => {
  const c = document.createElement("canvas"); c.width = 600; c.height = 400;
  const x = c.getContext("2d");
  const sky = x.createLinearGradient(0, 0, 0, 400); sky.addColorStop(0, "#5a6b8c"); sky.addColorStop(0.6, "#f3dcc0"); sky.addColorStop(1, "#f7ecd9");
  x.fillStyle = sky; x.fillRect(0, 0, 600, 400);
  const sun = x.createRadialGradient(410, 170, 10, 410, 170, 90); sun.addColorStop(0, "#ffffff"); sun.addColorStop(0.35, "#fff6e0"); sun.addColorStop(1, "rgba(255,240,210,0)");
  x.fillStyle = sun; x.fillRect(300, 60, 220, 220);
  const ridge = (y0, amp, f, col, seed) => {
    x.beginPath(); x.moveTo(0, 400);
    for (let i = 0; i <= 600; i += 4) x.lineTo(i, y0 - amp * (0.6 * Math.sin(i * f + seed) + 0.4 * Math.sin(i * f * 2.7 + seed * 2)));
    x.lineTo(600, 400); x.closePath(); x.fillStyle = col; x.fill();
  };
  ridge(250, 60, 0.012, "#9a8f99", 1); ridge(290, 45, 0.017, "#6c6273", 3); ridge(340, 30, 0.023, "#3f3747", 5);
  x.fillStyle = "#1d1822";
  for (const [tx, h] of [[60, 70], [95, 95], [130, 60], [500, 85], [540, 110], [575, 75]]) {
    x.beginPath(); x.moveTo(tx, 395 - h); x.lineTo(tx - h * 0.28, 395); x.lineTo(tx + h * 0.28, 395); x.closePath(); x.fill();
  }
  x.fillRect(0, 392, 600, 8);
  img = c; fileName = "example-landscape"; source = "voorbeeld";
  $("fileinfo").textContent = "Example picture: 600 x 400 pixels, drawn by Dortus";
  afterImage();
});

// 3D view
const view = $("view");
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
view.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 4 / 3, 0.1, 100000);
camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(-1.2, -0.6, 1.4); scene.add(sun);
const holder = new THREE.Group(); scene.add(holder);
function resize() { const w = view.clientWidth, h = view.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
new ResizeObserver(resize).observe(view); resize();
(function loop() { controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); })();
function draw(tris) {
  holder.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  holder.clear();
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(tris, 3)); g.computeVertexNormals();
  holder.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: "#f1ede4", roughness: 0.7, metalness: 0, flatShading: false })));
  const e = extents(tris);
  holder.position.set(-(e.min[0] + e.max[0]) / 2, -(e.min[1] + e.max[1]) / 2, 0);
  $("empty").hidden = true;
  const r = Math.max(1, Math.hypot(...e.size) / 2), c = new THREE.Vector3(0, 0, e.size[2] / 2);
  controls.target.copy(c);
  const dir = shape() !== "flat" ? new THREE.Vector3(0.25, -1.3, 0.45) : new THREE.Vector3(0.15, -0.55, 1.4);
  camera.position.copy(c.clone().add(dir.normalize().multiplyScalar((r / Math.sin((camera.fov * Math.PI) / 360)) * 1.05)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
}
