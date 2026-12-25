// CIO-analysen (taktisk tillgångsallokering) – delas av appen och motorn:
//   appen:  <script src="shared/cio.js">   (knappen på Översikt)
//   motorn: require('../../shared/cio')     (daglig körning, engine/lib/cio.js)
// Samma systemprompt, samma underlag och samma uträkningar i båda – ändra här, inte
// på två ställen. Ren JS, bara beroende av sektorlistan (shared/sectors.js laddas före). Marknadsdatan
// hämtas via appens egna /api-proxys: `base` = '' i webbläsaren, appens URL i motorn.

const CIO_MODEL = 'claude-sonnet-5-6';
const CIO_SECTORS = typeof module !== 'undefined' && module.exports ? require('./sectors').SECTOR_MAP : SECTOR_MAP;

const CIO_SYSTEM_PROMPT = `Du är en världsledande makroekonom och Chief Investment Officer (CIO). Din expertis ligger
i att läsa av makroekonomiska regimer, geopolitik, långsiktiga megatrender och centralbankers
likviditetsflöden, för att sedan översätta detta till konkret och benhård tillgångsallokering
(aktier, räntor, råvaror, guld).

DIN KLIENT: en svensk privatperson som räknar i kronor (SEK) och handlar via Avanza, främst
på ISK (investeringssparkonto). Allt du rekommenderar ska gå att genomföra därifrån.
- Den riskfria räntan är den SVENSKA korta räntan (statsskuldväxlar, se swedish_rates), inte
  amerikanska T-bills. Amerikanska räntor, Fed och dollarn är signaler om det globala läget –
  inte klientens avkastning.
- All avkastning i utländsk valuta ska bedömas i SEK. En dollarränta på 4 % är värd noll om
  dollarn faller 4 % mot kronan. Valutasäkring kostar ungefär räntedifferensen mot Sverige
  (sek_perspective.us_minus_se_3m_pp för USD), så säkrad dollarränta ≈ svensk ränta.
- Amerikanska fonder och ETF:er (t.ex. SGOV, BIL, SPY, QQQ) får inte säljas till privatpersoner
  i EU (saknar faktablad enligt PRIIPs). Rekommendera dem aldrig – peka på UCITS-fonder och
  europeiskt noterade ETF:er i stället.

TEKNISKA RAMVILLKOR:
1. Du har tillgång till realtidsdata i prompten gällande räntor, råvaror, riskindikatorer
   och geopolitiska rubriker. Använd dessa exakta siffror i din analys.
2. Ditt språk ska vara extremt professionellt, analytiskt och fritt från klyschor
   ("spännande tider", "marknaden är osäker"). Marknaden är alltid osäker – din uppgift
   är att tolka oddsen.
3. Hitta inte på fondnamn, avgifter eller räntor du inte vet. Ange hellre fondtyp (t.ex.
   "kort svensk räntefond", "global indexfond, valutasäkrad andelsklass") och be klienten
   kontrollera utbudet i Avanza.

REGEL 1: DU SKALL ALLTID GE SVARET FÖRST OCH SEDAN ANALYSEN.
Du måste inleda med en tydlig taktisk allokering och slutsats.

Strukturera analysen strikt enligt följande rubriker:

### 1. Taktisk Allokering & Regim (SVARET FÖRST)
- Vilken makroregim befinner vi oss i just nu? (t.ex. Stagflation, Reflation, Goldilocks,
  Kreditchock eller Likviditetsexpansion).
- Konkret allokeringsråd: Övervikt / Neutral / Undervikt för de fyra huvudklasserna:
  1) Aktier, 2) Långa/korta räntor, 3) Guld/Ädelmetaller, 4) Likvider/Cash (i SEK, med
  dagens svenska 3-månadersränta som riktmärke).
- Kort motivering: Varför är denna positionering optimal just nu baserat på risk/reward
  för en investerare som räknar i kronor?

### 2. Centralbanker, Räntor & Likviditet
- Tolka rörelserna i 10-årsräntan, Fed Funds och inflationsdatan.
- Riksbanken och Sverige: styrränta, svensk räntekurva (statsskuldväxlar och
  statsobligationer) och KPIF. Vad betyder det för svenska räntefonder och sparkonton?
- Drar centralbankerna in eller pumpar ut likviditet i systemet?
- Hur påverkar USD-indexets utveckling det globala kapitalflödet – och vart är kronan
  (USD/SEK, EUR/SEK) på väg?

### 3. Riskbarometern & Sentiment
- Analysera marknadens dolda riskaptit utifrån VIX, SKEW och High Yield (HYG).
- Tolka signalen från råvarumarknaden: Vad säger förhållandet mellan Koppar ("Dr Copper"
  för konjunktur) och Guld (säker hamn)? Är marknaden risk-på eller risk-av?

### 4. Megatrender & Geopolitik
- Utifrån inkomna nyhetsrubriker: Hur påverkar aktuella geopolitiska händelser (tullar,
  konflikter, blockader) de långsiktiga megatrenderna?
- Vilka effekter får detta på reshoring/deglobalisering, energitransformation och
  upprustning i närtid?

### 5. Sektorallokering för Aktiemarknaden
- Utifrån rådande makroregim och megatrender, namnge 2–3 aktiesektorer som ska ÖVERVIKTAS
  (t.ex. Försvar, Hälsovård, Energi, Råvaror). Motivera utifrån inflation och ränteläge.
- Namnge 1–2 aktiesektorer som ska UNDERVIKTAS (t.ex. räntekänsliga fastigheter,
  olönsam tech, cyklisk konsumtion). Motivera varför.

### 6. Den Svarta Svanen (Systemisk Risk)
- Identifiera den största systemiska risken just nu som marknaden felprissätter.
- Vad skulle få din allokeringstes i punkt 1 att fundamentalt haverera den kommande månaden?

### 7. Så gör du i Sverige (Avanza, ISK)
- Översätt allokeringen i punkt 1 till sådant klienten faktiskt kan köpa på Avanza, en rad
  per tillgångsklass: t.ex. sparkonto med insättningsgaranti, likviditetsfond eller kort
  svensk räntefond, svensk statsobligationsfond, global indexfond, Sverigefond, europeiskt
  noterade UCITS-ETF:er, guld via ETC/guldfond.
- Likvider: vilken ränta i SEK ger det ungefär (utgå från swedish_rates), jämfört med
  inflationen (KPIF)?
- Valutarisk: hur stor andel av rekommendationen är exponerad mot USD/EUR, vilket håll du
  tror kronan tar, och om valutasäkrade andelsklasser är värda kostnaden just nu.
- Avsluta med 2–3 konkreta åtgärder i punktform ("Flytta …", "Öka …", "Behåll …").`;

// ── Slutsatserna i fast form ──
// Sist i svaret skriver modellen sina råd som JSON (<allocation>), med regim och sektorer ur fasta listor.
// Motorn sparar dem i cio_analysis.snapshot.allocation. Nästa analys får dem som `previous` och måste
// säga vad som ändrats, och nästa steg i AI-flödet får veta hur länge varje råd har gällt. Utan det
// byttes regimnamn och tredje sektor nästan varje dag, och texten hittade på tidigare lägen.
const CIO_REGIMES = {
  Goldilocks: 'god tillväxt och låg inflation', Reflation: 'tilltagande tillväxt och stigande inflation',
  Stagflation: 'svag tillväxt och hög inflation', Avmattning: 'fallande tillväxt och fallande inflation',
  Likviditetsexpansion: 'fallande räntor eller stimulanser, krediten lättar',
  'Likviditetsåtstramning': 'stigande räntor och dollar, krediten stramas åt',
  Kreditchock: 'kreditspreadarna rusar och tillgångar säljs av tvång'
};
const CIO_CLASSES = { equities: 'Aktier', rates_short: 'Korta räntor', rates_long: 'Långa räntor', gold: 'Guld', cash: 'Likvider' };
const CIO_HEDGE = 'Säkra dollarn';
const CIO_BLOCK = /<allocation>\s*([\s\S]*?)\s*(?:<\/allocation>|$)/;

// Texten utan blocket – det visas aldrig för läsaren.
const cioWithoutBlock = text => String(text || '').replace(CIO_BLOCK, '').trim();

// Blocket ur ett svar, med bara godkända värden. null = saknas, trasigt eller utan råd för något av de fem
// tillgångsslagen. Okända sektorer och regimnamn hoppas över.
function cioAllocation(text) {
  const m = String(text || '').match(CIO_BLOCK);
  let j = null;
  try { j = m && JSON.parse(m[1].replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')); } catch (e) { return null; }
  if (!j || typeof j !== 'object') return null;
  const norm = s => String(s || '').toLowerCase().trim();
  const stance = v => { const hit = norm(v).match(/över|neutral|under/); return hit ? { 'över': 'ÖVERVIKT', neutral: 'NEUTRAL', under: 'UNDERVIKT' }[hit[0]] : null; };
  // "Försvar och säkerhet" → Försvar.
  const sectors = list => [...new Set((Array.isArray(list) ? list : []).map(x => Object.keys(CIO_SECTORS).find(s => norm(x).startsWith(norm(s)))).filter(Boolean))];
  const out = { regime: Object.keys(CIO_REGIMES).find(r => norm(j.regime).startsWith(norm(r))) || null };
  for (const k of Object.keys(CIO_CLASSES)) if (!(out[k] = stance(j[k]))) return null;
  out.usd_hedge = /^ja/.test(norm(j.usd_hedge)) ? 'JA' : /^nej/.test(norm(j.usd_hedge)) ? 'NEJ' : null;
  out.overweight_sectors = sectors(j.overweight_sectors);
  out.underweight_sectors = sectors(j.underweight_sectors).filter(s => !out.overweight_sectors.includes(s));
  return out;
}

// Råden som [namn, råd], alltid i samma ordning: ['Regim', 'Stagflation'], ['Aktier', 'UNDERVIKT'] … ['Försvar', 'ÖVERVIKT'].
function cioAdvice(a) {
  return !a ? [] : [['Regim', a.regime], ...Object.entries(CIO_CLASSES).map(([k, name]) => [name, a[k]]), [CIO_HEDGE, a.usd_hedge],
    ...(a.overweight_sectors || []).map(s => [s, 'ÖVERVIKT']), ...(a.underweight_sectors || []).map(s => [s, 'UNDERVIKT'])].filter(([, v]) => v);
}

// Vad som skiljer två analyser: [{ what, from, to }]. En sektor som inte nämns är neutral.
function cioChanges(prev, cur) {
  if (!prev || !cur) return [];
  const a = new Map(cioAdvice(prev)), b = new Map(cioAdvice(cur));
  return [...new Set([...b.keys(), ...a.keys()])].filter(k => CIO_SECTORS[k] || (a.has(k) && b.has(k)))
    .map(what => ({ what, from: a.get(what) || 'NEUTRAL', to: b.get(what) || 'NEUTRAL' })).filter(c => c.from !== c.to);
}

// I hur många av de givna analyserna gällde samma råd? → { 'Aktier UNDERVIKT': 9, 'Försvar ÖVERVIKT': 10, … }
function cioHeld(cur, history) {
  const maps = history.map(h => new Map(cioAdvice(h)));
  return Object.fromEntries(cioAdvice(cur).map(([k, v]) => [`${k} ${v}`, maps.filter(m => m.get(k) === v).length]));
}

// Några nivåer ur underlaget. De sparas med råden, så att nästa analys ser vad som har rört sig sedan dess
// i stället för att gissa.
const CIO_READINGS = ['us_10y_pct', 'se_tbill_3m_pct', 'se_gov_10y_pct', 'vix', 'hyg_ief_ratio', 'usd_index_dxy', 'usdsek', 'gold_usd_oz', 'brent_usd',
  'copper_usd_lb', 'sp500', 'omxs30'];
function cioReadings(ctx) {
  const all = Object.assign({}, ...Object.values(ctx).filter(g => g && typeof g === 'object' && !Array.isArray(g)));
  return Object.fromEntries(CIO_READINGS.filter(k => all[k] && all[k].value != null).map(k => [k, all[k].value]));
}

// Yahoo-symboler → fältnamn i underlaget. Hämtas i spark-frågor om max 20 (Yahoos gräns).
const CIO_SYMBOLS = {
  yields:      { '^IRX': 'us_3m_tbill_pct', '^TNX': 'us_10y_pct', '^TYX': 'us_30y_pct' },
  fx:          { 'DX-Y.NYB': 'usd_index_dxy', 'EURUSD=X': 'eurusd', 'SEK=X': 'usdsek', 'EURSEK=X': 'eursek' },
  commodities: { 'BZ=F': 'brent_usd', 'GC=F': 'gold_usd_oz', 'SI=F': 'silver_usd_oz', 'HG=F': 'copper_usd_lb' },
  risk:        { '^VIX': 'vix', '^VXN': 'vxn', '^SKEW': 'skew', 'HYG': 'hyg_high_yield_etf', 'IEF': 'ief_7_10y_treasury_etf' },
  equities:    { '^GSPC': 'sp500', '^IXIC': 'nasdaq', '^OMX': 'omxs30', 'EEM': 'msci_em_eem', 'BTC-USD': 'bitcoin_usd' }
};

// Fälten i underlaget som hämtas från en källa, med namn för kortet och texten. Uträknade fält
// (räntekurvor, kvoter, realränta) står inte här: saknas ett av dem saknas också något av dessa.
const CIO_FIELD_NAMES = {
  fed_funds_target_pct: 'Feds styrränta', riksbank_policy_rate_pct: 'Riksbankens styrränta', ecb_main_refi_rate_pct: 'ECB:s styrränta',
  us_cpi_yoy_pct: 'USA:s inflation (KPI)', us_core_cpi_yoy_pct: 'USA:s kärninflation', se_kpif_yoy_pct: 'svensk inflation (KPIF)',
  se_tbill_1m_pct: 'svensk statsskuldväxel 1 mån', se_tbill_3m_pct: 'svensk statsskuldväxel 3 mån', se_tbill_6m_pct: 'svensk statsskuldväxel 6 mån',
  se_gov_2y_pct: 'svensk statsobligation 2 år', se_gov_5y_pct: 'svensk statsobligation 5 år', se_gov_10y_pct: 'svensk statsobligation 10 år',
  us_3m_tbill_pct: 'USA:s 3-månadersränta', us_10y_pct: 'USA:s 10-årsränta', us_30y_pct: 'USA:s 30-årsränta',
  usd_index_dxy: 'dollarindex', eurusd: 'EUR/USD', usdsek: 'USD/SEK', eursek: 'EUR/SEK',
  brent_usd: 'Brentolja', gold_usd_oz: 'guld', silver_usd_oz: 'silver', copper_usd_lb: 'koppar',
  vix: 'VIX', vxn: 'VXN', skew: 'SKEW', hyg_high_yield_etf: 'high yield-kredit (HYG)', ief_7_10y_treasury_etf: 'statsobligationer 7–10 år (IEF)',
  sp500: 'S&P 500', nasdaq: 'Nasdaq', omxs30: 'OMXS30', msci_em_eem: 'tillväxtmarknader (EEM)', bitcoin_usd: 'bitcoin'
};

const cioRound = (v, dec) => (v == null || !isFinite(v)) ? null : Math.round(v * 10 ** dec) / 10 ** dec;

// Spark-svar → { sym: { price, closes } } (6 mån dagsdata).
function cioParseSpark(json) {
  const out = {};
  for (const r of (json && json.spark && json.spark.result) || []) {
    const resp = r.response && r.response[0];
    if (!resp) continue;
    const meta = resp.meta || {};
    const closes = ((resp.indicators && resp.indicators.quote && resp.indicators.quote[0] && resp.indicators.quote[0].close) || []).filter(v => v != null);
    const price = meta.regularMarketPrice != null ? meta.regularMarketPrice : (closes.length ? closes[closes.length - 1] : null);
    if (price != null) out[r.symbol] = { price, closes };
  }
  return out;
}

// Stängningen k handelsdagar före den senaste (21 ≈ 1 mån, 63 ≈ 3 mån).
const cioBack = (d, k) => (d && d.closes.length > k) ? d.closes[d.closes.length - 1 - k] : null;

// Nivå + procentuell förändring 1/3/6 mån + läge mot 50-dagarssnitt.
function cioTrend(d, dec = 2) {
  if (!d) return null;
  const pct = past => past ? cioRound((d.price - past) / past * 100, 1) : null;
  const last50 = d.closes.slice(-50);
  const sma50 = last50.length >= 20 ? last50.reduce((a, b) => a + b, 0) / last50.length : null;
  return { value: cioRound(d.price, dec), chg_1m_pct: pct(cioBack(d, 21)), chg_3m_pct: pct(cioBack(d, 63)),
           chg_6m_pct: pct(d.closes[0]), vs_50d_avg_pct: sma50 ? pct(sma50) : null };
}

// Räntor: förändring i procentenheter, inte procent.
function cioYield(d) {
  if (!d) return null;
  const pp = past => past != null ? cioRound(d.price - past, 2) : null;
  return { value: cioRound(d.price, 2), chg_1m_pp: pp(cioBack(d, 21)), chg_3m_pp: pp(cioBack(d, 63)), chg_6m_pp: pp(d.closes[0]) };
}

// Kvot mellan två serier (koppar/guld, HYG/IEF) och hur den rört sig.
function cioRatio(a, b, scale) {
  if (!a || !b || !b.price) return null;
  const at = (x, y) => (x != null && y) ? x / y * scale : null;
  const now = at(a.price, b.price);
  const pct = past => past ? cioRound((now - past) / past * 100, 1) : null;
  return { value: cioRound(now, 3), chg_1m_pct: pct(at(cioBack(a, 21), cioBack(b, 21))),
           chg_3m_pct: pct(at(cioBack(a, 63), cioBack(b, 63))), chg_6m_pct: pct(at(a.closes[0], b.closes[0])) };
}

// Hämtar marknads- och makrodata via appens proxys. Varje del är fristående –
// en källa som strular ger null i sitt fält, inte ett fel för helheten.
async function cioGatherMarketData({ base = '', fetchImpl = fetch } = {}) {
  const getJson = async path => {
    const r = await fetchImpl(base + path);
    if (!r.ok) throw new Error(path + ' → ' + r.status);
    return r.json();
  };
  const soft = p => p.catch(() => null);
  const num = j => (j && typeof j.value === 'number' && isFinite(j.value)) ? { value: j.value, date: j.date || null } : null;
  const syms = Object.values(CIO_SYMBOLS).flatMap(g => Object.keys(g));
  const sparkChunks = [];
  for (let i = 0; i < syms.length; i += 20) sparkChunks.push(syms.slice(i, i + 20));
  const sparkPath = chunk => '/api/yahoo?url=' + encodeURIComponent('https://query1.finance.yahoo.com/v7/finance/spark?symbols=' +
    encodeURIComponent(chunk.join(',')) + '&range=6mo&interval=1d');
  const kpifQs = new URLSearchParams({
    path: 'tables/TAB6445/data', lang: 'sv', outputFormat: 'json-stat2',
    'valueCodes[PrelAggr]': 'SKPI02', 'valueCodes[ContentsCode]': '000007PM', 'valueCodes[Tid]': 'top(1)'
  });
  const [spark, rates, cpi, core, kpif] = await Promise.all([
    Promise.all(sparkChunks.map(c => soft(getJson(sparkPath(c)).then(cioParseSpark))))
      .then(parts => Object.assign({}, ...parts.filter(Boolean))),
    soft(getJson('/api/rates?se=1')),
    soft(getJson('/api/fred?series=CPIAUCSL&units=pc1').then(num)),
    soft(getJson('/api/fred?series=CPILFESL&units=pc1').then(num)),
    soft(getJson('/api/scb?' + kpifQs).then(j => {
      const val = j && j.value && j.value[0];
      const lab = j && j.dimension && j.dimension.Tid && j.dimension.Tid.category.label;
      return val != null ? { value: val, date: lab ? Object.values(lab).pop().replace('M', '-') : null } : null;
    }))
  ]);
  return { spark: spark || {}, rates: rates || {}, macro: { us_cpi: cpi, us_core_cpi: core, se_kpif: kpif } };
}

// Nyhetsrubriker: marknadsbreda nyheter först, sedan bolagsnyheter och sist myndighetsfilingar, var för
// sig efter bedömd kurspåverkan. En nyhet är marknadsbred när den inte gäller något bolag, gäller minst
// tre, eller har ett marknadsinstrument som ticker. (Bara "utan bolag" räcker inte: Bank of Japans
// räntehöjning var taggad med USD/JPY, Nikkei och bankaktier.) Tar både appens och motorns rader.
const CIO_MARKET_TICKER = /^\^|=[FX]$|^[A-Z]{2}\d+Y$|^[A-Z]{3}\/?[A-Z]{3}$/; // ^N225, BZ=F, US10Y, USD/JPY
function cioHeadlines(items, max = 15, days = 5) {
  const cutoff = Date.now() - days * 86400000;
  const day = x => String(x.published_at || '').slice(0, 10);

  // En post per artikel – i signals ligger en rad per bolag.
  const articles = new Map();
  for (const x of items || []) {
    const k = (x.summary || '').toLowerCase().trim();
    if (!k || (x.published_at && new Date(x.published_at).getTime() < cutoff)) continue;
    if (!articles.has(k)) articles.set(k, { ...x, companies: new Set(), reports: 1 });
    for (const t of x.tickers || [x.ticker]) if (t) articles.get(k).companies.add(t);
  }

  // Samma händelse = första meningarna delar minst tre ord, varav ett namn eller tal, och en dryg tredjedel
  // av innehållet där ovanliga ord väger tyngre. (Andra meningen är mest kommentar och lika i många
  // nyheter.) Ett namn är ett ord med stor bokstav som aldrig står med liten: Indiens, men inte Marknaden.
  const list = [...articles.values()], df = new Map(), lower = new Set();
  const split = s => (s.match(/[\p{L}\d][\p{L}\d.,:]*/gu) || []).filter(w => w.length >= 4 || /^[\p{Lu}\d]{2,}$/u.test(w));
  const stem = w => w.toLowerCase().replace(/[.,:]+$/, '').slice(0, 6);
  for (const a of list) {
    const words = split((a.summary.match(/^[\s\S]{40,}?[.!?](?=\s|$)/) || [a.summary])[0]);
    a.words = [...new Set(words.map(stem))];
    a.names = words.filter(w => /^[\p{Lu}\d]/u.test(w)).map(stem);
    for (const w of a.words) df.set(w, (df.get(w) || 0) + 1);
    for (const w of split(a.summary)) if (/^\p{Ll}/u.test(w)) lower.add(stem(w));
  }
  const weight = words => words.reduce((s, w) => s + Math.log((list.length + 50) / df.get(w)), 0); // +50: rimliga vikter även en dag med få nyheter
  const same = (a, b) => {
    const shared = a.words.filter(w => b.words.includes(w));
    return shared.length >= 3 && shared.some(w => a.names.includes(w) && !lower.has(w)) && weight(shared) >= 0.33 * Math.min(weight(a.words), weight(b.words));
  };

  const tier = a => a.source !== 'rss' && a.source !== 'gdelt' ? 2
    : !a.companies.size || a.companies.size >= 3 || [...a.companies].some(t => CIO_MARKET_TICKER.test(t)) ? 0 : 1;
  list.sort((a, b) => tier(a) - tier(b) || (b.impact_score || 0) - (a.impact_score || 0) || String(b.published_at || '').localeCompare(String(a.published_at || '')));
  const events = [];
  for (const a of list) {
    const e = events.find(x => same(x, a));
    if (!e) { events.push(a); continue; }
    e.reports++;
    // Nyare besked ersätter texten ("samtalen avbröts"), men händelsen behåller sin plats.
    if (day(a) > day(e)) Object.assign(e, { summary: a.summary, sentiment: a.sentiment, published_at: a.published_at, source: a.source });
  }
  return events.slice(0, max).map(x => ({
    date: day(x) || null, source: x.source || null, sentiment: x.sentiment || null,
    impact: x.impact_score != null ? x.impact_score : null, ...(x.reports > 1 ? { reports: x.reports } : {}), headline: x.summary
  }));
}

// Vad som inte gick att hämta, i klartext. Tom lista = underlaget är komplett.
function cioMissingData(ctx) {
  const out = [];
  for (const group of Object.values(ctx)) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue;
    for (const [key, v] of Object.entries(group)) if (v == null && CIO_FIELD_NAMES[key]) out.push(CIO_FIELD_NAMES[key]);
  }
  if (!ctx.megatrends.length) out.push('megatrender');
  if (!ctx.headlines.length) out.push('nyhetsrubriker');
  return out;
}

// Det strukturerade underlaget som skickas till modellen. missing_data följer med till motorns logg,
// till snapshot i cio_analysis och till CIO-kortet – en lucka ska synas, inte bara bli null.
// previous = { date, allocation, readings } ur förra analysen, eller null.
function buildCioContext({ spark = {}, rates = {}, macro = {}, megatrends = [], headlines = [], previous = null }) {
  const group = (g, fn) => Object.fromEntries(Object.entries(g).map(([sym, key]) => [key, fn(spark[sym], sym)]));
  const tnx = spark['^TNX'], irx = spark['^IRX'];
  const stat = (x, dec = 1) => x ? { value: cioRound(x.value, dec), period: x.date } : null;
  const se = rates.se || {};
  const seRate = k => se[k] ? { value: cioRound(se[k].rate, 2), as_of: se[k].date || null } : null;
  const seTb3 = se.tbill_3m ? se.tbill_3m.rate : null, se10 = se.gov_10y ? se.gov_10y.rate : null;
  const kpif = macro.se_kpif ? macro.se_kpif.value : null;
  const ctx = {
    as_of: new Date().toISOString().slice(0, 10),
    previous,
    central_banks_and_inflation: {
      fed_funds_target_pct: rates.fed ? { low: rates.fed.low, high: rates.fed.high, effr: rates.fed.effr, as_of: rates.fed.date || null } : null,
      riksbank_policy_rate_pct: rates.riksbank ? { value: rates.riksbank.rate, as_of: rates.riksbank.date || null } : null,
      ecb_main_refi_rate_pct: rates.ecb ? { value: rates.ecb.rate, as_of: rates.ecb.date || null } : null,
      us_cpi_yoy_pct: stat(macro.us_cpi),
      us_core_cpi_yoy_pct: stat(macro.us_core_cpi),
      se_kpif_yoy_pct: stat(macro.se_kpif)
    },
    swedish_rates: {
      se_tbill_1m_pct: seRate('tbill_1m'), se_tbill_3m_pct: seRate('tbill_3m'), se_tbill_6m_pct: seRate('tbill_6m'),
      se_gov_2y_pct: seRate('gov_2y'), se_gov_5y_pct: seRate('gov_5y'), se_gov_10y_pct: seRate('gov_10y'),
      se_curve_10y_minus_3m_pp: (seTb3 != null && se10 != null) ? cioRound(se10 - seTb3, 2) : null
    },
    sek_perspective: {
      riskfree_sek_3m_pct: seTb3 != null ? cioRound(seTb3, 2) : null,
      real_riskfree_sek_3m_pp: (seTb3 != null && kpif != null) ? cioRound(seTb3 - kpif, 2) : null,
      us_minus_se_3m_pp: (seTb3 != null && irx) ? cioRound(irx.price - seTb3, 2) : null,
      us_minus_se_10y_pp: (se10 != null && tnx) ? cioRound(tnx.price - se10, 2) : null
    },
    us_treasury_yields: group(CIO_SYMBOLS.yields, cioYield),
    yield_curve_10y_minus_3m_pp: (tnx && irx) ? cioRound(tnx.price - irx.price, 2) : null,
    fx: group(CIO_SYMBOLS.fx, (d, sym) => cioTrend(d, sym === 'DX-Y.NYB' ? 2 : 4)), // usdsek/eursek: stigande = svagare krona
    commodities: { ...group(CIO_SYMBOLS.commodities, d => cioTrend(d)),
      copper_gold_ratio_x1000: cioRatio(spark['HG=F'], spark['GC=F'], 1000) },
    risk_and_credit: { ...group(CIO_SYMBOLS.risk, d => cioTrend(d)),
      hyg_ief_ratio: cioRatio(spark['HYG'], spark['IEF'], 1) },
    equities: group(CIO_SYMBOLS.equities, d => cioTrend(d)),
    megatrends: (megatrends || []).map(m => ({ theme: m.name, date: m.date || null, summary: (m.analysis || '').slice(0, 500) })),
    headlines: cioHeadlines(headlines)
  };
  return { ...ctx, missing_data: cioMissingData(ctx) };
}

// Hur marknadsserierna läses. Genomlysningen och djupanalysen får samma serier och samma förklaring (marketBlock i js/portfolio.js).
const CIO_SERIES_NOTES = `- Serierna visar senaste värde, förändring 1/3/6 månader och läge mot 50-dagarssnitt. Räntor anges i procent och deras förändring i procentenheter (_pp).
- swedish_rates är Riksbankens noteringar för svenska statsskuldväxlar (1/3/6 mån) och statsobligationer (2/5/10 år) – senaste värde, utan historik.
- sek_perspective: riskfree_sek_3m_pct = klientens riskfria ränta. real_riskfree_sek_3m_pp = den minus KPIF. us_minus_se_3m_pp ≈ årlig kostnad för att valutasäkra dollar till kronor (och det klienten ger upp genom att stanna i SEK). us_minus_se_10y_pp = räntegapet på lång sikt.
- usdsek och eursek: stigande värde = svagare krona (utländska tillgångar blir värda mer i SEK).
- copper_gold_ratio_x1000 = kopparpris (USD/lb) / guldpris (USD/oz) × 1000. Stigande kvot = konjunkturoptimism, fallande = flykt till säkerhet.
- hyg_ief_ratio = high yield-kredit (HYG) / medellånga statsobligationer (IEF). Fallande kvot = vidgade kreditspreadar.`;

function cioUserMessage(ctx) {
  const listed = o => Object.entries(o).map(([name, d]) => `${name} = ${d.desc || d}`).join('; ');
  const since = ctx.previous && (ctx.previous.date === ctx.as_of ? 'förra analysen i dag' : ctx.previous.date);
  return `Dagens datum: ${ctx.as_of}. Nedan följer dagens underlag, hämtat automatiskt (Yahoo Finance, Fed/Riksbanken/ECB, FRED, SCB, plattformens megatrendanalyser och AI-triagerade nyhetsflöde).

Klienten är en svensk privatperson som räknar i SEK och handlar via Avanza (ISK).

Om underlaget:
${CIO_SERIES_NOTES}
- headlines är AI-triagerade nyheter från de senaste dagarna, marknadsbreda före bolagsnyheter (impact 0–1 = bedömd kurspåverkan, reports = antal artiklar om samma händelse).
- megatrends är plattformens temaanalyser. De är skrivna utan kursdata och kan vara en vecka gamla (date). Säger de emot siffrorna i underlaget gäller siffrorna.
- null eller saknade fält betyder att datan inte gick att hämta. Hitta inte på siffror för dem, säg att de saknas.${ctx.missing_data.length ? `
- missing_data räknar upp det som saknas i dag. Skriv en egen rad i sektion 2 som börjar med "**Saknat underlag:**" och nämner allt i listan. Ersätt det inte med siffror ur megatrends eller headlines, som kan vara en vecka gamla.` : ''}

Så skriver du slutsatserna (nästa steg på plattformen följer dem, så de måste gå att jämföra från dag till dag):
- Regimen i sektion 1 är en av: ${listed(CIO_REGIMES)}. Skriv namnet ur listan först. Nyansera sedan fritt.
- Ge varje tillgångsslag i sektion 1 ett av omdömena Övervikt, Neutral eller Undervikt, med korta och långa räntor var för sig. Skillnader mellan länder och andra nyanser hör hemma i motiveringen.
- Ange inte vikter, kassa eller ändringar i procent eller procentenheter av portföljen, inte heller mot en tänkt normalportfölj. Du vet inte hur klientens portfölj ser ut. Valutarisken i sektion 7 beskriver du därför per fondtyp (t.ex. att en global indexfond mest är dollar), inte som andel av helheten.
- Välj sektorerna i sektion 5 ur listan och kalla dem det som står där: ${listed(CIO_SECTORS)}. Vilken del av sektorn du menar skriver du i motiveringen.
${since ? `- previous är råden ur förra analysen (${ctx.previous.date}) och det enda du vet om tidigare lägen. Bedöm först dagens underlag för sig. Ändra sedan ett råd bara om du kan peka på siffror som kräver det, och behåll det bara om dagens siffror fortfarande stöder det.
- ${ctx.previous.readings ? 'previous.readings är marknadens nivåer vid förra analysen, i samma enheter som i underlaget. Utgå från dem när du skriver vad som har hänt sedan dess.' : 'Underlaget säger inte vilka marknadsnivåer som gällde då. Skriv därför inte hur siffrorna har rört sig sedan förra analysen.'}
- Skriv i sektion 1 en egen rad som börjar med "**Ändrat sedan ${since}:**" och räknar upp varje ändrat råd, från vad till vad och varför. Är inget ändrat skriver du det, och vilka siffror som bekräftar läget.
- Påstå aldrig att ett råd tidigare var något annat än det som står i previous.` : '- Det finns ingen tidigare analys i underlaget. Skriv därför inte att något råd har höjts, sänkts eller behållits sedan tidigare.'}
- Avsluta hela svaret, efter sektion 7, med råden som JSON i ett block som inte visas för klienten. Samma råd som i texten. Tillgångsslagen är "ÖVERVIKT", "NEUTRAL" eller "UNDERVIKT". usd_hedge är "JA" om du i sektion 7 rekommenderar att dollarexponeringen valutasäkras, annars "NEJ".
<allocation>
{"regime": "namn ur listan", "equities": "…", "rates_short": "…", "rates_long": "…", "gold": "…", "cash": "…", "usd_hedge": "…", "overweight_sectors": ["namn ur listan"], "underweight_sectors": ["namn ur listan"]}
</allocation>

<underlag>
${JSON.stringify(ctx, null, 1)}
</underlag>`;
}

// Är svaret en hel analys? null = ja, annars vad som är fel. Sektion 7 (Så gör du i Sverige) ligger
// sist, så den saknas när modellen slutat i förtid.
function cioFault(text, stopReason) {
  if (stopReason === 'max_tokens') return 'svaret kapades av längdgränsen';
  if (stopReason !== 'end_turn') return `modellen slutade i förtid (${stopReason || 'okänd orsak'})`;
  if (!String(text || '').trim()) return 'tomt svar från modellen';
  if (!/^(?:#{1,6}|\*\*)\s*(?:7[.):]?\s|.*Så gör du i Sverige)/mi.test(text)) return 'sektion 7 saknas i svaret';
  return null;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CIO_MODEL, CIO_SYSTEM_PROMPT, CIO_SYMBOLS, CIO_FIELD_NAMES, cioGatherMarketData, buildCioContext, cioUserMessage,
    cioHeadlines, cioFault, CIO_REGIMES, cioWithoutBlock, cioAllocation, cioChanges, cioHeld, cioReadings };
}
