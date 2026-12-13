// conny-stocks · Aktiescreenern + AI-triage.
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.

// ══════════ SCREENER ══════════
// Sektorerna (SECTOR_MAP) ligger i shared/sectors.js och delas med motorns CIO-analys.
document.getElementById('sector-filters').innerHTML = ['alla', ...Object.keys(SECTOR_MAP)].map(s =>
  `<div class="filter-chip${s === 'alla' ? ' on' : ''}" data-s="${s}" title="${s === 'alla' ? '' : escHtml(SECTOR_MAP[s].desc)}" onclick="setFilter(this,'sector',event)">${s === 'alla' ? 'Alla sektorer' : s}</div>`).join('');
const REGION_FLAGS = { us:'🇺🇸', se:'🇸🇪', gb:'🇬🇧', de:'🇩🇪', fr:'🇫🇷', no:'🇳🇴', dk:'🇩🇰', fi:'🇫🇮',
  nl:'🇳🇱', ch:'🇨🇭', it:'🇮🇹', es:'🇪🇸', pt:'🇵🇹', be:'🇧🇪', at:'🇦🇹', ie:'🇮🇪', ca:'🇨🇦', jp:'🇯🇵' };

// Landskod ur Yahoo-suffixet, som reserv när q.market saknas.
const TICKER_SUFFIX_REGION = { '.ST':'se', '.OL':'no', '.CO':'dk', '.HE':'fi', '.DE':'de', '.F':'de',
  '.PA':'fr', '.AS':'nl', '.BR':'be', '.MI':'it', '.MC':'es', '.LS':'pt', '.VI':'at', '.SW':'ch',
  '.L':'gb', '.IR':'ie', '.TO':'ca' };
function marketFromTickerCode(sym){
  const s = (sym || '').toUpperCase();
  const dot = s.lastIndexOf('.');
  return dot < 0 ? 'us' : (TICKER_SUFFIX_REGION[s.slice(dot)] || '');
}
function fmtVol(v) {
  if(v >= 1e9) return (v/1e9).toFixed(1)+'B';
  if(v >= 1e6) return (v/1e6).toFixed(1)+'M';
  if(v >= 1e3) return (v/1e3).toFixed(1)+'K';
  return String(v);
}
function pct(v, color) {
  if(v == null) return '–';
  return (color ? '' : '') + (v>=0?'+':'') + v.toFixed(1) + '%';
}

const RATING_LABELS = { 'Strong Buy':'Stark köp', 'Buy':'Köp', 'Hold':'Behåll', 'Underperform':'Underprestera', 'Sell':'Sälj' };

// Valbara datakolumner. sortField = Yahoo-fält → sortering över HELA universumet.
// sortField:null = går bara att sortera på den aktuella sidan (Yahoo saknar fältet).
const COL_DEFS = {
  marknad: { label:'Marknad', align:'left',  sortField:null, val:s=>(s.r||''),
    cell:s=>`<td style="color:var(--text2);font-size:12px">${(s.r||'').toUpperCase()}</td>` },
  sektor:  { label:'Sektor', align:'left',  sortField:null, val:s=>(s.sektor||''),
    cell:s=>{const [bg,tc]=sectorColors[s.sektor]||['rgba(100,100,100,0.15)','#888'];return `<td><span class="sector-pill" style="background:${bg};color:${tc}">${escHtml(s.sektor)}</span></td>`;} },
  kurs:    { label:'Kurs', align:'right', sortField:'intradayprice', val:s=>(s.price!=null?s.price:-1),
    cell:s=>`<td style="text-align:right" class="td-mono">${s.kurs}</td>` },
  ytd:     { label:'ÅTD %', align:'right', sortField:null, val:s=>(s.ytd!=null?s.ytd:-1e9),
    cell:s=>`<td style="text-align:right;color:${(s.ytd||0)>=0?'var(--green)':'var(--red)'}" class="td-mono">${s.ytd!=null?pct(s.ytd):'…'}</td>` },
  dag:     { label:'Dag %', align:'right', sortField:'percentchange', val:s=>(s.dag!=null?s.dag:-1e9),
    cell:s=>`<td style="text-align:right;color:${(s.dag||0)>=0?'var(--green)':'var(--red)'}" class="td-mono">${pct(s.dag)}</td>` },
  ar52:    { label:'52v %', align:'right', sortField:'fiftytwowkpercentchange', val:s=>(s.ar52!=null?s.ar52:-1e9),
    cell:s=>`<td style="text-align:right;color:${(s.ar52||0)>=0?'var(--green)':'var(--red)'}" class="td-mono">${pct(s.ar52)}</td>` },
  pe:      { label:'P/E', align:'right', sortField:'peratio.lasttwelvemonths', val:s=>(s.pe!=null?s.pe:1e12),
    cell:s=>`<td style="text-align:right" class="td-mono">${s.pe!=null?s.pe.toFixed(1):'–'}</td>` },
  fpe:     { label:'Fwd P/E', align:'right', sortField:null, val:s=>(s.fpe!=null?s.fpe:1e12),
    cell:s=>`<td style="text-align:right" class="td-mono">${s.fpe!=null?s.fpe.toFixed(1):'–'}</td>` },
  pb:      { label:'P/B', align:'right', sortField:null, val:s=>(s.pb!=null?s.pb:1e12),
    cell:s=>`<td style="text-align:right" class="td-mono">${s.pb!=null?s.pb.toFixed(1):'–'}</td>` },
  eps:     { label:'EPS', align:'right', sortField:null, val:s=>(s.eps!=null?s.eps:-1e12),
    cell:s=>`<td style="text-align:right" class="td-mono">${s.eps!=null?s.eps.toFixed(2):'–'}</td>` },
  rating:  { label:'Analytiker', align:'left', sortField:null,
    val:s=>{const m=(s.rating||'').match(/^([\d.]+)/);return m?parseFloat(m[1]):99;},
    cell:s=>{ if(!s.rating) return '<td style="color:var(--text3)">–</td>'; const n=parseFloat(s.rating); const col=n<=1.5?'var(--green)':n<=2.5?'#86c34a':n<=3.5?'var(--amber)':'var(--red)'; const lbl=RATING_LABELS[(s.rating.split(' - ')[1]||'').trim()]||(s.rating.split(' - ')[1]||s.rating); return `<td style="font-size:12px;color:${col}">${escHtml(lbl)}</td>`; } },
  div:     { label:'Utd.%', align:'right', sortField:'forward_dividend_yield', val:s=>(s.div||0),
    cell:s=>`<td style="text-align:right" class="td-mono">${s.div>0?s.div.toFixed(1)+'%':'–'}</td>` },
  mcap:    { label:'Mkt cap', align:'right', sortField:'intradaymarketcap', val:s=>(s.mcap||0),
    cell:s=>`<td style="text-align:right;color:var(--text2);font-size:12px">${s.mcap!=null?(s.mcap>=1000?(s.mcap/1000).toFixed(1)+'T':s.mcap+'B'):'–'}</td>` },
  volym:   { label:'Volym', align:'right', sortField:'dayvolume', val:s=>(s.volym||0),
    cell:s=>`<td style="text-align:right;color:var(--text2);font-size:12px">${s.volym!=null?fmtVol(s.volym):'–'}</td>` },
  valuta:  { label:'Valuta', align:'left', sortField:null, val:s=>(s.valuta||''),
    cell:s=>`<td style="color:var(--text2);font-size:12px">${escHtml(s.valuta||'–')}</td>` },
  hi52:    { label:'52v hög', align:'right', sortField:null, val:s=>(s.hi52!=null?s.hi52:-1),
    cell:s=>`<td style="text-align:right" class="td-mono">${s.hi52!=null?fmtSekNum(s.hi52,2):'–'}</td>` },
  lo52:    { label:'52v låg', align:'right', sortField:null, val:s=>(s.lo52!=null?s.lo52:-1),
    cell:s=>`<td style="text-align:right" class="td-mono">${s.lo52!=null?fmtSekNum(s.lo52,2):'–'}</td>` },
  fwdeps:  { label:'Fwd EPS', align:'right', sortField:null, val:s=>(s.fwdeps!=null?s.fwdeps:-1e12),
    cell:s=>`<td style="text-align:right" class="td-mono">${s.fwdeps!=null?s.fwdeps.toFixed(2):'–'}</td>` },
  avgvol:  { label:'Snittvol.', align:'right', sortField:null, val:s=>(s.avgvol||0),
    cell:s=>`<td style="text-align:right;color:var(--text2);font-size:12px">${s.avgvol!=null?fmtVol(s.avgvol):'–'}</td>` },
};
const COL_ORDER = ['marknad','valuta','sektor','kurs','ytd','dag','ar52','hi52','lo52','pe','fpe','pb','eps','fwdeps','div','mcap','volym','avgvol','rating'];
const DEFAULT_COLS = ['marknad','sektor','kurs','ytd','pe','div','mcap']; // samma 7 som tidigare

function getCols() {
  try { const s = JSON.parse(localStorage.getItem('screenerCols')); if(Array.isArray(s) && s.length) return COL_ORDER.filter(k=>s.includes(k)); } catch(e){}
  return DEFAULT_COLS.slice();
}
function saveCols() { try { localStorage.setItem('screenerCols', JSON.stringify(visibleCols)); } catch(e){} }
let visibleCols = getCols();

function colspan() { return visibleCols.length + 3; } // kryssruta + Bolag + Detalj

function renderScreenerHead() {
  const arrow = k => sortCol===k ? `<span class="sort-arrow">${sortDir==='desc'?'▼':'▲'}</span>` : '';
  let th = `<tr><th style="width:28px"></th>`;
  th += `<th class="sortable" onclick="onSort('name')">Bolag${arrow('name')}</th>`;
  visibleCols.forEach(k => {
    const d = COL_DEFS[k];
    const pageOnly = !d.sortField;
    th += `<th class="sortable" style="text-align:${d.align}" title="${pageOnly?'Sorterar endast denna sida':'Sorterar alla aktier'}" onclick="onSort('${k}')">${d.label}${pageOnly?'<span class="sort-page" title="Endast denna sida">·</span>':''}${arrow(k)}</th>`;
  });
  th += `<th></th></tr>`;
  document.getElementById('screener-thead').innerHTML = th;
}

function onSort(key) {
  triageRankSort = false;
  if(sortCol === key) sortDir = (sortDir === 'desc') ? 'asc' : 'desc';
  else { sortCol = key; sortDir = (key === 'pe') ? 'asc' : 'desc'; }
  const d = COL_DEFS[key];
  if(d && d.sortField) { // global sortering via servern
    screenerSortField = d.sortField;
    screenerSortType = sortDir.toUpperCase();
    screenerPage = 0;
    loadScreener();
  } else { // ÅTD / Bolag / Marknad / Sektor – sortera bara aktuell sida
    renderScreenerHead();
    paintScreener();
  }
}

// ── Kolumnväljare ──
function toggleColMenu() {
  const m = document.getElementById('col-menu');
  const show = m.style.display === 'none';
  m.style.display = show ? 'block' : 'none';
  if(show) renderColMenu();
}
function renderColMenu() {
  document.getElementById('col-menu').innerHTML = COL_ORDER.map(k =>
    `<label><input type="checkbox" ${visibleCols.includes(k)?'checked':''} onchange="toggleCol('${k}')"> ${COL_DEFS[k].label}</label>`
  ).join('');
}
function toggleCol(k) {
  if(visibleCols.includes(k)) {
    if(visibleCols.length <= 1) return; // minst en kolumn kvar
    visibleCols = visibleCols.filter(x=>x!==k);
  } else {
    visibleCols = COL_ORDER.filter(x => visibleCols.includes(x) || x===k);
  }
  saveCols();
  renderScreenerHead();
  paintScreener();
  renderColMenu();
}

// Klick = välj bara den här. Ctrl/⌘-klick = lägg till eller ta bort ur urvalet.
// "Alla länder"/"Alla sektorer" nollställer alltid – de är inte kombinerbara.
function setFilter(el, type, ev) {
  const region = type === 'region';
  const set = region ? activeRegions : activeSectors;
  const val = region ? el.dataset.r : el.dataset.s;
  const multi = ev && (ev.ctrlKey || ev.metaKey);

  if(val === 'alla' || !multi){
    set.clear();
    if(val !== 'alla') set.add(val);
  } else if(set.has(val)){
    set.delete(val);                       // sista valet bort = tillbaka till "alla"
  } else {
    set.delete('norden');                  // gruppen krockar med enskilda länder
    set.add(val);
  }
  paintFilterChips();
  screenerPage = 0;
  loadScreener();
}

function paintFilterChips(){
  const mark = (sel, set, key) => document.querySelectorAll(sel + ' .filter-chip').forEach(c => {
    const v = c.dataset[key];
    c.classList.toggle('on', set.size ? set.has(v) : v === 'alla');
  });
  mark('#region-filters', activeRegions, 'r');
  mark('#sector-filters', activeSectors, 's');
}

// Raden under filtren: det man behöver veta om just det här urvalet.
const manyMarkets = f => f.regions.length !== 1 || f.regions[0] === 'norden';
function paintFilterHint(){
  const f = activeFilters();
  const noBanks = f.sectors.includes('Finans') && (f.num.maxEvEbitda != null || f.num.posFcf);
  document.getElementById('filter-hint').innerHTML = (noBanks
    ? '<span style="color:var(--amber)">Banker har varken EV/EBITDA eller fritt kassaflöde hos Yahoo, så de filtren tar bort alla banker. Använd P/E och ROE för Finans.</span><br>' : '') +
    (manyMarkets(f)
    ? 'Flera marknader valda — börsvärdessorteringen blir ungefärlig eftersom bolagen redovisas i olika valutor. Ctrl/⌘-klicka för att ändra urvalet.'
    : 'Tips: håll <b>Ctrl</b> (⌘ på Mac) för att välja flera länder eller sektorer samtidigt.');
}

function paintNumFilters(){
  for(const k of ['maxPe', 'maxEvEbitda', 'minRoe']){ const el = document.getElementById('nf-' + k); if(el) el.value = numFilters[k] != null ? numFilters[k] : ''; }
  const f = document.getElementById('nf-posFcf'); if(f) f.checked = !!numFilters.posFcf;
}
function setNumFilters(){
  const val = id => { const v = parseFloat((document.getElementById(id) || {}).value); return isFinite(v) ? v : null; };
  numFilters = { maxPe: val('nf-maxPe'), maxEvEbitda: val('nf-maxEvEbitda'), minRoe: val('nf-minRoe'),
                 posFcf: !!(document.getElementById('nf-posFcf') || {}).checked };
  screenerPage = 0;
  loadScreener();
}
function clearNumFilters(){
  numFilters = { maxPe: null, maxEvEbitda: null, minRoe: null, posFcf: false };
  paintNumFilters();
  screenerOrigin = null;
  screenerPage = 0;
  loadScreener();
}

// Hämta YTD + senaste kurs för en lista tickers via spark (chunkat, Yahoo klarar ~20/anrop).
async function fetchSparkPrices(symbols) {
  const out = {};
  const CHUNK = 15;
  const chunks = [];
  for(let i=0;i<symbols.length;i+=CHUNK) chunks.push(symbols.slice(i,i+CHUNK));
  const responses = await Promise.all(chunks.map(c =>
    fetchYahoo(`https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(c.join(','))}&range=ytd&interval=1d`).catch(()=>null)
  ));
  responses.forEach(data => {
    const results = (data && data.spark && data.spark.result) || [];
    results.forEach(r => {
      const resp = r.response && r.response[0]; if(!resp) return;
      const meta = resp.meta || {};
      const closes = ((resp.indicators && resp.indicators.quote[0] && resp.indicators.quote[0].close) || []).filter(v=>v!=null);
      const price = meta.regularMarketPrice != null ? meta.regularMarketPrice : (closes.length ? closes[closes.length-1] : null);
      if(price == null) return;
      let ytd = null;
      if(closes.length > 1) { const y = ((price-closes[0])/closes[0])*100; if(isFinite(y)) ytd = +y.toFixed(1); }
      out[r.symbol] = { price, ytd, currency: meta.currency };
    });
  });
  return out;
}

// Svaret från /api/screener → { quotes, total, tradableFilter }. Kastar när hämtningen misslyckas, så
// att ett fel hos Yahoo inte ser ut som "inga bolag matchar".
async function fetchScreener(params) {
  const res = await fetch('/api/screener?' + params);
  const data = await res.json().catch(() => null);
  const result = data && data.finance && data.finance.result && data.finance.result[0];
  if(!res.ok || !result) throw new Error((data && typeof data.error === 'string' && data.error) || `Yahoo svarade inte (${res.status})`);
  return result;
}

// Filtren som är inställda nu. Genomlysningens förslag (resolveScreenerConfig) har samma form.
const activeFilters = () => ({ regions: [...activeRegions], sectors: [...activeSectors], num: numFilters });

// Frågan till /api/screener för en filteruppsättning. Utan annat val: störst börsvärde först.
function screenerQuery(f, { offset = 0, size = 50, sortField = 'intradaymarketcap', sortType = 'DESC' } = {}) {
  // Valda sektorer kan blanda Yahoos "sector" och "industry" (Halvledare är en
  // bransch) – skicka dem som två listor, proxyn OR:ar ihop dem.
  const maps = f.sectors.map(s => SECTOR_MAP[s] || {});
  const params = new URLSearchParams();
  const sectorList = maps.map(m => m.sector).filter(Boolean);
  const industryList = maps.map(m => m.industry).filter(Boolean);
  if(sectorList.length) params.set('sector', sectorList.join(','));
  if(industryList.length) params.set('industry', industryList.join(','));
  if(f.regions.length) params.set('region', f.regions.join(','));
  for(const k of ['maxPe', 'maxEvEbitda', 'minRoe']) if(f.num[k] != null) params.set(k, f.num[k]);
  if(f.num.posFcf) params.set('posFcf', '1');
  params.set('tradable', '1');  // bara börser Avanza handlar på, en rad per bolag
  params.set('sortField', sortField);
  params.set('sortType', sortType);
  params.set('offset', offset);
  params.set('size', size);
  return params.toString();
}
// Tabellens sida, i vald sortering.
const screenerParams = (offset, size) => screenerQuery(activeFilters(), { offset, size, sortField: screenerSortField, sortType: screenerSortType });
// Vilka filter som gäller (utan sida/sortering) – AI-triagens kort stängs när de ändras.
const screenerFilterKey = () => JSON.stringify([[...activeRegions].sort(), [...activeSectors].sort(), numFilters]);

// Växelkurser per dollar till kolumnerna Fwd P/E och P/B (quoteMultiples), hämtas före raderna byggs. null = inte hämtade än:
// då visas inga omräknade tal för bolag med annan rapportvaluta.
let screenerFx = null;
async function loadScreenerFx() { try { screenerFx = (await fundFxRates()) || screenerFx; } catch(e) {} }

// En rad i tabellen ur en Yahoo-quote (/api/screener). Delas av sidan och AI-triagens val.
function screenerRow(q) {
  // Yahoos Fwd P/E och P/B är fel för bolag som rapporterar i en annan valuta, och P/B hundra gånger för högt i London.
  const trade = normPriceCurrency(q.currency), mixed = q.financialCurrency && trade.ccy && q.financialCurrency !== trade.ccy;
  const mult = quoteMultiples(q, trade, mixed ? screenerFx : null);
  // q.region är opålitlig (= query-regionen, ofta "US"). q.market = "se_market" ger rätt land.
  // Med flera valda marknader går det inte att gissa land ur filtret – då får
  // q.market avgöra ensam (den är rätt) och flaggan falla tillbaka på tickern.
  const only = activeRegions.size === 1 ? [...activeRegions][0] : '';
  const market = (q.market || '').split('_')[0] || (only && only !== 'norden' ? only : '');
  return {
    name: q.shortName || q.longName || q.symbol,
    ticker: q.symbol,
    r: market,
    sektor: activeSectors.size === 1 ? [...activeSectors][0] : (q.sector || 'Aktie'),
    kurs: q.regularMarketPrice != null ? fmtPrice(q.regularMarketPrice, q.currency) : '–',
    price: q.regularMarketPrice != null ? q.regularMarketPrice : null,
    ytd: null,
    dag: q.regularMarketChangePercent != null ? +q.regularMarketChangePercent.toFixed(1) : null,
    ar52: q.fiftyTwoWeekChangePercent != null ? +q.fiftyTwoWeekChangePercent.toFixed(1) : null,
    volym: q.regularMarketVolume != null ? q.regularMarketVolume : null,
    pe: q.trailingPE != null ? +q.trailingPE.toFixed(1) : null,
    fpe: mult.forwardPe != null ? +mult.forwardPe.toFixed(1) : null,
    pb: mult.pb != null ? +mult.pb.toFixed(1) : null,
    eps: q.epsTrailingTwelveMonths != null ? +q.epsTrailingTwelveMonths.toFixed(2) : null,
    rating: q.averageAnalystRating || null,
    // trailingAnnualDividendYield delar utdelningen i rapportvalutan med kursen i handelsvalutan – Nordea
    // i Stockholm fick 0,7 % i stället för 7,9 %. Används bara när valutorna är samma.
    div: q.dividendYield > 0 ? +q.dividendYield.toFixed(1)
         : (q.trailingAnnualDividendYield > 0 && q.financialCurrency === q.currency ? +(q.trailingAnnualDividendYield*100).toFixed(1) : 0),
    mcap: q.marketCap != null ? Math.round(q.marketCap/1e9) : null,
    valuta: q.currency || '',
    hi52: q.fiftyTwoWeekHigh != null ? q.fiftyTwoWeekHigh : null,
    lo52: q.fiftyTwoWeekLow != null ? q.fiftyTwoWeekLow : null,
    fwdeps: q.epsForward != null ? +q.epsForward.toFixed(2) : null,
    avgvol: q.averageDailyVolume3Month != null ? q.averageDailyVolume3Month : null,
    flag: REGION_FLAGS[market] || REGION_FLAGS[marketFromTickerCode(q.symbol)] || '🏳️'
  };
}

let screenerReload = false; // filter ändrades medan en hämtning pågick → hämta igen efteråt
async function loadScreener() {
  renderScreenerOrigin();
  paintFilterHint();
  if(screenerLoading) { screenerReload = true; return; }
  screenerLoading = true;
  renderScreenerHead();
  const tbody = document.getElementById('screener-tbody');
  tbody.innerHTML = `<tr><td colspan="${colspan()}" style="text-align:center;padding:28px;color:var(--text2)">Hämtar aktier…</td></tr>`;
  document.getElementById('pg-info').textContent = '';
  if(triageState && triageState.key !== screenerFilterKey()) closeTriage(); // korten gällde andra filter
  try {
    const result = await fetchScreener(screenerParams(screenerPage * SCREENER_SIZE, SCREENER_SIZE));
    screenerTotal = result.total || 0;
    screenerFilterInfo = result.tradableFilter || null;
    await loadScreenerFx();
    screenerResults = (result.quotes || []).map(screenerRow);
    paintScreener();
    if(triageState) renderTriageCards(); // korten visar ev. nya djupanalyser sedan sist
    // Berika med riktig ÅTD (och färsk kurs) via spark – separat anrop, uppdatera sen.
    const syms = screenerResults.map(s=>s.ticker);
    if(syms.length) {
      const prices = await fetchSparkPrices(syms);
      screenerResults.forEach(s => {
        const p = prices[s.ticker];
        if(p) { if(p.ytd != null) s.ytd = p.ytd; if(p.price != null) { s.price = p.price; s.kurs = fmtPrice(p.price, p.currency); } }
      });
      paintScreener();
    }
    setUpdatedStamp('stamp-screener');
  } catch(e) {
    tbody.innerHTML = `<tr><td colspan="${colspan()}" style="text-align:center;padding:28px;color:var(--red)">Kunde inte hämta aktier just nu. Försök igen.</td></tr>`;
  } finally {
    screenerLoading = false;
    if(screenerReload) { screenerReload = false; loadScreener(); }
  }
}

// Bakåtkompatibelt namn (kallas från navigation/init).
function renderScreener() { renderCioPicks(); renderPortfolioUse(); loadScreener(); }
// Genomlysningen som filtren kom från ('' = satta för hand) – den avgör vilken portfölj triagen väger in.
const screenerReviewTitle = () => { const c = screenerOrigin && screenerCfgs[screenerOrigin.key]; return (c && c.origin && c.origin.title) || ''; };

function paintScreener() {
  const q = (document.getElementById('name-search').value || '').toLowerCase().trim();
  const onlyTriage = triageOnly && triageState;
  let rows = (onlyTriage ? triageState.rows : screenerResults).filter(s => !q || s.name.toLowerCase().includes(q) || s.ticker.toLowerCase().includes(q));
  // Servern väljer vilka aktier som hamnar på sidan (globalt). Här ordnar vi sidan exakt efter
  // det VISADE värdet, så ordningen alltid matchar siffrorna (t.ex. P/E där Yahoos sorteringsfält
  // skiljer sig från det P/E-tal vi visar).
  const def = sortCol === 'name' ? { val:s=>s.name } : COL_DEFS[sortCol];
  if(onlyTriage && triageRankSort) rows = rows.slice().sort((a, b) => triagePickRank(a.ticker) - triagePickRank(b.ticker));
  else if(def && def.val) rows = rows.slice().sort((a,b) => {
    const va = def.val(a), vb = def.val(b);
    if(typeof va === 'string') { const c = va.localeCompare(vb,'sv'); return sortDir==='desc'?-c:c; }
    return sortDir==='desc' ? (vb-va) : (va-vb);
  });
  const tbody = document.getElementById('screener-tbody');
  if(!rows.length) {
    tbody.innerHTML = `<tr><td colspan="${colspan()}" style="text-align:center;padding:28px;color:var(--text2)">Inga aktier matchar.</td></tr>`;
  } else {
    tbody.innerHTML = rows.map(s => {
      const sel = screenerSel.has(s.ticker);
      const cells = visibleCols.map(k => COL_DEFS[k].cell(s)).join('');
      return `<tr class="${sel?'selected':''}" onclick="toggleScreenerRow('${escQuote(s.ticker)}')">
        <td><div class="chk ${sel?'on':''}">${sel?'✓':''}</div></td>
        <td><div class="td-name">${s.flag} ${triagePickRank(s.ticker) ? `<span class="triage-mark" title="Vald av AI-triagen (nr ${triagePickRank(s.ticker)})">✦${triagePickRank(s.ticker)}</span> ` : ''}${escHtml(s.name)}</div><div class="td-ticker">${escHtml(s.ticker)} ${verdictBadge(s.ticker)}</div></td>
        ${cells}
        <td><button onclick="event.stopPropagation();loadStock('${escQuote(s.ticker)}','${escQuote(s.name)}')" style="background:none;border:1px solid var(--border2);color:var(--text2);border-radius:6px;padding:3px 8px;font-size:11px;cursor:pointer">Detalj</button></td>
      </tr>`;
    }).join('');
  }
  const totalPages = Math.max(1, Math.ceil(screenerTotal / SCREENER_SIZE));
  const from = screenerTotal ? screenerPage*SCREENER_SIZE+1 : 0;
  const to = Math.min(screenerTotal, (screenerPage+1)*SCREENER_SIZE);
  // Totalen är uppskattad när filtret bara sett en del av universumet – markera det.
  const approx = screenerFilterInfo && screenerFilterInfo.estimated ? '≈' : '';
  document.getElementById('pg-info').textContent = screenerTotal
    ? `${from}–${to} av ${approx}${screenerTotal.toLocaleString('sv-SE')} · Sida ${screenerPage+1}/${totalPages}`
      + (screenerFilterInfo && screenerFilterInfo.dropped ? ` · ${screenerFilterInfo.dropped} dubbletter/ej Avanza-handlade dolda` : '')
    : '';
  document.getElementById('pg-prev').disabled = screenerPage <= 0;
  document.getElementById('pg-next').disabled = (screenerPage+1) >= totalPages;
  if(onlyTriage) {
    document.getElementById('pg-info').textContent = `Visar bara AI-triagens ${triageState.rows.length} val${triageRankSort ? ' i AI:ns ordning' : ''}`;
    document.getElementById('pg-prev').disabled = document.getElementById('pg-next').disabled = true;
  }
  updateSelBar();
}

function screenerPrev() { if(screenerPage>0){ screenerPage--; loadScreener(); } }
function screenerNext() {
  const totalPages = Math.ceil(screenerTotal / SCREENER_SIZE);
  if(screenerPage+1 < totalPages){ screenerPage++; loadScreener(); }
}

function toggleScreenerRow(ticker) {
  if(screenerSel.has(ticker)) { screenerSel.delete(ticker); delete screenerSelMeta[ticker]; }
  else { screenerSel.add(ticker); const m = screenerResults.find(s=>s.ticker===ticker) || (triageState && triageState.rows.find(s=>s.ticker===ticker)); if(m) screenerSelMeta[ticker] = m; }
  paintScreener();
}

function clearScreenerSel() { screenerSel.clear(); screenerSelMeta = {}; paintScreener(); }

function updateSelBar() {
  const n = screenerSel.size;
  document.getElementById('sel-count').textContent = n;
  document.getElementById('analyze-btn').disabled = n === 0;
  document.getElementById('compare-btn').disabled = n === 0;
}

function analyzeSelected() {
  const sel = [...screenerSel].map(t=>screenerSelMeta[t]).filter(Boolean);
  const names = sel.map(s=>s.name);
  const tickers = sel.map(s=>s.ticker);
  openAI();
  const prompt = names.length === 1
    ? `Analysera ${names[0]} (${tickers[0]}) – ge mig nyckeltal, styrkor, risker och en sammanfattande bedömning.`
    : `Jämför och analysera dessa aktier: ${names.join(', ')}. Visa styrkor, risker och vilken som ser mest attraktiv ut.`;
  stageAnalysis(prompt, names.length === 1 ? 'Analys: ' + names[0] : 'Jämförelse: ' + names.join(', '));
}

// ══════════ AI-TRIAGE (Aktiescreenern) ══════════
// Steg mellan screenern och djupanalysen: AI:n läser bruttolistan (bolagen som matchar filtren, störst
// börsvärde först, max 150, berikade med ROE, EV/EBITDA och FCF) och vaskar fram högst `targetCount`
// bolag mot CIO-analysen, starkaste först. Färre är ett giltigt svar, även inget alls. Svaret är
// maskinläsbart (<triage_result>) och blir kort med knapp vidare till Institutionell djupanalys.
// Modell + tankenivå väljs på AI-kostnader → Modeller per analys (aiPick('app-screener')).
// Tak för bruttolistan (~140 tokens och ett nyckeltalsanrop per bolag). Proxyn ger max 50 per sida.
const SCR_TRIAGE_GROSS = 150;
// client = clientFrame (shared/profile.js).
const triageSystemPrompt = (targetCount, client) => `Du är en obarmhärtig aktieanalytiker och 'stock picker' som arbetar för en svensk privatperson.
Din uppgift är att sålla marknadens brus. Du kommer att ta emot en JSON-lista med
aktier ur plattformens aktiescreener, samt vår CIO:s aktuella makro- och
sektorallokering.

${client}

UPPGIFT:
1. Analysera bruttolistan strikt utifrån CIO:ns makrovy. Om CIO:n förespråkar defensiva
   kassaflöden, kasta ut allt cykliskt. Om CIO:n varnar för multipelkontraktion, slakta
   alla bolag med orimligt höga P/E oavsett historisk tillväxt.
2. Välj ut HÖGST ${targetCount} bolag som uppvisar den överlägset starkaste asymmetrin
   mellan makroekonomisk medvind och fundamental prislapp (ROE, EV/EBITDA, P/E, FCF).
   Rangordna dem med det starkaste först.
3. Fyll inte ut listan. Håller färre än ${targetCount} bolag måttet väljer du färre, eller
   inget alls, och skriver varför i "note".

REGEL 1: INGET BRUS.
Du får inte skriva någon inledande text, hälsning eller övergripande sammanfattning.
Börja direkt med XML-taggen.

REGEL 2: MASKINLÄSBART FORMAT.
Din enda uppgift är att returnera ett JSON-objekt inkapslat i taggarna <triage_result>
och </triage_result>. Arrayen "top_picks" får innehålla högst ${targetCount} bolag, i
rangordning. "note" är null när du valt ${targetCount} bolag, annars max två meningar om
varför färre höll måttet.
Följ denna exakta struktur:

<triage_result>
{
  "top_picks": [
    {
      "ticker": "TICKER",
      "name": "Bolagsnamn",
      "sector": "Sektor",
      "justification": "Max två krasst formulerade meningar om varför bolaget överlever din utrensning givet CIO-vyn och bolagets nyckeltal."
    }
  ],
  "note": null
}
</triage_result>`;

// En filteruppsättning i klartext (till modellen, den sparade analysen och knapparna under genomlysningen).
function screenerFilterText(f = activeFilters()) {
  const label = code => { const c = document.querySelector(`#region-filters [data-r="${code}"]`); return c ? c.textContent.replace(/[^\p{L}\s-]/gu, '').trim() : code; };
  const parts = [f.regions.length ? f.regions.map(label).join(', ') : 'alla marknader',
                 f.sectors.length ? f.sectors.join(', ') : 'alla sektorer'];
  if(f.num.maxPe != null) parts.push('P/E ≤ ' + f.num.maxPe);
  if(f.num.maxEvEbitda != null) parts.push('EV/EBITDA ≤ ' + f.num.maxEvEbitda);
  if(f.num.minRoe != null) parts.push('ROE ≥ ' + f.num.minRoe + ' %');
  if(f.num.posFcf) parts.push('positivt fritt kassaflöde');
  return parts.join(' · ');
}

// Bruttolistan: bolagen som matchar filtren, störst börsvärde först hur tabellen än är sorterad (högst
// SCR_TRIAGE_GROSS), berikade med nyckeltalen prompten kräver – screenerns egna rader saknar ROE,
// EV/EBITDA och FCF – samt nästa rapportdatum och vår senaste djupanalys.
// Returnerar { list, quotes, total, missing }: total = hur många som matchar, missing = bolag utan nyckeltal.
async function triageGrossList(onProgress, filters = activeFilters()) {
  const byTicker = new Map();
  let total = 0;
  for(let offset = 0; offset < SCR_TRIAGE_GROSS; offset += 50) {
    const r = await fetchScreener(screenerQuery(filters, { offset, size: 50 }));
    total = r.total || total;
    const page = r.quotes || [];
    page.forEach(q => { if(q.symbol && !byTicker.has(q.symbol)) byTicker.set(q.symbol, q); });
    if(page.length < 50) break; // sista sidan (proxyns total är bara en uppskattning)
  }
  const quotes = [...byTicker.values()].slice(0, SCR_TRIAGE_GROSS);
  if(onProgress) onProgress(quotes.length, total);
  const fund = {};
  const load = async list => {
    for(let i = 0; i < list.length; i += 8) await Promise.all(list.slice(i, i + 8).map(async q => { fund[q.symbol] = await fetchFundamentals(q.symbol); }));
  };
  const [reports] = await Promise.all([nextReports(quotes.map(q => q.symbol)), loadDecisions(), load(quotes)]);
  await load(quotes.filter(q => !fund[q.symbol])); // Yahoo nekar ibland – de flesta kommer på andra försöket
  const list = quotes.map(q => {
    const deep = latestDeepVerdict(q.symbol);
    return { ...triageData(q, fund[q.symbol]), next_report: reports[q.symbol] || null,
      ...(deep ? { previous_deep_analysis: { date: String(deep.created_at).slice(0, 10), action: deep.action } } : {}) };
  });
  return { total: Math.max(total, quotes.length), quotes, list, missing: list.filter(x => x.fundamentals_missing).length };
}

// Nästa rapportdatum per ticker ur motorns kalender: "2026-12-17", eller "2026-12-17 (preliminärt)".
async function nextReports(tickers) {
  const out = {};
  if(!cloudEnabled || !sb || !tickers.length) return out;
  try {
    const { data } = await sb.from('earnings_calendar').select('ticker,report_date,estimate').in('ticker', tickers)
      .gte('report_date', new Date().toLocaleDateString('sv-SE')).order('report_date', { ascending: true });
    for(const r of data || []) if(!out[r.ticker]) out[r.ticker] = r.report_date + (r.estimate ? ' (preliminärt)' : '');
  } catch(e) {}
  return out;
}

// Banker och försäkringsbolag arbetar med kundernas pengar, så EV/EBITDA, fritt kassaflöde och nettoskuld
// säger inget om dem. De får P/B i stället. (Försäkringsförmedlare är vanliga tjänstebolag.)
const BANK_OR_INSURER = /^(Banks|Insurance(?! Brokers))/i;

// Ett bolags rad i bruttolistan (det AI:n läser och korten visar): Yahoo-quote + fundamenta.
function triageData(q, f) {
  f = f || {};
  const cur = q.currency || f.currency || null, bank = BANK_OR_INSURER.test(f.industry || '');
  const netDebt = (f.debt != null && f.cash != null) ? f.debt - f.cash : null;
  return {
    ticker: q.symbol, name: q.longName || q.shortName || q.symbol,
    sector: f.sector || q.sector || null, industry: f.industry || null,
    market: (q.market || '').split('_')[0] || null, currency: cur,
    market_cap_bn: q.marketCap != null ? deepR1(q.marketCap / 1e9) : null,
    pe_ttm: deepR1(q.trailingPE), pe_forward: deepR1('forwardPe' in f ? f.forwardPe : q.forwardPE), ev_ebitda: bank ? null : deepR1(f.evEbitda),
    roe_pct: deepR1(f.roe), operating_margin_pct: deepR1(f.opMargin), revenue_growth_pct: deepR1(f.revenueGrowth),
    fcf_mn: bank ? null : deepMn(f.fcf), fcf_yield_pct: bank ? null : deepR1(f.fcfYield),
    net_debt_to_ebitda: (!bank && netDebt != null && f.ebitda > 0) ? deepR2(netDebt / f.ebitda) : null,
    ...(f.sector === 'Financial Services' ? { price_to_book: deepR2(f.pb) } : {}),
    dividend_yield_pct: deepR2(f.div), chg_52w_pct: deepR1(q.fiftyTwoWeekChangePercent),
    price: q.regularMarketPrice != null ? q.regularMarketPrice : null,
    ...(!bank && f.evEbitda == null && f.currencyNote ? { currency_note: f.currencyNote } : {}), // varför EV/EBITDA saknas
    ...(['roe', 'evEbitda', 'fcf', 'opMargin', 'revenueGrowth'].every(k => f[k] == null) ? { fundamentals_missing: true } : {})
  };
}

// Användarmeddelandet: hur listan togs fram, hur fälten ska läsas och själva underlaget.
function triageUserMessage({ filters, origin, gross, total, missing, cio, portfolio, profile }) {
  const today = new Date().toLocaleDateString('sv-SE', { year:'numeric', month:'long', day:'numeric' });
  const few = portfolio && profile && portfolio.direct_companies < profile.min_companies;
  const n = filters.num, byNumbers = n.maxPe != null || n.maxEvEbitda != null || n.minRoe != null || n.posFcf;
  return `Dagens datum: ${today}.

Så togs gross_list fram:
- Filter i aktiescreenern: ${screenerFilterText(filters)}.${byNumbers ? '' : ' Inga nyckeltalsfilter är satta, så listan är inte förgallrad på pris eller kvalitet.'}${origin ? `\n- Filtren kommer från ${origin}.` : ''}
- ${total > gross.length ? `Ungefär ${total} bolag matchar. Listan är de ${gross.length} med störst börsvärde` : `Listan är alla ${gross.length} bolag som matchar, störst börsvärde först`}.${manyMarkets(filters) ? ' Börsvärdena är i lokal valuta, så ordningen mellan länder är ungefärlig.' : ''} Ordningen säger inget om kvalitet.${missing ? `\n- Nyckeltalen saknas för ${missing} av bolagen (fundamentals_missing). Välj ett sådant bara om resten av raden räcker, och säg det i motiveringen.` : ''}

Om underlaget:
- Välj bara bland bolagen i gross_list och ange ticker exakt som där. Samma bolag kan stå med flera aktieslag (t.ex. A och B): välj högst ett av dem.
- Fält som slutar på _mn är belopp i miljoner i bolagets rapportvaluta; market_cap_bn är miljarder i handelsvalutan.
- Multiplar och yield är jämförbara mellan bolagen: plattformen har räknat om dem när ett bolag rapporterar i en annan valuta än aktien handlas i. currency_note säger varför ett sådant tal saknas.
- EV/EBITDA, kassaflöde och nettoskuld gäller inte banker och försäkringsbolag (industry börjar med Banks eller Insurance, utom Insurance Brokers), så de fälten är null där. Bedöm dem på price_to_book mot ROE, på P/E och på utdelning. Var försiktig med samma mått för andra långivare och för investmentbolag.
- next_report är nästa rapportdatum. Ligger det inom två veckor: nämn det i motiveringen, eftersom rapporten kan ändra bilden.
- previous_deep_analysis är vår senaste djupanalys av bolaget (KÖP, AVVAKTA eller SÄLJ) och dess datum. Väljer du ett bolag som fick AVVAKTA eller SÄLJ ska motiveringen säga varför det ändå platsar.
- cio_directive är slutsatserna ur CIO-analysen som ska följas, och age_days hur gammal den är. Är den null finns ingen – välj då utifrån nyckeltalen.${cioHeldText(cio, 'Låt det inte ensamt avgöra ett val, och skriv i motiveringen när valet vilar på ett nytt råd.')}${profile ? `
- Klienten ska kunna äga bolaget hela sin horisont. Välj inte ett bolag vars medvind bara gäller de närmaste månaderna.` : ''}${portfolio ? `
- portfolio är klientens portfölj i procent, med fondernas innehåll inräknat.${portfolio.allocation_targets ? ' allocation_targets visar var varje del ligger (now_pct) och var den ska ligga enligt klientens profil (target_pct).' : ''}${few ? ` Klienten äger bara ${portfolio.direct_companies} bolag direkt, så ett nytt bolag är bättre än mer av ett som redan ägs.` : ''} Välj bolag som tillför något den saknar, och undvik att öka en sektor som redan väger tungt utan stöd i CIO-direktivet.${portfolio.needs ? ` portfolio.needs är vad portföljgenomlysningen ${portfolio.needs.from_review} sa att den behöver. Säg i motiveringen vilket behov bolaget fyller.` : ''}
- owned på ett bolag i gross_list är hur många procent av portföljen det redan är, direkt och via fonder. Välj inte ett bolag som ägs direkt utan att säga det och varför mer är rätt.` : ''}
- null betyder att datan saknas. Hitta inte på siffror.

<underlag>
${JSON.stringify({ cio_directive: cio, ...(portfolio ? { portfolio } : {}), gross_list: gross }, null, 1)}
</underlag>`;
}

// → { picks, note }, eller null när svaret inte går att läsa. En tom lista är ett giltigt svar.
function parseTriageResult(text) {
  const j = parseTagJson(text, 'triage_result');
  return j && Array.isArray(j.top_picks) ? { picks: j.top_picks, note: typeof j.note === 'string' ? j.note : '' } : null;
}

function closeTriage() {
  triageState = null; triageOnly = false;
  const out = document.getElementById('triage-out'); if(out) out.innerHTML = '';
  if(screenerResults.length) paintScreener(); // ta bort ✦-markeringarna i listan
}

// Kortets knapp: öppna bolaget och starta djupanalysen direkt när sidan laddat.
async function triageDeep(ticker, name) {
  await loadStock(ticker, name);
  if(currentTicker === ticker) runDeepAnalysis();
}

// Triagens val i tabellen: ✦ + AI:ns rangordning (1 = starkast), 0 = inte vald.
function triagePickRank(ticker) {
  if(!triageState) return 0;
  return triageState.picks.findIndex(p => p.ticker === ticker) + 1;
}

function renderTriageCards() {
  const out = document.getElementById('triage-out');
  const s = triageState;
  if(!out || !s) return;
  const kpi = (label, v, suf = '', dec = 1) => v != null ? `${label} ${fmtSekNum(v, dec)}${suf}` : null;
  const signed = (label, v) => v != null ? `${label} ${v >= 0 ? '+' : '−'}${fmtSekNum(Math.abs(v), 0)} %` : null;
  const cards = s.picks.map((p, i) => {
    const g = p.data, nm = escQuote(p.name || g.name), tk = escQuote(p.ticker);
    const kpis = [kpi('P/E', g.pe_ttm), kpi('EV/EBITDA', g.ev_ebitda), kpi('P/B', g.price_to_book), kpi('ROE', g.roe_pct, ' %'), kpi('FCF-yield', g.fcf_yield_pct, ' %')].filter(Boolean).join(' · ');
    const more = [kpi('Fwd P/E', g.pe_forward), signed('52 v', g.chg_52w_pct), signed('Oms.tillväxt', g.revenue_growth_pct),
      kpi('Nettoskuld/EBITDA', g.net_debt_to_ebitda, 'x'), kpi('Utd.', g.dividend_yield_pct, ' %'),
      g.market_cap_bn != null ? `Börsvärde ${fmtSekNum(g.market_cap_bn, 0)} md ${escHtml(g.currency || '')}` : null,
      g.next_report ? `Rapport ${new Date(g.next_report.slice(0, 10)).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' })}${/prel/.test(g.next_report) ? ' (prel.)' : ''}` : null].filter(Boolean).join(' · ');
    const [bg, tc] = sectorColors[p.sector] || ['rgba(100,100,100,0.15)', '#888'];
    const verdict = verdictBadge(p.ticker);
    return `<div class="card triage-card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
        <div><div style="font-weight:600">${i + 1}. ${escHtml(p.name || g.name)}</div>
          <div style="font-size:11px;color:var(--text3);font-family:var(--mono)">${escHtml(p.ticker)}${g.price != null ? ` · ${fmtSekNum(g.price, 2)} ${escHtml(g.currency || '')}` : ''}</div></div>
        ${p.sector ? `<span class="sector-pill" style="background:${bg};color:${tc};flex-shrink:0">${escHtml(p.sector)}</span>` : ''}
      </div>
      ${kpis ? `<div class="triage-kpis">${kpis}</div>` : ''}
      ${more ? `<div class="triage-kpis" style="color:var(--text3)">${more}</div>` : ''}
      <div class="triage-why">${escHtml(p.justification || '')}</div>
      ${g.owned ? `<div style="font-size:12px;color:var(--amber)">${g.owned.direct_pct ? `Du äger redan bolaget: ${fmtSekNum(g.owned.direct_pct, 1)} % av portföljen${g.owned.via_funds_pct ? ` och ${fmtSekNum(g.owned.via_funds_pct, 1)} % via fonder` : ''}` : `Ägs via fonder: ${fmtSekNum(g.owned.via_funds_pct, 1)} % av portföljen`}</div>` : ''}
      ${verdict ? `<div style="font-size:12px;color:var(--text2)">Djupanalys: ${verdict}</div>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="action-btn" onclick="triageDeep('${tk}','${nm}')">${verdict ? '↻ Ny djupanalys' : '✦ Kör Institutionell Djupanalys'}</button>
        <button class="ghost-btn" onclick="openModelAdd('${tk}','${nm}')">+ Modellportfölj</button>
        <button class="ghost-btn" onclick="loadStock('${tk}','${nm}')">Öppna</button>
      </div>
    </div>`;
  }).join('');
  const cio = s.cioText || (s.cio ? `CIO-direktiv: ${s.cio.source} (${s.cio.date})` : 'ingen CIO-analys hittades – urvalet bygger på nyckeltalen');
  const when = s.restored ? ` <span class="muted" style="font-weight:400">· körd ${escHtml(new Date(s.restored).toLocaleString('sv-SE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</span>` : '';
  out.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:10px">
      <div style="font-size:13px"><b>✦ AI-triage: ${s.picks.length} av ${s.grossCount} bolag</b>${when}
        <span class="muted" style="font-size:12px">· ${escHtml(s.filters)} · ${escHtml(cio)}</span></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${s.picks.length ? `<button class="ghost-btn" id="triage-only-btn" onclick="setTriageOnly(!triageOnly)">${triageOnly ? 'Visa hela listan' : '✦ Visa bara triagens val'}</button>` : ''}
        <button class="ghost-btn" onclick="closeTriage()">× Stäng korten</button>
      </div>
    </div>
    ${s.note ? `<div class="info-msg" style="white-space:pre-line">${escHtml(s.note)}</div>` : ''}
    <div class="triage-grid">${cards}</div>
    <div class="deep-meta" style="margin-top:0;margin-bottom:14px">${s.restored ? 'Hämtad ur Sparade analyser – kurser och nyckeltal är dagens' : 'Sparad i Sparade analyser · ' + escHtml(s.costMeta)}${!s.picks.length ? '' : ' · ' + (triageOnly ? 'listan nedan visar bara triagens val' : 'triagens val är markerade med ✦ i listan nedan')}</div>`;
}

// ✦ Visa bara triagens val: tabellen visar de utvalda bolagen (i AI:ns ordning, tills du
// sorterar på en rubrik) i stället för screenerns sida – valen kan ligga på olika sidor.
let triageOnly = false, triageRankSort = true;
async function setTriageOnly(on) {
  triageOnly = !!(on && triageState);
  triageRankSort = true;
  renderTriageCards();
  paintScreener();
  if(!triageOnly || triageState.rowsEnriched) return;
  const s = triageState;
  const prices = await fetchSparkPrices(s.rows.map(r => r.ticker)); // ÅTD + färsk kurs, som på sidan
  s.rows.forEach(r => {
    const p = prices[r.ticker];
    if(p) { if(p.ytd != null) r.ytd = p.ytd; if(p.price != null) { r.price = p.price; r.kurs = fmtPrice(p.price, p.currency); } }
  });
  s.rowsEnriched = true;
  if(triageState === s) paintScreener();
}

// ── ✦ Visa senaste triagen: senaste "AI-triage: …" i Sparade analyser (lokalt + molnet) blir
// kort och lista igen, med dagens kurser och nyckeltal – utan att köra om AI:n.
// Den sparade texten: rubrik och filter, ev. kommentarer, "1. **Namn (TICKER)**, Sektor – motivering" per
// bolag och sist hela bruttolistans tickers i ett dolt block (<gross_list>).
function parseSavedTriage(a) {
  if(!a || !/^AI-triage:/.test(a.title || '')) return null;
  const picks = [];
  for(const line of String(a.answer || '').split('\n')) {
    const m = line.match(/^\d+\.\s+\*\*(.+)\s+\(([^()]+)\)\*\*,\s*(.*?)\s+–\s+(.*)$/);
    if(m) picks.push({ ticker: m[2].trim(), name: m[1].trim(), sector: m[3] === '–' ? null : m[3], justification: m[4] });
  }
  if(!picks.length && !/^AI-triage: 0 av /.test(a.title)) return null; // 0 av N = inget bolag höll måttet
  const notes = String(a.answer).split(/\n{2,}/)[1] || '';
  const t = a.title.match(/av (\d+) bolag(?: \((.*)\))?$/), c = String(a.answer).match(/(CIO-direktiv: .*|utan CIO-direktiv)$/m);
  return { ts: a.ts, picks, grossCount: t ? +t[1] : picks.length, filters: (t && t[2]) || '', cioText: c ? c[1] : '',
    note: /^(\d+\. \*\*|<gross_list>)/.test(notes) ? '' : notes };
}
async function lastSavedTriage() {
  const list = aiAnalyses.filter(a => /^AI-triage:/.test(a.title || ''));
  if(sb && currentUser) {
    try {
      const { data } = await sb.from('analyses').select('created_at,title,answer').like('title', 'AI-triage:%').order('created_at', { ascending: false }).limit(1);
      (data || []).forEach(r => list.push({ ts: new Date(r.created_at).getTime(), title: r.title, answer: r.answer }));
    } catch(e) {}
  }
  list.sort((a, b) => b.ts - a.ts);
  for(const a of list) { const t = parseSavedTriage(a); if(t) return t; }
  return null;
}

// En Yahoo-quote (samma fält som /api/screener ger) ur /api/quote:s quoteSummary.
const YAHOO_REC = { strong_buy: 'Strong Buy', buy: 'Buy', hold: 'Hold', underperform: 'Underperform', sell: 'Sell' };
function quoteFromSummary(symbol, res) {
  const pr = res.price || {}, sd = res.summaryDetail || {}, ks = res.defaultKeyStatistics || {}, fd = res.financialData || {};
  const raw = o => (o && typeof o.raw === 'number') ? o.raw : (typeof o === 'number' ? o : null);
  const pct = o => raw(o) != null ? raw(o) * 100 : null;
  const first = (...v) => v.find(x => x != null);
  const rec = raw(fd.recommendationMean);
  return { symbol, shortName: pr.shortName || null, longName: pr.longName || null, currency: pr.currency || sd.currency || null,
    market: pr.market || null, sector: (res.assetProfile || {}).sector || null,
    regularMarketPrice: raw(pr.regularMarketPrice), regularMarketChangePercent: pct(pr.regularMarketChangePercent),
    regularMarketVolume: first(raw(pr.regularMarketVolume), raw(sd.volume)), averageDailyVolume3Month: first(raw(pr.averageDailyVolume3Month), raw(sd.averageVolume)),
    fiftyTwoWeekChangePercent: pct(ks['52WeekChange']), fiftyTwoWeekHigh: raw(sd.fiftyTwoWeekHigh), fiftyTwoWeekLow: raw(sd.fiftyTwoWeekLow),
    trailingPE: raw(sd.trailingPE), forwardPE: first(raw(sd.forwardPE), raw(ks.forwardPE)), priceToBook: raw(ks.priceToBook),
    epsTrailingTwelveMonths: raw(ks.trailingEps), epsForward: raw(ks.forwardEps),
    trailingAnnualDividendYield: raw(sd.trailingAnnualDividendYield), dividendYield: pct(sd.dividendYield),
    marketCap: first(raw(pr.marketCap), raw(sd.marketCap)), financialCurrency: fd.financialCurrency || null, returnOnEquity: pct(fd.returnOnEquity),
    averageAnalystRating: rec != null ? `${rec.toFixed(1)} - ${YAHOO_REC[fd.recommendationKey] || ''}` : null };
}

async function showLastTriage() {
  const out = document.getElementById('triage-out'), btn = document.getElementById('triage-last-btn');
  if(btn) btn.disabled = true;
  const id = ++triageRunId, live = () => id === triageRunId; // en pågående triage ritar inte över
  try {
    memoStatus(out, 'Hämtar senaste triagen ur Sparade analyser…');
    const saved = await lastSavedTriage();
    if(!live()) return;
    if(!saved) { out.innerHTML = '<div class="info-msg">Ingen sparad AI-triage hittades. Kör en triage först – den sparas i Sparade analyser.</div>'; return; }
    memoStatus(out, `Hämtar dagens kurser och nyckeltal för ${saved.picks.length} bolag…`);
    const got = {}, reports = await nextReports(saved.picks.map(p => p.ticker));
    await loadScreenerFx();
    for(let i = 0; i < saved.picks.length; i += 8) {
      await Promise.all(saved.picks.slice(i, i + 8).map(async p => {
        const f = await fetchFundamentals(p.ticker);
        if(f && f.summary) { const q = quoteFromSummary(p.ticker, f.summary); got[p.ticker] = { q, data: { ...triageData(q, f), next_report: reports[p.ticker] || null } }; }
      }));
    }
    if(!live()) return;
    const picks = saved.picks.map(p => ({ ...p, data: got[p.ticker] ? got[p.ticker].data : { ticker: p.ticker, name: p.name } }));
    const missing = saved.picks.length - Object.keys(got).length;
    triageState = { key: screenerFilterKey(), picks, grossCount: saved.grossCount, filters: saved.filters, cio: null, cioText: saved.cioText,
      costMeta: '', restored: saved.ts, note: [saved.note, missing && `Kurser saknas för ${missing} av bolagen – de syns bara som kort.`].filter(Boolean).join('\n'),
      rows: saved.picks.filter(p => got[p.ticker]).map(p => screenerRow(got[p.ticker].q)) };
    await setTriageOnly(picks.length > 0);
  } catch(e) {
    if(live()) out.innerHTML = `<div class="error-msg">Kunde inte visa senaste triagen: ${escHtml(e.message)}</div>`;
  } finally { if(btn) btn.disabled = false; }
}

let triageRunId = 0;
async function runTriage() {
  const out = document.getElementById('triage-out'), btn = document.getElementById('triage-btn');
  if(!getApiKey()) {
    out.innerHTML = '<div class="error-msg">Ingen API-nyckel. Klistra in din Anthropic-nyckel i AI-panelen (✦ AI-analys) först.</div>';
    return;
  }
  const targetCount = Math.max(1, Math.min(15, Number(document.getElementById('triage-count').value) || 5));
  const id = ++triageRunId, live = () => id === triageRunId; // "Visa senaste triagen" kan ta över rutan
  const filters = activeFilters(), key = screenerFilterKey(), filterText = screenerFilterText(filters), origin = screenerOriginText();
  const status = txt => { if(live()) memoStatus(out, txt); };
  const idle = label => { btn.disabled = false; btn.textContent = label; };
  const stop = (cls, msg) => { if(live()) out.innerHTML = `<div class="${cls}">${msg}</div>`; idle('✦ Kör AI-triage'); };
  const fail = msg => stop('error-msg', msg);
  btn.disabled = true; btn.textContent = '✦ Vaskar…';

  status('Hämtar bruttolistan – bolagen som matchar filtren, störst börsvärde först…');
  const cio = await latestCioDirective();
  if(!cioAgeOk(cio)) return stop('info-msg', CIO_AGE_STOP);
  let grossRes, pf;
  const reviewTitle = screenerReviewTitle();
  try {
    [grossRes, pf] = await Promise.all([triageGrossList((n, total) => status(`Hämtar ROE, EV/EBITDA och FCF för ${n} bolag${total > n ? ` (de ${n} största av ≈${total} som matchar – taket är ${SCR_TRIAGE_GROSS})` : ''}…`), filters), aiPortfolio(reviewTitle, cio)]);
  } catch(e) { return fail('Kunde inte hämta bruttolistan: ' + escHtml(e.message)); }
  const { list: gross, total, missing = 0 } = grossRes;
  if(!gross.length) return fail('Inga bolag matchar filtren – vidga urvalet och försök igen.');
  const missingText = missing ? `Nyckeltalen saknas för ${missing} av ${gross.length} bolag i bruttolistan.` : '';
  if(missing > gross.length / 3 && !confirm(`${missingText} Troligen svarar inte Yahoo som det ska just nu, och urvalet blir sämre.\n\nOK = kör ändå  ·  Avbryt = försök igen om en stund`))
    return stop('info-msg', `Avbrutet, inget AI-anrop gjordes. ${missingText} Försök igen om en stund.`);
  // Ägda bolag känns igen på namnet: ADR:en och hemmanoteringen har olika ticker.
  if(pf) for(const g of gross) { const o = ownedShare(pf.content, g.name); if(o && o.direct + o.viaFunds >= 0.1) g.owned = { direct_pct: o.direct, via_funds_pct: o.viaFunds }; }
  const target = Math.min(targetCount, gross.length);
  status(`AI:n vaskar fram högst ${target} av ${gross.length} bolag${total > gross.length ? ` (de största av ≈${total} som matchar)` : ''} ${cio ? 'mot CIO-direktivet' : '(ingen CIO-analys hittades – kör den på Översikt för ett skarpare urval)'}${pf ? ` och ${escHtml(pf.brief.name)}` : ''} – modellen tänker innan den svarar… ${missingText}`);

  const pick = await aiPick('app-screener'), client = clientOf(pf && pf.fund);
  const body = { ...pick.request(AI_LONG_OUTPUT), system: triageSystemPrompt(target, clientFrame(client)),
    messages: [{ role: 'user', content: triageUserMessage({ filters, origin, gross, total, missing, cio, portfolio: pf && pf.brief, profile: client === 'test' ? null : client }) }] };
  const result = await callClaudeStream(body);
  const costMeta = logAiRun('screener_triage', pick.model, result.usage); // även ett oläsbart svar har kostat
  const paid = costMeta ? `<div style="margin-top:6px;font-family:var(--mono);font-size:11px">${escHtml(costMeta)}</div>` : '';
  if(result.error) return fail('API-fel: ' + escHtml(result.error.message || result.error.type || 'okänt fel') + paid);

  const res = parseTriageResult(result.text);
  if(!res) return fail((result.stop_reason === 'max_tokens' ? escHtml(aiCutText('app-screener', body)) : 'AI:n svarade inte med ett giltigt urval. Försök igen.') + paid);
  const byTicker = new Map(gross.map(g => [g.ticker.toUpperCase(), g]));
  const seen = new Set();
  const known = res.picks.map(p => ({ ...p, data: byTicker.get(String(p.ticker || '').trim().toUpperCase()) })).filter(p => p.data);
  const picks = known.filter(p => !seen.has(p.data.ticker) && seen.add(p.data.ticker))
    .map(p => ({ ...p, ticker: p.data.ticker }))
    .slice(0, target);
  if(res.picks.length && !picks.length) return fail('AI:ns urval matchade inga bolag i bruttolistan. Försök igen.' + paid);

  const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();
  const notes = [
    !picks.length && 'Inget bolag i bruttolistan höll måttet enligt AI:n.',
    res.note && 'AI:ns kommentar: ' + oneLine(res.note),
    known.length < res.picks.length && `${res.picks.length - known.length} av AI:ns val fanns inte i bruttolistan och togs bort.`,
    missingText
  ].filter(Boolean);
  const title = `AI-triage: ${picks.length} av ${gross.length} bolag (${filterText})`;
  saveAnalysis({ ts: Date.now(), title, model: pick.model, cost: costMeta, answer: [
    `### AI-triage: ${picks.length} av ${gross.length} bolag\nFilter: ${filterText} · ${cio ? `CIO-direktiv: ${cio.source} (${cio.date})` : 'utan CIO-direktiv'}`,
    [...notes, origin && `Filtren kom från ${origin}.`, pf ? `Portföljen vägdes in: ${pf.label}.` : 'Ingen portfölj vägdes in.', client !== 'test' && (client ? `Följde ${profileBasis()}.` : 'Ingen investerarprofil var ifylld.')].filter(Boolean).join('\n'),
    picks.map((p, i) => `${i + 1}. **${p.name || p.data.name} (${p.ticker})**, ${p.sector || p.data.sector || '–'} – ${oneLine(p.justification)}`).join('\n'),
    `<gross_list>${JSON.stringify(gross.map(g => g.ticker))}</gross_list>` // allt AI:n valde bland – till uppföljningen
  ].filter(Boolean).join('\n\n') });
  // Urvalet till beslutsloggen (AI:ns träffsäkerhet) – varje kort är en köpkandidat.
  recordDecisions('triage', title, picks.map(p => ({
    ticker: p.ticker, name: p.name || p.data.name, action: 'KANDIDAT', price: p.data.price, currency: p.data.currency, note: p.justification })));
  idle('↻ Kör ny AI-triage');
  if(!live()) return;
  const quoteBy = new Map(grossRes.quotes.map(q => [q.symbol, q]));
  await loadScreenerFx();
  triageState = { key, picks, grossCount: gross.length, filters: filterText, cio, costMeta, note: notes.join('\n'), reviewTitle,
    rows: picks.filter(p => quoteBy.has(p.ticker)).map(p => screenerRow(quoteBy.get(p.ticker))) };
  triageOnly = false;
  renderTriageCards();
  if(screenerResults.length) paintScreener(); // ✦-markera triagens val i listan
}
