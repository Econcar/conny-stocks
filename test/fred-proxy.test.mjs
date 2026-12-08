// Enhetstester för FRED-proxyn (functions/api/fred.js) med låtsat FRED-svar.
// Bakgrund: oktober 2025 saknas i KPI-serierna, så årstakten för oktober 2026 är tom ('.').
// Proxyn läste bara den senaste observationen och svarade "ingen data".
// Körs med:  node --test test/
import { test, afterEach } from 'node:test';
import assert from 'node:assert';
import { onRequest } from '../functions/api/fred.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

async function call(query, observations, env = { FRED_API_KEY: 'test' }) {
  let asked = null;
  globalThis.fetch = async url => { asked = new URL(url); return new Response(JSON.stringify({ observations })); };
  const res = await onRequest({ request: new Request('https://x/api/fred?' + query), env });
  return { status: res.status, body: await res.json(), asked };
}

test('senaste observationen med värde, med dess eget datum', async () => {
  const r = await call('series=CPIAUCSL&units=pc1', [
    { date: '2026-10-01', value: '.' }, { date: '2026-09-01', value: '3.71725' }, { date: '2026-08-01', value: '3.35302' }]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { value: 3.71725, date: '2026-09-01' });
  assert.equal(r.asked.searchParams.get('sort_order'), 'desc');
  assert.ok(Number(r.asked.searchParams.get('limit')) > 1, 'flera observationer hämtas');
});

test('har den senaste ett värde används den, även noll och negativt', async () => {
  assert.deepEqual((await call('series=UNRATE', [{ date: '2026-11-01', value: '4.0' }, { date: '2026-10-01', value: '4.1' }])).body, { value: 4, date: '2026-11-01' });
  assert.equal((await call('series=X&units=pc1', [{ date: '2026-11-01', value: '0.0' }, { date: '2026-10-01', value: '1' }])).body.value, 0);
  assert.equal((await call('series=X&units=pc1', [{ date: '2026-11-01', value: '-0.4' }])).body.value, -0.4);
});

test('inget värde alls: 404, inte ett påhittat tal', async () => {
  for (const obs of [[{ date: '2026-10-01', value: '.' }], [], undefined]) {
    const r = await call('series=CPIAUCSL&units=pc1', obs);
    assert.equal(r.status, 404);
    assert.deepEqual(r.body, { error: 'ingen data' });
  }
});
