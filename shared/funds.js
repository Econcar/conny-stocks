// Fonder och börshandlade produkter som väg till räntor, guld och kassa. Tidigare slutade CIO-analysens råd om dem som
// text, och genomlysningen skrev "Välj fond" eller hittade på ett fondnamn. Nu väljer modellen bland riktiga papper som
// går att köpa hos Avanza, och appen känner igen valet.
// Ren JS utan nätverk, så att reglerna går att enhetstesta (test/funds.test.mjs). Laddas av appen:
//   <script src="shared/funds.js">   efter shared/holdings.js. Hämtningen ligger i js/funds.js.
//
// Räntefonderna kommer ur Avanzas fondlista (de mest ägda i kronor) och delas upp med samma regel som innehaven
// (rateClass i shared/holdings.js), så att ett köp räknas till samma tillgångsslag före och efter. Guld finns inte som
// vanlig fond hos Avanza, bara som börshandlade certifikat (ETC) på Xetra. Fondlistans "Ädelmetaller" är gruvbolag.

const FUND_RATE_CLASS = typeof module !== 'undefined' && module.exports ? require('./holdings').rateClass : rateClass;

const FUND_CLASSES = ['Korta räntor', 'Långa räntor', 'Företagsobligationer', 'Guld'];
const FUND_NUM = v => v == null || !isFinite(v) ? null : Math.round(v * 100) / 100;

// Andelsklasser av samma fond ("SEB Obligationsfond Flexibel SEK A" och "… B") räknas en gång. En siffra är ingen andelsklass:
// Avanza Auto 5 och 6 är olika fonder.
const fundBase = name => String(name || '').replace(/\s*\((SEK|EUR|USD)\)\s*$/i, '').replace(/\s+(?:[A-D]|SA|Cap|Acc|Dis)$/i, '').trim().toLowerCase();
const fundKey = name => String(name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

// En rad ur Avanzas fondlista (/_api/fund-guide/list) → kandidat.
function fundFromList(v) {
  return { asset_class: FUND_RATE_CLASS(v.name, v.category || ''), name: v.name, id: String(v.orderbookId), kind: 'fond', ticker: null,
    category: v.category || null, fee_pct: FUND_NUM(v.ongoingFee != null ? v.ongoingFee : v.managementFee), risk_1_to_7: v.risk || null,
    owners_at_avanza: v.nrOfOwners || null, return_1y_pct: FUND_NUM(v.developmentOneYear), return_3y_pct: FUND_NUM(v.developmentThreeYears),
    index_fund: !!v.indexFund, currency: v.currencyCode || null };
}

// Avanzas handelsplats → Yahoos ändelse. Bara de som guldcertifikaten finns på.
const FUND_YAHOO_SUFFIX = { XETR: '.DE', XSTO: '.ST', XLON: '.L', XPAR: '.PA', XAMS: '.AS' };
// Sökträff + certifikatets detaljer (/_api/market-guide/certificate/{id}) → kandidat, eller null om det inte är fysiskt guld
// utan hävstång och valutasäkring.
function goldFromCertificate(c) {
  const name = c && c.name || '', l = c && c.listing || {}, k = c && c.keyIndicators || {}, q = c && c.quote || {}, h = c && c.historicalClosingPrices || {};
  const ret = then => h.oneDay > 0 && then > 0 ? FUND_NUM((h.oneDay / then - 1) * 100) : null; // i certifikatets valuta
  if (!/physical gold|xetra-gold|fysiskt guld/i.test(name) || /hedg|säkrad|silver|platin|pallad/i.test(name) || (k.leverage && k.leverage !== 1)) return null;
  if (c.tradable && !/BUYABLE/.test(c.tradable)) return null;
  const suffix = FUND_YAHOO_SUFFIX[l.marketPlaceCode];
  if (!suffix || !l.tickerSymbol) return null;
  return { asset_class: 'Guld', name, id: String(c.orderbookId), kind: 'börshandlad', ticker: l.tickerSymbol.replace(/\s+/g, '-') + suffix,
    category: `Fysiskt guld, ${l.marketPlaceName || l.marketPlaceCode}`, fee_pct: null, risk_1_to_7: null, owners_at_avanza: k.numberOfOwners || null,
    spread_pct: FUND_NUM(q.spread), return_1y_pct: ret(h.oneYear), return_3y_pct: ret(h.threeYears), currency: l.currency || null, isin: c.isin || null };
}

// Kandidaterna per tillgångsslag: köpbara, en andelsklass per fond, de mest ägda först. n per slag.
// → [kandidat] i ordningen FUND_CLASSES.
function pickFundCandidates(list, n = 5) {
  const seen = new Set(), out = [];
  const sorted = list.filter(Boolean).filter(f => FUND_CLASSES.includes(f.asset_class)).sort((a, b) => (b.owners_at_avanza || 0) - (a.owners_at_avanza || 0));
  for (const cls of FUND_CLASSES) {
    let k = 0;
    for (const f of sorted) {
      if (f.asset_class !== cls || k >= n) continue;
      const base = fundBase(f.name);
      if (seen.has(base)) continue;
      seen.add(base); out.push(f); k++;
    }
  }
  return out;
}

// Modellens namn eller ticker → kandidaten. Namnet måste vara samma, bortsett från skiftläge, mellanslag och skiljetecken.
function matchFund(nameOrTicker, candidates) {
  const key = fundKey(nameOrTicker);
  if (!key) return null;
  return (candidates || []).find(f => fundKey(f.name) === key || (f.ticker && fundKey(f.ticker) === key)) || null;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { FUND_CLASSES, fundFromList, goldFromCertificate, pickFundCandidates, matchFund };
}
