"use strict";
(function () {
  const $ = (id) => document.getElementById(id), MB = 1024 * 1024, OP_PAGINA = 100000;
  let laatste = null, beurt = 0;
  const maak = (tag, tekst) => { const e = document.createElement(tag); if (tekst) e.textContent = tekst; return e; };
  const zeg = (tekst, mis) => { $("stand").textContent = tekst; $("stand").className = mis ? "mis" : ""; };
  const g = (n) => n.toLocaleString("en-US");

  function reken(naam, buf, klaar) {
    const hier = () => setTimeout(() => {
      let a;
      try { a = { uit: BoneHeat.controleer(BoneHeat.lees(naam, buf, OP_PAGINA)) }; }
      catch (f) { a = { fout: f.netjes ? f.message : "This file could not be read. Try exporting it again as .glb." }; }
      klaar(a);
    }, 30);
    let w, gestart = false; // op de achtergrond, zodat de pagina blijft werken
    try { w = new Worker("werker.js"); } catch (e) { return hier(); }
    w.onmessage = (e) => { if (e.data.start) { gestart = true; return; } w.terminate(); klaar(e.data); };
    // Startte hij nooit (bestand los geopend), dan rekenen we hier. Viel hij om, dan niet nog eens: dat zou de pagina laten hangen.
    w.onerror = (e) => { e.preventDefault(); w.terminate(); gestart ? klaar({ fout: "The check stopped halfway, probably because the model is too heavy for this browser. Export only the mesh that fails." }) : hier(); };
    w.postMessage({ naam, buf });
  }
  async function pak(f, proef) {
    if (!f) return;
    const nr = ++beurt, obj = /\.obj$/i.test(f.name);
    $("uit").hidden = true;
    if (f.size > (obj ? 60 : 150) * MB) return zeg(obj ? "This file is over 60 MB. Export only the mesh that fails." : "This file is over 150 MB. Export only the mesh and the armature, without textures.", true);
    zeg("Checking " + f.name + " ... A heavy model can take a minute.");
    let buf;
    try { buf = await f.arrayBuffer(); } catch (e) { return zeg("Your browser could not open this file.", true); }
    if (nr !== beurt) return;
    reken(f.name, buf, (a) => {
      if (nr !== beurt) return;
      if (a.fout) return zeg(a.fout, true);
      laatste = a.uit;
      $("eigen").checked = laatste.uitBlender && !proef; // Blenders export knipt naden open, dus dan telt de telling na samenvoegen
      $("eigenrij").hidden = !(laatste.soort === "glb" && laatste.stukken.some((s) => s.dubbel));
      const v = toon();
      $("uit").hidden = false;
      zeg("");
      $("kop").focus({ preventScroll: true }); // zo leest een schermlezer de uitslag voor
      $("kop").scrollIntoView({ block: "start" });
      // alleen soort bestand en ja of nee, nooit de naam of iets uit het model
      if (window.umami) window.umami.track(proef ? "bone-heat-check-proef" : "bone-heat-check-klaar", { soort: laatste.soort, botten: laatste.rig ? "ja" : "nee", verborgen: v.rauw ? "ja" : "nee", nasamenvoegen: v.gelast ? "ja" : "nee" });
    });
  }
  function toon() {
    const a = Advies(laatste, $("eigen").checked), n = laatste.stukken.length;
    $("kop").textContent = a.kop;
    $("uitleg").textContent = a.uitleg;
    $("cijfers").textContent = `${n === 1 ? "1 mesh" : n + " meshes"}, ${g(a.delen)} loose part${a.delen === 1 ? "" : "s"}, ${g(laatste.punten)} points, ${g(laatste.driehoeken)} triangles, ${laatste.rig ? "with bones" : "no bones"}. ${a.nietGezien}`.trim();
    $("oranje").textContent = a.alleenDubbel ? "Orange: hidden as long as the points are doubled." : a.faalt ? "Orange: hidden parts." : "";
    const ol = $("stappen"); ol.textContent = "";
    for (const s of a.stappen) {
      const li = maak("li"), ul = maak("ul");
      li.append(maak("strong", s.t), maak("span", s.w));
      for (const h of s.h) { // tekst, of [tekst, linktekst, adres]
        const p = maak("li", typeof h === "string" ? h : h[0] + " ");
        if (typeof h !== "string") { const l = maak("a", h[1]); l.href = h[2]; p.append(l); }
        ul.append(p);
      }
      if (s.h.length) li.append(ul);
      ol.append(li);
    }
    const u = $("weten"); u.textContent = "";
    a.weten.forEach((t) => u.append(maak("li", t)));
    $("wetenvak").hidden = !a.weten.length;
    teken(a.opGelast);
    return a;
  }
  function teken(gelast) {
    const c = $("beeld"), x = c.getContext("2d"), op = laatste.soort === "stl" ? 2 : 1, diep = op === 2 ? 1 : 2;
    const lo = [1 / 0, 1 / 0, 1 / 0], hi = [-1 / 0, -1 / 0, -1 / 0], S = laatste.stukken.map((s) => ({ P: gelast ? s.beeld.puntenGelast : s.beeld.punten, m: (gelast ? s.blindGelast : s.blind).masker }));
    S.forEach((s) => s.P.forEach((v, i) => { const k = i % 3; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }));
    const f = Math.min(...[0, diep].map((k) => (c.width / 2 - 40) / (hi[k] - lo[k] || 1)), (c.height - 40) / (hi[op] - lo[op] || 1));
    x.clearRect(0, 0, c.width, c.height);
    [0, 1].forEach((bedekt) => {
      x.fillStyle = bedekt ? "#d9480f" : "#8a93a3";
      const d = bedekt ? 4 : 2;
      S.forEach((s) => { for (let i = 0; i < s.m.length; i++) if (s.m[i] === bedekt) [0, diep].forEach((k, n) => {
        x.fillRect(c.width * (n ? 0.75 : 0.25) + (s.P[i * 3 + k] - (lo[k] + hi[k]) / 2) * f - d / 2, c.height / 2 - (s.P[i * 3 + op] - (lo[op] + hi[op]) / 2) * f - d / 2, d, d);
      }); });
    });
  }
  $("kies").addEventListener("change", (e) => { pak(e.target.files[0]); e.target.value = ""; });
  $("proef").addEventListener("click", async () => { // het eigen bestand van de bezoeker wint altijd, ook als dit nog laadt
    const nr = ++beurt;
    $("uit").hidden = true;
    zeg("Loading the sample ...");
    try {
      const r = await fetch("sample-knight.glb");
      if (!r.ok) throw 0;
      const b = await r.blob();
      if (nr === beurt) pak(new File([b], "sample-knight.glb"), true);
    } catch (e) { if (nr === beurt) zeg("The sample could not be loaded. Try again, or drop your own file.", true); }
  });
  $("eigen").addEventListener("change", toon);
  ["dragover", "dragleave", "drop"].forEach((t) => window.addEventListener(t, (e) => {
    e.preventDefault();
    $("vak").classList.toggle("over", t === "dragover");
    if (t === "drop") pak(e.dataTransfer.files[0]);
  }));
})();
