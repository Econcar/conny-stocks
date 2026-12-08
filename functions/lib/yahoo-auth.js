// Cookie + crumb till Yahoos skyddade API:er. Delas av /api/quote, /api/screener och /api/earnings.
// (Filen har ingen onRequest, så Cloudflare Pages gör ingen adress av den.)
//
// En crumb gäller bara ihop med cookien den hämtades med. Ibland stryper Yahoo en avsändare, och
// då svarar getcrumb "Too Many Requests" i stället för med en crumb. Proxyerna sparade det svaret
// som om det vore en crumb, så allt från den Cloudflare-maskinen fick 401 "Invalid Crumb" så länge
// strypningen varade (uppmätt 2026-12-07: 14 av 48 anrop). Därför:
//   • svaret kontrolleras innan det används, och query2 provas när query1 nekar
//   • ett par som fungerar delas mellan maskinerna i samma datacenter (Cache API). En strypt maskin
//     kan låna en annans par, och Yahoo får färre frågor om nya.

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const SHARED_KEY = 'https://yahoo-auth.internal/cookie-crumb'; // bara en cachenyckel, ingen riktig adress
const SHARED_MAX_AGE = 6 * 3600; // sekunder – går paret ut tidigare märks det på 401 och ett nytt hämtas
const SHARED_WAIT_MS = 600;

let own = null; // paret som senast fungerade i den här isolaten: { cookie, crumb }

const looksLikeCrumb = t => /^[^\s<>{}"]{5,40}$/.test(t);

async function fetchPair() {
  // fc.yahoo.com svarar 404 men sätter ändå cookien (A3).
  const c = await fetch('https://fc.yahoo.com/', { headers: { 'User-Agent': UA } });
  const list = typeof c.headers.getSetCookie === 'function'
    ? c.headers.getSetCookie()
    : (c.headers.get('set-cookie') ? [c.headers.get('set-cookie')] : []);
  const cookie = list.map(x => x.split(';')[0]).join('; ');
  if (!cookie) throw new Error(`Yahoo gav ingen cookie (fc.yahoo.com ${c.status})`);
  const refused = [];
  for (const host of ['query1', 'query2']) {
    const r = await fetch(`https://${host}.finance.yahoo.com/v1/test/getcrumb`, { headers: { 'User-Agent': UA, Cookie: cookie } });
    const crumb = (await r.text()).trim();
    if (r.ok && looksLikeCrumb(crumb)) return { cookie, crumb };
    refused.push(`${host} ${r.status}`);
  }
  throw new Error(`Yahoo gav ingen crumb (${refused.join(', ')})`);
}

// Delningen är en bonus: finns ingen cache, eller strular den, hämtas ett eget par.
const sharedCache = () => (typeof caches !== 'undefined' && caches.default) || null;
async function readShared() {
  try {
    const hit = sharedCache() && await sharedCache().match(SHARED_KEY);
    const pair = hit ? await hit.json() : null;
    return pair && pair.cookie && pair.crumb ? pair : null;
  } catch (_) { return null; }
}
async function writeShared(pair) {
  try {
    if (sharedCache()) await sharedCache().put(SHARED_KEY, new Response(JSON.stringify(pair),
      { headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${SHARED_MAX_AGE}` } }));
  } catch (_) { /* se ovan */ }
}

// fetch mot Yahoo med cookie och crumb. → { res, via }, via = varifrån paret kom (own | shared | new).
// Kastar med orsaken när Yahoo inte ger något som fungerar. Övriga fel (404, 429 …) ligger i res.
export async function yahooFetch(url, init = {}) {
  const tried = new Set();
  const attempt = async pair => {
    if (!pair || tried.has(pair.crumb)) return null;
    tried.add(pair.crumb);
    const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}crumb=${encodeURIComponent(pair.crumb)}`,
      { ...init, headers: { ...init.headers, 'User-Agent': UA, Cookie: pair.cookie } });
    if (res.status !== 401 && res.status !== 403) { own = pair; return res; }
    if (own === pair) own = null;
    if (res.body) await res.body.cancel();
    return null;
  };
  let res = await attempt(own);
  if (res) return { res, via: 'own' };
  res = await attempt(await readShared());
  if (res) return { res, via: 'shared' };
  let pair;
  try { pair = await fetchPair(); }
  catch (err) {
    // Strypt, och inget att låna ännu. En annan maskin kan hinna dela sitt par under tiden.
    await new Promise(r => setTimeout(r, SHARED_WAIT_MS));
    res = await attempt(await readShared());
    if (res) return { res, via: 'shared' };
    throw err;
  }
  res = await attempt(pair);
  if (!res) throw new Error('Yahoo nekade anropet trots ny crumb');
  await writeShared(pair);
  return { res, via: 'new' };
}
