// rapport.js
import * as THREE from "three";

const $ = id => document.getElementById(id);
const el = (tag, text = "", className = "") =>
  Object.assign(document.createElement(tag), { className, textContent: text });

// a new split starts: the old report no longer applies
export function clearReport() { $("split-report")?.remove(); }

const sizeText = a => a.map(v => +v.toFixed(2)).join(" × ") + " mm";
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function facts(r, bed, size, magnets) {
  const n = r.parts.length;
  const missing = r.glue.length;
  const total = missing + r.joins.length;
  const pairs = r.glue.slice(0, 12).map(g => `${g.a + 1} + ${g.b + 1}`);
  const more = missing > 12 ? `and ${missing - 12} more` : "";
  const fasteners = magnets
    ? `0 pins and ${count(r.pinCount, "magnet hole pair")}`
    : count(r.pinCount, "pin");
  const item = magnets ? "magnet holes" : "a pin";
  const model = sizeText(size), printer = sizeText(bed);

  const ask = n === 1 ? "Which way up would you print it?" :
    missing ? "How would you join those parts?" : "Would you move any of the cuts?";

  const summary = `The model is ${model}. The build volume is ${printer}. ` +
    `The split has ${count(n, "part")} and ${count(total, "seam")}. It uses ${fasteners}. ` +
    (missing ? `${count(missing, "seam")} ${missing === 1 ? "has" : "have"} no ${magnets ? "magnet holes" : "pin"} (${pairs.join(", ")}${more ? `, ${more}` : ""}). ` : "");

  return {
    n, missing, total, pairs, more, fasteners, item, model, printer,
    magnets, summary, question: summary + ask
  };
}

function download(blob) {
  const a = el("a");
  const url = URL.createObjectURL(blob);
  try {
    a.href = url;
    a.download = "split-report.png";
    document.body.append(a);
    a.click();
  } finally {
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

export function showReport(r, bed, size, po, group, pagina, track) {
  const host = $("result");
  if (!host || host.hidden) return;
  $("split-report")?.remove();

  const d = facts(r, bed, size, !!po.magnets);

  // Keep the CPU buffers from the actual download result.
  // The Pro preview replaces the meshes and releases their GPU resources.
  // No Manifold objects or user file names are needed for the report.
  const parts = (group?.children || []).filter(m => m.isMesh).map(m => ({
    position: m.geometry.attributes.position,
    normal: m.geometry.attributes.normal,
    index: m.geometry.index,
    box: m.geometry.boundingBox,
    color: m.material.color.getHex()
  }));

  const root = el("div", "", "st-report");
  root.id = "split-report";

  const row = el("div", "", "st-report-actions");
  const png = el("button", "Download split report", "btn btn-line");
  const copy = el("button", "Copy question for the designer", "btn btn-line");
  png.type = copy.type = "button";

  const description = el("p", d.summary, "visually-hidden");
  description.id = "split-report-description";
  png.setAttribute("aria-describedby", description.id);

  const msg = el("p", "", "st-report-status");
  msg.setAttribute("role", "status");
  msg.setAttribute("aria-live", "polite");
  msg.setAttribute("aria-atomic", "true");

  const field = el("textarea");
  field.readOnly = true;
  field.hidden = true;
  field.rows = 5;
  field.setAttribute("aria-label", "Question for the designer");
  field.spellcheck = false;

  row.append(png, copy);
  root.append(
    row,
    el("p", "A picture of your parts with their numbers, to share or keep with your print.", "st-report-note"),
    description, msg, field
  );

  const live = () => root.isConnected && !host.hidden;

  png.addEventListener("click", async () => {
    if (!live() || png.hasAttribute("aria-disabled")) return;
    png.setAttribute("aria-disabled", "true");
    msg.textContent = "Making your report...";
    try {
      if (!parts.length || parts.length !== d.n) throw new Error();
      const blob = await renderReport(d, parts);
      if (!live()) return;
      if (!blob) throw new Error();
      download(blob);
      msg.textContent = "Report ready.";
      track("split-rapport", { pagina });
    } catch {
      if (live()) msg.textContent = "Could not make the PNG. You can still copy the question.";
    } finally {
      png.removeAttribute("aria-disabled");
    }
  });

  copy.addEventListener("click", async () => {
    if (!live() || copy.hasAttribute("aria-disabled")) return;
    copy.setAttribute("aria-disabled", "true");
    field.hidden = true;
    msg.textContent = "";
    try {
      await navigator.clipboard.writeText(d.question);
      if (!live()) return;
      msg.textContent = "Question copied.";
      track("split-vraag-gekopieerd", { pagina });
    } catch {
      if (!live()) return;
      msg.textContent = "Copy the selected text below.";
      field.value = d.question;
      field.hidden = false;
      field.focus();
      field.select();
      field.setSelectionRange(0, field.value.length);
    } finally {
      copy.removeAttribute("aria-disabled");
    }
  });

  // Below the file list, so the download and the offers keep their place.
  const list = host.querySelector("#files");
  if (list) list.after(root);
  else host.append(root);

}

// PNG layout, in pixels.
const ink = "#13213a", soft = "#34405a", violet = "#3f30b0";
const W = 944, H = 936;

function write(c, s, x, y, px, color = ink, weight = 600, max = 496) {
  c.fillStyle = color;
  c.font = `${weight} ${px}px "IBM Plex Sans", system-ui, sans-serif`;
  c.fillText(s, x, y, max);
}

function circle(c, x, y, r, fill, stroke) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = 3;
    c.stroke();
  }
}

function numbers(c, points) {
  const step = points.length > 60 ? 40 : points.length > 24 ? 48 : 56;
  const r = step / 2 - 4;
  let slots = [];

  for (let x = step / 2; x <= W - step / 2; x += step)
    for (let y = step / 2; y <= H - step / 2; y += step)
      slots.push({ x, y });

  const used = [];

  for (const a of points) {
    const dist = p => Math.hypot(p.x - a.x, p.y - a.y);

    // Keep sparse labels centred. For dense views, reserve one cell per number.
    const p = points.length <= 60 && used.every(q => dist(q) >= step) ? a :
      slots.reduce((best, q) => dist(q) < dist(best) ? q : best);

    used.push(p);
    slots = slots.filter(q => Math.hypot(q.x - p.x, q.y - p.y) >= step);

    if (dist(p) <= r) continue;

    // A displaced number gets a leader with a white outline.
    c.beginPath();
    c.moveTo(a.x, a.y);
    c.lineTo(p.x, p.y);
    c.lineWidth = 5;
    c.strokeStyle = "#fff";
    c.stroke();
    c.lineWidth = 2;
    c.strokeStyle = ink;
    c.stroke();
    circle(c, a.x, a.y, 4, ink, "#fff");
  }

  c.textAlign = "center";
  c.textBaseline = "middle";
  used.forEach(({ x, y }, i) => {
    circle(c, x, y, r, "#fff", ink);
    write(c, String(i + 1), x, y, r + 2, ink, 600, 2 * r - 6);
  });
}

function drawParts(c, parts) {
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera();
  const all = new THREE.Box3();
  for (const p of parts) all.union(p.box);

  const mid = all.getCenter(new THREE.Vector3());
  const span = all.getSize(new THREE.Vector3()).length() || 1;

  cam.up.set(0, 0, 1);
  cam.position.set(1.1, -1.6, 1).normalize().multiplyScalar(3 * span);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();

  const bounds = new THREE.Box3(), centers = [];
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(1, -1.5, 2);
  scene.add(sun, new THREE.HemisphereLight(0xffffff, 0x8890a0, 2.2));

  // This renderer never touches the visible canvas, camera or controls.
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });

  try {
    renderer.setSize(W, H, false);

    for (const p of parts) {
      // Own geometry and material, shared read-only vertex buffers.
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", p.position);
      g.setAttribute("normal", p.normal);
      g.setIndex(p.index);

      const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
        color: p.color,
        roughness: 0.65,
        flatShading: true
      }));
      scene.add(mesh);

      const center = p.box.getCenter(new THREE.Vector3());
      mesh.position.copy(center).sub(mid).multiplyScalar(0.28).sub(mid);
      centers.push(center.add(mesh.position));

      // Fit the exploded parts in camera coordinates.
      bounds.union(p.box.clone().translate(mesh.position).applyMatrix4(cam.matrixWorldInverse));
    }

    const size = bounds.getSize(new THREE.Vector3());
    const at = bounds.getCenter(new THREE.Vector3());
    const scale = Math.max(size.x / (W - 112), size.y / (H - 112));

    cam.left = at.x - W * scale / 2;
    cam.right = at.x + W * scale / 2;
    cam.bottom = at.y - H * scale / 2;
    cam.top = at.y + H * scale / 2;
    cam.near = span / 10;
    cam.far = span * 6;
    cam.updateProjectionMatrix();

    renderer.render(scene, cam);
    if (renderer.getContext().isContextLost()) throw new Error();

    // Copy immediately, before the browser clears the drawing buffer.
    c.drawImage(renderer.domElement, 0, 0);

    numbers(c, centers.map(p => {
      p.project(cam);
      return { x: (1 + p.x) * W / 2, y: (1 - p.y) * H / 2 };
    }));
  } finally {
    for (const m of scene.children) if (m.isMesh) {
      m.geometry.dispose();
      m.material.dispose();
    }
    scene.clear();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.width = renderer.domElement.height = 0;
  }
}

async function renderReport(d, parts) {
  const cv = document.createElement("canvas");
  cv.width = 1600;
  cv.height = 1200;

  try {
    const c = cv.getContext("2d");
    c.fillStyle = "#fff";
    c.fillRect(0, 0, 1600, 1200);

    write(c, "Split report", 56, 90, 60);
    c.textAlign = "right";
    write(c, `${count(d.n, "part")}  ·  ${d.fasteners}`, 1544, 86, 38, violet, 600, 1000);
    c.textAlign = "left";

    // Lavender graph paper, as on the tool page.
    c.save();
    c.translate(56, 144);
    c.fillStyle = "#f5f4ff";
    c.fillRect(0, 0, W, H);
    c.fillStyle = "#e9e7fa";
    for (let i = 0; i < W; i += 40) c.fillRect(i, 0, 1, H);
    for (let i = 0; i < H; i += 40) c.fillRect(0, i, W, 1);
    drawParts(c, parts);
    c.restore();

    const x = 1048;
    write(c, "Printer size (X × Y × Z)", x, 178, 28, soft, 400);
    write(c, d.printer, x, 232, 38);
    write(c, "Model size (X × Y × Z)", x, 303, 28, soft, 400);
    write(c, d.model, x, 357, 38);

    c.fillStyle = "#dfe2e8";
    c.fillRect(x, 406, 496, 2);

    const color = d.missing ? "#934000" : "#00664f";
    circle(c, x + 27, 482, 27, color);
    c.textAlign = "center";
    write(c, d.missing ? "!" : "✓", x + 27, 494, 34, "#fff");
    c.textAlign = "left";
    write(c, `${d.missing} of ${d.total}`, x + 72, 499, 48, color, 600, 420);
    write(c, `Seams without ${d.item}`, x, 565, 36);

    if (d.missing) {
      write(c, "Part pairs", x, 639, 28, soft, 400);
      d.pairs.forEach((s, i) => {
        write(c, s, x + (i % 2) * 256, 697 + Math.floor(i / 2) * 58, 34, ink, 600, 232);
      });
      if (d.more) write(c, d.more, x, 1054, 28, soft);
    } else {
      write(c, d.total ? `Each seam has ${d.item}.` : "There are no seams.", x, 639, 28, soft, 400);
    }

    c.fillStyle = "#dfe2e8";
    c.fillRect(56, 1120, 1488, 2);
    write(c, "Made with the free splitter at dortus.com/tools/split · Checked on the 3D model",
      56, 1170, 25, soft, 400, 1488);

    return await new Promise(resolve => cv.toBlob(resolve, "image/png"));
  } finally {
    cv.width = cv.height = 0;
  }
}
