// Enhetstester för uppföljningen i AI:ns träffsäkerhet (shared/track.js). Kurserna är påhittade.
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const T = createRequire(import.meta.url)('../shared/track.js');

const DAY = 86400000, T0 = Date.parse('2026-01-05T00:00:00Z'), NOW = T0 + 100 * DAY;
// Daglig serie över 101 dagar: f(i) = kursen dag i. t = slutet av dagen.
const series = (f, ccy) => ({ t: Array.from({ length: 101 }, (_, i) => T0 + i * DAY + DAY - 1), c: Array.from({ length: 101 }, (_, i) => f(i)), ccy });
const near = (a, b) => Math.abs(a - b) < 1e-9;

test('utfallet räknas i kronor, även indexets', () => {
  // Aktien i dollar går från 100 till 110 på 30 dagar och står sedan still. Dollarn faller från 10 till 9 kronor dag 30.
  // S&P 500 står still i dollar. I kronor: aktien −1 %, indexet −10 %, alltså 9 procentenheter bättre.
  const hist = { AAPL: series(i => i < 30 ? 100 : 110, 'USD'), '^GSPC': series(() => 5000, 'USD') };
  const fx = { SEK: series(i => i < 30 ? 10 : 9, 'SEK') };
  const d = { ticker: 'AAPL', currency: 'USD', price: 100, created_at: new Date(T0 + 3600000).toISOString(), direction: 1, benchmark: '^GSPC', bench_price: 5000 };
  const o = T.decisionOutcome(d, hist, fx, NOW);
  assert.ok(near(o.sinceStock, -0.01) && near(o.sinceBench, -0.1) && near(o.sinceExcess, 0.09), JSON.stringify(o));
  assert.ok(o.h['1m'].hit === true && near(o.h['1m'].excess, 0.09) && o.h['6m'].pending > 0, JSON.stringify(o.h));
  // Ett sälj som gick bättre än index är en miss.
  assert.equal(T.decisionOutcome({ ...d, direction: -1 }, hist, fx, NOW).h['1m'].hit, false);
});

test('pence och pund: samma kurs mot kronan', () => {
  const hist = { 'BA.L': series(i => i < 10 ? 1000 : 1100, 'GBp'), '^STOXX50E': series(() => 1, 'EUR') };
  const fx = { SEK: series(() => 10, 'SEK'), GBP: series(() => 0.8, 'GBP'), EUR: series(() => 0.9, 'EUR') };
  const o = T.decisionOutcome({ ticker: 'BA.L', currency: 'GBp', price: 1000, created_at: new Date(T0).toISOString(), direction: 1, benchmark: '^STOXX50E' }, hist, fx, NOW);
  assert.ok(near(o.sinceStock, 0.1) && near(o.sinceBench, 0), JSON.stringify(o));
});

test('jämförelseindex efter vad papperet är', () => {
  const b = (t, name, kind) => T.decisionBenchmark(t, { name, kind });
  assert.deepEqual([b('0P0001ECQR.ST', 'Avanza Global'), b('0P00005U1J.ST', 'Avanza Zero'), b('4GLD.DE', 'Xetra-Gold ETC'), b('SGBX.L', 'WisdomTree Physical Swiss Gold'),
    b('0P1.ST', 'Spiltan Räntefond Sverige'), b('X', 'Kort räntefond', 'fond'), b('VOLV-B.ST', 'Volvo B'), b('AAPL'), b('GFI', 'Gold Fields'), b('NOVO-B.CO', 'Novo Nordisk B'), b('EXSA.DE', 'iShares STOXX Europe 600 UCITS ETF')],
    ['ACWI', '^OMX', 'GC=F', 'GC=F', null, null, '^OMX', '^GSPC', '^GSPC', '^OMXC25', '^STOXX50E']);
  // Ett äldre beslut på en fond sparades mot OMXS30. Nu gäller världsindex, och den sparade nivån används inte.
  const hist = { '0P1.ST': series(i => 100 + i, 'SEK'), ACWI: series(() => 50, 'USD') }, fx = { SEK: series(() => 10, 'SEK') };
  const o = T.decisionOutcome({ ticker: '0P1.ST', name: 'Global Indexfond', currency: 'SEK', price: 100, created_at: new Date(T0).toISOString(), direction: 1, benchmark: '^OMX', bench_price: 2500 }, hist, fx, NOW);
  assert.ok(o.bench === 'ACWI' && near(o.sinceBench, 0) && near(o.sinceStock, 1), JSON.stringify(o));
  // Räntefonder har inget index och räknas inte som träff eller miss.
  const r = T.decisionOutcome({ ticker: '0P2.ST', name: 'Räntefond Kort', currency: 'SEK', price: 100, created_at: new Date(T0).toISOString(), direction: 1 }, { '0P2.ST': series(() => 101, 'SEK') }, fx, NOW);
  assert.ok(r.bench === null && r.sinceExcess === null && r.h['1m'].hit === null && near(r.sinceStock, 0.01), JSON.stringify(r));
});

test('Avvakta mot ingångsnivån', () => {
  const s = series(i => 100 - i / 2, 'SEK'); // 100 → 50
  const at = T.entryStatus({ entry_price: 80, created_at: new Date(T0).toISOString() }, s);
  assert.ok(at.reached === s.t[40] && near(at.distance, 50 / 80 - 1), JSON.stringify(at));
  const not = T.entryStatus({ entry_price: 40, created_at: new Date(T0).toISOString() }, s);
  assert.ok(not.reached === null && near(not.distance, 0.25));
  assert.equal(T.entryStatus({ entry_price: null, created_at: new Date(T0).toISOString() }, s), null);
});

test('triagens val mot de bortvalda', () => {
  // Valda: A +20 %, B 0 %. Bortvalda: C +5 %, D −5 %, E saknar kurser. Allt i kronor.
  const up = p => series(i => i < 20 ? 100 : 100 * (1 + p), 'SEK');
  const hist = { A: up(0.2), B: up(0), C: up(0.05), D: up(-0.05) }, fx = { SEK: series(() => 10, 'SEK') };
  const r = T.triageFollowUp({ ts: T0 + 3600000, picks: ['A', 'b'.toUpperCase()], gross: ['A', 'B', 'C', 'D', 'E'] }, hist, fx, NOW);
  assert.ok(near(r.since.picks, 0.1) && near(r.since.skipped, 0) && near(r.since.diff, 0.1) && r.since.n.join() === '2,2', JSON.stringify(r.since));
  assert.ok(near(r.h['1m'].diff, 0.1) && r.h['6m'].pending > 0, JSON.stringify(r.h));
});

test('CIO-råden per tillgångsslag mot svensk kort ränta', () => {
  // Världsindex +10 % i dollar på 30 dagar, guldet står still, dollarn står still. Räntan 3,65 % ger 0,3 % på 30 dagar.
  const hist = { ACWI: series(i => i < 30 ? 100 : 110, 'USD'), 'GC=F': series(() => 2000, 'USD') }, fx = { SEK: series(() => 10, 'SEK') };
  const day = (n, equities, gold, usd_hedge) => ({ date: new Date(T0 + n * DAY).toISOString().slice(0, 10), rf: 3.65, allocation: { equities, gold, usd_hedge } });
  const rows = T.cioFollowUp([day(0, 'UNDERVIKT', 'ÖVERVIKT', 'JA'), day(1, 'NEUTRAL', 'NEUTRAL', 'NEJ'), day(80, 'ÖVERVIKT', 'UNDERVIKT', null)], hist, fx, NOW);
  const [eq, gold, usd] = rows, m1 = r => r.h['1m'];
  // Undervikt i aktier dag 0 var fel (aktierna slog räntan), neutral dag 1 räknas inte, dag 80 har inte nått en månad.
  assert.deepEqual([m1(eq).calls, m1(eq).hits, m1(eq).pending, eq.stances], [1, 0, 1, { 'UNDERVIKT': 1, NEUTRAL: 1, 'ÖVERVIKT': 1 }]);
  assert.ok(near(m1(eq).alpha, -(0.1 - 0.003)), String(m1(eq).alpha));
  // Övervikt i guld var fel (guldet slog inte räntan): −0,3 %.
  assert.ok(m1(gold).calls === 1 && m1(gold).hits === 0 && near(m1(gold).alpha, -0.003));
  // Dollarn stod still: varken Ja eller Nej blev rätt.
  assert.deepEqual([usd.what, m1(usd).calls, m1(usd).hits], ['Säkra dollarn', 2, 0]);
});

test('djupanalysens egen horisont', () => {
  // Köp med horisont 2 månader: aktien +10 % efter dag 30, indexet står still. Två månader = 61 dagar, nått dag 100.
  const hist = { 'VOLV-B.ST': series(i => i < 30 ? 100 : 110, 'SEK'), '^OMX': series(() => 2500, 'SEK') }, fx = { SEK: series(() => 10, 'SEK') };
  const d = { ticker: 'VOLV-B.ST', currency: 'SEK', price: 100, created_at: new Date(T0).toISOString(), direction: 1, benchmark: '^OMX', horizon_months: 2 };
  const o = T.decisionOutcome(d, hist, fx, NOW);
  assert.ok(o.own.months === 2 && o.own.hit === true && near(o.own.excess, 0.1), JSON.stringify(o.own));
  // Horisont 36 månader har inte nåtts, och utan horisont finns ingen.
  const far = T.decisionOutcome({ ...d, horizon_months: 36 }, hist, fx, NOW).own;
  assert.ok(far.months === 36 && far.due === T0 + 36 * T.TRACK_MONTH_DAYS * DAY && far.pending > 900, JSON.stringify(far));
  assert.equal(T.decisionOutcome({ ...d, horizon_months: null }, hist, fx, NOW).own, undefined);
});

test('långa räntor följs med en räntefond ur Avanzas fondgraf', () => {
  // Avanzas graf: utveckling i procent sedan periodens början. Fonden +1 % på 30 dagar, räntan 3,65 % ger 0,3 %.
  const pts = Array.from({ length: 101 }, (_, i) => ({ x: T0 + i * DAY, y: i < 30 ? 0 : 1 }));
  const long = T.avanzaChartSeries(pts, 'AMF Räntefond Lång i kronor, efter avgift');
  assert.ok(long.ccy === 'SEK' && long.c[0] === 100 && long.c[50] === 101 && long.t[0] === T0 + DAY - 1);
  assert.equal(T.avanzaChartSeries([{ x: T0, y: 0 }]), null);
  const hist = { ACWI: series(() => 100, 'USD'), 'GC=F': series(() => 2000, 'USD'), [T.CIO_LONG_RATES]: long }, fx = { SEK: series(() => 10, 'SEK') };
  const day = { date: new Date(T0).toISOString().slice(0, 10), rf: 3.65, allocation: { equities: 'NEUTRAL', rates_long: 'ÖVERVIKT', gold: 'NEUTRAL', usd_hedge: null } };
  const rows = T.cioFollowUp([day], hist, fx, NOW);
  assert.deepEqual(rows.map(r => r.what), ['Aktier', 'Långa räntor', 'Guld', 'Säkra dollarn']);
  const lr = rows[1].h['1m'];
  assert.ok(rows[1].proxy.startsWith('AMF') && lr.calls === 1 && lr.hits === 1 && near(lr.alpha, 0.01 - 0.003), JSON.stringify(rows[1]));
  // Utan fonden saknas raden.
  const { [T.CIO_LONG_RATES]: _, ...noLong } = hist;
  assert.ok(!T.cioFollowUp([day], noLong, fx, NOW).some(r => r.what === 'Långa räntor'));
});
