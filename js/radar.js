// conny-stocks · Rapportradarn.
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.
//
// Poängen räknas av motorn (engine/lib/radar.js) och träffsäkerheten av shared/radar.js.

let radarTab = 'next';    // 'next' = kommande rapporter, 'done' = så gick det
let radarSort = 'date';   // 'date' eller 'score'
let radarNext = [], radarDone = null, radarAsOf = null;

const RADAR_SIGNALS = [['s_turnaround', 'Vändningsläge'], ['s_estimates', 'Prognoser'], ['s_insider', 'Insynsköp'], ['s_short', 'Blankning']];
const radarNum = (v, d = 1) => Number(v).toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d }).replace('-', '−');
const radarSigned = (v, d = 1) => { const t = radarNum(v, d); return Number(v) > 0 && /[1-9]/.test(t) ? '+' + t : /[1-9]/.test(t) ? t : t.replace('−', ''); };
const radarMkr = v => { const m = v / 1e6, a = Math.abs(m); return radarNum(m, a && a < 10 ? 1 : 0) + ' mkr'; };
const radarToday = () => new Date().toLocaleDateString('sv-SE');
const radarShift = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const radarDate = (day, o) => new Date(day + 'T12:00:00').toLocaleDateString('sv-SE', o);
const radarWarn = html => `<div class="info-msg" style="background:rgba(245,158,11,0.08);border-color:rgba(245,158,11,0.25)">${html}</div>`;

// Supabase ger högst 1 000 rader per svar, därför sidvis. build(q) lägger till filter och en entydig sortering.
async function radarRead(cols, build) {
  const out = [];
  for(;;) {
    const { data, error } = await build(sb.from('report_radar').select(cols)).range(out.length, out.length + 999);
    if(error) throw new Error(error.message);
    out.push(...(data || []));
    if(!data || data.length < 1000) return out;
  }
}

// Motorns senaste omgång, plus bolagen som rapporterar i dag: de får ingen ny poäng på rapportdagen.
async function loadRadarNext() {
  const cols = 'ticker,name,as_of,report_date,estimate,market_cap,score,s_turnaround,s_estimates,s_insider,s_short,raw';
  const today = radarToday();
  const { data, error } = await sb.from('report_radar').select('as_of').order('as_of', { ascending: false }).limit(1);
  if(error) throw new Error(error.message);
  radarAsOf = data && data[0] ? data[0].as_of : null;
  if(!radarAsOf) return [];
  const [latest, now] = await Promise.all([
    radarRead(cols, q => q.eq('as_of', radarAsOf).gte('report_date', today).order('ticker')),
    radarRead(cols, q => q.eq('report_date', today).gte('as_of', radarShift(radarAsOf, -4)).lt('as_of', radarAsOf).order('as_of', { ascending: false }).order('ticker'))
  ]);
  const byTicker = new Map();
  for(const r of [...latest, ...now]) if(!byTicker.has(r.ticker)) byTicker.set(r.ticker, r);
  return radarOnePer([...byTicker.values()], radarCompany);
}

const loadRadarDone = () => radarRead('ticker,name,report_date,estimate,score,version,lei:raw->>lei,ret_day,ret_day_ix,ret_20d_ix,ret_60d_ix',
  q => q.not('locked_at', 'is', null).order('report_date', { ascending: false }).order('ticker'));

async function renderRadar() {
  const el = document.getElementById('radar-body'); if(!el) return;
  if(!cloudEnabled || !sb) { el.innerHTML = radarWarn('Rapportradarn läses från Supabase, som inte går att nå just nu.'); return; }
  el.innerHTML = '<div class="info-msg">Hämtar rapportradarn…</div>';
  try {
    [radarNext, radarDone] = await Promise.all([loadRadarNext(), loadRadarDone().then(radarHitRate)]);
    setUpdatedStamp('stamp-radar');
    renderRadarBody();
  } catch(e) {
    const missing = /report_radar/.test(e.message) && /(find|exist)/.test(e.message);
    el.innerHTML = radarWarn(missing ? 'Tabellen <b>report_radar</b> saknas i Supabase. Kör <b>supabase-report-radar.sql</b> i Supabase → SQL Editor.' : 'Kunde inte hämta rapportradarn: ' + escHtml(e.message));
  }
}

function renderRadarBody() {
  document.querySelectorAll('#section-radar .filter-chip').forEach(c => c.classList.toggle('on', c.dataset.v === radarTab || c.dataset.v === radarSort));
  document.getElementById('radar-filters').style.display = radarTab === 'next' ? 'flex' : 'none';
  document.getElementById('radar-body').innerHTML = radarTab === 'next' ? radarNextHtml() : radarDoneHtml(radarDone);
}
function setRadarTab(t) { radarTab = t; if(radarDone) renderRadarBody(); }
function setRadarSort(s) { radarSort = s; if(radarDone) renderRadarBody(); }

// ── Kommande rapporter ──

// Så många av poängens 100 som signalen drog upp eller ner från 50. null = signalen saknas.
function radarPull(row, id) {
  const n = RADAR_SIGNALS.filter(([k]) => row[k] != null).length;
  return row[id] == null ? null : (row[id] - 12.5) * 4 / n;
}

// Vad som ligger bakom signalen, i klartext.
function radarWhy(row, id) {
  const raw = row.raw || {}, missing = raw.missing || [];
  const source = { s_turnaround: 'result', s_estimates: 'estimates', s_insider: 'insider', s_short: 'short' }[id];
  if(missing.includes(source)) return 'Källan gick inte att nå när poängen räknades.';
  if(id === 's_turnaround') {
    if(!raw.result) return 'Åtta kvartal i rad med resultat finns inte för bolaget.';
    if(row[id] == null) return 'Det senaste kända kvartalet är för gammalt för att jämföra med.';
    const q = raw.result.quarters, kind = raw.result.kind === 'ebitda' ? 'EBITDA' : 'Nettoresultat';
    const pull = d => d > 0 ? ' (drar upp)' : d < 0 ? ' (drar ner)' : '';
    return `${kind} senaste kvartalet: ${radarMkr(q[0])}, mot ${radarMkr(q[4])} i fjol${pull(q[0] - q[4])}. Kvartalet som rapporten jämförs med: ${radarMkr(q[3])}, mot ${radarMkr(q[7])} året innan${pull(q[7] - q[3])}.`;
  }
  if(id === 's_estimates') {
    const c = radarEstimateChange(raw.estimates, row.report_date);
    if(c == null) return 'Inga vinstprognoser från analytiker att jämföra med.';
    return Math.abs(c) < 0.0005 ? 'Analytikernas vinstprognoser är oförändrade på 90 dagar.' : `Analytikernas vinstprognoser har ${c > 0 ? 'höjts' : 'sänkts'} med ${radarNum(Math.abs(c) * 100)} % på 90 dagar.`;
  }
  if(id === 's_insider') {
    const i = raw.insider;
    if(!i || row[id] == null) return 'Börsvärdet saknas, så affärerna går inte att väga.';
    const buy = i.buy_sek - i.buy_off_sek, sell = i.sell_sek - i.sell_off_sek, off = i.buy_off_sek + i.sell_off_sek;
    return (buy || sell ? `Personer med insyn har köpt för ${radarMkr(buy)} och sålt för ${radarMkr(sell)} på 90 dagar.` : 'Inga köp eller sälj över börsen av personer med insyn på 90 dagar.')
      + (off ? ` Affärer utanför börsen för ${radarMkr(off)} räknas inte.` : '');
  }
  const s = raw.short;
  if(!s) return 'Uppgift saknas.';
  if(!s.now && !s.d60) return 'Inga stora blankningspositioner nu eller för 60 dagar sedan.';
  return s.now === s.d60 ? `Stora blankningspositioner är oförändrat ${radarNum(s.now)} % av aktierna sedan 60 dagar.`
    : `Stora blankningspositioner har ${s.now < s.d60 ? 'minskat' : 'ökat'} från ${radarNum(s.d60)} % till ${radarNum(s.now)} % av aktierna på 60 dagar.`;
}

function radarRowHtml(r, mine) {
  const pulls = RADAR_SIGNALS.map(([id, label]) => ({ id, label, p: radarPull(r, id) }));
  const color = p => p == null || Math.abs(p) < 0.5 ? 'var(--text3)' : p > 0 ? 'var(--green)' : 'var(--red)';
  const chips = pulls.filter(x => x.p != null && Math.abs(x.p) >= 0.5).sort((a, b) => Math.abs(b.p) - Math.abs(a.p))
    .map(x => `<span style="color:${color(x.p)};white-space:nowrap">${x.p > 0 ? '▲' : '▼'} ${x.label} ${radarSigned(x.p, 0)}</span>`).join('');
  const why = pulls.map(x => `<div style="display:grid;grid-template-columns:110px 44px 1fr;gap:8px;padding:4px 0">
      <span style="color:var(--text2)">${x.label}</span><span style="font-family:var(--mono);color:${color(x.p)}">${x.p == null ? '–' : radarSigned(x.p, 0)}</span><span>${escHtml(radarWhy(r, x.id))}</span></div>`).join('');
  return `<details class="radar-row">
    <summary>
      <div style="flex:1;min-width:160px"><div style="font-weight:500">${mine.has(r.ticker.toUpperCase()) ? '<span title="Finns i din bevakning eller portfölj" style="color:var(--accent)">★ </span>' : ''}${escHtml(r.name || r.ticker)}</div>
        <div style="font-size:10px;color:var(--text3);font-family:var(--mono)">${escHtml(r.ticker)}${radarSort === 'score' ? ' · ' + radarDate(r.report_date, { day: 'numeric', month: 'short' }) : ''}${r.estimate ? ' · preliminärt datum' : ''}</div></div>
      <div class="radar-chips">${chips || `<span style="color:var(--text3)">${r.score == null ? 'För lite underlag' : 'Inget som sticker ut'}</span>`}</div>
      <div style="width:44px;text-align:right;font-size:18px;font-weight:600;font-family:var(--mono)">${r.score == null ? '–' : Math.round(r.score)}</div>
    </summary>
    <div style="padding:4px 10px 12px;font-size:12px;line-height:1.55">${why}
      <button class="ghost-btn" style="margin-top:8px" onclick="loadStock('${escHtml(escQuote(r.ticker))}','${escHtml(escQuote(r.name || r.ticker))}')">Öppna aktien</button></div>
  </details>`;
}

function radarNextHtml() {
  if(!radarNext.length) return `<div class="info-msg">Inga svenska bolag rapporterar de närmaste 14 dagarna. Bolagen dyker upp här två veckor före sin rapport${radarAsOf ? '' : ', och de första väntas kring den 30 december'}.</div>`;
  const q = document.getElementById('radar-search').value.trim().toLowerCase(), mineOnly = document.getElementById('radar-mine').checked;
  const mine = new Set(ownEarnTickers().map(o => o.ticker.toUpperCase()));
  const rows = radarNext.filter(r => (!q || r.ticker.toLowerCase().includes(q) || (r.name || '').toLowerCase().includes(q)) && (!mineOnly || mine.has(r.ticker.toUpperCase())));
  const byScore = (a, b) => (b.score ?? -1) - (a.score ?? -1) || a.ticker.localeCompare(b.ticker);
  rows.sort(radarSort === 'score' ? byScore : (a, b) => a.report_date.localeCompare(b.report_date) || byScore(a, b));
  const old = radarDays(radarAsOf, radarToday()) > 1 ? radarWarn(`Poängen är från ${radarDate(radarAsOf, { day: 'numeric', month: 'long' })}. Motorn har inte räknat om den sedan dess.`) : '';
  if(!rows.length) return old + '<div class="info-msg">Inget bolag matchar filtren.</div>';
  let html = old, last = '';
  for(const r of rows) {
    if(radarSort === 'date' && r.report_date !== last) {
      last = r.report_date;
      html += `<div style="font-weight:600;margin:16px 0 6px" class="radar-day">${radarDate(last, { weekday: 'long', day: 'numeric', month: 'long' })}</div>`;
    }
    html += radarRowHtml(r, mine);
  }
  return html + `<div style="font-size:11px;color:var(--text3);margin-top:12px">${rows.length} bolag · poäng från ${radarDate(radarAsOf, { day: 'numeric', month: 'long' })} · tryck på ett bolag för att se vad som ligger bakom</div>`;
}

// ── Så gick det ──

const radarShare = (k, n) => n ? `${radarNum(k / n * 100, 0)} % <span class="muted">(${k} av ${n})</span>` : '–';
const radarPp = s => s.n ? `${radarSigned(s.mean)} <span class="muted">(${s.n} st)</span>` : '<span class="muted">väntar</span>';

function radarStatsTable(title, { top, all }) {
  const line = (label, a, b, goal) => `<tr><td>${label}</td><td>${a}</td><td>${b}</td><td class="muted">${goal}</td></tr>`;
  return `<div class="card" style="padding:0;margin-bottom:14px"><div class="card-title" style="padding:14px 16px 6px">${title}</div><div class="table-wrap"><table class="radar-stats">
    <thead><tr><th>Mot index</th><th>Högst poäng (femtedel)</th><th>Alla bolag</th><th>Krav för femtedelen</th></tr></thead><tbody>
    ${line(`Steg minst ${RADAR_BIG} procentenheter mer på rapportdagen`, `<b>${radarShare(top.up, top.n)}</b>`, radarShare(all.up, all.n), `minst ${RADAR_GOAL_PCT} %`)}
    ${line(`Föll minst ${RADAR_BIG} procentenheter mer på rapportdagen`, radarShare(top.down, top.n), radarShare(all.down, all.n), 'inte lika stor ökning som lyften')}
    ${line('Snitt rapportdagen, procentenheter', radarPp(top.day), radarPp(all.day), '')}
    ${line('Snitt 20 handelsdagar efteråt', radarPp(top.d20), radarPp(all.d20), 'över 0')}
    ${line('Snitt 60 handelsdagar efteråt', radarPp(top.d60), radarPp(all.d60), '')}
  </tbody></table></div></div>`;
}

const radarSeasonName = id => { const [y, q] = id.split('-'); return `${['Januari–mars', 'April–juni', 'Juli–september', 'Oktober–december'][q - 1]} ${y}`; };

function radarDoneHtml({ rows, seasons, all, skipped }) {
  const left = [[skipped.waiting, 'väntar på kurs'], [skipped.estimate, 'hade uppskattat rapportdatum'], [skipped.noScore, 'hade för lite underlag för en poäng']].filter(([n]) => n).map(([n, t]) => `${n} ${t}`).join(', ');
  const note = left ? `<div style="font-size:11px;color:var(--text3);margin:0 0 14px">Räknas inte: ${left}.</div>` : '';
  const rule = `<div class="info-msg">Radarn är godkänd om femtedelen med högst poäng klarar kraven över två rapportsäsonger. Normalt stiger ${radarNum(RADAR_BASE_PCT)} % av bolagen minst ${RADAR_BIG} procentenheter mer än index på rapportdagen (326 bolag hösten 2026).</div>`;
  if(!rows.length) return rule + '<div class="info-msg">Inget utfall än. De första kommer dagen efter att de första bolagen med poäng har rapporterat, i slutet av januari.</div>' + note;
  const tables = (all.seasons > 1 ? radarStatsTable(`Alla säsonger · ${all.n} rapporter`, all) : '')
    + seasons.map(s => s.enough ? radarStatsTable(`${radarSeasonName(s.id)} · ${s.n} rapporter`, s)
      : `<div class="info-msg">${radarSeasonName(s.id)}: ${s.n} ${s.n === 1 ? 'rapport' : 'rapporter'} hittills. Träffsäkerheten visas från ${RADAR_MIN_SEASON}.</div>`).join('');
  const cell = v => v == null ? '<td class="muted">–</td>' : `<td style="font-family:var(--mono);color:${v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--text2)'}">${radarSigned(v)}</td>`;
  const MAX = 200;
  const list = rows.slice(0, MAX).map(r => `<tr onclick="loadStock('${escHtml(escQuote(r.ticker))}','${escHtml(escQuote(r.name || r.ticker))}')" style="cursor:pointer">
      <td style="white-space:nowrap">${radarDate(r.report_date, { day: 'numeric', month: 'short' })}</td><td>${escHtml(r.name || r.ticker)}</td>
      <td style="font-family:var(--mono)">${Math.round(r.score)}${r.top ? ' <span title="Bland femtedelen med högst poäng" style="color:var(--accent)">●</span>' : ''}</td>${cell(r.ret_day_ix)}${cell(r.ret_20d_ix)}${cell(r.ret_60d_ix)}</tr>`).join('');
  return rule + tables + note + `<div class="card" style="padding:0"><div class="card-title" style="padding:14px 16px 6px">Rapport för rapport</div><div class="table-wrap"><table>
    <thead><tr><th>Rapport</th><th>Bolag</th><th>Poäng</th><th>Rapportdagen</th><th>20 dagar</th><th>60 dagar</th></tr></thead><tbody>${list}</tbody></table></div>
    <div style="font-size:11px;color:var(--text3);padding:10px 16px 14px">Procentenheter mot index (OMXSPI), utan utdelningar. 20 och 60 handelsdagar räknas från rapportdagens stängning. ● = bland femtedelen med högst poäng.${rows.length > MAX ? ` De ${MAX} senaste av ${rows.length} visas.` : ''}</div></div>`;
}
