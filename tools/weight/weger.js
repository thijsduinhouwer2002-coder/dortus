// Weight math for /tools/weight/. Runs in the browser and in Node (the test).
// Solid weight comes straight from the volume (exact). "As printed" is an estimate: walls plus infill, no supports.

// Typical densities in g/cm3 from filament makers' data sheets. The page says to check the spool.
export const MATERIALS = [
  ["PLA", 1.24], ["PETG", 1.27], ["ABS", 1.04], ["ASA", 1.07], ["TPU", 1.21], ["Nylon (PA)", 1.14], ["PC", 1.2],
];

// Volume (mm3) and surface area (mm2) straight from the triangles. Volume is right for a closed model;
// for an open one it is only a rough number (the page says so).
export function measure(tris) {
  let v = 0, a = 0;
  for (let i = 0; i < tris.length; i += 9) {
    const ax = tris[i], ay = tris[i + 1], az = tris[i + 2];
    const bx = tris[i + 3], by = tris[i + 4], bz = tris[i + 5];
    const cx = tris[i + 6], cy = tris[i + 7], cz = tris[i + 8];
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
    a += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
  }
  return { volume: Math.abs(v) / 6, area: a / 2 };
}

// Printed volume (mm3): a skin of `wall` mm under the whole surface (walls, top and bottom), the rest filled at `infill` (0..1).
// The skin can never be more than the whole model (thin parts print solid).
export function printedVolume(volume, area, wall, infill) {
  const skin = Math.min(volume, area * wall);
  return skin + (volume - skin) * infill;
}

// grams, meters of filament and cost for a volume in mm3
export function usage(volumeMm3, { density, diameter, spoolGrams, spoolPrice }) {
  const grams = (volumeMm3 / 1000) * density;
  const meters = volumeMm3 / (Math.PI * (diameter / 2) ** 2) / 1000;
  const cost = spoolGrams > 0 ? (grams / spoolGrams) * spoolPrice : 0;
  return { grams, meters, cost };
}

// Read a number field: a real number inside [lo, hi], otherwise the fallback
export function num(v, lo, hi, fallback) {
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(",", "."));
  return Number.isFinite(n) && n >= lo && n <= hi ? n : fallback;
}
