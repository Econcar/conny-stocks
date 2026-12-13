// Enhetstester för multiplarna i handelsvalutan (shared/valuation.js).
// Bakgrund: Yahoos EV/EBITDA delar börsvärde i handelsvalutan med EBITDA i rapportvalutan.
// AstraZeneca i Stockholm visade 144,6 i stället för 15,0, och talet gick vidare till AI:n.
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { tradingMultiples, quoteMultiples } = require('../shared/valuation.js');

// Yahoos tal och växelkurser 2026-12-07, belopp i miljoner.
const perUsd = { SEK: 10.321, GBP: 0.7694, DKK: 6.874, CAD: 1.425, EUR: 0.9196 };
const SEK = { ccy: 'SEK', div: 1 }, USD = { ccy: 'USD', div: 1 }, CAD = { ccy: 'CAD', div: 1 }, PENCE = { ccy: 'GBP', div: 100 };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} ≠ ${b}`);

const MIXED = [ // ticker, handelsvaluta, Yahoos underlag, rätt EV/EBITDA
  ['AZN.ST',      SEK,   { finCurrency: 'USD', mcap: 3023528, debt: 34325, cash: 8166, ebitda: 21280, evEbitda: 144.6 }, 15.0],
  ['ABB.ST',      SEK,   { finCurrency: 'USD', mcap: 1521280, debt: 8672, cash: 6288, ebitda: 7370, evEbitda: 211.5 }, 20.3],
  ['ALIV-SDB.ST', SEK,   { finCurrency: 'USD', mcap: 88928, debt: 2088, cash: 197, ebitda: 1567, evEbitda: 59.3 }, 6.7],
  ['NVO',         USD,   { finCurrency: 'DKK', mcap: 180215, debt: 134480, cash: 46352, ebitda: 181555, evEbitda: 1.5 }, 7.3],
  ['GSK',         USD,   { finCurrency: 'GBP', mcap: 105188, debt: 23802, cash: 2962, ebitda: 11492, evEbitda: 10.8 }, 8.8],
  ['HIK.L',       PENCE, { finCurrency: 'USD', mcap: 3462.6, debt: 1957, cash: 289, ebitda: 879, evEbitda: 6.0 }, 7.0],
  ['AYA.TO',      CAD,   { finCurrency: 'USD', mcap: 4839.2, debt: 73.1, cash: 184.3, ebitda: 255.1, evEbitda: 18.2 }, 12.9]
];

test('annan rapportvaluta: EV/EBITDA räknas om till handelsvalutan', () => {
  for (const [ticker, trade, f, want] of MIXED) {
    const m = tradingMultiples(f, trade, perUsd);
    near(m.evEbitda, want, 0.1, ticker);
    assert.match(m.currencyNote, /omräknade.*P\/B utelämnas/, ticker);
  }
});

test('EV är i handelsvalutan, och Londons börsvärde delas inte med 100', () => {
  const [, trade, azn] = MIXED[0];
  near(tradingMultiples(azn, trade, perUsd).ev, 3023528 + (34325 - 8166) * 10.321, 1, 'AZN.ST i MSEK');
  const [, pence, hik] = MIXED[5];
  near(tradingMultiples(hik, pence, perUsd).ev, 3462.6 + (1957 - 289) * 0.7694, 0.1, 'HIK.L i miljoner pund');
});

test('samma valuta: Yahoos tal är oförändrade', () => {
  const eric = { finCurrency: 'SEK', mcap: 350021, debt: 45334, cash: 58784, ebitda: 37271, revenue: 230785, fcf: 28756, ev: 336991, evEbitda: 9.042, ps: 1.517, pb: 3.187 };
  const m = tradingMultiples(eric, SEK, {}); // inga växelkurser behövs
  assert.deepEqual([m.ev, m.evEbitda, m.ps, m.pb, m.currencyNote], [336991, 9.042, 1.517, 3.187, null]);
  near(m.fcfYield, 8.2, 0.05, 'FCF-yield');
  assert.equal(tradingMultiples({ finCurrency: 'SEK', mcap: 370434, ev: 368466, evEbitda: 31.847 }, SEK, {}).evEbitda, 31.847);
  // Okänd rapportvaluta: Yahoos tal, men ingen FCF-yield på en gissning.
  const unknown = tradingMultiples({ finCurrency: null, mcap: 100, fcf: 5, ev: 90, evEbitda: 9 }, SEK, perUsd);
  assert.deepEqual([unknown.evEbitda, unknown.fcfYield, unknown.currencyNote], [9, null, null]);
});

test('saknad växelkurs eller saknat tal: EV och EV/EBITDA blir null, med orsaken', () => {
  const [, trade, azn] = MIXED[0];
  for (const rates of [{}, null, { SEK: 0 }, { USD: 1 }]) {
    const m = tradingMultiples(azn, trade, rates);
    assert.deepEqual([m.ev, m.evEbitda, m.ps, m.fcfYield], [null, null, null, null]);
    assert.match(m.currencyNote, /rapporterar i USD, och växelkursen till SEK gick inte att hämta/);
  }
  // Nordea: EBITDA finns inte för banker. P/S går att räkna, EV/EBITDA inte.
  const nordea = { finCurrency: 'EUR', mcap: 612912, debt: 237767, cash: 66088, ebitda: null, revenue: 11583, ev: 784274, evEbitda: null, ps: 52.9, pb: 19.6 };
  const m = tradingMultiples(nordea, SEK, perUsd);
  assert.deepEqual([m.ev, m.evEbitda], [null, null]);
  assert.match(m.currencyNote, /EV och EV\/EBITDA saknas: .*Yahoo saknar EBITDA/);
  near(m.ps, 4.7, 0.05, 'Nordeas P/S');
  assert.match(tradingMultiples({ ...azn, debt: null, ebitda: 0 }, trade, perUsd).currencyNote, /saknar skuld, EBITDA/);
});

test('forward P/E och P/B: valutan avgörs mot P/E och P/E × ROE', () => {
  // Yahoos tal 2026-12-08. [ticker, handelsvaluta, rapportvaluta, P/E, forward P/E, P/B, ROE %, rätt forward P/E, rätt P/B]
  const rates = { ...perUsd, SEK: 10.341, EUR: 0.9197, NOK: 9.864, TWD: 31.1, CHF: 0.855, GBP: 0.7685 };
  const NOK = { ccy: 'NOK', div: 1 }, CHF = { ccy: 'CHF', div: 1 };
  for (const [ticker, trade, fin, pe, forwardPe, pb, roe, wantPe, wantPb] of [
    ['NDA-SE.ST', SEK, 'EUR', 12.1, 132.1, 19.6, 14.9, 11.7, 1.74],     // båda i euro
    ['ABB.ST', SEK, 'USD', 32.3, 31.8, 91.3, 31.3, 31.8, 8.83],         // forward P/E i kronor, P/B i dollar
    ['IPCO.ST', SEK, 'USD', 41.2, 228, 31.5, 8.3, 22.0, 3.05],          // vinsten väntas dessutom fördubblas
    ['EQNR.OL', NOK, 'USD', 8.3, 8.2, 2.2, 27.7, 8.2, 2.2],             // båda redan i kronor
    ['BNOR.OL', NOK, 'USD', 528.9, 7.2, null, 1, 7.2, null],            // en ovanlig vinständring är inte ett valutafel
    ['AZN.L', PENCE, 'USD', 27.6, 17.2, 583.9, 22.6, 17.2, 5.84],       // pence, men eget kapital i pund
    ['ALC.SW', CHF, 'USD', 58.7, 17.7, 1.7, 3.03, 17.7, 1.7],           // växelkurs nära 1: rör inte forward P/E
    ['TSM', USD, 'TWD', 22.1, 14.5, 65.4, 41.8, 14.5, null]             // ett depåbevis är fem aktier: ingen valuta passar
  ]) {
    const m = tradingMultiples({ finCurrency: fin, mcap: 1, pe, forwardPe, pb, roe }, trade, rates);
    near(m.forwardPe, wantPe, 0.11, ticker + ' forward P/E');
    if (wantPb == null) assert.equal(m.pb, null, ticker); else near(m.pb, wantPb, 0.03, ticker + ' P/B');
  }
  const nordea = { finCurrency: 'EUR', mcap: 1, pe: 12.1, forwardPe: 132.1, pb: 19.6, roe: 14.9 };
  for (const gap of [{ pe: null }, { roe: -3 }]) assert.equal(tradingMultiples({ ...nordea, ...gap }, SEK, rates).pb, null);
  assert.deepEqual([tradingMultiples(nordea, SEK, {}).forwardPe, tradingMultiples({ ...nordea, finCurrency: 'SEK' }, SEK, {}).forwardPe], [null, 132.1]);
  assert.equal(tradingMultiples({ finCurrency: 'EUR', mcap: 1 }, SEK, rates).forwardPe, undefined);
});

test('P/S, P/B och FCF-yield har samma valutafel', () => {
  const azn = { ...MIXED[0][2], revenue: 62384, fcf: 5628, ps: 48.5, pb: 58.5 };
  const m = tradingMultiples(azn, SEK, perUsd);
  near(m.ps, 4.7, 0.05, 'P/S');
  near(m.fcfYield, 1.9, 0.05, 'FCF-yield');
  assert.equal(m.pb, null); // utan P/E och ROE går det inte att avgöra vilken valuta P/B är räknat i
  // Tesco rapporterar i pund men kursen är i pence: P/B 300 är 3,0. Övriga tal stämmer.
  const tesco = tradingMultiples({ finCurrency: 'GBP', mcap: 34549, fcf: 2131, ev: 44693, evEbitda: 9.722, ps: 0.46, pb: 300.2 }, PENCE, {});
  near(tesco.pb, 3.0, 0.01, 'Tescos P/B');
  near(tesco.fcfYield, 6.2, 0.05, 'Tescos FCF-yield');
  assert.equal(tesco.evEbitda, 9.722);
});

test('screenerns och bevakningslistans Fwd P/E och P/B (quoteMultiples)', () => {
  const rates = { ...perUsd, SEK: 10.341, EUR: 0.9197 };
  // Nordea i Stockholm, screenerns quote utan ROE: forward P/E rättas mot P/E, P/B går inte att avgöra och visas inte.
  const nda = { currency: 'SEK', financialCurrency: 'EUR', trailingPE: 12.1, forwardPE: 132.1, priceToBook: 19.6 };
  const m = quoteMultiples(nda, SEK, rates);
  near(m.forwardPe, 11.7, 0.11, 'Nordeas forward P/E');
  assert.equal(m.pb, null);
  // Med ROE (bevakningslistan och den sparade triagen): P/B räknas om.
  near(quoteMultiples({ ...nda, returnOnEquity: 14.9 }, SEK, rates).pb, 1.74, 0.03, 'Nordeas P/B');
  // Tesco i London: P/B i pence delas med 100, forward P/E orört.
  const tesco = quoteMultiples({ currency: 'GBp', financialCurrency: 'GBP', trailingPE: 14, forwardPE: 12.5, priceToBook: 300.2 }, PENCE, null);
  assert.deepEqual([tesco.forwardPe, +tesco.pb.toFixed(2)], [12.5, 3]);
  // Samma valuta: Yahoos tal. Saknade växelkurser vid annan valuta: inga tal.
  assert.deepEqual(quoteMultiples({ currency: 'SEK', financialCurrency: 'SEK', trailingPE: 20, forwardPE: 18, priceToBook: 3.2 }, SEK, null), { forwardPe: 18, pb: 3.2 });
  assert.deepEqual(quoteMultiples(nda, SEK, null), { forwardPe: null, pb: null });
  assert.deepEqual(quoteMultiples({ currency: 'SEK' }, SEK, null), { forwardPe: null, pb: null });
});
