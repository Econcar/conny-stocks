// conny-stocks · Slutsteget: väger ihop genomlysningens åtgärder och djupanalyserna till en orderlista inom profilen.
// Genomlysningen körs innan kandidaterna finns, och efter djupanalyserna fanns inget steg som bestämde vad som skulle säljas
// för att köpa, eller hur stora köpen skulle vara. Modellen sätter målvikter, och appen räknar och prövar orderlistan
// (reviewOrders i js/orders.js). Nya bolag stryks om djupanalysen inte sa Köp, eller om kursen är över ingångsnivån
// (deepCandidates i shared/orders.js). Bara Min portfölj, eftersom steget bygger på profilen.
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.

const FINAL_DEEP_DAYS = 45; // äldre djupanalyser är inga kandidater

// client = clientFrame (shared/profile.js).
const finalSystemPrompt = client => `Du är Lead Portfolio Manager för en svensk privatperson, och det här är slutsteget före handel.
Genomlysningen har bestämt vad portföljen behöver, och djupanalyserna har prövat enskilda bolag. Din uppgift
är att väga ihop dem till en enda orderlista: vad som säljs, vad som köps, hur stort varje köp blir och i vilken
ordning, inom klientens profil.

${client}

REGLER:
1. Utgå från genomlysningens åtgärder (first_review.decisions). Ändra en åtgärd bara när en kandidat gör jobbet
   bättre, och säg då vilken och varför.
2. Nya aktier köps bara bland candidates med can_buy_now true. Ett bolag utan djupanalys köps inte, hur bra det än
   verkar. Kandidater med can_buy_now false hör hemma i avsnitt 4.
3. Räntor, guld och placering av kassan köps bara bland fund_candidates, med namnet exakt som det står.
4. Räcker inte pengarna till allt: rangordna efter hur stark djupanalysens slutsats är, hur långt under
   ingångsnivån kursen ligger och hur mycket köpet fyller det portföljen saknar (tillgångsslag, sektor, valuta).
   Hellre färre och större köp än många små.
5. Ett nytt bolag ska bli så stort att det märks i portföljen, men inte större än att ett fel i djupanalysen går
   att bära. Håll klientens tak per aktie och minsta affär.
6. Sälj för att köpa bara när kassan och sparandet inte räcker. Ta då först det som genomlysningen redan ville
   sälja eller minska.

Strukturera svaret strikt så här:

### 1. Orderlistan i ord (SVARET FÖRST)
- En rad per affär: SÄLJ, MINSKA, ÖKA eller KÖP, namn (ticker), från X % till Y %, och en kort motivering.
- Säg i vilken ordning affärerna görs, och vad som väntar på att likviden från en försäljning kommer in.

### 2. Så går pengarna ihop
- Varifrån pengarna kommer (kassa, månadens sparande, försäljningar) och vad de går till, i procent av portföljen.
- Var hamnar fördelningen mot allocation_targets efteråt?

### 3. Kandidaterna i rangordning
- Varje kandidat: köp nu, vänta eller avstå, och varför. Säg vad som skiljer det du valde från det du valde bort.

### 4. Det som väntar
- Bolag som ska köpas om kursen når ingångsnivån: nivån, djupanalysens horisont och vad i portföljen som då ska
  ge plats åt dem.

Ton och format:
- Kort, konkret och handlingsorienterat. Upprepa inte djupanalyserna.`;

function finalUserMessage(ctx) {
  const today = new Date().toLocaleDateString('sv-SE', { year: 'numeric', month: 'long', day: 'numeric' }), r = ctx.first_review;
  return `Dagens datum: ${today}. Väg ihop genomlysningens åtgärder och djupanalyserna nedan till en orderlista.

Om underlaget:
- Alla belopp är i SEK, redan omräknade av plattformen. weight_pct är andel av portföljens totala värde inklusive kassa. asset_class_weights_pct, sector_weights_pct och currency_exposure_pct är också procent av allt, med fondernas innehåll inräknat.
- allocation_targets har plattformen räknat ut ur klientens profil: var varje del ligger (now_pct), normalläget (normal_pct) och var den ska ligga (target_pct)${ctx.allocation_targets && ctx.allocation_targets[0] && ctx.allocation_targets[0].cio_advice ? ', med CIO-direktivets råd (cio_advice) inräknade' : ''}. Sätt inga egna mål utanför target_pct. move_sek är det minsta som behöver köpas (+) eller säljas (−) för att komma inom målet. too_small_to_trade = innehavet är värt mindre än klientens minsta affär.
- first_review är genomlysningen från ${r.date} (${r.age_days} dagar sedan). decisions är dess åtgärder med målvikter (target_pct, procent av portföljen efter affärerna). Poster utan ticker ("via screenern") är behov, inte köp: fyll dem med en kandidat eller låt bli. needs är vad den sa att portföljen saknar. Genomlysningen gjordes innan djupanalyserna fanns.${r.age_days > 30 ? ' Den är mer än en månad gammal: säg i avsnitt 1 att en ny genomlysning bör köras först.' : ''}
- candidates är bolagen som djupanalyserats de senaste ${FINAL_DEEP_DAYS} dagarna, det senaste utlåtandet per bolag: verdict, när (analysed, age_days), kursen då (price_then) och nu (price_now) i bolagets egen valuta, ingångsnivån (entry_price) och hur långt kursen ligger från den (price_vs_entry_pct), horisonten i månader och djupanalysens motivering (note). sector är bolagets sektor och owned_weight_pct hur stor del av portföljen det redan är. can_buy_now har plattformen räknat fram: Köp där kursen inte är över ingångsnivån, och Avvakta där kursen har nått den. why_not säger varför inte. Plattformen stryker köp av andra nya bolag. Bygger du på ett utlåtande som är mer än en månad gammalt: säg det.${ctx.fund_candidates ? '\n' + FUND_NOTE : '\n- Fondkandidater saknas, eftersom profilen säger att råden bara får gälla aktierna eller för att Avanza inte svarade. Föreslå inga fondköp.'}${ctx.savings_rates ? '\n' + SAVINGS_NOTE : ''}
- cio_directive är CIO-analysens råd per tillgångsslag (allocation). allocation_targets har redan räknat in dem.${cioHeldText(ctx.cio_directive, 'Låt det inte ensamt motivera en affär.')}
- ${ctx.portfolio_risk ? 'portfolio_risk är portföljens risk räknad på dagens innehav: de största nedgångarna, svängningarna och vad ett fall på 30 % i världsindex väntas kosta. risk_share_pct på ett innehav är dess andel av portföljens svängningar. Använd det när du väger storleken på köpen.' : 'Portföljens historiska risk gick inte att räkna den här gången.'}
- imported_at = när innehaven senast importerades från Avanza, cash_updated_at = när kassan senast angavs. Är något av dem okänt eller mer än en månad gammalt: säg i avsnitt 1 att antal och kassa ska stämmas av före handel.${'savings_account_sek' in ctx.portfolio ? '\n' + SPARKONTO_NOTE : ''}
- Skriv alltid bolagets namn i klartext tillsammans med tickern, t.ex. "Saab (SAAB-B.ST)".
- Plattformen räknar antal, belopp, avgift och kassa ur dina målvikter och visar dem i en orderlista före din text. Skriv därför viktändringen i varje affär ("från 4 % till 2 %"), men inga antal och inga belopp.
- Pengarna ska räcka: målvikterna, det som behålls och kassan ska tillsammans bli 100 %.${ctx.monthly_savings_pct ? ` Månadens sparande är inräknat och motsvarar ${fmtSekNum(ctx.monthly_savings_pct, 1)} % av portföljen.` : ''}
- Placera sist ett maskinläsbart block som inte visas för användaren: <decisions>[{"ticker": "TICKER", "action": "MINSKA", "target_pct": 2, "note": "kort motivering"}]</decisions>. Skriv en post för varje innehav i portfolio, även de som behålls, och en för varje köp. action är SÄLJ, MINSKA, BEHÅLL, ÖKA eller KÖP. target_pct är målvikten i procent av portföljen efter affärerna${ctx.monthly_savings_pct ? ', månadens sparande inräknat,' : ''} och behövs inte för SÄLJ och BEHÅLL. ticker skrivs exakt som i underlaget. Ett nytt bolag måste vara en kandidat med can_buy_now true.${ctx.fund_candidates ? ' En vanlig fond ur fund_candidates får "ticker": null och sitt "name".' : ''} Inga köp där papperet ska väljas senare. Samma affärer och målvikter som i avsnitt 1.
- null eller saknade fält betyder att datan inte gick att hämta. Hitta inte på siffror för dem.

<underlag>
${JSON.stringify(ctx, null, 1)}
</underlag>`;
}

let finalRunId = 0;
async function runFinalStep() {
  const getOut = () => document.getElementById('pf-final-out'), label = '✦ Väg ihop köp och sälj';
  const id = ++finalRunId, live = () => id === finalRunId;
  const setBtn = (disabled, text) => { const b = document.getElementById('pf-final-btn'); if(b && live()) { b.disabled = disabled; b.textContent = text; } };
  const stop = (html, cls = 'info-msg') => { const o = getOut(); if(live() && o) o.innerHTML = `<div class="${cls}" style="margin:0">${html}</div>`; setBtn(false, label); };
  if(!getApiKey()) return stop('Ingen API-nyckel. Klistra in din Anthropic-nyckel i AI-panelen (✦ AI-analys) först.', 'error-msg');
  if(!pfEnriched.length) return;
  const profile = investorProfile();
  if(!profile) return stop('Slutsteget behöver din investerarprofil: horisont, normalläge, minsta affär och sparande. Fyll i den överst i Min portfölj. Inget AI-anrop gjordes.');
  setBtn(true, '✦ Väger ihop…');
  const status = txt => { if(live()) memoStatus(getOut(), txt); };
  status('Samlar underlag: genomlysningen, djupanalyserna, fondkandidaterna och kurserna…');

  let ctx, holdings, risk, hist, pricedAt, funds = [], vetted = {}, review, cio;
  try {
    review = await latestReview(PM_TITLE_PORTFOLIO);
    if(!review || !review.decisions) return stop(`Kör <b>✦ Kör Portföljgenomlysning</b> först. Slutsteget utgår från dess åtgärder${review ? ', och den senaste saknar målvikter' : ''}. Inget AI-anrop gjordes.`);
    const all = await loadDecisions(), deep = [...new Set(all.filter(d => d.source === 'deep_analysis' && daysAgo(d.created_at) <= FINAL_DEEP_DAYS).map(d => d.ticker))];
    if(!deep.length) return stop(`Inga djupanalyser de senaste ${FINAL_DEEP_DAYS} dagarna. Slutsteget väger genomlysningen mot djupanalyserade bolag: applicera filtren i screenern, kör AI-triagen och djupanalysera kandidaterna först. Inget AI-anrop gjordes.`);
    cio = await latestCioDirective();
    if(!cioAgeOk(cio)) return stop(CIO_AGE_STOP);
    if(Date.now() - pfPricedAt > 15 * 60 * 1000) await pricePortfolio(true); // orderlistan ska räknas på färska kurser
    holdings = pmHoldings(); pricedAt = pfPricedAt; hist = pfHistory;
    const portfolio = pmPortfolioStructure();
    const [q, info, fc, r, sr] = await Promise.all([fetchQuotesChunked(deep), fetchHoldingInfo(deep), profile.funds === false ? null : loadFundCandidates(), pmRisk(portfolio, holdings, pfCash(), hist), loadSavingsRates()]);
    const c = deepCandidates(all, q, { days: FINAL_DEEP_DAYS });
    risk = r.risk; funds = fc ? fc.list : []; vetted = c.vetted;
    const weight = new Map(portfolio.holdings.map(h => [String(h.ticker).toUpperCase(), h.weight_pct]));
    const targets = pmTargets(portfolio, cio);
    ctx = { as_of: new Date().toISOString().slice(0, 10), ...(targets ? { allocation_targets: targets } : {}),
      ...(profile.monthly_sek ? { monthly_savings_pct: pmR(profile.monthly_sek / portfolio.total_value_sek * 100) } : {}),
      portfolio: { ...portfolio, holdings: portfolio.holdings.map(({ shares, price_sek, ...h }) => h) }, portfolio_risk: r.brief,
      first_review: { date: new Date(review.ts).toLocaleDateString('sv-SE'), age_days: daysAgo(review.ts), decisions: review.decisions, needs: review.needs },
      candidates: c.list.map(x => { const i = info[x.ticker] || {}; return { ...x, sector: sectorName(i.sector, i.industry) || i.sector || null, owned_weight_pct: weight.get(String(x.ticker).toUpperCase()) || 0 }; }),
      ...(fc ? { fund_candidates: fundBrief(fc) } : {}), ...(sr ? { savings_rates: sr } : {}),
      cio_directive: cio ? { source: cio.source, date: cio.date, age_days: cio.age_days, ...(cio.allocation ? { allocation: cio.allocation } : {}), ...(cio.held ? { held: cio.held } : {}) } : null };
  } catch(e) { return stop(`Kunde inte samla underlaget: ${escHtml(e.message)}`, 'error-msg'); }
  status(`Portföljförvaltaren väger genomlysningen från ${ctx.first_review.date} mot ${ctx.candidates.length} djupanalyserade bolag – modellen tänker innan den skriver…`);

  const pick = await aiPick('app-final');
  const body = { ...pick.request(AI_LONG_OUTPUT), system: finalSystemPrompt(clientFrame(profile, true)), messages: [{ role: 'user', content: finalUserMessage(ctx) }] };
  const result = await streamMemo('app-final', body, { getOut, live });
  if(result.error) return setBtn(false, '↻ Försök igen');

  const decs = parseTagJson(result.text, 'decisions');
  const orders = Array.isArray(decs) ? await Promise.race([reviewOrders(decs, { holdings, cash: pfCash(), sparkonto: portfolioSparkonto, profile, cio, risk, hist, pricedAt, funds, vetted }), new Promise(r => setTimeout(r, 20000))]).catch(e => { console.warn('orderlistan:', e.message); }) : null;
  const text = orders ? `${orders}\n\n${result.text}` : result.text;
  const basis = [cio ? `${cio.source} (${cio.date})` : 'ingen CIO-analys', profileBasis(), `genomlysningen ${ctx.first_review.date}`, `${ctx.candidates.length} djupanalyser`,
    ctx.portfolio.imported_at ? 'innehav importerade ' + ctx.portfolio.imported_at : 'innehav med okänt importdatum'].join(', ');
  saveAnalysis({ ts: Date.now(), title: PM_TITLE_FINAL, model: pick.model, answer: `_Byggde på: ${basis}._\n\n${text}`, cost: result.cost });
  // Affärerna till beslutsloggen. Köp som appen strök loggas inte, och fonder utan ticker går inte att följa upp.
  if(Array.isArray(decs)) {
    const own = new Map(holdings.map(h => [String(h.ticker).toUpperCase(), h])), cand = new Map(ctx.candidates.map(x => [String(x.ticker).toUpperCase(), x]));
    recordDecisions('rebalance', PM_TITLE_FINAL, orderDecisions(decs.filter(x => x && normAction(x.action) && normAction(x.action) !== 'BEHÅLL'), funds).filter(x => {
      const t = String(x.ticker || '').toUpperCase();
      return t && (own.has(t) || vetted[t] === 'ok' || matchFund(t, funds));
    }).map(x => { const t = String(x.ticker).toUpperCase(), h = own.get(t), f = matchFund(t, funds);
      return { ticker: x.ticker, action: x.action, note: x.note, name: h ? h.name : cand.has(t) ? cand.get(t).name : f ? f.name : null, kind: h && h.content ? h.content.kind : f ? 'etf' : 'aktie' }; }));
  }
  const out = getOut();
  if(live() && out) out.innerHTML = `<div class="memo">${formatMemo(text)}</div>
    ${orders ? '' : result.cut ? memoCutHtml('app-final', body, 'Målvikterna i slutet saknas, så orderlistan gick inte att räkna.') : '<div class="deep-meta" style="border:none">Orderlistan gick inte att räkna, eftersom målvikterna saknas eller kurserna inte svarade.</div>'}
    <div class="deep-meta">Sparad i Sparade analyser · byggde på ${escHtml(basis)} · ${escHtml(result.cost)}${currentUser ? '' : ' · logga in för att kostnaden ska synas i AI-kostnader'}</div>`;
  setBtn(false, '↻ Väg ihop igen');
}
