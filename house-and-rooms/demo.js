// Gemaakt door build-demo.mjs in dortus-hq/producten/house-and-rooms. Niet met de hand wijzigen.
const I = (() => {
// iCal lezen en schrijven. Alles gaat in nachten: "2027-01-05" is de nacht van 5 op 6 januari.
const DAY = 86400000;
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

/** De datum in de tijdzone van het huis. */
function localDate(ms, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

function nightsBetween(start, end) {
  const out = [];
  for (let d = start; d < end && out.length < 1100; d = addDays(d, 1)) out.push(d);
  return out;
}

function toDate(value, tz) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  const ms = Date.parse(`${day}T${m[4] || '00'}:${m[5] || '00'}:${m[6] || '00'}Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day) return null;
  // Alleen tijden met een Z staan in wereldtijd. De rest is al plaatselijke tijd.
  return m[7] ? localDate(ms, tz) : day;
}

function addDuration(start, duration) {
  const m = /^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T.*)?$/.exec(duration.trim());
  return m ? addDays(start, Number(m[1] || 0) * 7 + Number(m[2] || 0)) : null;
}

/** Leest een agenda. Gooit een fout als het geen hele agenda is: dan houden we de oude stand vast. */
function parseIcs(text, tz = 'UTC') {
  const lines = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const first = lines.find((l) => l.trim());
  if (!first || first.trim().toUpperCase() !== 'BEGIN:VCALENDAR') throw new Error('This link does not return a calendar.');
  if (!lines.some((l) => l.trim().toUpperCase() === 'END:VCALENDAR')) throw new Error('The calendar was cut off halfway.');
  const events = [];
  const warnings = [];
  let ev = null;
  let nested = 0;
  for (const line of lines) {
    const up = line.trim().toUpperCase();
    if (up === 'BEGIN:VEVENT') { ev = {}; nested = 0; continue; }
    if (!ev) continue;
    if (up.startsWith('BEGIN:')) { nested++; continue; }
    if (up.startsWith('END:') && up !== 'END:VEVENT') { nested--; continue; }
    if (up === 'END:VEVENT') {
      const start = ev.DTSTART && toDate(ev.DTSTART, tz);
      let end = ev.DTEND ? toDate(ev.DTEND, tz) : null;
      if (start && !end && ev.DURATION) end = addDuration(start, ev.DURATION);
      if (start && (!end || end <= start)) end = addDays(start, 1);
      if (ev.RRULE) throw new Error('This calendar has repeating events, which we cannot read yet.');
      if (!start) throw new Error('An event in this calendar has no readable date.');
      if ((ev.STATUS || '').trim().toUpperCase() !== 'CANCELLED') {
        if (nightsBetween(start, end).length >= 1100) warnings.push('An event of more than three years was shortened.');
        events.push({ uid: ev.UID || '', start, end, summary: (ev.SUMMARY || '').trim() });
      }
      ev = null;
      continue;
    }
    const m = nested ? null : /^([A-Za-z-]+)((?:;(?:[^":;]|"[^"]*")*)*):(.*)$/.exec(line);
    if (m) ev[m[1].toUpperCase()] = m[3];
  }
  if (ev) throw new Error('The calendar was cut off halfway.');
  return { events, warnings };
}

const esc = (s) => String(s).replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, ' ');

/** Maakt een agenda van losse nachten. Opeenvolgende nachten worden een blok. */
function buildIcs(nights, name, nowMs) {
  const sorted = [...new Set(nights)].sort();
  const stamp = new Date(nowMs).toISOString().replace(/[-:]|\.\d+/g, '');
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dortus//House and Rooms//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc(name)}`];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === addDays(sorted[j], 1)) j++;
    const start = sorted[i].replaceAll('-', '');
    const end = addDays(sorted[j], 1).replaceAll('-', '');
    out.push('BEGIN:VEVENT', `UID:${start}-${end}@house-and-rooms`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`, 'SUMMARY:Not available', 'END:VEVENT');
    i = j + 1;
  }
  out.push('END:VCALENDAR');
  return out.join('\r\n') + '\r\n';
}

return { addDays, localDate, nightsBetween, parseIcs, buildIcs };
})();
const E = (() => {
const { parseIcs, buildIcs, nightsBetween, localDate, addDays } = I;
// De rekenkern: welke nacht is waar bezet, en wat vertellen we aan welk platform?
//
// Een advertentie (listing) gebruikt een of meer ruimtes. Twee advertenties botsen als ze een ruimte delen.
// "Hele huis" = alle kamers, "Kamer 1" = een kamer. Zo werkt ook "bovenverdieping" of "huis zonder kamer 3".
//
// Het lastige is de echo. Wij zeggen tegen Booking.com "kamer 1 is dicht", en een uur later zegt Booking.com
// tegen ons "kamer 1 is dicht". Tel je dat als boeking, dan gaat de nacht nooit meer open. Daarom onthouden
// we per koppeling welke nachten het platform bij ons heeft OPGEHAALD. Alleen die kunnen een echo zijn.


const HOUR = 3600000;
const RELEASE_WAIT = 6 * HOUR;    // zo lang mag een platform doen over het weghalen van een echo
const IMPORT_LATE = 2 * HOUR;     // langer niet kunnen lezen: waarschuwen
const FETCH_LATE = 24 * HOUR;     // platform haalt onze agenda niet meer op: waarschuwen
const FRESH = 60000;              // zo vers moet de stand zijn als een platform onze agenda ophaalt
const EMPTY_WAIT = HOUR;          // zo lang moet een ineens lege agenda leeg blijven voor we hem geloven

// Soorten nachten per koppeling:
//   own   een boeking op dit platform
//   ask   was al dicht toen de koppeling begon: boeking of met de hand gesloten? Telt als bezet tot de verhuurder het zegt
//   hand  met de hand gesloten, geen boeking
//   echo  dicht omdat wij dat vroegen
const BUSY = ['own', 'ask'];

function createState({ name = 'My house', tz = 'Europe/Amsterdam', spaces = [], listings = [], channels = [], emptyWait = EMPTY_WAIT } = {}) {
  return { name, tz, emptyWait, spaces, listings, channels: channels.map(newChannel), manual: [] };
}

function newChannel(c) {
  return { nights: {}, served: {}, released: {}, unsure: {}, dismissed: {}, lastOk: null, lastTry: null, lastErr: null, lastFetch: null, emptySince: null, ...c };
}

const channelOf = (state, id) => {
  const c = state.channels.find((x) => x.id === id);
  if (!c) throw new Error('Unknown connection');
  return c;
};
const listingOf = (state, id) => state.listings.find((l) => l.id === id);

function overlaps(state, aId, bId) {
  if (aId === bId) return true;
  const a = listingOf(state, aId);
  const b = listingOf(state, bId);
  return !!a && !!b && a.spaces.some((s) => b.spaces.includes(s));
}

// Een nacht speling: rond middernacht of met een verkeerde tijdzone mag vannacht nooit te vroeg opengaan.
const firstNight = (state, now) => addDays(localDate(now, state.tz), -1);

const isGuest = (platform, summary) => platform === 'airbnb' && /^reserved/i.test(summary);

/** Verwerkt wat een platform nu zegt. Een fout verandert niets aan de bezette nachten. */
function applyImport(state, channelId, text, now) {
  const ch = channelOf(state, channelId);
  ch.lastTry = now;
  let events;
  try {
    ({ events } = parseIcs(text, state.tz));
  } catch (e) {
    ch.lastErr = e.message;
    return { ok: false, error: e.message };
  }
  const from = firstNight(state, now);
  const first = ch.lastOk === null;
  const seen = {};
  const twice = new Set();
  for (const ev of events) {
    const guest = isGuest(ch.platform, ev.summary);
    for (const n of nightsBetween(ev.start < from ? from : ev.start, ev.end)) {
      if (n in seen) twice.add(n);
      seen[n] = seen[n] || guest;
    }
  }
  // Een lege agenda is vaker een storing dan een annulering. We wachten even en zeggen het meteen.
  if (!Object.keys(seen).length && Object.keys(ch.nights).some((n) => n >= from && BUSY.includes(ch.nights[n].kind))) {
    ch.emptySince ??= now;
    if (now - ch.emptySince < state.emptyWait) {
      ch.lastOk = now;
      ch.lastErr = null;
      return { ok: true, held: true };
    }
  }
  ch.emptySince = null;
  const next = {};
  for (const [n, guest] of Object.entries(seen)) {
    const prev = ch.nights[n];
    let kind;
    if (guest && !(ch.dismissed[n] && now - ch.dismissed[n] < RELEASE_WAIT)) kind = 'own';
    else if (first) kind = 'ask';
    // Twee blokken op dezelfde nacht: het ene kan van ons zijn, het andere dus niet.
    else if (twice.has(n) && ch.served[n] && !ch.dismissed[n]) kind = 'own';
    else if (prev) {
      kind = prev.kind;
      // Airbnb noemde dit een gast en nu alleen nog "dicht": de gast is weg, wat overblijft is onze blokkade.
      if (prev.guest && ch.served[n]) kind = 'echo';
      if (kind === 'echo' && !ch.served[n] && ch.released[n] && now - ch.released[n] > RELEASE_WAIT) kind = 'own';
    } else kind = ch.served[n] && !ch.unsure[n] ? 'echo' : 'own';
    next[n] = { kind, guest, since: prev && prev.kind === kind ? prev.since : now };
  }
  // Een nieuwe boeking die vastzit aan een nieuwe blokkade: de gast kan ook in de geblokkeerde nachten slapen.
  if (ch.platform !== 'airbnb') {
    const fresh = (n) => next[n] && !ch.nights[n];
    for (const run of ranges(Object.keys(next).filter(fresh))) {
      const nights = nightsBetween(run.start, run.end);
      if (nights.some((n) => next[n].kind === 'own')) for (const n of nights) if (next[n].kind === 'echo') next[n].kind = 'own';
    }
  }
  ch.nights = next;
  for (const n of Object.keys(ch.released)) if (!next[n]) delete ch.released[n];
  for (const n of Object.keys(ch.dismissed)) if (!next[n]) delete ch.dismissed[n];
  for (const n of Object.keys(ch.unsure)) if (!next[n]) delete ch.unsure[n]; // gelezen en nog vrij: niets gemist
  ch.lastOk = now;
  ch.lastErr = null;
  return { ok: true };
}

function importFailed(state, channelId, message, now) {
  const ch = channelOf(state, channelId);
  ch.lastTry = now;
  ch.lastErr = message;
}

/**
 * Het antwoord van de verhuurder over nachten die een platform dicht noemt:
 *   guest   er slaapt een gast
 *   closed  zelf met de hand gesloten (vraag bij het begin)
 *   gone    de gast is geannuleerd, wat overblijft is onze eigen blokkade
 * Bij "gone" blijft de nacht een echo. Vragen wij het platform hem te openen en blijft hij dicht, dan is het dus toch
 * weer een gast. Zo verdwijnt een volgende gast nooit achter een oud antwoord.
 */
function mark(state, channelId, nights, as, now) {
  const ch = channelOf(state, channelId);
  const kind = { guest: 'own', closed: 'hand', gone: 'echo' }[as];
  if (!kind) throw new Error('Unknown answer');
  for (const n of nights) {
    if (!ch.nights[n]) continue;
    ch.nights[n].kind = kind;
    if (as === 'gone') { ch.dismissed[n] = now; if (!ch.served[n]) ch.released[n] = now; } else { delete ch.dismissed[n]; delete ch.released[n]; }
  }
}

/** Nachten waarover we de verhuurder nog iets moeten vragen, of die hij heeft weggeklikt: [{channelId, start, end}] */
function open(state, what) {
  const pick = (ch, n) => (what === 'ask' ? ch.nights[n].kind === 'ask' : ch.dismissed[n]);
  return state.channels.flatMap((ch) => ranges(Object.keys(ch.nights).filter((n) => pick(ch, n))).map((r) => ({ channelId: ch.id, ...r })));
}

/** Alle echte bezettingen, zonder echo's: [{night, listingId, source, channelId}] */
function claims(state, now) {
  const today = firstNight(state, now);
  const out = [];
  for (const ch of state.channels) {
    for (const [night, v] of Object.entries(ch.nights)) {
      if (night >= today && BUSY.includes(v.kind)) out.push({ night, listingId: ch.listingId, channelId: ch.id, source: ch.platform, guest: v.guest, ask: v.kind === 'ask', since: v.since });
    }
  }
  for (const m of state.manual) {
    for (const night of nightsBetween(m.start, m.end)) if (night >= today) out.push({ night, listingId: m.listingId, manualId: m.id, source: 'you', guest: false, since: m.since || 0 });
  }
  return out;
}

/** De nachten die dit platform dicht moet zetten. Zijn eigen boekingen sturen we niet terug. */
function blockedFor(state, channelId, now) {
  const ch = channelOf(state, channelId);
  const set = new Set();
  for (const c of claims(state, now)) if (c.channelId !== ch.id && overlaps(state, c.listingId, ch.listingId)) set.add(c.night);
  return [...set].sort();
}

/**
 * De agenda die het platform ophaalt. Lees dat platform altijd eerst zelf (applyImport): een gast die in de
 * tussentijd boekte is daarna niet meer te onderscheiden van onze eigen blokkade.
 * `byPlatform` is false als een mens de link in de browser opent. */
function serveFeed(state, channelId, now, byPlatform = true) {
  const ch = channelOf(state, channelId);
  const nights = blockedFor(state, channelId, now);
  if (byPlatform) {
    const next = Object.fromEntries(nights.map((n) => [n, 1]));
    for (const n of Object.keys(ch.served)) if (!next[n] && ch.nights[n]?.kind === 'echo' && !ch.released[n]) ch.released[n] = now;
    for (const n of nights) {
      const names = ch.platform !== 'airbnb'; // alleen Airbnb zegt erbij of het een gast is
      // Net vrijgegeven, nooit vrij gezien, en nu weer dicht: er kan een gast tussen zijn geglipt. Kies veilig.
      if (names && ch.released[n] && ch.nights[n]?.kind === 'echo') ch.nights[n].kind = 'own';
      // Voor het eerst dicht, maar we konden dit platform zojuist niet lezen: een nieuwe gast is dan niet uit te sluiten.
      if (names && !ch.served[n] && !ch.nights[n] && !(ch.lastOk && now - ch.lastOk <= FRESH)) ch.unsure[n] = 1;
      delete ch.released[n];
    }
    for (const n of Object.keys(ch.unsure)) if (!next[n]) delete ch.unsure[n];
    ch.served = next;
    ch.lastFetch = now;
  }
  return buildIcs(nights, `${listingOf(state, ch.listingId)?.name || ''} (${state.name})`, now);
}

/** Groepeert losse nachten tot reeksen: [{start, end}] met end = dag van vertrek. */
function ranges(nights) {
  const out = [];
  for (const n of [...new Set(nights)].sort()) {
    const last = out[out.length - 1];
    if (last && last.end === n) last.end = addDays(n, 1);
    else out.push({ start: n, end: addDays(n, 1) });
  }
  return out;
}

/** Nachten waarop twee advertenties met een gedeelde ruimte allebei bezet zijn. */
function conflicts(state, now) {
  const all = claims(state, now);
  const byNight = {};
  for (const c of all) (byNight[c.night] ||= []).push(c);
  const pairs = {};
  for (const [night, list] of Object.entries(byNight)) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const [a, b] = [list[i], list[j]];
      if (a.ask || b.ask || (a.manualId && b.manualId) || !overlaps(state, a.listingId, b.listingId)) continue;
      const key = [a.channelId || a.manualId, b.channelId || b.manualId].join('|');
      (pairs[key] ||= { a, b, nights: [], certain: false }).nights.push(night);
      if (a.guest && b.guest) pairs[key].certain = true;
    }
  }
  return Object.values(pairs).flatMap((p) => ranges(p.nights).map((r) => ({ ...r, a: p.a, b: p.b, certain: p.certain })));
}

function alerts(state, now) {
  const out = [];
  const label = (c) => `${listingOf(state, c.listingId)?.name} (${c.source})`;
  for (const c of conflicts(state, now)) {
    out.push({ level: 'red', type: 'conflict', text: `${c.certain ? 'Double booking' : 'Possible double booking'}, ${c.start} to ${c.end}: ${label(c.a)} and ${label(c.b)}.` });
  }
  for (const ch of state.channels) {
    const who = `${listingOf(state, ch.listingId)?.name} on ${ch.platform}`;
    const ask = Object.values(ch.nights).filter((v) => v.kind === 'ask').length;
    if (ask) out.push({ level: 'orange', type: 'ask', channelId: ch.id, text: `${who} already had ${ask} closed night${ask > 1 ? 's' : ''} when you connected it. Tell us which are guests. Until then we keep everything that clashes closed, and we cannot check them for double bookings.` });
    if (ch.emptySince) out.push({ level: 'orange', type: 'empty', channelId: ch.id, text: `${who} suddenly sent an empty calendar. We keep the old bookings until we are sure.` });
    if (ch.lastErr && (!ch.lastOk || now - ch.lastOk > IMPORT_LATE)) out.push({ level: 'red', type: 'import', channelId: ch.id, text: `We cannot read ${who}: ${ch.lastErr} The last known bookings stay blocked.` });
    else if (ch.lastOk && now - ch.lastOk > IMPORT_LATE) out.push({ level: 'red', type: 'import', channelId: ch.id, text: `${who} has not been checked since ${new Date(ch.lastOk).toISOString().slice(0, 16).replace('T', ' ')} UTC.` });
    if (ch.lastFetch && now - ch.lastFetch > FETCH_LATE) out.push({ level: 'red', type: 'fetch', channelId: ch.id, text: `${who} stopped collecting our calendar. New bookings elsewhere will not block it.` });
    if (!ch.lastFetch) out.push({ level: 'orange', type: 'never', channelId: ch.id, text: `${who} has not collected our calendar yet. Paste our link there.` });
  }
  return out;
}

/** Voor het scherm: per advertentie per nacht 'free', 'booked', 'blocked' of 'conflict'. */
function grid(state, now, days = 42) {
  const today = localDate(now, state.tz);
  const all = claims(state, now);
  const clash = new Set();
  for (const c of conflicts(state, now)) for (const n of nightsBetween(c.start, c.end)) { clash.add(c.a.listingId + n); clash.add(c.b.listingId + n); }
  const nights = Array.from({ length: days }, (_, i) => addDays(today, i));
  return {
    nights,
    rows: state.listings.map((l) => ({
      id: l.id, name: l.name,
      cells: nights.map((n) => {
        const own = all.find((c) => c.night === n && c.listingId === l.id);
        const other = own || all.find((c) => c.night === n && overlaps(state, c.listingId, l.id));
        if (clash.has(l.id + n)) return { s: 'conflict', by: own?.source };
        if (own) return { s: 'booked', by: own.source };
        return other ? { s: 'blocked', by: listingOf(state, other.listingId).name } : { s: 'free' };
      }),
    })),
  };
}

return { RELEASE_WAIT, IMPORT_LATE, FETCH_LATE, FRESH, EMPTY_WAIT, createState, newChannel, overlaps, applyImport, importFailed, mark, open, claims, blockedFor, serveFeed, ranges, conflicts, alerts, grid };
})();
const S = (() => {
const { nightsBetween, parseIcs } = I;
const { ranges } = E;
// Nagebootste platforms, voor de test en voor de proef op de pagina. Dit is NIET het echte gedrag van
// Airbnb of Booking.com, maar het lastige deel zit erin: ze sturen onze eigen blokkades aan ons terug.



const compact = (d) => d.replaceAll('-', '');

function createPlatform(kind) {
  return { kind, bookings: [], blocks: [], nextId: 1 };
}

function platformBusy(p) {
  return new Set([...p.blocks, ...p.bookings.flatMap((b) => nightsBetween(b.start, b.end))]);
}

/** Een gast probeert te boeken. Geeft null als het platform de nachten al dicht heeft. */
function book(p, start, end) {
  const busy = platformBusy(p);
  if (nightsBetween(start, end).some((n) => busy.has(n))) return null;
  const b = { id: p.nextId++, start, end };
  p.bookings.push(b);
  return b;
}

function cancel(p, id) {
  p.bookings = p.bookings.filter((b) => b.id !== id);
}

/** Het platform haalt onze agenda op. */
function pull(p, ics) {
  p.blocks = parseIcs(ics).events.flatMap((e) => nightsBetween(e.start, e.end));
}

/** De agenda die het platform zelf uitgeeft, met onze blokkades er weer in. */
function exportIcs(p) {
  const own = new Set(p.bookings.flatMap((b) => nightsBetween(b.start, b.end)));
  const ev = (uid, r, summary) => ['BEGIN:VEVENT', `UID:${uid}@sim`, `DTSTART;VALUE=DATE:${compact(r.start)}`, `DTEND;VALUE=DATE:${compact(r.end)}`, `SUMMARY:${summary}`, 'END:VEVENT'];
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//sim//EN'];
  if (p.kind === 'airbnb') {
    for (const b of p.bookings) lines.push(...ev('r' + b.id, b, 'Reserved'));
    for (const r of ranges(p.blocks.filter((n) => !own.has(n)))) lines.push(...ev('b' + r.start, r, 'Airbnb (Not available)'));
  } else {
    for (const r of ranges([...own, ...p.blocks])) lines.push(...ev(r.start + r.end, r, 'CLOSED - Not available'));
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

return { createPlatform, platformBusy, book, cancel, pull, exportIcs };
})();
const { addDays } = I;
// De proef op de pagina: de echte rekenkern met nagebootste platforms, helemaal in de browser.




const PLATFORMS = { airbnb: 'Airbnb', booking: 'Booking.com' };
const LISTINGS = [
  { id: 'house', name: 'Whole house', spaces: ['1', '2', '3'] },
  { id: 'r1', name: 'Room 1', spaces: ['1'] },
  { id: 'r2', name: 'Room 2', spaces: ['2'] },
  { id: 'r3', name: 'Room 3', spaces: ['3'] },
];
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

function mount(root) {
  let state; let sims; let now; let waiting; let first;
  const nights = () => Array.from({ length: 7 }, (_, i) => addDays(first, i));
  const status = el('p', { className: 'hd-status' });
  status.setAttribute('role', 'status');
  const table = el('table', { className: 'hd-grid' });
  const wait = el('button', { type: 'button', className: 'hd-btn hd-main', textContent: 'Let a few hours pass' });
  const again = el('button', { type: 'button', className: 'hd-btn', textContent: 'Start again' });

  function reset() {
    now = Date.now();
    first = addDays(new Date(now).toISOString().slice(0, 10), 7);
    const channels = LISTINGS.flatMap((l) => Object.keys(PLATFORMS).map((platform) => ({ id: `${l.id}-${platform}`, listingId: l.id, platform })));
    state = E.createState({ tz: 'UTC', emptyWait: 0, spaces: ['1', '2', '3'].map((id) => ({ id, name: 'Room ' + id })), listings: LISTINGS, channels });
    sims = Object.fromEntries(channels.map((c) => [c.id, S.createPlatform(c.platform)]));
    waiting = false;
    sync();
    S.book(sims['r1-booking'], nights()[1], nights()[2]);
    sync();
    status.textContent = 'Room 1 is booked on Booking.com. So the whole house is closed that night, and rooms 2 and 3 stay open. Now you: click any open night to book it.';
    draw();
  }
  const read = (id) => E.applyImport(state, id, S.exportIcs(sims[id]), now);
  function sync() {
    for (let round = 0; round < 3; round++) {
      now += 60000; // de klok loopt hier langzaam, anders zijn de nachten op het scherm na wat klikken voorbij
      Object.keys(sims).forEach(read);
      for (const id of Object.keys(sims)) { read(id); S.pull(sims[id], E.serveFeed(state, id, now)); }
    }
  }
  const label = (id) => { const [l, p] = id.split('-'); return `${LISTINGS.find((x) => x.id === l).name} on ${PLATFORMS[p]}`; };
  const pretty = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

  function cell(id, n) {
    const p = sims[id];
    const mine = p.bookings.find((b) => b.start === n);
    const clash = E.conflicts(state, now).some((c) => c.start <= n && n < c.end && [c.a.channelId, c.b.channelId].includes(id));
    const s = mine ? (clash ? 'clash' : 'booked') : S.platformBusy(p).has(n) ? 'closed' : 'open';
    const b = el('button', { type: 'button', className: 'hd-cell is-' + s });
    b.dataset.id = id; b.dataset.n = n;
    b.append(el('span', { textContent: { booked: 'Booked', clash: 'Double', closed: 'Closed', open: '' }[s] }));
    b.setAttribute('aria-label', `${label(id)}, ${pretty(n)}: ${{ booked: 'booked, click to cancel', clash: 'double booking, click to cancel', closed: 'closed', open: 'open, click to book' }[s]}`);
    if (s === 'closed') b.setAttribute('aria-disabled', 'true');
    return el('td', {}, b);
  }
  function draw() {
    const active = document.activeElement?.closest?.('.hd-cell')?.dataset;
    const days = nights();
    const corner = el('td', {});
    const head = el('tr', {}, corner, ...days.map((d) => { const [w, num] = pretty(d).replace(',', '').split(' '); const th = el('th', { scope: 'col' }, el('span', { textContent: w }), el('b', { textContent: num })); return th; }));
    const rows = LISTINGS.flatMap((l) => Object.keys(PLATFORMS).map((p, i) => {
      const th = el('th', { scope: 'row' }, el('b', { textContent: l.name }), el('span', { textContent: PLATFORMS[p] }));
      return el('tr', { className: i ? '' : 'hd-first' }, th, ...days.map((n) => cell(`${l.id}-${p}`, n)));
    }));
    table.replaceChildren(el('thead', {}, head), el('tbody', {}, ...rows));
    wait.disabled = !waiting;
    if (active) table.querySelector(`[data-id="${active.id}"][data-n="${active.n}"]`)?.focus();
  }
  table.addEventListener('click', (e) => {
    const b = e.target.closest('.hd-cell');
    if (!b) return;
    const { id, n } = b.dataset;
    const p = sims[id];
    const mine = p.bookings.find((x) => x.start === n);
    if (mine) { S.cancel(p, mine.id); waiting = true; status.textContent = `The guest cancelled ${label(id)}, ${pretty(n)}. The other platforms do not know yet.`; }
    else if (S.book(p, n, addDays(n, 1))) { waiting = true; status.textContent = `Booked: ${label(id)}, ${pretty(n)}. The other platforms do not know yet. You can still book the same night elsewhere, just like in real life.`; }
    else { status.textContent = `${label(id)} is closed on ${pretty(n)}, so a guest cannot book it.`; return; }
    draw();
  });
  wait.addEventListener('click', () => {
    sync();
    // Een opgeloste dubbele boeking: in de demo weten we zelf welke gast weg is, in het echt klikt de verhuurder dat aan.
    for (let i = 0; i < 3; i++) {
      for (const c of E.conflicts(state, now)) for (let n = c.start; n < c.end; n = addDays(n, 1)) for (const x of [c.a, c.b]) {
        if (!sims[x.channelId].bookings.some((b) => b.start === n)) E.mark(state, x.channelId, [n], 'gone', now);
      }
      sync();
    }
    waiting = false;
    const c = E.conflicts(state, now);
    status.textContent = c.length
      ? `Warning: double booking on ${pretty(c[0].start)}, ${label(c[0].a.channelId)} and ${label(c[0].b.channelId)}. Both guests booked before the platforms had picked up the change. Cancel one of them.`
      : Object.values(sims).some((p) => p.bookings.length) ? 'Every platform has picked up the change. Only what really clashes is closed.' : 'Everything is open again.';
    draw();
    wait.disabled = true;
    again.focus({ preventScroll: true });
  });
  again.addEventListener('click', reset);
  root.replaceChildren(status, table, el('div', { className: 'hd-actions' }, wait, again), el('p', { className: 'hd-note', textContent: 'Simulated platforms, real calculation. Real platforms check calendar links by themselves every few hours. After you cancel one of two clashing bookings, the demo clears the other calendar for you. In the real tool you tick which guest is gone.' }));
  reset();
}
const root = document.getElementById('hr-demo');
if (root) mount(root);
