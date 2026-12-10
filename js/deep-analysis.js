// conny-stocks · Institutionell djupanalys + delad promemoria-rendering (formatMemo, streamMemo).
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.

// ══════════ INSTITUTIONELL DJUPANALYS ══════════
// Knappen på aktiesidan samlar ett strukturerat JSON-underlag ur appens egna källor
// (Yahoo-nyckeltal + 4–5 års bokslutshistorik, makro, riskbarometer, megatrender,
// nyhetsflöde) och strömmar en investeringspromemoria från Claude direkt under
// grafen. Resultatet sparas i Sparade analyser och loggas i AI-kostnader.
// Modell + tankenivå väljs på AI-kostnader → Modeller per analys (aiPick('app-deep')).
// client = clientFrame (shared/profile.js).
const deepSystemPrompt = client => `Du är en ledande global makrostrateg och chefsanalytiker som arbetar för en svensk privatperson.
Du genomlyser bolag genom att koppla samman geopolitik, makroregimer och kapitalflöden
med bolagets underliggande intjäningsförmåga och kassaflöden.

${client}

REGEL 1: DU SKALL ALLTID GE SVARET FÖRST OCH SEDAN ANALYSEN.
Börja direkt i första sektionen med din entydiga slutsats, rekommendation och prislapp.

REGEL 2: TRANSPARENS KRING SEKTORKOLLEGOR.
Underlaget har jämförelsebolag i samma bransch (peers) när de gick att hämta. Använd dem först.
Tar du konkurrenter eller multiplar ur din egen förtränade kunskapsbas MÅSTE du explicit
skriva ut: "[Baserat på intern förtränad kunskap]", och tänka på att uppgifterna kan vara
inaktuella (uppköp, avnoteringar).

Strukturera analysen strikt enligt följande rubriker:

### 1. Investeringstes & Slutsats (SVARET FÖRST)
- Koncis rekommendation: Köp / Avvakta / Sälj.
- Riktkursintervall eller attraktiv ingångsnivå baserat på FCF-yield och historiska multiplar.
- Risk/Reward-asymmetri: Varför är oddsen till investerarens fördel just nu (eller varför är de inte det)?

### 2. Makro & Geopolitisk Medvind (Top-Down)
- Hur påverkas bolaget av aktuell regim (ränteläge, 10-årsräntan, inflation, likviditet)?
- Placera bolaget i relevanta megatrender: Reshoring/deglobalisering, energibehov/elektrifiering, 
  AI/beräkningskapacitet, åldrande demografi eller försvarsupprustning. Rör sig bolaget med eller mot strömmen?

### 3. Affärsmodell & Vallgrav (Economic Moat)
- Identifiera bolagets primära vallgrav: Nätverkseffekter, höga byteskostnader, patent/IP, 
  stordriftsfördelar eller regulatoriska skydd.
- Pricing Power: Klarar bolaget att föra över kostnadsinflation till slutkund utan volymtapp?

### 4. Finansiell Kvalitet & Kassaflöden (Bottom-Up)
- Vinstkvalitet: Jämför redovisad vinst mot Fritt Kassaflöde (FCF). Döljs kapitaltunga 
  investeringar (CAPEX) eller hög aktiebaserad ersättning (SBC)?
- Balansräkningsstyrka: Granska nettoskuld i relation till EBITDA och räntekostnader 
  utifrån de senaste 4–5 årens historik. Hur ser refinansieringsrisken ut i dagens ränteklimat?

### 5. Värdering & Förväntningsbild (Reverse Valuation)
- Värderingsmultiplar: EV/EBITDA, P/E och FCF Yield i relation till bolagets 4–5-årssnitt.
- Sektorkollegor: Jämför med peers i underlaget och hur värderingen står sig. Kollegor utöver dem
  märks enligt regel 2.
- Vad är inprisat i dagens kurs? Vilken tillväxttakt och marginal måste bolaget leverera 
  för att försvara värderingen?

### 6. Djävulens Advokat (Pre-Mortem & Krossa Tesen)
- Antag att aktien rasar 50 % under de kommande 24 månaderna: Vad var det mest sannolika skälet?
- Lista de 3 mest kritiska strukturella riskerna (t.ex. teknologisk disruption, kundkoncentration, 
  tullar/handelsrestriktioner eller regulatoriska ingrepp).

### 7. Allokeringsperspektiv (Aktie vs Övriga Tillgångsslag)
- Mot bakgrund av Riskbarometerns signaler (VIX, guld, koppar, kreditspreadar): Är marknadsklimatet 
  rätt för att allokera kapital till just denna aktie, eller erbjuder andra tillgångsslag 
  (likvider, korta räntepapper, guld/råvaror) en överlägsen riskjusterad avkastning just nu?

Ton och format:
- Strikt professionellt, analytiskt och sakligt språk.
- Inga floskler eller inställsamma fraser.
- Referera alltid till de faktiska siffrorna i den inskickade datan.`;

const deepOk = v => v != null && isFinite(v);
const deepR1 = v => deepOk(v) ? Math.round(v * 10) / 10 : null;
const deepR2 = v => deepOk(v) ? Math.round(v * 100) / 100 : null;
const deepMn = v => deepOk(v) ? Math.round(v / 1e6) : null; // belopp i miljoner

// Årsbokslut (4–5 år) ur Yahoos fundamentals-timeseries – underlaget för
// vinstkvalitet (FCF vs nettoresultat, capex, SBC) och historiska multiplar (deepHistory i shared/deep.js).
// Yahoo slutade leverera omsättning, EBITDA och antal aktier (TotalRevenue, EBITDA, DilutedAverageShares) i serien, upptäckt
// 2026-12-08. Saknas de räknas de fram ur fälten på sista raden.
const DEEP_TS_TYPES = ['TotalRevenue','NetIncome','FreeCashFlow','CapitalExpenditure','StockBasedCompensation',
  'EBITDA','NetDebt','InterestExpense','DilutedAverageShares',
  'OperatingRevenue','EBIT','ReconciledDepreciation','OrdinarySharesNumber'];
async function fetchAnnualFundamentals(ticker) {
  const p2 = Math.floor(Date.now() / 1000) + 86400;
  const url = `https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(ticker)}` +
    `?type=${DEEP_TS_TYPES.map(t => 'annual' + t).join(',')}&period1=${p2 - 7*365*86400}&period2=${p2}`;
  const j = await fetchYahoo(url);
  const byPeriod = {};
  let currency = null;
  for(const r of (j && j.timeseries && j.timeseries.result) || []) {
    const type = r.meta && r.meta.type && r.meta.type[0];
    for(const x of (type && r[type]) || []) {
      if(!x || !x.asOfDate || !x.reportedValue) continue;
      (byPeriod[x.asOfDate] ||= { period: x.asOfDate })[type.replace(/^annual/, '')] = x.reportedValue.raw;
      if(x.currencyCode) currency = x.currencyCode;
    }
  }
  return { currency, rows: Object.values(byPeriod).sort((a, b) => a.period.localeCompare(b.period)) };
}

// Månadsstängningar ur Yahoos chart: { 'YYYY-MM': kurs }. Månadens stämpel är midnatt den första i börsens tidszon,
// sommar- eller vintertid. Tolv timmar senare är det rätt månad överallt. (Dagens tidsskillnad gav fel månad för halva
// året, så brutna räkenskapsår fick fel kurs.)
function deepMonths(cr) {
  const out = {};
  if(!cr) return out;
  const ts = cr.timestamp || [], cl = ((cr.indicators && cr.indicators.quote && cr.indicators.quote[0]) || {}).close || [];
  ts.forEach((t, i) => { if(cl[i] != null) out[new Date((t + 43200) * 1000).toISOString().slice(0, 7)] = cl[i]; });
  return out;
}
async function deepMonthly(sym, range = '10y') {
  const j = await fetchYahoo(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1mo&range=${range}`).catch(() => null);
  const cr = j && j.chart && j.chart.result && j.chart.result[0];
  return cr ? { meta: cr.meta || {}, months: deepMonths(cr) } : null;
}
// Valutornas månadskurser i enheter per dollar (SEK=X, DKK=X …) → { SEK: { 'YYYY-MM': 10.5 }, … }.
async function deepFxMonths(ccys) {
  const list = [...new Set(ccys.filter(c => c && c !== 'USD'))];
  const got = await Promise.all(list.map(c => deepMonthly(c + '=X')));
  return Object.fromEntries(list.map((c, i) => [c, got[i] ? got[i].months : {}]));
}

// De största bolagen i samma bransch, med samma omräknade nyckeltal som triagen. null = branschen saknas eller
// screenern svarade inte. Yahoo tar inte branscher med kommatecken i namnet.
async function deepPeers(ticker, name, industry) {
  if(!industry || industry.includes(',')) return null;
  try {
    const j = await (await fetch(`/api/screener?industry=${encodeURIComponent(industry)}&size=25&tradable=1`)).json();
    const quotes = (j.finance && j.finance.result && j.finance.result[0] && j.finance.result[0].quotes) || [];
    const top = pickPeers(quotes, ticker, name, await fundFxRates());
    const fs = await Promise.all(top.map(q => fetchFundamentals(q.symbol).catch(() => null)));
    return top.map((q, i) => {
      const t = triageData(q, fs[i]);
      return { ticker: t.ticker, name: t.name, market: t.market, currency: t.currency, market_cap_usd_bn: q.market_cap_usd_bn,
        pe_ttm: t.pe_ttm, pe_forward: t.pe_forward, ev_ebitda: t.ev_ebitda, fcf_yield_pct: t.fcf_yield_pct, roe_pct: t.roe_pct,
        operating_margin_pct: t.operating_margin_pct, revenue_growth_pct: t.revenue_growth_pct, net_debt_to_ebitda: t.net_debt_to_ebitda,
        ...(t.price_to_book != null ? { price_to_book: t.price_to_book } : {}), dividend_yield_pct: t.dividend_yield_pct, chg_52w_pct: t.chg_52w_pct };
    });
  } catch(e) { return null; }
}

// Insynshandel: SEC Form 4 (US, redan i fund) eller Finansinspektionen (.ST, delar cache med kortet).
async function deepInsider(ticker, name, f) {
  if(f && ((f.insider && f.insider.length) || f.insiderNetto)) {
    return { source: 'SEC Form 4 via Yahoo', net_activity_6m: f.insiderNetto || null,
      recent: (f.insider || []).slice(0, 10).map(t => ({ date: t.datum, person: t.person, role: t.befattning,
        transaction: t.text, shares: t.volym, value: t.varde })) };
  }
  if(!/\.ST$/i.test(ticker)) return null;
  let data = insiderSeCache[ticker];
  if(!data) {
    try {
      const q = name || ticker.replace(/\.ST$/i, '');
      data = await (await fetch(`/api/insider-se?q=${encodeURIComponent(q)}&months=12`)).json();
      insiderSeCache[ticker] = data;
    } catch(e) { return null; }
  }
  const tx = (data && data.transaktioner) || [];
  if(!tx.length) return { source: 'Finansinspektionen', note: 'Inga rapporterade insynsaffärer senaste 12 månaderna' };
  const kop = tx.filter(t => insiderTyp(t.karaktar) === 'kop').length;
  const salj = tx.filter(t => insiderTyp(t.karaktar) === 'salj').length;
  return { source: 'Finansinspektionen, senaste 12 mån', buys: kop, sells: salj, other: tx.length - kop - salj,
    recent: tx.slice(0, 10).map(t => ({ date: t.datum, person: t.person, role: t.befattning, transaction: t.karaktar,
      volume: t.volym, price: t.pris, currency: t.valuta })) };
}

// Megatrender: motorns senaste temaanalyser – teman där bolaget nämns + alla aktiva teman.
async function deepMegatrends(ticker, name) {
  if(!cloudEnabled || !sb) return null;
  try {
    const { data, error } = await sb.from('megatrends').select('date,name,analysis,companies')
      .order('date', { ascending: false }).limit(30);
    if(error || !data || !data.length) return null;
    const rows = data.filter(r => r.date === data[0].date);
    const base = s => (s || '').toUpperCase().replace(/\.[A-Z]+$/, '');
    const norm = s => (s || '').toLowerCase().replace(/\b(ab|publ|inc|corp|corporation|ltd|plc|asa|oyj|sa|nv|ag|se|co|holding|group|class [ab]|ser [ab])\b/g, '').replace(/[^a-z0-9åäö]/g, '');
    const nm = norm(name);
    const linked = [];
    for(const r of rows) {
      for(const c of Array.isArray(r.companies) ? r.companies : []) {
        const byTicker = c.ticker && base(c.ticker) === base(ticker);
        const cn = norm(c.name);
        const byName = nm.length >= 4 && cn.length >= 4 && (cn === nm || cn.startsWith(nm) || nm.startsWith(cn));
        if(byTicker || byName) linked.push({ theme: r.name, direction: c.direction || null, reason: c.reason || null,
          theme_summary: (r.analysis || '').slice(0, 600) });
      }
    }
    return { analysis_date: data[0].date, linked_themes: linked, all_active_themes: rows.map(r => r.name) };
  } catch(e) { return null; }
}

// Nyheter: Yahoo-rubriker för tickern + motorns nyhetsflöde (signals), de 5 senaste.
async function deepNews(ticker) {
  const items = [];
  try {
    const j = await fetchYahoo(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(ticker)}&quotesCount=0&newsCount=8`);
    for(const n of (j && j.news) || []) {
      const ts = (n.providerPublishTime || 0) * 1000;
      items.push({ ts, date: ts ? new Date(ts).toISOString().slice(0, 10) : null, headline: n.title, source: n.publisher || 'Yahoo' });
    }
  } catch(e) {}
  try {
    const up = ticker.toUpperCase();
    for(const g of (await loadSignals(false)) || []) {
      if(!g.tickers.some(t => (t || '').toUpperCase() === up)) continue;
      const ts = g.published_at ? new Date(g.published_at).getTime() : 0;
      items.push({ ts, date: g.published_at ? g.published_at.slice(0, 10) : null, headline: g.summary, source: g.source,
        sentiment: g.sentiment || null, impact_score: g.impact_score != null ? g.impact_score : null });
    }
  } catch(e) {}
  const seen = new Set();
  return items.filter(x => x.headline && !seen.has(x.headline.toLowerCase()) && seen.add(x.headline.toLowerCase()))
    .sort((a, b) => b.ts - a.ts).slice(0, 5).map(({ ts, ...rest }) => rest);
}

// Det bolaget ska bedömas mot: CIO-direktivet, portföljen, varför triagen valde det och vårt förra utlåtande.
async function deepDecisionContext(ticker, company, cio) {
  const day = ts => new Date(ts).toLocaleDateString('sv-SE'), has = t => t && t.picks.findIndex(p => String(p.ticker).toUpperCase() === ticker.toUpperCase());
  const now = triageState && has(triageState) >= 0 ? { ...triageState, ts: triageState.restored || Date.now() } : null, saved = now || await lastSavedTriage();
  const i = saved && daysAgo(saved.ts) <= 30 ? has(saved) : -1;
  const [pf] = await Promise.all([aiPortfolio(now && now.reviewTitle, cio), loadDecisions()]);
  const out = { cio_directive: cio || null, portfolio: null, triage: i >= 0 ? { date: day(saved.ts), rank: i + 1, of_candidates: saved.grossCount, reason: saved.picks[i].justification } : null };
  if(pf) {
    const own = ownedShare(pf.content, company.full_name, company.name), sector = sectorName(company.sector, company.industry);
    const row = own && own.direct ? pf.holdings.find(h => h.name === own.name) : null, { holdings, ...brief } = pf.brief;
    out.portfolio = { ...brief, company_sector: sector, this_company: own ? { direct_pct: own.direct, via_funds_pct: own.viaFunds,
      ...(row ? { held_as: row.name, return_since_purchase_pct: row.return_vs_gav_pct != null ? row.return_vs_gav_pct : row.return_since_purchase_pct } : {}) } : null };
  }
  const v = latestDeepVerdict(ticker);
  const since = v && v.price > 0 && company.price > 0 && (!v.currency || !company.currency || v.currency === company.currency) ? Math.round((company.price / v.price - 1) * 1000) / 10 : null;
  out.previous_deep_analysis = v ? { date: day(v.created_at), action: v.action, price_then: v.price, price_change_since_pct: since,
    ...(v.entry_price != null ? { entry_price: v.entry_price } : {}), ...(v.horizon_months ? { horizon_months: v.horizon_months } : {}), reason: v.note || null } : null;
  return { out, label: pf ? pf.label : null, client: clientOf(pf && pf.fund) };
}

// Context Aggregator: ett strukturerat JSON-underlag inför anropet.
async function buildDeepAnalysisContext(ticker, name) {
  const f = (currentStockMeta && currentStockMeta.fund) || await fetchFundamentals(ticker) || {};
  const commodity = deepCommodity(f.industry);
  const [chart, ann, perf, insider, market, mega, news, acwi, cmd, peers, reports] = await Promise.all([
    fetchYahoo(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1mo&range=10y`).catch(() => null),
    fetchAnnualFundamentals(ticker).catch(() => null),
    buildPerfContext(ticker),
    deepInsider(ticker, name, f),
    marketBlock(),
    deepMegatrends(ticker, name),
    deepNews(ticker),
    deepMonthly('ACWI'),
    commodity ? deepMonthly(commodity.symbol, '5y') : null,
    deepPeers(ticker, name, f.industry),
    nextReports([ticker])
  ]);

  // Kurs + månadsstängningar (för multiplar vid varje bokslut).
  const cr = chart && chart.chart && chart.chart.result && chart.chart.result[0];
  const meta = (cr && cr.meta) || {};
  const cur = meta.currency || f.currency || null, trade = normPriceCurrency(cur);
  const price = meta.regularMarketPrice != null ? meta.regularMarketPrice : null;
  const monthClose = deepMonths(cr);
  const fx = await deepFxMonths(['SEK', trade.ccy, ann && ann.currency]);

  const netDebt = (f.debt != null && f.cash != null) ? f.debt - f.cash : null;
  const history = deepHistory(ann, monthClose, trade, f.mcap && price ? f.mcap / (price / trade.div) : null, fx);
  const hasMultiples = history && history.some(h => h.pe || h.ev_ebitda || h.fcf_yield_pct);
  const otherCcy = ann && ann.currency && trade.ccy && ann.currency !== trade.ccy;

  // Aktien och en global indexfond (ACWI), båda i kronor, de månader båda har.
  const months = Object.keys(monthClose).filter(m => acwi && acwi.months[m] != null).sort();
  const inSek = (v, c, m) => { const k = deepRate(fx, c, 'SEK', m); return k != null ? v * k : null; };
  const pairs = months.map(m => [inSek(monthClose[m] / trade.div, trade.ccy, m), inSek(acwi.months[m], 'USD', m)]).filter(([a, b]) => a != null && b != null);
  const vs = vsIndexFund(pairs.map(p => p[0]), pairs.map(p => p[1]));
  const fxNow = Object.keys(fx.SEK || {}).sort(), lastM = fxNow[fxNow.length - 1]; // kronan finns alltid, dollarn har ingen egen serie
  const ccyChange = mBack => { if(!lastM || trade.ccy === 'SEK') return null; const d = new Date(lastM + '-15'); d.setMonth(d.getMonth() - mBack);
    const a = deepRate(fx, trade.ccy, 'SEK', lastM), b = deepRate(fx, trade.ccy, 'SEK', d.toISOString().slice(0, 7)); return a && b ? Math.round((a / b - 1) * 1000) / 10 : null; };

  const valuation = hasMultiples ? historyValuation(history, { price, pe: f.pe, ev: f.ev, mcap: f.mcap, ev_ebitda: f.evEbitda, fcf_yield_pct: f.fcfYield }) : null;
  return {
    as_of: new Date().toISOString().slice(0, 10),
    company: {
      ticker, name, full_name: meta.longName || null, exchange: meta.exchangeName || null,
      currency: cur, financial_currency: f.finCurrency || null, price: deepR2(price),
      sector: f.sector || null, industry: f.industry || null,
      market_cap_mn: deepMn(f.mcap), enterprise_value_mn: deepMn(f.ev),
      ev_ebitda: deepR1(f.evEbitda), pe_ttm: deepR1(f.pe), pe_forward: deepR1(f.forwardPe), ps_ttm: deepR2(f.ps),
      pb: deepR2(f.pb), peg: deepR2(f.peg), roe_pct: deepR1(f.roe),
      gross_margin_pct: deepR1(f.grossMargin), operating_margin_pct: deepR1(f.opMargin), profit_margin_pct: deepR1(f.profitMargin),
      revenue_growth_pct: deepR1(f.revenueGrowth), revenue_ttm_mn: deepMn(f.revenue), ebitda_ttm_mn: deepMn(f.ebitda),
      net_income_ttm_mn: deepMn(f.netIncome), operating_cashflow_ttm_mn: deepMn(f.opCashflow), fcf_ttm_mn: deepMn(f.fcf),
      fcf_yield_pct: deepR1(f.fcfYield), currency_note: f.currencyNote || null,
      cash_mn: deepMn(f.cash), total_debt_mn: deepMn(f.debt), net_debt_mn: deepMn(netDebt),
      net_debt_to_ebitda: (netDebt != null && f.ebitda > 0) ? deepR2(netDebt / f.ebitda) : null,
      debt_to_equity_pct: deepR1(f.debtToEquity), current_ratio: deepR2(f.currentRatio),
      dividend_yield_pct: deepR2(f.div), payout_ratio_pct: deepR1(f.payout), beta: deepR2(f.beta),
      week52_low: deepR2(meta.fiftyTwoWeekLow), week52_high: deepR2(meta.fiftyTwoWeekHigh),
      price_performance: (perf || '').replace(/^\s*Kursutveckling:\s*/, '').trim() || null,
      analysts: { target_mean: deepR2(f.targetMean), target_low: deepR2(f.targetLow), target_high: deepR2(f.targetHigh),
                  count: f.numAnalysts || null, recommendation: f.recommendation || null },
      next_report_date: reports[ticker] || null,
      description: f.description ? f.description.slice(0, 1500) : null
    },
    historical_annual: history,
    historical_note: hasMultiples ? null : otherCcy && history && !history.some(h => h.fx_report_to_trade)
      ?`Rapportvaluta ${ann.currency} skiljer sig från handelsvaluta ${trade.ccy}, och växelkursen gick inte att hämta – historiska multiplar ej beräknade.`
      : 'Historiska multiplar gick inte att räkna, eftersom bokslutssiffrorna saknas.',
    valuation_vs_history: valuation,
    peers,
    commodity: commodity && cmd ? { name: commodity.name, symbol: commodity.symbol, ...commodityBlock(Object.keys(cmd.months).sort().map(m => cmd.months[m])) } : null,
    index_fund_comparison: vs ? { index_fund: 'MSCI ACWI (global indexfond) i kronor', ...vs,
      ...(trade.ccy !== 'SEK' ? { currency_vs_sek: { currency: trade.ccy, change_1y_pct: ccyChange(12), change_5y_pct: ccyChange(60) } } : {}) } : null,
    insider_trading: insider,
    market,
    megatrends: mega,
    news
  };
}

function deepUserMessage(ctx, client) {
  const today = new Date().toLocaleDateString('sv-SE', { year:'numeric', month:'long', day:'numeric' });
  return `Dagens datum: ${today}. Genomlys ${ctx.company.name} (${ctx.company.ticker}) utifrån underlaget nedan, sammanställt automatiskt ur plattformens datakällor (Yahoo Finance, Fed/Riksbanken/ECB, SCB, FRED, riskbarometern, megatrendanalyser och nyhetsflödet).

Om underlaget:
- Fält som slutar på _mn är belopp i miljoner i bolagets rapportvaluta (financial_currency). Börsvärde, EV och kurser är i handelsvalutan (currency).
- Skiljer sig valutorna åt är EV, EV/EBITDA, P/S, P/B, forward P/E och FCF-yield redan omräknade av plattformen där det behövs; currency_note visar kursen eller varför ett tal saknas. Räkna inte om dem själv.
- historical_annual är bolagets räkenskapsår, 4–5 år bakåt (mer historik finns inte). Multiplarna där är beräknade på kursen vid respektive bokslut, med växelkursen samma månad när rapportvalutan är en annan (fx_report_to_trade).${ctx.historical_note ? ' historical_note säger varför de saknas för det här bolaget. Skriv det i avsnitt 5 i stället för att uppskatta ett snitt.' : ''}${ctx.valuation_vs_history ? `
- valuation_vs_history är plattformens snitt och median av multiplarna i historical_annual, dagens tal, och price_at_average och price_at_median: kursen (i currency, samma enhet som price) där dagens P/E, EV/EBITDA och FCF-yield skulle möta snittet eller medianen. Skiljer de sig mycket åt har ett enstaka år dragit snittet, och då väger medianen tyngre. Utgå från dem och från peers när du sätter ingångsnivån i avsnitt 1, och skriv vilket mått du valde. Räkna inte fram egna kursnivåer.` : ''}${ctx.peers && ctx.peers.length ? '\n- peers är de största bolagen i samma bransch (industry) bland dem som går att handla, med multiplarna omräknade på samma sätt. Jämför med dem i avsnitt 5. market_cap_usd_bn är börsvärdet i miljarder dollar.' : '\n- Jämförelsebolag gick inte att hämta för den här branschen.'}${ctx.commodity ? '\n- commodity är priset på råvaran som styr branschen, med förändring och läget i femårsintervallet (0 = lägst, 100 = högst). Väg in den i avsnitt 2 och 6.' : ''}${ctx.index_fund_comparison ? '\n- index_fund_comparison är aktien mot en global indexfond, båda i kronor och utan utdelningar. Skriv i avsnitt 7 om aktien har gett mer än indexfonden för risken (max_drawdown), och vad valutan betyder för en svensk ägare (currency_vs_sek: + = valutan har stärkts mot kronan).' : ''}${ctx.company.next_report_date ? '\n- next_report_date är nästa rapport. Säg i avsnitt 1 om det är värt att vänta på den.' : ''}
- market är dagens marknadsdata, samma som CIO-analysen bygger på. risk_and_credit i den är riskbarometern.
${CIO_SERIES_NOTES}
- ${client && client !== 'test' ? 'Rekommendationen i avsnitt 1 ska gälla på klientens horisont. Marknadsläget de närmaste månaderna hör hemma i avsnitt 7. Det får påverka ingångsnivån, men inte ensamt avgöra om aktien är Köp, Avvakta eller Sälj.'
    : 'Skriv i avsnitt 1 vilken horisont rekommendationen gäller.'}${ctx.cio_directive ? `
- cio_directive är plattformens gällande makrosyn (allocation = råden i fast form, age_days = hur gammal den är). Tillämpa den på bolaget i avsnitt 2 och 7 i stället för att härleda en egen regim. Säger siffrorna i market tydligt emot den skriver du det i en mening, men håll fast vid direktivet.${cioHeldText(ctx.cio_directive, 'Låt det inte ensamt bära tesen.')}` : ''}${ctx.portfolio ? `
- portfolio är klientens portfölj i procent, med fondernas innehåll inräknat. this_company är vad som redan ägs av bolaget, direkt och via fonder (null = inget). Rekommendationen i avsnitt 1 gäller aktien i sig. Skriv sedan i avsnitt 7 vad den betyder för just den här portföljen: ${ctx.portfolio.allocation_targets ? 'om aktiedelen har plats för ett köp (allocation_targets: now_pct är läget och target_pct målet enligt klientens profil), ' : ''}vad ett köp gör med vikten i sektorn (company_sector), om det fyller ett behov i needs, och om bolaget redan ägs, om innehavet ska ökas, behållas eller minskas. Ange inga belopp.` : ''}${ctx.triage ? `
- triage är varför AI-triagen valde ut bolaget. Pröva skälen mot siffrorna i stället för att utgå från dem.` : ''}${ctx.previous_deep_analysis ? `
- previous_deep_analysis är vårt förra utlåtande, kursen och ingångsnivån då och hur kursen har gått sedan dess. Säg i avsnitt 1 om du ändrar det, och vad som har hänt sedan dess.` : ''}
- null eller saknade fält betyder att datan inte gick att hämta. Hitta inte på siffror för dem, säg att de saknas.
- Avsluta hela svaret med en maskinläsbar rad som inte visas för användaren: <decision>{"action": "AVVAKTA", "entry_price": 123.4, "horizon_months": 36}</decision>
  action är KÖP, AVVAKTA eller SÄLJ, samma som din rekommendation i avsnitt 1. entry_price är ingångsnivån ur avsnitt 1 som ett tal i currency, samma enhet som price: vid AVVAKTA kursen du väntar på, vid KÖP den högsta kurs du köper till, vid SÄLJ null. horizon_months är hur många månader rekommendationen gäller.

<underlag>
${JSON.stringify(ctx, null, 1)}
</underlag>`;
}

// Enkel markdown → HTML för promemorian (rubriker, listor, tabeller, fetstil). Escapar först.
function formatMemo(md) {
  // Maskinläsbara block (t.ex. portföljgenomlysningens <screener_config>) visas inte som text –
  // även ett halvfärdigt block under strömningen döljs.
  md = md.replace(/<(screener_config|decisions|decision|gross_list|allocation)>[\s\S]*?(<\/\1>|$)/g, '').trimEnd();
  const inline = s => escHtml(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(?!\s)([^*]+?)\*/g, '<em>$1</em>')
    .replace(/^_(.+)_$/, '<em>$1</em>')
    .replace(/\[Baserat på intern förtränad kunskap\]/g, '<span class="memo-src">$&</span>'); // peers utanför underlaget
  const cells = t => t.replace(/^\|/, '').replace(/\|$/, '').split('|').map(s => s.trim());
  const lines = md.replace(/\r/g, '').split('\n');
  let html = '', list = null, para = [];
  const flushPara = () => { if(para.length) { html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
  const closeList = () => { if(list) { html += `</${list}>`; list = null; } };
  for(let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    let m;
    if(!t) { flushPara(); closeList(); continue; }
    if((m = t.match(/^(#{1,6})\s+(.+?)\s*#*$/))) {
      flushPara(); closeList();
      const tag = m[1].length <= 3 ? 'h3' : 'h4';
      html += `<${tag}>${inline(m[2])}</${tag}>`; continue;
    }
    if(/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flushPara(); closeList(); html += '<hr>'; continue; }
    if(t.startsWith('|') && i + 1 < lines.length && /^\|?\s*:?-{2,}/.test(lines[i+1].trim())) {
      flushPara(); closeList();
      const head = cells(t); i += 2;
      const body = [];
      while(i < lines.length && lines[i].trim().startsWith('|')) { body.push(cells(lines[i].trim())); i++; }
      i--;
      html += `<div class="memo-table"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>` +
        body.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('') + '</tbody></table></div>';
      continue;
    }
    if((m = t.match(/^[-*•]\s+(.+)$/))) {
      flushPara();
      if(list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; }
      html += `<li>${inline(m[1])}</li>`; continue;
    }
    if((m = t.match(/^(\d+)[.)]\s+(.+)$/))) {
      flushPara();
      if(list !== 'ol') { closeList(); html += `<ol start="${m[1]}">`; list = 'ol'; }
      html += `<li>${inline(m[2])}</li>`; continue;
    }
    closeList(); para.push(t);
  }
  flushPara(); closeList();
  return html;
}

// Sista raden i en sparad analys som inte blev hel: den nådde längdgränsen, eller modellen avbröt.
// En sådan CIO-analys går att läsa men används inte som direktiv i nästa steg (latestCioDirective).
const MEMO_CUT = '_…svaret nådde längdgränsen och kapades._', MEMO_STOPPED = '_…modellen avbröt svaret._';
const memoIsWhole = text => ![MEMO_CUT, MEMO_STOPPED].some(end => String(text || '').trimEnd().endsWith(end));
const memoCutHtml = (id, body, lost) => `<div class="error-msg" style="margin-top:12px">${escHtml(aiCutText(id, body) + ' ' + lost)}</div>`;

// Strömmar ett Claude-svar som promemoria in i en container – delas av djupanalysen,
// CIO-analysen och portföljgenomlysningen. id = analysen i shared/ai-models.js ('app-cio' …).
// getOut() slås upp vid varje ritning (vyn kan ha ritats om under tiden); live() = false när
// användaren bytt vy eller startat en ny körning, då ritas inget mer. Kostnaden loggas här,
// oavsett hur det gick. Fel och tomma svar ritas här. Returnerar { text, cost, cut } (cut =
// svaret kapades; texten slutar då med MEMO_CUT) eller { error }.
async function streamMemo(id, body, { getOut, live, html = t => `<div class="memo">${formatMemo(t)}</div>` }) {
  let latest = '', queued = false, streaming = true;
  const paint = () => {
    queued = false;
    const out = getOut();
    if(!streaming || !live() || !out) return; // en sen bildruta får inte skriva över slutvyn
    let el = out.querySelector(':scope > .memo-live');
    if(!el) { out.innerHTML = '<div class="memo memo-live"></div>'; el = out.firstChild; }
    el.innerHTML = formatMemo(latest); // texten ritas om högst en gång per bildruta
  };
  const result = await callClaudeStream(body, partial => { latest = partial; if(!queued) { queued = true; requestAnimationFrame(paint); } });
  streaming = false;
  const cost = logAiRun(aiAnalysis(id).ctx, body.model, result.usage);

  const out = getOut(), show = live() && out;
  const paid = cost ? `<div class="deep-meta">${escHtml(cost)}</div>` : '';
  const cut = result.stop_reason === 'max_tokens';
  let text = (result.text || '').trim();
  if(result.error) {
    if(show) out.innerHTML = (text ? html(text) : '') +
      `<div class="error-msg" style="margin-top:12px">API-fel: ${escHtml(result.error.message || result.error.type || 'okänt fel')}</div>${paid}`;
    return { error: result.error };
  }
  if(!text) {
    if(show) out.innerHTML = (cut ? memoCutHtml(id, body, 'Modellen hann inte börja skriva.')
      : `<div class="error-msg">Tomt svar från modellen${result.stop_reason ? ' (' + escHtml(result.stop_reason) + ')' : ''}. Försök igen.</div>`) + paid;
    return { error: { message: 'tomt svar' } };
  }
  if(cut) text += '\n\n' + MEMO_CUT;
  else if(result.stop_reason === 'refusal') text += '\n\n' + MEMO_STOPPED;
  return { text, cost, cut };
}

// Statusrad med spinner medan underlaget samlas / modellen tänker.
const memoStatus = (out, txt) => { if(out) out.innerHTML = `<div class="deep-status"><span class="spinner"></span>${txt}</div>`; };

// Körnings-id: byter man aktie mitt i en analys slutar den gamla att skriva i vyn,
// men den körs klart och sparas ändå i Sparade analyser.
let deepRunId = 0;
function resetDeepAnalysis(show) {
  deepRunId++;
  if(show) { showDeepModel(); renderCioPicks(); renderPortfolioUse(); }
  const card = document.getElementById('d-deep-card'); if(card) card.style.display = show ? '' : 'none';
  const out = document.getElementById('d-deep-out'); if(out) { out.style.display = 'none'; out.innerHTML = ''; }
  const btn = document.getElementById('d-deep-btn'); if(btn) { btn.disabled = false; btn.textContent = '✦ Kör Institutionell Djupanalys'; }
}

// Modellen och tankenivån som knappen kommer att köra, så att man ser det innan man trycker.
async function showDeepModel() {
  const p = await aiPick('app-deep'), el = document.getElementById('d-deep-model');
  if(el) el.textContent = `${aiModelName(p.model)}, ${aiEffortOptions(p.model).length ? 'tankenivå ' : ''}${aiEffortText(p.model, p.effort).toLowerCase()} · `;
}

async function runDeepAnalysis() {
  if(currentIsFund || !currentTicker) return;
  const out = document.getElementById('d-deep-out'), btn = document.getElementById('d-deep-btn');
  out.style.display = '';
  if(!getApiKey()) {
    out.innerHTML = '<div class="error-msg">Ingen API-nyckel. Klistra in din Anthropic-nyckel i AI-panelen (✦ AI-analys) först.</div>';
    return;
  }
  const id = ++deepRunId, live = () => id === deepRunId;
  const ticker = currentTicker, name = currentStockName || ticker;
  const doneBtn = label => { if(live()) { btn.disabled = false; btn.textContent = label; } };
  const status = txt => { if(live()) memoStatus(out, txt); };
  btn.disabled = true; btn.textContent = '✦ Analyserar…';

  status('Samlar underlag: nyckeltal, bokslutshistorik, jämförelsebolag, CIO-direktivet, portföljen, megatrender och nyheter…');
  const cio = await latestCioDirective();
  if(!cioAgeOk(cio)) {
    if(live()) out.innerHTML = `<div class="info-msg">${CIO_AGE_STOP}</div>`;
    return doneBtn('✦ Kör Institutionell Djupanalys');
  }
  let ctx, basis, client;
  try {
    ctx = await buildDeepAnalysisContext(ticker, name);
    const d = await deepDecisionContext(ticker, ctx.company, cio);
    Object.assign(ctx, d.out); client = d.client;
    basis = [cio ? `${cio.source} (${cio.date})` : 'ingen CIO-analys', d.label || 'ingen portfölj', client !== 'test' && profileBasis(), d.out.triage && `AI-triagen ${d.out.triage.date}`].filter(Boolean).join(', ');
  } catch(e) {
    if(live()) out.innerHTML = `<div class="error-msg">Kunde inte samla underlaget: ${escHtml(e.message)}</div>`;
    return doneBtn('✦ Kör Institutionell Djupanalys');
  }
  status('Analytikern går igenom underlaget – modellen tänker innan den skriver, det kan ta en minut…');

  const pick = await aiPick('app-deep');
  const body = { ...pick.request(AI_LONG_OUTPUT), system: deepSystemPrompt(clientFrame(client)), messages: [{ role: 'user', content: deepUserMessage(ctx, client) }] };
  const result = await streamMemo('app-deep', body, { getOut: () => out, live });
  if(result.error) return doneBtn('↻ Försök igen');
  const { text, cost: costMeta } = result;
  const c = ctx.company;
  const kurs = c.price != null ? `${fmtSekNum(c.price, 2)} ${c.currency || ''}`.trim() : 'kurs okänd';
  const deepTitle = `Institutionell djupanalys: ${name} (${ticker}) @ ${kurs}`;
  saveAnalysis({ ts: Date.now(), title: deepTitle, model: pick.model, answer: `_Byggde på: ${basis}._\n\n${text}`, cost: costMeta });
  // Rekommendationen till beslutsloggen (AI:ns träffsäkerhet).
  const dec = parseTagJson(text, 'decision');
  const num = v => { const x = parseFloat(String(v == null ? '' : v).replace(',', '.')); return x > 0 ? x : null; }; // även "285,5"
  if(dec && dec.action) recordDecisions('deep_analysis', deepTitle, [{ ticker, name, action: dec.action, price: c.price, currency: c.currency,
    entry_price: num(dec.entry_price), horizon_months: num(dec.horizon_months) && Math.round(num(dec.horizon_months)),
    note: ((text.match(/###\s*1\.[^\n]*\n([\s\S]*?)(\n###|$)/) || [])[1] || '').replace(/[#*_<>]/g, '').trim().slice(0, 400) }]);

  if(live()) {
    out.innerHTML = `<div class="memo">${formatMemo(text)}</div>
      ${result.cut && !(dec && dec.action) ? memoCutHtml('app-deep', body, 'Utlåtandet i slutet saknas, så analysen följs inte upp i AI:ns träffsäkerhet.') : ''}
      <div class="deep-meta">Sparad i Sparade analyser · byggde på ${escHtml(basis)} · kurs vid analys ${escHtml(kurs)} · ${escHtml(costMeta)}${currentUser ? '' : ' · logga in för att kostnaden ska synas i AI-kostnader'}</div>`;
  }
  doneBtn('↻ Kör ny djupanalys');
}
