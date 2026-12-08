// Pass a model from one Dortus tool to another inside the same browser (IndexedDB), never uploaded.
// The scale tool puts the scaled STL here and opens /tools/split/?from=scale; the splitter takes it once.
const DB = "dortus-tools", STORE = "handoff", KEY = "model";

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function putHandoff(name, buffer) {
  const db = await open();
  await new Promise((res, rej) => {
    const t = db.transaction(STORE, "readwrite");
    t.objectStore(STORE).put({ name, buffer, at: Date.now() }, KEY);
    t.oncomplete = res; t.onerror = () => rej(t.error);
  });
  db.close();
}

export async function takeHandoff() {
  try {
    const db = await open();
    const item = await new Promise((res, rej) => {
      const t = db.transaction(STORE, "readwrite");
      const s = t.objectStore(STORE);
      const g = s.get(KEY);
      g.onsuccess = () => { s.delete(KEY); };
      t.oncomplete = () => res(g.result || null); t.onerror = () => rej(t.error);
    });
    db.close();
    if (!item || Date.now() - item.at > 30 * 60 * 1000) return null; // older than 30 minutes: ignore
    return item;
  } catch (e) { return null; }
}
