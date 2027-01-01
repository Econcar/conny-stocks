// Enhetstester för inflationshistoriken (functions/api/inflation.js och shared/inflation.js), med låtsade källor.
// Körs med:  node --test test/
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { onRequest, jsonStatSeries } from '../functions/api/inflation.js';
const { inflationSeries, inflationByYear } = createRequire(import.meta.url)('../shared/inflation.js');

const real = { fetch: globalThis.fetch, caches: globalThis.caches, now: Date.now };
after(() => { globalThis.fetch = real.fetch; globalThis.caches = real.caches; Date.now = real.now; });

let down, calls, now, seValue;
beforeEach(() => {
  const store = new Map();
  down = []; calls = 0; now = real.now(); seValue = 1.9;
  Date.now = () => now;
  globalThis.caches = { default: { match: async k => store.has(k) ? new Response(store.get(k)) : undefined, put: async (k, r) => { store.set(k, await r.text()); } } };
  globalThis.fetch = async url => {
    calls++;
    const who = /scb\.se/.test(url) ? 'se' : /eurostat/.test(url) ? 'eu' : 'us';
    if (down.includes(who)) return new Response('nej', { status: 503 });
    return new Response(JSON.stringify({
      se: { size: [1, 3], dimension: { ContentsCode: {}, Tid: { category: { index: { '2026M09': 0, '2026M10': 1, '2026M11': 2 } } } }, value: [null, 1.1, seValue] },
      eu: { size: [1, 3], dimension: { geo: {}, time: { category: { index: { '2026-09': 0, '2026-10': 1, '2026-11': 2 } } } }, value: { 1: 4, 2: 3.7 } },
      us: { observations: [{ date: '2026-09-01', value: '3.71725' }, { date: '2026-10-01', value: '.' }, { date: '2026-11-01', value: '3.73251' }] }
    }[who]));
  };
});
const get = async () => { const r = await onRequest({ env: { FRED_API_KEY: 'x' } }); return { ...await r.json(), status: r.status, cache: r.headers.get('cache-control') }; };

test('alla tre källor tolkas till månadsserier utan tomma månader', async () => {
  assert.deepEqual(await get(), { se: [['2026-10', 1.1], ['2026-11', 1.9]], eu: [['2026-10', 4], ['2026-11', 3.7]], us: [['2026-09', 3.72], ['2026-11', 3.73]], status: 200, cache: 'public, max-age=3600' });
  await get();
  assert.equal(calls, 3, 'ett helt svar ska återanvändas');
});

test('en källa som nekar ger senast kända serie och nytt försök nästa gång', async () => {
  await get();
  now += 7 * 3600000; down = ['se']; seValue = 2.5;
  const a = await get();
  assert.deepEqual([a.se[1], a.cache], [['2026-11', 1.9], 'no-store']);
  down = [];
  assert.deepEqual((await get()).se[1], ['2026-11', 2.5]);
});

test('utan sparade värden blir bara den saknade regionen tom, och inget alls ger fel', async () => {
  down = ['eu'];
  const a = await get();
  assert.ok(a.eu === null && a.se && a.us && a.status === 200);
  globalThis.caches = undefined; down = ['se', 'eu', 'us'];
  assert.equal((await get()).status, 502);
});

test('ett svar med flera serier avvisas i stället för att blandas ihop', () => {
  assert.throws(() => jsonStatSeries({ size: [2, 1], dimension: { geo: {}, time: { category: { index: { '2026-11': 0 } } } }, value: [1, 2] }), /fler än en serie/);
});

const year = (y, v, n = 12) => Array.from({ length: n }, (_, i) => [y + '-' + String(i + 1).padStart(2, '0'), v]);
test('perioden räknas från senaste månaden och luckor blir null', () => {
  const r = inflationSeries({ se: year(2024, 2), us: [['2025-02', 3]] }, 1);
  assert.deepEqual([r.months[0], r.months.at(-1), r.months.length], ['2024-02', '2025-02', 13]);
  assert.deepEqual(r.values.map(v => v.at(-1)), [null, null, 3]);
  assert.deepEqual(inflationSeries(null, 10).months, []);
});

test('årssnitt: pågående år märks, halva startår visas inte', () => {
  const r = inflationByYear({ se: [...year(2024, 5, 4), ...year(2025, 2), ...year(2026, 1, 11)], us: year(2025, 3, 11) });
  assert.deepEqual(r, [{ year: '2026', avg: [1, null, null], partial: true }, { year: '2025', avg: [2, null, 3], partial: false }]);
});
