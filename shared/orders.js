// Orderlistan ur genomlysningen: modellen anger en målvikt per innehav, och appen räknar antal, belopp, avgift och kassa.
// Tidigare räknade modellen själv. Det stämde, men avgifterna saknades, småaffärer slank med och en del innehav
// fick ingen åtgärd alls.
// Ren JS utan nätverk, så att reglerna går att enhetstesta (test/orders.test.mjs). Laddas av appen:
//   <script src="shared/orders.js">   efter shared/fees.js. Kurser på nya köp och texten ligger i js/orders.js.

const ORDER_FEES = typeof module !== 'undefined' && module.exports ? require('./fees') : { cheapestCourtage, tradeFee };

// holdings  = [{ ticker, name, fund, currency, rate, shares, price_sek, value_sek }]. fund = vanlig fond: handlas för ett
//             belopp och utan courtage. rate = kronor per enhet av handelsvalutan. value_sek null = kursen saknas.
// decisions = modellens poster [{ ticker, name, action, target_pct, note }]. target_pct är målvikten i procent av portföljen
//             efter affärerna, kassan och sparandet inräknade. Utan ticker är det ett köp där bolaget ska väljas i screenern,
//             eller en fond när namnet säger det (ORDER_FUND_NAME). Fonder köps utan courtage.
// fresh     = { TICKER: ett innehav med shares 0 } för köp av något som inte ägs. blocked = går inte att köpa.
// savings   = månadens sparande, som kommer utöver kassan.
// → { rows, cash: { before, savings, sold, bought, fees, after }, total_after }, sälj först, sedan köp och sist det som behålls.
//   rows    = { ticker, name, fund, action, note, now_pct, after_pct, value_after, side: 'sell' | 'buy' | null, all, shares, held, amount, fee, courtage, later, skipped }
//   later   = bolaget är inte valt än
//   skipped = varför det inte blev någon order: 'unnamed' (modellen nämnde inte innehavet), 'small' (under minsta affären, amount =
//             vad den hade blivit), 'direction' (målvikten går åt fel håll), 'target' (målvikt saknas), 'price' (kursen saknas) eller 'blocked'
const ORDER_FUND_NAME = /fond|\betf\b|ucits/i;

function orderPlan(holdings, decisions, { cash = 0, savings = 0, minTrade = 0, fresh = {} } = {}) {
  const id = t => String(t || '').trim().toUpperCase(), total = holdings.reduce((s, h) => s + (h.value_sek || 0), 0) + cash;
  const named = new Map(); for (const d of decisions) if (id(d.ticker) && !named.has(id(d.ticker))) named.set(id(d.ticker), d);

  const row = (h, d, later) => {
    const value = h.value_sek || 0, held = h.shares || 0, action = d ? d.action : 'BEHÅLL', sell = action === 'SÄLJ' || action === 'MINSKA', buy = action === 'ÖKA' || action === 'KÖP';
    const out = { ticker: h.ticker, name: h.name, fund: !!h.fund, action, note: (d && d.note) || '', now_pct: value / total * 100, value_after: value, side: null, all: false, shares: 0, held, amount: 0, fee: 0, courtage: null, later, skipped: null };
    const skip = (why, amount = 0) => ({ ...out, skipped: why, amount });
    if (!d) return skip('unnamed');
    if (!sell && !buy) return out;
    if (h.blocked) return skip('blocked');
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
  const rows = [...holdings.map(h => row(h, named.get(id(h.ticker)))),
    ...[...named].filter(([t]) => !own.has(t)).map(([t, d]) => row(fresh[t] || { ticker: t, name: d.name || t }, d)).filter(r => /KÖP|ÖKA/.test(r.action)),
    ...decisions.filter(d => !id(d.ticker) && d.name && /KÖP|ÖKA/.test(d.action)).map(d => row({ ticker: null, name: d.name, fund: ORDER_FUND_NAME.test(d.name) }, d, true))];
  const sum = (side, key) => rows.reduce((s, r) => s + (!side || r.side === side ? r[key] : 0), 0), fees = sum(null, 'fee');
  const money = { before: cash, savings, sold: sum('sell', 'amount'), bought: sum('buy', 'amount'), fees }, totalAfter = total + savings - fees;
  const order = r => r.side === 'sell' ? 0 : r.side === 'buy' ? 1 : 2;
  return { total_after: totalAfter, cash: { ...money, after: cash + savings + money.sold - money.bought - fees },
    rows: rows.map(r => ({ ...r, after_pct: r.value_after / totalAfter * 100 })).sort((a, b) => order(a) - order(b) || (a.side ? b.amount - a.amount : b.now_pct - a.now_pct)) };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { orderPlan, ORDER_FUND_NAME };
}
