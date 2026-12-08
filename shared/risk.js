// Portföljens risk: hur mycket dagens innehav hade fallit och svängt de senaste fem åren, i kronor. Innan det fanns fick
// modellen uppskatta ett möjligt värdetapp ur VIX och SKEW, och hittade på siffran.
// Ren JS utan nätverk, så att reglerna går att enhetstesta (test/risk.test.mjs). Laddas av appen:
//   <script src="shared/risk.js">   Kurserna hämtas i js/risk.js.
//
// - Vikterna är dagens, hela vägen bakåt. Med dagens antal aktier hade det som stigit mest nästan inte vägt något när
//   det föll, och risken sett för liten ut.
// - Kassan står still. Före ett innehavs första kurs (nya bolag, svenska fonder före mars 2022) räknas det som sitt
//   tillgångsslag: världsindex för aktier, guldpriset för guld och stillastående för räntor.
// - Svängningar och känslighet räknas på överlappande tvåveckorsperioder. Dag för dag ser en global indexfond ut att
//   bara följa världsindex till 80 %, eftersom den prissätts före New Yorks stängning. På två veckor blir det 99 %
//   (Avanza Global mot ACWI i kronor, mätt 2026-12-08).

const RISK_STEP = 10, RISK_YEAR = 260; // vardagar
const RISK_STILL = ['Korta räntor', 'Långa räntor', 'Företagsobligationer', 'Likvider'];
const riskPct = v => Math.round(v * 1000) / 10;

// En serie { dates, closes } på gemensamma dagar, med senast kända kurs buren framåt. null före den första.
function riskFill(dates, s) {
  let i = -1;
  return dates.map(d => { while (i + 1 < s.dates.length && s.dates[i + 1] <= d) i++; return i < 0 ? null : s.closes[i]; });
}
// Avkastning dag för dag. En kurs som tiodubblas eller faller 90 % på en dag är ett fel i kursdatan (pence mot pund).
const riskReturns = prices => prices.map((v, i) => { const p = i ? prices[i - 1] : null; if (v == null || !p) return null; const q = v / p; return q > 10 || q < 0.1 ? 0 : q - 1; });
const riskLevels = returns => { let v = 1; return returns.map(r => v *= 1 + (r || 0)); };

// Nedgångarna från topp till botten, störst först: [{ pct, from, to, recovered }]. recovered = när toppen nåddes igen, eller null.
function riskDrawdowns(dates, levels) {
  const out = []; let peak = levels[0], top = dates[0], cur = null;
  levels.forEach((v, i) => {
    if (v >= peak * (1 - 1e-9)) { if (cur) { out.push({ ...cur, recovered: dates[i] }); cur = null; } peak = v; top = dates[i]; return; }
    const pct = v / peak - 1;
    if (!cur) cur = { pct, from: top, to: dates[i], recovered: null };
    else if (pct < cur.pct) Object.assign(cur, { pct, to: dates[i] });
  });
  return (cur ? [...out, cur] : out).sort((a, b) => a.pct - b.pct);
}

// Den sämsta kalendermånaden: { month: '2025-03', pct }.
function riskWorstMonth(dates, levels) {
  const end = new Map(dates.map((d, i) => [d.slice(0, 7), levels[i]])), months = [...end.keys()];
  return months.slice(1).map((month, i) => ({ month, pct: end.get(month) / end.get(months[i]) - 1 })).sort((a, b) => a.pct - b.pct)[0] || null;
}

function riskCov(x, y) {
  const n = x.length, mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
  return x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / (n - 1);
}

// holdings = [{ key, value, currency, classes, series }], value i kronor, classes ur holdingContent (shared/holdings.js) och
//   series = { dates, closes } i handelsvalutan eller null. fx = { USD: serie, … } i kronor per enhet.
//   world = världsindex och gold = guldpriset, båda i dollar.
// → null utan historik, annars { from, own_history_pct, volatility_pct, beta_world, drawdowns, worst_month, world, holdings }.
//   own_history_pct = hur stor del av värdet och tiden som bygger på innehavens egna kurser.
//   drawdowns = de tre största nedgångarna på minst 5 %, med världsindex under samma tid.
//   holdings = { key: { volatility_pct, max_drawdown_pct, risk_share_pct } }. risk_share_pct = andel av portföljens svängningar.
function portfolioRisk({ holdings, cash = 0, fx = {}, world, gold }) {
  const priced = holdings.filter(h => h.value > 0), total = priced.reduce((s, h) => s + h.value, 0) + cash;
  if (!priced.length || !world || !fx.USD) return null;
  const weekday = d => new Date(d).getUTCDay() % 6 !== 0;
  const dates = [...new Set([world, ...priced.map(h => h.series)].flatMap(s => s ? s.dates : []))].filter(d => d >= world.dates[0] && weekday(d)).sort();
  if (dates.length < RISK_YEAR / 2) return null;
  const rates = new Map(), rate = c => { if (!rates.has(c)) rates.set(c, riskFill(dates, fx[c])); return rates.get(c); };
  const inSek = (s, c) => { const p = riskFill(dates, s); return c === 'SEK' || !fx[c] ? p : p.map((v, i) => v == null || rate(c)[i] == null ? null : v * rate(c)[i]); };
  const worldDay = riskReturns(inSek(world, 'USD')), goldDay = gold ? riskReturns(inSek(gold, 'USD')) : worldDay;

  const rows = priced.map(h => {
    const own = h.series ? riskReturns(inSek(h.series, h.currency)) : [], c = h.classes || {};
    const still = RISK_STILL.reduce((s, k) => s + (c[k] || 0), 0), au = c.Guld || 0;
    return { key: h.key, weight: h.value / total, own: own.filter(r => r != null), // obruten från första kursen
      day: dates.map((_, i) => own[i] != null ? own[i] : (1 - still - au) * (worldDay[i] || 0) + au * (goldDay[i] || 0)) };
  });
  const day = dates.map((_, i) => rows.reduce((s, r) => s + r.weight * r.day[i], 0));
  const levels = riskLevels(day), worldLevels = riskLevels(worldDay), at = d => dates.indexOf(d);
  const steps = returns => { const l = riskLevels(returns); return l.slice(RISK_STEP).map((v, i) => Math.log(v / l[i])); };
  const yearly = x => riskPct(Math.sqrt(riskCov(x, x) * RISK_YEAR / RISK_STEP));
  const p = steps(day), w = steps(worldDay), shares = rows.map(r => r.weight * riskCov(steps(r.day), p)), sum = shares.reduce((a, b) => a + b, 0);
  const deepest = l => { const d = riskDrawdowns(dates, l)[0]; return d ? riskPct(d.pct) : 0; }, month = riskWorstMonth(dates, levels), worldMonth = riskWorstMonth(dates, worldLevels);

  return {
    from: dates[0], own_history_pct: Math.round(rows.reduce((s, r) => s + r.weight * r.own.length, 0) / rows.reduce((s, r) => s + r.weight * (dates.length - 1), 0) * 100),
    volatility_pct: yearly(p), beta_world: Math.round(riskCov(p, w) / riskCov(w, w) * 100) / 100,
    drawdowns: riskDrawdowns(dates, levels).filter(d => d.pct <= -0.05).slice(0, 3).map(d => ({ ...d, pct: riskPct(d.pct), world_pct: riskPct(worldLevels[at(d.to)] / worldLevels[at(d.from)] - 1) })),
    worst_month: month && { month: month.month, pct: riskPct(month.pct) },
    world: { volatility_pct: yearly(w), max_drawdown_pct: deepest(worldLevels), worst_month_pct: worldMonth && riskPct(worldMonth.pct) },
    holdings: Object.fromEntries(rows.map((r, i) => [r.key, { risk_share_pct: sum > 0 ? riskPct(shares[i] / sum) : null,
      ...(r.own.length > RISK_YEAR / 4 ? { volatility_pct: yearly(steps(r.own)), max_drawdown_pct: deepest(riskLevels(r.own)) } : {}) }]))
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { riskDrawdowns, riskWorstMonth, portfolioRisk };
}
