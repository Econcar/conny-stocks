// Enhetstester för rapportradarns insamling (engine/lib/radar.js och engine/lib/fi.js).
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const fi = require('../engine/lib/fi.js');
const radar = require('../engine/lib/radar.js');

const HEAD = 'Publiceringsdatum;Emittent;LEI-kod;Anmälningsskyldig;Person i ledande ställning;Befattning;Närstående;Korrigering;' +
  'Beskrivning av korrigering;Är förstagångsrapportering;Är kopplad till aktieprogram;Karaktär;Instrumenttyp;Instrumentnamn;ISIN;' +
  'Transaktionsdatum;Volym;Volymsenhet;Pris;Valuta;Handelsplats;Status;';
const line = (o = {}) => {
  const d = { name: 'Bolaget AB (publ)', lei: 'LEI1', person: 'Anna', note: '', program: '', kind: 'Förvärv', type: 'Aktie', isin: 'SE01',
    date: '2026-12-10', vol: '1000,0', price: '12,50', cur: 'SEK', venue: 'NASDAQ STOCKHOLM AB', status: 'Aktuell', ...o };
  return `2026-12-11 09:00:00;${d.name};${d.lei};${d.person};${d.person};VD;;;${d.note};Ja;${d.program};${d.kind};${d.type};X;${d.isin};` +
    `${d.date} 00:00:00;${d.vol};Antal;${d.price};${d.cur};${d.venue};${d.status};`;
};

test('insynsregistret: bara gällande köp och sälj av aktier räknas', () => {
  const { count, trades } = fi.parseInsiderCsv('\uFEFF' + [HEAD, line(), line({ kind: 'Avyttring' }), line({ status: 'Reviderad' }),
    line({ status: 'Makulerad' }), line({ program: 'Ja' }), line({ kind: 'Teckning' }), line({ type: 'Teckningsoption' }), line({ price: '0,0' })].join('\r\n'));
  assert.equal(count, 8);
  assert.deepEqual(trades.map((t) => [t.sign, t.amount, t.date, t.key]), [[1, 12500, '2026-12-10', 'bolaget'], [-1, 12500, '2026-12-10', 'bolaget']]);
});

test('insynsregistret: radbrytning i fritext delar inte posten, ändrat format ger fel', () => {
  const { count, trades } = fi.parseInsiderCsv([HEAD, line({ note: 'fel pris\r\nrättat' })].join('\r\n'));
  assert.equal(count, 1);
  assert.equal(trades.length, 1);
  assert.throws(() => fi.parseInsiderCsv(HEAD.replace('Karaktär', 'Typ') + '\r\n' + line()), /Karaktär/);
});

const pos = (holder, pct, date, current = false) => ({ holder, name: 'Bolaget AB', key: 'bolaget', isin: 'SE01', pct, date, current });

test('blankning: nivån en viss dag är varje innehavares senaste position', () => {
  const p = [pos('Fond A', 1.2, '2026-12-20', true), pos('Fond A', 0.8, '2026-11-01'), pos('Fond B', 0, '2026-12-01'), pos('Fond B', 0.7, '2026-10-01')];
  assert.equal(fi.shortLevel(p, '2026-12-25'), 1.2);
  assert.equal(fi.shortLevel(p, '2026-11-15'), 1.5);
  assert.equal(fi.shortLevel(p, '2026-09-01'), 0);
});

test('blankning: samma innehavare med annan stavning, och position som aldrig avslutats', () => {
  const p = [pos('AQR Capital Management LLC', 0, '2020-01-10'), pos('AQR CAPITAL MANAGEMENT, LLC', 0.5, '2019-10-16'), pos('Scopia', 3.53, '2015-01-23')];
  assert.equal(fi.shortLevel(p, '2026-12-25'), 0);
  assert.equal(fi.shortLevel(p, '2015-01-23'), 3.53);
});

test('blankning: tabellerna läses ur ODS-rader, "<0,5" är 0 och återkallade rader hoppas över', () => {
  const head = ['Innehavare av positionen', 'Namn på emittent', 'ISIN', 'Position i procent', 'Datum för positionen', 'Kommentar'];
  const rows = [['Historiska positioner'], head, ['A', 'X AB', 'SE01', '<0,5', '2026-12-23', ''], ['B', 'X AB', 'SE01', '1,25', '2026-12-22', ''],
    ['C', 'X AB', 'SE01', '2', '2026-12-22', 'Anmälan återkallad av positionsinnehavaren'], ['']];
  assert.deepEqual(fi.parsePositions(rows).map((p) => [p.holder, p.pct]), [['A', 0], ['B', 1.25]]);
  assert.throws(() => fi.parsePositions([['Något annat']]), /rubrikerna/);
});

test('prognoser: 0 i historiken betyder att prognos saknades', () => {
  const v = (raw) => ({ raw });
  const out = radar.parseEstimates([
    { period: '0q', endDate: '2026-12-31', earningsEstimate: { numberOfAnalysts: v(3) }, epsTrend: { current: v(1.2), '7daysAgo': v(1.1), '30daysAgo': v(1), '60daysAgo': v(0), '90daysAgo': v(0) }, epsRevisions: { upLast30days: v(2), downLast30days: v(0) } },
    { period: '+1q', epsTrend: { current: {} } }
  ]);
  assert.deepEqual(Object.keys(out), ['0q']);
  assert.deepEqual([out['0q'].now, out['0q'].d30, out['0q'].d60, out['0q'].d90, out['0q'].up30, out['0q'].down30], [1.2, 1, null, null, 2, 0]);
  assert.equal(radar.parseEstimates(null), null);
});

test('insynsköp: kopplas via LEI även med gammalt ISIN, och andra valutor räknas om', () => {
  const { trades } = fi.parseInsiderCsv([HEAD, line(), line({ isin: 'SEGAMMAL', person: 'Bo', cur: 'EUR', venue: 'Utanför handelsplats' }),
    line({ cur: 'JPY' }), line({ date: '2026-08-01' }), line({ lei: 'LEI2', isin: 'SE02', name: 'Annat AB' })].join('\n'));
  const company = { name: 'Bolaget AB', isin: 'SE01' };
  const lei = radar.findLei(company, trades, []);
  assert.equal(lei, 'LEI1');
  const s = radar.insiderSummary(company, lei, trades, { SEK: 1, EUR: 11 }, '2026-09-26');
  assert.deepEqual([s.buys, s.buyers, s.buy_sek, s.buy_off_sek, s.skipped], [2, 2, 150000, 137500, 1]);
  assert.equal(radar.findLei({ name: 'Bolaget AB (publ)', isin: null }, trades, []), 'LEI1'); // utan ISIN: exakt namn
  assert.equal(radar.findLei({ name: 'Okänt AB', isin: 'SE09' }, trades, []), null);
});

test('TradingViews ticker blir Yahoos', () => {
  assert.equal(radar.tvToYahoo('VOLV_B'), 'VOLV-B.ST');
  assert.equal(radar.tvToYahoo('NDA_SE'), 'NDA-SE.ST');
});

const cal = (ticker, report_date, updated) => ({ ticker, report_date, updated_at: updated + 'T05:20:00+00:00' });

test('urval: rapport inom 14 dagar, och ett flyttat datum ger en rad med det nya', () => {
  const picked = radar.pickCompanies([
    cal('A.ST', '2027-01-28', '2027-01-20'), cal('B.ST', '2027-02-10', '2027-01-20'), cal('C.ST', '2027-01-20', '2027-01-20'),
    cal('D.ST', '2027-01-25', '2027-01-15'), cal('D.ST', '2027-01-29', '2027-01-20')
  ], '2027-01-20');
  assert.deepEqual(picked.map((r) => [r.ticker, r.report_date]), [['A.ST', '2027-01-28'], ['D.ST', '2027-01-29']]);
});

const row = (ticker, as_of, report_date, locked_at = null) => ({ ticker, as_of, report_date, locked_at });

test('låsning: sista raden före rapportdagen, och bara när datumet är bekräftat', () => {
  const rows = [
    row('A.ST', '2027-01-26', '2027-01-28'), row('A.ST', '2027-01-27', '2027-01-28'), row('A.ST', '2027-01-28', '2027-01-28'),
    row('B.ST', '2027-01-27', '2027-01-28'),                                  // flyttad: kalendern skrev datumet senast dagen före
    row('C.ST', '2027-01-26', '2027-01-27', '2027-01-27T05:20:00Z'), row('C.ST', '2027-01-25', '2027-01-27'), // redan låst
    row('D.ST', '2027-01-27', '2027-01-29')                                   // rapporten har inte kommit
  ];
  const calendar = [cal('A.ST', '2027-01-28', '2027-01-28'), cal('B.ST', '2027-01-28', '2027-01-27'), cal('C.ST', '2027-01-27', '2027-01-28'), cal('D.ST', '2027-01-29', '2027-01-28')];
  assert.deepEqual(radar.pickLocks(rows, calendar, '2027-01-28'), [{ as_of: '2027-01-27', report_date: '2027-01-28', tickers: ['A.ST'] }]);
});

test('utfallet: dagens kurs och tomma dagar tas inte med, okänd aktie ger null', () => {
  const at = (d) => Date.parse(d + 'T08:00:00Z') / 1000;
  const json = { chart: { result: [{ meta: { gmtoffset: 3600 }, timestamp: ['2027-01-27', '2027-01-28', '2027-01-29'].map(at), indicators: { quote: [{ close: [100, null, 105] }] } }] } };
  assert.deepEqual(radar.parseCloses(json, '2027-01-29'), [['2027-01-27', 100]]);
  assert.deepEqual(radar.parseCloses(json, '2027-01-30'), [['2027-01-27', 100], ['2027-01-29', 105]]);
  assert.equal(radar.parseCloses({ chart: { result: null } }, '2027-01-30'), null);
});

test('utfallet: bara det som saknas och har passerat hämtas', () => {
  assert.deepEqual(radar.missingOutcomes({}, -1), []);
  assert.deepEqual(radar.missingOutcomes({}, 0), ['ret_day']);
  assert.deepEqual(radar.missingOutcomes({ ret_day: 0 }, 19), []);
  assert.deepEqual(radar.missingOutcomes({ ret_day: 0 }, 60), ['ret_20d', 'ret_60d']);
});

test('FI:s register: 404 och brutna anslutningar görs om, men inte i all evighet', async (t) => {
  const answers = [() => new Response('', { status: 404 }), () => { throw new TypeError('fetch failed'); }, () => new Response('fil')];
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => (answers[calls++] || answers[0])());
  assert.equal((await fi.fetchBuffer('https://x', 'registret', 0)).toString(), 'fil');
  calls = 3; // därefter bara 404
  await assert.rejects(fi.fetchBuffer('https://x', 'registret', 0), /registret HTTP 404/);
  assert.equal(calls, 13);
});

test('FI:s register: ett anrop som aldrig får svar avbryts och görs om', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', (url, { signal }) => (calls++ ? Promise.resolve(new Response('fil'))
    : new Promise((_, reject) => { const hang = setTimeout(() => {}, 5000); signal.addEventListener('abort', () => { clearTimeout(hang); reject(signal.reason); }); })));
  assert.equal((await fi.fetchBuffer('https://x', 'registret', 0, 20)).toString(), 'fil');
  assert.equal(calls, 2);
});
