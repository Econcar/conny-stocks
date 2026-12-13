// conny-stocks · Sök + escHtml/escQuote, Min portfölj, portföljgraf och portföljgenomlysning.
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.

// ══════════ SEARCH ══════════
const searchInput = document.getElementById('search');
const searchResults = document.getElementById('search-results');

let searchTimer = null;
let searchSeq = 0;

// ══════════ PORTFÖLJ (Avanza-import) ══════════
let portfolio = loadPortfolioLocal();
let pfParsed = [];

function loadPortfolioLocal(){ try{ const s=localStorage.getItem('portfolio'); if(s) return JSON.parse(s); }catch(e){} return []; }
function savePortfolioLocal(){ try{ localStorage.setItem('portfolio', JSON.stringify(portfolio)); }catch(e){} }

// Kassa och importuppgifter – sparas lokalt och i molnet (user-settings.js, nyckeln 'portfolio'):
//   cash, cash_at   likvida medel och när de angavs
//   sparkonto, sparkonto_at   pengar på Avanzas sparkonto, utanför ISK, och när de angavs
//   imported_at     när innehaven senast importerades från Avanza
//   mv              { ticker: kr } Avanzas marknadsvärden vid importen (molntabellen portfolio saknar dem)
//   gav_sek         { ticker: kr } anskaffningskursen i kronor, med köptillfällets valutakurs (kolumnen GAV (SEK))
//   checks          { ticker: { ours, avanza } } när vårt värde avvek mer än 10 % från Avanzas vid importen,
//                   troligen för att tickern fått fel börs eller valuta. null = kontrollerat och rimligt
if(!userSettings.portfolio) { // kassan låg tidigare ensam i 'portfolio_cash'
  const v = parseFloat(localStorage.getItem('portfolio_cash') || '');
  if(isFinite(v)) userSettings.portfolio = { value: { cash: v }, at: null };
}
const portfolioMeta = () => getSetting('portfolio', {});
const setPortfolioMeta = patch => setSetting('portfolio', { ...portfolioMeta(), ...patch });
let portfolioCash = portfolioMeta().cash || 0; // läggs till i totalvärdet
function setCash(v){
  const n = pfNum(v); portfolioCash = n != null ? n : 0;
  setPortfolioMeta({ cash: portfolioCash, cash_at: new Date().toISOString() });
  renderPortfolio();
}
// Sparkontot ligger utanför ISK men är en del av sparandet: det ingår i totalen och i likviderna (pfCash), och hålls isär
// från kassan på investeringskontot i genomlysningens underlag och i orderlistan.
let portfolioSparkonto = portfolioMeta().sparkonto || 0;
const pfCash = () => portfolioCash + portfolioSparkonto;
function setSparkonto(v){
  const n = pfNum(v); portfolioSparkonto = n != null ? n : 0;
  setPortfolioMeta({ sparkonto: portfolioSparkonto, sparkonto_at: new Date().toISOString() });
  renderPortfolio();
}

// Börskod (MIC från Avanzas "Marknad") → Yahoo-suffix. '' = USA (inget suffix).
const MIC_SUFFIX = { XNYS:'', XNAS:'', ARCX:'', BATS:'', XASE:'', PINX:'', OTCM:'',
  XPAR:'.PA', XSTO:'.ST', XNGM:'.ST', FNSE:'.ST', XSAT:'.ST', XETR:'.DE', XFRA:'.DE',
  XLON:'.L', XAMS:'.AS', XBRU:'.BR', XHEL:'.HE', XCSE:'.CO', XOSL:'.OL', MERK:'.OL',
  XMIL:'.MI', XMAD:'.MC', XSWX:'.SW', XVTX:'.SW', XTSE:'.TO', XTSX:'.V', XLIS:'.LS',
  XWBO:'.VI', XIST:'.IS', XDUB:'.IR', XHKG:'.HK', XTKS:'.T' };
// Valuta → Yahoo FX-symbol (1 enhet i SEK).
const FX_SYMBOL = { USD:'SEK=X', EUR:'EURSEK=X', GBP:'GBPSEK=X', DKK:'DKKSEK=X',
  NOK:'NOKSEK=X', CAD:'CADSEK=X', CHF:'CHFSEK=X', JPY:'JPYSEK=X', PLN:'PLNSEK=X',
  ZAR:'ZARSEK=X', ILS:'ILSSEK=X', HKD:'HKDSEK=X', AUD:'AUDSEK=X' };

// Yahoos prisvaluta kan vara en minorenhet (pence, cent). Normalisera till
// huvudvaluta + delare. GBp/GBX = pence (÷100) osv – annars blir London-aktier
// (som prissätts i pence) 100× för dyra.
function normPriceCurrency(cur){
  const c = (cur || '').trim();
  const minor = { GBp:['GBP',100], GBX:['GBP',100], ZAc:['ZAR',100], ILA:['ILS',100], ZAX:['ZAR',100] };
  if(minor[c]) return { ccy: minor[c][0], div: minor[c][1] };
  return { ccy: c.toUpperCase(), div: 1 };
}

// Tolka svenskt tal ("36 622", "1 483,50") → number.
function pfNum(s){
  if(s==null) return null;
  const n = parseFloat(String(s).replace(/ /g,'').replace(/\s/g,'').replace(',', '.').replace(/[^0-9.\-]/g,''));
  return isFinite(n) ? n : null;
}

function avanzaToYahoo(kortnamn, marknad){
  const base = (kortnamn||'').trim().toUpperCase().replace(/\s+/g,'-');
  if(!base) return '';
  const suf = MIC_SUFFIX[(marknad||'').trim().toUpperCase()];
  return base + (suf != null ? suf : '');
}

// Dela en rad i celler med citattecken-hantering.
function splitDelimLine(line, delim){
  const out = []; let cur = '', q = false;
  for(let i = 0; i < line.length; i++){
    const ch = line[i];
    if(q){ if(ch === '"'){ if(line[i+1] === '"'){ cur += '"'; i++; } else q = false; } else cur += ch; }
    else { if(ch === '"') q = true; else if(ch === delim){ out.push(cur); cur = ''; } else cur += ch; }
  }
  out.push(cur);
  return out.map(s => s.trim());
}

// Text (CSV-fil eller inklistrad tabell) → rader av celler. Väljer avgränsare
// automatiskt: tab, semikolon eller komma; annars 2+ mellanslag (visuell tabell).
function parseCellRows(text){
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if(!lines.length) return [];
  const headerLine = lines.find(l => /namn/i.test(l)) || lines[0];
  let delim = null;
  if(headerLine.includes('\t')) delim = '\t';
  else if((headerLine.match(/;/g) || []).length >= 2) delim = ';';
  else if((headerLine.match(/,/g) || []).length >= 2) delim = ',';
  if(delim) return lines.map(l => splitDelimLine(l, delim));
  return lines.map(l => l.split(/ {2,}/).map(s => s.trim())); // sista utväg
}

const ISIN_RE = /\b[A-Z]{2}[A-Z0-9]{9}[0-9]\b/;

function ingestPortfolioCells(cellRows){
  const mapEl = document.getElementById('pf-map');
  if(!cellRows.length){ mapEl.innerHTML = '<div class="info-msg">Tom fil eller inklistring.</div>'; return; }
  let hi = cellRows.findIndex(c => c.some(x => /^\s*namn\s*$/i.test(x)) && c.some(x => /(kortnamn|isin|volym|antal|marknad)/i.test(x)));
  if(hi < 0) hi = 0;
  const header = cellRows[hi].map(c => c.trim().toLowerCase());
  const find = (...names) => {
    for(const n of names){ const i = header.indexOf(n); if(i >= 0) return i; }
    for(const n of names){ const i = header.findIndex(h => h.includes(n)); if(i >= 0) return i; }
    return -1;
  };
  // Avanza har GAV både i kronor och i aktiens valuta. Kolumnen i kronor får inte läsas som den andra.
  const gavSek = header.findIndex(h => /^gav\b.*(sek|kr)/.test(h)), gav = header.findIndex((h, i) => h.includes('gav') && i !== gavSek);
  const idx = { namn:find('namn'), kort:find('kortnamn'), vol:find('volym','antal'),
    gav, gavSek, val:find('valuta'), isin:find('isin'), mark:find('marknad'),
    mv:find('marknadsvärde','marknadsvarde') };
  // Papper som redan finns i portföljen behåller sin ticker, även en som rättats för hand.
  const known = new Map(portfolio.filter(h => h.isin).map(h => [h.isin, h.ticker])), rows = [];
  for(let i = hi+1; i < cellRows.length; i++){
    const c = cellRows[i].map(x => x.trim());
    if(c.length < 2) continue;
    const namn = idx.namn >= 0 ? c[idx.namn] : c[0];
    if(!namn || /^(summa|totalt|total)/i.test(namn)) continue;
    let isin = idx.isin >= 0 ? c[idx.isin] : '';
    if(!ISIN_RE.test(isin)){ const hit = c.map(x => (x.match(ISIN_RE) || [])[0]).find(Boolean); if(hit) isin = hit; }
    const kort = idx.kort >= 0 ? c[idx.kort] : '';
    const marknad = idx.mark >= 0 ? c[idx.mark] : '';
    rows.push({
      namn, kort, isin, marknad,
      qty: pfNum(idx.vol >= 0 ? c[idx.vol] : null),
      gav: pfNum(idx.gav >= 0 ? c[idx.gav] : null),
      gavSek: pfNum(idx.gavSek >= 0 ? c[idx.gavSek] : null),
      mv: pfNum(idx.mv >= 0 ? c[idx.mv] : null),
      currency: (idx.val >= 0 ? c[idx.val] : '') || '',
      ticker: known.get(isin) || avanzaToYahoo(kort, marknad)
    });
  }
  pfParsed = rows;
  renderPortfolioMap();
  if(rows.length) return verifyPortfolioTickers();
}

// Vad som skiljer den inlästa filen från det som är sparat. Samma papper känns igen på ISIN, annars på namnet. Flera rader
// (konton) med samma papper räknas ihop. → { added, removed, changed: [{ name, from, to }], same }
function portfolioDiff(saved, rows){
  const sum = list => { const m = new Map(); for(const h of list) { const name = h.name || h.namn || h.ticker, k = h.isin || name.toLowerCase(), e = m.get(k) || { name, qty: 0 }; e.qty += h.qty || 0; m.set(k, e); } return m; };
  const old = sum(saved), out = { added: [], removed: [], changed: [], same: 0 };
  for(const [k, h] of sum(rows)) {
    const key = old.has(k) ? k : [...old.keys()].find(x => old.get(x).name.toLowerCase() === h.name.toLowerCase()), was = old.get(key);
    old.delete(key);
    if(!was) out.added.push(h.name); else if(Math.abs(was.qty - h.qty) > 0.001) out.changed.push({ name: h.name, from: was.qty, to: h.qty }); else out.same++;
  }
  out.removed = [...old.values()].map(h => h.name);
  return out;
}

function parsePortfolioPaste(){
  const raw = (document.getElementById('pf-paste').value || '').trim();
  if(!raw){ document.getElementById('pf-map').innerHTML = '<div class="info-msg">Klistra in tabellen eller välj en CSV-fil först.</div>'; return; }
  ingestPortfolioCells(parseCellRows(raw));
}

function importPortfolioFile(input){
  const f = input.files && input.files[0];
  if(!f) return;
  const rd = new FileReader();
  rd.onload = () => { try { ingestPortfolioCells(parseCellRows(String(rd.result || ''))); } catch(e){ alert('Kunde inte läsa filen: ' + e.message); } };
  rd.onerror = () => alert('Kunde inte läsa filen.');
  rd.readAsText(f);
  input.value = '';
}

// Yahoo spark klarar inte hur många symboler som helst i ett anrop – dela upp.
async function fetchQuotesChunked(tickers){
  const out = {};
  for(let i = 0; i < tickers.length; i += 15){
    try { Object.assign(out, await fetchSparkData(tickers.slice(i, i+15))); } catch(e){}
  }
  return out;
}

// Per-ticker fundamenta via /api/quote (ett anrop/ticker, 8 parallellt): analytikernas
// köp/håll/sälj, P/E, direktavkastning, börsvärde och sektor – till valbara tabellkolumner.
// Används av både portföljen och bevakningslistan; den senare visar även
// nyckeltalen som annars bara finns i aktiescreenern (Fwd P/E, P/B, EPS, 52v, volym).
// Yahoo levererar procentfälten som bråkdelar (0.0032 = 0,32 %) – därför ×100.
async function fetchHoldingInfo(tickers){
  const g = x => (x && typeof x === 'object') ? x.raw : x;
  const out = {};
  for(let i = 0; i < tickers.length; i += 8){
    const chunk = tickers.slice(i, i + 8);
    await Promise.all(chunk.map(async t => {
      try {
        const r = await fetch('/api/quote?symbol=' + encodeURIComponent(t));
        const j = await r.json();
        const res = j && j.quoteSummary && j.quoteSummary.result && j.quoteSummary.result[0];
        if(!res) return;
        const sd = res.summaryDetail || {}, pr = res.price || {}, ap = res.assetProfile || {};
        const ks = res.defaultKeyStatistics || {}, th = res.topHoldings, fd = res.financialData || {};
        const tr = res.recommendationTrend && res.recommendationTrend.trend;
        const cur = Array.isArray(tr) ? (tr.find(x => x.period === '0m') || tr[0]) : null;
        let rec = null;
        if(cur){
          const buy = (cur.strongBuy||0)+(cur.buy||0), hold = cur.hold||0, sell = (cur.sell||0)+(cur.strongSell||0);
          if(buy + hold + sell > 0) rec = { buy, hold, sell };
        }
        const pe = g(sd.trailingPE);
        // Fwd P/E och P/B med samma valutaregler som aktiesidan (shared/valuation.js).
        const trade = normPriceCurrency(pr.currency || sd.currency), fin = fd.financialCurrency || null, roe = g(fd.returnOnEquity);
        const mult = quoteMultiples({ financialCurrency: fin, trailingPE: pe, forwardPE: g(sd.forwardPE) != null ? g(sd.forwardPE) : g(ks.forwardPE),
          priceToBook: g(ks.priceToBook), returnOnEquity: roe != null ? roe * 100 : null }, trade, fin && trade.ccy && fin !== trade.ccy ? await fundFxRates() : null);
        const dy = g(sd.dividendYield); const divy = dy != null ? +(dy*100).toFixed(2) : null;
        const mc = g(pr.marketCap) != null ? g(pr.marketCap) : g(sd.marketCap);
        const chg = g(pr.regularMarketChangePercent);
        const w52 = g(ks['52WeekChange']);
        // Insynshandel följer med utan extra anrop – /api/quote begär redan modulen.
        // Tomt för icke-US-bolag; de hämtas från FI i loadWatchlistInsyn().
        const insyn = insynSummering((((res.insiderTransactions || {}).transactions) || [])
          .map(x => ({ datum: (x.startDate && x.startDate.fmt) || null, text: x.transactionText || '' })));
        out[t] = { rec, insyn, langtNamn: pr.longName || pr.shortName || null,
          // Till holdingContent (shared/holdings.js): vad innehavet är och vad en fond innehåller.
          quoteType: pr.quoteType || null, sector: ap.sector || null, industry: ap.industry || null,
          mix: th ? { stock: g(th.stockPosition) || 0, bond: g(th.bondPosition) || 0, top: (th.holdings || []).map(x => [x.holdingName, g(x.holdingPercent) || 0]),
            sectors: (th.sectorWeightings || []).flatMap(o => Object.entries(o).map(([k, v]) => [k, g(v) || 0])).filter(([, v]) => v > 0) } : null,
          pe: pe != null ? +pe.toFixed(1) : null, divy,
          mcap: mc != null ? Math.round(mc/1e9) : null, sektor: ap.sector || null,
          price: g(pr.regularMarketPrice), valuta: pr.currency || sd.currency || null,
          marknad: pr.exchangeName || pr.fullExchangeName || null,
          dag: chg != null ? +(chg*100).toFixed(2) : null,
          ar52: w52 != null ? +(w52*100).toFixed(1) : null,
          hi52: g(sd.fiftyTwoWeekHigh), lo52: g(sd.fiftyTwoWeekLow),
          fpe: mult.forwardPe, pb: mult.pb,
          eps: g(ks.trailingEps), fwdeps: g(ks.forwardEps),
          volym: g(sd.volume), avgvol: g(sd.averageVolume) };
      } catch(e){}
    }));
  }
  return out;
}

// Steget mellan inläst och sparat: vad som ändras, vilken Yahoo-ticker varje innehav får, och knappen Spara.
function renderPortfolioMap(){
  const el = document.getElementById('pf-map');
  if(!pfParsed.length){ el.innerHTML = '<div class="info-msg">Hittade inga rader. Kontrollera att du kopierade hela tabellen (inkl. rubrikraden med Namn/Kortnamn/ISIN).</div>'; return; }
  const rows = pfParsed.map((r,i) => `
    <tr>
      <td style="text-align:center"><input type="checkbox" id="pf-inc-${i}" checked></td>
      <td>${escHtml(r.namn)}</td>
      <td><input id="pf-tk-${i}" value="${escHtml(r.ticker)}" style="width:120px;background:var(--surface2);border:1px solid var(--border2);border-radius:6px;color:var(--text);padding:4px 6px;font-family:var(--mono);font-size:12px"></td>
      <td style="text-align:right">${r.qty != null ? fmtSekNum(r.qty,0) : '–'}</td>
      <td style="text-align:right">${r.gav != null ? fmtSekNum(r.gav,2) : '–'} ${escHtml(r.currency)}</td>
      <td style="font-size:11px;color:var(--text3);font-family:var(--mono)">${escHtml(r.isin)}</td>
    </tr>`).join('');
  const d = portfolio.length ? portfolioDiff(portfolio, pfParsed) : null, list = (label, items) => items.length ? `<br><b>${label}:</b> ${items.map(escHtml).join(', ')}` : '';
  el.innerHTML = `
    <div class="pf-card" style="border-color:var(--amber)">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:12px;flex-wrap:wrap">
        <div style="font-weight:600;font-size:15px">${pfParsed.length} innehav inlästa, men <span style="color:var(--amber)">inte sparade än</span></div>
        <div style="display:flex;gap:8px">
          <button class="ghost-btn" id="pf-verify-btn" onclick="verifyPortfolioTickers()">Verifiera via Yahoo</button>
          <button class="action-btn" id="pf-save-btn" onclick="savePortfolio()">Spara portfölj</button>
        </div>
      </div>
      <div style="font-size:13px;line-height:1.7;color:var(--text2);margin-bottom:10px">${!d ? 'Stäm av listan och tryck på Spara portfölj.' : `Tills du trycker på Spara portfölj visar sidan den förra importen.${list('Nytt', d.added)}${list('Finns inte i filen och tas bort', d.removed)}${
        list('Ändrat antal', d.changed.map(c => `${c.name} ${fmtSekNum(c.from, 0)} → ${fmtSekNum(c.to, 0)}`))}${d.added.length + d.removed.length + d.changed.length ? `<br>${d.same} innehav har samma antal som förut.` : '<br>Antalen är desamma som förut.'}`}</div>
      <div id="pf-verify-msg"></div>
      <details${d ? '' : ' open'}><summary style="cursor:pointer;color:var(--accent);font-size:12px;user-select:none">Visa alla ${pfParsed.length} innehav och deras tickers</summary>
      <div style="overflow-x:auto;margin-top:8px"><table class="pf-table">
        <thead><tr><th></th><th style="text-align:left">Namn</th><th style="text-align:left">Yahoo-ticker</th><th style="text-align:right">Antal</th><th style="text-align:right">GAV</th><th style="text-align:left">ISIN</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="info-msg" style="margin-top:10px">Tickern styr vilken kurs som hämtas. Ändra den om den ser fel ut (t.ex. <b>VOLV-B.ST</b>, <b>CS.PA</b>, <b>AMZN</b>). Bocka ur innehav du inte vill spara.</div></details>
    </div>`;
}

// ISIN-landskod → Yahoo-suffix för hemmabörsen ('' = USA, inget suffix).
const ISIN_CC_SUFFIX = { US:'', GB:'.L', FR:'.PA', DE:'.DE', SE:'.ST', DK:'.CO', NO:'.OL',
  FI:'.HE', NL:'.AS', CH:'.SW', IT:'.MI', ES:'.MC', CA:'.TO', BE:'.BR', PT:'.LS',
  AT:'.VI', IE:'.IR', JP:'.T', HK:'.HK', AU:'.AX' };

// Välj bästa Yahoo-symbol bland sökträffar: undvik sifferprefix (1GOOGL.MI),
// föredra hemmabörsen för ISIN-landet, och aktie/ETF framför annat.
function pickBestQuote(quotes, row){
  const cc = (row.isin || '').slice(0,2).toUpperCase();
  const want = ISIN_CC_SUFFIX[cc]; // kan vara '' (USA) eller undefined (okänt land)
  const scored = quotes.map(q => {
    const sym = q.symbol || ''; let s = 0;
    if(/^[0-9]/.test(sym)) s -= 5;                       // undvik t.ex. 1GOOGL.MI
    const dot = sym.indexOf('.'); const suf = dot >= 0 ? sym.slice(dot) : '';
    if(want != null && suf === want) s += 4;             // rätt hemmabörs
    if(!suf) s += 1;                                     // USA-notering allt annat lika
    if(q.quoteType === 'EQUITY') s += 1;
    return { sym, s };
  }).sort((a,b) => b.s - a.s);
  return scored[0] && scored[0].sym;
}

async function resolveBestTicker(row){
  for(const q of [row.isin, row.namn].filter(Boolean)){
    let quotes = [];
    try {
      const j = await fetchYahoo(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0`);
      quotes = (j.quotes || []).filter(x => x.symbol && ['EQUITY','ETF','MUTUALFUND'].includes(x.quoteType));
    } catch(e){}
    if(quotes.length){ const best = pickBestQuote(quotes, row); if(best) return best; }
  }
  return '';
}

// Behåll tickers som redan ger kursdata (t.ex. rätt hemmabörs från Kortnamn+Marknad);
// slå bara upp de som saknar data. Så klobbras inte GOOGL till 1GOOGL.MI m.m.
// Körs av sig själv när en fil lästs in. Spara väntar så länge, annars sparas fonderna utan kurs.
async function verifyPortfolioTickers(){
  const btn = document.getElementById('pf-verify-btn'), save = document.getElementById('pf-save-btn'), msg = document.getElementById('pf-verify-msg');
  if(!btn) return;
  btn.disabled = save.disabled = true; btn.textContent = 'Kontrollerar kurser…';
  const inputs = pfParsed.map((_,i) => document.getElementById('pf-tk-'+i)), tickers = () => inputs.map(inp => inp.value.trim()), priced = (have, tk) => tk && have[tk] && have[tk].price != null;
  try {
    const have = await fetchQuotesChunked([...new Set(tickers().filter(Boolean))]);
    let n = 0;
    for(const [i, inp] of inputs.entries()){
      if(priced(have, inp.value.trim())) continue; // fungerar redan – rör inte
      btn.textContent = `Slår upp saknade (${++n})…`;
      const cand = await resolveBestTicker(pfParsed[i]);
      if(cand) inp.value = cand;
    }
    if(n) Object.assign(have, await fetchQuotesChunked([...new Set(tickers().filter(t => t && !have[t]))]));
    const missing = pfParsed.filter((_, i) => !priced(have, inputs[i].value.trim())).map(r => r.namn);
    msg.innerHTML = missing.length ? `<div class="info-msg" style="background:rgba(245,158,11,0.08);border-color:rgba(245,158,11,0.25);color:var(--amber)">Hittar ingen kurs för ${escHtml(missing.join(', '))}. Öppna listan och skriv rätt Yahoo-ticker, annars räknas de inte med i värdet.</div>` : '';
    if(missing.length) document.querySelector('#pf-map details').open = true;
  } finally { btn.textContent = 'Verifiera via Yahoo'; btn.disabled = save.disabled = false; }
}

async function savePortfolio(){
  const raw = [];
  pfParsed.forEach((r,i) => {
    const inc = document.getElementById('pf-inc-'+i); if(inc && !inc.checked) return;
    const tk = (document.getElementById('pf-tk-'+i)?.value || '').trim();
    if(!tk) return;
    raw.push({ ticker: tk, name: r.namn, isin: r.isin, qty: r.qty, gav: r.gav, gavSek: r.gavSek, mv: r.mv, currency: r.currency });
  });
  if(!raw.length){ alert('Inga innehav valda att spara.'); return; }
  // Slå ihop rader med samma ticker (samma aktie på flera konton – "Alla konton"):
  // summera antal och räkna viktad GAV. Krävs, annars krockar unika (user_id,ticker).
  const byT = new Map();
  for(const h of raw){
    const ex = byT.get(h.ticker);
    if(!ex){ byT.set(h.ticker, { ...h }); continue; }
    const q1 = ex.qty || 0, q2 = h.qty || 0, tot = q1 + q2;
    ex.gavSek = ex.gavSek != null && h.gavSek != null && tot > 0 ? +((ex.gavSek*q1 + h.gavSek*q2)/tot).toFixed(4) : null;
    if(ex.gav != null && h.gav != null && tot > 0) ex.gav = +(((ex.gav*q1 + h.gav*q2)/tot).toFixed(4));
    else if(ex.gav == null) ex.gav = h.gav;
    ex.qty = tot || ex.qty;
    if(ex.mv != null || h.mv != null) ex.mv = (ex.mv || 0) + (h.mv || 0);
    if(!ex.currency) ex.currency = h.currency;
    if(!ex.name) ex.name = h.name;
  }
  const list = [...byT.values()];
  portfolio = list;
  savePortfolioLocal();
  setPortfolioMeta({ imported_at: new Date().toISOString(), checks: {}, // renderPortfolio kontrollerar värdena
    mv: Object.fromEntries(list.filter(h => h.mv != null).map(h => [h.ticker, h.mv])), gav_sek: Object.fromEntries(list.filter(h => h.gavSek != null).map(h => [h.ticker, h.gavSek])) });
  const res = await pushPortfolioCloud(list);
  document.getElementById('pf-paste').value = '';
  document.getElementById('pf-map').innerHTML = `<div class="info-msg" style="background:rgba(34,197,94,0.08);border-color:rgba(34,197,94,0.25);color:var(--green)">✓ ${list.length} innehav sparade.</div>`;
  pfParsed = [];
  await renderPortfolio();
  if(res && res.ok === false) alert('Portföljen sparades lokalt, men molnsynk misslyckades: ' + (res.error || 'okänt fel') + '\nInnehaven visas ändå.');
}

async function pushPortfolioCloud(list){
  if(!sb || !currentUser) return { ok: true, skipped: true };
  try {
    // Upsert (uppdatera/lägg till) – raderar inte först, så inget wipe:as om det fallerar.
    const rows = list.map(h => ({ user_id: currentUser.id, ticker: h.ticker, name: h.name || null,
      isin: h.isin || null, quantity: h.qty, gav: h.gav, currency: h.currency || null }));
    const { error } = await sb.from('portfolio').upsert(rows, { onConflict: 'user_id,ticker' });
    if(error){ console.warn('portfolio upsert:', error.message); return { ok: false, error: error.message }; }
    // Ta bort innehav som inte längre finns kvar (utan att röra det vi just sparat).
    const existing = await sb.from('portfolio').select('ticker').eq('user_id', currentUser.id);
    if(existing.data){
      const keep = new Set(list.map(h => h.ticker));
      const stale = existing.data.map(r => r.ticker).filter(t => !keep.has(t));
      if(stale.length) await sb.from('portfolio').delete().eq('user_id', currentUser.id).in('ticker', stale);
    }
    return { ok: true };
  } catch(e){ console.warn('portfolio push:', e.message); return { ok: false, error: e.message }; }
}
async function pullPortfolioCloud(){
  if(!sb || !currentUser) return null;
  const { data, error } = await sb.from('portfolio').select('ticker,name,isin,quantity,gav,currency').order('name');
  if(error){ console.warn('portfolio pull:', error.message); return null; }
  return data.map(r => ({ ticker: r.ticker, name: r.name, isin: r.isin, qty: r.quantity, gav: r.gav, currency: r.currency }));
}

async function removeHolding(tk){
  portfolio = portfolio.filter(h => h.ticker !== tk);
  savePortfolioLocal();
  if(sb && currentUser){ try { await sb.from('portfolio').delete().eq('user_id', currentUser.id).eq('ticker', tk); } catch(e){} }
  renderPortfolio();
}

// Sortering av portföljtabellen (klickbara rubriker). Standard: värde fallande.
let pfSort = { col: 'value', dir: 'desc' };
let pfEnriched = [];
function sortPortfolio(col){
  if(pfSort.col === col) pfSort.dir = pfSort.dir === 'asc' ? 'desc' : 'asc';
  else pfSort = { col, dir: col === 'name' ? 'asc' : 'desc' };
  renderPortfolioTable();
}
function renderPortfolioTable(){
  const wrap = document.getElementById('pf-table-wrap'); if(!wrap) return;
  const dir = pfSort.dir === 'asc' ? 1 : -1;
  const total = pfEnriched.reduce((s,r) => s + (r.valSek || 0), 0);
  const ctx = { total };
  const getk = pfSort.col === 'name' ? (r=>r.name)
    : (PF_COL_DEFS[pfSort.col] ? (r => PF_COL_DEFS[pfSort.col].val(r, ctx)) : (r => r.valSek));
  const sorted = pfEnriched.slice().sort((a,b) => {
    const va = getk(a), vb = getk(b);
    if(va == null && vb == null) return 0;
    if(va == null) return 1; if(vb == null) return -1;
    if(typeof va === 'string' && typeof vb === 'string') return va < vb ? -dir : va > vb ? dir : 0;
    return (va - vb) * dir;
  });
  const arrow = c => pfSort.col === c ? (pfSort.dir === 'asc' ? ' ▲' : ' ▼') : '';
  const s = 'cursor:pointer;user-select:none';
  const periodChips = PF_PERIODS.map(([p,lbl]) =>
    `<div class="filter-chip${p===pfPeriod?' on':''}" onclick="setPfPeriod('${p}')">${lbl}</div>`).join('');
  const headCells = pfVisibleCols.map(k =>
    `<th style="text-align:${PF_COL_DEFS[k].align||'right'};${s}" onclick="sortPortfolio('${k}')">${escHtml(pfColLabel(k))}${arrow(k)}</th>`).join('');
  const bodyRows = sorted.map(r => `<tr onclick="loadStock('${escQuote(r.h.ticker)}','${escQuote(r.h.name||r.h.ticker)}')" style="cursor:pointer">
      <td>${escHtml(r.h.name||r.h.ticker)}<div style="font-size:10px;color:var(--text3);font-family:var(--mono)">${escHtml(r.h.ticker)}</div></td>
      ${pfVisibleCols.map(k => PF_COL_DEFS[k].cell(r, ctx)).join('')}
      <td style="text-align:center"><button class="wl-remove" title="Ta bort" onclick="event.stopPropagation();removeHolding('${escQuote(r.h.ticker)}')" style="opacity:.6">×</button></td>
    </tr>`).join('');
  wrap.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
      <div class="filter-row" style="margin:0;align-items:center"><span style="font-size:12px;color:var(--text3)">Utveckling:</span>${periodChips}</div>
      <div style="position:relative">
        <button class="filter-input" onclick="togglePfColMenu()" style="width:auto;cursor:pointer">⚙ Kolumner</button>
        <div id="pf-col-menu" class="col-menu" style="display:none;left:auto;right:0"></div>
      </div>
    </div>
    <div style="overflow-x:auto"><table class="pf-table">
    <thead><tr>
      <th style="text-align:left;${s}" onclick="sortPortfolio('name')">Innehav${arrow('name')}</th>
      ${headCells}
      <th></th>
    </tr></thead>
    <tbody>${bodyRows}</tbody>
  </table></div>`;
}

// Utveckling över en period ur en 1-årsserie {dates,closes}. Hittar stängningen
// på/före måldatumet och jämför med senaste. ÅTD = från årets första handelsdag.
function pfReturn(series, period){
  if(!series || !series.closes || series.closes.length < 2) return null;
  const { dates, closes } = series;
  const lastC = closes[closes.length - 1], lastD = dates[dates.length - 1];
  let target;
  if(period === 'ytd'){ target = lastD.slice(0,4) + '-01-01'; }
  else { const days = period === '1w' ? 7 : period === '1mo' ? 30 : period === '2y' ? 730 : period === '5y' ? 1825 : 365;
    const d = new Date(lastD + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - days); target = d.toISOString().slice(0,10); }
  let idx = -1;
  for(let i = 0; i < dates.length; i++){ if(dates[i] <= target) idx = i; else break; }
  if(idx < 0) idx = 0; // måldatum före seriestart → använd första kända kurs
  const baseC = closes[idx];
  return (baseC != null && baseC !== 0) ? (lastC/baseC - 1)*100 : null;
}

// Valbar utvecklingsperiod för portföljtabellen.
let pfPeriod = '1d';
const PF_PERIODS = [['1d','1 dag'],['1w','1 vecka'],['1mo','1 mån'],['ytd','ÅTD'],['1y','1 år'],['2y','2 år'],['5y','5 år']];
const pfPeriodLabel = () => (PF_PERIODS.find(p => p[0] === pfPeriod) || PF_PERIODS[0])[1];
function setPfPeriod(p){ pfPeriod = p; renderPortfolioTable(); }

// Valbara kolumner i portföljtabellen (Innehav visas alltid först, × alltid sist).
// Samma mönster som aktiescreenerns ⚙ Kolumner. label kan vara en funktion (period).
const PF_COL_DEFS = {
  qty:    { label:'Antal', val:r=>r.h.qty, cell:r=>`<td style="text-align:right">${r.h.qty!=null?fmtSekNum(r.h.qty,0):'–'}</td>` },
  gav:    { label:'GAV', val:r=>r.h.gav, cell:r=>`<td style="text-align:right">${r.h.gav!=null?fmtSekNum(r.h.gav,2):'–'} ${escHtml(r.h.currency||'')}</td>` },
  price:  { label:'Kurs', val:r=>r.price, cell:r=>`<td style="text-align:right">${r.price!=null?fmtSekNum(r.price,2):'–'}${r.price!=null&&r.priceCcy!==(r.h.currency||'SEK').toUpperCase()?' '+escHtml(r.priceCcy):''}</td>` },
  change: { label:()=>pfPeriodLabel(), val:r=>r.rets?r.rets[pfPeriod]:null,
    cell:r=>{const c=r.rets?r.rets[pfPeriod]:null;const col=c==null?'var(--text3)':(c>=0?'var(--green)':'var(--red)');return `<td style="text-align:right;color:${col}">${c!=null?fmtSekPct(c):'–'}</td>`;} },
  gain:   { label:'Sedan köp', val:r=>r.gain,
    cell:r=>{const col=r.gain==null?'var(--text3)':(r.gain>=0?'var(--green)':'var(--red)');return `<td style="text-align:right;color:${col}">${r.gain!=null?fmtSekPct(r.gain):'–'}</td>`;} },
  weight: { label:'Andel', val:(r,c)=>c.total?(r.valSek/c.total*100):null,
    cell:(r,c)=>{const w=(c.total&&r.valSek!=null)?(r.valSek/c.total*100):null;return `<td style="text-align:right">${w!=null?w.toFixed(1)+'%':'–'}</td>`;} },
  plkr:   { label:'Vinst/förlust', val:r=>r.plSek,
    cell:r=>{const v=r.plSek;const col=v==null?'var(--text3)':(v>=0?'var(--green)':'var(--red)');return `<td style="text-align:right;color:${col}">${v!=null?(v>=0?'+':'')+fmtSekNum(v,0)+' kr':'–'}</td>`;} },
  rec:    { label:'Analytiker', val:r=>r.recBuy,
    cell:r=>{if(!r.rec)return '<td style="text-align:right"><span style="color:var(--text3)">–</span></td>';const t=r.rec.buy+r.rec.hold+r.rec.sell;return `<td style="text-align:right;white-space:nowrap;font-size:12px"><span style="color:var(--green)">${r.rec.buy} köp</span> · ${r.rec.hold} håll · <span style="color:var(--red)">${r.rec.sell} sälj</span><div style="font-size:10px;color:var(--text3)">${t} analytiker</div></td>`;} },
  pe:     { label:'P/E', val:r=>r.pe, cell:r=>`<td style="text-align:right">${r.pe!=null?r.pe.toFixed(1):'–'}</td>` },
  div:    { label:'Direktavk.', val:r=>r.divy, cell:r=>`<td style="text-align:right">${(r.divy!=null&&r.divy>0)?r.divy.toFixed(1)+'%':'–'}</td>` },
  mcap:   { label:'Börsvärde', val:r=>r.mcap, cell:r=>`<td style="text-align:right;color:var(--text2);font-size:12px">${r.mcap!=null?(r.mcap>=1000?(r.mcap/1000).toFixed(1)+'T':r.mcap+'B'):'–'}</td>` },
  slag:   { label:'Tillgångsslag', align:'left', val:r=>classText(r.content), cell:r=>`<td style="color:var(--text2);font-size:12px">${escHtml(classText(r.content))}${r.content.estimated?' (uppskattat)':''}</td>` },
  sektor: { label:'Sektor', align:'left', val:r=>r.sektor||'', cell:r=>`<td style="color:var(--text2);font-size:12px">${escHtml(r.sektor||'–')}</td>` },
  valuta: { label:'Valuta', align:'left', val:r=>r.priceCcy||'', cell:r=>`<td style="color:var(--text2);font-size:12px">${escHtml(r.priceCcy||'–')}</td>` },
  avanza: { label:'Avanza-värde', val:r=>r.h.mv, cell:r=>`<td style="text-align:right;color:var(--text2)">${r.h.mv!=null?fmtSekNum(r.h.mv,0)+' kr':'–'}</td>` },
  value:  { label:'Värde', val:r=>r.valSek, cell:r=>{const col=r.off?'var(--red)':'var(--text)';return `<td style="text-align:right;color:${col}">${r.off?'⚠ ':''}${r.valSek!=null?fmtSekNum(r.valSek,0)+' kr':'–'}</td>`;} },
};
const PF_COL_ORDER = ['slag','qty','gav','price','change','gain','weight','plkr','rec','pe','div','mcap','sektor','valuta','avanza','value'];
const PF_DEFAULT_COLS = ['slag','qty','gav','price','change','gain','rec','value'];
const pfColLabel = k => { const l = PF_COL_DEFS[k].label; return typeof l === 'function' ? l() : l; };

function getPfCols(){
  try { const s = JSON.parse(localStorage.getItem('pfCols')); if(Array.isArray(s) && s.length) return PF_COL_ORDER.filter(k => s.includes(k)); } catch(e){}
  return PF_DEFAULT_COLS.slice();
}
let pfVisibleCols = getPfCols();
function savePfCols(){ try { localStorage.setItem('pfCols', JSON.stringify(pfVisibleCols)); } catch(e){} }
function togglePfColMenu(){ const m = document.getElementById('pf-col-menu'); const show = m.style.display === 'none'; m.style.display = show ? 'block' : 'none'; if(show) renderPfColMenu(); }
function renderPfColMenu(){ document.getElementById('pf-col-menu').innerHTML = PF_COL_ORDER.map(k =>
  `<label><input type="checkbox" ${pfVisibleCols.includes(k)?'checked':''} onchange="togglePfCol('${k}')"> ${pfColLabel(k)}</label>`).join(''); }
function togglePfCol(k){
  if(pfVisibleCols.includes(k)){ if(pfVisibleCols.length <= 1) return; pfVisibleCols = pfVisibleCols.filter(x => x !== k); }
  else pfVisibleCols = PF_COL_ORDER.filter(x => pfVisibleCols.includes(x) || x === k);
  savePfCols(); renderPortfolioTable(); renderPfColMenu();
}

// Innehaven från molnet (inloggad), med Avanzas värden från importen.
async function syncPortfolio(){
  const cloud = sb && currentUser ? await pullPortfolioCloud() : null;
  if(!cloud || !cloud.length) return;
  const { mv = {}, gav_sek = {} } = portfolioMeta();
  portfolio = cloud.map(h => ({ ...h, mv: mv[h.ticker], gavSek: gav_sek[h.ticker] }));
  savePortfolioLocal();
}

// Dagens kurser, värden i SEK och vad varje innehav innehåller → pfEnriched. history = även utvecklingen över
// tid, som bara tabellen i portföljvyn behöver (triagen och djupanalysen klarar sig utan).
let pfPricedAt = 0, pfHistory = {}; // pfHistory = fem års kurser per ticker, till tabellen och risken (js/risk.js)
async function pricePortfolio(history){
  const tickers = [...new Set(portfolio.map(h => h.ticker))];
  const slow = new Promise(r => setTimeout(r, 10000)); // svarar Avanza trögt klassas innehaven ur Yahoos uppgifter så länge
  // info: analytiker, P/E, direktavk., börsvärde, sektor och fondernas innehåll. hist: 1v … 5 år i tabellen.
  const [quotes, info, hist] = await Promise.all([fetchQuotesChunked(tickers), fetchHoldingInfo(tickers), history ? fetchSparkSeries(tickers, '5y') : {},
    Promise.race([loadInstruments(portfolio.map(h => h.isin)), slow])]);
  if(history) pfHistory = hist;
  // Valutakurser baseras på Yahoos EGEN prisvaluta per innehav (inte Avanzas etikett),
  // så pence/cent och felnoteringar hanteras rätt.
  const priceCcys = [...new Set(Object.values(quotes).map(q => normPriceCurrency(q.currency).ccy).filter(c => c && c !== 'SEK'))];
  const avanzaCcys = portfolio.map(h => (h.currency||'SEK').toUpperCase()).filter(c => c && c !== 'SEK');
  const allCcys = [...new Set([...priceCcys, ...avanzaCcys])];
  const fxSyms = [...new Set(allCcys.map(c => FX_SYMBOL[c]).filter(Boolean))];
  let fx = {};
  if(fxSyms.length){ try { const fd = await fetchSparkData(fxSyms); allCcys.forEach(c => { const s = FX_SYMBOL[c]; if(s && fd[s]) fx[c] = fd[s].price; }); } catch(e){} }
  const rateOf = c => { c = (c||'SEK').toUpperCase(); if(c === 'SEK') return 1; return fx[c] != null ? fx[c] : null; };

  pfEnriched = portfolio.map(h => {
    const q = quotes[h.ticker], day = q ? q.day : null;
    // Normalisera kursen till huvudvaluta (pence→pund) och räkna om med Yahoos valuta.
    const pc = q && q.currency ? normPriceCurrency(q.currency) : null;
    const price = q && q.price != null ? (pc ? q.price / pc.div : q.price) : null;
    const priceCcy = pc ? pc.ccy : (h.currency||'SEK').toUpperCase();
    const rate = rateOf(priceCcy);
    const gavRate = rateOf(h.currency);
    const valSek = (price != null && h.qty != null && rate != null) ? price*h.qty*rate : null;
    // Utan GAV i kronor räknas köpet om med dagens valutakurs, och valutans del av vinsten syns inte.
    const costSek = h.gavSek != null && h.qty != null ? h.gavSek*h.qty : (h.gav != null && h.qty != null && gavRate != null) ? h.gav*h.qty*gavRate : null;
    // Kursen kan gälla en annan notering än den Avanza räknar i (guld-ETC i pund i London, köpt i euro). Då räknas den om först.
    const sameCcy = priceCcy === (h.currency||'SEK').toUpperCase(), gavPrice = price == null || sameCcy ? price : rate != null && gavRate ? price*rate/gavRate : null;
    const gain = (gavPrice != null && h.gav) ? ((gavPrice - h.gav)/h.gav)*100 : null;
    const inf = info[h.ticker] || {};
    const rec = inf.rec || null;
    const content = holdingContent(h.name || h.ticker, priceCcy, instruments[h.isin] && instruments[h.isin].kind ? instruments[h.isin] : null, inf);
    // Utveckling över flera perioder ur 5-årshistoriken (1 dag kommer från kursanropet).
    const s = hist[h.ticker];
    const rets = { '1d': day, '1w': pfReturn(s,'1w'), '1mo': pfReturn(s,'1mo'), 'ytd': pfReturn(s,'ytd'),
                   '1y': pfReturn(s,'1y'), '2y': pfReturn(s,'2y'), '5y': pfReturn(s,'5y') };
    return { h, price, rate, valSek, costSek, gain, realCost: h.gavSek != null || ((h.currency || 'SEK').toUpperCase() === 'SEK' && priceCcy === 'SEK'), off: false, rec, recBuy: rec ? rec.buy : null, plSek: valSek != null && costSek != null ? valSek - costSek : null, priceCcy,
      pe: inf.pe != null ? inf.pe : null, divy: inf.divy != null ? inf.divy : null,
      mcap: inf.mcap != null ? inf.mcap : null, sektor: content.label, content, longName: inf.langtNamn || null,
      rets, name: (h.name||h.ticker).toLowerCase() };
  });
  pfPricedAt = Date.now();
}

async function renderPortfolio(){
  const view = document.getElementById('pf-view');
  if(!view) return;
  renderProfile();
  await syncPortfolio();
  if(!portfolio.length){ view.innerHTML = '<div class="info-msg">Ingen portfölj sparad än. Klistra in dina innehav från Avanza ovan och tryck Tolka → Spara.</div>'; return; }
  view.innerHTML = '<div class="info-msg">Hämtar kurser…</div>';
  await pricePortfolio(true);
  const sumOf = f => pfEnriched.reduce((s, r) => s + (f(r) || 0), 0);
  const hasMv = portfolio.some(h => h.mv != null), partial = pfEnriched.some(r => r.valSek == null);
  const totalSek = sumOf(r => r.valSek), totalCostSek = sumOf(r => r.costSek), totalMv = sumOf(r => r.h.mv);
  // Värdena jämförs med Avanzas en gång per innehav, och bara importdagen. Senare skiljer de sig
  // ändå, eftersom kurserna har rört sig.
  const meta = portfolioMeta(), checks = { ...meta.checks };
  if(meta.imported_at && daysAgo(meta.imported_at) === 0) {
    const todo = pfEnriched.filter(r => r.valSek != null && r.h.mv && !(r.h.ticker in checks));
    for(const r of todo) checks[r.h.ticker] = Math.abs(r.valSek / r.h.mv - 1) > 0.1 ? { ours: Math.round(r.valSek), avanza: Math.round(r.h.mv) } : null;
    if(todo.length) setPortfolioMeta({ checks });
  }
  for(const r of pfEnriched) r.off = !!checks[r.h.ticker];
  const outliers = pfEnriched.filter(r => r.off).map(r => `${r.h.name||r.h.ticker} (${r.h.ticker}): vårt värde ${fmtSekNum(checks[r.h.ticker].ours,0)} kr mot Avanzas ${fmtSekNum(checks[r.h.ticker].avanza,0)} kr`);
  const totalGain = totalCostSek > 0 ? ((totalSek - totalCostSek)/totalCostSek)*100 : null;
  view.innerHTML = `
    <div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:14px">
      <div class="kpi-card"><div class="kpi-label">Totalt värde${partial ? ' (delvis)' : ''}</div><div class="kpi-value">${fmtSekNum(totalSek + pfCash(),0)} kr</div>${pfCash() ? `<div class="kpi-sub muted">varav värdepapper ${fmtSekNum(totalSek,0)} kr</div>` : ''}</div>
      <div class="kpi-card"><div class="kpi-label">Likvida medel</div><input type="text" value="${portfolioCash ? fmtSekNum(portfolioCash,0) : ''}" placeholder="0" onchange="setCash(this.value)" style="width:120px;background:var(--surface2);border:1px solid var(--border2);border-radius:6px;color:var(--text);padding:6px 8px;font-family:var(--mono);font-size:18px;font-weight:600"></div>
      <div class="kpi-card" title="Pengar på Avanzas sparkonto, utanför ISK. Räknas in i portföljen och i räntor och kassa."><div class="kpi-label">Sparkonto utanför ISK</div><input type="text" id="pf-sparkonto" value="${portfolioSparkonto ? fmtSekNum(portfolioSparkonto,0) : ''}" placeholder="0" onchange="setSparkonto(this.value)" style="width:120px;background:var(--surface2);border:1px solid var(--border2);border-radius:6px;color:var(--text);padding:6px 8px;font-family:var(--mono);font-size:18px;font-weight:600"></div>
      ${hasMv ? `<div class="kpi-card"><div class="kpi-label">Avanza-värde (import)</div><div class="kpi-value">${fmtSekNum(totalMv,0)} kr</div></div>` : ''}
      ${totalGain != null ? `<div class="kpi-card"><div class="kpi-label">Utveckling vs GAV</div><div class="kpi-value" style="color:${totalGain>=0?'var(--green)':'var(--red)'}">${fmtSekPct(totalGain)}</div></div>` : ''}
      <div class="kpi-card"><div class="kpi-label">Antal innehav</div><div class="kpi-value">${portfolio.length}</div></div>
    </div>
    <div id="pf-dates" style="font-size:12px;color:var(--text3);margin:-4px 0 14px">${pfDatesHtml()}</div>
    <div id="pf-content" class="pf-card"></div>
    <div id="pf-risk" class="pf-card"></div>
    <div style="margin-bottom:12px;display:flex;gap:8px;flex-wrap:wrap">
      <button class="action-btn" id="pf-review-btn" onclick="runPortfolioReview('portfolio')" title="Portfolio Manager: stresstestar innehaven mot CIO-analysen och riskbarometern">✦ Kör Portföljgenomlysning</button>
      <button class="ghost-btn" id="pf-final-btn" onclick="runFinalStep()" title="Slutsteget: väger ihop genomlysningens åtgärder och djupanalyserna till en orderlista inom din profil">✦ Väg ihop köp och sälj</button>
    </div>
    <div class="cio-pick"></div>
    <div style="margin:-6px 0 12px">${aiGuideHtml('pm')}</div>
    <div id="pf-review-out" class="memo-box"></div>
    <div id="pf-final-out" class="memo-box"></div>
    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;margin-bottom:8px">
        <div class="card-title" style="margin:0">Portföljens utveckling <span id="pf-chart-change" style="font-weight:400;font-size:12px"></span></div>
        <div style="display:flex;gap:12px;flex-wrap:wrap">
          <div class="filter-row" style="margin:0">
            <div class="filter-chip" data-range="1mo" onclick="setPortfolioChartRange('1mo',this)">1M</div>
            <div class="filter-chip on" data-range="6mo" onclick="setPortfolioChartRange('6mo',this)">6M</div>
            <div class="filter-chip" data-range="ytd" onclick="setPortfolioChartRange('ytd',this)">ÅTD</div>
            <div class="filter-chip" data-range="1y" onclick="setPortfolioChartRange('1y',this)">1Å</div>
            <div class="filter-chip" data-range="2y" onclick="setPortfolioChartRange('2y',this)">2Å</div>
            <div class="filter-chip" data-range="5y" onclick="setPortfolioChartRange('5y',this)">5Å</div>
          </div>
          <div class="filter-row" style="margin:0">
            <div class="filter-chip on" data-mode="sek" onclick="setPortfolioChartMode('sek',this)">kr</div>
            <div class="filter-chip" data-mode="pct" onclick="setPortfolioChartMode('pct',this)">%</div>
          </div>
        </div>
      </div>
      <div style="height:220px"><canvas id="pf-chart"></canvas></div>
      <div id="pf-chart-note" style="font-size:11px;color:var(--text3);margin-top:8px"></div>
    </div>
    <div id="pf-table-wrap"></div>
    <div id="pf-analyses"></div>
    ${outliers.length ? `<div class="info-msg" style="margin-top:8px;background:rgba(239,68,68,0.08);border-color:rgba(239,68,68,0.25);color:var(--red)">⚠ De här innehaven avvek mer än 10 % från Avanzas värde vid importen. Kontrollera tickern, troligen är det fel börs eller valuta:<br>${outliers.map(escHtml).join('<br>')}</div>` : ''}
    ${partial ? '<div class="info-msg" style="margin-top:8px">Vissa värden saknas (okänd kurs eller valutakurs) och räknas inte in i totalen.</div>' : ''}`;
  renderPortfolioTable();
  renderPortfolioContent();
  renderPortfolioRisk();
  renderPortfolioAnalyses();
  renderPortfolioChart();
  renderCioPicks();
  setUpdatedStamp('stamp-portfolio');
}

// Hur färska innehaven och kassan är. Antalen kommer från importen, så en gammal import ger fel råd.
const PF_OLD_DAYS = 30;
function pfDatesHtml(){
  const m = portfolioMeta();
  const date = iso => `<b style="color:${daysAgo(iso) > PF_OLD_DAYS ? 'var(--amber)' : 'var(--text2)'}">${new Date(iso).toLocaleDateString('sv-SE', { day:'numeric', month:'short', year:'numeric' })}</b> (${agoText(iso)})`;
  const parts = [m.imported_at ? 'Innehaven importerades ' + date(m.imported_at) : 'Importdatum saknas. Det sparas nästa gång du importerar innehaven'];
  if(m.cash_at) parts.push('kassan angavs ' + date(m.cash_at));
  if(m.sparkonto && m.sparkonto_at) parts.push('sparkontot angavs ' + date(m.sparkonto_at));
  const note = settingsCloudNote('Kassan och datumen');
  return parts.join(' · ') + '.' + (note ? ' ' + escHtml(note) : '');
}

// ══════════ PORTFÖLJGRAF ══════════
let portfolioChartRange = '6mo';
let portfolioChartMode = 'sek';   // 'sek' = kronvärde, 'pct' = rebaserad % från start
let portfolioChartInstance = null;

function setPortfolioChartRange(range, el){
  portfolioChartRange = range;
  document.querySelectorAll('#section-portfolio [data-range]').forEach(c => c.classList.remove('on'));
  if(el) el.classList.add('on');
  renderPortfolioChart();
}
function setPortfolioChartMode(mode, el){
  portfolioChartMode = mode;
  document.querySelectorAll('#section-portfolio [data-mode]').forEach(c => c.classList.remove('on'));
  if(el) el.classList.add('on');
  renderPortfolioChart();
}

// Spark med tidsstämplar (fetchSparkData slänger dem). {sym:{dates:[YYYY-MM-DD],closes:[],currency}}
// Yahoos dagskurs för en valuta är kursen när dagen börjar, alltså stängningen dagen före, och stämplas vid midnatt i
// London (23:00 UTC på sommaren). Varje kurs flyttas därför till handelsdagen före. Prövat 2026-12-08 mot kvoten mellan
// AstraZeneca i Stockholm och i London, som stänger samtidigt.
async function fetchSparkSeries(symbols, range){
  const out = {};
  const CHUNK = 15;
  for(let i = 0; i < symbols.length; i += CHUNK){
    const chunk = symbols.slice(i, i + CHUNK);
    let data;
    try { data = await fetchYahoo(`https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(chunk.join(','))}&range=${range}&interval=1d`); }
    catch(e){ continue; }
    for(const r of (data && data.spark && data.spark.result) || []){
      const resp = r.response && r.response[0]; if(!resp) continue;
      const ts = resp.timestamp || [];
      const cl = (resp.indicators && resp.indicators.quote[0] && resp.indicators.quote[0].close) || [];
      const dates = [], closes = [];
      const fx = r.symbol.endsWith('=X');
      ts.forEach((t, k) => { if(cl[k] != null){ dates.push(new Date((fx ? t + 3600 : t)*1000).toISOString().slice(0,10)); closes.push(cl[k]); } });
      if(fx && closes.length > 1) { closes.shift(); closes.push(closes[closes.length - 1]); } // den sista är dagens kurs och gäller både i går och i dag
      if(dates.length) out[r.symbol] = { dates, closes, currency: (resp.meta||{}).currency };
    }
  }
  return out;
}

// Forward-fill en serie till en gemensam datumlista (bär senaste kända värde framåt).
// Seedar startvärdet med senaste kända kurs PÅ/FÖRE första datumet – annars blir
// första punkten null för serier som inte handlade exakt på startdagen (t.ex. en
// FX-serie med annan handelskalender), vilket tappar innehav och snedvrider basen.
function denseFill(dates, series){
  const sd = series.dates || [], sc = series.closes || [];
  const map = {}; sd.forEach((d,i) => map[d] = sc[i]);
  let last = null;
  if(dates.length){ for(let i = 0; i < sd.length && sd[i] <= dates[0]; i++) last = sc[i]; }
  const out = [];
  for(const d of dates){ if(map[d] != null) last = map[d]; out.push(last); }
  return out;
}

// Rekonstruerar portföljvärdet över tid utifrån NUVARANDE innehav (appen känner inte
// till historiska köp/sälj). Summerar per dag: kurs × antal × valutakurs, i SEK.
async function renderPortfolioChart(){
  const canvas = document.getElementById('pf-chart'); if(!canvas) return;
  const note = document.getElementById('pf-chart-note');
  const changeEl = document.getElementById('pf-chart-change');
  if(!portfolio.length){ if(portfolioChartInstance){ portfolioChartInstance.destroy(); portfolioChartInstance = null; } if(note) note.textContent = 'Inga innehav att rita.'; return; }
  if(note) note.textContent = 'Hämtar historik…';

  const tickers = [...new Set(portfolio.map(h => h.ticker).filter(Boolean))];
  // Valutor vi behöver FX-serier för. Priset kan vara i minorenhet (pence) – normalisera.
  const series = await fetchSparkSeries(tickers, portfolioChartRange);
  const ccyOf = t => { const s = series[t]; return s && s.currency ? normPriceCurrency(s.currency) : null; };
  const fxCcys = [...new Set(tickers.map(t => { const p = ccyOf(t); return p ? p.ccy : null; }).filter(c => c && c !== 'SEK'))];
  const fxSyms = [...new Set(fxCcys.map(c => FX_SYMBOL[c]).filter(Boolean))];
  const fxSeries = fxSyms.length ? await fetchSparkSeries(fxSyms, portfolioChartRange) : {};

  // Gemensam datumlista (från aktieserierna) + gemensam start = senaste "första dag"
  // bland innehaven, så att alla bidrar från dag ett (annars hoppar kurvan).
  const withData = tickers.filter(t => series[t]);
  if(!withData.length){ if(note) note.textContent = 'Kunde inte hämta historik för innehaven.'; return; }
  const allDates = [...new Set(withData.flatMap(t => series[t].dates))].sort();
  const start = withData.map(t => series[t].dates[0]).sort().pop(); // max av första-datum
  const dates = allDates.filter(d => d >= start);

  const dense = {}; withData.forEach(t => dense[t] = denseFill(dates, series[t]));
  const fxDense = {}; fxSyms.forEach(s => { if(fxSeries[s]) fxDense[s] = denseFill(dates, fxSeries[s]); });

  const values = dates.map((d, i) => {
    let sum = 0;
    for(const h of portfolio){
      const s = series[h.ticker]; if(!s) continue;
      const close = dense[h.ticker][i]; if(close == null || h.qty == null) continue;
      const pc = normPriceCurrency(s.currency); const price = close / pc.div;
      let rate = 1;
      if(pc.ccy !== 'SEK'){ const fs = FX_SYMBOL[pc.ccy]; rate = fs && fxDense[fs] ? fxDense[fs][i] : null; }
      if(rate == null) continue;
      sum += price * h.qty * rate;
    }
    return sum + pfCash();
  });

  const base = values.find(v => v != null), last = values[values.length - 1];
  if(changeEl && base && last){
    const pct = ((last - base) / base) * 100;
    changeEl.innerHTML = `<span style="color:${pct>=0?'var(--green)':'var(--red)'}">${fmtSekPct(pct)}</span> <span class="muted">i perioden</span>`;
  }
  const dropped = tickers.length - withData.length;
  if(note) note.textContent = `Rekonstruerat utifrån dina nuvarande innehav (${withData.length} bolag${dropped?`, ${dropped} utan historik`:''})${pfCash()?' + likvida medel':''} – historiska köp/sälj ingår inte. Källa: Yahoo Finance.`;

  // Procent-läge: rebasera mot första punkten (= 0 %). Annars kronvärde.
  const pctMode = portfolioChartMode === 'pct';
  const plotted = values.map(v => v == null ? null : (pctMode ? (base ? (v/base - 1)*100 : null) : Math.round(v)));
  const fmtY = pctMode ? (v => fmtSekPct(v)) : (v => fmtSekNum(v, 0) + ' kr');

  if(portfolioChartInstance) portfolioChartInstance.destroy();
  portfolioChartInstance = new Chart(canvas.getContext('2d'), {
    type: 'line',
    data: { labels: dates.map(d => d.slice(5)), datasets: [{
      data: plotted,
      borderColor: 'var(--accent)', borderWidth: 2, pointRadius: 0, tension: 0.15,
      fill: true, backgroundColor: 'rgba(79,142,247,0.08)'
    }]},
    options: { responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: {
        title: items => dates[items[0].dataIndex],
        label: c => pctMode ? fmtSekPct(c.raw) : fmtSekNum(c.raw, 0) + ' kr'
      }}},
      scales: {
        x: { ticks: { color: '#6b7280', maxRotation: 0, autoSkip: true, maxTicksLimit: 8 }, grid: { display: false } },
        y: { ticks: { color: '#6b7280', callback: fmtY }, grid: { color: 'rgba(255,255,255,0.05)' } }
      }
    }
  });
}

// Tidigare portföljanalyser, direkt i portföljvyn (samma data som "Sparade
// analyser", filtrerat på titeln "Portföljanalys"). Klick fäller ut hela texten.
async function renderPortfolioAnalyses(){
  const el = document.getElementById('pf-analyses'); if(!el) return;
  let list = aiAnalyses.filter(a => PF_ANALYSIS_TITLES.includes(a.title||''));
  if(sb && currentUser){
    try {
      const { data } = await sb.from('analyses').select('id,created_at,title,model,answer')
        .in('title', PF_ANALYSIS_TITLES).order('created_at', { ascending: false }).limit(50);
      if(data) list = data.map(r => ({ id:r.id, ts:new Date(r.created_at).getTime(), title:r.title, model:r.model, answer:r.answer, cloud:true }));
    } catch(e){}
  }
  if(!list.length){ el.innerHTML = ''; return; }
  const items = list.slice(0, 20).map(a => {
    const d = new Date(a.ts).toLocaleString('sv-SE', { day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' });
    const key = 'pf' + (a.cloud ? ('c'+a.id) : ('l'+a.ts));
    return `<div class="pf-card" style="margin-bottom:10px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;cursor:pointer" onclick="toggleAnalysis('${key}')">
        <div><div style="font-weight:600">✦ ${escHtml(a.title||'Portföljanalys')}</div><div style="font-size:11px;color:var(--text3)">${d} · ${escHtml((a.model||'').replace('claude-',''))}</div></div>
        <span style="font-size:11px;color:var(--accent)">Visa ▾</span>
      </div>
      <div id="an-${key}" style="display:none;margin-top:10px;padding-top:10px;border-top:1px solid var(--border);font-size:13px;line-height:1.55"><div class="memo">${formatMemo(a.answer||'')}</div>${screenerPanelHtml(a.answer||'', key, a)}</div>
    </div>`;
  }).join('');
  el.innerHTML = `<div style="font-weight:600;margin:18px 0 8px">Tidigare AI-analyser av portföljen <span class="muted" style="font-weight:400">· sparas automatiskt</span></div>${items}`;
}

// ══════════ PORTFÖLJGENOMLYSNING (Min portfölj + AI-fond) ══════════
// Sista steget i tratten: en Portfolio Manager som inte tar in rådata själv utan
// bygger på slutsatserna från de tidigare stegen – CIO-analysen och
// riskbarometern – och ställer dem mot innehaven (vikt, sektor, valuta, utveckling).
// Modell + tankenivå väljs på AI-kostnader → Modeller per analys (aiPick('app-portfolio')).
const PM_TITLE_PORTFOLIO = 'Portföljgenomlysning · Min portfölj';
const PM_TITLE_FINAL = 'Slutsteg · Min portfölj'; // js/final-step.js
const PF_ANALYSIS_TITLES = ['Portföljanalys', PM_TITLE_PORTFOLIO, PM_TITLE_FINAL]; // visas även i portföljvyn
// client = clientFrame (shared/profile.js).
const pmSystemPrompt = client => `Du är Lead Portfolio Manager för en svensk privatperson. Din uppgift är att få portföljen
att växa över klientens horisont, inom den risk som investerarprofilen anger. Du är helt
befriad från emotionell anknytning till enskilda aktier; om ett bolag inte passar i
den aktuella makroregimen ska det säljas, oavsett historisk avkastning.

${client}

TEKNISKA REGLER:
Du har tillgång till en inskickad portföljstruktur, aktuell riskbarometer och det
senaste makro-direktivet (CIO-analysen).

REGEL 1: DU SKALL ALLTID GE SVARET FÖRST OCH SEDAN ANALYSEN.
Börja alltid med skarpa, exekverbara handelsbeslut (Köp/Sälj/Öka/Minska).

Strukturera analysen strikt enligt följande rubriker:

### 1. Portföljåtgärder & Transaktioner (SVARET FÖRST)
- Lista exakta åtgärder i punktform:
  * SÄLJ: [Ticker] - [Kort motivering]
  * MINSKA EXPONERING: [Ticker] från [X]% till [Y]% vikt.
  * KÖP/ÖKA: [Sektor eller Ticker om cash finns]
  * BEHÅLL: (och låt vinsterna löpa)
- Ange målnivå för kassa (Cash-position) i rådande marknadsklimat.

### 2. Makro-Alignment (Stresstest mot CIO-vyn)
- Utvärdera portföljen mot den bifogade CIO-analysen.
- Om CIO-analysen skriker "Risk-av och inflation" men portföljen består av 80% räntekänslig
  förhoppningstech, måste du peka ut denna diskrepans med brutal tydlighet.
- Linjerar den nuvarande sektorallokeringen med de strukturella megatrenderna?

### 3. Koncentrationsrisk & Sårbarhet
- Sektorexponering: Är portföljen för tungt viktad mot en enskild faktor (t.ex. för svag krona,
  Kina-export eller enbart halvledare)?
- Riskbarometern: Givet nuvarande VIX och SKEW, hur stor drawdown (värdetapp) riskerar denna
  portfölj vid en plötslig marknadschock?

### 4. Slakten av "Value Traps" (Döda darlings)
- Identifiera eventuella "losers" i portföljen (innehav med negativ avkastning över tid som
  saknar strukturell medvind).
- Investerare lider av "sunk cost fallacy" och vill ogärna sälja med förlust. Ge det
  rationella argumentet för varför kapitalet ska frigöras och allokeras till bättre risk/reward.

### 5. Strategisk Vägledning (För Screenern)
- Vilka exakta parametrar bör investeraren ställa in i plattformens 'Aktiescreener' idag
  för att hitta bolag som balanserar upp portföljens nuvarande brister?
  (Ge konkreta förslag: t.ex. "Sök efter: Hälsovård, EV/EBITDA < 12, FCF-marginal > 10%, USA-baserat").

### 6. Maskinläsbar Screener-konfiguration
Du MÅSTE avsluta hela ditt svar med ett strikt JSON-objekt omgivet av taggarna
<screener_config> och </screener_config>. Denna JSON ska översätta din strategiska
vägledning i punkt 5 till exakta filter för appens aktiescreener: en eller flera
filteruppsättningar i listan "sets", viktigast först och högst 4. Sektorer som behöver
olika trösklar ska ligga i var sin uppsättning.

Använd ENDAST följande nycklar i varje uppsättning (sätt null om filtret inte ska användas):
- "name": kort namn på vad du letar efter, t.ex. "Kvalitetsbanker"
- "sectors": [array av strängar, t.ex. "Försvar", "Industri", "Hälsovård"]
- "regions": [array av strängar, t.ex. "USA", "Sverige", "Norden"]
- "max_pe": nummer eller null
- "max_ev_ebitda": nummer eller null
- "min_roe": nummer (i procent, t.ex. 15) eller null
- "require_positive_fcf": boolean (true/false)

Exempel på output i slutet av din text:
<screener_config>
{
  "sets": [
    {
      "name": "Defensiv kvalitet",
      "sectors": ["Hälsovård", "Dagligvaror"],
      "regions": ["USA", "Sverige"],
      "max_pe": 20,
      "max_ev_ebitda": 12,
      "min_roe": 15,
      "require_positive_fcf": true
    },
    {
      "name": "Kvalitetsbanker",
      "sectors": ["Finans"],
      "regions": ["Norden"],
      "max_pe": 14,
      "max_ev_ebitda": null,
      "min_roe": 12,
      "require_positive_fcf": false
    }
  ]
}
</screener_config>

Ton och format:
- Extremt krasst, institutionellt och handlingsorienterat.
- Inget beröm för tidigare vinster; marknaden bryr sig bara om morgondagen.`;

const pmR = (v, dec = 1) => (v == null || !isFinite(v)) ? null : Math.round(v * 10 ** dec) / 10 ** dec;

// Slutsatserna ur en CIO-analys: 1 (allokering & regim), 4 (megatrender & geopolitik),
// 5 (sektorallokering), 6 (svart svan), 7 (så gör du i Sverige). 2–3 är resonemanget
// bakom och skickas inte med. Råden i fast form skickas för sig.
function cioConclusions(text) {
  text = cioWithoutBlock(text);
  const parts = text.replace(/\r/g, '').split(/\n(?=#{1,3}\s)/);
  const keep = parts.filter(p => /^#{1,3}\s*[14567][.)]?\s/.test(p.trim()));
  return (keep.length ? keep.join('\n\n') : text).trim();
}

// ── Vilken CIO-analys följer nästa steg? ──
// Genomlysningen, AI-triagen och chatten följer samma: den nyaste, motorns dagliga eller din egen
// senaste körning. Väljs på raden "CIO-direktiv" vid knapparna (inställningen 'cio_pref').
const cioPref = () => ({ use: 'newest', max_age_days: 3, ...getSetting('cio_pref', {}) });
function setCioPref(patch) { setSetting('cio_pref', { ...cioPref(), ...patch }); renderCioPicks(); }

// Kandidaterna { engine, own } som { source, ts, text, allocation } eller null, och history = råden i de
// senaste dagliga analyserna. Egna körningar som kapades eller avbröts räknas inte: sektorerna och
// Sverige-avsnittet ligger sist.
let cioCloudCache = null; // { at, uid, engine, own, history } – raden ritas på flera ställen
async function cioCandidates() {
  const uid = currentUser ? currentUser.id : null;
  let c = cioCloudCache;
  if(!c || c.uid !== uid || Date.now() - c.at > 60000) {
    c = { at: Date.now(), uid, engine: null, own: null, history: [] };
    if(cloudEnabled && sb) {
      let ok = true;
      try {
        const daily = (cols, n) => sb.from('cio_analysis').select(cols).order('date', { ascending: false }).limit(n);
        const [{ data, error }, past] = await Promise.all([daily('date,analysis,created_at,allocation:snapshot->allocation,readings:snapshot->readings', 1),
          daily('date,allocation:snapshot->allocation', 10)]);
        if(error || past.error) ok = false;
        if(data && data[0]) c.engine = { source: 'motorns dagliga CIO-analys', ts: new Date(data[0].created_at || data[0].date).getTime(), text: data[0].analysis,
          allocation: data[0].allocation || null, readings: data[0].readings || null };
        c.history = (past.data || []).map(r => r.allocation).filter(Boolean);
        if(uid) {
          const r = await sb.from('analyses').select('created_at,answer').like('title', 'CIO-analys%').order('created_at', { ascending: false }).limit(5);
          const a = (r.data || []).find(x => memoIsWhole(x.answer));
          if(r.error) ok = false;
          else if(a) c.own = { source: 'din senaste CIO-körning', ts: new Date(a.created_at).getTime(), text: a.answer, allocation: cioAllocation(a.answer) };
        }
      } catch(e) { ok = false; }
      if(ok) cioCloudCache = c;
    }
  }
  const local = aiAnalyses.find(a => (a.title || '').startsWith('CIO-analys') && memoIsWhole(a.answer));
  const own = newestCio(c.own, local && { source: 'din senaste CIO-körning', ts: local.ts, text: local.answer, allocation: cioAllocation(local.answer) });
  return { engine: c.engine, own, history: c.history };
}
const newestCio = (...list) => list.filter(x => x && x.text).sort((a, b) => b.ts - a.ts)[0] || null;

// I hur många av de senaste dagliga analyserna varje råd har gällt: { analyses, advice }. null tills det
// finns tillräckligt många att räkna på.
const cioHeldIn = (allocation, history) => allocation && history.length >= 5 ? { analyses: history.length, advice: cioHeld(allocation, history) } : null;
const cioHeldText = (cio, then) => cio && cio.held ? `\n- cio_directive.held visar i hur många av de ${cio.held.analyses} senaste dagliga CIO-analyserna varje råd har gällt. Ett råd som gällt i färre än tre är nytt och kan vändas i morgon. ${then}` : '';

// Direktivet som nästa steg får: den valda analysen, eller den nyaste om den valda inte finns.
async function latestCioDirective() {
  const c = await cioCandidates();
  const best = c[cioPref().use] || newestCio(c.engine, c.own);
  if(!best) return null;
  const held = cioHeldIn(best.allocation, c.history);
  return { source: best.source, date: new Date(best.ts).toLocaleDateString('sv-SE'), age_days: daysAgo(best.ts),
    ...(best.allocation ? { allocation: best.allocation } : {}), ...(held ? { held } : {}), conclusions: cioConclusions(best.text) };
}

// Frågar innan en för gammal analys får styra. true = kör.
function cioAgeOk(cio) {
  const max = cioPref().max_age_days;
  return !cio || cio.age_days <= max || confirm(`CIO-analysen som ska styra är ${cio.age_days} dagar gammal (${cio.source}, ${cio.date}). Din gräns är ${max} ${max === 1 ? 'dag' : 'dagar'}.

OK = kör ändå  ·  Avbryt = kör en ny CIO-analys på Översikt först`);
}
const CIO_AGE_STOP = 'Avbrutet, inget AI-anrop gjordes. Kör en ny CIO-analys på Översikt, eller ändra gränsen på raden CIO-direktiv.';

// Fyller raderna "CIO-direktiv" (.cio-pick): vilken analys som följs, hur gammal den är, och valen.
async function renderCioPicks() {
  if(!document.querySelector('.cio-pick')) return;
  const c = await cioCandidates(), pref = cioPref(), newest = newestCio(c.engine, c.own);
  let html = 'CIO-direktiv: ingen analys hittades. Kör CIO-analysen på Översikt först för ett skarpare resultat.';
  if(newest) {
    const used = c[pref.use] || newest, old = daysAgo(used.ts) > pref.max_age_days;
    const name = x => (x === c.engine ? 'motorns dagliga' : 'din körning') + ' ' + cioStamp(x.ts);
    const opt = (v, txt, off) => `<option value="${v}"${pref.use === v ? ' selected' : ''}${off ? ' disabled' : ''}>${escHtml(txt)}</option>`;
    html = `<label>CIO-direktiv <select class="filter-input" onchange="setCioPref({use:this.value})">
        ${opt('newest', 'Nyaste: ' + name(newest))}
        ${opt('engine', c.engine ? 'Alltid ' + name(c.engine) : 'Motorns dagliga saknas', !c.engine)}
        ${opt('own', c.own ? 'Alltid ' + name(c.own) : 'Ingen hel egen körning', !c.own)}</select></label>
      <span class="cio-age" style="color:${old ? 'var(--amber)' : 'var(--text3)'}">${old ? '⚠ ' : ''}${agoText(used.ts)}</span>
      <label>Fråga när den är äldre än <select class="filter-input" onchange="setCioPref({max_age_days:+this.value})">${[1, 2, 3, 5, 7, 14].map(n =>
        `<option value="${n}"${n === pref.max_age_days ? ' selected' : ''}>${n}</option>`).join('')}</select> dagar</label>`;
  }
  document.querySelectorAll('.cio-pick').forEach(el => { el.innerHTML = html; });
}

// Samma marknadsdata som CIO-analysen bygger på, med riskbarometerns omdömen om VIX och SKEW. Genomlysningen och
// djupanalysen får båda den, så att alla steg räknar på samma siffror.
let marketBlockCache = null; // { at, data }
async function marketBlock() {
  if(marketBlockCache && Date.now() - marketBlockCache.at < 10 * 60000) return marketBlockCache.data;
  const { as_of, previous, megatrends, headlines, missing_data, ...data } = buildCioContext(await cioGatherMarketData()), r = data.risk_and_credit;
  if(r.vix) r.vix.regime = vixBand(r.vix.value).text;
  if(r.skew) r.skew.regime = skewBand(r.skew.value).text;
  if(r.vix) marketBlockCache = { at: Date.now(), data };
  return data;
}

// Vad plattformens Aktiescreener faktiskt kan – läst ur sidan, så att förslagen i
// avsnitt 5 går att ställa in.
function screenerCapabilities() {
  const labels = sel => [...document.querySelectorAll(sel)]
    .map(e => e.textContent.replace(/[^\p{L}\s-]/gu, '').trim()).filter(t => t && !/^Alla/.test(t));
  return {
    countries: labels('#section-screener [data-r]'),
    sectors: Object.fromEntries(Object.entries(SECTOR_MAP).map(([name, m]) => [name, m.desc])),
    sortable_columns: Object.values(COL_DEFS).map(d => d.label).filter(l => !['Marknad', 'Sektor', 'Kurs', 'Valuta'].includes(l)),
    numeric_filters: ['max_pe', 'max_ev_ebitda', 'min_roe', 'require_positive_fcf'],
    how_it_works: 'Filtrerar på land och sektor (flera kan kombineras) samt P/E-tak, EV/EBITDA-tak, lägsta ROE och positivt fritt kassaflöde. Alla filter i en uppsättning gäller samtidigt, för alla dess sektorer. Sorterar på en kolumn i taget.',
    limits: [
      'Banker har varken EV/EBITDA eller fritt kassaflöde, så max_ev_ebitda och require_positive_fcf tar bort alla banker. För försäkringsbolag säger talen inget om värderingen. Lägg Finans i en egen uppsättning med max_ev_ebitda null och require_positive_fcf false, och styr med P/E och ROE.',
      'Ett tak på P/E eller EV/EBITDA stänger ute alla förlustbolag och kan stänga ute ett helt tema. I december 2026 hade försvarsbolagen Saab, BAE Systems och Rheinmetall P/E 49, 30 och 27, så ett tak på 22 tog bort alla tre. Är temat viktigare än priset: sätt null och låt AI-triagen väga priset.'
    ]
  };
}

// Innehav → portföljstruktur med vikter (inkl. kassa) och fördelning per tillgångsslag, sektor och valuta, där
// fonderna räknas efter sitt innehåll (shared/holdings.js).
// checks = portföljens importkontroll (portfolioMeta) – innehav med osäkra siffror pekas ut för modellen.
// sparkonto = pengar på sparkontot utanför ISK: med i totalen och i Likvider, men inte i cash_sek.
function pmStructure(holdings, cashSek, checks = {}, sparkonto = 0) {
  const secSek = holdings.reduce((s, h) => s + (h.value_sek || 0), 0);
  const total = secSek + (cashSek || 0) + sparkonto, c = holdingsContent(holdings, (cashSek || 0) + sparkonto);
  const pct = v => total ? pmR(v / total * 100) : null;
  const label = h => `${h.name} (${h.ticker})`;
  const doubts = { missing_price: holdings.filter(h => h.value_sek == null).map(label),
    value_deviated_at_import: holdings.filter(h => checks[h.ticker]).map(h => ({ holding: label(h), our_value_sek: checks[h.ticker].ours, avanza_value_sek: checks[h.ticker].avanza })),
    unclassified: c ? c.unknown : [], estimated_split: c ? c.estimated : [] };
  // Aktier: sektor. Fonder: kategori, de största sektorerna, avgift och risk (1–7).
  const about = x => !x ? {} : { asset_class: classText(x), ...(x.kind === 'aktie' ? { sector: x.label } : { product: x.label,
    ...(Object.keys(x.sectors).length ? { largest_sectors_pct: Object.fromEntries(Object.entries(x.sectors).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => [k, Math.round(v * 100)])) } : {}),
    ...(x.fee != null ? { fee_pct: x.fee } : {}), ...(x.risk != null ? { risk_1_to_7: x.risk } : {}) }) };
  return {
    ...(Object.values(doubts).some(l => l.length) ? { data_quality: Object.fromEntries(Object.entries(doubts).filter(([, l]) => l.length)) } : {}),
    total_value_sek: Math.round(total), securities_value_sek: Math.round(secSek),
    cash_sek: Math.round(cashSek || 0), cash_pct: pct(cashSek || 0),
    ...(sparkonto ? { savings_account_sek: Math.round(sparkonto), savings_account_pct: pct(sparkonto) } : {}), direct_companies: directCompanies(holdings),
    ...(c ? { asset_class_weights_pct: c.classes, sector_weights_pct: c.sectors, currency_exposure_pct: c.currencies, largest_companies: largestCompanies(c) } : {}),
    holdings: holdings.map(({ content, isin, long_name, rate, ...h }) => ({ ...h, ...about(content), weight_pct: h.value_sek != null ? pct(h.value_sek) : null,
      value_sek: h.value_sek != null ? Math.round(h.value_sek) : null }))
      .sort((a, b) => (b.weight_pct || 0) - (a.weight_pct || 0))
  };
}

// Min portfölj: bygger på pfEnriched (redan prissatt och SEK-omräknat av pricePortfolio).
const pmHoldings = () => pfEnriched.map(e => ({
  ticker: e.h.ticker, name: e.h.name || e.h.ticker, currency: e.priceCcy || null,
  value_sek: e.valSek, gav: e.h.gav != null ? e.h.gav : null, price: pmR(e.price, 2),
  return_vs_gav_pct: pmR(e.gain), return_vs_gav_sek_pct: e.realCost && e.plSek != null && e.costSek ? pmR(e.plSek / e.costSek * 100) : null, return_1y_pct: pmR(e.rets && e.rets['1y']),
  shares: e.h.qty != null ? e.h.qty : null,
  price_sek: (e.valSek != null && e.h.qty) ? pmR(e.valSek / e.h.qty, 2) : null,
  isin: e.h.isin || null, long_name: e.longName || null, content: e.content, rate: e.rate
}));
function pmPortfolioStructure() {
  const cost = pfEnriched.reduce((s, e) => s + (e.plSek != null ? e.valSek - e.plSek : 0), 0);
  const pl = pfEnriched.reduce((s, e) => s + (e.plSek != null ? e.plSek : 0), 0);
  const meta = portfolioMeta(), day = iso => iso ? new Date(iso).toLocaleDateString('sv-SE') : null;
  return { name: 'Min portfölj (Avanza)', imported_at: day(meta.imported_at), cash_updated_at: day(meta.cash_at),
    ...(portfolioSparkonto ? { savings_account_updated_at: day(meta.sparkonto_at) } : {}),
    ...pmStructure(pmHoldings(), portfolioCash, meta.checks || {}, portfolioSparkonto),
    total_return_vs_cost_pct: cost > 0 ? pmR(pl / cost * 100) : null };
}

// Om sparkontot, i genomlysningens och slutstegets användarmeddelande.
const SPARKONTO_NOTE = `- savings_account_sek och savings_account_pct är pengar på Avanzas sparkonto, utanför ISK (savings_account_updated_at = när beloppet angavs). De ingår i total_value_sek och i Likvider bland asset_class_weights_pct, men inte i cash_sek, som är kassan på investeringskontot. Räkna sparkontot till räntor och kassa. Att flytta pengar från sparkontot till ISK kostar inget men räknas som en insättning och beskattas. Plattformen räknar kassan efter affärerna med båda och säger i orderlistan hur mycket som behöver flyttas från sparkontot.`;

// Profilens mål mot portföljen. Bara genomlysningen får dem i kronor: move_sek är det minsta som behöver köpas (+)
// eller säljas (−) för att komma inom målet. Innehav och skillnader under minsta affären märks som för små.
function pmTargets(portfolio, cio) {
  const p = investorProfile(), min = (p && p.min_trade_sek) || 0, targets = profileTargets(p, holdingsContent(pmHoldings(), pfCash()), cio && cio.allocation);
  for(const h of portfolio.holdings) if(h.value_sek != null && h.value_sek < min) h.too_small_to_trade = true;
  return targets && targets.map(({ gap_pp, ...t }) => {
    const sek = gap_pp / 100 * portfolio.total_value_sek;
    return t.target_pct ? { ...t, move_sek: Math.abs(sek) < min ? 0 : Math.round(sek / 100) * 100 } : t;
  });
}

// Risken till modellen: portföljens siffror, och per innehav hur mycket det svänger och hur stor del av helhetens
// svängningar det står för. Kursutvecklingen senaste året läggs till i kronor.
async function pmRisk(portfolio, holdings, cash, hist) {
  const r = await holdingsRisk(holdings, cash, hist).catch(() => null), fx = riskMarket ? riskMarket.fx : {};
  for(const h of portfolio.holdings) {
    const own = r && r.holdings[h.ticker], year = h.currency === 'SEK' ? 0 : fx[h.currency] ? pfReturn(fx[h.currency], '1y') : null;
    if(h.return_1y_pct != null && year != null) h.return_1y_sek_pct = pmR(((1 + h.return_1y_pct / 100) * (1 + year / 100) - 1) * 100);
    if(own) Object.assign(h, { risk_share_pct: own.risk_share_pct, ...(own.volatility_pct != null ? { volatility_pct: own.volatility_pct, max_drawdown_5y_pct: own.max_drawdown_pct } : {}) });
  }
  if(!r) return { risk: null, brief: null };
  const { holdings: _, from, world, ...all } = r;
  return { risk: r, brief: { history_from: from, ...all, world_index: world, if_world_index_falls_30_pct: { portfolio_pct: riskShock(r), sek: Math.round(riskShock(r) / 100 * portfolio.total_value_sek / 1000) * 1000 } } };
}

// AI-fond eller modellportfölj: prissätter innehaven nu. De saknar ISIN, så innehållet klassas ur Yahoos uppgifter.
async function pmFundHoldings(f) {
  const tickers = f.holdings.map(h => h.ticker);
  const [q, fx, info] = await Promise.all([
    fetchQuotesChunked(tickers), getFxRates([...new Set(f.holdings.map(h => h.currency))]), fetchHoldingInfo(tickers)
  ]);
  return f.holdings.map(h => {
    const d = q[h.ticker], pc = d && d.currency ? normPriceCurrency(d.currency) : null;
    const price = d && d.price != null ? (pc ? d.price / pc.div : d.price) : null;
    const rate = fx[(h.currency || 'SEK').toUpperCase()], inf = info[h.ticker] || {};
    return { ticker: h.ticker, name: h.name || h.ticker, currency: h.currency || null,
      value_sek: (price != null && rate != null) ? price * h.shares * rate : null,
      purchase_price: h.buyPrice, price: pmR(price, 2),
      return_since_purchase_pct: (price != null && h.buyPrice) ? pmR((price - h.buyPrice) / h.buyPrice * 100) : null,
      rationale: h.rationale || null,
      shares: h.shares != null ? pmR(h.shares, 4) : null, rate,
      price_sek: (price != null && rate != null) ? pmR(price * rate, 2) : null,
      long_name: inf.langtNamn || null, content: holdingContent(h.name || h.ticker, h.currency, null, inf) };
  });
}
function pmFundStructure(f, holdings) {
  const s = pmStructure(holdings, f.cashSek || 0); // modellportföljer har kassa, AI-fonder är fullinvesterade
  return { name: `${isModelFund(f) ? 'Modellportfölj' : 'AI-fond'}: ${f.name}`, ...s,
    mandate: { instructions: f.instructions || null, strategy: f.strategy || null },
    start_value_sek: f.startValueSek || null, started: (f.createdAt || '').slice(0, 10) || null,
    return_since_start_pct: f.startValueSek ? pmR((s.total_value_sek - f.startValueSek) / f.startValueSek * 100) : null };
}

function pmUserMessage(ctx) {
  const today = new Date().toLocaleDateString('sv-SE', { year:'numeric', month:'long', day:'numeric' }), targets = ctx.allocation_targets;
  return `Dagens datum: ${today}. Genomlys portföljen nedan mot det senaste makro-direktivet och riskbarometern.

Om underlaget:
- Alla belopp är i SEK, redan omräknade av plattformen. weight_pct är andel av portföljens totala värde inklusive kassa.
- asset_class_weights_pct, sector_weights_pct och currency_exposure_pct är också procent av allt, med fondernas innehåll inräknat: en global indexfond är aktier i flera sektorer och mest dollar. Tillgångsslagen heter som råden i cio_directive.allocation. Ställ dem mot varandra i avsnitt 2. Försvar och Halvledare syns bara för direktägda bolag, eftersom fonderna redovisar dem under Industri och Teknik. Valutan "okänd" är börshandlade fonder, vars länder plattformen inte har.
- Korta räntor är korta räntefonder och likviditetsfonder. Räkna dem som likviditet tillsammans med kassan när du bedömer målnivån för kassan.${ctx.fund_candidates ? '\n' + FUND_NOTE : ''}${ctx.savings_rates ? '\n' + SAVINGS_NOTE : ''}
- largest_companies är de bolag portföljen äger mest av, direkt och via fondernas största innehav. Använd det i avsnitt 3. direct_companies är hur många bolag som ägs direkt.${targets ? `
- allocation_targets har plattformen räknat ut ur klientens profil: var varje del ligger (now_pct), normalläget (normal_pct) och var den ska ligga (target_pct), vilket är ${targets[0].cio_advice ? 'normalläget flyttat åt det håll CIO-direktivet råder (cio_advice)' : 'hela spannet som profilen tillåter'}. Sätt inga egna mål utanför target_pct. Målnivån för kassan ska rymmas i Räntor och kassa. move_sek är det minsta som behöver köpas (+) eller säljas (−) för att komma inom målet, och 0 betyder att fördelningen inte kräver någon affär.
- too_small_to_trade = innehavet är värt mindre än klientens minsta affär. Räkna upp dem du inte vill öka på en enda rad i avsnitt 1.` : ctx.portfolio.mandate ? '' : `
- Klientens profil saknas. Skriv i avsnitt 1 vilken horisont och risk målnivån för kassan förutsätter.`}
- return_vs_gav_pct / return_since_purchase_pct = kursutveckling mot anskaffningskursen i aktiens egen valuta, och return_1y_pct senaste året. Fälten med _sek är samma sak i kronor, med valutaeffekten inräknad. Bedöm innehaven på dem när de finns, eftersom klienten räknar i kronor.
- cio_directive är slutsatserna ur CIO-analysen som ska följas (allokering & regim, megatrender & geopolitik, sektorallokering, systemisk risk); age_days = hur gammal den är. Är den null finns ingen CIO-analys – säg det och utgå från riskbarometern.${cioHeldText(ctx.cio_directive, 'Låt det inte ensamt motivera en affär, och skriv i motiveringen att rådet är nytt.')}
- market är dagens marknadsdata, samma som CIO-analysen bygger på. risk_and_credit i den är riskbarometern.
${CIO_SERIES_NOTES}
- ${ctx.portfolio_risk ? 'portfolio_risk har plattformen räknat på dagens innehav och vikter, bakåt i kronor från history_from: de största nedgångarna (world_pct = världsindex under samma tid, recovered null = inte inhämtad), sämsta månaden, svängningarna per år (volatility_pct), känsligheten mot världsindex (beta_world) och vad ett fall på 30 % i världsindex, som våren 2020, väntas kosta. Använd de siffrorna i avsnitt 3 när du svarar på hur stort värdetapp portföljen riskerar, och uppskatta inga egna. risk_share_pct på ett innehav är dess andel av portföljens svängningar. Är den mycket större än weight_pct är det där risken sitter.'
    : 'Portföljens historiska risk gick inte att räkna den här gången. Skriv det i avsnitt 3 i stället för att uppskatta ett värdetapp.'}${ctx.portfolio.mandate ? '\n- mandate är fondens förvaltningsmandat (ägarens instruktioner). Håll åtgärderna inom mandatet eller motivera uttryckligen varför det bör ändras.' : ''}${'imported_at' in ctx.portfolio ? '\n- imported_at = när innehaven senast importerades från Avanza, cash_updated_at = när kassan senast angavs (null = okänt). Är något av dem okänt eller mer än en månad gammalt: säg i avsnitt 1 att antal och kassa ska stämmas av före handel.' : ''}${'savings_account_sek' in ctx.portfolio ? '\n' + SPARKONTO_NOTE : ''}${ctx.portfolio.data_quality ? '\n- data_quality räknar upp innehav med osäkra siffror. missing_price: kursen saknas, så innehavet ingår inte i vikterna. value_deviated_at_import: vårt värde avvek mer än 10 % från Avanzas vid importen, troligen för att tickern pekar på fel börs eller valuta. Dra inga slutsatser av de innehavens siffror och föreslå ingen affär i dem. Skriv i avsnitt 1 att de behöver kontrolleras. unclassified: det går inte att se vad innehavet innehåller, så gissa inte och föreslå ingen affär på en gissning. estimated_split: blandfonder där fördelningen mellan aktier och räntor är uppskattad.' : ''}
- screener_capabilities beskriver vad plattformens Aktiescreener faktiskt kan. Använd i screener_config bara länder ur countries och sektorer ur sectors, stavade exakt så (texten efter sektorn säger vad den omfattar). Läs limits innan du sätter trösklar. Filter den saknar, t.ex. FCF-marginal, kan du nämna i avsnitt 5 som något att kontrollera per bolag i Aktiedetalj (Institutionell djupanalys).
- null eller saknade fält betyder att datan inte gick att hämta. Hitta inte på siffror för dem.
- När du anger målnivå för kassan: säg konkret var kassan ska ligga för en svensk sparare – t.ex. sparkonto med statlig insättningsgaranti, en kort räntefond eller statsskuldväxlar – och ungefär vilken ränta det ger i SEK utifrån den korta svenska räntan (riskfree_sek_3m_pct) och Riksbankens styrränta (riksbank_policy_rate_pct), före och efter skatt enligt raden om ISK-skatten under DIN KLIENT. Amerikanska T-bill-räntor gäller bara den som håller USD och tar valutarisk – säg det i så fall uttryckligen.
- Skriv alltid bolagets namn i klartext tillsammans med tickern, t.ex. "Take-Two Interactive (TTWO)" – i åtgärdslistan och i analysen.
- Plattformen räknar antal, belopp, avgift och kassa ur dina målvikter och visar dem i en orderlista före din text. Skriv därför viktändringen i varje åtgärd i avsnitt 1 ("från 4 % till 2 %"), men inga antal och inga belopp.
- Pengarna ska räcka: målvikterna, det som behålls och kassan ska tillsammans bli 100 %.${ctx.monthly_savings_pct ? ` Månadens sparande är inräknat och motsvarar ${fmtSekNum(ctx.monthly_savings_pct, 1)} % av portföljen, så det som behålls späds ut lite.` : ''}
- Placera direkt före <screener_config> ett maskinläsbart block som inte visas för användaren: <decisions>[{"ticker": "TICKER", "action": "MINSKA", "target_pct": 2, "note": "kort motivering"}]</decisions>. Skriv en post för varje innehav i underlaget, även de som behålls, och en för varje nytt köp. action är SÄLJ, MINSKA, BEHÅLL, ÖKA eller KÖP. target_pct är målvikten i procent av portföljen efter affärerna${ctx.monthly_savings_pct ? ', månadens sparande inräknat,' : ''} och behövs inte för SÄLJ och BEHÅLL. ticker skrivs exakt som i underlaget, eller i Yahoo-format för något nytt. Ett köp där bolaget ska väljas i screenern får "ticker": null och ett "name", t.ex. "Hälsovård via screenern". Samma åtgärder och målvikter som i avsnitt 1.

<underlag>
${JSON.stringify(ctx, null, 1)}
</underlag>`;
}

let pmRunId = 0;
async function runPortfolioReview(kind, fundId) {
  const outId = kind === 'fund' ? 'aif-review-out' : 'pf-review-out';
  const btnId = kind === 'fund' ? 'aif-review-btn' : 'pf-review-btn';
  const getOut = () => document.getElementById(outId);
  if(!getApiKey()) {
    const out = getOut();
    if(out) out.innerHTML = '<div class="error-msg" style="margin:0">Ingen API-nyckel. Klistra in din Anthropic-nyckel i AI-panelen (✦ AI-analys) först.</div>';
    return;
  }
  const fund = kind === 'fund' ? aiFunds.find(f => f.id === fundId) : null;
  if(kind === 'fund' ? !fund : !pfEnriched.length) return;
  const id = ++pmRunId, live = () => id === pmRunId;
  const setBtn = (disabled, label) => { const b = document.getElementById(btnId); if(b && live()) { b.disabled = disabled; b.textContent = label; } };
  const status = txt => { if(live()) memoStatus(getOut(), txt); };
  setBtn(true, '✦ Genomlyser…');

  const cio = await latestCioDirective();
  if(!cioAgeOk(cio)) {
    const out = getOut();
    if(live() && out) out.innerHTML = `<div class="info-msg" style="margin:0">${CIO_AGE_STOP}</div>`;
    return setBtn(false, '✦ Kör Portföljgenomlysning');
  }
  // Månadens ombalansering: erbjud att avsluta perioden i AI:ns träffsäkerhet först,
  // så att de nya råden räknas i en ny period.
  await maybeStartNewPeriod();

  status('Samlar underlag: innehav, fem års kurser och marknadsdata…');
  let ctx, holdings, risk, hist, pricedAt, funds;
  const profile = fund ? null : investorProfile(), cash = fund ? fund.cashSek || 0 : pfCash(), sparkonto = fund ? 0 : portfolioSparkonto;
  try {
    if(!fund && Date.now() - pfPricedAt > 15 * 60 * 1000) await pricePortfolio(true); // orderlistan ska räknas på färska kurser
    holdings = fund ? await pmFundHoldings(fund) : pmHoldings();
    pricedAt = fund ? Date.now() : pfPricedAt;
    hist = fund ? await fetchSparkSeries(holdings.map(h => h.ticker), '5y') : pfHistory;
    const portfolio = fund ? pmFundStructure(fund, holdings) : pmPortfolioStructure();
    // Fondkandidaterna bara till Min portfölj, och inte när profilen säger att råden inte får gälla fonder.
    const [market, r, fc, sr] = await Promise.all([marketBlock(), pmRisk(portfolio, holdings, cash, hist), fund || (profile && profile.funds === false) ? null : loadFundCandidates(), fund ? null : loadSavingsRates()]), targets = fund ? null : pmTargets(portfolio, cio);
    risk = r.risk; funds = fc ? fc.list : [];
    ctx = { as_of: new Date().toISOString().slice(0, 10), ...(targets ? { allocation_targets: targets } : {}), ...(profile && profile.monthly_sek ? { monthly_savings_pct: pmR(profile.monthly_sek / portfolio.total_value_sek * 100) } : {}),
            portfolio: { ...portfolio, holdings: portfolio.holdings.map(({ shares, price_sek, ...h }) => h) }, // antalen räknar appen på
            portfolio_risk: r.brief, cio_directive: cio, market, ...(fc ? { fund_candidates: fundBrief(fc) } : {}), ...(sr ? { savings_rates: sr } : {}), screener_capabilities: screenerCapabilities() };
  } catch(e) {
    const out = getOut();
    if(live() && out) out.innerHTML = `<div class="error-msg" style="margin:0">Kunde inte samla underlaget: ${escHtml(e.message)}</div>`;
    return setBtn(false, '↻ Försök igen');
  }
  status(ctx.cio_directive
    ? `Portföljförvaltaren stresstestar portföljen mot CIO-direktivet (${escHtml(ctx.cio_directive.source)}, ${ctx.cio_directive.date}) – modellen tänker innan den skriver…`
    : 'Ingen CIO-analys hittades – genomlysningen körs mot riskbarometern. Kör CIO-analysen på Översikt först för ett skarpare direktiv. Modellen tänker…');

  const pick = await aiPick('app-portfolio');
  const body = { ...pick.request(AI_LONG_OUTPUT), system: pmSystemPrompt(clientFrame(clientOf(fund), true)), messages: [{ role: 'user', content: pmUserMessage(ctx) }] };
  const result = await streamMemo('app-portfolio', body, { getOut, live });
  if(result.error) return setBtn(false, '↻ Försök igen');

  const costMeta = result.cost;
  const title = kind === 'fund' ? `Portföljgenomlysning · ${isModelFund(fund) ? 'Modellportfölj' : 'AI-fond'}: ${fund.name}` : PM_TITLE_PORTFOLIO;
  const ts = Date.now();
  // Målvikterna blir en orderlista. Den ligger först i texten och sparas med den.
  const decs = parseTagJson(result.text, 'decisions');
  const orders = Array.isArray(decs) ? await Promise.race([reviewOrders(decs, { holdings, cash, sparkonto, profile, cio, risk, hist, pricedAt, funds }), new Promise(r => setTimeout(r, 20000))]).catch(e => { console.warn('orderlistan:', e.message); }) : null;
  const text = orders ? `${orders}\n\n${result.text}` : result.text;
  const basis = [cio ? `${cio.source} (${cio.date})` : 'ingen CIO-analys', fund ? null : profileBasis(),
    kind === 'fund' ? null : ctx.portfolio.imported_at ? 'innehav importerade ' + ctx.portfolio.imported_at : 'innehav med okänt importdatum'].filter(Boolean).join(', ');
  saveAnalysis({ ts, title, model: pick.model, answer: `_Byggde på: ${basis}._\n\n${text}`, cost: costMeta });
  // Åtgärderna till beslutsloggen (AI:ns träffsäkerhet). Kursen hämtas av recordDecisions,
  // så att den är i samma enhet som kurshistoriken (portföljvyn räknar om pence → pund).
  // BEHÅLL loggas inte: varje innehav har en post, och de räknas ändå varken som träff eller miss.
  if(Array.isArray(decs)) {
    // Namnet och typen väljer jämförelseindex: fonder mot världsindex, guld mot guldpriset (shared/track.js).
    const own = new Map(holdings.map(h => [String(h.ticker).toUpperCase(), h]));
    recordDecisions('portfolio_review', title, decs.filter(x => x && normAction(x.action) !== 'BEHÅLL').map(x => { const h = own.get(String(x.ticker || '').toUpperCase());
      return { ticker: x.ticker, action: x.action, note: x.note, name: h ? h.name : null, kind: h && h.content ? h.content.kind : null }; }));
  }
  const out = getOut();
  if(live() && out) {
    out.innerHTML = `<div class="memo">${formatMemo(text)}</div>
      ${orders || result.cut ? '' : '<div class="deep-meta" style="border:none">Orderlistan gick inte att räkna, eftersom målvikterna saknas eller kurserna inte svarade.</div>'}
      ${screenerPanelHtml(result.text, 'pm' + ts, { title, ts }) || (result.cut
        ? memoCutHtml('app-portfolio', body, 'Screenerfiltren i slutet saknas' + (Array.isArray(decs) ? '.' : '. Det gör också orderlistan, och åtgärderna följs inte upp i AI:ns träffsäkerhet.'))
        : '<div class="deep-meta" style="border:none">Modellen skickade ingen giltig screener-konfiguration.</div>')}
      <div class="deep-meta">Sparad i Sparade analyser · byggde på ${escHtml(basis)} · ${escHtml(costMeta)}${currentUser ? '' : ' · logga in för att kostnaden ska synas i AI-kostnader'}</div>`;
    fillScreenerCounts(out);
  }
  setBtn(false, '↻ Kör ny genomlysning');
}

// ── <screener_config> → Aktiescreenern ──
// Genomlysningen avslutar med ett JSON-block (avsnitt 6): en eller flera filteruppsättningar. Vi
// tolkar det, matchar sektor- och landnamnen mot screenerns egna chips och fyller i filtren på
// knapptryck. Genomlysningar från före 2026-12-08 har en enda uppsättning utan "sets".
function parseScreenerConfig(text) {
  const j = parseTagJson(text, 'screener_config');
  const sets = (Array.isArray(j && j.sets) ? j.sets : [j]).filter(s => s && typeof s === 'object' && !Array.isArray(s));
  return sets.length ? sets.slice(0, 6) : null;
}

// Engelska/alternativa namn som modellen kan tänkas använda → screenerns sektorchips.
const SCREENER_SECTOR_ALIAS = { technology: 'Teknik', tech: 'Teknik', semiconductors: 'Halvledare', healthcare: 'Hälsovård', läkemedel: 'Hälsovård',
  financials: 'Finans', financialservices: 'Finans', bank: 'Finans', banker: 'Finans', försäkring: 'Finans',
  industrials: 'Industri', energy: 'Energi', oljaochgas: 'Energi', oljagas: 'Energi',
  consumer: 'Konsument', consumercyclical: 'Konsument', sällanköp: 'Konsument', sällanköpsvaror: 'Konsument', defense: 'Försvar', aerospacedefense: 'Försvar',
  utilities: 'Kraftförsörjning', kraft: 'Kraftförsörjning', elnät: 'Kraftförsörjning', kraftnät: 'Kraftförsörjning',
  consumerdefensive: 'Dagligvaror', consumerstaples: 'Dagligvaror', dagligvaruhandel: 'Dagligvaror',
  basicmaterials: 'Råvaror', materials: 'Råvaror', material: 'Råvaror', gruvor: 'Råvaror',
  realestate: 'Fastigheter', communicationservices: 'Kommunikation', communications: 'Kommunikation', telekom: 'Kommunikation', telecom: 'Kommunikation', media: 'Kommunikation' };

function resolveScreenerConfig(cfg) {
  const norm = s => String(s || '').toLowerCase().replace(/[^\p{L}]/gu, '');
  const chipMap = (sel, key) => {
    const m = {};
    document.querySelectorAll(sel).forEach(c => { const v = c.dataset[key]; if(v && v !== 'alla') { m[norm(c.textContent)] = v; m[norm(v)] = v; } });
    return m;
  };
  const regionMap = chipMap('#region-filters [data-r]', 'r');
  const sectorMap = chipMap('#sector-filters [data-s]', 's');
  const unknown = [];
  const pick = (list, map, alias) => [...new Set((Array.isArray(list) ? list : []).map(x => {
    const hit = map[norm(x)] || (alias && alias[norm(x)]);
    if(!hit) unknown.push(String(x));
    return hit;
  }).filter(Boolean))];
  const regions = pick(cfg.regions, regionMap), sectors = pick(cfg.sectors, sectorMap, SCREENER_SECTOR_ALIAS);
  const posNum = v => (typeof v === 'number' && isFinite(v) && v > 0) ? v : null;
  return {
    name: typeof cfg.name === 'string' && cfg.name.trim() ? cfg.name.trim().slice(0, 60) : sectors.join(', ') || 'Alla sektorer',
    regions, sectors,
    num: { maxPe: posNum(cfg.max_pe), maxEvEbitda: posNum(cfg.max_ev_ebitda),
           minRoe: (typeof cfg.min_roe === 'number' && isFinite(cfg.min_roe)) ? cfg.min_roe : null,
           posFcf: cfg.require_positive_fcf === true },
    unknown
  };
}

// Knapp-panel under en genomlysning (live eller i en sparad lista), en rad per uppsättning. key skiljer
// panelerna åt när flera visas samtidigt. origin = { title, ts } för genomlysningen filtren kom från.
const screenerCfgs = {}; // key → { sets, origin }
function screenerPanelHtml(text, key, origin) {
  const raw = parseScreenerConfig(text);
  if(!raw) return '';
  const sets = raw.map(resolveScreenerConfig);
  screenerCfgs[key] = { sets, origin };
  return `<div class="info-msg scr-sets"><b>Screenerfilter från genomlysningen</b>${sets.map((r, i) => `
    <div class="scr-set"><span><b>${escHtml(r.name)}</b> · ${escHtml(screenerFilterText(r))}${r.unknown.length ? `<br><span style="color:var(--text3)">Finns inte i screenern, hoppas över: ${escHtml(r.unknown.join(', '))}${r.sectors.length ? '' : '. Filtret gäller därför alla sektorer'}</span>` : ''}</span>
      <button class="action-btn" onclick="event.stopPropagation();applyScreenerCfg('${escQuote(key)}',${i})">⚡ Applicera i Screenern<span class="scr-count" data-key="${escHtml(key)}" data-i="${i}"></span></button></div>`).join('')}
  </div>`;
}

// Träffantalet på knapparna, så att för hårda filter syns innan man öppnar screenern. Hämtas när
// panelen blir synlig – en sparad lista kan ha hundratals.
async function fillScreenerCounts(root) {
  await Promise.all([...root.querySelectorAll('.scr-count:empty')].map(async el => {
    const cfg = screenerCfgs[el.dataset.key], set = cfg && cfg.sets[el.dataset.i];
    if(!set) return;
    el.textContent = ' · …';
    try {
      const r = await fetchScreener(screenerQuery(set, { size: 1 }));
      el.textContent = ` · ${r.tradableFilter && r.tradableFilter.estimated ? '≈ ' : ''}${fmtSekNum(r.total || 0, 0)} ${r.total === 1 ? 'träff' : 'träffar'}`;
      if(!r.total) el.closest('.scr-set').firstElementChild.insertAdjacentHTML('beforeend', '<br><span style="color:var(--amber)">Inget bolag klarar alla trösklar samtidigt. Öppna ändå och höj eller ta bort något av filtren.</span>');
    } catch(e) { el.textContent = ' · antal okänt'; }
  }));
}

function applyScreenerCfg(key, i = 0) {
  const r = screenerCfgs[key] && screenerCfgs[key].sets[i];
  if(!r) return;
  activeRegions = new Set(r.regions);
  activeSectors = new Set(r.sectors);
  numFilters = { ...r.num };
  screenerPage = 0;
  screenerOrigin = { key, i, filters: screenerFilterKey() };
  paintFilterChips();
  paintNumFilters();
  showSection('screener'); // → loadScreener() med de nya filtren
}

// Varifrån screenerns filter kom: genomlysningen, dess datum och uppsättningen – med knappar till de
// andra uppsättningarna. null = filtren är satta för hand.
let screenerOrigin = null; // { key, i, filters } – filters = screenerFilterKey() när de fylldes i
function screenerOriginText() {
  const cfg = screenerOrigin && screenerCfgs[screenerOrigin.key];
  if(!cfg) return '';
  const o = cfg.origin || {};
  return `${o.title || 'Portföljgenomlysning'}${o.ts ? ' ' + cioStamp(o.ts) : ''}, uppsättningen ${cfg.sets[screenerOrigin.i].name}` +
    (screenerFilterKey() === screenerOrigin.filters ? '' : ' (ändrad för hand)');
}
function renderScreenerOrigin() {
  const el = document.getElementById('screener-origin');
  if(!el) return;
  const cfg = screenerOrigin && screenerCfgs[screenerOrigin.key];
  if(!cfg) { el.innerHTML = ''; return; }
  const others = cfg.sets.map((s, i) => i === screenerOrigin.i ? '' : `<button class="ghost-btn" style="padding:3px 10px;font-size:11px" onclick="applyScreenerCfg('${escQuote(screenerOrigin.key)}',${i})">⚡ ${escHtml(s.name)}</button>`).join(' ');
  el.innerHTML = `<div class="info-msg" style="display:flex;justify-content:space-between;gap:10px">
    <span>✦ Filtren kommer från <b>${escHtml(screenerOriginText())}</b>. Djupanalysera kandidaterna i Aktiedetalj innan du agerar.${others ? `<br><span style="display:inline-flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:6px">Byt uppsättning: ${others}</span>` : ''}</span>
    <span style="cursor:pointer" onclick="screenerOrigin=null;renderScreenerOrigin()">×</span></div>`;
}

async function avanzaGet(path) {
  const r = await fetch(`/api/avanza?path=${encodeURIComponent(path)}`);
  return await r.json();
}

// types = [] söker bland allt: aktier, fonder, ETF:er och certifikat. En ISIN-kod fungerar som sökord.
async function avanzaSearch(query, types, size = 6) {
  const r = await fetch(`/api/avanza?path=${encodeURIComponent('/_api/search/filtered-search')}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, searchFilter: { types }, pagination: { from: 0, size } })
  });
  return await r.json();
}
const avanzaSearchFunds = query => avanzaSearch(query, ['FUND']);

function renderSearchResults(local, remote, funds) {
  const localHtml = local.map(s=>`
    <div class="sr-item" onclick="selectSearch('${escQuote(s.ticker)}','${escQuote(s.name)}')">
      <div><div class="sr-name">${s.flag} ${s.name}</div><div class="sr-meta">${s.ticker} · ${s.sektor}</div></div>
      <div style="text-align:right"><div style="font-size:12px;font-family:var(--mono)">${s.kurs}</div><div class="sr-meta ${s.ytd>=0?'green':'red'}">${s.ytd>=0?'+':''}${s.ytd.toFixed(1)}%</div></div>
    </div>`).join('');
  const fundHtml = (funds||[]).map(f=>`
    <div class="sr-item" onclick="selectFund('${escQuote(f.id)}','${escQuote(f.name)}')">
      <div><div class="sr-name">${f.name}</div><div class="sr-meta">Avanza fond</div></div>
      <div style="text-align:right"><div style="font-size:12px;font-family:var(--mono)">${f.price||''} ${f.currency||''}</div><div class="sr-meta">Fond</div></div>
    </div>`).join('');
  const remoteHtml = remote.map(r=>`
    <div class="sr-item" onclick="selectSearch('${escQuote(r.symbol)}','${escQuote(r.name)}')">
      <div><div class="sr-name">${r.name}</div><div class="sr-meta">${r.symbol} · ${r.exchange||'Yahoo'}</div></div>
      <div style="text-align:right"><div class="sr-meta">Live-data</div></div>
    </div>`).join('');
  if(!localHtml && !fundHtml && !remoteHtml) { searchResults.style.display = 'none'; return; }
  searchResults.innerHTML = localHtml + fundHtml + remoteHtml;
  searchResults.style.display = 'block';
}

searchInput.addEventListener('input', () => {
  const q = searchInput.value.toLowerCase().trim();
  if(q.length < 1) { searchResults.style.display = 'none'; return; }

  // Inbyggda träffar visas direkt
  const local = stocks.filter(s=>s.name.toLowerCase().includes(q)||s.ticker.toLowerCase().includes(q)).slice(0,6);
  renderSearchResults(local, [], []);

  // Yahoo + Avanza (debounce 300ms så vi inte spammar vid varje tangenttryck)
  clearTimeout(searchTimer);
  const seq = ++searchSeq;
  searchTimer = setTimeout(async () => {
    const yahooUrl = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0`;
    const [yh, av] = await Promise.allSettled([ fetchYahoo(yahooUrl), avanzaSearchFunds(q) ]);
    if(seq !== searchSeq) return; // en nyare sökning har redan startat

    const localTickers = new Set(local.map(s=>s.ticker.toUpperCase()));
    let remote = [];
    if(yh.status === 'fulfilled' && yh.value) {
      remote = (yh.value.quotes||[])
        .filter(r=>r.symbol && (r.quoteType==='EQUITY' || r.quoteType==='ETF' || r.quoteType==='MUTUALFUND'))
        .filter(r=>!localTickers.has(r.symbol.toUpperCase()))
        .map(r=>({ symbol: r.symbol, name: r.shortname || r.longname || r.symbol, exchange: r.exchDisp }))
        .slice(0,8);
    }

    let funds = [];
    if(av.status === 'fulfilled' && av.value && av.value.hits) {
      funds = av.value.hits
        .filter(h=>h.type==='FUND' && h.orderBookId)
        .map(h=>({ id: h.orderBookId, name: h.title, price: h.price && h.price.last, currency: h.price && h.price.currency }))
        .slice(0,6);
    }

    renderSearchResults(local, remote, funds);
  }, 300);
});

function selectSearch(ticker, name) {
  searchInput.value = '';
  searchResults.style.display = 'none';
  loadStock(ticker, name);
}

function selectFund(orderBookId, name) {
  searchInput.value = '';
  searchResults.style.display = 'none';
  loadFund(orderBookId, name);
}

document.addEventListener('click', e => { if(!e.target.closest('#search-wrap')) searchResults.style.display = 'none'; });
document.addEventListener('click', e => { if(!e.target.closest('#col-btn') && !e.target.closest('#col-menu')) { const m=document.getElementById('col-menu'); if(m) m.style.display='none'; } });
