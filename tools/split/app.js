// Page logic for the split tool. Geometry lives in knip.js.
import Module from "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.4/manifold.js";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { PRINTERS, DEFAULTS, toManifold, splitModel, meshToSTL, makeZip, planLabels } from "./knip.js";
import { PRO, proVisible, storedKey, storeKey, checkKey } from "./pro.js";
import { readModel, make3MF } from "./formats.js";
import { takeHandoff } from "./handoff.js";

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
let wasm = null;
const ready = Module().then((w) => { w.setup(); wasm = w; }).catch(() => status("Could not load the cutting engine. Check your connection and reload the page.", true));

// meten (Amami): alleen tellen, geen bestandsnamen of modeldata
const track = (name, data) => { try { if (window.umami) window.umami.track(name, data); } catch (e) {} };
const printerKey = () => $("printer").value;

// model
let tris = null, fileName = "model";
async function setModel(buffer, name) {
  let kind;
  try {
    ({ tris, kind } = await readModel(buffer, name));
  } catch (e) { tris = null; $("go").disabled = true; status(e.message || String(e), true); return; }
  fileName = name.replace(/\.(stl|3mf|obj)$/i, "").replace(/[^A-Za-z0-9 _.-]/g, "").trim() || "model";
  $("fileinfo").textContent = `${name} (${kind}): ${(tris.length / 9).toLocaleString("en-US")} triangles`;
  showSize();
  $("go").disabled = false;
  status("");
  const soort = (name.match(/\.(stl|3mf|obj)$/i) || [, "stl"])[1].toLowerCase();
  track("split-bestand-geladen", { soort, bron: name === "example-sword.stl" ? "voorbeeld" : "eigen" });
}
function showSize() {
  if (!tris) return;
  const s = (+$("scale").value || 100) / 100;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i++) { const k = i % 3; if (tris[i] < mn[k]) mn[k] = tris[i]; if (tris[i] > mx[k]) mx[k] = tris[i]; }
  const e = mn.map((v, k) => (mx[k] - v) * s);
  let t = `Model: ${e.map((v) => v.toFixed(0)).join(" x ")} mm.`;
  if (Math.max(...e) < 5) t += " That is very small: was it made in meters? Try Size 100000 %.";
  $("size").textContent = t;
}
$("scale").addEventListener("input", showSize);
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
  group.clear();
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
  const c2 = b2.getCenter(new THREE.Vector3()), r = b2.getSize(new THREE.Vector3()).length() / 2;
  controls.target.copy(c2);
  camera.position.copy(c2.clone().add(new THREE.Vector3(1.1, -1.6, 0.8).normalize().multiplyScalar(r / Math.sin((camera.fov * Math.PI) / 360) * 1.05)));
  camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
  $("empty").hidden = true;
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
  if (on) $("procard")?.remove();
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
  if (!tris) return;
  $("go").disabled = true;
  status("Loading the cutting engine...");
  await ready;
  if (!wasm) { $("go").disabled = false; return; }
  try {
    status("Splitting...");
    await new Promise((r) => setTimeout(r, 30));
    const model = toManifold(wasm, tris, (+$("scale").value || 100) / 100);
    const b = bed();
    const clearance = Math.min(1, Math.max(0, +$("clear").value || 0));
    const po = proOpts();
    const r = await splitModel(wasm, model, b, { clearance, ...po }, (t) => status(t));
    files = r.parts.map((p, i) => ({ name: `${pn(i)}.stl`, data: meshToSTL(p.onBed), color: COLORS[i % COLORS.length] }));
    for (const p of r.pinFiles) files.push({ name: p.name, data: meshToSTL(p.solid) });
    const all = r.parts.map((p, i) => ({ name: pn(i), mesh: p.onBed.getMesh() }));
    for (const p of r.pinFiles) all.push({ name: p.name.replace(/\.stl$/, ""), mesh: p.solid.getMesh() });
    const mf = make3MF(all, b, `${fileName} split`, makeZip);
    files.push({ name: `${fileName}_all_parts.3mf`, data: await mf.blob.arrayBuffer(), mime: "model/3mf" });
    files.push({ name: "README.txt", data: new TextEncoder().encode(readme(r, b, clearance, po)).buffer, mime: "text/plain" });
    files.push({ name: "click_cuts_settings.json", data: new TextEncoder().encode(settings(r, b, clearance, po)).buffer, mime: "application/json" });
    show(r.parts);
    const n = r.parts.length;
    $("sum").textContent = n === 1 ? "It already fits: 1 part, no cuts needed." : `${n} numbered parts, all fit the bed`;
    $("sub").textContent = (po.magnets ? `${r.pinCount} magnet hole pairs (${2 * r.pinCount} magnets of ${po.magD} x ${po.magH} mm)` : `${r.pinCount} pins`) + (po.labels ? `, ${r.labelCount} of ${r.joins.length} joint${r.joins.length === 1 ? "" : "s"} labelled on both cut faces` + (r.unlabelled.length ? ` (no room for a number on ${noLabel(r)})` : "") : "") + (po.flat ? ", parts laid flat" : "") + `, ${clearance.toFixed(2)} mm clearance, bed ${b.join(" x ")} mm.` + (pageNotes(r, po).length ? " " + pageNotes(r, po).join(" ") : "");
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
    $("procard")?.remove();
    $("result").hidden = false;
    status("Done.");
    track("split-klaar", { printer: printerKey(), delen: n, pro: proOn ? (po.magnets ? "magneet" : "") + (po.labels ? "label" : "") + (po.flat ? "plat" : "") || "aan" : "uit" });
    if (!proOn && n > 1 && proBox && !proBox.hidden) { await new Promise((res) => setTimeout(res, 30)); proCard(r, clearance); }
  } catch (err) {
    status(err.message || String(err), true);
    // an open model: one click to the free repair tool
    if (/not watertight/.test(err.message || "")) {
      const a = Object.assign(document.createElement("a"), { href: "/tools/repair/", textContent: " Open the free repair tool" });
      a.dataset.umamiEvent = "split-naar-repair";
      $("status").append(a);
    }
  }
  $("go").disabled = false;
});
// After a free split: what Split Pro would add to THIS model. Joint labels are checked the same way the real
// engraving does it (same pins, same clearance), so a joint too small for a number is not promised a number.
// Magnet holes depend on the magnet size, so no magnet count here.
function proCard(r, clearance) {
  let plan = null;
  try { plan = planLabels(wasm, r, { clearance }); } catch (e) { plan = null; }
  const n = r.parts.length;
  const fit = plan ? plan.filter((p) => p.fits) : [];
  const list = (a) => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
  const items = [];
  if (!plan && r.joins.length) items.push("engrave a matching number like 1-2 on both cut faces where there is room, so you know which part goes where");
  else if (fit.length > 6) items.push(`engrave a matching number like ${fit[0].text} on both cut faces of ${fit.length} joints, so you know which part goes where`);
  else if (fit.length) items.push(`engrave ${list(fit.map((p) => p.text))} on both cut faces so you know which part goes where`);
  if (r.joins.length) items.push("use holes for disc magnets instead of pins");
  items.push("lay every part flat");
  const box = document.createElement("div");
  box.className = "st-procard"; box.id = "procard";
  const h = document.createElement("h3");
  h.textContent = `Split Pro for these ${n} parts`;
  const p = document.createElement("p");
  const text = (items.length > 2 ? items.slice(0, -1).join(", ") + ", and " + items[items.length - 1] : list(items)) + `. ${PRO.price} once.`;
  p.textContent = text[0].toUpperCase() + text.slice(1);
  box.append(h, p);
  const show = fit.find((x) => x.face && x.face.length);
  if (show) {
    const fig = document.createElement("figure");
    const c = document.createElement("canvas");
    drawFace(c, show);
    const cap = document.createElement("figcaption");
    cap.textContent = `Your cut face ${show.text}, drawn from this split, with the number Split Pro would engrave on it.`;
    fig.append(c, cap);
    box.append(fig);
  }
  const buy = new URL(PRO.buyUrl);
  if ($("probuy").dataset.utmSource) buy.searchParams.set("utm_source", $("probuy").dataset.utmSource);
  buy.searchParams.set("utm_medium", "na-knippen");
  const a = document.createElement("a");
  a.className = "btn btn-primary"; a.id = "procardbuy"; a.href = buy.href;
  a.textContent = `Get Split Pro, ${PRO.price} once`;
  a.dataset.umamiEvent = "koop-gumroad-split-pro";
  a.dataset.umamiEventPagina = pagina;
  a.dataset.umamiEventPlek = "na-knippen";
  const hint = document.createElement("p");
  hint.className = "st-hint";
  const k = Object.assign(document.createElement("button"), { type: "button", className: "st-link", textContent: "paste your license key" });
  k.addEventListener("click", () => { if ($("prodetails")) $("prodetails").open = true; $("prokeybox").open = true; proBox.scrollIntoView({ behavior: "smooth", block: "center" }); $("prokey").focus({ preventScroll: true }); });
  hint.append("Bought it already? ", k, " and split again.");
  box.append(a, hint);
  $("files").after(box);
  track("pro-kaart-getoond", { pagina, verbindingen: r.joins.length });
}
// a small drawing of one cut face (with its pin holes) and the label on it, from the real split
function drawFace(c, f) {
  const W = 420, H = 150, pad = 10, dpr = Math.min(2, window.devicePixelRatio || 1);
  const mn = [Infinity, Infinity], mx = [-Infinity, -Infinity];
  for (const poly of f.face) for (const [x, y] of poly) { mn[0] = Math.min(mn[0], x); mn[1] = Math.min(mn[1], y); mx[0] = Math.max(mx[0], x); mx[1] = Math.max(mx[1], y); }
  const s = Math.min((W - 2 * pad) / (mx[0] - mn[0] || 1), (H - 2 * pad) / (mx[1] - mn[1] || 1));
  const w = Math.round((mx[0] - mn[0]) * s + 2 * pad), hh = Math.round((mx[1] - mn[1]) * s + 2 * pad);
  c.width = w * dpr; c.height = hh * dpr; c.style.aspectRatio = `${w} / ${hh}`; c.style.maxWidth = `${w}px`;
  c.setAttribute("role", "img");
  c.setAttribute("aria-label", `Cut face ${f.text} of your model with the number ${f.text} on it`);
  const x = c.getContext("2d");
  x.scale(dpr, dpr);
  const X = (u) => pad + (u - mn[0]) * s, Y = (v) => hh - pad - (v - mn[1]) * s; // seen from outside: v up
  x.beginPath();
  for (const poly of f.face) { poly.forEach(([u, v], i) => (i ? x.lineTo(X(u), Y(v)) : x.moveTo(X(u), Y(v)))); x.closePath(); }
  x.fillStyle = "#dcdff0"; x.fill("evenodd");
  x.strokeStyle = "#5847d4"; x.lineWidth = 1.2; x.stroke();
  x.fillStyle = "#13213a";
  for (const [x0, y0, x1, y1] of f.rects) x.fillRect(X(x0), Y(y1), (x1 - x0) * s, (y1 - y0) * s);
}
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
  (document.getElementById("pro") || $("procard") || $("files")).after(box);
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
// page notes: the "can turn" warning is counted per joint after splitting, so page and README say the same
function pageNotes(r, po = {}) {
  const notes = r.notes.filter((x) => !x.startsWith("A cut face had room for only one magnet"));
  if (!po.magnets) return notes;
  const one = r.joins.filter((j) => j.pins === 1).length;
  if (one) notes.unshift(`${one} of ${r.joins.length} joint${r.joins.length === 1 ? "" : "s"} ${one === 1 ? "has" : "have"} room for only one magnet: ${one === 1 ? "that joint" : "those joints"} can turn, so line ${one === 1 ? "it" : "them"} up by hand (see README).`);
  return notes;
}
const pn = (i) => `piece_${String(i + 1).padStart(2, "0")}`;
// joints without an engraved number, named by their pieces: "joint 3-4 (piece_03 and piece_04)"
const noLabel = (r) => r.unlabelled.map((t) => { const [a, b] = t.split("-").map(Number); return `joint ${t} (${pn(a - 1)} and ${pn(b - 1)})`; }).join(", ");
function order(r, po = {}) {
  const w = po.magnets ? "magnet pair" : "pin";
  const n = r.parts.length;
  if (n < 2) return [];
  const nb = r.parts.map(() => []);
  for (const j of r.joins) { nb[j.a].push(j); nb[j.b].push(j); }
  const inOrder = r.parts.every((_, i) => i === 0 || nb[i].some((j) => j.a < i));
  const out = ["BUILD ORDER", inOrder ? "Start with piece_01. Every next piece joins one you already have, so you can put them together in number order." : "Start with piece_01 and go up. The list shows which pieces each part joins.", ""];
  for (let i = 0; i < n; i++) {
    const list = nb[i].map((j) => {
      const o = j.a === i ? j.b : j.a;
      return `${pn(o)} (${j.pins} ${w}${j.pins === 1 ? "" : "s"}${po.magnets && j.pins === 1 ? ", can turn: line it up by hand" : ""})`;
    });
    out.push(`${pn(i)}: ${list.length ? "joins " + list.join(", ") : `no ${w}s, glue it to the part it touches`}`);
  }
  out.push("");
  return out;
}
// settings for Click Cuts in Blender (dortus-hq#1094): only numbers you typed or picked, never the file name
function settings(r, b, clearance, po = {}) {
  const s = (+$("scale").value || 100) / 100;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i++) { const k = i % 3; if (tris[i] < mn[k]) mn[k] = tris[i]; if (tris[i] > mx[k]) mx[k] = tris[i]; }
  const size = Math.max(...mn.map((v, k) => (mx[k] - v) * s));
  return JSON.stringify({
    format: "click_cuts_settings", version: 1, made_with: "https://dortus.com/tools/split/",
    printer: printerKey(), bed_mm: b, margin_mm: DEFAULTS.margin,
    scale_percent: Math.round(s * 10000) / 100, size_mm: Math.round(size * 10) / 10,
    clearance_mm: Math.round(clearance * 100) / 100, pin_mm: DEFAULTS.pinD, pin_length_mm: DEFAULTS.pinLength,
    parts: r.parts.length, ...(po.magnets ? { pins: 0, magnet_pairs: r.pinCount, magnet_mm: [po.magD, po.magH] } : { pins: r.pinCount }),
  }, null, 2) + "\n";
}
function readme(r, b, clearance, po = {}) {
  return [
    `${fileName}, split to fit a ${b.join(" x ")} mm printer bed`,
    "",
    po.magnets ? `${r.parts.length} parts (piece_01.stl and up) with ${r.pinCount} pairs of magnet holes: you need ${2 * r.pinCount} disc magnets of ${po.magD} x ${po.magH} mm. Units: millimeters.` : `${r.parts.length} parts (piece_01.stl and up) and ${r.pinCount} pins. Units: millimeters.`,
    ...(po.flat ? ["Every part lies on its biggest flat face (after a cut that is nearly always the cut face)."] : []),
    ...(po.labels ? [`Labels: ${r.labelCount} of ${r.joins.length} joints have the same label engraved 0.6 mm deep on both cut faces, for example 2-3 on the faces where piece_02 and piece_03 meet.` + (r.unlabelled.length ? ` No room for a number on ${noLabel(r)}: that cut face is too small, so check the build order below for it.` : "")] : []),
    `${fileName}_all_parts.3mf has every part${po.magnets ? "" : " and pin"} in one file, named like the STL files. Open it in your slicer and use Arrange if parts sit outside the plate.`,
    "",
    ...order(r, po),
    ...(po.magnets ? [
      `Magnet holes: ${(po.magD + 2 * clearance).toFixed(2)} mm wide (${clearance.toFixed(2)} mm clearance), ${(po.magH + 0.2).toFixed(1)} mm deep on each side of a cut.`,
      "Glue the magnets in and check the poles before the glue sets: one side north up, the other side south up.",
      "Every printer is different: print two small parts first and check that a magnet fits.",
    ] : [
      `Pins: 5 mm (smaller on small faces, see the file names), 12 mm long. Holes: ${clearance.toFixed(2)} mm clearance, 6.3 mm deep on each side of a cut.`,
      "Files named dpins have one flat side: they go in the D-shaped holes.",
      "Every printer is different: print one pin and two small parts first and check the fit.",
    ]),
    "",
    ...(po.magnets || po.flat || po.labels ? [
      "Split with Split Pro by Dortus. Want your own cut lines?",
      "Click Cuts for Blender: https://duinhouwer8.gumroad.com/l/click-cuts?utm_source=webtool-zip&utm_medium=split-pro",
    ] : [
      "Split with the free split tool by Dortus. Want matching numbers engraved on both cut faces, magnet holes and parts laid flat? Split Pro adds them to this tool:",
      "https://duinhouwer8.gumroad.com/l/split-pro?utm_source=webtool-zip&utm_medium=split-gratis",
      "Want your own cut lines? Click Cuts for Blender:",
      "https://duinhouwer8.gumroad.com/l/click-cuts?utm_source=webtool-zip&utm_medium=split-proef",
    ]),
    "Going on in Blender? click_cuts_settings.json holds your printer, size and clearance. In Click Cuts, open More settings and press Load web tool settings, pick this zip or the file, then Split to fit: https://duinhouwer8.gumroad.com/l/click-cuts?utm_source=splittool-zip",
    "",
  ].join("\r\n");
}
