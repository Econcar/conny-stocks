// Historisk inflation i årstakt per månad för Sverige, euroområdet och USA (vyn Makro).
// Svar: { se, eu, us }, där varje serie är [['ÅÅÅÅ-MM', procent], …] i tidsordning eller null.
//   Sverige:     KPIF från SCB (PxWebApi 2)
//   Euroområdet: HIKP från Eurostat
//   USA:         KPI från FRED (kräver FRED_API_KEY, som /api/fred)
// Varje källa hämtas för sig – en som strular slår inte ut de andra. Svaret sparas i datacentret
// (Cache API) i sex timmar. Nekar en källa används dess senast kända serie, högst 30 dagar gammal.
const LAST_KEY = 'https://inflation.internal/last-v1'; // bara en cachenyckel, ingen riktig adress
const FRESH = 6 * 3600000;
const KEYS = ['se', 'eu', 'us'];

const sharedCache = () => (typeof caches !== 'undefined' && caches.default) || null;
async function readLast() {
  try { const hit = sharedCache() && await sharedCache().match(LAST_KEY); return (hit && await hit.json()) || {}; } catch (_) { return {}; }
}
async function writeLast(data) {
  try { if (sharedCache()) await sharedCache().put(LAST_KEY, new Response(JSON.stringify(data), { headers: { 'Cache-Control': 'max-age=2592000' } })); } catch (_) { /* bonus */ }
}

const r2 = v => Math.round(v * 100) / 100;
const clean = points => {
  const out = points.filter(([m, v]) => /^\d{4}-\d{2}$/.test(m) && typeof v === 'number' && isFinite(v)).map(([m, v]) => [m, r2(v)]).sort((a, b) => a[0] < b[0] ? -1 : 1);
  if (!out.length) throw new Error('tom serie');
  return out;
};
// JSON-stat med en enda serie över tid (SCB och Eurostat). value är en lista eller ett objekt per position.
export function jsonStatSeries(j) {
  const time = Object.keys(j.dimension).find(k => /^(tid|time)$/i.test(k));
  const index = j.dimension[time].category.index;
  const codes = Array.isArray(index) ? index.map((c, i) => [c, i]) : Object.entries(index);
  if (j.size.reduce((a, b) => a * b, 1) !== codes.length) throw new Error('fler än en serie i svaret');
  return clean(codes.map(([c, i]) => [c.replace('M', '-'), j.value[i]]));
}

export async function onRequest({ env }) {
  async function getJson(url) {
    const r = await fetch(url, { headers: { 'User-Agent': 'conny-stocks research', 'Accept': 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  const sources = {
    se: async () => jsonStatSeries(await getJson('https://api.scb.se/OV0104/v2beta/api/v2/tables/TAB6590/data?lang=sv&outputFormat=json-stat2' +
      '&valueCodes%5BContentsCode%5D=000007ZM&valueCodes%5BTid%5D=*')),
    eu: async () => jsonStatSeries(await getJson('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr?geo=EA&coicop18=TOTAL&unit=RCH_A&format=JSON')),
    us: async () => {
      const key = env && env.FRED_API_KEY;
      if (!key) throw new Error('FRED_API_KEY saknas');
      const j = await getJson(`https://api.stlouisfed.org/fred/series/observations?series_id=CPIAUCSL&units=pc1&file_type=json&api_key=${encodeURIComponent(key)}`);
      return clean(j.observations.map(o => [o.date.slice(0, 7), parseFloat(o.value)])); // saknad månad är '.'
    }
  };
  // Ett svar med luckor sparas inte i webbläsaren, så att nästa besök försöker igen.
  const reply = (x, whole) => new Response(JSON.stringify(Object.fromEntries(KEYS.map(k => [k, x[k] || null]))), {
    status: KEYS.some(k => x[k]) ? 200 : 502,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': whole ? 'public, max-age=3600' : 'no-store' }
  });

  const last = await readLast();
  if (last.at && Date.now() - last.at < FRESH) return reply(last, true);

  const res = await Promise.allSettled(KEYS.map(k => sources[k]()));
  const whole = res.every(r => r.status === 'fulfilled');
  const now = { at: whole ? Date.now() : 0 }; // 0 = något saknas eller är äldre, hämta igen nästa gång
  KEYS.forEach((k, i) => { now[k] = res[i].status === 'fulfilled' ? res[i].value : last[k] || null; });
  if (res.some(r => r.status === 'fulfilled')) await writeLast(now);
  return reply(now, whole);
}
