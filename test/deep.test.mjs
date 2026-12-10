// Enhetstester för djupanalysens räkningar (shared/deep.js). Bolagen och siffrorna är påhittade.
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const D = createRequire(import.meta.url)('../shared/deep.js');

const M = 1e6;
const year = { NetIncome: 1000 * M, FreeCashFlow: 450 * M, EBIT: 1200 * M, ReconciledDepreciation: 300 * M, OperatingRevenue: 5000 * M, NetDebt: 1500 * M };
const ann = currency => ({ currency, rows: [{ period: '2025-09-30', NetIncome: 1, OrdinarySharesNumber: 110 * M }, { ...year, period: '2026-09-30', OrdinarySharesNumber: 90 * M }] });
const last = h => h[h.length - 1];
const pick = r => [r.price_at_fy_end, r.pe, r.eps, r.ev_ebitda, r.fcf_yield_pct, r.fx_report_to_trade];

test('samma valuta: multiplarna på kursen vid bokslutet', () => {
  // 100 miljoner aktier i snitt × 90 dollar = 9 miljarder. EV = 9 000 + 1 500, EBITDA 1 500.
  const h = D.deepHistory(ann('USD'), { '2026-09': 90 }, { ccy: 'USD', div: 1 }, 88 * M, {});
  assert.deepEqual(pick(last(h)), [90, 9, 10, 7, 5, undefined]);
});

test('annan rapportvaluta: bokslutet räknas om med växelkursen samma månad', () => {
  // Rapporterar i dollar, handlas i kronor för 1 000 kr. 10 kr per dollar: vinsten 10 miljarder kr, börsvärdet 100 miljarder.
  const h = D.deepHistory(ann('USD'), { '2026-09': 1000 }, { ccy: 'SEK', div: 1 }, 100 * M, { SEK: { '2026-09': 10 } });
  assert.deepEqual(pick(last(h)), [1000, 10, 10, 7.7, 4.5, 10]);
  // Depåbevis i dollar för ett bolag som rapporterar i danska kronor: 6,5 kr per dollar.
  const adr = D.deepHistory(ann('DKK'), { '2026-09': 20 }, { ccy: 'USD', div: 1 }, 100 * M, { DKK: { '2026-09': 6.5 } });
  assert.deepEqual(pick(last(adr)).slice(0, 2), [20, 13]); // 2 000 miljoner dollar mot 1 000 miljoner kr / 6,5
  // Utan växelkurs: inga multiplar, men bokslutet finns kvar.
  const none = last(D.deepHistory(ann('USD'), { '2026-09': 1000 }, { ccy: 'SEK', div: 1 }, 100 * M, {}));
  assert.deepEqual([none.pe, none.ev_ebitda, none.price_at_fy_end, none.net_income_mn], [null, null, null, 1000]);
});

test('London: kursen i pence, bokslutet i pund', () => {
  const h = D.deepHistory(ann('GBP'), { '2026-09': 9000 }, { ccy: 'GBP', div: 100 }, 100 * M, {});
  assert.deepEqual(pick(last(h)), [9000, 9, 10, 7, 5, undefined]);
});

test('växelkursen: närmast föregående månad, högst två bakåt', () => {
  const fx = { SEK: { '2025-12': 9, '2026-01': 10 } };
  assert.deepEqual([D.deepFxAt(fx, 'SEK', '2026-03'), D.deepFxAt(fx, 'SEK', '2026-04'), D.deepFxAt(fx, 'SEK', '2026-01'), D.deepFxAt(fx, 'USD', '1999-01')], [10, null, 10, 1]);
  assert.equal(D.deepRate({ SEK: { '2026-01': 10 }, EUR: { '2026-01': 0.8 } }, 'EUR', 'SEK', '2026-01'), 12.5);
});

test('snittmultiplar och kursen vid snittet', () => {
  const hist = [{ pe: 10, ev_ebitda: 8, fcf_yield_pct: 4 }, { pe: 20, ev_ebitda: 12, fcf_yield_pct: 6 }, { pe: null, ev_ebitda: null, fcf_yield_pct: null }];
  // P/E 30 mot snittet 15: halva kursen. EBITDA = 1 200 / 12 = 100, snittet 10 ger EV 1 000 och börsvärdet 1 000 − 200.
  const v = D.historyValuation(hist, { price: 300, pe: 30, ev: 1200, mcap: 1000, ev_ebitda: 12, fcf_yield_pct: 2.5 });
  assert.deepEqual([v.years, v.average, v.price_at_average], [2, { pe: 15, ev_ebitda: 10, fcf_yield_pct: 5 }, { pe: 150, ev_ebitda: 240, fcf_yield: 150 }]);
  // Medianen: ett udda år drar snittet men inte medianen.
  const odd = D.historyValuation([{ pe: 60 }, { pe: 30 }, { pe: 28 }, { pe: 32 }], { price: 100, pe: 25 });
  assert.deepEqual([odd.average.pe, odd.median.pe, odd.price_at_average.pe, odd.price_at_median.pe], [37.5, 31, 150, 124]);
  // Förlustår räknas inte i P/E-snittet, och ett enda år är inget snitt.
  assert.equal(D.historyValuation([{ pe: 10 }, { pe: -5 }], { price: 1, pe: 10 }), null);
  assert.equal(D.historyValuation([{ pe: 10, fcf_yield_pct: -2 }, { pe: 20, fcf_yield_pct: 4 }], { price: 10, pe: 15, fcf_yield_pct: -1 }).price_at_average.fcf_yield, null);
});

test('branschens råvara', () => {
  assert.deepEqual(['Silver', 'Gold', 'Oil & Gas E&P', 'Oil & Gas Integrated', 'Steel', 'Uranium', 'Banks - Regional', null].map(i => (D.deepCommodity(i) || {}).symbol),
    ['SI=F', 'GC=F', 'BZ=F', 'BZ=F', 'HRC=F', 'U-UN.TO', undefined, undefined]);
  const c = D.commodityBlock(Array.from({ length: 61 }, (_, i) => 100 + i)); // 100 … 160
  assert.deepEqual([c.price, c.change_1y_pct, c.low_5y, c.high_5y, c.position_in_5y_range_pct], [160, 8.1, 100, 160, 100]);
  assert.equal(D.commodityBlock([1, 2, 3]), null);
});

test('aktien mot en global indexfond i kronor', () => {
  // 13 månader: aktien går från 100 till 200 via 50, indexet står still.
  const s = [100, 80, 50, 60, 70, 80, 90, 100, 120, 140, 160, 180, 200], x = Array(13).fill(100);
  const v = D.vsIndexFund(s, x);
  assert.deepEqual([v.return_1y_pct, v.max_drawdown_1y_pct], [{ stock: 100, index_fund: 0 }, { stock: -50, index_fund: 0 }]);
  assert.equal(D.vsIndexFund(s.slice(0, 5), x), null);
});

test('jämförelsebolagen: störst i dollar, utan bolaget självt och utan dubbelnoteringar', () => {
  const q = (symbol, longName, marketCap, currency, vol = 1) => ({ symbol, longName, marketCap, currency, averageDailyVolume3Month: vol });
  const quotes = [q('SAAB-B.ST', 'Saab AB', 380e9, 'SEK'), q('BA.L', 'BAE Systems plc', 62e9, 'GBp'), q('GE', 'GE Aerospace', 357e9, 'USD', 9e6),
    q('GCP.DE', 'GE Aerospace                  R', 327e9, 'EUR', 10), q('RHM.DE', 'Rheinmetall AG', 80e9, 'EUR'), q('X', 'Utan börsvärde', null, 'USD'),
    q('GEC.F', 'General Electric Company', 322e9, 'EUR', 5)]; // samma bolag under sitt gamla namn: 357,8 miljarder dollar
  const p = D.pickPeers(quotes, 'SAAB-B.ST', 'Saab AB (publ)', { SEK: 10, GBP: 0.8, EUR: 0.9 });
  // GE 357, Rheinmetall 80 / 0,9 = 88,9 och BAE 62 miljarder pund / 0,8 = 77,5. Börsvärdet är i pund, fast kursen är i pence.
  assert.deepEqual(p.map(x => [x.symbol, x.market_cap_usd_bn]), [['GE', 357], ['RHM.DE', 88.9], ['BA.L', 77.5]]);
});
