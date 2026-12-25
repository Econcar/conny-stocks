// Enhetstester för motorns universum-dedup (engine/lib/earnings.js).
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { yfetch, dedupeCompanies, TRADABLE, pastCutoff, isStaleDate } = require('../engine/lib/earnings.js');

const r = (ticker, exchange, name) => ({ ticker, exchange, name });

test('korsnotering av samma bolag sorteras bort, hemmamarknaden vinner', () => {
  const rows = [
    r('NVD.DE', 'GER', 'NVIDIA Corporation'),
    r('NVDA', 'NMS', 'NVIDIA Corporation'),
  ];
  const out = dedupeCompanies(rows);
  assert.equal(out.length, 1);
  assert.equal(out[0].ticker, 'NVDA');
});

test('bolagssuffix (Inc/AB/Corp) stör inte matchningen', () => {
  const rows = [
    r('VOLV-B.ST', 'STO', 'AB Volvo (publ)'),
    r('VOL3.DE', 'GER', 'Volvo AB'),
  ];
  const out = dedupeCompanies(rows);
  assert.equal(out.length, 1);
  assert.equal(out[0].exchange, 'STO');
});

test('olika aktieslag på samma börs behålls', () => {
  const rows = [
    r('VOLV-A.ST', 'STO', 'Volvo, AB ser. A'),
    r('VOLV-B.ST', 'STO', 'Volvo, AB ser. B'),
  ];
  const out = dedupeCompanies(rows);
  assert.equal(out.length, 2);
});

test('olika bolag slås inte ihop', () => {
  const rows = [
    r('ERIC-B.ST', 'STO', 'Telefonaktiebolaget LM Ericsson'),
    r('ABB.ST', 'STO', 'ABB Ltd'),
  ];
  assert.equal(dedupeCompanies(rows).length, 2);
});

test('TRADABLE: nordiskt högst, ohandlingsbart saknas', () => {
  assert.ok(TRADABLE.STO >= TRADABLE.OSL);
  assert.ok(TRADABLE.OSL > TRADABLE.NMS);
  assert.equal(TRADABLE.BVC, undefined);
});

test('gamla datum från Yahoo skrivs inte, men de senaste 35 dagarna får vara med', () => {
  const cutoff = pastCutoff(Date.parse('2026-12-25T05:17:00Z'));
  assert.equal(cutoff, '2026-11-20');
  assert.equal(isStaleDate('2019-04-30', cutoff), true);
  assert.equal(isStaleDate('2026-11-19', cutoff), true);
  assert.equal(isStaleDate('2026-11-20', cutoff), false);
  assert.equal(isStaleDate('2027-02-04', cutoff), false);
});

// Rensningen tar bort rader för gott, så själva frågan till Supabase kontrolleras.
test('rensningen lämnar svenska passerade rapporter', async () => {
  const path = require.resolve('../engine/lib/store.js');
  const env = { ...process.env }, realFetch = globalThis.fetch, calls = [];
  process.env.SUPABASE_URL = 'https://x.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k';
  delete require.cache[path];
  globalThis.fetch = async (url, init) => { calls.push([init.method, String(url)]); return { ok: true }; };
  try {
    const { pruneEarnings } = require('../engine/lib/store.js');
    await pruneEarnings({ pastCutoffDate: '2026-11-20', keepPastSuffix: '.ST', staleBeforeIso: '2026-12-11T00:00:00Z' });
  } finally {
    globalThis.fetch = realFetch;
    process.env = env;
    delete require.cache[path];
  }
  assert.equal(calls.length, 2);
  const past = new URL(calls[0][1]).searchParams;
  assert.equal(calls[0][0], 'DELETE');
  assert.equal(past.get('report_date'), 'lt.2026-11-20');
  assert.equal(past.get('ticker'), 'not.like.*.ST');
  // Den andra rensningen gäller bara framtida rader.
  assert.match(new URL(calls[1][1]).searchParams.get('report_date'), /^gte\./);
});

test('Yahoos "Too Many Requests" används aldrig som crumb, och samtidiga anrop delar inloggning', async (t) => {
  let logins = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.includes('fc.yahoo.com')) return new Response('', { status: 404, headers: { 'set-cookie': 'A3=x; Path=/' } });
    if (url.includes('getcrumb')) return ++logins === 1 ? new Response('Too Many Requests', { status: 429 }) : new Response('abc123');
    return new Response('{}', { status: url.endsWith('crumb=abc123') ? 200 : 401 });
  });
  const res = await Promise.all([1, 2, 3].map(() => yfetch((a) => 'https://query1.finance.yahoo.com/x?crumb=' + a.crumb)));
  assert.deepEqual(res.map((r) => r.status), [200, 200, 200]);
  assert.equal(logins, 2); // ett nekat försök och ett som gick, inte ett per anrop
});
