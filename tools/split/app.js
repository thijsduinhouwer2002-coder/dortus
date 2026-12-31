// Page logic for the split tool. Geometry lives in knip.js.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { PRINTERS, DEFAULTS, toManifold, splitModel, meshToSTL, makeZip } from "./knip.js";
import { proCard, proCardOff } from "./procard.js";
import { PRO, proVisible, storedKey, storeKey, checkKey } from "./pro.js";
import { readModel, make3MF } from "./formats.js";
import { takeHandoff } from "./handoff.js";
import { closeModel, joinShells } from "./dicht.js";

const $ = (id) => document.getElementById(id);
const status = (t, err) => { $("status").textContent = t; $("status").classList.toggle("is-error", !!err); };

// printers (a printer page sets its own with <body data-printer="...">)
const start = document.body.dataset.printer || "A1";
for (const [key, name, [x, y, z]] of PRINTERS) $("printer").add(new Option(`${name} (${x} x ${y} x ${z} mm)`, key, key === start, key === start));
$("printer").add(new Option("Custom size", "CUSTOM"));
$("printer").addEventListener("change", () => { $("custom").hidden = $("printer").value !== "CUSTOM"; });
const bed = () => {
  if ($("printer").value === "CUSTOM") return ["cx", "cy", "cz"].map((i) => Math.max(20, +$(i).value || 200));
  return PRINTERS.find((p) => p[0] === $("printer").value)[2];
};

// geometry engine
// The engine never gives memory back (some 400 MB per split of a heavy model), and at 4 GB the page breaks. So every
// split gets a fresh engine, and the browser throws the old one away. The first one starts loading with the page.
const engine = () => Module().then((w) => { w.setup(); return w; })
  .catch(() => { status("Could not load the cutting engine. Check your connection and reload the page.", true); return null; });
let fresh = engine();

// meten (Amami): alleen tellen, geen bestandsnamen of modeldata
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const printerKey = () => $("printer").value;

// A model that is too big is split right away for the printer that is filled in; above this many triangles the
// page would stand still for a while, so then the visitor starts it.
const AUTO_MAX = 600000;

// model
let tris = null, fileName = "model", fixNote = ""; // fixNote: what the automatic repair did to this model
async function setModel(buffer, name) {
  let kind;
  try {
    ({ tris, kind } = await readModel(buffer, name));
  } catch (e) { tris = null; $("go").disabled = true; status(e.message || String(e), true); return; }
  fileName = name.replace(/\.(stl|3mf|obj)$/i, "").replace(/[^A-Za-z0-9 _.-]/g, "").trim() || "model";
  $("fileinfo").textContent = `${name} (${kind}): ${(tris.length / 9).toLocaleString("en-US")} triangles`;
  showSize();
  // a new model: the parts, downloads and Split Pro card of the old one no longer apply
  proCardOff(); files = [];
  $("result").hidden = true;
  clearView();
  showModel();
  $("go").disabled = false;
  const auto = tellFit() && tris.length / 9 <= AUTO_MAX;
  const soort = (name.match(/\.(stl|3mf|obj)$/i) || [, "stl"])[1].toLowerCase();
  track("split-bestand-geladen", { soort, bron: name === "example-sword.stl" ? "voorbeeld" : "eigen" });
  if (auto) $("form").requestSubmit();
}
function showSize() {
  if (!tris) return;
  const s = (+$("scale").value || 100) / 100;
  const e = modelSize().map((v) => v * s);
  let t = `Model: ${e.map((v) => v.toFixed(0)).join(" x ")} mm.`;
  if (Math.max(...e) < 5) t += " That is very small: was it made in meters? Try Size 100000 %.";
  $("size").textContent = t;
}
// after loading: say what happens next, so nobody waits for parts that only come after the button
function tellFit() {
  if (!tris) return;
  const s = (+$("scale").value || 100) / 100, room = bed().map((v) => v - 2 * DEFAULTS.margin).sort((a, b) => a - b);
  const e = modelSize().map((v) => v * s).sort((a, b) => a - b);
  const tooBig = e.some((v, i) => v > room[i]);
  status(tooBig
    ? "Your model is in. It is too big for this printer in one piece. Press Split to fit."
    : "Your model is in. It looks like it already fits this printer. To print it bigger, raise Size and press Split to fit.");
  return tooBig;
}
function modelSize() {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i++) { const k = i % 3; if (tris[i] < mn[k]) mn[k] = tris[i]; if (tris[i] > mx[k]) mx[k] = tris[i]; }
  return mn.map((v, k) => mx[k] - v);
}
// Other numbers: before splitting only the line changes. After splitting the parts on screen belong to the old
// numbers, so split again (a big model: say so and wait for the button).
const changed = () => {
  if (!tris) return;
  if (busy) { waiting = true; return; } // it is splitting for the old numbers: do it over
  if ($("result").hidden) { if (tellFit() && tris.length / 9 <= AUTO_MAX) $("form").requestSubmit(); return; }
  if (tris.length / 9 <= AUTO_MAX) again(); else status("These parts are for the old settings. Press Split to fit to split again.");
};
let busy = false, waiting = false, quiet = false; // quiet: split again after a changed setting, so do not scroll away
function again() { quiet = true; $("form").requestSubmit(); }
$("scale").addEventListener("input", () => { showSize(); if (tris && !busy && $("result").hidden) tellFit(); });
for (const id of ["printer", "cx", "cy", "cz", "scale", "clear"]) $(id).addEventListener("change", changed);
$("file").addEventListener("change", async () => {
  const f = $("file").files[0];
  if (f) setModel(await f.arrayBuffer(), f.name);
});
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("is-over")));
drop.addEventListener("drop", async (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f) setModel(await f.arrayBuffer(), f.name);
});
$("example").addEventListener("click", async () => {
  status("Loading the example sword...");
  const r = await fetch(new URL("example-sword.stl", import.meta.url));
  setModel(await r.arrayBuffer(), "example-sword.stl");
});

// coming from the scale tool (/tools/scale/): the scaled model waits in this browser, it was never uploaded
{
  const q = new URLSearchParams(location.search);
  // coming from the fit test in the pin maker (/tools/pins/): ?clearance=0.25 (0 to 1 mm, anything else is ignored)
  const qc = q.get("clearance");
  if (qc !== null && qc.trim() !== "" && Number.isFinite(+qc) && +qc >= 0 && +qc <= 1) $("clear").value = (Math.round(+qc * 100) / 100).toFixed(2);
  const pk = q.get("printer");
  if (pk && PRINTERS.some((p) => p[0] === pk)) $("printer").value = pk;
  if (pk === "CUSTOM") {
    $("printer").value = "CUSTOM"; $("custom").hidden = false;
    for (const k of ["cx", "cy", "cz"]) if (+q.get(k) >= 20) $(k).value = Math.min(2000, +q.get(k));
  }
  // from=scale (scale tool), from=repair (repair tool), from=fit (fit check) or from=weight (weight tool): the model waits in this browser, never uploaded
  const from = q.get("from");
  if (from === "scale" || from === "repair" || from === "fit" || from === "weight") takeHandoff().then((m) => {
    if (!m) { status(`The model was not found in this browser. Drop it in here, or go back to the ${from} tool.`); return; }
    setModel(m.buffer, m.name);
    track({ scale: "split-van-schaal", repair: "split-van-repair", fit: "split-van-fit", weight: "split-van-weight" }[from], { printer: printerKey() });
    document.getElementById("tool").scrollIntoView();
  });
}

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

const COLORS = ["#5847d4", "#e0a526", "#2e9e6b", "#d9534f", "#2d7fd3", "#9b59b6", "#e67e22", "#16a2a5", "#c0392b", "#7f8c2a"];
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
// three.js keeps geometry on the graphics card until it is disposed
function clearView() {
  group.traverse((o) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose?.(); });
  group.clear();
}
// the whole model in one color, before it is split
function showModel() {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(tris), 3));
  g.computeVertexNormals(); g.computeBoundingBox();
  group.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: "#8b95a8", roughness: 0.6, metalness: 0.05, side: THREE.DoubleSide })));
  frame(g.boundingBox);
}
function frame(b2) {
  const c2 = b2.getCenter(new THREE.Vector3()), r = b2.getSize(new THREE.Vector3()).length() / 2 || 1;
  controls.target.copy(c2);
  camera.position.copy(c2.clone().add(new THREE.Vector3(1.1, -1.6, 0.8).normalize().multiplyScalar(r / Math.sin((camera.fov * Math.PI) / 360) * 1.05)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
  $("empty").hidden = true;
}
function label(text, color) {
  const c = document.createElement("canvas"); c.width = 128; c.height = 128;
  const x = c.getContext("2d");
  x.fillStyle = "#fff"; x.strokeStyle = color; x.lineWidth = 10;
  x.beginPath(); x.arc(64, 64, 54, 0, Math.PI * 2); x.fill(); x.stroke();
  x.fillStyle = "#13213a"; x.font = "bold 62px system-ui, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle";
  x.fillText(text, 64, 68);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false }));
  s.renderOrder = 10;
  return s;
}
function show(parts) {
  clearView();
  const box = new THREE.Box3();
  const items = parts.map((p, i) => {
    const g = geo(p.original); g.computeBoundingBox();
    const c = new THREE.Vector3(); g.boundingBox.getCenter(c);
    box.union(g.boundingBox);
    return { g, c, color: COLORS[i % COLORS.length] };
  });
  const mid = new THREE.Vector3(); box.getCenter(mid);
  for (const it of items) {
    const mesh = new THREE.Mesh(it.g, new THREE.MeshStandardMaterial({ color: it.color, roughness: 0.6, metalness: 0.05, flatShading: false }));
    mesh.position.copy(it.c.clone().sub(mid).multiplyScalar(0.12)); // pull the parts a little apart
    group.add(mesh);
  }
  const b2 = new THREE.Box3().setFromObject(group);
  const tag = b2.getSize(new THREE.Vector3()).length() * 0.075;
  if (items.length > 1) items.forEach((it, i) => {
    const s = label(String(i + 1), it.color);
    s.position.copy(it.c.clone().add(it.c.clone().sub(mid).multiplyScalar(0.12)));
    s.scale.set(tag, tag, 1);
    group.add(s);
  });
  frame(b2);
}


// Split Pro (main page and printer pages; each page sends its own utm_source to Gumroad)
let proOn = false;
const proBox = $("proopts");
function setPro(on) {
  proOn = on;
  // locked: the box stays folded to one line below "Split to fit"; unlocked: it opens and drops the price
  if ($("proprice")) $("proprice").hidden = on;
  if (on && $("prodetails")) $("prodetails").open = true;
  proBox.classList.toggle("is-locked", !on);
  $("protag").textContent = on ? "on" : "locked";
  $("protag").classList.toggle("is-on", on);
  for (const id of ["pmag", "plabel", "pflat"]) { $(id).disabled = !on; if (!on) $(id).checked = false; }
  $("magsize").hidden = !(on && $("pmag").checked);
  $("prolock").hidden = on;
  $("proon").hidden = !on;
  if (on) proCardOff(true); // unlocked during a preview: show the free parts again (the downloads are the free ones)
}
if (proBox && proVisible()) {
  proBox.hidden = false;
  const buy = new URL(PRO.buyUrl);
  if ($("probuy").dataset.utmSource) buy.searchParams.set("utm_source", $("probuy").dataset.utmSource);
  $("probuy").href = buy.href;
  $("probuy").textContent = `Get Split Pro, ${PRO.price} once`;
  // magnets, engraved numbers and laying flat are now in Split Pro: drop those "only in Click Cuts" cards
  for (const plek of ["pro-magneten", "pro-nummers", "pro-plat"]) document.querySelector(`[data-umami-event-plek="${plek}"]`)?.closest("li")?.remove();
  // no cards left under "Only in Click Cuts for Blender": drop the empty heading too (the Click Cuts link further down stays)
  if ($("pro") && !$("pro").querySelector("li")) $("pro").remove();
  $("pmag").addEventListener("change", () => { $("magsize").hidden = !$("pmag").checked; });
  const msg = (t) => { $("promsg").textContent = t; };
  $("prounlock").addEventListener("click", async () => {
    const key = $("prokey").value.trim();
    if (!key) { msg("Paste the license key from your Gumroad receipt first."); return; }
    $("prounlock").disabled = true; msg("Checking your key with Gumroad...");
    const r = await checkKey(key);
    $("prounlock").disabled = false;
    if (r === "ok") { storeKey(key); setPro(true); msg(""); $("prokey").value = ""; track("pro-ontgrendeld", {}); }
    else if (r === "offline") msg("Could not reach Gumroad to check the key. Check your connection and try again.");
    else { msg("Gumroad does not know this key for Split Pro. Copy it again from your receipt (it looks like XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX)."); track("pro-code-fout", {}); }
  });
  $("prokey").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("prounlock").click(); } });
  $("proforget").addEventListener("click", () => { storeKey(""); setPro(false); msg("Key removed from this browser."); });
  const k = storedKey();
  if (k) {
    setPro(true); // open right away, check again quietly
    checkKey(k).then((r) => { if (r === "no") { storeKey(""); setPro(false); msg("Your Split Pro key is no longer valid (refunded?). Paste a new key to unlock."); } });
  }
}
const proOpts = () => {
  if (!proOn) return {};
  const o = { flat: $("pflat").checked, labels: $("plabel").checked };
  if ($("pmag").checked) Object.assign(o, { magnets: true, magD: Math.min(20, Math.max(2, +$("magd").value || 6)), magH: Math.min(10, Math.max(0.5, +$("magh").value || 2)) });
  return o;
};

// split
let files = [];
$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!tris || busy) return;
  busy = true; waiting = false;
  proCardOff();
  $("go").disabled = true;
  status("Loading the cutting engine...");
  const wasm = await (fresh || engine());
  fresh = null;
  if (!wasm) { busy = false; $("go").disabled = false; return; }
  try {
    status("Splitting...");
    await new Promise((r) => setTimeout(r, 30));
    const size0 = (+$("scale").value || 100) / 100;
    let model;
    fixNote = "";
    const mine = tris;
    try { model = joinShells(wasm, toManifold(wasm, tris, size0)); } catch (open) {
      if (!/not watertight/.test(open.message || "")) throw open;
      // an open model: close it right here, shell by shell, so the visitor does not have to start over
      status("The model has holes or loose edges. Closing it first. This can take a minute on a very detailed model...");
      await new Promise((r) => setTimeout(r, 30));
      let fix;
      try { fix = closeModel(wasm, tris, size0); }
      catch (e2) {
        track("split-herstel", { gelukt: "nee" });
        throw new Error("The model is not watertight, and the automatic repair could not close it safely.");
      }
      model = fix.model;
      const h = fix.holes;
      fixNote = `This model was not closed, so it was repaired before cutting${h ? ` (${h} hole${h === 1 ? "" : "s"} filled)` : ""}. ` +
        (fix.lost ? `${fix.lost} small loose piece${fix.lost === 1 ? "" : "s"} could not be closed and ${fix.lost === 1 ? "is" : "are"} left out. ` : "") +
        (fix.bigHoles ? "At least one big hole got a flat patch: check that spot before you print." : "Look the parts over before you print.");
      track("split-herstel", { gelukt: "ja", gaten: h });
    }
    const b = bed();
    const clearance = Math.min(1, Math.max(0, +$("clear").value || 0));
    const po = proOpts();
    const r = await splitModel(wasm, model, b, { clearance, ...po }, (t) => status(t));
    // another model or other settings came in meanwhile: these parts are not the ones to show
    const current = () => { if (tris !== mine || waiting) { files = []; throw new Error("stale"); } };
    current();
    if (fixNote) r.notes.unshift(fixNote);
    files = r.parts.map((p, i) => ({ name: `${pn(i)}.stl`, data: meshToSTL(p.onBed), color: COLORS[i % COLORS.length] }));
    for (const p of r.pinFiles) files.push({ name: p.name, data: meshToSTL(p.solid) });
    const all = r.parts.map((p, i) => ({ name: pn(i), mesh: p.onBed.getMesh() }));
    for (const p of r.pinFiles) all.push({ name: p.name.replace(/\.stl$/, ""), mesh: p.solid.getMesh() });
    const mf = make3MF(all, b, `${fileName} split`, makeZip);
    files.push({ name: `${fileName}_all_parts.3mf`, data: await mf.blob.arrayBuffer(), mime: "model/3mf" });
    current();
    files.push({ name: "README.txt", data: new TextEncoder().encode(readme(r, b, clearance, po)).buffer, mime: "text/plain" });
    files.push({ name: "click_cuts_settings.json", data: new TextEncoder().encode(settings(r, b, clearance, po)).buffer, mime: "application/json" });
    show(r.parts);
    const n = r.parts.length;
    $("sum").textContent = n === 1 ? "It already fits: 1 part, no cuts needed." : `${n} numbered parts, all fit the bed`;
    $("sub").textContent = (po.magnets ? `${r.pinCount} magnet hole pairs (${2 * r.pinCount} magnets of ${po.magD} x ${po.magH} mm)` : `${r.pinCount} pin${r.pinCount === 1 ? "" : "s"}`) + (po.labels ? `, ${r.labelCount} of ${r.joins.length} joint${r.joins.length === 1 ? "" : "s"} labelled on both cut faces` + (r.unlabelled.length ? ` (no room for a number on ${noLabel(r)})` : "") : "") + (po.flat ? ", parts laid flat" : "") + `, ${clearance.toFixed(2)} mm clearance, bed ${b.join(" x ")} mm.` + (pageNotes(r, po).length ? " " + pageNotes(r, po).join(" ") : "");
    for (const a of $("files").querySelectorAll("a")) URL.revokeObjectURL(a.href); // the files of the split before this one
    $("files").innerHTML = "";
    for (const f of files) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([f.data], { type: f.mime || "model/stl" }));
      a.download = f.name; a.textContent = f.name;
      if (f.color) { const d = document.createElement("span"); d.className = "st-dot"; d.style.background = f.color; li.append(d); }
      li.append(a, Object.assign(document.createElement("span"), { textContent: f.data.byteLength < 1024 ? ` ${f.data.byteLength} bytes` : ` ${(f.data.byteLength / 1024).toFixed(0)} KB` }));
      $("files").append(li);
    }
    $("result").hidden = false;
    status(n === 1 ? "Done." : `Done: ${n} parts, ready to download.`);
    // on a phone the parts and the download are below the form: bring them into view
    if (!quiet && $("zip").getBoundingClientRect().bottom > window.innerHeight) view.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    track("split-klaar", { printer: printerKey(), delen: n, pro: proOn ? (po.magnets ? "magneet" : "") + (po.labels ? "label" : "") + (po.flat ? "plat" : "") || "aan" : "uit" });
    if (!proOn && n > 1 && proBox && !proBox.hidden) {
      await new Promise((res) => setTimeout(res, 30));
            proCard(r, clearance, {
        wasm, pagina, track, status, show, colors: COLORS, view: { group, camera, controls },
        resplit: async (o) => { status("Splitting with Split Pro..."); await new Promise((res) => setTimeout(res, 30)); return splitModel(wasm, model, b, { clearance, ...o }, (t) => status(t)); },
        onKey: () => { if ($("prodetails")) $("prodetails").open = true; $("prokeybox").open = true; proBox.scrollIntoView({ behavior: "smooth", block: "center" }); $("prokey").focus({ preventScroll: true }); },
      });
    }
  } catch (err) {
    if (err.message === "stale") {
      $("result").hidden = true; // the downloads are gone, so do not offer them
      busy = false; $("go").disabled = false;
      if ((tellFit() && tris.length / 9 <= AUTO_MAX) || quiet) $("form").requestSubmit();
      return;
    }
    if (/Aborted|memory|unreachable/i.test(err.message || "")) err = new Error("This model is too heavy to split again in this page. Reload the page and drop it in once more, or make it simpler first.");
    status(err.message || String(err), true);
    track("split-fout", { soort: /not watertight/.test(err.message || "") ? "open" : /no volume/.test(err.message || "") ? "leeg" : "anders" });
    // an open model: one click to the free repair tool
    if (/not watertight/.test(err.message || "")) {
      const a = Object.assign(document.createElement("a"), { href: "/tools/repair/", textContent: " See what is wrong in the free repair tool" });
      a.dataset.umamiEvent = "split-naar-repair";
      $("status").append(a);
    }
  }
  busy = false;
  $("go").disabled = false;
  if (!waiting) quiet = false;
  else $("form").requestSubmit(); // settings changed while it was splitting
});
// after the first download: one small box to get an email when there is a new free tool (Kit form, same as /click-joints/)
// same page label as the buy links on this page (tools-split, tools-split-mk4, tools-split-a1-mini, tools-split-ender-3)
const pagina = (document.getElementById("probuy") && document.getElementById("probuy").dataset.umamiEventPagina) || "tools-split";
function showMail(soort) {
  if ($("mailbox")) return;
  const box = document.createElement("div");
  box.className = "st-mail";
  box.id = "mailbox";
  box.innerHTML = `<h3>Got your parts? Hear about the next tool</h3>
<p>One short email when Dortus releases a new tool or a big update. Nothing else, and you can unsubscribe in one click.</p>
<form class="signup" action="https://app.kit.com/forms/10210621/subscriptions" method="post" target="_blank" rel="noopener">
<label class="visually-hidden" for="mail-email">Email address</label>
<input id="mail-email" type="email" name="email_address" placeholder="you@example.com" required autocomplete="email" />
<button class="btn btn-line" type="submit">Keep me posted</button>
</form>
<p class="signup-note">You will get one email to confirm. Your address is kept by Kit, our mail service, and only used for these emails.</p>`;
  (document.getElementById("pro") || $("files")).after(box);
  box.querySelector("form").addEventListener("submit", () => track("mail-aanmelding", { pagina, plek: "na-download" }));
  track("mail-vak-getoond", { pagina, na: soort });
}
$("mf").addEventListener("click", () => {
  const f = files.find((x) => x.name.endsWith(".3mf"));
  if (!f) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([f.data], { type: "model/3mf" }));
  a.download = f.name;
  track("split-3mf", { printer: printerKey(), delen: files.filter((x) => x.color).length });
  document.body.append(a); a.click(); a.remove();
  showMail("3mf");
});
$("zip").addEventListener("click", () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(makeZip(files));
  a.download = `${fileName}_split.zip`;
  track("split-zip", { printer: printerKey(), delen: files.filter((f) => f.color).length });
  document.body.append(a); a.click(); a.remove();
  showMail("zip");
});
// page notes: seams without a pin and the "can turn" warning are counted per seam, so page and README say the same
function pageNotes(r, po = {}, max = 12) {
  const notes = r.notes.filter((x) => !x.startsWith("A cut face had room for only one magnet"));
  if (r.glue.length) {
    const n = r.glue.length, list = r.glue.slice(0, max).map((g) => `${g.a + 1}+${g.b + 1}`).join(", ");
    notes.push(`${n} seam${n === 1 ? " has" : "s have"} no ${po.magnets ? "magnets" : "pin"}, because there is no room for one with enough plastic around it. Glue ${n === 1 ? "this pair" : "these pairs"} of pieces flat: ${list}${n > max ? `, and ${n - max} more (see README.txt)` : ""}.`);
  }
  if (!po.magnets) return notes;
  const one = r.joins.filter((j) => j.pins === 1).length;
  if (one) notes.unshift(`${one} of ${r.joins.length} joint${r.joins.length === 1 ? "" : "s"} ${one === 1 ? "has" : "have"} room for only one magnet: ${one === 1 ? "that joint" : "those joints"} can turn, so line ${one === 1 ? "it" : "them"} up by hand (see README).`);
  return notes;
}
const pn = (i) => `piece_${String(i + 1).padStart(2, "0")}`;
// joints without an engraved number, named by their pieces: "joint 3-4 (piece_03 and piece_04)"
const noLabel = (r) => r.unlabelled.map((t) => { const [a, b] = t.split("-").map(Number); return `joint ${t} (${pn(a - 1)} and ${pn(b - 1)})`; }).join(", ");
// One step = one cut: all its pins point the same way. Piece by piece would not work, because a piece with pins on
// two sides (say one down and one sideways) can not slide onto both neighbours at once.
function order(r, po = {}) {
  const w = po.magnets ? "magnet pair" : "pin";
  if (!r.steps.length) return [];
  const out = ["BUILD ORDER", "Follow the steps in this order. Pieces between [ ] are already together from an earlier step. Slide the two sides onto each other.", "Test every step without glue first.", ""];
  r.steps.forEach((s, i) => {
    const name = (g) => (g.length > 1 ? `[${g.map(pn).join(" + ")}]` : pn(g[0]));
    const [one, two] = s.sides.map((side) => side.map(name));
    out.push(`Step ${i + 1}: ${one.length + two.length === 2 ? `${one[0]} onto ${two[0]}` : `${one.join(" and ")} on one side, ${two.join(" and ")} on the other side`}`);
    for (const q of s.seams) out.push(`   ${pn(q.a)} to ${pn(q.b)}: ${q.pins ? `${q.pins} ${w}${q.pins === 1 ? "" : "s"}${po.magnets && q.pins === 1 ? ", can turn: line it up by hand" : ""}` : `no ${w}, glue it flat`}`);
  });
  // pieces that hang on nothing: the model itself had separate pieces, or a cut left them loose
  const sets = r.parts.map((_, i) => [i]);
  for (const { groups } of r.steps) { const all = groups.flat().sort((x, y) => x - y); for (const i of all) sets[i] = all; }
  const loose = [...new Set(sets)];
  if (loose.length > 1) out.push("", `You end up with ${loose.length} separate pieces that are not attached to each other: ${loose.map((g) => (g.length > 1 ? `[${g.map(pn).join(" + ")}]` : pn(g[0]))).join(", ")}. The 3D view on the page shows where they go.`);
  out.push("");
  return out;
}
// printers Click Cuts 1.1 knows by name; the others go along as a custom size (bed_mm)
const CUTS_KEYS = new Set(["A1MINI", "A1", "X1P1", "H2D", "MK4", "COREONE", "MINI", "ENDER3", "K1"]);
// settings for Click Cuts in Blender (dortus-hq#1094): only numbers you typed or picked, never the file name
function settings(r, b, clearance, po = {}) {
  const s = (+$("scale").value || 100) / 100;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i++) { const k = i % 3; if (tris[i] < mn[k]) mn[k] = tris[i]; if (tris[i] > mx[k]) mx[k] = tris[i]; }
  const size = Math.max(...mn.map((v, k) => (mx[k] - v) * s));
  return JSON.stringify({
    format: "click_cuts_settings", version: 1, made_with: "https://dortus.com/tools/split/",
    printer: CUTS_KEYS.has(printerKey()) ? printerKey() : "CUSTOM", bed_mm: b, margin_mm: DEFAULTS.margin,
    scale_percent: Math.round(s * 10000) / 100, size_mm: Math.round(size * 10) / 10,
    clearance_mm: Math.round(clearance * 100) / 100, pin_mm: DEFAULTS.pinD, pin_length_mm: DEFAULTS.pinLength,
    parts: r.parts.length, ...(po.magnets ? { pins: 0, magnet_pairs: r.pinCount, magnet_mm: [po.magD, po.magH] } : { pins: r.pinCount }),
  }, null, 2) + "\n";
}
function readme(r, b, clearance, po = {}) {
  return [
    `${fileName}, split to fit a ${b.join(" x ")} mm printer bed`,
    ...(fixNote ? ["", fixNote] : []),
    "",
    po.magnets ? `${r.parts.length} parts (piece_01.stl and up) with ${r.pinCount} pairs of magnet holes: you need ${2 * r.pinCount} disc magnets of ${po.magD} x ${po.magH} mm. Units: millimeters.` : `${r.parts.length} part${r.parts.length === 1 ? "" : "s"} (piece_01.stl${r.parts.length === 1 ? "" : " and up"}) and ${r.pinCount} pin${r.pinCount === 1 ? "" : "s"}. Units: millimeters.`,
    ...(po.flat ? ["Every part lies on its biggest flat face (after a cut that is nearly always the cut face)."] : []),
    ...(po.labels ? [`Labels: ${r.labelCount} of ${r.joins.length} joints have the same label engraved 0.6 mm deep on both cut faces, for example 2-3 on the faces where piece_02 and piece_03 meet.` + (r.unlabelled.length ? ` No room for a number on ${noLabel(r)}: that cut face is too small, so check the build order below for it.` : "")] : []),
    `${fileName}_all_parts.3mf has every part${po.magnets ? "" : " and pin"} in one file, named like the STL files. Open it in your slicer and use Arrange if parts sit outside the plate.`,
    "",
    ...order(r, po),
    ...(po.magnets ? [
      `Magnet holes: ${(po.magD + 2 * clearance).toFixed(2)} mm wide (${clearance.toFixed(2)} mm clearance), ${(po.magH + 0.2).toFixed(1)} mm deep on each side of a cut.`,
      "Glue the magnets in and check the poles before the glue sets: one side north up, the other side south up.",
      "Every printer is different: print two small parts first and check that a magnet fits.",
    ] : !r.pinCount ? [] : [
      `Pins: 5 mm (smaller on small faces, see the file names), 12 mm long. Holes: ${clearance.toFixed(2)} mm clearance, 6.3 mm deep on each side of a cut.`,
      "Files named dpins have one flat side: they go in the D-shaped holes.",
      "Every printer is different: print one pin and two small parts first and check the fit.",
    ]),
    "",
    ...(po.magnets || po.flat || po.labels ? [
      "Split with Split Pro by Dortus. Want your own cut lines?",
      "Click Cuts for Blender: https://shop.dortus.com/l/click-cuts?option=9PE0po3PU8LOic8gCAvr7w%3D%3D&utm_source=webtool-zip&utm_medium=split-pro",
    ] : [
      "Split with the free split tool by Dortus. Want matching numbers engraved on both cut faces, magnet holes and parts laid flat? Split Pro adds them to this tool:",
      "https://shop.dortus.com/l/split-pro?utm_source=webtool-zip&utm_medium=split-gratis",
      "Want your own cut lines? Click Cuts for Blender:",
      "https://shop.dortus.com/l/click-cuts?option=9PE0po3PU8LOic8gCAvr7w%3D%3D&utm_source=webtool-zip&utm_medium=split-proef",
    ]),
    "Going on in Blender? click_cuts_settings.json holds your printer, size and clearance. In Click Cuts, open More settings and press Load web tool settings, pick this zip or the file, then Split to fit: https://shop.dortus.com/l/click-cuts?option=9PE0po3PU8LOic8gCAvr7w%3D%3D&utm_source=splittool-zip",
    "",
  ].join("\r\n");
}
