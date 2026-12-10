// Orderlistan ur genomlysningen: modellen anger en målvikt per innehav, och appen räknar antal, belopp, avgift och kassa.
// Tidigare räknade modellen själv. Det stämde, men avgifterna saknades, småaffärer slank med och en del innehav
// fick ingen åtgärd alls.
// Ren JS utan nätverk, så att reglerna går att enhetstesta (test/orders.test.mjs). Laddas av appen:
//   <script src="shared/orders.js">   efter shared/fees.js. Kurser på nya köp och texten ligger i js/orders.js.

const ORDER_FEES = typeof module !== 'undefined' && module.exports ? require('./fees') : { cheapestCourtage, tradeFee };
const ORDER_MATCH_FUND = typeof module !== 'undefined' && module.exports ? require('./funds').matchFund : matchFund;

// holdings  = [{ ticker, name, fund, currency, rate, shares, price_sek, value_sek }]. fund = vanlig fond: handlas för ett
//             belopp och utan courtage. rate = kronor per enhet av handelsvalutan. value_sek null = kursen saknas.
// decisions = modellens poster [{ ticker, name, action, target_pct, note }]. target_pct är målvikten i procent av portföljen
//             efter affärerna, kassan och sparandet inräknade. Utan ticker är det ett köp där bolaget ska väljas i screenern,
//             eller en fond när namnet säger det (ORDER_FUND_NAME). Fonder köps utan courtage.
// fresh     = { TICKER: ett innehav med shares 0 } för köp av något som inte ägs. blocked = går inte att köpa.
// savings   = månadens sparande, som kommer utöver kassan.
// funds     = fondkandidaterna (pickFundCandidates i shared/funds.js). Ett köp utan ticker med en kandidats namn är den fonden.
// vetted    = null, eller slutstegets prövning av nya bolag: { TICKER: 'ok' | 'entry' }. Ett nytt bolag som inte är 'ok', och ett
//             köp utan ticker som inte är en kandidat, stryks då. Kandidaternas egna tickers är alltid prövade.
// → { rows, cash: { before, savings, sold, bought, fees, after }, total_after }, sälj först, sedan köp och sist det som behålls.
//   rows    = { ticker, name, fund, action, note, now_pct, after_pct, value_after, side: 'sell' | 'buy' | null, all, shares, held, amount, fee, courtage, later, known, asset_class, skipped }
//   later   = papperet är inte valt än, eller är en vanlig fond bland kandidaterna (known, med kandidatens asset_class)
//   skipped = varför det inte blev någon order: 'unnamed' (modellen nämnde inte innehavet), 'small' (under minsta affären, amount =
//             vad den hade blivit), 'direction' (målvikten går åt fel håll), 'target' (målvikt saknas), 'price' (kursen saknas), 'blocked',
//             'unvetted' (ingen djupanalys med Köp), 'entry' (kursen är över djupanalysens ingångsnivå) eller 'fund' (ingen av kandidaterna)
const ORDER_FUND_NAME = /fond|\betf\b|ucits/i;

// Ett köp utan ticker som är en börshandlad kandidat (guldcertifikaten) får kandidatens ticker, så att kursen hämtas.
const orderDecisions = (decisions, funds) => decisions.map(d => {
  if (String(d.ticker || '').trim() || !d.name) return d;
  const f = ORDER_MATCH_FUND(d.name, funds);
  return f && f.ticker ? { ...d, ticker: f.ticker } : d;
});

function orderPlan(holdings, decisions, { cash = 0, savings = 0, minTrade = 0, fresh = {}, funds = [], vetted = null } = {}) {
  const id = t => String(t || '').trim().toUpperCase(), total = holdings.reduce((s, h) => s + (h.value_sek || 0), 0) + cash;
  decisions = orderDecisions(decisions, funds);
  const named = new Map(); for (const d of decisions) if (id(d.ticker) && !named.has(id(d.ticker))) named.set(id(d.ticker), d);

  const row = (h, d, later) => {
    const value = h.value_sek || 0, held = h.shares || 0, action = d ? d.action : 'BEHÅLL', sell = action === 'SÄLJ' || action === 'MINSKA', buy = action === 'ÖKA' || action === 'KÖP';
    const out = { ticker: h.ticker, name: h.name, fund: !!h.fund, action, note: (d && d.note) || '', now_pct: value / total * 100, value_after: value, side: null, all: false, shares: 0, held, amount: 0, fee: 0, courtage: null, later,
      known: !!h.known, asset_class: h.known ? h.known.asset_class : null, skipped: null };
    const skip = (why, amount = 0) => ({ ...out, skipped: why, amount });
    if (!d) return skip('unnamed');
    if (!sell && !buy) return out;
    if (h.blocked) return skip('blocked');
    if (h.unvetted) return skip(h.unvetted);
    const target = d.target_pct == null || d.target_pct === '' ? NaN : Number(d.target_pct), all = action === 'SÄLJ' || (sell && target <= 0);
    if (!later && !(h.price_sek > 0)) return skip('price');
    if (!all && !isFinite(target)) return skip('target');
    const diff = all ? -value : target / 100 * (total + savings) - value, want = Math.abs(diff);
    if (diff > 0 !== buy) return skip('direction');
    if (want < minTrade) return skip('small', want);
    // Aktier handlas i hela antal. Fonder, och AI-fondernas bråkdelar av aktier, handlas för jämna hundralappar.
    const shares = later ? null : all ? held : Math.min(h.fund || held % 1 ? Math.round(want / 100) * 100 / h.price_sek : Math.round(want / h.price_sek), sell ? held : Infinity);
    if (shares === 0) return skip('small', want);
    const amount = later ? want : all ? value : shares * h.price_sek, currency = h.currency || 'SEK', rate = h.rate || 1;
    return { ...out, side: sell ? 'sell' : 'buy', all: sell && (all || shares === held), shares, amount, value_after: value + (sell ? -amount : amount),
      fee: ORDER_FEES.tradeFee(amount, currency, rate, h.fund), courtage: h.fund || later ? null : ORDER_FEES.cheapestCourtage(amount / rate, currency).name };
  };

  const own = new Set(holdings.map(h => id(h.ticker)));
  const check = t => !vetted || ORDER_MATCH_FUND(t, funds) || vetted[t] === 'ok' ? null : vetted[t] || 'unvetted';
  const later = d => {
    const f = ORDER_MATCH_FUND(d.name, funds);
    if (f) return row({ ticker: null, name: f.name, fund: true, known: f }, d, true);
    const fund = ORDER_FUND_NAME.test(d.name);
    return row({ ticker: null, name: d.name, fund, unvetted: vetted ? fund ? 'fund' : 'unvetted' : null }, d, true);
  };
  const rows = [...holdings.map(h => row(h, named.get(id(h.ticker)))),
    ...[...named].filter(([t]) => !own.has(t)).map(([t, d]) => row({ ...(fresh[t] || { ticker: t, name: d.name || t }), unvetted: check(t) }, d)).filter(r => /KÖP|ÖKA/.test(r.action)),
    ...decisions.filter(d => !id(d.ticker) && d.name && /KÖP|ÖKA/.test(d.action)).map(later)];
  const sum = (side, key) => rows.reduce((s, r) => s + (!side || r.side === side ? r[key] : 0), 0), fees = sum(null, 'fee');
  const money = { before: cash, savings, sold: sum('sell', 'amount'), bought: sum('buy', 'amount'), fees }, totalAfter = total + savings - fees;
  const order = r => r.side === 'sell' ? 0 : r.side === 'buy' ? 1 : 2;
  return { total_after: totalAfter, cash: { ...money, after: cash + savings + money.sold - money.bought - fees },
    rows: rows.map(r => ({ ...r, after_pct: r.value_after / totalAfter * 100 })).sort((a, b) => order(a) - order(b) || (a.side ? b.amount - a.amount : b.now_pct - a.now_pct)) };
}

// Slutstegets kandidater (js/final-step.js): djupanalysens senaste utlåtande per bolag, högst `days` dagar gammalt, mot kursen nu.
// decisions = beslutsloggen, quotes = { TICKER: { price } } i samma enhet som loggens kurs (Yahoos, även pence).
// Ett nytt bolag får köpas (vetted 'ok') när djupanalysen sa Köp och kursen inte är över ingångsnivån, eller sa Avvakta och kursen har
// nått nivån. Övriga Köp och Avvakta är 'entry'. Ett Köp utan ingångsnivå (från före 2026-12-10) räknas som prövat.
// → { list: [kandidat till modellen], vetted: { TICKER: 'ok' | 'entry' } }, nyaste utlåtandet först.
function deepCandidates(decisions, quotes, { now = Date.now(), days = 45 } = {}) {
  const r1 = v => Math.round(v * 10) / 10, seen = new Set(), list = [], vetted = {};
  for (const d of [...decisions].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))) {
    const t = String(d.ticker || '').trim().toUpperCase(), at = Date.parse(d.created_at);
    if (d.source !== 'deep_analysis' || !t || seen.has(t) || !(now - at <= days * 86400000)) continue;
    seen.add(t);
    const q = quotes[t] || quotes[d.ticker] || {}, price = q.price != null && isFinite(q.price) ? +q.price : null, entry = d.entry_price > 0 ? +d.entry_price : null;
    const below = entry == null || price == null ? null : price <= entry;
    const can = d.action === 'KÖP' ? below !== false : d.action === 'AVVAKTA' && below === true;
    const why = can ? null : d.action === 'SÄLJ' ? 'djupanalysen sa Sälj' : d.action === 'AVVAKTA' && entry == null ? 'Avvakta utan ingångsnivå'
      : price == null ? 'kursen gick inte att hämta' : d.action === 'KÖP' || d.action === 'AVVAKTA' ? 'kursen är över ingångsnivån' : `djupanalysen sa ${d.action}`;
    if (d.action === 'KÖP' || d.action === 'AVVAKTA') vetted[t] = can ? 'ok' : 'entry';
    list.push({ ticker: d.ticker, name: d.name || d.ticker, verdict: d.action, analysed: new Date(at).toISOString().slice(0, 10), age_days: Math.floor((now - at) / 86400000),
      price_then: d.price != null ? +d.price : null, price_now: price, currency: d.currency || null, entry_price: entry,
      price_vs_entry_pct: entry && price ? r1((price / entry - 1) * 100) : null, horizon_months: d.horizon_months || null, can_buy_now: can, ...(why ? { why_not: why } : {}), note: d.note || null });
  }
  return { list, vetted };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { orderPlan, orderDecisions, deepCandidates, ORDER_FUND_NAME };
}
