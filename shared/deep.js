// Djupanalysens räkningar: historiska multiplar med växelkursen vid varje bokslut, snittmultiplar och kursen vid snittet,
// branschens råvara, jämförelsen med en global indexfond i kronor och jämförelsebolagen. Ren JS utan nätverk, så att
// reglerna går att enhetstesta (test/deep.test.mjs). Laddas av appen: <script src="shared/deep.js">. Hämtningen ligger i
// js/deep-analysis.js.

const dR = (v, dec) => v == null || !isFinite(v) ? null : Math.round(v * 10 ** dec) / 10 ** dec;

// Månadskurser för valutor: { SEK: { '2025-09': 10.52, … }, DKK: { … } } = enheter per dollar vid månadens slut (Yahoos
// SEK=X, DKK=X). Dollarn själv behövs inte. Saknas månaden gäller närmast föregående, högst två månader bakåt.
function deepFxAt(fxMonths, ccy, month) {
  if (ccy === 'USD') return 1;
  const m = fxMonths && fxMonths[ccy];
  if (!m) return null;
  let [y, mo] = month.split('-').map(Number);
  for (let i = 0; i < 3; i++) {
    const v = m[`${y}-${String(mo).padStart(2, '0')}`];
    if (v > 0) return v;
    if (--mo < 1) { mo = 12; y--; }
  }
  return null;
}
// En enhet `from` = k enheter `to` vid månadens slut.
function deepRate(fxMonths, from, to, month) {
  if (!from || !to) return null;
  if (from === to) return 1;
  const a = deepFxAt(fxMonths, to, month), b = deepFxAt(fxMonths, from, month);
  return a > 0 && b > 0 ? a / b : null;
}

// Multiplar per räkenskapsår, räknade på kursen vid bokslutsmånadens slut. Rapporterar bolaget i en annan valuta räknas
// bokslutet om med växelkursen samma månad, så att multiplarna finns även då.
// ann       = { currency (rapportvalutan), rows: [{ period, NetIncome, FreeCashFlow, … }] } ur Yahoos fundamentals-timeseries
// monthClose= { 'YYYY-MM': kurs } i noteringens enhet (pence i London)
// trade     = { ccy, div }: handelsvalutan och hur många kursenheter det går på den (London: GBP, 100)
// sharesNow = dagens börsvärde / kurs i huvudvaluta. Ett depåbevis kan vara flera aktier (Shell: två) eller en del av en.
// Utan antal aktier i snitt under året används medelvärdet av årets början och slut.
function deepHistory(ann, monthClose, trade, sharesNow, fxMonths) {
  if (!ann || !ann.rows || !ann.rows.length) return null;
  const ccy = trade && trade.ccy, div = (trade && trade.div) || 1, mn = v => v == null || !isFinite(v) ? null : Math.round(v / 1e6);
  const count = (r, prev) => r.DilutedAverageShares || (r.OrdinarySharesNumber ? (r.OrdinarySharesNumber + ((prev && prev.OrdinarySharesNumber) || r.OrdinarySharesNumber)) / 2 : null);
  const latest = ann.rows.map(r => count(r)).filter(Boolean).pop(), ratio = latest && sharesNow ? latest / sharesNow : 1;
  const perPaper = ratio >= 1.5 ? Math.round(ratio) : ratio <= 0.67 ? 1 / Math.round(1 / ratio) : 1;
  return ann.rows.map((r, i) => {
    const month = r.period.slice(0, 7), k = ann.currency && ccy ? deepRate(fxMonths, ann.currency, ccy, month) : null;
    const px = k != null && monthClose ? monthClose[month] : null, shares = (count(r, ann.rows[i - 1]) || 0) / perPaper || null;
    const ebitda = r.EBITDA != null ? r.EBITDA : r.EBIT != null && r.ReconciledDepreciation != null ? r.EBIT + r.ReconciledDepreciation : null;
    const mcap = px != null && shares ? px / div * shares : null; // i handelsvalutan
    const ev = mcap != null && r.NetDebt != null ? mcap + r.NetDebt * k : null;
    return {
      fiscal_year_end: r.period,
      revenue_mn: mn(r.TotalRevenue != null ? r.TotalRevenue : r.OperatingRevenue), net_income_mn: mn(r.NetIncome), fcf_mn: mn(r.FreeCashFlow),
      capex_mn: mn(r.CapitalExpenditure), sbc_mn: mn(r.StockBasedCompensation), ebitda_mn: mn(ebitda),
      net_debt_mn: mn(r.NetDebt), interest_expense_mn: mn(r.InterestExpense), eps: shares && r.NetIncome != null ? dR(r.NetIncome / shares, 2) : null,
      fcf_to_net_income_pct: r.FreeCashFlow != null && r.NetIncome > 0 ? dR(r.FreeCashFlow / r.NetIncome * 100, 1) : null,
      price_at_fy_end: dR(px, 2),
      ...(k != null && k !== 1 ? { fx_report_to_trade: dR(k, 4) } : {}),
      pe: mcap && r.NetIncome > 0 ? dR(mcap / (r.NetIncome * k), 1) : null,
      fcf_yield_pct: mcap && r.FreeCashFlow != null ? dR(r.FreeCashFlow * k / mcap * 100, 1) : null,
      ev_ebitda: ev != null && ebitda > 0 ? dR(ev / (ebitda * k), 1) : null
    };
  });
}

// Dagens multiplar mot snittet och medianen i historiken, och kursen där dagens tal skulle möta dem. Medianen tål ett
// enstaka udda år bättre (AstraZeneca 2022: P/E 63 mot 28–35 de andra åren).
// now = { price (som noterad), pe, ev, mcap, ev_ebitda, fcf_yield_pct }: EV och börsvärde i handelsvalutan.
// Ett snitt kräver minst två år. P/E och EV/EBITDA räknas bara på år med vinst, FCF-yield på alla år.
function historyValuation(history, now) {
  const rows = history || [], n = now || {};
  const stat = (key, positive) => {
    const v = rows.map(r => r[key]).filter(x => x != null && isFinite(x) && (!positive || x > 0)).sort((a, b) => a - b), h = v.length >> 1;
    return v.length >= 2 ? { avg: v.reduce((s, x) => s + x, 0) / v.length, median: v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2, years: v.length } : null;
  };
  const pe = stat('pe', true), ev = stat('ev_ebitda', true), fy = stat('fcf_yield_pct', false);
  if (!pe && !ev && !fy) return null;
  const p = n.price;
  const atPe = m => p > 0 && m && n.pe > 0 ? p * m / n.pe : null;
  const atEv = m => {
    if (!(p > 0 && m && n.ev_ebitda > 0 && n.ev != null && n.mcap > 0)) return null;
    const mcap = m * (n.ev / n.ev_ebitda) - (n.ev - n.mcap); // EBITDA × multipeln, minus nettoskulden
    return mcap > 0 ? p * mcap / n.mcap : null;
  };
  const atFy = m => p > 0 && m > 0 && n.fcf_yield_pct > 0 ? p * n.fcf_yield_pct / m : null;
  const at = k => ({ pe: dR(atPe(pe && pe[k]), 2), ev_ebitda: dR(atEv(ev && ev[k]), 2), fcf_yield: dR(atFy(fy && fy[k]), 2) });
  const val = k => ({ pe: pe && dR(pe[k], 1), ev_ebitda: ev && dR(ev[k], 1), fcf_yield_pct: fy && dR(fy[k], 1) });
  return {
    years: Math.max(...[pe, ev, fy].filter(Boolean).map(x => x.years)),
    average: val('avg'), median: val('median'),
    now: { pe: dR(n.pe, 1), ev_ebitda: dR(n.ev_ebitda, 1), fcf_yield_pct: dR(n.fcf_yield_pct, 1) },
    price_at_average: at('avg'), price_at_median: at('median')
  };
}

// Råvaran som styr branschen (Yahoos industry) → [Yahoo-symbol, namn]. Ingen träff = ingen råvara.
const DEEP_COMMODITIES = [
  [/^Gold$/i, 'GC=F', 'guld, dollar per uns'],
  [/^Silver$/i, 'SI=F', 'silver, dollar per uns'],
  [/^Other Precious Metals/i, 'PL=F', 'platina, dollar per uns'],
  [/^Copper$|^Other Industrial Metals/i, 'HG=F', 'koppar, dollar per pund'],
  [/^Aluminum$/i, 'ALI=F', 'aluminium, dollar per ton'],
  [/^Steel$/i, 'HRC=F', 'varmvalsat stål i USA, dollar per short ton'],
  [/^Oil & Gas (E&P|Integrated|Drilling|Equipment|Refining|Midstream)/i, 'BZ=F', 'brentolja, dollar per fat'],
  [/^Uranium$/i, 'U-UN.TO', 'Sprott Physical Uranium Trust i kanadensiska dollar, följer uranpriset'],
  [/^Lumber/i, 'LBR=F', 'timmer, dollar per 1 000 board feet']
];
function deepCommodity(industry) {
  const hit = DEEP_COMMODITIES.find(([re]) => re.test(String(industry || '').trim()));
  return hit ? { symbol: hit[1], name: hit[2] } : null;
}
// Månadskurser, äldst först → läget nu mot de senaste fem åren.
function commodityBlock(closes) {
  const c = (closes || []).filter(x => x != null && isFinite(x));
  if (c.length < 13) return null;
  const last = c[c.length - 1], five = c.slice(-61), lo = Math.min(...five), hi = Math.max(...five);
  const back = m => c.length > m ? dR((last / c[c.length - 1 - m] - 1) * 100, 1) : null;
  return { price: dR(last, 2), change_3m_pct: back(3), change_1y_pct: back(12), change_3y_pct: back(36),
    low_5y: dR(lo, 2), high_5y: dR(hi, 2), position_in_5y_range_pct: hi > lo ? Math.round((last - lo) / (hi - lo) * 100) : null };
}

// Aktien mot en global indexfond, båda i kronor. stock och index = månadsvärden i kronor, äldst först och för samma
// månader. Avkastning utan utdelningar.
function vsIndexFund(stock, index) {
  const n = Math.min(stock.length, index.length);
  if (n < 13) return null;
  const s = stock.slice(-n), x = index.slice(-n);
  const ret = (a, m) => a.length > m && a[a.length - 1 - m] > 0 ? dR((a[a.length - 1] / a[a.length - 1 - m] - 1) * 100, 1) : null;
  const dd = a => { let peak = a[0], worst = 0; for (const v of a) { peak = Math.max(peak, v); worst = Math.min(worst, v / peak - 1); } return dR(worst * 100, 1); };
  const out = {};
  for (const [k, m] of [['1y', 12], ['3y', 36], ['5y', 60]]) if (n > m) out[`return_${k}_pct`] = { stock: ret(s, m), index_fund: ret(x, m) };
  const w = Math.min(n, 61);
  out[`max_drawdown_${w > 37 ? '5y' : w > 13 ? '3y' : '1y'}_pct`] = { stock: dd(s.slice(-w)), index_fund: dd(x.slice(-w)) };
  return out;
}

// Jämförelsebolag ur screenern: de största i samma bransch, i dollar, utan bolaget självt och utan samma bolag på en annan
// börs. quotes = Yahoo-rader { symbol, shortName, longName, marketCap, currency, averageDailyVolume3Month }.
// perUsd = { SEK: 10.3, GBP: 0.77, … }. Börsvärdet är i huvudvalutan även när kursen är i pence. Namnen jämförs på de första
// tio tecknen, eftersom Yahoo kortar och fyller ut dem olika på olika börser ('GE Aerospace                  R'). Ibland har
// noteringen på den andra börsen ett helt annat namn. Då avgör börsvärdet: inom en halv procent är det samma bolag.
function pickPeers(quotes, ticker, name, perUsd, max = 5) {
  const norm = s => String(s || '').toLowerCase().replace(/\b(ab|publ|inc|corp(oration)?|ltd|plc|asa|oyj|sa|nv|ag|se|co|holdings?|group|class [ab]|ser\.? [ab]|ord|sh)\b/g, '').replace(/[^a-z0-9]/g, '').slice(0, 10);
  const minor = { GBp: 'GBP', GBX: 'GBP', ZAc: 'ZAR', ILA: 'ILS' };
  const usd = q => { const c = minor[q.currency] || String(q.currency || '').toUpperCase(), r = c === 'USD' ? 1 : (perUsd || {})[c]; return q.marketCap > 0 && r > 0 ? q.marketCap / r : null; };
  const self = norm(name), best = new Map();
  for (const q of quotes || []) {
    const key = norm(q.longName || q.shortName || q.symbol), cap = usd(q);
    if (!cap || !key || String(q.symbol).toUpperCase() === String(ticker).toUpperCase() || (self && key === self)) continue;
    const had = best.get(key);
    if (!had || (q.averageDailyVolume3Month || 0) > (had.q.averageDailyVolume3Month || 0)) best.set(key, { q, cap });
  }
  const vol = x => x.q.averageDailyVolume3Month || 0, kept = [];
  for (const x of [...best.values()].sort((a, b) => b.cap - a.cap)) {
    const twin = kept.findIndex(k => Math.abs(k.cap / x.cap - 1) < 0.005);
    if (twin < 0) kept.push(x); else if (vol(x) > vol(kept[twin])) kept[twin] = x;
  }
  return kept.slice(0, max).map(({ q, cap }) => ({ ...q, market_cap_usd_bn: dR(cap / 1e9, 1) }));
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { deepFxAt, deepRate, deepHistory, historyValuation, deepCommodity, commodityBlock, vsIndexFund, pickPeers };
}
