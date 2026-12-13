// conny-stocks · AI:ns beslutslogg och vyn "AI:ns träffsäkerhet".
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.

// ══════════ AI:NS BESLUTSLOGG ══════════
// AI-triagen, portföljgenomlysningen och djupanalysen loggar sina rekommendationer här
// (recordDecisions) med kurs och jämförelseindex vid beslutet. Uppföljningen räknas fram
// när vyn öppnas, ur Yahoos kurshistorik och i kronor (shared/track.js) – inget serverjobb behövs. Sparas lokalt och,
// inloggad, i Supabase-tabellen ai_decisions (supabase-ai-decisions.sql).
const DECISION_SOURCES = { triage: 'AI-triage', portfolio_review: 'Portföljgenomlysning', deep_analysis: 'Djupanalys', rebalance: 'Slutsteget' };
// Åtgärd → riktning: +1 = AI:n tror på aktien, -1 = tror inte, 0 = neutral (räknas inte som träff/miss).
// Triagens Kandidat är ett urval till djupanalysen, inte ett köpråd. Den mäts mot bolagen triagen valde bort
// (triageFollowUp) och är neutral här. Äldre rader sparades med +1, så riktningen läses om ur åtgärden (decisionDirection).
const DECISION_DIRECTION = { 'KÖP': 1, 'ÖKA': 1, 'KANDIDAT': 0, 'BEHÅLL': 0, 'AVVAKTA': 0, 'MINSKA': -1, 'SÄLJ': -1 };
const decisionDirection = d => d.action in DECISION_DIRECTION ? DECISION_DIRECTION[d.action] : d.direction;

let aiDecisionsLocal = (() => { try { return JSON.parse(localStorage.getItem('ai_decisions') || '[]'); } catch(e) { return []; } })();
let aiDecisionsAll = null;       // senaste sammanslagna listan (moln + lokalt) från loadDecisions
let decisionsCloudMissing = false; // tabellen ai_decisions finns inte (än) – loggen är då bara lokal
let decisionsColsMissing = false;  // kolumnerna entry_price och horizon_months saknas – de sparas då bara lokalt
let trackFilter = 'alla';
let trackRows = [];              // senast visade rader { d, o } – för exporten
function saveDecisionsLocal() { try { localStorage.setItem('ai_decisions', JSON.stringify(aiDecisionsLocal.slice(0, 2000))); } catch(e) {} }

// ── Perioder: "Starta ny period" avslutar nuvarande omgång – sparas i Supabase-tabellen
// ai_track_periods (supabase-ai-track-periods.sql) med sammanfattning och ögonblicksbild av
// alla beslut och utfall, plus som CSV-fil. Besluten ligger kvar i ai_decisions och följs
// fortfarande upp; vyn visar som standard bara beslut sedan senaste periodens slut.
let trackPeriod = 'current';     // 'current' eller id för en avslutad period
let trackPeriodsAll = [];        // avslutade perioder, äldst först (från loadTrackPeriods)
let trackPeriodRows = [];        // alla källor i vald period – det som sparas när perioden avslutas
let trackPeriodsCloudMissing = false;
let trackPeriodsLocal = (() => { try { return JSON.parse(localStorage.getItem('ai_track_periods') || '[]'); } catch(e) { return []; } })();
function saveTrackPeriodsLocal() {
  try { localStorage.setItem('ai_track_periods', JSON.stringify(trackPeriodsLocal)); }
  catch(e) { // för stort – spara utan ögonblicksbilderna (CSV-filen och ev. molnet har dem)
    try { localStorage.setItem('ai_track_periods', JSON.stringify(trackPeriodsLocal.map(({ rows, ...p }) => p))); } catch(_) {}
  }
}

// Molnet (inloggad) + lokala perioder som ännu inte laddats upp – de laddas upp nu.
async function loadTrackPeriods() {
  let list = trackPeriodsLocal.filter(p => !p.synced);
  if(sb && currentUser) {
    try {
      const { data, error } = await sb.from('ai_track_periods').select('id,created_at,started_at,ended_at,label,summary').order('ended_at', { ascending: true });
      if(error) trackPeriodsCloudMissing = /ai_track_periods/.test(error.message);
      else {
        trackPeriodsCloudMissing = false;
        const ids = new Set(data.map(p => p.id));
        for(const p of trackPeriodsLocal.filter(p => !p.synced && !ids.has(p.id))) {
          const { synced, ...row } = p;
          const { error: e2 } = await sb.from('ai_track_periods').insert({ ...row, user_id: currentUser.id });
          if(!e2) { delete p.rows; p.synced = true; ids.add(p.id); data.push(row); }
        }
        saveTrackPeriodsLocal();
        list = [...data, ...trackPeriodsLocal.filter(p => !p.synced && !ids.has(p.id))];
      }
    } catch(e) {}
  }
  return (trackPeriodsAll = list.sort((a, b) => String(a.ended_at).localeCompare(String(b.ended_at))));
}

function trackStats(rs) {
  const directed = rs.filter(r => r.d.direction && r.o.sinceExcess != null);
  const h = {};
  for(const [k] of TRACK_HORIZONS) {
    const done = rs.filter(r => r.o.h[k] && r.o.h[k].hit != null);
    h[k] = { done: done.length, hits: done.filter(r => r.o.h[k].hit).length };
  }
  // Djupanalysens egen horisont (horizon_months), för de beslut som har en.
  const own = rs.filter(r => r.o.own && r.o.own.hit != null);
  h.own = { done: own.length, hits: own.filter(r => r.o.own.hit).length, n: rs.filter(r => r.o.own).length };
  return { n: rs.length, directed: rs.filter(r => r.d.direction).length,
    alpha: directed.length ? directed.reduce((s, r) => s + r.d.direction * r.o.sinceExcess, 0) / directed.length : null, h };
}
const trackSnapshotRow = ({ d, o }) => ({ id: d.id, date: d.created_at, source: d.source, ticker: d.ticker, name: d.name, action: d.action,
  price: d.price, entry_price: d.entry_price == null ? null : d.entry_price, benchmark: o.bench === undefined ? d.benchmark : o.bench, since_stock: o.sinceStock, since_bench: o.sinceBench, since_excess: o.sinceExcess,
  h: Object.fromEntries(TRACK_HORIZONS.map(([k]) => { const h = o.h[k] || {};
    return [k, h.pending != null ? { due: new Date(h.due).toISOString() } : { excess: h.excess == null ? null : h.excess, hit: h.hit == null ? null : h.hit }]; })),
  ...(o.own ? { horizon_months: o.own.months, own: o.own.pending != null ? { due: new Date(o.own.due).toISOString() } : { excess: o.own.excess == null ? null : o.own.excess, hit: o.own.hit == null ? null : o.own.hit } } : {}),
  note: d.note || null });

const periodSummary = rows => {
  const by_source = {};
  for(const k of Object.keys(DECISION_SOURCES)) { const rs = rows.filter(r => r.d.source === k); if(rs.length) by_source[k] = trackStats(rs); }
  return { all: trackStats(rows), by_source };
};

// Periodens tidsfönster [från, till): avslutad period = started_at–ended_at, nuvarande = sedan senaste periodens slut.
function periodWindow(periods, p) {
  if(p) return [p.started_at ? Date.parse(p.started_at) : -Infinity, Date.parse(p.ended_at)];
  return [periods.length ? Date.parse(periods[periods.length - 1].ended_at) : -Infinity, Infinity];
}
const inWindow = ([from, to], d) => { const t = Date.parse(d.created_at); return t >= from && t < to; };

// Kurshistorik i uppföljningens form ({ t, c, ccy }, shared/track.js) via Yahoos spark, 15 papper per fråga.
async function trackSeries(symbols, sinceMs) {
  const days = (Date.now() - sinceMs) / 86400000;
  const range = days <= 25 ? '1mo' : days <= 80 ? '3mo' : days <= 175 ? '6mo' : days <= 360 ? '1y' : days <= 720 ? '2y' : '5y';
  const raw = await fetchSparkSeries([...new Set(symbols.filter(Boolean))], range);
  return Object.fromEntries(Object.entries(raw).map(([k, s]) => [k, { t: s.dates.map(d => Date.parse(d) + 86399999), c: s.closes, ccy: trackCcy(s.currency) }]));
}
// Valutorna per dollar som behövs för att räkna i kronor: { SEK: serie, EUR: serie, … }.
async function trackFx(ccys, sinceMs) {
  const list = [...new Set(['SEK', ...ccys.map(trackCcy)].filter(c => c && c !== 'USD'))];
  const h = await trackSeries(list.map(c => c + '=X'), sinceMs);
  return Object.fromEntries(list.map(c => [c, h[c + '=X']]).filter(([, s]) => s));
}

// Utfall för en lista beslut, i kronor: { d, o (decisionOutcome), e (entryStatus) }.
async function trackOutcomes(list) {
  if(!list.length) return [];
  const since = Math.min(...list.map(d => Date.parse(d.created_at))), bench = d => decisionBenchmark(d.ticker, d);
  const hist = await trackSeries([...list.map(d => d.ticker), ...list.map(bench)], since);
  const fx = await trackFx([...list.map(d => d.currency), ...Object.values(hist).map(s => s.ccy), ...list.map(d => TRACK_BENCH_CCY[bench(d)])], since);
  return list.map(d => { d = { ...d, direction: decisionDirection(d) }; return { d, o: decisionOutcome(d, hist, fx), e: entryStatus(d, hist[d.ticker]) }; });
}

function setTrackPeriod(p) { trackPeriod = p; renderTrack(); }

// Avslutar nuvarande period: sparas i databasen (inloggad, annars lokalt tills molnet nås) och som CSV.
async function closeCurrentPeriod(periods, rows) {
  const n = periods.length + 1, prev = periods[periods.length - 1];
  const p = { id: crypto.randomUUID(), created_at: new Date().toISOString(),
    started_at: prev ? prev.ended_at : new Date(Math.min(...rows.map(r => Date.parse(r.d.created_at)))).toISOString(),
    ended_at: new Date().toISOString(), label: 'Period ' + n,
    summary: periodSummary(rows), rows: rows.map(trackSnapshotRow) };
  downloadCsv(trackCsv(rows), `ai-traffsakerhet-period-${n}-${new Date().toLocaleDateString('sv-SE')}.csv`);
  let cloudOk = false;
  if(sb && currentUser) {
    try {
      const { error } = await sb.from('ai_track_periods').insert({ ...p, user_id: currentUser.id });
      cloudOk = !error;
      if(error && /ai_track_periods/.test(error.message)) trackPeriodsCloudMissing = true;
    } catch(e) {}
  }
  if(cloudOk) { const { rows: _, ...meta } = p; trackPeriodsLocal.push({ ...meta, synced: true }); }
  else trackPeriodsLocal.push(p); // laddas upp av loadTrackPeriods när molnet går att nå
  saveTrackPeriodsLocal();
  trackPeriodsAll = [...periods, p];
  trackPeriod = 'current';
  return p;
}

async function startNewPeriod() {
  const rows = trackPeriodRows;
  if(trackPeriod !== 'current' || !rows.length) return;
  const n = trackPeriodsAll.length + 1;
  if(!confirm(`Avsluta period ${n} (${rows.length} beslut) och starta en ny?\n\nPerioden sparas i databasen och laddas ner som Excel/CSV-fil. Besluten finns kvar och följs fortfarande upp under period ${n} i periodväljaren – nya rekommendationer räknas i den nya perioden.`)) return;
  await closeCurrentPeriod(trackPeriodsAll, rows);
  trackFilter = 'alla';
  await renderTrack();
}

// Inför en ny genomlysning (t.ex. månadens ombalansering): har nuvarande period pågått
// ett tag, fråga om den ska avslutas först – annars hamnar de nya råden i den gamla perioden.
const TRACK_PERIOD_PROMPT_DAYS = 25;
async function maybeStartNewPeriod() {
  try {
    const [all, periods] = await Promise.all([loadDecisions(), loadTrackPeriods()]);
    const cur = all.filter(d => inWindow(periodWindow(periods, null), d));
    if(!cur.length) return false;
    const start = periods.length ? Date.parse(periods[periods.length - 1].ended_at) : Math.min(...cur.map(d => Date.parse(d.created_at)));
    const days = Math.floor((Date.now() - start) / 86400000);
    if(days < TRACK_PERIOD_PROMPT_DAYS) return false;
    const n = periods.length + 1;
    if(!confirm(`Period ${n} i AI:ns träffsäkerhet startade för ${days} dagar sedan (${cur.length} beslut).\n\nAvsluta den och starta en ny period innan genomlysningen? Då räknas de nya rekommendationerna i den nya perioden. Perioden sparas i databasen och laddas ner som Excel/CSV.\n\nOK = ny period först  ·  Avbryt = kör utan att byta period`)) return false;
    await closeCurrentPeriod(periods, await trackOutcomes(cur));
    return true;
  } catch(e) { return false; }
}

// Ögonblicksbilden tas när perioden avslutas – ofta innan 1 mån-utfallet är klart. När fler
// horisonter har nåtts uppdateras den sparade sammanfattningen (och ögonblicksbilden) i efterhand.
async function refreshPeriodSnapshots(periods, allRows) {
  for(const p of periods) {
    const old = p.summary && p.summary.all;
    if(!old) continue;
    const rows = allRows.filter(r => inWindow(periodWindow(periods, p), r.d));
    if(rows.length < old.n) continue; // beslut har tagits bort sedan avslutet – rör inte ögonblicksbilden
    const summary = periodSummary(rows);
    if(!TRACK_HORIZONS.some(([k]) => summary.all.h[k].done > ((old.h && old.h[k] && old.h[k].done) || 0))) continue;
    summary.refreshed_at = new Date().toISOString();
    p.summary = summary;
    const snap = rows.map(trackSnapshotRow);
    const loc = trackPeriodsLocal.find(x => x.id === p.id);
    if(loc) { loc.summary = summary; if(loc.rows) loc.rows = snap; saveTrackPeriodsLocal(); }
    if(sb && currentUser && !trackPeriodsCloudMissing && !(loc && !loc.synced)) {
      try { await sb.from('ai_track_periods').update({ summary, rows: snap }).eq('id', p.id); } catch(e) {}
    }
  }
}

// Jämförelseindexet väljs i shared/track.js (decisionBenchmark), efter vad papperet är.
const BENCH_LABELS = { '^OMX': 'OMXS30', '^OMXC25': 'OMXC25', '^OMXH25': 'OMXH25', 'OBX.OL': 'OBX', '^GSPTSE': 'TSX', '^STOXX50E': 'Euro Stoxx 50', '^GSPC': 'S&P 500',
  ACWI: 'MSCI ACWI', EEM: 'MSCI EM', 'GC=F': 'Guldpriset', 'SI=F': 'Silverpriset' };

function normAction(a) {
  const s = String(a || '').toUpperCase();
  if(/SÄLJ|SELL/.test(s)) return 'SÄLJ';
  if(/MINSKA|REDUCE|TRIM/.test(s)) return 'MINSKA';
  if(/ÖKA|INCREASE/.test(s)) return 'ÖKA';
  if(/KÖP|BUY/.test(s)) return 'KÖP';
  if(/AVVAKTA|WAIT/.test(s)) return 'AVVAKTA';
  if(/BEHÅLL|HOLD|KEEP/.test(s)) return 'BEHÅLL';
  if(/KANDIDAT/.test(s)) return 'KANDIDAT';
  return null;
}

// JSON i ett maskinläsbart block, t.ex. <decisions>[…]</decisions>. null om saknas/trasigt.
function parseTagJson(text, tag) {
  const m = (text || '').match(new RegExp(`<${tag}>\\s*([\\s\\S]*?)\\s*</${tag}>`));
  if(!m) return null;
  try { return JSON.parse(m[1].replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')); } catch(e) { return null; }
}

// items: [{ ticker, name?, kind?, action, price?, currency?, note?, entry_price?, horizon_months? }]. kind = holdingContent-typen,
// som väljer jämförelseindex. Kurser som saknas – och
// jämförelseindexens nivå – hämtas nu. Beslut utan kurs (t.ex. påhittad ticker) sparas inte.
// Samma källa + ticker + åtgärd inom ett dygn räknas som samma beslut (t.ex. en triage
// som körs om) – annars väger det dubbelt i träffprocenten.
const DECISION_DUP_MS = 24 * 3600 * 1000;
const decisionKey = d => `${d.source}|${String(d.ticker).toUpperCase()}|${d.action}`;

async function recordDecisions(source, title, items) {
  const recent = new Set(aiDecisionsLocal.filter(d => Date.now() - new Date(d.created_at).getTime() < DECISION_DUP_MS).map(decisionKey));
  items = (items || []).map(it => ({ ...it, ticker: String(it.ticker || '').trim(), action: normAction(it.action) }))
    .filter(it => it.ticker && it.action && !recent.has(decisionKey({ source, ...it })));
  if(!items.length) return 0;
  const benchOf = it => decisionBenchmark(it.ticker, it);
  const need = [...new Set([...items.filter(i => i.price == null).map(i => i.ticker), ...items.map(benchOf)].filter(Boolean))];
  let q = {};
  try { q = await fetchQuotesChunked(need); } catch(e) {}
  const now = new Date().toISOString();
  const rows = items.map(it => {
    const bench = benchOf(it), live = q[it.ticker] || {};
    const price = it.price != null ? +it.price : live.price;
    return { id: crypto.randomUUID(), created_at: now, source, title: title || null, ticker: it.ticker, name: it.name || null,
      action: it.action, direction: DECISION_DIRECTION[it.action], price: price != null && isFinite(price) ? price : null,
      currency: it.currency || live.currency || null, benchmark: bench, bench_price: bench && q[bench] ? q[bench].price : null,
      note: it.note ? String(it.note).slice(0, 500) : null,
      ...(it.entry_price > 0 ? { entry_price: +it.entry_price } : {}), ...(it.horizon_months > 0 ? { horizon_months: Math.round(it.horizon_months) } : {}) };
  }).filter(r => r.price != null);
  if(!rows.length) return 0;
  aiDecisionsLocal = [...rows, ...aiDecisionsLocal];
  saveDecisionsLocal();
  if(aiDecisionsAll) aiDecisionsAll = [...rows, ...aiDecisionsAll];
  // Försöker alltid (en tidigare miss får inte stänga av molnet för resten av sessionen).
  // Misslyckas det ligger beslutet kvar lokalt och laddas upp av loadDecisions() senare.
  if(sb && currentUser) {
    try {
      const error = await insertDecisionRows(rows);
      decisionsCloudMissing = !!(error && /ai_decisions/.test(error.message));
    } catch(e) {}
  }
  return rows.length;
}

// Till molnet. Saknas kolumnerna för ingångsnivå och horisont (supabase-ai-decisions.sql är inte omkörd) sparas resten,
// och de två finns kvar lokalt.
const DECISION_NEW_COLS = ['entry_price', 'horizon_months'];
async function insertDecisionRows(rows) {
  const strip = r => Object.fromEntries(Object.entries(r).filter(([k]) => !DECISION_NEW_COLS.includes(k)));
  const send = rs => sb.from('ai_decisions').insert(rs.map(r => ({ ...r, user_id: currentUser.id })));
  let { error } = await send(decisionsColsMissing ? rows.map(strip) : rows);
  if(error && /entry_price|horizon_months/.test(error.message)) { decisionsColsMissing = true; ({ error } = await send(rows.map(strip))); }
  return error;
}

// Dubbletter (samma källa/ticker/åtgärd inom ett dygn): behåll den första, ta bort resten.
function splitDuplicateDecisions(list) {
  const keep = [], drop = [], lastByKey = {};
  for(const d of [...list].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))) {
    const k = decisionKey(d), t = new Date(d.created_at).getTime();
    if(lastByKey[k] != null && t - lastByKey[k] < DECISION_DUP_MS) { drop.push(d); continue; }
    lastByKey[k] = t; keep.push(d);
  }
  return { keep: keep.reverse(), drop };
}

// Molnet (inloggad) + lokala beslut som ännu inte laddats upp – de laddas upp nu.
async function loadDecisions() {
  const local = splitDuplicateDecisions(aiDecisionsLocal);
  if(local.drop.length) { aiDecisionsLocal = local.keep; saveDecisionsLocal(); }
  if(!(sb && currentUser)) return (aiDecisionsAll = aiDecisionsLocal);
  try {
    const { data, error } = await sb.from('ai_decisions').select('*').order('created_at', { ascending: false }).limit(2000);
    if(error) { if(/ai_decisions/.test(error.message)) decisionsCloudMissing = true; return aiDecisionsLocal; }
    decisionsCloudMissing = false;
    const ids = new Set(data.map(d => d.id)), localById = new Map(aiDecisionsLocal.map(d => [d.id, d]));
    const localOnly = aiDecisionsLocal.filter(d => !ids.has(d.id));
    if(localOnly.length) await insertDecisionRows(localOnly);
    // Fält som molnet saknar (ingångsnivån innan kolumnen fanns) hämtas från den lokala kopian.
    const merged = data.map(d => localById.has(d.id) ? { ...localById.get(d.id), ...d } : d);
    const { keep, drop } = splitDuplicateDecisions([...merged, ...localOnly]);
    if(drop.length) {
      const dropIds = new Set(drop.map(d => d.id));
      aiDecisionsLocal = aiDecisionsLocal.filter(d => !dropIds.has(d.id)); saveDecisionsLocal();
      await sb.from('ai_decisions').delete().in('id', [...dropIds]);
    }
    return (aiDecisionsAll = keep);
  } catch(e) { return aiDecisionsLocal; }
}

// ── Djupanalysens senaste utlåtande per aktie (visas på triagekort och i screenern) ──
function latestDeepVerdict(ticker) {
  const t = String(ticker || '').toUpperCase();
  return (aiDecisionsAll || aiDecisionsLocal).find(d => d.source === 'deep_analysis' && String(d.ticker).toUpperCase() === t) || null;
}
function verdictBadge(ticker) {
  const v = latestDeepVerdict(ticker);
  if(!v) return '';
  const col = v.direction > 0 ? 'var(--green)' : v.direction < 0 ? 'var(--red)' : 'var(--amber)';
  const date = new Date(v.created_at).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' });
  const entry = v.entry_price > 0 && v.action !== 'SÄLJ' ? fmtSekNum(v.entry_price, 2) : null;
  return `<span class="verdict" style="color:${col};border-color:${col}" title="Institutionell djupanalys ${escHtml(date)}${entry ? `, ingångsnivå ${escHtml(entry)} ${escHtml(v.currency || '')}` : ''} – klicka för att läsa" onclick="event.stopPropagation();openSavedAnalysis('${escQuote(v.title || '')}')">${escHtml(v.action)} · ${escHtml(date)}${entry && v.action === 'AVVAKTA' ? ` · ≤ ${escHtml(entry)}` : ''}</span>`;
}

// Öppnar en sparad analys (efter titel) i Sparade analyser, utfälld.
async function openSavedAnalysis(title) {
  showSection('analyses');
  await renderAnalyses();
  const card = [...document.querySelectorAll('#analyses-list .pf-card')]
    .find(c => { const t = c.querySelector('[style*="font-weight:600"]'); return t && t.textContent.trim() === title; });
  if(!card) return;
  const body = card.querySelector('[id^="an-"]');
  if(body) body.style.display = 'block';
  card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function deleteDecision(id) {
  if(!confirm('Ta bort beslutet ur loggen?')) return;
  aiDecisionsLocal = aiDecisionsLocal.filter(d => d.id !== id);
  saveDecisionsLocal();
  if(sb && currentUser) { try { await sb.from('ai_decisions').delete().eq('id', id); } catch(e) {} }
  renderTrack();
}

// Första stängningen på/efter ett datum, och senaste stängningen, i Yahoos chart-form ({ ts, closes }).
function closeOnOrAfter(s, ms) {
  if(!s) return null;
  for(let i = 0; i < s.ts.length; i++) if(s.ts[i] * 1000 >= ms && s.closes[i] != null) return s.closes[i];
  return null;
}
function lastClose(s) {
  if(!s) return null;
  for(let i = s.closes.length - 1; i >= 0; i--) if(s.closes[i] != null) return s.closes[i];
  return null;
}

function setTrackFilter(f) { trackFilter = f; renderTrack(); }

// Exportera vyn som CSV för Excel (semikolon, decimalkomma, BOM så att å/ä/ö blir rätt).
function trackCsv(rows) {
  const num = (v, dec) => v == null || !isFinite(v) ? '' : v.toFixed(dec).replace('.', ',');
  const pctNum = v => num(v == null ? null : v * 100, 2);
  const q = v => { const t = String(v == null ? '' : v); return /[;"\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const head = ['Datum', 'Källa', 'Bolag', 'Ticker', 'Åtgärd', 'Kurs då', 'Sedan dess % (SEK)', 'Index', 'Index % (SEK)', 'Mot index %',
    ...TRACK_HORIZONS.flatMap(([, , l]) => [l + ' mot index %', l + ' träff']), 'Egen horisont (mån)', 'Egen horisont mot index %', 'Egen horisont träff',
    'Ingångsnivå', 'Ingångsnivån nådd', 'AI:ns motivering'];
  const lines = rows.map(({ d, o, e }) => [
    new Date(d.created_at).toLocaleDateString('sv-SE'), DECISION_SOURCES[d.source] || d.source, d.name || d.ticker, d.ticker, d.action,
    num(d.price, 2), pctNum(o.sinceStock), o.bench ? BENCH_LABELS[o.bench] || o.bench : 'inget', pctNum(o.sinceBench), pctNum(o.sinceExcess),
    ...TRACK_HORIZONS.flatMap(([k]) => { const h = o.h[k] || {};
      return h.pending != null ? ['väntar ' + new Date(h.due).toLocaleDateString('sv-SE'), ''] : [pctNum(h.excess), h.hit == null ? '' : h.hit ? 'ja' : 'nej']; }),
    ...(!o.own ? ['', '', ''] : o.own.pending != null ? [o.own.months, 'väntar ' + new Date(o.own.due).toLocaleDateString('sv-SE'), '']
      : [o.own.months, pctNum(o.own.excess), o.own.hit == null ? '' : o.own.hit ? 'ja' : 'nej']),
    e ? num(e.entry, 2) : '', e ? (e.reached ? new Date(e.reached).toLocaleDateString('sv-SE') : 'nej') : '',
    String(d.note || '').replace(/\s+/g, ' ').trim()
  ].map(q).join(';'));
  return '\uFEFF' + [head.map(q).join(';'), ...lines].join('\r\n');
}
function downloadCsv(text, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function exportTrack() {
  if(!trackRows.length) return;
  const sel = trackPeriodsAll.find(p => p.id === trackPeriod);
  const label = sel ? '-' + String(sel.label || 'period').toLowerCase().replace(/\s+/g, '-') : '';
  downloadCsv(trackCsv(trackRows), `ai-traffsakerhet${label}${trackFilter === 'alla' ? '' : '-' + trackFilter}-${new Date().toLocaleDateString('sv-SE')}.csv`);
}

async function renderTrack() {
  const body = document.getElementById('track-body'), filters = document.getElementById('track-filters');
  if(!body) return;
  const chips = [['alla', 'Alla'], ...Object.entries(DECISION_SOURCES)]
    .map(([k, l]) => `<div class="filter-chip${trackFilter === k ? ' on' : ''}" onclick="setTrackFilter('${k}')">${l}</div>`).join('');
  filters.innerHTML = chips;
  trackRows = []; trackPeriodRows = [];
  body.innerHTML = '<div class="info-msg">Hämtar beslut och kurshistorik…</div>';
  const [all, periods] = await Promise.all([loadDecisions(), loadTrackPeriods()]);
  const sel = periods.find(p => p.id === trackPeriod) || null;
  if(!sel) trackPeriod = 'current';
  const dShort = t => new Date(t).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short', year: 'numeric' });
  const curStart = periodWindow(periods, null)[0];
  const win = periodWindow(periods, sel);
  const bySrc = rs => trackFilter === 'alla' ? rs : rs.filter(r => (r.d || r).source === trackFilter);
  const list = bySrc(all.filter(d => inWindow(win, d)));

  const periodSel = periods.length
    ? `<select class="filter-input" id="track-period" onchange="setTrackPeriod(this.value)" title="Välj period – avslutade perioder följs fortfarande upp">
        <option value="current"${sel ? '' : ' selected'}>Nuvarande period · sedan ${dShort(curStart)}</option>
        ${[...periods].reverse().map(p => `<option value="${escHtml(p.id)}"${sel && sel.id === p.id ? ' selected' : ''}>${escHtml(p.label || 'Period')} · ${p.started_at ? dShort(p.started_at) : 'start'} – ${dShort(p.ended_at)}</option>`).join('')}
      </select>` : '';
  filters.innerHTML = chips + `<div style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap;align-items:center">${periodSel}
      <button class="ghost-btn" id="track-export" onclick="exportTrack()" disabled title="Ladda ner tabellen (med valt filter) som CSV – öppnas i Excel">⬇ Spara som Excel/CSV</button>
      ${sel ? '' : `<button class="ghost-btn" id="track-new-period" onclick="startNewPeriod()" disabled title="Avsluta perioden – sparas i databasen och som CSV – och börja om med nya rekommendationer">↻ Starta ny period</button>`}
    </div>`;

  const warn = html => `<div class="info-msg" style="background:rgba(245,158,11,0.08);border-color:rgba(245,158,11,0.25);margin-bottom:14px">${html}</div>`;
  const cloudNote = (decisionsCloudMissing
      ? warn('Tabellen <b>ai_decisions</b> saknas i Supabase – loggen sparas bara i den här webbläsaren. Kör <b>supabase-ai-decisions.sql</b> i Supabase → SQL Editor.') : '')
    + (trackPeriodsCloudMissing
      ? warn('Tabellen <b>ai_track_periods</b> saknas i Supabase – avslutade perioder sparas bara i den här webbläsaren (och som CSV). Kör <b>supabase-ai-track-periods.sql</b> i Supabase → SQL Editor, så laddas de upp automatiskt.')
      : periods.length && !(sb && currentUser) ? warn('Du är inte inloggad – avslutade perioder sparas bara i den här webbläsaren (och som CSV). Logga in så sparas de i databasen.') : '')
    + (decisionsColsMissing ? warn('Kör <b>supabase-ai-decisions.sql</b> igen i Supabase → SQL Editor. Den lägger till kolumnerna för djupanalysens ingångsnivå och horisont. Till dess sparas de bara i den här webbläsaren.') : '');
  // CIO-råden och triagen mot de bortvalda följs upp oavsett vilka beslut som visas.
  const extras = `<div id="track-cio"></div>${trackFilter === 'alla' || trackFilter === 'triage' ? triageTrackHtml() : ''}`;

  // Utfall för alla beslut (alla perioder behövs till jämförelsetabellen och ögonblicksbilderna).
  const allRows = await trackOutcomes(periods.length ? all : all.filter(d => inWindow(win, d)));
  await refreshPeriodSnapshots(periods, allRows);
  trackPeriodRows = allRows.filter(r => inWindow(win, r.d));
  const rows = bySrc(trackPeriodRows);
  trackRows = rows;
  if(rows.length) document.getElementById('track-export').disabled = false;
  const np = document.getElementById('track-new-period'); if(np && trackPeriodRows.length) np.disabled = false;

  // Vald avslutad period: när den sparades och hur det såg ut då (siffrorna nedan räknas om med dagens kurser).
  const r3 = v => v == null ? null : (Math.round(v * 1000) / 1000 || 0); // −0,04 % → 0 (neutral)
  const pct = v => { v = r3(v); return v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toFixed(1).replace('.', ',') + ' %'; };
  const snap = sel && sel.summary && sel.summary.all;
  const snapWhen = sel && sel.summary && sel.summary.refreshed_at
    ? `Sparad sammanfattning (uppdaterad ${new Date(sel.summary.refreshed_at).toLocaleDateString('sv-SE')} när fler horisonter nåtts)` : 'Vid avslutet';
  const periodNote = sel
    ? `<div class="info-msg" id="track-period-note" style="margin-bottom:14px">📁 <b>${escHtml(sel.label || 'Period')}</b> · ${sel.started_at ? dShort(sel.started_at) : 'start'} – ${dShort(sel.ended_at)}, avslutad och sparad ${new Date(sel.ended_at).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' })}.
        ${snap ? `${snapWhen}: ${snap.n} beslut · AI-alfa ${pct(snap.alpha)} · ${TRACK_HORIZONS.map(([k, , l]) => { const h = snap.h[k]; return h && h.done ? `${l} ${Math.round(h.hits / h.done * 100)} % (${h.hits}/${h.done})` : `${l} väntade`; }).join(' · ')}.` : ''}
        Besluten följs fortfarande upp – tabellen nedan visar läget i dag.</div>`
    : periods.length ? `<div class="info-msg" style="margin-bottom:14px;color:var(--text2)">Nuvarande period sedan ${dShort(curStart)}. Tidigare perioder hittar du i periodväljaren och i jämförelsen nedan.</div>` : '';

  // Perioderna jämförda (med valt källfilter) – klicka på en rad för att öppna perioden.
  const hitTxt = h => h.done ? `<b style="color:${h.hits / h.done >= 0.5 ? 'var(--green)' : 'var(--red)'}">${Math.round(h.hits / h.done * 100)} %</b> <span class="muted">(${h.hits}/${h.done})</span>` : '<span class="muted">väntar</span>';
  const periodCmp = periods.length ? `<div class="card" id="track-periods" style="padding:0;margin-bottom:14px">
      <div class="card-title" style="padding:12px 14px 0">Perioder jämförda${trackFilter === 'alla' ? '' : ' · ' + escHtml(DECISION_SOURCES[trackFilter])}</div>
      <div class="table-wrap"><table class="pf-table">
        <thead><tr><th style="text-align:left">Period</th><th style="text-align:left">Tid</th><th style="text-align:right">Beslut</th><th style="text-align:right" title="Snittlig överavkastning mot index sedan beslutet, i AI:ns riktning">AI-alfa</th>
          ${TRACK_HORIZONS.map(([, , l]) => `<th style="text-align:right">${l}</th>`).join('')}</tr></thead>
        <tbody>${[...periods, null].map(p => {
          const [from, to] = periodWindow(periods, p), st = trackStats(bySrc(allRows.filter(r => inWindow([from, to], r.d))));
          const id = p ? p.id : 'current', on = (sel ? sel.id : 'current') === id;
          return `<tr onclick="setTrackPeriod('${escQuote(id)}')" style="cursor:pointer${on ? ';background:var(--surface2)' : ''}">
            <td style="font-weight:${on ? 600 : 400}">${p ? escHtml(p.label || 'Period') : 'Nuvarande'}</td>
            <td style="font-size:12px;color:var(--text2);white-space:nowrap">${p ? `${dShort(from)} – ${dShort(to)}` : `sedan ${dShort(from)}`}</td>
            <td style="text-align:right">${st.n}</td>
            <td style="text-align:right;color:${st.alpha == null ? 'var(--text3)' : st.alpha >= 0 ? 'var(--green)' : 'var(--red)'}">${pct(st.alpha)}</td>
            ${TRACK_HORIZONS.map(([k]) => `<td style="text-align:right">${st.directed ? hitTxt(st.h[k]) : '<span class="muted">–</span>'}</td>`).join('')}</tr>`;
        }).join('')}</tbody></table></div></div>` : '';

  if(!list.length) {
    body.innerHTML = cloudNote + periodNote + periodCmp + `<div class="info-msg">Inga beslut${trackFilter === 'alla' ? '' : ' för ' + DECISION_SOURCES[trackFilter]} ${sel ? 'i perioden' : periods.length ? 'i den nya perioden än' : 'loggade än'}. Kör <b>AI-triage</b> i Aktiescreenern, <b>Portföljgenomlysning</b> eller <b>Institutionell djupanalys</b> – rekommendationerna hamnar här automatiskt.</div>` + extras;
    renderCioTrack();
    return;
  }

  // Sammanfattning per källa: träffprocent per horisont + snittets "AI-alfa" (överavkastning i AI:ns riktning).
  const col = v => { v = r3(v); return v == null ? 'var(--text3)' : v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text2)'; };
  // Nästa utvärdering per horisont: tidigaste förfallodag bland väntande beslut (+ hur många som förfaller den dagen).
  const dayStart = t => { const x = new Date(t); x.setHours(0, 0, 0, 0); return x.getTime(); };
  const nextDue = (rs, k) => {
    const due = rs.map(r => r.o.h[k] && r.o.h[k].due).filter(Boolean);
    if(!due.length) return null;
    const first = dayStart(Math.min(...due));
    return { at: first, days: Math.round((first - dayStart(Date.now())) / 86400000), n: due.filter(t => dayStart(t) === first).length };
  };
  const whenTxt = nd => nd.days <= 0 ? 'i dag' : nd.days === 1 ? 'i morgon' : `om ${nd.days} dagar`;
  const dateTxt = nd => new Date(nd.at).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' });
  const summary = (label, rs) => {
    const st = trackStats(rs), alpha = st.alpha;
    // Bara neutrala råd (triagens Kandidat, Behåll, Avvakta): inget att räkna träffar på.
    if(!st.directed) return `<div class="kpi-card"><div class="kpi-label">${label} · ${rs.length} beslut</div>
      <div class="kpi-value" style="color:var(--text3)">–</div>
      <div class="kpi-sub muted">Neutrala råd räknas inte i träffprocenten.${rs.some(r => r.d.source === 'triage') ? ' Triagen mäts mot de bolag den valde bort, längre ner.' : ''}</div></div>`;
    const ownTxt = !st.h.own.n ? '' : `<div class="kpi-sub" title="Djupanalysens egen horisont (horisont i månader ur utlåtandet)">Egen horisont: ${st.h.own.done
      ? `<b style="color:${st.h.own.hits / st.h.own.done >= 0.5 ? 'var(--green)' : 'var(--red)'}">${Math.round(st.h.own.hits / st.h.own.done * 100)} %</b> <span class="muted">(${st.h.own.hits}/${st.h.own.done})</span>`
      : `<span class="muted">väntar (${st.h.own.n} beslut)</span>`}</div>`;
    const hits = TRACK_HORIZONS.map(([k, , lbl]) => {
      const { done, hits: n } = st.h[k];
      const nd = done ? null : nextDue(rs, k);
      return `<div class="kpi-sub">${lbl}: ${done ? `<b style="color:${n / done >= 0.5 ? 'var(--green)' : 'var(--red)'}">${Math.round(n / done * 100)} %</b> <span class="muted">(${n}/${done})</span>` : `<span class="muted">väntar${nd ? ' · ' + whenTxt(nd) : ''}</span>`}</div>`;
    }).join('');
    return `<div class="kpi-card"><div class="kpi-label">${label} · ${rs.length} beslut</div>
      <div class="kpi-value" style="color:${alpha == null ? 'var(--text)' : alpha >= 0 ? 'var(--green)' : 'var(--red)'}" title="Snittlig överavkastning mot index sedan beslutet, i AI:ns riktning (för Sälj räknas en sämre aktie som plus)">${pct(alpha)}</div>
      <div class="kpi-sub muted">AI-alfa sedan beslut</div>${hits}${ownTxt}</div>`;
  };
  const groups = trackFilter === 'alla'
    ? [summary('Alla', rows), ...Object.entries(DECISION_SOURCES).map(([k, l]) => { const rs = rows.filter(r => r.d.source === k); return rs.length ? summary(l, rs) : ''; })]
    : [summary(DECISION_SOURCES[trackFilter], rows)];

  const cell = v => `<td style="text-align:right;color:${col(v)}">${pct(v)}</td>`;
  const hcell = h => !h ? '<td></td>' : h.pending != null
    ? `<td style="text-align:right;color:var(--text3);font-size:11px">om ${h.pending} d</td>`
    // Färgen följer om AI:n hade rätt (✓/✗) – för Sälj är en aktie som gått sämre än index rätt.
    : `<td style="text-align:right;color:${h.excess == null ? 'var(--text3)' : h.hit != null ? (h.hit ? 'var(--green)' : 'var(--red)') : (h.excess >= 0 ? 'var(--green)' : 'var(--red)')}">${pct(h.excess)}${h.hit == null ? '' : h.hit ? ' ✓' : ' ✗'}</td>`;
  const actCol = a => DECISION_DIRECTION[a] > 0 ? 'var(--green)' : DECISION_DIRECTION[a] < 0 ? 'var(--red)' : 'var(--text2)';
  const table = rows.map(({ d, o, e }) => `<tr>
      <td style="white-space:nowrap">${new Date(d.created_at).toLocaleDateString('sv-SE')}</td>
      <td style="font-size:12px;color:var(--text2)">${escHtml(DECISION_SOURCES[d.source] || d.source)}</td>
      <td style="cursor:pointer" onclick="loadStock('${escQuote(d.ticker)}','${escQuote(d.name || d.ticker)}')" title="${escHtml(d.note || '')}">${escHtml(d.name || d.ticker)}<div style="font-size:10px;color:var(--text3);font-family:var(--mono)">${escHtml(d.ticker)}</div></td>
      <td style="font-weight:600;color:${actCol(d.action)}">${escHtml(d.action)}${e && d.action !== 'SÄLJ' ? `<div style="font-size:10px;font-weight:400;color:var(--text3)" title="Ingångsnivån ur djupanalysen">${e.reached ? `ingång ${fmtSekNum(e.entry, 2)} nådd ${dShort(e.reached)}` : `ingång ${fmtSekNum(e.entry, 2)} · nu ${pct(e.distance)} över`}</div>` : ''}</td>
      <td style="text-align:right" class="td-mono">${fmtSekNum(d.price, 2)}</td>
      ${cell(o.sinceStock)}
      <td style="text-align:right;color:var(--text2)" title="${escHtml(o.bench ? BENCH_LABELS[o.bench] || o.bench : 'Inget jämförelseindex')}">${pct(o.sinceBench)}</td>
      ${cell(o.sinceExcess)}
      ${TRACK_HORIZONS.map(([k]) => hcell(o.h[k])).join('')}
      ${!o.own ? '<td></td>' : o.own.pending != null
        ? `<td style="text-align:right;color:var(--text3);font-size:11px" title="Djupanalysens horisont: ${o.own.months} mån, nås ${dShort(o.own.due)}">${o.own.months} mån · om ${o.own.pending} d</td>`
        : hcell(o.own).replace('<td ', `<td title="Djupanalysens horisont: ${o.own.months} mån" `)}
      <td><span class="wl-remove" title="Ta bort" onclick="deleteDecision('${escQuote(d.id)}')" style="cursor:pointer;opacity:.6">×</span></td>
    </tr>`).join('');

  const dueParts = TRACK_HORIZONS.map(([k, , lbl], i) => {
    const nd = nextDue(rows, k); if(!nd) return '';
    const txt = `${lbl}: ${i === 0 ? `<b>${whenTxt(nd)}</b>` : whenTxt(nd)} <span class="muted">(${dateTxt(nd)}, ${nd.n} beslut)</span>`;
    return i === 0 ? txt : `<span style="color:var(--text2)">${txt}</span>`;
  }).filter(Boolean);
  const dueNote = dueParts.length
    ? `<div class="info-msg" id="track-next" style="margin-bottom:14px">⏳ Nästa utvärdering · ${dueParts.join(' · ')}</div>` : '';

  body.innerHTML = cloudNote + periodNote + dueNote + periodCmp + `<div class="kpi-grid" style="margin-bottom:14px">${groups.join('')}</div>
    <div class="card" style="padding:0"><div class="table-wrap"><table class="pf-table">
      <thead><tr><th style="text-align:left">Datum</th><th style="text-align:left">Källa</th><th style="text-align:left">Bolag</th><th style="text-align:left">Åtgärd</th>
        <th style="text-align:right">Kurs då</th><th style="text-align:right">Sedan dess</th><th style="text-align:right">Index</th><th style="text-align:right">Mot index</th>
        ${TRACK_HORIZONS.map(([, , l]) => `<th style="text-align:right">${l}</th>`).join('')}<th style="text-align:right" title="Djupanalysens egen horisont (horisont i månader ur utlåtandet)">Egen horisont</th><th></th></tr></thead>
      <tbody>${table}</tbody></table></div></div>
    <div style="font-size:11px;color:var(--text3);margin-top:10px;line-height:1.6">
      Utveckling i kronor, mot ett jämförelseindex i kronor, utan utdelningar. Aktier jämförs med sin börs (OMXS30, S&amp;P 500, Euro Stoxx 50 …), fonder med världsindex (MSCI ACWI) eller sin marknad, guld med guldpriset. Räntefonder har inget index.
      <b>Mot index</b> = aktiens utveckling minus indexets. <b>✓</b> = AI:n hade rätt riktning: Köp/Öka slog index, Sälj/Minska gick sämre än index.
      Behåll, Avvakta och triagens Kandidat räknas inte i träffprocenten. Kandidat är ett urval till djupanalysen, inte ett köpråd, och triagen mäts i stället mot de bolag den valde bort.
      <b>Egen horisont</b> = utfallet mot index när djupanalysens egen horisont har gått, för utlåtanden som har en. Håll muspekaren över ett bolag för AI:ns motivering.
    </div>`;
  body.insertAdjacentHTML('beforeend', extras);
  renderCioTrack();
  setUpdatedStamp('stamp-track');
}

// ── CIO-råden per tillgångsslag (motorns dagliga analyser, cio_analysis) ──
async function cioTrackDays() {
  if(!cloudEnabled || !sb) return [];
  const from = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10);
  const { data, error } = await sb.from('cio_analysis').select('date,allocation:snapshot->allocation,readings:snapshot->readings').gte('date', from).order('date', { ascending: true });
  if(error) return [];
  const rows = (data || []).filter(r => r.allocation), rate = r => r.readings && r.readings.se_tbill_3m_pct != null ? +r.readings.se_tbill_3m_pct : null;
  let rf = (rows.find(r => rate(r) != null) || {}).readings; rf = rf ? +rf.se_tbill_3m_pct : null; // dagar före första avläsningen får den första
  return rows.map(r => { if(rate(r) != null) rf = rate(r); return { date: r.date, allocation: r.allocation, rf }; });
}
// Långa räntor: Yahoo saknar ett svenskt obligationsindex, så rådet följs med den mest ägda långa räntefonden bland
// fondkandidaterna (js/funds.js), ur Avanzas fondgraf. Andelsvärdet är efter avgift. → serie (avanzaChartSeries) eller null.
async function cioLongRatesSeries(sinceMs) {
  try {
    const c = await loadFundCandidates(), f = c && c.list.find(x => x.asset_class === 'Långa räntor' && x.id);
    if(!f) return null;
    const days = (Date.now() - sinceMs) / 86400000;
    const period = days <= 25 ? 'one_month' : days <= 85 ? 'three_months' : days <= 175 ? 'six_months' : days <= 360 ? 'one_year' : days <= 1080 ? 'three_years' : 'five_years';
    const data = await avanzaGet('/_api/fund-guide/chart/' + f.id + '/' + period);
    return avanzaChartSeries(data && data.dataSerie, `${f.name} i kronor, efter avgift`);
  } catch(e) { console.warn('långa räntor:', e.message); return null; }
}
async function renderCioTrack() {
  const el = document.getElementById('track-cio');
  if(!el) return;
  try {
    const days = await cioTrackDays();
    if(!days.length || !document.getElementById('track-cio')) return;
    const since = Date.parse(days[0].date);
    const [hist, fx, longRates] = await Promise.all([trackSeries(['ACWI', 'GC=F'], since), trackFx(['USD'], since), cioLongRatesSeries(since)]);
    if(longRates) hist[CIO_LONG_RATES] = longRates;
    const rows = cioFollowUp(days, hist, fx);
    const pct = v => v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toFixed(1).replace('.', ',') + ' %';
    const cell = h => h.calls ? `<b style="color:${h.hits / h.calls >= 0.5 ? 'var(--green)' : 'var(--red)'}">${Math.round(h.hits / h.calls * 100)} %</b> <span class="muted">(${h.hits}/${h.calls}) · ${pct(h.alpha)}</span>`
      : `<span class="muted">${h.pending ? 'väntar' : '–'}</span>`;
    const stances = s => Object.entries(s).map(([k, n]) => `${k.toLowerCase()} ${n}`).join(', ') || '–';
    el.innerHTML = `<div class="card" style="padding:0;margin-top:14px"><div class="card-title" style="padding:12px 14px 0">CIO-råden per tillgångsslag · ${days.length} dagliga analyser sedan ${new Date(days[0].date).toLocaleDateString('sv-SE')}</div>
      <div class="table-wrap"><table class="pf-table"><thead><tr><th style="text-align:left">Råd</th><th style="text-align:left">Mäts med</th><th style="text-align:left">Dagar per råd</th>
        ${TRACK_HORIZONS.map(([, , l]) => `<th style="text-align:right">${l}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr><td>${escHtml(r.what)}</td><td style="font-size:12px;color:var(--text2)">${escHtml(r.proxy)}</td><td style="font-size:12px">${escHtml(stances(r.stances))}</td>
        ${TRACK_HORIZONS.map(([k]) => `<td style="text-align:right">${cell(r.h[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <div style="font-size:11px;color:var(--text3);padding:8px 14px 12px;line-height:1.6">Varje dags råd räknas för sig, så råd som gällt länge väger tyngre. Övervikt är rätt när tillgångsslaget gav mer än den svenska
        3-månadersräntan, undervikt när det gav mindre. Procenten efter träffarna är snittet över eller under räntan, i rådets riktning. Neutral räknas inte.
        Säkra dollarn: Ja är rätt när dollarn föll mot kronan, Nej när den steg. Långa räntor följs med den mest ägda långa räntefonden hos Avanza,
        eftersom det inte finns något svenskt obligationsindex att hämta.${longRates ? '' : ' Fonden gick inte att hämta just nu, så raden saknas.'}
        Korta räntor och likvider är själva måttstocken.</div></div>`;
  } catch(e) { console.warn('CIO-uppföljningen:', e.message); }
}

// ── Triagen mot de bolag den valde bort (bruttolistan sparas sist i triagen sedan 2026-12-08) ──
function triageTrackHtml() {
  return `<div class="card" id="track-triage" style="margin-top:14px"><div class="card-title">Triagen mot de bortvalda</div>
    <div id="track-triage-body" style="font-size:13px;color:var(--text2);line-height:1.6">Jämför triagens val med bolagen i bruttolistan som den valde bort, lika viktat och i kronor.
      Det hämtar kurser för upp till 150 bolag per triage, så det räknas bara när du ber om det.
      <button class="ghost-btn" style="margin-left:8px" onclick="runTriageTrack()">Räkna de fem senaste</button></div></div>`;
}
async function savedTriages(n) {
  const list = aiAnalyses.filter(a => /^AI-triage:/.test(a.title || ''));
  if(sb && currentUser) {
    try {
      const { data } = await sb.from('analyses').select('created_at,title,answer').like('title', 'AI-triage:%').order('created_at', { ascending: false }).limit(n * 2);
      (data || []).forEach(r => list.push({ ts: Date.parse(r.created_at), title: r.title, answer: r.answer }));
    } catch(e) {}
  }
  const seen = new Set();
  return list.sort((a, b) => b.ts - a.ts).map(a => {
    const t = parseSavedTriage(a), gross = parseTagJson(a.answer, 'gross_list'), key = a.title + '|' + Math.round(a.ts / 300000);
    if(!t || !Array.isArray(gross) || !gross.length || seen.has(key)) return null;
    seen.add(key);
    return { ts: a.ts, filters: t.filters, picks: t.picks.map(p => p.ticker), gross };
  }).filter(Boolean).slice(0, n);
}
async function runTriageTrack() {
  const el = document.getElementById('track-triage-body');
  if(!el) return;
  el.innerHTML = '<span class="spinner"></span> Hämtar triagerna och kurserna…';
  try {
    const list = await savedTriages(5);
    if(!list.length) { el.textContent = 'Ingen sparad triage har bruttolistan. Den sparas med triager körda från den 8 december 2026.'; return; }
    const since = Math.min(...list.map(t => t.ts)), hist = await trackSeries([...new Set(list.flatMap(t => t.gross))], since);
    const fx = await trackFx(Object.values(hist).map(s => s.ccy), since);
    const pct = v => v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v * 100).toFixed(1).replace('.', ',') + ' %';
    const col = v => v == null ? 'var(--text3)' : v >= 0 ? 'var(--green)' : 'var(--red)';
    const part = r => r.pending != null ? `<span class="muted">om ${r.pending} d</span>` : `<b style="color:${col(r.diff)}">${pct(r.diff)}</b>`;
    el.innerHTML = `<div class="table-wrap"><table class="pf-table"><thead><tr><th style="text-align:left">Triage</th><th style="text-align:left">Filter</th>
      <th style="text-align:right">Valda</th><th style="text-align:right">Bortvalda</th><th style="text-align:right">Skillnad</th>${TRACK_HORIZONS.map(([, , l]) => `<th style="text-align:right">${l}</th>`).join('')}</tr></thead>
      <tbody>${list.map(t => { const r = triageFollowUp(t, hist, fx); return `<tr><td style="white-space:nowrap">${new Date(t.ts).toLocaleDateString('sv-SE')}</td>
        <td style="font-size:12px;color:var(--text2)">${escHtml(t.filters || '–')}</td>
        <td style="text-align:right">${pct(r.since.picks)} <span class="muted">(${r.since.n[0]})</span></td><td style="text-align:right">${pct(r.since.skipped)} <span class="muted">(${r.since.n[1]})</span></td>
        <td style="text-align:right">${part(r.since)}</td>${TRACK_HORIZONS.map(([k]) => `<td style="text-align:right">${part(r.h[k])}</td>`).join('')}</tr>`; }).join('')}</tbody></table></div>
      <div style="font-size:11px;color:var(--text3);margin-top:6px">Snittet sedan triagen, i kronor och utan utdelningar. Skillnad = valda minus bortvalda: plus betyder att triagen valde bättre än resten av listan.</div>`;
  } catch(e) { el.textContent = 'Gick inte att räkna: ' + e.message; }
}
