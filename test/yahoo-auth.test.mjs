// Enhetstester för cookie + crumb till Yahoo (functions/lib/yahoo-auth.js), med låtsad Yahoo och
// låtsad Cloudflare-cache. Bakgrund: när Yahoo strypte en av Cloudflares maskiner sparades svaret
// "Too Many Requests" som crumb, och alla nyckeltal från den maskinen blev 401 "Invalid Crumb".
// Körs med:  node --test test/
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert';

const realFetch = globalThis.fetch, realCaches = globalThis.caches;
after(() => { globalThis.fetch = realFetch; globalThis.caches = realCaches; });

let n = 0;
const machine = async () => (await import('../functions/lib/yahoo-auth.js?maskin=' + ++n)).yahooFetch; // egen isolat = eget minne
const DATA = 'https://query2.finance.yahoo.com/v10/finance/quoteSummary/AZN.ST?modules=price';

let yahoo, calls, shared;
beforeEach(() => {
  calls = [];
  shared = new Map();
  yahoo = { cookie: 'A3=1', crumbs: { query1: [200, 'abc.DEF/123'], query2: [200, 'abc.DEF/123'] }, valid: { 'abc.DEF/123': 'A3=1' }, data: [200, '{"ok":1}'] };
  globalThis.caches = { default: { match: async k => shared.has(k) ? new Response(shared.get(k)) : undefined, put: async (k, r) => { shared.set(k, await r.text()); } } };
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url), cookie = (init.headers || {}).Cookie;
    if (u.host === 'fc.yahoo.com') { calls.push('cookie'); return new Response('', { status: 404, headers: yahoo.cookie ? { 'set-cookie': yahoo.cookie + '; Path=/; Secure' } : {} }); }
    if (u.pathname === '/v1/test/getcrumb') { const h = u.host.split('.')[0]; calls.push('crumb ' + h); const [status, text] = yahoo.crumbs[h]; return new Response(text, { status }); }
    const crumb = u.searchParams.get('crumb');
    calls.push('data ' + crumb);
    if (!crumb || yahoo.valid[crumb] !== cookie) return new Response('{"finance":{"error":{"description":"Invalid Crumb"}}}', { status: 401 });
    return new Response(yahoo.data[1], { status: yahoo.data[0] });
  };
});
const throttle = () => { yahoo.crumbs = { query1: [429, 'Too Many Requests\r\n'], query2: [429, 'Too Many Requests\r\n'] }; };

test('hämtar ett par, återanvänder det och skickar med metod, headers och övriga parametrar', async () => {
  const yahooFetch = await machine();
  const a = await yahooFetch(DATA, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.deepEqual([a.via, await a.res.text()], ['new', '{"ok":1}']);
  assert.equal((await yahooFetch(DATA)).via, 'own');
  assert.deepEqual(calls, ['cookie', 'crumb query1', 'data abc.DEF/123', 'data abc.DEF/123']);
});

test('ett felmeddelande används aldrig som crumb – query2 provas i stället', async () => {
  for (const bad of [[429, 'Too Many Requests\r\n'], [200, 'Too Many Requests'], [401, '{"finance":{"error":{}}}'], [200, '<html>'], [200, '']]) {
    calls = []; shared.clear(); yahoo.crumbs.query1 = bad;
    const { via } = await (await machine())(DATA);
    assert.equal(via, 'new');
    assert.deepEqual(calls, ['cookie', 'crumb query1', 'crumb query2', 'data abc.DEF/123'], JSON.stringify(bad));
  }
});

test('en strypt maskin lånar paret som en annan maskin i datacentret hämtat', async () => {
  await (await machine())(DATA);
  throttle(); calls = [];
  const strypt = await machine();
  assert.equal((await strypt(DATA)).via, 'shared');
  assert.equal((await strypt(DATA)).via, 'own');
  assert.deepEqual(calls, ['data abc.DEF/123', 'data abc.DEF/123'], 'Yahoo ska inte tillfrågas om en ny crumb');
});

test('strypt utan något att låna: felet säger varför, och nästa anrop efteråt fungerar', async () => {
  const yahooFetch = await machine();
  const { crumbs } = yahoo;
  throttle();
  await assert.rejects(yahooFetch(DATA), /Yahoo gav ingen crumb \(query1 429, query2 429\)/);
  assert.equal(shared.size, 0, 'inget trasigt får delas');
  yahoo.crumbs = crumbs;
  assert.equal((await yahooFetch(DATA)).via, 'new');
  yahoo.cookie = ''; shared.clear();
  await assert.rejects((await machine())(DATA), /gav ingen cookie/);
});

test('strypt, men en annan maskin hinner dela sitt par medan den väntar', async () => {
  await (await machine())(DATA);
  const [entry] = shared;
  shared.clear(); throttle(); calls = [];
  setTimeout(() => shared.set(...entry), 100);
  assert.equal((await (await machine())(DATA)).via, 'shared');
  assert.deepEqual(calls, ['cookie', 'crumb query1', 'crumb query2', 'data abc.DEF/123']);
});

test('när paret slutar gälla hämtas ett nytt, som delas vidare', async () => {
  const a = await machine(), b = await machine();
  await a(DATA); await b(DATA);
  Object.assign(yahoo, { cookie: 'A3=2', valid: { 'ny.Crumb': 'A3=2' }, crumbs: { query1: [200, 'ny.Crumb'], query2: [200, 'ny.Crumb'] } });
  calls = [];
  assert.equal((await a(DATA)).via, 'new');
  assert.deepEqual(calls, ['data abc.DEF/123', 'cookie', 'crumb query1', 'data ny.Crumb'], 'samma gamla par ska inte provas två gånger');
  assert.equal((await b(DATA)).via, 'shared');
});

test('utan Cloudflares cache, eller om den strular, fungerar det ändå', async () => {
  for (const c of [undefined, {}, { default: { match: async () => { throw new Error('x'); }, put: async () => { throw new Error('x'); } } }]) {
    globalThis.caches = c;
    assert.equal((await (await machine())(DATA)).via, 'new');
  }
});

test('/api/quote: fel från Yahoo får inte mellanlagras, riktiga svar får det', async () => {
  const { onRequest } = await import('../functions/api/quote.js');
  const call = () => onRequest({ request: new Request('https://x/api/quote?symbol=AZN.ST') });
  throttle();
  let r = await call();
  assert.deepEqual([r.status, r.headers.get('cache-control')], [503, 'no-store']);
  assert.match((await r.json()).error, /Yahoo gav ingen crumb/);
  yahoo.crumbs.query2 = [200, 'abc.DEF/123'];
  r = await call();
  assert.deepEqual([r.status, r.headers.get('cache-control'), r.headers.get('x-yahoo-auth')], [200, 'public, max-age=300', 'new']);
  yahoo.data = [429, 'Too Many Requests'];
  r = await call();
  assert.deepEqual([r.status, r.headers.get('cache-control')], [429, 'no-store']);
});

test('/api/screener och /api/earnings går samma väg', async () => {
  const screener = (await import('../functions/api/screener.js')).onRequest, earnings = (await import('../functions/api/earnings.js')).onRequest;
  const get = (fn, q) => fn({ request: new Request('https://x/?' + q) });
  yahoo.data = [200, JSON.stringify({ finance: { result: [{ total: 1, quotes: [{ symbol: 'A.ST', exchange: 'STO', longName: 'A' }] }] },
    quoteResponse: { result: [{ symbol: 'A.ST', earningsTimestamp: 1800000000 }] }, spark: { result: [{ symbol: 'A.ST', response: [{ timestamp: [1800000000], indicators: { quote: [{ close: [5] }] } }] }] } })];
  assert.equal((await (await get(screener, 'region=se&tradable=1')).json()).finance.result[0].quotes[0].symbol, 'A.ST');
  assert.equal((await (await get(earnings, 'symbols=A.ST')).json()).rows[0].ticker, 'A.ST');
  assert.equal((await (await get(earnings, 'prices=A.ST')).json()).series['A.ST'][0][1], 5);
  assert.equal((await get(earnings, 'from=2026-12-08&to=2026-12-09')).status, 200);
  throttle(); shared.clear(); yahoo.valid = {};
  const r = await get(screener, 'region=se&tradable=1');
  assert.deepEqual([r.status, r.headers.get('cache-control')], [503, 'no-store']);
});
