"use strict";
(function () {
  const $ = (id) => document.getElementById(id), MB = 1024 * 1024, VAN = 170, TOT = 400;
  const GEDULD = 180; // seconden; daarna stoppen we met uitleg
  let meting = null, beurt = 0, werker = null, klok = 0;
  const maak = (tag, tekst) => { const e = document.createElement(tag); if (tekst) e.textContent = tekst; return e; };
  const zeg = (tekst, mis) => { $("stand").textContent = tekst; $("stand").className = mis ? "mis" : ""; };
  function stop() { // de vorige berekening en de teller
    if (werker) werker.terminate();
    werker = null;
    clearInterval(klok);
    $("wacht").hidden = true;
  }
  const WACHT = "Usually under half a minute, longer on a busy computer.";
  function begin(teLang) { // de teller loopt zichtbaar mee; een schermlezer hoort de zin een keer
    const t0 = Date.now(), tik = () => {
      const s = Math.round((Date.now() - t0) / 1000);
      $("wacht").textContent = `Checking your character ... ${s} s. ${WACHT}`;
      if (s >= GEDULD && werker) teLang();
    };
    zeg("Checking your character. " + WACHT);
    $("stand").className = "visually-hidden";
    $("wacht").hidden = false;
    tik();
    klok = setInterval(tik, 1000);
  }
  const KAPOT = "This file could not be read. Try exporting it again as .vrm or .glb.";
  const NAAM = { SHOULDER: "shoulder", ELBOW: "elbow", HIP: "hip", KNEE: "knee", NECK: "neck" };
  const REDEN = {
    bot: "No bone here with a name Pro knows.",
    leeg: "The bone lies outside the body here.",
    benen: "The legs are joined here: they touch, or trousers, a coat or a long skirt tie them together. Pro can't cut one leg free.",
    haar: "Hair or a collar still ties the head to the body here.",
    vast: "Hair or clothing still ties this part to the body here.",
    romp: "The upper arm only comes free of the body, hair or a wide sleeve too far down, so there is no clean spot for a ball.",
  };

  function reken(naam, buf, geldig, klaar) {
    let w, gestart = false; // op de achtergrond, zodat de pagina blijft werken
    const hier = () => setTimeout(() => {
      if (!geldig()) return;
      let a;
      try { a = { uit: GewrichtenCheck.meet(BoneHeat.lees(naam, buf).stukken) }; } catch (f) { a = { fout: f.netjes ? f.message : "" }; }
      klaar(a);
    }, 30);
    try { w = new Worker("werker.js"); } catch (e) { return hier(); }
    werker = w;
    w.onmessage = (e) => { if (e.data.start) { gestart = true; return; } w.terminate(); klaar(e.data); };
    w.onerror = (e) => { e.preventDefault(); w.terminate(); if (werker === w) werker = null; gestart ? klaar({ fout: "The check stopped halfway, probably because the model is too heavy for this browser." }) : hier(); };
    w.postMessage({ naam, buf });
  }
  async function pak(f) {
    if (!f) return;
    const nr = ++beurt;
    stop(); // een nieuw bestand stopt het vorige
    $("uit").hidden = true;
    if (!/\.(vrm|glb)$/i.test(f.name)) return zeg("Please use a .vrm or .glb file with the bones inside.", true);
    if (f.size > 150 * MB) return zeg("This file is over 150 MB. Export it again with smaller textures.", true);
    begin(() => { beurt++; stop(); zeg("This takes too long on this device, so we stopped. Try it on a faster computer, or export the character with fewer polygons.", true); });
    let buf;
    try { buf = await f.arrayBuffer(); } catch (e) { if (nr !== beurt) return; stop(); return zeg("Your browser could not open this file.", true); }
    if (nr !== beurt) return;
    const geldig = () => nr === beurt;
    reken(f.name, buf, geldig, (a) => {
      if (!geldig()) return;
      stop();
      // lezer.js is een kopie van de Bone Heat-check en geeft daar advies dat hier niet klopt
      if (/triangles, too many/.test(a.fout)) return zeg("This character has more than 500,000 triangles, too many for this page. Export it again with fewer polygons.", true);
      if (!a.uit) return zeg(a.fout || KAPOT, true);
      if (!a.uit.herkend) return zeg("We found no shoulders, elbows, hips, knees or neck in the bone names of this file, so Pro would not place any joints either. Does the file have a skeleton?", true);
      meting = a.uit;
      $("anderrig").hidden = meting.vroid;
      const n = toon();
      $("uit").hidden = false;
      zeg("");
      $("kop").focus({ preventScroll: true });
      $("kop").scrollIntoView({ block: "start" });
      // alleen aantal en soort, nooit de naam of iets uit het model
      if (window.umami) window.umami.track("gewrichten-check-klaar", { aantal: n, vroid: meting.vroid ? "ja" : "nee" });
    });
  }
  // "Left knee" en "Right knee" met dezelfde uitslag worden samen "Both knees"
  function rijen(uit) {
    const rij = [];
    for (const g of uit) {
      const [kant, soort] = g.naam.includes(" ") ? g.naam.split(" ") : ["", g.naam], v = rij.find((r) => r.soort === soort && r.ja === g.ja && r.reden === g.reden);
      if (v) v.titel = soort === "KNEE" ? "Both knees" : "Both " + NAAM[soort] + "s";
      else rij.push({ soort, ja: g.ja, reden: g.reden, naam: g.naam, titel: kant ? (kant === "L" ? "Left " : "Right ") + NAAM[soort] : "Neck" });
    }
    return rij.sort((a, b) => b.ja - a.ja);
  }
  function vanaf(naam, mm) { // vanaf welke hoogte lukt dit gewricht waarschijnlijk wel?
    for (let h = Math.ceil(mm / 10) * 10; h <= TOT; h += 10) if (GewrichtenCheck.oordeel(meting, h).find((g) => g.naam === naam).ja) return h;
    return 0;
  }
  function toon() {
    const mm = +$("hoogte").value * 10, uit = GewrichtenCheck.oordeel(meting, mm), n = uit.filter((g) => g.ja).length;
    $("cm").textContent = mm / 10 + " cm";
    $("hoogte").setAttribute("aria-valuetext", mm / 10 + " centimeters");
    $("kop").textContent = n ? `Pro will likely place ${n} of 9 joints` : "Pro will likely place no joints on this one";
    const ul = $("lijst"); ul.textContent = "";
    for (const r of rijen(uit)) {
      const li = maak("li"); li.className = r.ja ? "ja" : "";
      li.append(maak("strong", r.titel + (r.ja ? ": likely" : ": probably skipped")));
      if (!r.ja) {
        const h = r.reden === "dun" || r.reden === "kort" ? vanaf(r.naam, mm) : 0;
        li.append(maak("span", REDEN[r.reden] || (r.reden === "kort" ? "The thigh is too short at this height." : "Too thin for a joint at this height.") + (h ? ` From about ${h / 10} cm it may fit.` : "")));
      }
      ul.append(li);
    }
    $("tip").hidden = !uit.some((g) => g.reden === "benen");
    $("metpro").hidden = !n; // geen gewrichten verwacht, dan ook Pro niet aanraden
    teken(uit);
    return n;
  }
  function teken(uit) {
    const c = $("beeld"), x = c.getContext("2d"), m = meting, f = Math.min((c.width - 40) / m.breed, (c.height - 40) / m.hoog), x0 = (c.width - m.breed * f) / 2, y0 = (c.height + m.hoog * f) / 2;
    x.clearRect(0, 0, c.width, c.height);
    x.fillStyle = "#b9c0cc";
    for (let j = 0; j < m.hoog; j++) for (let i = 0; i < m.breed; i++) if (m.beeld[j * m.breed + i]) { // stroken, scheelt tekenwerk
      let k = i; while (k < m.breed && m.beeld[j * m.breed + k]) k++;
      x.fillRect(x0 + i * f, y0 - (j + 1) * f, (k - i) * f, f + 0.6); i = k;
    }
    for (const g of uit) if (g.plek) {
      const px = x0 + (g.plek[0] * m.schaal + 2.5) * f, py = y0 - (g.plek[1] * m.schaal + 2.5) * f;
      x.beginPath(); x.arc(px, py, 13, 0, 2 * Math.PI);
      x.fillStyle = g.ja ? "#1f8a4c" : "#ffffff"; x.fill();
      x.lineWidth = 4; x.strokeStyle = g.ja ? "#ffffff" : "#6b7484"; x.stroke();
      if (!g.ja) { x.beginPath(); x.moveTo(px - 5, py - 5); x.lineTo(px + 5, py + 5); x.moveTo(px + 5, py - 5); x.lineTo(px - 5, py + 5); x.stroke(); }
    }
  }
  $("kies").addEventListener("change", (e) => { pak(e.target.files[0]); e.target.value = ""; });
  $("hoogte").addEventListener("input", () => { if (meting) toon(); });
  ["dragover", "dragleave", "drop"].forEach((t) => window.addEventListener(t, (e) => {
    e.preventDefault();
    $("vak").classList.toggle("over", t === "dragover");
    if (t === "drop") pak(e.dataTransfer.files[0]);
  }));
})();
