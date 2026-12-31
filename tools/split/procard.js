// Split Pro card after a free split, and "Try Split Pro on this model": the same model split again with
// engraved numbers and parts laid flat, shown in the 3D view. The Pro parts are never offered as a download:
// in the preview the download buttons are hidden and the buy button takes their place.
import * as THREE from "three";
import { PRO } from "./pro.js";
import { planLabels } from "./knip.js";

const $ = (id) => document.getElementById(id);
const DEPTH = 0.6; // engraving depth, as DEFAULTS.labelDepth in knip.js
const INK = new THREE.Color("#ffffff"); // engraved numbers are drawn in white so they stand out
const HOLE = new THREE.Color("#f59e0b"); // magnet holes in orange, so you can see where the magnets go

let ctx = null, r0 = null, plan = null, focus = null, busy = false, inPreview = false;

const css = `
.st-procard .st-try { margin: 0 0 0.8rem; display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; }
.st-procard .st-try label { font-size: 0.9rem; color: var(--ink-2); display: flex; gap: 0.4rem; align-items: center; }
.st-tryline { margin: 0.4rem 0 0; padding: 0.5rem 0.75rem; border-radius: 10px; background: #13213a; color: #fff; font-size: 0.88rem; line-height: 1.4; }
.st-trybar { display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; }
.st-trynote { margin: 0.5rem 0 0; font-size: 0.85rem; color: var(--ink-3); }
`;
function addCss() {
  if ($("procardcss")) return;
  document.head.append(Object.assign(document.createElement("style"), { id: "procardcss", textContent: css }));
}

function buyUrl(medium) {
  const buy = new URL(PRO.buyUrl);
  const src = $("probuy") && $("probuy").dataset.utmSource;
  if (src) buy.searchParams.set("utm_source", src);
  buy.searchParams.set("utm_medium", medium);
  return buy.href;
}
function buyLink(id, medium, plek) {
  const a = document.createElement("a");
  a.className = "btn btn-primary"; a.id = id; a.href = buyUrl(medium);
  a.textContent = `Get Split Pro, ${PRO.price} once`;
  a.dataset.umamiEvent = "koop-gumroad-split-pro";
  a.dataset.umamiEventPagina = ctx.pagina;
  a.dataset.umamiEventPlek = plek;
  return a;
}

// After a free split: what Split Pro would add to THIS model. Joint labels are checked the same way the real
// engraving does it (same pins, same clearance), so a joint too small for a number is not promised a number.
// Magnet holes depend on the magnet size, so no magnet count here.
// c = { wasm, pagina, track, status, show, resplit(opts) -> result, view: { group, camera, controls }, colors, onKey }
export function proCard(r, clearance, c) {
  ctx = c; r0 = r; addCss();
  try { plan = planLabels(c.wasm, r, { clearance }); } catch (e) { plan = null; }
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
  // try it first: the real Pro split of this model in the 3D view, no download
  const tryRow = document.createElement("div");
  tryRow.className = "st-try";
  const tryBtn = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-line", id: "protry", textContent: "Try Split Pro on this model" });
  tryBtn.addEventListener("click", startPreview);
  tryRow.append(tryBtn);
  if (r.joins.length) {
    const lab = document.createElement("label");
    const cb = Object.assign(document.createElement("input"), { type: "checkbox", id: "protrymag" });
    lab.append(cb, "with magnet holes (6 x 2 mm)");
    tryRow.append(lab);
  }
  box.append(tryRow);
  focus = fit.find((x) => x.face && x.face.length) || null;
  if (focus) {
    const fig = document.createElement("figure");
    const cv = document.createElement("canvas");
    drawFace(cv, focus);
    const cap = document.createElement("figcaption");
    cap.textContent = `Your cut face ${focus.text}, drawn from this split, with the number Split Pro would engrave on it.`;
    fig.append(cv, cap);
    box.append(fig);
  }
  const hint = document.createElement("p");
  hint.className = "st-hint";
  const k = Object.assign(document.createElement("button"), { type: "button", className: "st-link", textContent: "paste your license key" });
  k.addEventListener("click", c.onKey);
  hint.append("Bought it already? ", k, " and split again.");
  box.append(buyLink("procardbuy", "na-knippen", "na-knippen"), hint);
  const dl = $("zip").closest(".st-dl"), cuts = cutsCard(r);
  // right under the download buttons, above the file list. Seams without a pin: Split Pro does not solve
  // that and Click Cuts does, so then Click Cuts goes first.
  // No joint at all to number or put magnets in: then Split Pro adds too little to offer it.
  if (!r.joins.length) { dl.after(cuts); return; }
  if (r.glue.length) dl.after(cuts, box); else dl.after(box, cuts);
  c.track("pro-kaart-getoond", { pagina: c.pagina, verbindingen: r.joins.length });
}

// Click Cuts for Blender: what it adds to this split that this page cannot do
function cutsCard(r) {
  const box = document.createElement("div");
  box.className = "st-procard"; box.id = "cutscard";
  const n = r.glue.length;
  const h = document.createElement("h3");
  h.textContent = n ? `${n} seam${n === 1 ? " has" : "s have"} no room for a pin` : "Want to choose where it cuts?";
  const p = document.createElement("p");
  p.textContent = n
    ? "You can glue flat what has no pin. Or use Click Cuts, our add-on for Blender: it puts the pin in a small block on the inside where there is room, and you can place the cuts yourself. $19 once. Blender itself is free."
    : "Click Cuts, our add-on for Blender, lets you place the cuts yourself, so a seam does not run through a face. $19 once. Blender itself is free.";
  const a = Object.assign(document.createElement("a"), { className: "btn btn-line", href: "/click-cuts/", textContent: "See Click Cuts" });
  a.dataset.umamiEvent = "naar-click-cuts"; a.dataset.umamiEventPagina = ctx.pagina; a.dataset.umamiEventPlek = n ? "na-knippen-dun" : "na-knippen";
  box.append(h, p, a);
  return box;
}

// a new split, or Pro unlocked: no preview and no card
export function proCardOff(redraw = false) {
  endPreview(redraw);
  $("procard")?.remove();
  $("cutscard")?.remove();
  r0 = null; plan = null; focus = null;
}

async function startPreview() {
  if (busy || !r0) return;
  busy = true;
  const btn = $("protry");
  btn.disabled = true; btn.textContent = "Splitting with Split Pro...";
  const po = { labels: true, flat: true };
  if ($("protrymag") && $("protrymag").checked) Object.assign(po, { magnets: true, magD: 6, magH: 2 });
  let r2 = null;
  try { r2 = await ctx.resplit(po); } catch (e) { ctx.status(e.message || String(e), true); }
  busy = false;
  if (!$("procard")) return; // a new split started meanwhile
  btn.disabled = false; btn.textContent = "Try Split Pro on this model";
  if (!r2) return;
  showPreview(r2, po);
  ctx.status("");
  ctx.track("pro-geprobeerd", { pagina: ctx.pagina, verbindingen: r0.joins.length });
}

function showPreview(r2, po) {
  inPreview = true;
  const dl = $("zip").closest(".st-dl");
  dl.hidden = true; $("files").hidden = true;
  $("protry").hidden = true;
  const bar = document.createElement("div");
  bar.id = "protrybar";
  const row = document.createElement("div");
  row.className = "st-trybar";
  const back = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-line", id: "proback", textContent: "Back to the free parts" });
  back.addEventListener("click", () => endPreview(true));
  row.append(buyLink("protrybuy", "proberen", "proberen"), back);
  const note = document.createElement("p");
  note.className = "st-trynote";
  const what = [r2.labelCount ? `${r2.labelCount} of ${r2.joins.length} joints numbered` : "", po.magnets ? `${r2.pinCount} magnet hole pair${r2.pinCount === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
  note.textContent = (what ? what[0].toUpperCase() + what.slice(1) + ". " : "") + "This is the real output of the tool for your model, shown in place so you can see the numbers. " + (po.magnets ? "The numbers are white and the magnet holes orange here so they stand out." : "The numbers are white here so they stand out.") + (focus && r2.parts.length === r0.parts.length ? " The part on top of this face is hidden, so you can see the number." : "");
  bar.append(row, note);
  dl.after(bar);
  const line = document.createElement("p");
  line.className = "st-tryline"; line.id = "protryline";
  line.textContent = "Preview of Split Pro: numbers engraved on both cut faces, parts laid flat. Get Split Pro to download these parts.";
  $("view").after(line); // right under the 3D view, so it does not cover the parts on a phone
  draw(r2, po);
  // the preview is never downloaded: free the cut parts now that the 3D view has its own copy
  for (const p of r2.parts) { try { p.original.delete(); } catch (e) {} try { p.onBed.delete(); } catch (e) {} }
  for (const p of r2.pinFiles || []) { try { p.solid.delete(); } catch (e) {} }
  const head = document.querySelector("header");
  const sticky = head && ["sticky", "fixed"].includes(getComputedStyle(head).position) ? head.offsetHeight : 0;
  window.scrollTo({ top: $("view").getBoundingClientRect().top + window.scrollY - sticky - 8, behavior: "smooth" });
}

function endPreview(redraw) {
  if (!inPreview) return;
  inPreview = false;
  $("protrybar")?.remove();
  $("protryline")?.remove();
  $("zip").closest(".st-dl").hidden = false;
  $("files").hidden = false;
  if ($("protry")) $("protry").hidden = false;
  clearView();
  ctx.view.group.quaternion.identity();
  if (redraw && r0) ctx.show(r0.parts);
}

// world point from cut-face coordinates (u, v) at height t along `axis` (inverse of toZ in knip.js)
const world = (axis, u, v, t) => axis === 2 ? new THREE.Vector3(u, v, t) : axis === 0 ? new THREE.Vector3(t, u, v) : new THREE.Vector3(v, t, u);

// one part as flat-shaded triangles; the engraved floors and walls next to a cut get the ink color
function partGeo(m, cuts, color, holes = []) {
  const mesh = m.getMesh(), np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts;
  const pos = new Float32Array(tv.length * 3), col = new Float32Array(tv.length * 3);
  const base = new THREE.Color(color), e = 0.02;
  for (let i = 0; i < tv.length; i += 3) {
    const P = [0, 1, 2].map((k) => [vp[tv[i + k] * np], vp[tv[i + k] * np + 1], vp[tv[i + k] * np + 2]]);
    let ink = false;
    for (const { axis, t } of cuts) {
      const a = P.map((q) => q[axis]);
      const inside = a.every((x) => x > t - DEPTH - e && x < t + DEPTH + e);
      const atFloor = a.some((x) => Math.abs(Math.abs(x - t) - DEPTH) < e);
      if (inside && atFloor) { ink = true; break; }
    }
    let hole = false;
    if (!ink) for (const h of holes) {
      const c = [0, 1, 2].map((k) => (P[0][k] + P[1][k] + P[2][k]) / 3);
      const dz = Math.abs(c[h.axis] - h.at[h.axis]);
      if (dz < e || dz > h.depth) continue;
      const [i1, i2] = [0, 1, 2].filter((k) => k !== h.axis);
      if (Math.hypot(c[i1] - h.at[i1], c[i2] - h.at[i2]) <= h.r) { hole = true; break; }
    }
    const cl = ink ? INK : hole ? HOLE : base;
    for (let k = 0; k < 3; k++) {
      pos.set(P[k], (i + k) * 3);
      col.set([cl.r, cl.g, cl.b], (i + k) * 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  g.computeBoundingBox();
  return g;
}

// throw away what the 3D view showed before (three.js keeps geometry on the GPU until it is disposed)
function clearView() {
  const g = ctx.view.group;
  g.traverse((o) => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose(); o.material.dispose(); } });
  g.clear();
}

function draw(r2, po) {
  const { group, camera, controls } = ctx.view;
  clearView();
  group.quaternion.identity();
  const cuts = r2.joins.filter((j) => j.cut).map((j) => j.cut);
  const box = new THREE.Box3();
  const holes = po.magnets ? (r2.holes || []).map((h) => ({ at: h.at, axis: h.axis, r: (po.magD || 6) / 2 + 0.8, depth: (po.magH || 2) + 0.5 })) : [];
  const items = r2.parts.map((p, i) => {
    const g = partGeo(p.original, cuts, ctx.colors[i % ctx.colors.length], holes);
    const c = new THREE.Vector3(); g.boundingBox.getCenter(c);
    box.union(g.boundingBox);
    return { g, c };
  });
  const mid = box.getCenter(new THREE.Vector3());
  // the joint drawn on the card: parts above its cut face are see-through, so the number below shows
  const f = focus && r2.parts.length === r0.parts.length ? focus : null;
  const offs = items.map((it) => it.c.clone().sub(mid).multiplyScalar(0.12)); // pull the parts a little apart, as in the free view
  items.forEach((it, i) => {
    const above = f && i !== f.low && it.c.getComponent(f.cut.axis) > f.cut.t;
    // a see-through part shows its own numbers from behind (mirrored): draw it without them
    if (above) { it.g.dispose(); it.g = partGeo(r2.parts[i].original, [], ctx.colors[i % ctx.colors.length]); }
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.05, transparent: above, opacity: above ? 0.1 : 1, depthWrite: !above });
    const mesh = new THREE.Mesh(it.g, mat);
    mesh.position.copy(offs[i]);
    // the part right on top of that face carries the same number on its own face, which would show through
    // mirrored: leave that one part out of the picture
    if (above && Math.abs(it.g.boundingBox.min.getComponent(f.cut.axis) - f.cut.t) < 1) mesh.visible = false;
    group.add(mesh);
  });
  const all = new THREE.Box3().setFromObject(group);
  const r = all.getSize(new THREE.Vector3()).length() / 2;
  if (!f) {
    const c2 = all.getCenter(new THREE.Vector3());
    controls.target.copy(c2);
    camera.up.set(0, 0, 1);
    camera.position.copy(c2.clone().add(new THREE.Vector3(1.1, -1.6, 0.8).normalize().multiplyScalar(r / Math.sin((camera.fov * Math.PI) / 360) * 1.05)));
    camera.near = r / 100; camera.far = r * 20; camera.updateProjectionMatrix();
    return;
  }
  // look at the number on the lower face of that joint, square on and a little from below, text left to right.
  // The camera keeps z up (the orbit controls expect that), so the parts are turned instead: the face normal
  // to -y (toward the camera) and the text's up to +z.
  const { axis, t } = f.cut;
  const u0 = Math.min(...f.rects.map((q) => q[0])), u1 = Math.max(...f.rects.map((q) => q[2]));
  const v0 = Math.min(...f.rects.map((q) => q[1])), v1 = Math.max(...f.rects.map((q) => q[3]));
  const n = world(axis, 0, 0, 1);
  const up = f.turn ? world(axis, -1, 0, 0) : world(axis, 0, 1, 0);
  const right = n.clone().negate().cross(up);
  const m = new THREE.Matrix4().makeBasis(right, n.clone().negate(), up).transpose(); // right -> x, n -> -y, up -> z
  group.quaternion.setFromRotationMatrix(m);
  const at = world(axis, (u0 + u1) / 2, (v0 + v1) / 2, t).add(offs[f.low]).applyQuaternion(group.quaternion);
  const d = Math.max(5 * Math.max(u1 - u0, v1 - v0), 50);
  const a = (20 * Math.PI) / 180;
  controls.target.copy(at);
  camera.up.set(0, 0, 1);
  camera.position.copy(at.clone().add(new THREE.Vector3(0, -Math.cos(a) * d, -Math.sin(a) * d)));
  camera.near = d / 100; camera.far = Math.max(r * 20, d * 20); camera.updateProjectionMatrix();
}

// a small drawing of one cut face (with its pin holes) and the label on it, from the real split.
// A label that runs along v (a quarter turn on the part) is turned back, so the number always reads left to right.
export function drawFace(c, f) {
  const W = 420, H = 150, pad = 10, dpr = Math.min(2, window.devicePixelRatio || 1);
  const rot = f.turn ? ([u, v]) => [v, -u] : (q) => q;
  const face = f.face.map((poly) => poly.map(rot));
  const rects = f.rects.map(([x0, y0, x1, y1]) => {
    const [a0, b0] = rot([x0, y0]), [a1, b1] = rot([x1, y1]);
    return [Math.min(a0, a1), Math.min(b0, b1), Math.max(a0, a1), Math.max(b0, b1)];
  });
  const mn = [Infinity, Infinity], mx = [-Infinity, -Infinity];
  for (const poly of face) for (const [x, y] of poly) { mn[0] = Math.min(mn[0], x); mn[1] = Math.min(mn[1], y); mx[0] = Math.max(mx[0], x); mx[1] = Math.max(mx[1], y); }
  const s = Math.min((W - 2 * pad) / (mx[0] - mn[0] || 1), (H - 2 * pad) / (mx[1] - mn[1] || 1));
  const w = Math.round((mx[0] - mn[0]) * s + 2 * pad), hh = Math.round((mx[1] - mn[1]) * s + 2 * pad);
  c.width = w * dpr; c.height = hh * dpr; c.style.aspectRatio = `${w} / ${hh}`; c.style.maxWidth = `${w}px`;
  c.dataset.turned = f.turn ? "yes" : "no";
  c.setAttribute("role", "img");
  c.setAttribute("aria-label", `Cut face ${f.text} of your model with the number ${f.text} on it`);
  const x = c.getContext("2d");
  x.scale(dpr, dpr);
  const X = (u) => pad + (u - mn[0]) * s, Y = (v) => hh - pad - (v - mn[1]) * s; // seen from outside: v up
  x.beginPath();
  for (const poly of face) { poly.forEach(([u, v], i) => (i ? x.lineTo(X(u), Y(v)) : x.moveTo(X(u), Y(v)))); x.closePath(); }
  x.fillStyle = "#dcdff0"; x.fill("evenodd");
  x.strokeStyle = "#5847d4"; x.lineWidth = 1.2; x.stroke();
  x.fillStyle = "#13213a";
  for (const [x0, y0, x1, y1] of rects) x.fillRect(X(x0), Y(y1), (x1 - x0) * s, (y1 - y0) * s);
}
