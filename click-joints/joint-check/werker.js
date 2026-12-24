"use strict";
importScripts("lezer.js", "gewrichten.js");
postMessage({ start: true });
onmessage = (e) => {
  try { postMessage({ uit: GewrichtenCheck.meet(BoneHeat.lees(e.data.naam, e.data.buf).stukken) }); }
  catch (f) { postMessage({ fout: f.netjes ? f.message : "" }); }
};
