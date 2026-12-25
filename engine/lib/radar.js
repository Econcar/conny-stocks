// Rapportradarn: samlar råvärdena bakom signalerna för svenska bolag som rapporterar inom 14 dagar,
// räknar poängen (shared/radar.js), låser den sista raden före rapporten och fyller i hur kursen gick efteråt.
// Ingen AI inblandad.
//
// Råvärdena sparas tillsammans med poängen, så att den går att räkna om. Tabellen: supabase-report-radar.sql. Se docs/beslutslogg.md.

const { yfetch } = require('./earnings');
const fi = require('./fi');
const store = require('./store');
const { RADAR_VERSION, radarScoreRow, radarOutcome, radarDaysSince } = require('../../shared/radar');

const WINDOW_DAYS = 14;        // så långt före rapporten börjar bolaget följas
const INSIDER_DAYS = 90;
const LOCK_LOOKBACK_DAYS = 10; // så länge försöker motorn låsa efter en missad körning
const CONCURRENCY = 5;
const INDEX = '^OMXSPI';       // hela Stockholmsbörsen utan utdelningar, som kurserna
const OUTCOME_DAYS = 130;      // 60 handelsdagar är knappt tre månader. Därefter ger motorn upp om en kurs saknas

// ── TradingView: ISIN och kvartalsresultat ──────────────────────────────────
// Ett enda anrop ger alla svenska bolag. ISIN behövs för FI:s register, som inte har några tickers (Yahoo
// känner inte till ISIN). Kvartalsresultaten tas härifrån, eftersom Yahoo bara ger fem kvartal och
// saknade ett av dem för två tredjedelar av bolagen (2026-12-25).
const tvToYahoo = (name) => name.replace(/[_. ]/g, '-').toUpperCase() + '.ST'; // VOLV_B → VOLV-B.ST
const TV_COLUMNS = ['name', 'isin', 'market_cap_basic', 'fiscal_period_end_fq', 'ebitda_fq_h', 'net_income_fq_h'];
const RESULT_QUARTERS = 8;

// De åtta senaste kvartalen i kronor, nyast först. EBITDA i första hand: nedskrivningar och omvärderade
// fastigheter syns inte där. Banker och investmentbolag har ingen EBITDA, där används nettoresultatet.
function parseResult({ fiscal_period_end_fq: end, ebitda_fq_h: ebitda, net_income_fq_h: net }) {
  for (const [kind, all] of [['ebitda', ebitda], ['nettoresultat', net]]) {
    const q = (Array.isArray(all) ? all : []).slice(0, RESULT_QUARTERS);
    if (end && q.length === RESULT_QUARTERS && q.every(Number.isFinite)) {
      return { kind, end: new Date(end * 1000).toISOString().slice(0, 10), quarters: q.map(Math.round) };
    }
  }
  return null;
}

// → Map: Yahoo-ticker → { isin, marketCap, result }
async function fetchListing() {
  const res = await fetch('https://scanner.tradingview.com/sweden/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ columns: TV_COLUMNS, range: [0, 3000] })
  });
  if (!res.ok) throw new Error(`TradingView HTTP ${res.status}`);
  const out = new Map();
  for (const r of (await res.json()).data || []) {
    if (!r.s.startsWith('OMXSTO:')) continue;
    const v = Object.fromEntries(TV_COLUMNS.map((c, i) => [c, r.d[i]]));
    out.set(tvToYahoo(v.name), { isin: v.isin ? v.isin.toUpperCase() : null, marketCap: v.market_cap_basic || null, result: parseResult(v) });
  }
  if (!out.size) throw new Error('TradingView gav inga bolag');
  return out;
}

// ── Prognosändringar ────────────────────────────────────────────────────────
const raw = (v) => (v && typeof v === 'object' ? (v.raw == null ? null : v.raw) : null);

// Yahoos earningsTrend → vinstprognosen nu och för 7–90 dagar sedan, per period (0q = innevarande
// kvartal, 0y = innevarande år …). null = ingen prognos.
function parseEstimates(trend) {
  const out = {};
  for (const t of trend || []) {
    const e = t.epsTrend || {}, r = t.epsRevisions || {}, a = t.earningsEstimate || {};
    if (!['0q', '+1q', '0y', '+1y'].includes(t.period) || raw(e.current) == null) continue;
    const past = (k) => raw(e[k]) || null; // Yahoo skriver exakt 0 när det inte fanns någon prognos då
    out[t.period] = {
      end: t.endDate || null, analysts: raw(a.numberOfAnalysts), currency: e.epsTrendCurrency || null,
      now: raw(e.current), d7: past('7daysAgo'), d30: past('30daysAgo'), d60: past('60daysAgo'), d90: past('90daysAgo'),
      up30: raw(r.upLast30days), down30: raw(r.downLast30days)
    };
  }
  return Object.keys(out).length ? out : null;
}

async function fetchEstimates(ticker) {
  const res = await yfetch((a) =>
    `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(ticker)}?modules=earningsTrend&crumb=${encodeURIComponent(a.crumb)}`);
  if (res.status === 404) return null; // Yahoo har inga analytikerdata för bolaget
  if (!res.ok) throw new Error(`quoteSummary HTTP ${res.status}`);
  const r = (((await res.json()).quoteSummary || {}).result || [])[0] || {};
  return parseEstimates((r.earningsTrend || {}).trend);
}

// Kronor per enhet av valutan, för insynsaffärer i annan valuta.
async function fetchFx(currencies) {
  const out = { SEK: 1 };
  const want = [...new Set(currencies)].filter((c) => /^[A-Z]{3}$/.test(c) && c !== 'SEK');
  if (!want.length) return out;
  const res = await yfetch((a) => 'https://query1.finance.yahoo.com/v7/finance/quote?symbols=' +
    encodeURIComponent(want.map((c) => c + 'SEK=X').join(',')) + '&crumb=' + encodeURIComponent(a.crumb));
  if (!res.ok) throw new Error(`valutakurser HTTP ${res.status}`);
  for (const q of ((await res.json()).quoteResponse || {}).result || []) if (q.regularMarketPrice) out[q.symbol.slice(0, 3)] = q.regularMarketPrice;
  return out;
}

// ── Koppling bolag → registren ──────────────────────────────────────────────
const mostCommon = (list) => {
  const n = new Map();
  for (const x of list) if (x) n.set(x, (n.get(x) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map((e) => e[0])[0] || null;
};

// Bolagets LEI (bolagets id hos FI). ISIN räcker inte: insynspersoner anger ibland ett gammalt ISIN
// från före en split, och A- och B-aktier har olika. Går inte ISIN att slå upp används exakt namn.
function findLei(company, trades, aggregate) {
  const name = fi.normName(company.name);
  return mostCommon(trades.filter((t) => company.isin && t.isin === company.isin).map((t) => t.lei)) ||
    mostCommon([...trades, ...aggregate].filter((x) => name && x.key === name).map((x) => x.lei));
}

// Insynsköp och sälj i kronor de senaste 90 dagarna. Affärer utanför handelsplats redovisas även för
// sig: de är ofta flyttar mellan egna bolag. skipped = affärer i en valuta utan kurs.
function insiderSummary(company, lei, trades, fx, from) {
  const mine = trades.filter((t) => t.date >= from && (lei ? t.lei === lei : company.isin && t.isin === company.isin));
  const out = { days: INSIDER_DAYS, buys: 0, sells: 0, buyers: 0, buy_sek: 0, sell_sek: 0, buy_off_sek: 0, sell_off_sek: 0, skipped: 0 };
  const buyers = new Set();
  for (const t of mine) {
    const rate = fx[t.currency];
    if (!rate) { out.skipped++; continue; }
    const key = t.sign > 0 ? 'buy' : 'sell';
    out[key + 's']++;
    out[key + '_sek'] += t.amount * rate;
    if (t.offMarket) out[key + '_off_sek'] += t.amount * rate;
    if (t.sign > 0) buyers.add(t.person);
  }
  out.buyers = buyers.size;
  for (const k of ['buy_sek', 'sell_sek', 'buy_off_sek', 'sell_off_sek']) out[k] = Math.round(out[k]);
  return out;
}

// Offentliga blankningspositioner nu och bakåt, i procent av aktierna. total = FI:s summa med även de
// små positionerna, där historik saknas. Bolag som aldrig blankats offentligt får 0, inte null.
function shortSummary(company, lei, shorts, today) {
  const names = new Set([fi.normName(company.name)]);
  const agg = shorts.aggregate.find((a) => lei && a.lei === lei) || shorts.aggregate.find((a) => names.has(a.key));
  if (agg) names.add(agg.key);
  names.delete('');
  const mine = shorts.positions.filter((p) => (company.isin && p.isin === company.isin) || names.has(p.key));
  const at = (d) => fi.shortLevel(mine, fi.addDays(today, -d));
  return { now: at(0), d30: at(30), d60: at(60), d90: at(90), total: agg ? agg.pct : 0 };
}

// ── Insamlingen ─────────────────────────────────────────────────────────────

// Bolag ur rapportkalendern som ska följas i dag. Flyttas ett datum ligger den gamla raden kvar en tid,
// därför gäller bara rader som kalendern skrivit om senaste dygnet, och den senast skrivna per bolag.
function pickCompanies(calendar, today) {
  const fresh = fi.addDays(today, -1), end = fi.addDays(today, WINDOW_DAYS);
  const byTicker = new Map();
  for (const r of calendar) {
    if (r.report_date <= today || r.report_date > end || r.updated_at.slice(0, 10) < fresh) continue;
    const cur = byTicker.get(r.ticker);
    if (!cur || r.updated_at > cur.updated_at) byTicker.set(r.ticker, r);
  }
  return [...byTicker.values()];
}

// Hämtar råvärdena. → { rows, failed } där failed = källor som föll helt eller för något bolag.
async function collect(companies, today) {
  const failed = new Set();
  const get = async (id, run, empty) => {
    try { return await run(); } catch (err) {
      console.error(`  Rapportradar, ${id}: ${err.message}`);
      failed.add(id);
      return empty;
    }
  };
  const [listing, trades, shorts] = await Promise.all([
    get('tradingview', fetchListing, null),
    get('insider', () => fi.fetchInsiderTrades(fi.addDays(today, -INSIDER_DAYS), today), null),
    get('short', fi.fetchShorts, null)
  ]);
  const fx = trades ? await get('valuta', () => fetchFx(trades.map((t) => t.currency)), { SEK: 1 }) : { SEK: 1 };

  const estimates = new Map(), noEstimate = new Set();
  let next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < companies.length) {
      const { ticker } = companies[next++];
      try {
        estimates.set(ticker, await fetchEstimates(ticker));
      } catch (err) {
        if (!noEstimate.size) console.error(`  Rapportradar, estimates (${ticker}, fler visas inte): ${err.message}`);
        noEstimate.add(ticker);
      }
    }
  }));
  if (noEstimate.size) failed.add('estimates');

  const from = fi.addDays(today, -INSIDER_DAYS);
  const rows = companies.map((c) => {
    const tv = (listing && listing.get(c.ticker)) || {};
    const company = { name: c.name, isin: tv.isin || null };
    const lei = findLei(company, trades || [], shorts ? shorts.aggregate : []);
    const missing = [];
    if (noEstimate.has(c.ticker)) missing.push('estimates');
    if (!listing) missing.push('result');
    if (!trades) missing.push('insider');
    if (!shorts) missing.push('short');
    const row = {
      ticker: c.ticker, as_of: today, report_date: c.report_date, estimate: c.estimate === true,
      name: c.name || '',
      market_cap: tv.marketCap || c.market_cap || null, // Yahoo saknar det för några (ASSA-B) och räknar ibland bara ett aktieslag (CORE-A)
      version: RADAR_VERSION,
      raw: {
        isin: company.isin, lei,
        result: tv.result || null,
        estimates: estimates.get(c.ticker) || null,
        insider: trades ? insiderSummary(company, lei, trades, fx, from) : null,
        short: shorts ? shortSummary(company, lei, shorts, today) : null,
        missing // källor som inte gick att hämta. null utan att stå här = källan har inget om bolaget
      }
    };
    return { ...row, ...radarScoreRow(row) };
  });
  return { rows, failed: [...failed] };
}

// ── Låsningen ───────────────────────────────────────────────────────────────

// Vilka rader ska låsas? Den sista före rapportdagen, för rapporter som passerat. Rapportdatumet ska
// vara bekräftat: kalendern skrev det på rapportdagen eller senare. Annars flyttades rapporten i sista
// stund, och raden hör till ett datum då inget hände. Rader från rapportdagen låses aldrig, eftersom
// motorn kan ha startat sent och kört efter rapporten. → [{ as_of, report_date, tickers }]
function pickLocks(radarRows, calendar, today) {
  const key = (r) => `${r.ticker}|${r.report_date}`;
  const confirmed = new Set(calendar.filter((r) => r.updated_at.slice(0, 10) >= r.report_date).map(key));
  const locked = new Set(radarRows.filter((r) => r.locked_at).map(key));
  const last = new Map();
  for (const r of radarRows) {
    const k = key(r);
    if (r.report_date > today || r.as_of >= r.report_date || locked.has(k) || !confirmed.has(k)) continue;
    if (!last.has(k) || r.as_of > last.get(k).as_of) last.set(k, r);
  }
  const groups = new Map();
  for (const r of last.values()) {
    const k = `${r.as_of}|${r.report_date}`;
    if (!groups.has(k)) groups.set(k, { as_of: r.as_of, report_date: r.report_date, tickers: [] });
    groups.get(k).tickers.push(r.ticker);
  }
  return [...groups.values()];
}

// ── Utfallet efter rapporten ────────────────────────────────────────────────

// Stängningskurser det senaste året till och med i går: [['2027-01-28', 101.5], …]. Dagens kurs är inte klar när motorn kör.
// null = Yahoo känner inte till aktien (avnoterad eller bytt ticker).
function parseCloses(json, today) {
  const r = (((json || {}).chart || {}).result || [])[0];
  if (!r) return null;
  const close = (((r.indicators || {}).quote || [])[0] || {}).close || [];
  const byDay = new Map();
  (r.timestamp || []).forEach((t, i) => {
    const day = new Date((t + ((r.meta || {}).gmtoffset || 0)) * 1000).toISOString().slice(0, 10);
    if (close[i] > 0 && day < today) byDay.set(day, close[i]);
  });
  return [...byDay].sort((a, b) => a[0].localeCompare(b[0]));
}

async function fetchCloses(ticker, today) {
  const res = await yfetch(() => `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1y&interval=1d`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`kurser HTTP ${res.status}`);
  return parseCloses(await res.json(), today);
}

// Vad ska fyllas i? Bara det som saknas och som det gått tillräckligt många handelsdagar för.
const missingOutcomes = (row, days) => [['ret_day', 0], ['ret_20d', 20], ['ret_60d', 60]]
  .filter(([id, n]) => row[id] == null && days >= n).map(([id]) => id);

// Fyller i utfallet för låsta rader. Ett ifyllt värde ändras aldrig. → { filled, failed }
async function fillOutcomes(today) {
  const rows = await store.readRadarOutcomes({ from: fi.addDays(today, -OUTCOME_DAYS), to: fi.addDays(today, -1) });
  if (!rows.length) return { filled: 0, failed: false };
  const index = await fetchCloses(INDEX, today);
  if (!index || !index.length) throw new Error(`Yahoo gav inga kurser för ${INDEX}`);
  const due = rows.map((row) => ({ row, ids: missingOutcomes(row, radarDaysSince(index, row.report_date)) })).filter((d) => d.ids.length);
  const noPrice = [];
  let filled = 0, errors = 0, next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < due.length) {
      const { row, ids } = due[next++];
      try {
        const got = radarOutcome(await fetchCloses(row.ticker, today) || [], index, row.report_date);
        const have = ids.filter((id) => got[id] != null);
        if (have.length < ids.length) noPrice.push(row.ticker);
        if (!have.length) continue;
        await store.setRadarOutcome(row, Object.fromEntries(have.flatMap((id) => [[id, got[id]], [id + '_ix', got[id + '_ix']]])));
        filled++;
      } catch (err) {
        if (!errors++) console.error(`  Rapportradar, utfall (${row.ticker}, fler visas inte): ${err.message}`);
      }
    }
  }));
  if (noPrice.length) console.log(`  Rapportradar: kurs saknas för utfallet i ${noPrice.join(', ')}.`);
  return { filled, failed: errors > 0 };
}

async function runReportRadar({ now = new Date() } = {}) {
  if (!(await store.radarTableExists())) {
    throw new Error('Tabellen report_radar saknas. Kör supabase-report-radar.sql i Supabase → SQL Editor först.');
  }
  const today = now.toISOString().slice(0, 10);
  const since = fi.addDays(today, -LOCK_LOOKBACK_DAYS);
  const calendar = await store.readCalendar({ from: since, to: fi.addDays(today, WINDOW_DAYS), suffix: '.ST' });

  // Låsningen först: den beror inte på datakällorna och ska gå igenom även när de ligger nere.
  const locks = pickLocks(await store.readRadarRows({ from: since, to: today }), calendar, today);
  let lockedCount = 0;
  for (const l of locks) { await store.lockRadarRows(l, now.toISOString()); lockedCount += l.tickers.length; }

  let outcome;
  try { outcome = await fillOutcomes(today); } catch (err) {
    console.error(`  Rapportradar, utfall: ${err.message}`);
    outcome = { filled: 0, failed: true };
  }
  const base = { locked: lockedCount, outcomes: outcome.filled };
  const late = outcome.failed ? ['utfall'] : [];

  const companies = pickCompanies(calendar, today);
  if (!companies.length) return { ...base, companies: 0, written: 0, failed: late };
  const { rows, failed } = await collect(companies, today);
  const count = (f) => rows.filter(f).length;
  console.log(`  Rapportradar: poäng för ${count((r) => r.score != null)}, kvartalsresultat för ${count((r) => r.raw.result)}, prognoser för ${count((r) => r.raw.estimates)} av ${rows.length}, insynsaffärer i ${count((r) => r.raw.insider && r.raw.insider.buys + r.raw.insider.sells)}, blankning i ${count((r) => r.raw.short && (r.raw.short.now || r.raw.short.d60 || r.raw.short.total))}, ${count((r) => !r.raw.isin)} utan ISIN.`);
  const written = await store.upsertRadarRows(rows);
  return { ...base, companies: companies.length, written, failed: [...failed, ...late] };
}

module.exports = {
  runReportRadar, collect, fetchCloses, parseCloses, missingOutcomes,
  parseEstimates, parseResult, tvToYahoo, findLei, insiderSummary, shortSummary, pickCompanies, pickLocks // för enhetstest
};
