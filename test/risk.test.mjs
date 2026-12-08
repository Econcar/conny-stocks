// Enhetstester för portföljens risk (shared/risk.js). Påhittade kurser där svaret går att räkna ut för hand.
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const { riskDrawdowns, riskWorstMonth, portfolioRisk } = createRequire(import.meta.url)('../shared/risk.js');

// 520 vardagar från måndagen den 1 januari 2024.
const DAYS = []; for (let t = Date.UTC(2024, 0, 1); DAYS.length < 520; t += 864e5) if (new Date(t).getUTCDay() % 6) DAYS.push(new Date(t).toISOString().slice(0, 10));
const line = f => ({ dates: DAYS, closes: DAYS.map((_, i) => f(i)) });
const wave = i => 100 * Math.exp(0.05 * Math.sin(i / 9)); // svänger, men står på samma nivå på sikt
// Faller 20 % på tio dagar (dag 100–110), ligger still och är tillbaka dag 200.
const dip = i => i <= 100 ? 100 : i <= 110 ? 100 - 2 * (i - 100) : i < 200 ? 80 : 100;
const ONE = line(() => 1), STOCK = { Aktier: 1 };
const h = (key, value, series, currency = 'SEK', classes = STOCK) => ({ key, value, currency, classes, series });
const risk = (holdings, more = {}) => portfolioRisk({ holdings, fx: { USD: ONE }, world: line(wave), gold: line(() => 100), ...more });

test('största nedgången: djup, datum och när den hämtats in', () => {
  const r = risk([h('A', 1000, line(dip))]);
  assert.deepEqual(r.drawdowns, [{ pct: -20, from: DAYS[100], to: DAYS[110], recovered: DAYS[200], world_pct: r.drawdowns[0].world_pct }]);
  assert.equal(r.drawdowns[0].world_pct, Math.round((wave(110) / wave(100) - 1) * 1000) / 10);
  assert.deepEqual([r.worst_month.month, r.from, r.own_history_pct], [DAYS[105].slice(0, 7), DAYS[0], 100]);
  const open = riskDrawdowns(['a', 'b', 'c', 'd', 'e'], [1, 0.9, 1, 0.7, 0.8]); // den pågående är störst
  assert.deepEqual(open.map(d => [Math.round(d.pct * 100), d.from, d.to, d.recovered]), [[-30, 'c', 'd', null], [-10, 'a', 'b', 'c']]);
  assert.deepEqual(riskWorstMonth(['2024-01-30', '2024-01-31', '2024-02-28', '2024-03-01', '2024-03-29'], [1, 2, 1.5, 9, 1.8]), { month: '2024-02', pct: -0.25 });
});

test('högst tre nedgångar, och bara de på minst fem procent', () => {
  const falls = [[50, 0.94], [100, 0.9], [150, 0.97], [200, 0.8], [250, 0.85]], f = i => (falls.find(([d]) => i >= d && i < d + 20) || [0, 1])[1];
  assert.deepEqual(risk([h('A', 1, line(f))]).drawdowns.map(d => d.pct), [-20, -15, -10]);
  assert.deepEqual(risk([h('A', 1, line(i => i === 50 ? 0.96 : 1))]).drawdowns, []);
});

test('allt räknas i kronor, och kassan dämpar', () => {
  const flatUsd = h('A', 1000, line(() => 50), 'USD'), usd = line(dip);
  assert.equal(risk([flatUsd], { fx: { USD: usd } }).drawdowns[0].pct, -20); // aktien står still, dollarn faller
  assert.equal(risk([{ ...flatUsd, currency: 'PLN' }], { fx: { USD: usd } }).drawdowns.length, 0); // okänd valuta: utan växelkurs
  const half = risk([h('A', 1000, line(dip))], { cash: 1000 }).drawdowns[0].pct;
  assert.ok(half < -10 && half > -11, 'hälften kassa: ' + half);
});

test('dagens vikter gäller hela vägen, så det som stigit mest väger lika mycket när det föll', () => {
  // A tiodubblas efter sitt fall. Med dagens antal aktier hade fallet bara synts som ett par procent.
  const r = risk([h('A', 1000, line(i => dip(i) * (i < 300 ? 1 : 1 + (i - 300) / 24))), h('B', 1000, line(() => 10))]);
  assert.ok(r.drawdowns[0].pct < -10 && r.drawdowns[0].pct > -11, JSON.stringify(r.drawdowns));
  assert.equal(r.holdings.A.risk_share_pct, 100); assert.equal(r.holdings.B.volatility_pct, 0); assert.equal(r.holdings.B.max_drawdown_pct, 0);
});

test('följer portföljen världsindex är känsligheten 1, och med dubbla rörelser 2', () => {
  const same = risk([h('A', 1000, line(wave))]), twice = risk([h('A', 1000, line(i => wave(i) ** 2))]);
  assert.equal(same.beta_world, 1); assert.equal(twice.beta_world, 2); assert.equal(same.volatility_pct, same.world.volatility_pct);
  assert.ok(Math.abs(twice.volatility_pct - 2 * same.volatility_pct) < 0.2);
  // En svensk fond prissätts före New Yorks stängning och släpar en dag. Dag för dag ser den då oberoende ut av världsindex.
  let seed = 7; const walk = [100]; while (walk.length < 520) { seed = seed * 16807 % 2147483647; walk.push(walk[walk.length - 1] * (1 + (seed / 2147483647 - 0.5) / 25)); }
  const lagging = risk([h('A', 1000, line(i => walk[Math.max(0, i - 1)]))], { world: line(i => walk[i]) }).beta_world;
  assert.ok(lagging > 0.8 && lagging < 1, 'eftersläpande fond: ' + lagging);
});

test('före första kursen räknas innehavet som sitt tillgångsslag', () => {
  const world = line(dip), late = { dates: DAYS.slice(300), closes: DAYS.slice(300).map(() => 10) };
  const only = (classes, series = null) => risk([h('A', 1000, series, 'SEK', classes)], { world, gold: line(i => i < 400 ? 100 : 70) });
  assert.equal(only(STOCK).drawdowns[0].pct, -20); assert.equal(only(STOCK).own_history_pct, 0);
  assert.equal(only({ Guld: 1 }).drawdowns[0].pct, -30);
  assert.equal(only({ 'Korta räntor': 1 }).drawdowns.length, 0);
  assert.equal(only({ Aktier: 0.5, 'Långa räntor': 0.5 }).drawdowns[0].pct, -10.5); // halva rörelsen varje dag: 99/100 · 97/98 · … · 81/82
  const r = only(STOCK, late); assert.equal(r.drawdowns[0].pct, -20); assert.equal(r.own_history_pct, 42); assert.equal(r.holdings.A.max_drawdown_pct, 0);
  assert.ok(!('volatility_pct' in only(STOCK).holdings.A)); // inget eget att mäta
});

test('fel i kursdatan och helgdagar stör inte', () => {
  const pence = risk([h('A', 1000, line(i => i === 250 ? 1 : 100))]); // en dag i pund i stället för pence
  assert.deepEqual(pence.drawdowns, []);
  // Krypto handlas även på helger. Det får inte tunna ut svängningarna i resten.
  const weekend = []; for (let t = Date.parse(DAYS[0]); t <= Date.parse(DAYS[519]); t += 864e5) weekend.push(new Date(t).toISOString().slice(0, 10));
  const alone = risk([h('A', 1e6, line(wave))]), withCrypto = risk([h('A', 1e6, line(wave)), h('KRYPTO', 0.001, { dates: weekend, closes: weekend.map(() => 5) })]);
  assert.equal(withCrypto.volatility_pct, alone.volatility_pct); assert.equal(withCrypto.own_history_pct, 100);
});

test('utan historik finns inget svar att gissa', () => {
  const a = h('A', 1000, line(dip));
  assert.equal(risk([a], { world: null }), null); assert.equal(risk([a], { fx: {} }), null); assert.equal(risk([]), null); assert.equal(risk([{ ...a, value: null }]), null);
  assert.equal(risk([a], { world: { dates: DAYS.slice(-50), closes: DAYS.slice(-50).map(() => 1) } }), null);
});
