// Uppföljningen i AI:ns träffsäkerhet: utfall i kronor, jämförelseindex efter instrumenttyp, triagen mot de bolag den valde
// bort, CIO-råden per tillgångsslag och Avvakta mot ingångsnivån. Ren JS utan nätverk, så att reglerna går att enhetstesta
// (test/track.test.mjs). Laddas av appen: <script src="shared/track.js">. Hämtningen och vyn ligger i js/decisions.js.
//
// En serie är { t: [ms], c: [stängning], ccy }, äldst först. t är slutet av handelsdagen, så att ett beslut under dagen
// räknas från samma dags stängning. fx = { SEK: serie i kronor per dollar, EUR: euro per dollar, … }.

const TRACK_HORIZONS = [['1m', 30, '1 mån'], ['3m', 91, '3 mån'], ['6m', 182, '6 mån']];
const TRACK_MONTH_DAYS = 365.25 / 12; // djupanalysens horisont anges i månader
const TRACK_BENCH_CCY = { '^OMX': 'SEK', '^OMXC25': 'DKK', '^OMXH25': 'EUR', 'OBX.OL': 'NOK', '^GSPTSE': 'CAD', '^STOXX50E': 'EUR', '^GSPC': 'USD',
  ACWI: 'USD', EEM: 'USD', 'GC=F': 'USD', 'SI=F': 'USD' };
const TRACK_MINOR = { GBp: 'GBP', GBX: 'GBP', ZAc: 'ZAR', ILA: 'ILS', ZAX: 'ZAR' };
const trackCcy = c => !c ? null : TRACK_MINOR[c] || String(c).toUpperCase();

function trackAt(s, ms) {
  if (!s) return null;
  for (let i = 0; i < s.t.length; i++) if (s.t[i] >= ms && s.c[i] != null) return s.c[i];
  return null;
}
function trackLast(s) {
  if (!s) return null;
  for (let i = s.c.length - 1; i >= 0; i--) if (s.c[i] != null) return s.c[i];
  return null;
}
// Kronor per enhet av valutan, vid ms eller senast (ms = null). Pence och pund har samma kurs: kvoterna tar ut hundradelen.
function sekRate(fx, ccy, ms) {
  const c = trackCcy(ccy);
  if (!c) return null;
  if (c === 'SEK') return 1;
  const per = x => x === 'USD' ? 1 : ms == null ? trackLast(fx[x]) : trackAt(fx[x], ms);
  const a = per('SEK'), b = per(c);
  return a > 0 && b > 0 ? a / b : null;
}
// Värdet i kronor vid ms, eller senast.
function trackSek(s, ccy, fx, ms) {
  const p = ms == null ? trackLast(s) : trackAt(s, ms), r = sekRate(fx, ccy, ms);
  return p != null && r != null ? p * r : null;
}
const trackRet = (v, v0) => v != null && v0 > 0 ? v / v0 - 1 : null;

// Jämförelseindex efter vad papperet är: guld mot guldpriset, fonder mot världsindex (eller sin marknad när namnet säger
// det), räntor utan index, aktier mot sin börs. info = { name, kind } (kind ur holdingContent när den finns).
function decisionBenchmark(ticker, info = {}) {
  const t = String(ticker || ''), n = String(info.name || ''), kind = info.kind || null;
  const fundLike = ['fond', 'etf', 'certifikat'].includes(kind) || /^0P/i.test(t) || /\b(fond|fund|etf|etc|etn|ucits|index|physical)\b/i.test(n);
  if (fundLike) {
    if (/guld|gold|ädelmetall/i.test(n)) return 'GC=F';
    if (/silver/i.test(n)) return 'SI=F';
    if (/ränt|obligation|bond|penningmarknad|treasur|likvid|money market/i.test(n)) return null;
    if (/sverige|swed|avanza zero|omx/i.test(n)) return '^OMX';
    if (/europa|europe|euro stoxx/i.test(n)) return '^STOXX50E';
    if (/emerging|tillväxtmarknad/i.test(n)) return 'EEM';
    if (/\b(usa|s&p|amerika|nasdaq)\b/i.test(n)) return '^GSPC';
    return 'ACWI';
  }
  const suf = ((t.match(/\.[A-Z]+$/i) || [''])[0]).toUpperCase();
  return { '.ST': '^OMX', '.CO': '^OMXC25', '.HE': '^OMXH25', '.OL': 'OBX.OL', '.TO': '^GSPTSE', '.V': '^GSPTSE' }[suf] || (suf ? '^STOXX50E' : '^GSPC');
}

// Utfall per beslut i kronor: utveckling sedan beslutet, mot index och vid 1/3/6 mån när de nåtts. "Mot index" = papperets
// utveckling minus indexets, båda i kronor. Träff = rätt riktning mot index. Indexets nivå vid beslutet används bara om
// beslutet sparades med samma index som gäller nu. Har beslutet en egen horisont (djupanalysens horizon_months) räknas det
// också där, i out.own: { months, pending, due } före och { months, excess, hit } efter.
// d = { ticker, name, currency, price, created_at, direction, benchmark, bench_price, horizon_months }, hist = { symbol: serie }.
function decisionOutcome(d, hist, fx, now = Date.now()) {
  const bench = decisionBenchmark(d.ticker, d), s = hist[d.ticker], b = bench ? hist[bench] : null;
  const ccy = trackCcy(d.currency) || (s && s.ccy), bccy = TRACK_BENCH_CCY[bench] || (b && b.ccy);
  const t0 = Date.parse(d.created_at), r0 = sekRate(fx, ccy, t0), br0 = sekRate(fx, bccy, t0);
  const p0 = d.price != null && r0 != null ? d.price * r0 : null;
  const braw = bench === d.benchmark && d.bench_price != null ? d.bench_price : trackAt(b, t0), b0 = braw != null && br0 != null ? braw * br0 : null;
  const sinceStock = trackRet(trackSek(s, ccy, fx, null), p0), sinceBench = trackRet(trackSek(b, bccy, fx, null), b0);
  const out = { bench, sinceStock, sinceBench, sinceExcess: sinceStock != null && sinceBench != null ? sinceStock - sinceBench : null, h: {} };
  const at = days => {
    const due = t0 + days * 86400000;
    if (now < due) return { pending: Math.ceil((due - now) / 86400000), due };
    const rs = trackRet(trackSek(s, ccy, fx, due), p0), rb = trackRet(trackSek(b, bccy, fx, due), b0);
    const excess = rs != null && rb != null ? rs - rb : null;
    return { excess, hit: excess != null && d.direction ? d.direction * excess > 0 : null };
  };
  for (const [k, days] of TRACK_HORIZONS) out.h[k] = at(days);
  const months = Math.round(+d.horizon_months);
  if (months > 0) out.own = { months, ...at(months * TRACK_MONTH_DAYS) };
  return out;
}

// Avvakta och Köp med ingångsnivå: har kursen nått nivån sedan beslutet, och hur långt är det kvar? I papperets egen valuta.
// → { entry, reached (ms eller null), distance (senaste kurs / nivån − 1) } eller null.
function entryStatus(d, s) {
  if (!(d.entry_price > 0) || !s) return null;
  const t0 = Date.parse(d.created_at), last = trackLast(s);
  let reached = null;
  for (let i = 0; i < s.t.length; i++) if (s.t[i] >= t0 && s.c[i] != null && s.c[i] <= d.entry_price) { reached = s.t[i]; break; }
  return { entry: d.entry_price, reached, distance: last != null ? last / d.entry_price - 1 : null };
}

// Triagens val mot bolagen den valde bort, lika viktat och i kronor. t = { ts, picks: [ticker], gross: [ticker] }.
// → { since, h: { '1m': … } } där varje del är { picks, skipped, diff, n: [val, bortvalda] } eller { pending }.
function triageFollowUp(t, hist, fx, now = Date.now()) {
  const up = x => String(x).toUpperCase(), chosen = new Set(t.picks.map(up));
  const skipped = t.gross.filter(x => !chosen.has(up(x)));
  const group = (list, ms) => {
    const r = list.map(x => hist[x] && trackRet(trackSek(hist[x], hist[x].ccy, fx, ms), trackSek(hist[x], hist[x].ccy, fx, t.ts))).filter(v => v != null);
    return { n: r.length, avg: r.length ? r.reduce((a, v) => a + v, 0) / r.length : null };
  };
  const row = ms => { const a = group(t.picks, ms), b = group(skipped, ms);
    return { picks: a.avg, skipped: b.avg, diff: a.avg != null && b.avg != null ? a.avg - b.avg : null, n: [a.n, b.n] }; };
  const out = { since: row(null), h: {} };
  for (const [k, days] of TRACK_HORIZONS) { const due = t.ts + days * 86400000; out.h[k] = now < due ? { pending: Math.ceil((due - now) / 86400000) } : row(due); }
  return out;
}

// CIO-råden per tillgångsslag mot svensk kort ränta. days = [{ date, allocation (cioAllocation), rf (svensk 3-månadersränta i
// procent den dagen) }]. Aktier följs med världsindex (ACWI) och guld med guldpriset, båda i kronor. Långa räntor följs med en
// lång svensk räntefond, eftersom Yahoo saknar ett svenskt obligationsindex: hist[CIO_LONG_RATES] = serie i kronor med
// fondens andelsvärde, och label = vad den heter. Saknas den hoppas raden över. Övervikt är rätt när tillgångsslaget slog
// räntan, undervikt när det inte gjorde det. Neutral räknas inte. Säkra dollarn: Ja är rätt när dollarn föll mot kronan, Nej
// när den steg.
const CIO_LONG_RATES = 'SE_RATES_LONG';
const CIO_TRACKED = [['Aktier', 'equities', 'ACWI', 'världsindex (ACWI) i kronor', 'USD'],
  ['Långa räntor', 'rates_long', CIO_LONG_RATES, 'en lång svensk räntefond, efter avgift', 'SEK'],
  ['Guld', 'gold', 'GC=F', 'guldpriset i kronor', 'USD']];
function cioFollowUp(days, hist, fx, now = Date.now()) {
  const dirOf = { 'ÖVERVIKT': 1, 'UNDERVIKT': -1, NEUTRAL: 0, JA: -1, NEJ: 1 };
  const one = (label, proxy, stanceOf, excessOf) => {
    const stances = {}, h = {};
    for (const day of days) { const s = stanceOf(day.allocation); if (s) stances[s] = (stances[s] || 0) + 1; }
    for (const [k, n] of TRACK_HORIZONS) {
      let calls = 0, hits = 0, sum = 0, pending = 0;
      for (const day of days) {
        const dir = dirOf[stanceOf(day.allocation)];
        if (!dir) continue;
        const t0 = Date.parse(day.date), due = t0 + n * 86400000;
        if (now < due) { pending++; continue; }
        const ex = excessOf(t0, due, n, day);
        if (ex == null) continue;
        calls++; if (dir * ex > 0) hits++; sum += dir * ex;
      }
      h[k] = { calls, hits, alpha: calls ? sum / calls : null, pending };
    }
    return { what: label, proxy, stances, h };
  };
  const rows = CIO_TRACKED.filter(([, , sym]) => sym !== CIO_LONG_RATES || hist[sym]).map(([label, key, sym, proxy, ccy]) => one(label, (hist[sym] && hist[sym].label) || proxy, a => a && a[key],
    (t0, due, n, day) => { const r = trackRet(trackSek(hist[sym], ccy, fx, due), trackSek(hist[sym], ccy, fx, t0)); return r == null ? null : r - (day.rf || 0) / 100 * n / 365; }));
  rows.push(one('Säkra dollarn', 'dollarn mot kronan', a => a && a.usd_hedge, (t0, due) => trackRet(sekRate(fx, 'USD', due), sekRate(fx, 'USD', t0))));
  return rows;
}

// Avanzas fondgraf (/_api/fund-guide/chart/{id}/{period}): dataSerie = [{ x: dagens början i ms, y: utveckling i procent sedan
// periodens början }] → serie i kronor med andelsvärdet räknat från 100, t = dagens slut som i de andra serierna. null om
// grafen har färre än två punkter.
function avanzaChartSeries(dataSerie, label = null) {
  const p = (Array.isArray(dataSerie) ? dataSerie : []).filter(q => q && Number.isFinite(q.x) && Number.isFinite(q.y));
  return p.length < 2 ? null : { t: p.map(q => q.x + 86399999), c: p.map(q => 100 + q.y), ccy: 'SEK', label };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { TRACK_HORIZONS, TRACK_MONTH_DAYS, CIO_LONG_RATES, TRACK_BENCH_CCY, trackCcy, trackAt, trackLast, sekRate, trackSek, decisionBenchmark, decisionOutcome, entryStatus, triageFollowUp, cioFollowUp, avanzaChartSeries };
}
