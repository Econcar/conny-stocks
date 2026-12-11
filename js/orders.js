// conny-stocks · Orderlistan överst i genomlysningen: kurser på nya köp, kontrollen mot profilen och texten. Antal,
// belopp och avgifter räknas i shared/orders.js.
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.

// Köp av något som inte ägs: kurs, valuta och innehåll, i samma form som pmHoldings. En ticker utan kurs kommer inte med.
async function freshHoldings(tickers) {
  if(!tickers.length) return {};
  const [q, info] = await Promise.all([fetchQuotesChunked(tickers), fetchHoldingInfo(tickers)]), ccy = t => normPriceCurrency(q[t].currency);
  const found = tickers.filter(t => q[t] && q[t].price != null && q[t].currency), fx = await getFxRates([...new Set(found.map(t => ccy(t).ccy))]);
  return Object.fromEntries(found.filter(t => fx[ccy(t).ccy] != null).map(t => {
    const { ccy: currency, div } = ccy(t), rate = fx[currency], i = info[t] || {}, name = i.langtNamn || t, content = holdingContent(name, currency, null, i);
    return [t, { ticker: t, name, long_name: i.langtNamn || null, currency, rate, shares: 0, price_sek: q[t].price / div * rate, value_sek: 0, content, fund: content.kind === 'fond',
      blocked: content.kind === 'etf' && !t.includes('.') }]; // amerikanska börshandlade fonder får inte säljas till privatpersoner i EU
  }));
}

// decisions = modellens poster, holdings ur pmHoldings eller pmFundHoldings. profile = null för AI-fonder och modellportföljer.
// funds = fondkandidaterna (js/funds.js), vetted = slutstegets prövning av nya bolag (orderPlan i shared/orders.js).
// → orderlistan som Markdown. Den sparas med genomlysningen, eftersom kurserna är andra i morgon.
// cash = alla likvida medel, sparkonto = den del av dem som ligger på sparkontot utanför ISK.
async function reviewOrders(decisions, { holdings, cash, sparkonto = 0, profile, cio, risk, hist, pricedAt, funds = [], vetted = null }) {
  const list = orderDecisions(decisions.filter(d => d && typeof d === 'object').map(d => ({ ...d, action: normAction(d.action), target_pct: d.target_pct == null ? null : parseFloat(String(d.target_pct).replace(',', '.')) })).filter(d => d.action), funds), minTrade = (profile && profile.min_trade_sek) || 0, savings = (profile && profile.monthly_sek) || 0;
  const own = new Set(holdings.map(h => h.ticker.toUpperCase())), news = [...new Set(list.filter(d => d.ticker && /KÖP|ÖKA/.test(d.action)).map(d => String(d.ticker).trim().toUpperCase()).filter(t => !own.has(t)))];
  const fresh = await freshHoldings(news);
  // Ett guldcertifikat bland kandidaterna är guld, vad Yahoo än kallar det.
  for(const [t, h] of Object.entries(fresh)) { const f = matchFund(t, funds); if(f) fresh[t] = { ...h, name: f.name, content: { ...h.content, kind: 'certifikat', label: f.category || h.content.label, classes: { [f.asset_class]: 1 }, sectors: {}, companies: [] } }; }
  const plan = orderPlan(holdings.map(h => ({ ...h, fund: !!h.content && h.content.kind === 'fond', price_sek: h.shares ? h.value_sek / h.shares : null })), list, { cash, savings, minTrade, fresh, funds, vetted });

  // Portföljen efter affärerna. En fond bland kandidaterna räknas till sitt tillgångsslag. Övriga köp som väljs senare är
  // aktier, eller en fond när namnet säger det. En räntefond räknas till räntorna och svänger inte med världsindex.
  const by = new Map([...holdings, ...Object.values(fresh)].map(h => [h.ticker, h]));
  const laterContent = r => ({ kind: r.fund ? 'fond' : 'aktie', label: '', sectors: {}, currencies: r.known ? { SEK: 1 } : {}, companies: [],
    classes: r.known ? { [r.asset_class]: 1 } : r.fund && /ränt|obligation|penningmarknad|statspapper|likvid|money market|\bbond/i.test(r.name) ? { [rateClass(r.name)]: 1 } : { Aktier: 1 } });
  const after = plan.rows.filter(r => r.value_after > 0).map(r => ({ ...(r.later ? { ticker: r.name, name: r.name, currency: 'SEK', content: laterContent(r) } : by.get(r.ticker)), value_sek: r.value_after }));
  const left = Math.max(0, plan.cash.after), content = holdingsContent(after, left), targets = profileTargets(profile, content, cio && cio.allocation);
  const riskAfter = risk && plan.rows.some(r => r.side) ? await holdingsRisk(after, left, hist).catch(() => null) : null;
  const cap = profile && profile.max_stock_pct, over = cap ? after.filter(h => h.content && h.content.kind === 'aktie' && h.value_sek / plan.total_after * 100 > cap).map(h => h.name) : [];
  return orderText({ plan, minTrade, targets, profile, companies: directCompanies(after), over, risk, riskAfter, pricedAt, sparkonto });
}

// Fast mellanslag, så att enheten inte hamnar ensam på nästa rad.
const orderNum = v => fmtSekNum(v, v > 0 && v < 10 ? 1 : 0), orderPct = v => orderNum(v) + '\u00a0%', orderKr = v => fmtSekNum(v, 0).replace(/^-/, '−') + '\u00a0kr';
function orderText({ plan, minTrade, targets, profile, companies, over, risk, riskAfter, pricedAt, sparkonto = 0 }) {
  const cell = s => String(s || '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim(), n = v => fmtSekNum(v, Number.isInteger(v) ? 0 : 2);
  const order = r => r.later ? r.known ? 'Köp andelar' : r.fund ? 'Välj fond' : 'Välj bolag i screenern' : r.fund ? r.side === 'buy' ? 'Köp andelar' : r.all ? 'Sälj alla andelar' : 'Sälj andelar' : r.side === 'buy' ? `Köp ${n(r.shares)} st` : r.all ? `Sälj alla ${n(r.shares)}` : `Sälj ${n(r.shares)} av ${n(r.held)}`;
  const why = { small: r => minTrade && r.amount < minTrade ? `Struken: ${orderKr(r.amount)} är under din minsta affär` : 'Struken: räcker inte till en aktie', direction: () => 'Struken: målvikten går åt fel håll', target: () => 'Struken: målvikt saknas',
    price: () => 'Struken: kursen gick inte att hämta', blocked: () => 'Struken: amerikansk ETF, får inte säljas i EU', unnamed: () => '–',
    unvetted: () => 'Struken: ingen djupanalys med Köp', entry: () => 'Struken: kursen är över djupanalysens ingångsnivå', fund: () => 'Struken: inte en av fondkandidaterna' };
  const rows = plan.rows.map(r => `| ${cell(r.name)}${r.ticker && r.ticker !== r.name ? ` (${r.ticker})` : ''} | ${r.side ? `**${r.action}**` : r.action} | ${r.side ? `${orderNum(r.now_pct)}\u00a0→\u00a0${orderPct(r.after_pct)}` : orderPct(r.now_pct)} | ${
    r.side ? order(r) : r.skipped ? why[r.skipped](r) : '–'} | ${r.side ? orderKr(r.amount) : '–'} | ${r.side ? orderKr(r.fee) + (r.courtage ? ` (${r.courtage})` : '') : '–'} | ${r.skipped === 'unnamed' ? '_AI:n nämnde inte innehavet_' : cell(r.note)} |`);
  const m = plan.cash, trades = plan.rows.filter(r => r.side), sell = trades.filter(r => r.side === 'sell'), buy = trades.filter(r => r.side === 'buy');
  const parts = (targets || []).filter(t => t.target_pct), rest = sell.filter(r => r.value_after > 0 && r.value_after < minTrade);
  // Räcker inte kassan på kontot till köpen tas resten från sparkontot.
  const move = sparkonto > 0 ? Math.min(sparkonto, Math.max(0, sparkonto - m.after)) : 0, onSaving = sparkonto - move;
  const sum = [sparkonto ? `${orderKr(m.before - sparkonto)} på kontot + ${orderKr(sparkonto)} på sparkontot` : orderKr(m.before), m.savings && `+ månadens sparande ${orderKr(m.savings)}`, trades.length && `+ sålt ${orderKr(m.sold)} − köpt ${orderKr(m.bought)} − avgifter ${orderKr(m.fees)}`].filter(Boolean);

  const checks = [
    m.after < 0 && `Köpen kostar ${orderKr(-m.after)} mer än det finns pengar till.`,
    move > 0 && `Flytta ${orderKr(Math.ceil(move / 100) * 100)} från sparkontot till ISK före köpen. Det räknas som en insättning och beskattas med ISK-skatten.`,
    ...parts.filter(t => t.gap_pp).map(t => `${t.part} blir ${orderPct(t.now_pct)}, ${t.gap_pp < 0 ? 'över' : 'under'} målet ${t.target_pct.join('–')} % i din profil.`),
    profile && companies < profile.min_companies && `Du äger ${companies} bolag direkt efter affärerna, färre än dina ${profile.min_companies}.`,
    over.length && `Över ditt tak på ${fmtSekNum(profile.max_stock_pct, 0)} % för en enskild aktie: ${over.join(', ')}.`,
    rest.length && `Det som blir kvar är mindre än din minsta affär: ${rest.map(r => r.name).join(', ')}. Sälj allt eller behåll mer.`,
    sell.some(r => r.fund) && buy.length && 'Pengarna från sålda fonder kommer först efter några bankdagar.'
  ].filter(Boolean);

  return ['### Orderlista',
    `_Antal, belopp och avgifter är räknade av appen på kurserna ${new Date(pricedAt).toLocaleString('sv-SE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. Stäm av dem i Avanza före handel._`,
    ['| Innehav | Åtgärd | Vikt | Order | Belopp | Avgift | Varför |', '|---|---|---|---|---|---|---|', ...rows].join('\n'),
    [`**Kassan:** ${sum.length > 1 ? sum.join(' ') + ' = ' : ''}**${orderKr(m.after)}**, ${orderPct(Math.max(0, m.after) / plan.total_after * 100)} av portföljen${sparkonto && m.after > 0 ? `, varav ${orderKr(onSaving)} på sparkontot` : ''}.`,
      parts.length && `**Fördelningen efteråt:** ${parts.map(t => `${t.part} ${orderPct(t.now_pct)} (mål ${t.target_pct.join('–')} %)`).join(' · ')}.`,
      riskAfter && `**Risken efteråt:** största nedgången de senaste fem åren ${riskAfter.drawdowns[0] ? riskText(riskAfter.drawdowns[0].pct) : 'under 5 %'} (nu ${risk.drawdowns[0] ? riskText(risk.drawdowns[0].pct) : 'under 5 %'}), och ${riskText(riskShock(riskAfter))} om världsindex faller ${RISK_SHOCK} % (nu ${riskText(riskShock(risk))}).`
    ].filter(Boolean).join('\n\n'),
    checks.length && `**Att kontrollera:**\n${checks.map(c => '- ' + c).join('\n')}`].filter(Boolean).join('\n\n');
}
