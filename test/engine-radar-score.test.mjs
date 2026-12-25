// Enhetstester för rapportradarns poäng (engine/lib/radar-score.js).
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { scoreRow, turnaround, estimateChange, insiderNet } = require('../engine/lib/radar-score.js');
const { parseResult } = require('../engine/lib/radar.js');

const result = (quarters) => ({ kind: 'ebitda', end: '2026-09-30', quarters }); // nyast först
const REPORT = '2027-02-04';
const insider = (o = {}) => ({ buy_sek: 0, sell_sek: 0, buy_off_sek: 0, sell_off_sek: 0, ...o });
const base = { report_date: REPORT, market_cap: 1000, raw: { result: result([10, 10, 10, 10, 10, 10, 10, 10]), estimates: { '0y': { end: '2026-12-31', now: 5, d90: 5 } }, insider: insider(), short: { now: 1, d60: 1 } } };
const withRaw = (raw, o = {}) => ({ ...base, ...o, raw: { ...base.raw, ...raw } });

test('inget har hänt: alla signaler neutrala och poängen 50', () => {
  assert.deepEqual(scoreRow(base), { s_turnaround: 12.5, s_estimates: 12.5, s_insider: 12.5, s_short: 12.5, score: 50 });
});

test('tydligt positivt ger 100 och tydligt negativt 0, och värdena klipps vid gränsen', () => {
  const up = withRaw({ result: result([60, 0, 0, -90, 10, 0, 0, 10]), estimates: { '+1y': { end: '2027-12-31', now: 8, d90: 4 } }, insider: insider({ buy_sek: 500 }), short: { now: 0, d60: 5 } });
  assert.equal(scoreRow(up).score, 100);
  const down = withRaw({ result: result([-30, 0, 0, 90, 60, 0, 0, 10]), estimates: { '+1y': { end: '2027-12-31', now: 4, d90: 8 } }, insider: insider({ sell_sek: 500 }), short: { now: 5, d60: 0 } });
  assert.equal(scoreRow(down).score, 0);
});

test('saknad signal är inte noll: poängen räknas på de övriga, men minst tre krävs', () => {
  const three = scoreRow(withRaw({ estimates: null, short: { now: 0, d60: 1.5 } }));
  assert.equal(three.s_estimates, null);
  assert.equal(three.score, 66.7); // (12,5 + 12,5 + 25) / 3 × 4
  assert.equal(scoreRow(withRaw({ estimates: null, result: null })).score, null);
});

test('vändningsläge: svagt kvartal i fjol och bättre senaste kvartal ger hälften var', () => {
  assert.equal(turnaround(result([10, 10, 10, -10, 10, 10, 10, 10]), REPORT, 1000), 18.8); // bara lätt jämförelse, fullt utslag
  assert.equal(turnaround(result([30, 10, 10, 10, 10, 10, 10, 10]), REPORT, 1000), 18.8); // bara förbättring, fullt utslag
  assert.equal(turnaround(result([5, 5, 5, 90, 5, 5, 5, 90]), REPORT, 1000), 12.5);       // starkt kvartal varje år är ingen signal
  assert.equal(turnaround(result([1, 1, 1, 1, 1, 1, 1, 1]), REPORT, null), null);
});

test('vändningsläge: ett för gammalt eller redan rapporterat kvartal ger ingen signal', () => {
  const r = result([1, 1, 1, 1, 1, 1, 1, 1]);
  assert.equal(turnaround(r, '2027-05-05', 1000), null); // kvartalet däremellan saknas
  assert.equal(turnaround(r, '2026-11-05', 1000), null); // kvartalet är det som just rapporteras
});

test('prognoser: vinst nära noll sprängs inte, och ett kvartal efter rapporten räknas inte', () => {
  assert.ok(Math.abs(estimateChange({ '0y': { end: '2026-12-31', now: 1.1, d90: 0.9 } }, REPORT) - 0.2) < 1e-9);
  assert.equal(estimateChange({ '0y': { end: '2026-12-31', now: 0.5, d90: -0.5 } }, REPORT), 2);
  assert.equal(estimateChange({ '0q': { end: '2027-03-31', now: 9, d90: 1 } }, REPORT), null);
  assert.equal(estimateChange({ '0y': { end: '2026-12-31', now: 1, d90: null, d60: 1 } }, REPORT), 0);
  assert.equal(estimateChange({ '0y': { end: '2026-12-31', now: 1, d90: null, d60: null } }, REPORT), null);
});

test('insynsköp: affärer utanför handelsplats räknas inte', () => {
  assert.equal(insiderNet(insider({ buy_sek: 10, buy_off_sek: 8, sell_sek: 1 }), 1000), 0.1);
  assert.equal(insiderNet(insider(), null), null);
});

test('kvartalsresultat: EBITDA, annars nettoresultat, och åtta hela kvartal krävs', () => {
  const eight = [8, 7, 6, 5, 4, 3, 2, 1, 0];
  const end = Date.parse('2026-09-30') / 1000;
  assert.deepEqual(parseResult({ fiscal_period_end_fq: end, ebitda_fq_h: eight, net_income_fq_h: [1] }), { kind: 'ebitda', end: '2026-09-30', quarters: [8, 7, 6, 5, 4, 3, 2, 1] });
  assert.equal(parseResult({ fiscal_period_end_fq: end, ebitda_fq_h: [8, null, 6, 5, 4, 3, 2, 1], net_income_fq_h: eight }).kind, 'nettoresultat');
  assert.equal(parseResult({ fiscal_period_end_fq: end, ebitda_fq_h: null, net_income_fq_h: eight.slice(4) }), null);
  assert.equal(parseResult({ fiscal_period_end_fq: null, ebitda_fq_h: eight, net_income_fq_h: null }), null);
});
