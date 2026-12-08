// Enhetstester för räntorna (functions/api/rates.js), med låtsade centralbanker och låtsad Cloudflare-cache.
// Bakgrund: Riksbanken nekar täta anrop, och CIO-analysens underlag kom då utan svenska räntor.
// Körs med:  node --test test/
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert';
import { onRequest } from '../functions/api/rates.js';

const real = { fetch: globalThis.fetch, caches: globalThis.caches, now: Date.now };
after(() => { globalThis.fetch = real.fetch; globalThis.caches = real.caches; Date.now = real.now; });

const HOUR = 3600000;
let down, calls, store, now, tbill;
beforeEach(() => {
  down = []; calls = 0; store = new Map(); now = real.now(); tbill = 2.17;
  Date.now = () => now;
  globalThis.caches = { default: { match: async k => store.has(k) ? new Response(store.get(k)) : undefined, put: async (k, r) => { store.set(k, await r.text()); } } };
  const date = new Date(now).toISOString().slice(0, 10), obs = (seriesId, value) => ({ seriesId, value, date });
  globalThis.fetch = async url => {
    calls++;
    const who = /newyorkfed/.test(url) ? 'fed' : /ecb\.europa/.test(url) ? 'ecb' : /ByGroup\/6/.test(url) ? 'växlar' : /ByGroup\/7/.test(url) ? 'obligationer' : 'riksbank';
    if (down.includes(who)) return new Response('Too Many Requests', { status: 429 });
    return new Response(JSON.stringify({
      fed: { refRates: [{ targetRateFrom: 3.75, targetRateTo: 4, percentRate: 3.9, effectiveDate: date }] },
      ecb: { dataSets: [{ series: { x: { observations: { 0: [2.65] } } } }], structure: { dimensions: { observation: [{ id: 'TIME_PERIOD', values: [{ id: '2026-09-16' }] }] } } },
      riksbank: { value: 2, date }, växlar: [obs('SETB1MBENCHC', 2.06), obs('SETB3MBENCH', tbill), obs('SETB6MBENCH', 2.46)], obligationer: [obs('SEGVB2YC', 2.74), obs('SEGVB5YC', 2.8), obs('SEGVB10YC', 2.98)]
    }[who]));
  };
});
const get = async (q = '?se=1') => { const r = await onRequest({ request: new Request('https://x/api/rates' + q) }); return { ...await r.json(), cache: r.headers.get('cache-control') }; };

test('ett helt svar återanvänds i en timme, sedan hämtas nya värden', async () => {
  const a = await get();
  assert.deepEqual([a.fed.high, a.riksbank.rate, a.ecb, Object.keys(a.se).length, a.cache], [4, 2, { rate: 2.65, date: '2026-09-16' }, 6, 'public, max-age=3600']);
  assert.ok(!('at' in a), 'interna fält ska inte skickas ut');
  tbill = 2.3;
  assert.equal((await get()).se.tbill_3m.rate, 2.17);
  assert.equal(calls, 5);
  now += HOUR + 1;
  assert.equal((await get()).se.tbill_3m.rate, 2.3);
});

test('när Riksbanken nekar används senast kända räntor, och nästa anrop försöker igen', async () => {
  await get();
  now += 5 * HOUR; tbill = 2.3; down = ['växlar', 'riksbank'];
  const a = await get();
  assert.deepEqual([a.se.tbill_3m.rate, a.se.gov_10y.rate, a.riksbank.rate], [2.17, 2.98, 2]);
  down = [];
  assert.equal((await get()).se.tbill_3m.rate, 2.3, 'ett svar med äldre delar ska inte räknas som färskt');
});

test('utan något sparat blir luckan en lucka, och webbläsaren sparar den inte', async () => {
  down = ['växlar', 'obligationer', 'ecb'];
  let a = await get();
  assert.deepEqual([a.se, a.ecb, a.riksbank.rate, a.cache], [null, null, 2, 'no-store']);
  for (const c of [undefined, {}, { default: { match: async () => { throw new Error('x'); }, put: async () => { throw new Error('x'); } } }]) {
    globalThis.caches = c; down = [];
    a = await get();
    assert.deepEqual([a.se.tbill_3m.rate, a.cache], [2.17, 'public, max-age=3600']);
  }
});

test('utan ?se=1 hämtas inga svenska marknadsräntor, och sparade blir inte färskare av det', async () => {
  const a = await get('');
  assert.deepEqual([Object.keys(a).sort().join(), calls], ['cache,ecb,fed,riksbank', 3]);
  await get();
  now += HOUR + 1; tbill = 2.3;
  await get('');
  assert.equal((await get()).se.tbill_3m.rate, 2.3);
});
