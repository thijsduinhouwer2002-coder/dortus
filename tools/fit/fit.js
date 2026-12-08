// Fit check math for /tools/fit/. Runs in the browser and in Node (the test).
// It uses the splitter's own rules (../split/knip.js), so "fits" and the part count are what the free splitter does.
import { DEFAULTS, usable, fits, splitModel } from "../split/knip.js";

// "fits": fits as it stands; "turned": fits after turning or laying it on a side (the splitter does that for you); "split": too big
export function fitStatus(size, bed, margin = DEFAULTS.margin) {
  const use = usable(bed, margin);
  if (size.every((v, i) => v <= use[i] + 1e-6)) return "fits";
  if (fits(size, use)) return "turned";
  return "split";
}

// How many parts the free splitter makes with its default settings (pins on, 0.2 mm clearance). Same function, not a guess.
export async function partsFor(wasm, model, bed) {
  const r = await splitModel(wasm, model, bed, {});
  const out = { parts: r.parts.length, pins: r.pinCount };
  const del = (m) => { try { if (m && m.delete) m.delete(); } catch (e) {} };
  for (const p of r.parts) { del(p.original); del(p.onBed); }
  for (const f of r.pinFiles) del(f.solid);
  return out;
}

// A model made in inches or meters shows up far too small or far too big in a slicer (STL has no unit; slicers read mm).
export function unitHint(size) {
  const big = Math.max(...size);
  if (big < 15) return "small";
  if (big > 3000) return "huge";
  return null;
}
