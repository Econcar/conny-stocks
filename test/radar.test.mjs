// Enhetstester för rapportradarns poäng, utfall och träffsäkerhet (shared/radar.js).
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { radarScoreRow, radarTurnaround, radarEstimateChange, radarInsiderNet, radarOnePer, radarCompany, radarOutcome, radarDaysSince, radarHitRate } = require('../shared/radar.js');
const { parseResult } = require('../engine/lib/radar.js');

const result = (quarters) => ({ kind: 'ebitda', end: '2026-09-30', quarters }); // nyast först
const REPORT = '2027-02-04';
const insider = (o = {}) => ({ buy_sek: 0, sell_sek: 0, buy_off_sek: 0, sell_off_sek: 0, ...o });
const base = { report_date: REPORT, market_cap: 1000, raw: { result: result([10, 10, 10, 10, 10, 10, 10, 10]), estimates: { '0y': { end: '2026-12-31', now: 5, d90: 5 } }, insider: insider(), short: { now: 1, d60: 1 } } };
const withRaw = (raw, o = {}) => ({ ...base, ...o, raw: { ...base.raw, ...raw } });

test('inget har hänt: alla signaler neutrala och poängen 50', () => {
  assert.deepEqual(radarScoreRow(base), { s_turnaround: 12.5, s_estimates: 12.5, s_insider: 12.5, s_short: 12.5, score: 50 });
});

test('tydligt positivt ger 100 och tydligt negativt 0, och värdena klipps vid gränsen', () => {
  const up = withRaw({ result: result([60, 0, 0, -90, 10, 0, 0, 10]), estimates: { '+1y': { end: '2027-12-31', now: 8, d90: 4 } }, insider: insider({ buy_sek: 500 }), short: { now: 0, d60: 5 } });
  assert.equal(radarScoreRow(up).score, 100);
  const down = withRaw({ result: result([-30, 0, 0, 90, 60, 0, 0, 10]), estimates: { '+1y': { end: '2027-12-31', now: 4, d90: 8 } }, insider: insider({ sell_sek: 500 }), short: { now: 5, d60: 0 } });
  assert.equal(radarScoreRow(down).score, 0);
});

test('saknad signal är inte noll: poängen räknas på de övriga, men minst tre krävs', () => {
  const three = radarScoreRow(withRaw({ estimates: null, short: { now: 0, d60: 1.5 } }));
  assert.equal(three.s_estimates, null);
  assert.equal(three.score, 66.7); // (12,5 + 12,5 + 25) / 3 × 4
  assert.equal(radarScoreRow(withRaw({ estimates: null, result: null })).score, null);
});

test('vändningsläge: svagt kvartal i fjol och bättre senaste kvartal ger hälften var', () => {
  assert.equal(radarTurnaround(result([10, 10, 10, -10, 10, 10, 10, 10]), REPORT, 1000), 18.8); // bara lätt jämförelse, fullt utslag
  assert.equal(radarTurnaround(result([30, 10, 10, 10, 10, 10, 10, 10]), REPORT, 1000), 18.8); // bara förbättring, fullt utslag
  assert.equal(radarTurnaround(result([5, 5, 5, 90, 5, 5, 5, 90]), REPORT, 1000), 12.5);       // starkt kvartal varje år är ingen signal
  assert.equal(radarTurnaround(result([1, 1, 1, 1, 1, 1, 1, 1]), REPORT, null), null);
});

test('vändningsläge: ett för gammalt eller redan rapporterat kvartal ger ingen signal', () => {
  const r = result([1, 1, 1, 1, 1, 1, 1, 1]);
  assert.equal(radarTurnaround(r, '2027-05-05', 1000), null); // kvartalet däremellan saknas
  assert.equal(radarTurnaround(r, '2026-11-05', 1000), null); // kvartalet är det som just rapporteras
});

test('prognoser: vinst nära noll sprängs inte, och ett kvartal efter rapporten räknas inte', () => {
  assert.ok(Math.abs(radarEstimateChange({ '0y': { end: '2026-12-31', now: 1.1, d90: 0.9 } }, REPORT) - 0.2) < 1e-9);
  assert.equal(radarEstimateChange({ '0y': { end: '2026-12-31', now: 0.5, d90: -0.5 } }, REPORT), 2);
  assert.equal(radarEstimateChange({ '0q': { end: '2027-03-31', now: 9, d90: 1 } }, REPORT), null);
  assert.equal(radarEstimateChange({ '0y': { end: '2026-12-31', now: 1, d90: null, d60: 1 } }, REPORT), 0);
  assert.equal(radarEstimateChange({ '0y': { end: '2026-12-31', now: 1, d90: null, d60: null } }, REPORT), null);
});

test('insynsköp: affärer utanför handelsplats räknas inte', () => {
  assert.equal(radarInsiderNet(insider({ buy_sek: 10, buy_off_sek: 8, sell_sek: 1 }), 1000), 0.1);
  assert.equal(radarInsiderNet(insider(), null), null);
});

test('kvartalsresultat: EBITDA, annars nettoresultat, och åtta hela kvartal krävs', () => {
  const eight = [8, 7, 6, 5, 4, 3, 2, 1, 0];
  const end = Date.parse('2026-09-30') / 1000;
  assert.deepEqual(parseResult({ fiscal_period_end_fq: end, ebitda_fq_h: eight, net_income_fq_h: [1] }), { kind: 'ebitda', end: '2026-09-30', quarters: [8, 7, 6, 5, 4, 3, 2, 1] });
  assert.equal(parseResult({ fiscal_period_end_fq: end, ebitda_fq_h: [8, null, 6, 5, 4, 3, 2, 1], net_income_fq_h: eight }).kind, 'nettoresultat');
  assert.equal(parseResult({ fiscal_period_end_fq: end, ebitda_fq_h: null, net_income_fq_h: eight.slice(4) }), null);
  assert.equal(parseResult({ fiscal_period_end_fq: null, ebitda_fq_h: eight, net_income_fq_h: null }), null);
});

// ── Utfallet ──
const day = (i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10);
const flat = (n, price = 100) => Array.from({ length: n }, (_, i) => [day(i), price]);

test('utfall: rapportdagen mot dagen före, därefter från rapportdagens stängning och mot index', () => {
  const stock = flat(70).map(([d, c], i) => [d, i < 5 ? c : i < 25 ? 120 : i < 65 ? 132 : 90]);
  const index = flat(70).map(([d, c], i) => [d, i < 5 ? c : i < 25 ? 101 : 111.1]);
  assert.deepEqual(radarOutcome(stock, index, day(5)), { ret_day: 20, ret_day_ix: 19, ret_20d: 10, ret_20d_ix: 0, ret_60d: -25, ret_60d_ix: -35 });
});

test('utfall: bara det som passerat räknas, och handelsdagar räknas ur index', () => {
  const index = flat(25);
  assert.deepEqual(Object.keys(radarOutcome(flat(25), index, day(5))), ['ret_day', 'ret_day_ix']); // dag 25 finns inte än
  assert.deepEqual([radarDaysSince(index, day(5)), radarDaysSince(index, day(24)), radarDaysSince(index, day(25))], [19, 0, -1]);
  assert.deepEqual(radarOutcome(flat(25), index, day(25)), {});
});

test('utfall: utan avslut på rapportdagen räknas inget, en gammal kurs duger inte 20 dagar senare', () => {
  const index = flat(30);
  assert.deepEqual(radarOutcome(flat(30).filter(([d]) => d !== day(5)), index, day(5)), {});
  assert.deepEqual(Object.keys(radarOutcome(flat(30).slice(0, 10), index, day(5))), ['ret_day', 'ret_day_ix']); // avnoterad efter dag 9
  assert.equal(radarOutcome(flat(30).filter(([d]) => d !== day(25)), index, day(5)).ret_20d, 0); // ingen handel just dag 25
});

// ── Träffsäkerheten ──
const done = (i, o = {}) => ({ ticker: `T${i}.ST`, lei: `L${i}`, report_date: '2027-02-04', estimate: false, score: i, ret_day_ix: 0, ret_20d_ix: null, ret_60d_ix: null, ...o });
const many = (n, o = () => ({})) => Array.from({ length: n }, (_, i) => done(i, o(i)));

test('träffsäkerhet: topp-femtedelen jämförs med alla, gränsen på 10 procentenheter ingår', () => {
  const r = radarHitRate(many(50, (i) => ({ ret_day_ix: i >= 47 ? 10 : i < 4 ? -10 : 0, ret_20d_ix: i >= 45 ? 2 : null })));
  const { top, all, enough } = r.seasons[0];
  assert.equal(enough, true);
  assert.deepEqual([top.n, top.up, top.down, all.n, all.up, all.down], [10, 3, 0, 50, 3, 4]);
  assert.deepEqual(top.d20, { n: 5, mean: 2 });
  assert.equal(top.d60.mean, null);
  assert.deepEqual(r.rows.filter((x) => x.top).map((x) => x.score).sort((a, b) => a - b), [40, 41, 42, 43, 44, 45, 46, 47, 48, 49]);
});

test('träffsäkerhet: uppskattat datum, saknad poäng och väntande utfall räknas inte', () => {
  const r = radarHitRate([done(1), done(2, { estimate: true }), done(3, { score: null }), done(4, { ret_day_ix: null })]);
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.skipped, { waiting: 1, estimate: 1, noScore: 1 });
});

test('träffsäkerhet: A- och B-aktien är ett bolag, men samma bolag räknas varje säsong', () => {
  const two = [done(1, { ticker: 'VOLV-A.ST', lei: 'V' }), done(2, { ticker: 'VOLV-B.ST', lei: 'V' })];
  const r = radarHitRate([...two, done(3, { ticker: 'VOLV-B.ST', lei: 'V', report_date: '2027-04-22' })]);
  assert.deepEqual(r.rows.map((x) => [x.ticker, x.report_date]), [['VOLV-B.ST', '2027-04-22'], ['VOLV-B.ST', '2027-02-04']]);
  assert.deepEqual(radarOnePer([{ ticker: 'X-A.ST' }, { ticker: 'Y.ST' }], radarCompany).length, 2); // utan LEI slås inget ihop
});

test('träffsäkerhet: femtedelen väljs per säsong, och en säsong med för få rapporter räknas inte', () => {
  const spring = many(30, (i) => ({ report_date: '2027-04-22', score: 50 + i }));
  const r = radarHitRate([...many(30), ...spring, ...many(3, () => ({ report_date: '2027-07-15' }))]);
  assert.deepEqual(r.seasons.map((s) => [s.id, s.n, s.enough, s.top.n]), [['2027-3', 3, false, 0], ['2027-2', 30, true, 6], ['2027-1', 30, true, 6]]);
  assert.deepEqual([r.all.seasons, r.all.n, r.all.top.n], [2, 60, 12]);
});
