// Finansinspektionens öppna register, för rapportradarn (lib/radar.js):
//   insynsregistret     – affärer av personer i ledande ställning (CSV-export)
//   blankningsregistret – korta nettopositioner (ODS-filer)
// Appens egen proxy (functions/api/insider-se.js) slår upp ett bolag i taget. Motorn läser i
// stället hela registret och delar upp det per bolag, så antalet anrop inte växer med bolagen.

const zlib = require('zlib');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const INSIDER_URL = 'https://marknadssok.fi.se/publiceringsklient/sv-SE/Search/Search';
const SHORT_URL = 'https://www.fi.se/sv/vara-register/fis-marknadsregister/blankning/register/';
const DAY = 86400000;

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (iso, n) => isoDay(Date.parse(iso) + n * DAY);

// FI bryter anslutningen i ungefär vart tionde anrop (uppmätt 2026-12-25), och efter flytten av blankningsregistret
// svarar vartannat anrop 404 på filer som finns (2026-12-30). Därför görs anropet om vid alla fel. Ibland svarar FI
// inte alls, och då väntar fetch i fem minuter om den får: vanliga svar tar 1–4 sekunder. Svaret läses här,
// eftersom avbrottet även kan komma mitt i filen.
const ATTEMPTS = 10;
const TIMEOUT_MS = 30000;

async function fetchBuffer(url, label, waitMs = 500, timeoutMs = TIMEOUT_MS) {
  for (let attempt = 1; ; attempt++) {
    let error;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      error = new Error(`${label} HTTP ${res.status}`);
    } catch (err) {
      error = new Error(`${label}: ${(err.cause && err.cause.message) || err.message}`);
    }
    if (attempt === ATTEMPTS) throw error;
    await new Promise((r) => setTimeout(r, attempt * waitMs));
  }
}

// Bolagsnamn utan bolagsform och skiljetecken, för jämförelse mellan registren.
function normName(s) {
  return String(s || '').toLowerCase()
    .replace(/[.,()\[\]]/g, ' ')
    .replace(/(^|\s)(ab|aktiebolag|aktiebolaget|publ|oyj|abp|asa|a\/s|plc|ltd|inc|corp|corporation)(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

const toNumber = (s) => {
  const t = String(s == null ? '' : s).replace(/\s/g, '').replace(',', '.');
  return t !== '' && Number.isFinite(Number(t)) ? Number(t) : null;
};

// ── Insynsregistret ─────────────────────────────────────────────────────────
// Exporten ger högst 1 000 rader (de nyaste) utan att säga att resten saknas.
const INSIDER_CAP = 1000;

function splitCsvLine(line) {
  const out = [];
  let cur = '', quoted = false;
  for (const ch of line) {
    if (ch === '"') { quoted = !quoted; continue; }
    if (ch === ';' && !quoted) { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

// CSV-texten → { count, trades }. count = alla rader i svaret (för taket), trades = affärerna vi räknar:
// köp och sälj av aktier som gäller nu. "Reviderad" är en ersatt anmälan (rättelsen har en egen rad)
// och "Makulerad" är återtagen. Köp inom aktieprogram säger inget om vad personen tror om bolaget.
function parseInsiderCsv(text) {
  const lines = [];
  for (const l of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!l.trim()) continue;
    // Fritextfältet kan ha radbrytningar: en ny post börjar alltid med publiceringstiden.
    if (!lines.length || /^"?\d{4}-\d\d-\d\d \d\d:/.test(l)) lines.push(l); else lines[lines.length - 1] += ' ' + l;
  }
  if (!lines.length) throw new Error('insynsregistret: tomt svar');
  const head = splitCsvLine(lines[0]);
  const col = {};
  for (const [key, name] of Object.entries({
    issuer: 'Emittent', lei: 'LEI-kod', person: 'Person i ledande ställning', program: 'Är kopplad till aktieprogram',
    kind: 'Karaktär', type: 'Instrumenttyp', isin: 'ISIN', date: 'Transaktionsdatum', volume: 'Volym', unit: 'Volymsenhet',
    price: 'Pris', currency: 'Valuta', venue: 'Handelsplats', status: 'Status'
  })) {
    col[key] = head.indexOf(name);
    if (col[key] < 0) throw new Error(`insynsregistret: kolumnen "${name}" saknas – har FI ändrat formatet?`);
  }
  const trades = [];
  for (const l of lines.slice(1)) {
    const f = splitCsvLine(l);
    const v = (k) => f[col[k]] || '';
    if (v('status') !== 'Aktuell' || v('type') !== 'Aktie' || v('unit') !== 'Antal' || v('program') === 'Ja') continue;
    const sign = v('kind') === 'Förvärv' ? 1 : v('kind') === 'Avyttring' ? -1 : 0;
    const volume = toNumber(v('volume')), price = toNumber(v('price'));
    if (!sign || !volume || !price) continue;
    trades.push({
      issuer: v('issuer'), key: normName(v('issuer')), lei: v('lei'), person: v('person'), isin: v('isin').toUpperCase(), date: v('date').slice(0, 10),
      sign, amount: volume * price, currency: v('currency') || 'SEK', offMarket: /^utanför handelsplats$/i.test(v('venue'))
    });
  }
  return { count: lines.length - 1, trades };
}

async function fetchInsiderPeriod(from, to) {
  const buf = await fetchBuffer(`${INSIDER_URL}?SearchFunctionType=Insyn&Publiceringsdatum.From=${from}&Publiceringsdatum.To=${to}&button=export`, 'insynsregistret');
  const { count, trades } = parseInsiderCsv(buf.toString('utf16le'));
  if (count < INSIDER_CAP) return trades;
  // Taket nått: dela perioden. En enda dag går inte att dela – då är det bättre att säga ifrån.
  if (from === to) throw new Error(`insynsregistret: fler än ${INSIDER_CAP} rader ${from}, går inte att hämta fullständigt`);
  const mid = addDays(from, Math.floor((Date.parse(to) - Date.parse(from)) / DAY / 2));
  return [...await fetchInsiderPeriod(from, mid), ...await fetchInsiderPeriod(addDays(mid, 1), to)];
}

// Alla köp och sälj publicerade from–to (ISO-datum, båda med), en vecka per anrop.
async function fetchInsiderTrades(from, to) {
  const out = [];
  for (let a = from; a <= to; a = addDays(a, 7)) {
    const b = addDays(a, 6);
    out.push(...await fetchInsiderPeriod(a, b < to ? b : to));
  }
  return out;
}

// ── Blankningsregistret ─────────────────────────────────────────────────────

// En fil ur en zip (ODS är en zip). Läser innehållsförteckningen sist i filen.
function unzipEntry(buf, name) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('blankningsregistret: svaret är ingen ODS-fil');
  let p = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), local = buf.readUInt32LE(p + 42);
    if (buf.toString('utf8', p + 46, p + 46 + nameLen) === name) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      return method === 0 ? data : zlib.inflateRawSync(data);
    }
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  throw new Error(`blankningsregistret: ${name} saknas i filen`);
}

const unescapeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// Bladets rader som textceller. Tomma upprepade celler skrivs ut (max 20) så att kolumnerna stämmer.
function odsRows(buf) {
  const xml = unzipEntry(buf, 'content.xml').toString('utf8');
  const rows = [];
  for (const r of xml.matchAll(/<table:table-row\b[^>]*?(?:\/>|>([\s\S]*?)<\/table:table-row>)/g)) {
    const cells = [];
    for (const c of (r[1] || '').matchAll(/<table:table-cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:table-cell>)/g)) {
      const rep = /number-columns-repeated="(\d+)"/.exec(c[1]);
      const text = unescapeXml((c[2] || '').replace(/<[^>]+>/g, '')).trim();
      for (let i = Math.min(rep ? Number(rep[1]) : 1, 20); i > 0; i--) cells.push(text);
    }
    rows.push(cells);
  }
  return rows;
}

// Raderna under rubriken. Rubrikerna kontrolleras, så att ett ändrat format ger fel och inte fel siffror.
function tableBelow(rows, headers) {
  const at = rows.findIndex((r) => headers.every((h, i) => (r[i] || '').startsWith(h)));
  if (at < 0) throw new Error(`blankningsregistret: hittar inte rubrikerna ${headers.join(', ')} – har FI ändrat formatet?`);
  return rows.slice(at + 1);
}

// Aktuella och historiska positioner → [{ holder, name, key, isin, pct, date }] (key = normName(name)). "<0,5" = positionen har
// gått under gränsen för offentliggörande och räknas som 0.
function parsePositions(rows) {
  const out = [];
  for (const r of tableBelow(rows, ['Innehavare av positionen', 'Namn på emittent', 'ISIN', 'Position i procent', 'Datum för positionen'])) {
    const pct = /^</.test(r[3] || '') ? 0 : toNumber(r[3]);
    if (!/^\d{4}-\d\d-\d\d$/.test(r[4] || '') || pct == null || /återkallad/i.test(r[5] || '')) continue;
    out.push({ holder: r[0], name: r[1], key: normName(r[1]), isin: r[2].toUpperCase(), pct, date: r[4] });
  }
  return out;
}

// Summan av alla positioner per bolag, även de under 0,5 %. Bara dagens värde finns hos FI.
function parseAggregate(rows) {
  const out = [];
  for (const r of tableBelow(rows, ['Namn på emittent', 'LEI', 'Position i procent'])) {
    const pct = toNumber(r[2]);
    if (r[1] && pct != null) out.push({ name: r[0], key: normName(r[0]), lei: r[1], pct, date: r[3] || null });
  }
  return out;
}

async function fetchOds(file) {
  return odsRows(await fetchBuffer(`${SHORT_URL}${file}/`, `blankningsregistret ${file}`));
}

async function fetchShorts() {
  const [current, history, aggregate] = await Promise.all(['GetAktuellFile', 'GetHistFile', 'GetBlankningsregisterAggregat'].map(fetchOds));
  // De aktuella först: vid samma datum är det den raden som gäller (se shortLevel).
  const positions = [...parsePositions(current).map((p) => ({ ...p, current: true })), ...parsePositions(history)];
  return { positions, aggregate: parseAggregate(aggregate) };
}

// Summan av ett bolags offentliga positioner (minst 0,5 %) den dagen: varje innehavares senaste rad
// till och med `day`. Rader på samma datum: den som ligger först i filen (nyast) gäller.
// Ungefär var tionde historisk position avslutas aldrig med "<0,5" (innehavaren bytte namn eller slutade
// rapportera). Finns den inte bland de aktuella räknas den som avslutad efter sin sista rad, annars
// ligger positioner från 2015 kvar i summan.
function shortLevel(positions, day) {
  const holders = new Map();
  for (const p of positions) {
    const key = p.holder.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    let h = holders.get(key);
    if (!h) holders.set(key, h = { newest: p, current: false, at: null });
    if (p.date > h.newest.date) h.newest = p;
    if (p.current) h.current = true;
    if (p.date <= day && (!h.at || p.date > h.at.date)) h.at = p;
  }
  let sum = 0;
  for (const h of holders.values()) {
    const ended = !h.current && h.at === h.newest && h.at.date < day;
    if (h.at && !ended) sum += h.at.pct;
  }
  return Math.round(sum * 100) / 100;
}

module.exports = {
  fetchInsiderTrades, fetchShorts, shortLevel, normName, addDays,
  fetchBuffer, parseInsiderCsv, odsRows, parsePositions, parseAggregate // för enhetstest
};
