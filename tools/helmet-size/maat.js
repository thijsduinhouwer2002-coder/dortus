// Helmet size math. Runs in the browser and in Node (the test). Everything in mm.
import { fitCheck, MARGIN } from "../scale/schaal.js";

// head: [width, length], pad: room on each side, inside: [width, length] of the helmet at 100% (length may be 0 = unknown)
export function helmetScale(head, pad, inside) {
  const r = head.map((h, i) => (inside[i] > 0 ? (h + 2 * pad) / inside[i] : 0));
  const f = Math.max(r[0], r[1]);
  return { scale: Math.ceil(f * 1000 - 1e-6) / 1000, by: r[1] > r[0] ? "length" : "width" };
}

// How many boxes of the bed cover the model, in the best of the six ways to turn it. An estimate: the splitter gives the real number.
export function partsAbout(size, bed) {
  if (fitCheck(size, bed).fits) return 1;
  const room = bed.map((v) => v - 2 * MARGIN), [x, y, z] = size;
  return Math.min(...[[x, y, z], [y, x, z], [x, z, y], [z, x, y], [y, z, x], [z, y, x]]
    .map((s) => s.reduce((n, v, i) => n * Math.max(1, Math.ceil(v / room[i] - 1e-9)), 1)));
}
