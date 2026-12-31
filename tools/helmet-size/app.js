import { PRINTERS } from "../split/knip.js";
import { helmetScale, partsAbout } from "./maat.js";
import { fitCheck } from "../scale/schaal.js";

const $ = (id) => document.getElementById(id);
const NUM = ["hw", "hl", "pad", "iw", "il", "ox", "oy", "oz"];
let unit = "mm", counted = false;
const track = (n, d) => { try { window.umami && window.umami.track(n, d); } catch (e) {} };

for (const [k, name, bed] of PRINTERS) $("printer").add(new Option(`${name} (${bed.join(" x ")} mm)`, k));

const mm = (id) => { const v = parseFloat(String($(id).value).replace(",", ".")); return isFinite(v) && v >= 0 ? v * (unit === "in" ? 25.4 : 1) : 0; };
const show = (v) => (unit === "in" ? `${(v / 25.4).toFixed(1)} in` : `${Math.round(v)} mm`);

function run() {
  const v = Object.fromEntries(NUM.map((id) => [id, mm(id)]));
  const out = $("out");
  if (!v.hw || !v.iw || (v.il && !v.hl)) {
    out.className = "hs-out"; $("pct").textContent = "...";
    $("size").textContent = "Fill in your head width and the inside width of the helmet file. Use both lengths or neither.";
    $("fit").textContent = ""; return;
  }
  const { scale, by } = helmetScale([v.hw, v.hl], v.pad, [v.iw, v.il]);
  $("pct").textContent = `${(scale * 100).toFixed(1)}%`;
  const odd = scale < 0.5 || scale > 2;
  out.className = odd ? "hs-out is-odd" : "hs-out";
  let t = `Inside at that scale: ${show(v.iw * scale)} wide` + (v.il ? ` and ${show(v.il * scale)} long` : "") + `. The ${by} of your head sets the scale.`;
  if (odd) t = "That is a big change. Check that the inside width comes from the file at 100%, in the unit chosen above. " + t;
  $("size").textContent = t;
  if (odd) { $("fit").textContent = ""; return; }
  if (!v.ox || !v.oy || !v.oz) { $("fit").textContent = "Fill in the outside size too, to see if it fits your printer."; return; }
  const p = PRINTERS.find((x) => x[0] === $("printer").value), s = [v.ox, v.oy, v.oz].map((x) => x * scale);
  const f = fitCheck(s, p[2]), n = partsAbout(s, p[2]);
  $("fit").textContent = `Outside: ${s.map(show).join(" x ")}. ` + (f.fits
    ? `That fits the ${p[1]} in one piece${f.turned === "flat" ? ", laid on a side" : ""}, before supports and brim.`
    : `Too big for the ${p[1]} in one piece: count on about ${n} parts.`);
}

for (const id of NUM) $(id).addEventListener("input", () => { run(); if (!counted) { counted = true; track("helm-maat", { pagina: "tools-helmet" }); } });
$("printer").addEventListener("change", run);
$("unit").addEventListener("change", () => {
  const to = $("unit").value; if (to === unit) return;
  for (const id of NUM) { const x = parseFloat(String($(id).value).replace(",", ".")); if (isFinite(x)) $(id).value = to === "in" ? +(x / 25.4).toFixed(2) : Math.round(x * 25.4); }
  unit = to; run();
});
run();
