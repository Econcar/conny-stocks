// Enhetstester för orderlistan ur genomlysningen (shared/orders.js). Portföljen är påhittad.
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const { orderPlan } = createRequire(import.meta.url)('../shared/orders.js');

const own = (ticker, shares, price_sek, more = {}) => ({ ticker, name: 'Bolag ' + ticker, fund: false, currency: 'SEK', rate: 1, shares, price_sek, value_sek: shares * price_sek, ...more });
// 100 000 kr: A 30 %, B 20 % (dollar), fonden 25 %, C 5 %, D 10 % och kassa 10 %.
const PF = [own('A.ST', 300, 100), own('B', 40, 500, { currency: 'USD', rate: 10 }), own('0P1.ST', 125.5, 25000 / 125.5, { fund: true }), own('C.ST', 50, 100), own('D.ST', 100, 100)];
const d = (ticker, action, target_pct, more = {}) => ({ ticker, action, target_pct, note: 'därför', ...more });
const plan = (decisions, more = {}) => orderPlan(PF, decisions, { cash: 10000, ...more });
const row = (p, ticker) => p.rows.find(r => r.ticker === ticker);
const r0 = Math.round;

test('målvikterna blir antal, belopp och avgift', () => {
  const p = plan([d('A.ST', 'MINSKA', 18.04), d('b', 'SÄLJ'), d('0P1.ST', 'MINSKA', 12.46), d('C.ST', 'ÖKA', 21.04), d('D.ST', 'BEHÅLL', 99)]);
  const a = row(p, 'A.ST'), b = row(p, 'B'), f = row(p, '0P1.ST'), c = row(p, 'C.ST'), keep = row(p, 'D.ST');
  assert.deepEqual([a.side, a.shares, a.held, a.amount, a.fee, a.courtage, a.all], ['sell', 120, 300, 12000, 30, 'Mini', false]);   // 11 960 kr → 120 hela aktier
  assert.deepEqual([b.side, b.shares, b.amount, b.fee, b.courtage, b.all], ['sell', 40, 20000, 100, 'Mini', true]);                  // 2 000 dollar: 5 dollar och växling 50 kr
  assert.deepEqual([f.side, r0(f.amount), f.fee, f.courtage], ['sell', 12500, 0, null]);                                            // jämna hundralappar, inget courtage
  assert.deepEqual([c.side, c.shares, c.amount, c.fee, c.courtage], ['buy', 160, 16000, 39, 'Small']);
  assert.deepEqual([keep.side, keep.amount, keep.skipped, keep.after_pct > keep.now_pct], [null, 0, null, true]);                   // avgifterna gör resten lite större
});

test('pengarna går ihop, sparandet inräknat', () => {
  // Målvikten gäller portföljen efter affärerna: 25 % av 107 000 är 26 750, alltså 217 eller 218 aktier till.
  const p = plan([d('B', 'SÄLJ', 0), d('C.ST', 'ÖKA', 25)], { savings: 7000 }), m = p.cash;
  assert.deepEqual([m.before, m.savings, m.sold, m.bought, m.fees.toFixed(2)], [10000, 7000, 20000, 21800, '139.00']);
  assert.equal(m.after, 10000 + 7000 + 20000 - 21800 - m.fees); assert.equal(p.total_after, 107000 - m.fees);
  assert.ok(Math.abs(row(p, 'C.ST').after_pct - 25) < 0.1);
  const invested = p.rows.reduce((s, r) => s + r.value_after, 0);
  assert.ok(Math.abs(invested + m.after - p.total_after) < 0.01); assert.ok(Math.abs(p.rows.reduce((s, r) => s + r.after_pct, 0) + m.after / p.total_after * 100 - 100) < 1e-9);
  assert.ok(plan([d('C.ST', 'ÖKA', 40)]).cash.after < 0); // syns, och skalas inte ned i tysthet
});

test('köp av något nytt, och köp där bolaget väljs i screenern', () => {
  const fresh = { 'NY.ST': own('NY.ST', 0, 333), USETF: { ...own('USETF', 0, 5000), blocked: true } };
  const p = plan([d('ny.st', 'KÖP', 5), d(null, 'KÖP', 4, { name: 'Hälsovård via screenern' }), d('HITTEPÅ', 'KÖP', 3), d('USETF', 'KÖP', 5), d('SÅLD', 'SÄLJ', 0)], { fresh });
  assert.deepEqual([row(p, 'NY.ST').shares, row(p, 'NY.ST').amount, row(p, 'NY.ST').now_pct], [15, 4995, 0]);
  const later = p.rows.find(r => r.later); assert.deepEqual([later.name, later.amount, later.shares, later.courtage, later.side], ['Hälsovård via screenern', 4000, null, null, 'buy']);
  assert.deepEqual([row(p, 'HITTEPÅ').skipped, row(p, 'USETF').skipped, row(p, 'SÅLD')], ['price', 'blocked', undefined]);
  // Utan ticker men med fond i namnet: en fond, som köps utan courtage. Ett bolag kostar courtage även innan det är valt.
  const q = plan([d(null, 'KÖP', 8, { name: 'Kort svensk räntefond (statspapper)' }), d(null, 'KÖP', 4, { name: 'Europeisk hälsovård via screenern' })]);
  const fund = q.rows.find(r => /ränte/.test(r.name)), stock = q.rows.find(r => /hälso/.test(r.name));
  assert.deepEqual([fund.fund, fund.fee, fund.amount, stock.fund, stock.fee > 0], [true, 0, 8000, false, true]);
});

test('det som inte går att räkna blir ingen order, och skälet följer med', () => {
  const noPrice = [...PF, { ...own('X.ST', 10, null), value_sek: null }];
  const why = (dec, more) => { const r = orderPlan(noPrice, [dec], { cash: 10000, ...more }).rows.find(x => x.ticker === dec.ticker); return [r.skipped, r.side, r0(r.amount)].join(); };
  assert.equal(why(d('A.ST', 'MINSKA', 25), { minTrade: 6000 }), 'small,,5000');
  assert.equal(why(d('C.ST', 'SÄLJ'), { minTrade: 6000 }), 'small,,5000');      // ett innehav under minsta affären ligger kvar
  assert.equal(why(d('C.ST', 'SÄLJ'), { minTrade: 5000 }), ',sell,5000');
  assert.equal(why(d('A.ST', 'MINSKA', 35)), 'direction,,0');
  assert.equal(why(d('A.ST', 'ÖKA', 25)), 'direction,,0');
  assert.equal(why(d('A.ST', 'MINSKA')), 'target,,0');                            // saknad målvikt är inte noll
  assert.equal(why(d('A.ST', 'MINSKA', null)), 'target,,0');
  assert.equal(why(d('A.ST', 'ÖKA', 'mer')), 'target,,0');
  assert.equal(why(d('A.ST', 'MINSKA', 0)), ',sell,30000');
  assert.equal(why(d('X.ST', 'SÄLJ')), 'price,,0');
  assert.equal(why(d('B', 'MINSKA', 19.9)), 'small,,100');                        // mindre än en halv aktie
});

test('innehav som modellen inte nämnde syns, och bara första posten per innehav gäller', () => {
  const p = plan([d('A.ST', 'SÄLJ'), d('A.ST', 'ÖKA', 50), d('D.ST', 'BEHÅLL')]);
  assert.equal(row(p, 'A.ST').action, 'SÄLJ');
  assert.deepEqual(p.rows.filter(r => r.skipped === 'unnamed').map(r => r.ticker), ['0P1.ST', 'B', 'C.ST']);
  assert.equal(p.rows.length, PF.length);
});

test('ordningen: sälj, köp och sist det som behålls, störst först', () => {
  const p = plan([d('C.ST', 'SÄLJ'), d('A.ST', 'SÄLJ'), d('D.ST', 'ÖKA', 30), d('B', 'ÖKA', 22), d('0P1.ST', 'BEHÅLL')]);
  assert.deepEqual(p.rows.map(r => r.ticker), ['A.ST', 'C.ST', 'D.ST', 'B', '0P1.ST']);
});

test('avrundningen av en fondorder säljer aldrig mer än som ägs', () => {
  const r = orderPlan([own('0P9.ST', 123.8, 100, { fund: true })], [d('0P9.ST', 'MINSKA', 0.02)], { cash: 87620 }).rows[0]; // 12 360 kr avrundas till 12 400, men värdet är 12 380
  assert.deepEqual([r.shares, Math.round(r.amount), r.all], [123.8, 12380, true]);
});

test('AI-fondernas bråkdelar av aktier går att minska', () => {
  const r = orderPlan([own('DYR', 0.5, 20000)], [d('DYR', 'MINSKA', 60)], {}).rows[0];
  assert.deepEqual([r.side, r.shares, r.amount], ['sell', 0.2, 4000]);
});

// ── Paket H: fondkandidaterna och slutstegets prövning ──
const { orderDecisions, deepCandidates } = createRequire(import.meta.url)('../shared/orders.js');
const FUNDS = [{ asset_class: 'Korta räntor', name: 'AMF Räntefond Kort', ticker: null, kind: 'fond' }, { asset_class: 'Guld', name: 'Xetra-Gold ETC', ticker: '4GLD.DE', kind: 'börshandlad' }];

test('ett köp av en fondkandidat blir en riktig fond, ett guldcertifikat får sin ticker', () => {
  const p = plan([{ ticker: null, name: 'amf räntefond kort', action: 'KÖP', target_pct: 10 }, { ticker: null, name: 'Hälsovård via screenern', action: 'KÖP', target_pct: 5 }], { funds: FUNDS });
  const f = p.rows.find(r => r.name === 'AMF Räntefond Kort'), s = p.rows.find(r => r.name === 'Hälsovård via screenern');
  assert.deepEqual([f.side, f.later, f.known, f.fund, f.asset_class, f.fee, f.amount], ['buy', true, true, true, 'Korta räntor', 0, 10000]);
  assert.deepEqual([s.side, s.known, s.skipped], ['buy', false, null]);                     // utan slutsteget får bolaget väljas senare
  assert.equal(orderDecisions([{ ticker: null, name: 'Xetra-Gold ETC', action: 'KÖP' }], FUNDS)[0].ticker, '4GLD.DE');
  assert.equal(orderDecisions([{ ticker: 'X.ST', name: 'Xetra-Gold ETC', action: 'KÖP' }], FUNDS)[0].ticker, 'X.ST');
});

test('slutsteget stryker nya bolag utan djupanalys med Köp och fonder utanför kandidaterna', () => {
  const fresh = { 'NY.ST': own('NY.ST', 0, 100), 'DYR.ST': own('DYR.ST', 0, 100), 'OKÄND.ST': own('OKÄND.ST', 0, 100), '4GLD.DE': own('4GLD.DE', 0, 1000, { currency: 'EUR', rate: 11 }) };
  const p = plan([d('NY.ST', 'KÖP', 5), d('DYR.ST', 'KÖP', 5), d('OKÄND.ST', 'KÖP', 5), d('4GLD.DE', 'KÖP', 5), d('A.ST', 'ÖKA', 35),
    { ticker: null, name: 'Påhittad Räntefond', action: 'KÖP', target_pct: 5 }, { ticker: null, name: 'Hälsovård via screenern', action: 'KÖP', target_pct: 5 }],
    { fresh, funds: FUNDS, vetted: { 'NY.ST': 'ok', 'DYR.ST': 'entry' } });
  const why = name => { const r = p.rows.find(x => x.ticker === name || x.name === name); return r.skipped || r.side; };
  assert.deepEqual(['NY.ST', 'DYR.ST', 'OKÄND.ST', '4GLD.DE', 'A.ST', 'Påhittad Räntefond', 'Hälsovård via screenern'].map(why), ['buy', 'entry', 'unvetted', 'buy', 'buy', 'fund', 'unvetted']);
});

test('slutstegets kandidater: senaste utlåtandet per bolag, mot kursen och ingångsnivån', () => {
  const now = Date.parse('2026-12-10T12:00:00Z'), at = days => new Date(now - days * 86400000).toISOString();
  const deep = (ticker, action, days, more = {}) => ({ source: 'deep_analysis', ticker, name: 'Bolag ' + ticker, action, created_at: at(days), price: 100, currency: 'SEK', ...more });
  const log = [deep('K.ST', 'KÖP', 3, { entry_price: 105 }), deep('K.ST', 'SÄLJ', 10), deep('H.ST', 'KÖP', 2, { entry_price: 95 }), deep('A.ST', 'AVVAKTA', 5, { entry_price: 90 }),
    deep('B.ST', 'AVVAKTA', 5, { entry_price: 90 }), deep('C.ST', 'AVVAKTA', 5), deep('G.ST', 'KÖP', 6), deep('S.ST', 'SÄLJ', 1), deep('O.ST', 'KÖP', 50),
    { ...deep('T.ST', 'KANDIDAT', 1), source: 'triage' }];
  const q = { 'K.ST': { price: 104 }, 'H.ST': { price: 99 }, 'A.ST': { price: 89 }, 'B.ST': { price: 92 }, 'C.ST': { price: 80 }, 'G.ST': {}, 'S.ST': { price: 1 } };
  const { list, vetted } = deepCandidates(log, q, { now, days: 45 });
  assert.deepEqual(list.map(c => c.ticker), ['S.ST', 'H.ST', 'K.ST', 'A.ST', 'B.ST', 'C.ST', 'G.ST']);   // nyast först, O.ST är för gammal
  assert.deepEqual(vetted, { 'H.ST': 'entry', 'K.ST': 'ok', 'A.ST': 'ok', 'B.ST': 'entry', 'C.ST': 'entry', 'G.ST': 'ok' });
  const k = list.find(c => c.ticker === 'K.ST'), b = list.find(c => c.ticker === 'B.ST');
  assert.deepEqual([k.verdict, k.price_now, k.entry_price, k.price_vs_entry_pct, k.can_buy_now, k.age_days, k.analysed], ['KÖP', 104, 105, -1, true, 3, '2026-12-07']);
  assert.deepEqual([b.can_buy_now, b.why_not, b.price_vs_entry_pct], [false, 'kursen är över ingångsnivån', 2.2]);
  assert.equal(list.find(c => c.ticker === 'C.ST').why_not, 'Avvakta utan ingångsnivå');
  assert.equal(list.find(c => c.ticker === 'S.ST').why_not, 'djupanalysen sa Sälj');
});
