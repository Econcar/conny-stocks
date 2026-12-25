// Enhetstester för insynsproxyn (functions/api/insider-se.js) med låtsat svar från Finansinspektionen.
// Körs med:  node --test test/
import { test, afterEach } from 'node:test';
import assert from 'node:assert';
import { onRequest } from '../functions/api/insider-se.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const HEAD = 'Emittent;Person i ledande ställning;Befattning;Närstående;Karaktär;Instrumentnamn;ISIN;Transaktionsdatum;Volym;Volymsenhet;Pris;Valuta;Status;';
const row = (kind, status, date = '2026-12-17') => `Securitas AB;Jorge;Annan;;${kind};Securitas B;SE01;${date} 00:00:00;28000,0;Antal;161,68;SEK;${status};`;

test('ersatta och återtagna anmälningar räknas inte, bara rättelsen', async () => {
  const csv = '\uFEFF' + [HEAD, row('Avyttring', 'Aktuell'), row('Avyttring', 'Reviderad'), row('Förvärv', 'Reviderad'), row('Förvärv', 'Makulerad'), row('Förvärv', 'Aktuell', '2026-11-02')].join('\r\n');
  globalThis.fetch = async () => new Response(Buffer.from(csv, 'utf16le'));
  const res = await onRequest({ request: new Request('https://x/api/insider-se?q=Securitas') });
  const body = await res.json();
  assert.equal(body.emittent, 'Securitas AB');
  assert.equal(body.totalt, 2);
  assert.deepEqual(body.transaktioner.map(t => [t.karaktar, t.datum]), [['Avyttring', '2026-12-17'], ['Förvärv', '2026-11-02']]);
});
