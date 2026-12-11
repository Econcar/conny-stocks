// conny-stocks · Fondkandidaterna: riktiga räntefonder och guldcertifikat som går att köpa hos Avanza, till genomlysningen och
// slutsteget. Reglerna ligger i shared/funds.js.
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.

// Fondlistan ändras långsamt, så kandidaterna sparas i webbläsaren ett dygn.
const FUNDS_LS = 'fund_candidates', FUNDS_PER_CLASS = 5;

// Avanzas fondlista: alla filter måste skickas med, även de tomma. Filtren tar Avanzas svenska namn.
const AVANZA_FUND_LIST = { indexFund: false, lowCo2: false, regionFilter: [], countryFilter: [], alignmentFilter: [], industryFilter: [], interestTypeFilter: [],
  sortField: 'nrOfOwners', sortDirection: 'DESCENDING', name: '', recommendedHoldingPeriodFilter: [], companyFilter: [], productFilter: [], ratingFilter: [],
  sustainabilityRatingFilter: [], environmentalRatingFilter: [], socialRatingFilter: [], governanceRatingFilter: [] };
async function avanzaFundList(filter) {
  const r = await fetch(`/api/avanza?path=${encodeURIComponent('/_api/fund-guide/list')}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...AVANZA_FUND_LIST, ...filter }) });
  const j = await r.json();
  if(!Array.isArray(j.fundListViews)) throw new Error('Avanzas fondlista svarade inte');
  return j.fundListViews;
}

// → { at, list: [kandidat] } eller null. Räntefonderna: de 60 mest ägda i kronor, uppdelade efter tillgångsslag. Guldet: Avanzas
// fysiska guldcertifikat som Yahoo har kurs på.
async function loadFundCandidates() {
  try { const c = JSON.parse(localStorage.getItem(FUNDS_LS)); if(c && Date.now() - c.at < 86400000 && c.list.length) return c; } catch(e) {}
  try {
    const pages = await Promise.all([0, 20, 40].map(startIndex => avanzaFundList({ startIndex, fundTypeFilter: ['Räntefond'], currencyCodeFilter: ['SEK'] })));
    const rates = pages.flat().filter(v => v.buyable !== false).map(fundFromList);
    const hits = (await Promise.all(['xetra-gold', 'physical gold'].map(q => avanzaSearch(q, ['CERTIFICATE'], 20).catch(() => ({ hits: [] })))))
      .flatMap(r => r.hits || []).filter((h, i, all) => all.findIndex(x => x.orderBookId === h.orderBookId) === i).slice(0, 20);
    const certs = await Promise.all(hits.map(h => avanzaGet('/_api/market-guide/certificate/' + h.orderBookId).catch(() => null)));
    let gold = certs.map(goldFromCertificate).filter(Boolean);
    const q = await fetchQuotesChunked(gold.map(g => g.ticker)).catch(() => ({}));
    gold = gold.filter(g => q[g.ticker] && q[g.ticker].price != null);
    const list = pickFundCandidates([...rates, ...gold], FUNDS_PER_CLASS);
    if(!list.length) return null;
    const c = { at: Date.now(), list };
    try { localStorage.setItem(FUNDS_LS, JSON.stringify(c)); } catch(e) {}
    return c;
  } catch(e) { console.warn('fondkandidaterna:', e.message); return null; }
}

// Om kandidaterna, i genomlysningens och slutstegets användarmeddelande.
const FUND_NOTE = `- fund_candidates är riktiga fonder och börshandlade guldcertifikat som går att köpa hos Avanza, de mest ägda per tillgångsslag (asset_class). Ska något köpas i korta eller långa räntor, företagsobligationer eller guld, eller ska kassan placeras i en fond: välj bland dem och skriv namnet exakt som det står. Hitta inte på andra fondnamn. En vanlig fond får "ticker": null och sitt "name" i <decisions>, ett guldcertifikat sin ticker. Väg avgiften (fee_pct, i procent per år), risken (1–7) och hur många som äger den. Guldcertifikaten saknar avgift i underlaget, så jämför dem inte på avgift. De handlas i euro på Xetra och kostar därför courtage och valutaväxling, och avkastningen är i euro. Passar ingen av kandidaterna: säg det i texten och föreslå inget fondköp.`;

// Räntan på Avanzas eget sparkonto (utanför ISK, med insättningsgaranti) och de korta svenska räntorna, så att genomlysningen
// och slutsteget kan jämföra korta räntefonder på ISK med ett sparkonto efter skatt. Sparkonto+ hos samarbetsbankerna avvecklas
// och är inte med. → { avanza_savings_account_pct, se_tbill_3m_pct, riksbank_policy_rate_pct } eller null.
async function loadSavingsRates() {
  const [acc, rates] = await Promise.all([avanzaGet('/_api/interest/interests/sparkonto').catch(() => null), fetch('/api/rates?se=1').then(r => r.json()).catch(() => null)]);
  const num = v => Number.isFinite(v) ? Math.round(v * 100) / 100 : null, dep = acc && acc.depositInterestRate, se = (rates && rates.se) || {};
  const out = { avanza_savings_account_pct: num(dep && dep.effectiveInterestRate), se_tbill_3m_pct: num(se.tbill_3m && se.tbill_3m.rate),
    riksbank_policy_rate_pct: num(rates && rates.riksbank && rates.riksbank.rate) };
  return Object.values(out).some(v => v != null) ? out : null;
}
const SAVINGS_NOTE = `- savings_rates: avanza_savings_account_pct är räntan på Avanzas eget sparkonto, effektiv ränta före skatt. Det ligger utanför ISK, har insättningsgaranti och fria uttag. se_tbill_3m_pct är statsskuldväxlar på tre månader och riksbank_policy_rate_pct Riksbankens styrränta. Jämför korta räntor och kassa efter skatt enligt raden om ISK-skatten under DIN KLIENT: sparkontot ger 70 % av sin ränta, en kort räntefond på ISK ungefär sin ränta minus ISK-skatten och avgiften. Sparkontot kan inte stå i orderlistan. Ger det mer: skriv det i texten med siffror, och att det bara gäller sparande över fribeloppet och pengar som inte ska tillbaka till ISK snart, eftersom en ny insättning beskattas.`;

// Till modellen: kandidaterna utan Avanzas id.
const fundBrief = c => c ? c.list.map(({ id, ...f }) => Object.fromEntries(Object.entries(f).filter(([, v]) => v != null))) : null;
