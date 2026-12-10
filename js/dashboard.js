// conny-stocks · Översikt + CIO-analysen (knapp, dagens analys, guiden).
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.

// ══════════ DASHBOARD ══════════
function renderDashboard() {
  const dateEl = document.getElementById('dashboard-date');
  if(dateEl) dateEl.textContent = '· ' + new Date().toLocaleDateString('sv-SE', {day:'numeric', month:'long', year:'numeric'});
  const usaList = document.getElementById('top-usa-list');
  const nordicList = document.getElementById('top-nordic-list');
  const usa = stocks.filter(s=>s.r==='usa').sort((a,b)=>b.mcap-a.mcap).slice(0,7);
  const nordic = stocks.filter(s=>['se','no','dk'].includes(s.r)).sort((a,b)=>b.mcap-a.mcap).slice(0,7);
  usaList.innerHTML = usa.map(s=>`
    <div style="display:flex;justify-content:space-between;align-items:center;padding:7px 2px;border-bottom:1px solid var(--border);cursor:pointer" onclick="loadStock('${s.ticker}','${s.name}')" onmouseenter="this.style.background='rgba(255,255,255,0.02)'" onmouseleave="this.style.background=''">
      <div><div style="font-size:13px;font-weight:500">${s.name}</div><div style="font-size:10px;color:var(--text3);font-family:var(--mono)">${s.ticker}</div></div>
      <div style="text-align:right">
        <div style="font-size:12px;font-family:var(--mono)">${s.kurs}</div>
        <div style="font-size:11px;color:${s.ytd>=0?'var(--green)':'var(--red)'}">${s.ytd>=0?'+':''}${s.ytd.toFixed(1)}% ÅTD</div>
      </div>
    </div>`).join('');
  nordicList.innerHTML = nordic.map(s=>`
    <div style="display:flex;justify-content:space-between;align-items:center;padding:7px 2px;border-bottom:1px solid var(--border);cursor:pointer" onclick="loadStock('${s.ticker}','${s.name}')" onmouseenter="this.style.background='rgba(255,255,255,0.02)'" onmouseleave="this.style.background=''">
      <div><div style="font-size:13px;font-weight:500">${s.flag} ${s.name}</div><div style="font-size:10px;color:var(--text3);font-family:var(--mono)">${s.ticker}</div></div>
      <div style="text-align:right">
        <div style="font-size:12px;font-family:var(--mono)">${s.kurs}</div>
        <div style="font-size:11px;color:${s.ytd>=0?'var(--green)':'var(--red)'}">${s.ytd>=0?'+':''}${s.ytd.toFixed(1)}% ÅTD</div>
      </div>
    </div>`).join('');
  renderSectorChart();
  renderDashboardNews();
  renderCioCard(false);
}

// ══════════ CIO-ANALYS (Översikt) ══════════
// Taktisk tillgångsallokering. Prompt, underlag och uträkningar ligger i
// shared/cio.js (delas med motorn). Kortet visar motorns dagliga analys
// (cio_analysis); knappen kör en färsk med din nyckel och ersätter den i vyn.
let cioMode = 'daily';   // 'daily' = motorns analys visas · 'mine' = din körning (pågående eller klar)
let cioDailyAt = 0;      // senaste hämtningen – Översikt ritas om var 60:e sek, analysen bara var 10:e min
let cioRunId = 0;
let cioMine = null;      // din senaste egna körning { ts, answer } – visas som rad på kortet

// Utfällbar guide till AI-flödet (tratten CIO → portfölj → screener → enskilt bolag).
// Visas vid varje steg; `here` markerar steget man står på: 'cio' | 'pm' | 'screener' | 'deep'.
function aiGuideHtml(here) {
  const link = (s, txt) => `<span class="card-link" style="float:none;font-size:12px" onclick="showSection('${s}')">${txt}</span>`;
  const step = (key, n, title, where, what) => `
    <div style="display:flex;gap:10px;margin:8px 0${key === here ? ';color:var(--text)' : ''}">
      <div style="flex-shrink:0;width:20px;height:20px;border-radius:50%;background:${key === here ? 'var(--accent)' : 'var(--surface2)'};color:${key === here ? '#fff' : 'var(--text2)'};font-size:11px;font-weight:600;display:flex;align-items:center;justify-content:center">${n}</div>
      <div><b style="color:var(--text)">${title}</b> <span class="muted">· ${where}</span>${key === here ? ' <span style="color:var(--accent);font-weight:600">← du är här</span>' : ''}<br>${what}</div>
    </div>`;
  return `<details style="margin-top:12px" ontoggle="if(this.open)fillGuideCosts(this)">
    <summary style="cursor:pointer;color:var(--accent);font-size:12px;user-select:none">Så kör du AI-analyserna ▾</summary>
    <div style="font-size:12px;line-height:1.7;color:var(--text2);margin-top:10px;border-top:1px solid var(--border);padding-top:10px">
      <b style="color:var(--text)">Innan du börjar</b> (en gång):
      <div style="padding-left:12px">
        · Din Anthropic-nyckel i AI-panelen (✦ AI-analys) och krediter på kontot (<a href="${ANTHROPIC_BILLING_URL}" target="_blank" rel="noopener" style="color:var(--accent)">console.anthropic.com → Billing</a>).<br>
        · Logga in med Google – då sparas analyserna i molnet och kostnaden syns i ${link('aicost', 'AI-kostnader')}.<br>
        · En portfölj att genomlysa: klistra in dina innehav från Avanza i ${link('portfolio', 'Min portfölj')}, eller skapa en ${link('aifund', 'AI-fond')}.<br>
        · Din investerarprofil i ${link('portfolio', 'Min portfölj')}: horisont, normalläge, risk och minsta affär. Utan den får AI:n gissa vad som passar dig.
      </div>
      <div style="margin-top:10px"><b style="color:var(--text)">Flödet</b> – varje steg bygger på det förra:</div>
      ${step('cio', 1, '✦ Kör CIO-analys', link('dashboard', 'Översikt'),
        'Makrobilden: vilken regim vi är i, hur aktier, räntor, guld och kassa ska viktas, och vilka sektorer som ska över- respektive underviktas. Den vet vad förra analysen sa och skriver vad som har ändrats. Körs automatiskt varje morgon utom söndag (05:17 UTC) – finns en färsk redan kan du hoppa över knappen.')}
      ${step('pm', 2, '✦ Kör Portföljgenomlysning', `${link('portfolio', 'Min portfölj')} eller inne i en ${link('aifund', 'AI-fond')}`,
        'Ställer innehaven mot CIO-analysen, marknadsläget och din profil: vad som ska säljas, minskas, köpas och behållas, målnivå för kassan och vilka bolag portföljen behöver. Överst ligger en orderlista där appen har räknat ut antal, belopp, avgifter och vad som blir kvar i kassan. Fonderna räknas efter sitt innehåll. Räntor och guld väljs bland riktiga fonder och guldcertifikat hos Avanza. Raden <b>CIO-direktiv</b> visar vilken CIO-analys som styr och hur gammal den är. Importera innehaven på nytt om du har handlat sedan sist.')}
      ${step('screener', 3, '⚡ Applicera AI:ns filter i Screenern', 'knapparna under genomlysningen',
        `Öppnar ${link('screener', 'Aktiescreenern')} med sektorer, marknader och nyckeltalsfilter (P/E, EV/EBITDA, ROE, fritt kassaflöde) ifyllda. Det finns en knapp per filteruppsättning, med antalet bolag som matchar. Tryck sedan <b>✦ Kör AI-triage</b> och välj hur många bolag (3–15) AI:n högst ska vaska fram ur listan mot CIO-analysen. Håller färre måttet får du färre. Med krysset <b>Väg in</b> tar den hänsyn till vad du äger och vad genomlysningen sa att portföljen behöver.`)}
      ${step('deep', 4, '✦ Kör Institutionell Djupanalys', 'knappen på ett triage-kort (eller klicka på ett bolag i listan)',
        `Granskar kandidaten på djupet innan du agerar: vallgrav, kassaflöden, värdering mot 4–5 års historik, djävulens advokat och vad ett köp gör med din portfölj. Utlåtandet (Köp/Avvakta/Sälj) syns sedan på kortet och i listan. Vill du testa idén: <b>+ Modellportfölj</b> lägger aktien i en fiktiv ${link('model', 'modellportfölj')} som följs mot index.`)}
      ${step('final', 5, '✦ Väg ihop köp och sälj', link('portfolio', 'Min portfölj'),
        'Slutsteget före handel: väger genomlysningens åtgärder mot djupanalyserna från de senaste 45 dagarna och bestämmer vad som säljs för att köpa, hur stora köpen blir och vad som får vänta på ingångsnivån. Appen räknar orderlistan och stryker köp av bolag utan djupanalys med Köp, eller där kursen är över ingångsnivån. Kräver din profil.')}
      <div style="margin-top:10px;padding-top:8px;border-top:1px solid var(--border)">
        <b style="color:var(--text)">Bra att veta:</b> varje AI-steg tar en till flera minuter, längre ju högre tankenivå du valt.
        <span class="ai-guide-cost">Kostnaden beror på modell och tankenivå. Den visas efter varje körning och samlas i ${link('aicost', 'AI-kostnader')}.</span> Allt sparas i
        ${link('analyses', 'Sparade analyser')} – där finns ⚡-knappen även för äldre genomlysningar. Alla rekommendationer följs upp automatiskt mot index i ${link('track', 'AI:ns träffsäkerhet')}. Analyserna är beslutsunderlag, inte personlig finansiell rådgivning.
      </div>
    </div>
  </details>`;
}

// Sektion 1 (allokeringen) och 7 (Så gör du i Sverige) syns direkt, resten fälls ut på
// begäran. Äldre analyser utan sektion 7 visar bara sektion 1 överst.
function cioHtml(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  const heads = lines.map((l, i) => /^#{1,3}\s/.test(l.trim()) ? i : -1).filter(i => i >= 0);
  if(heads.length < 2) return `<div class="memo">${formatMemo(text)}</div>`;
  const sections = heads.map((h, k) => lines.slice(h, heads[k + 1]).join('\n'));
  const intro = lines.slice(0, heads[0]).join('\n');
  const se = sections.findIndex(s => /^#{1,3}\s*7[.)]?\s/.test(s.trim()) || /Så gör du i Sverige/i.test(s.split('\n')[0]));
  const top = intro + '\n' + sections[0] + (se > 0 ? '\n' + sections[se] : '');
  const rest = sections.filter((_, k) => k !== 0 && k !== se).join('\n');
  return `<div class="memo">${formatMemo(top)}</div>
    ${rest.trim() ? `<details class="cio-more"><summary>Visa hela analysen – centralbanker, riskbarometer, geopolitik, sektorer, svart svan ▾</summary>
    <div class="memo">${formatMemo(rest)}</div></details>` : ''}`;
}

// Råden i fast form överst på kortet: omdömet, i hur många av de senaste analyserna det har gällt, och vad
// som är nytt sedan förra analysen. '' för analyser från före 2026-12-09, som saknar dem.
function cioStripHtml(a, previous, held) {
  if(!a) return '';
  const was = new Map(cioChanges(previous && previous.allocation, a).map(c => [c.what, c.from]));
  const since = was.size ? new Date(previous.date).toLocaleDateString('sv-SE', { day: 'numeric', month: 'short' }) : '';
  const nice = v => /^[A-ZÅÄÖ]+$/.test(v) ? v[0] + v.slice(1).toLowerCase() : v;
  const note = (name, v) => was.has(name) ? `<span class="cio-new" title="Ändrat sedan ${escHtml(since)}">nytt, var ${escHtml(nice(was.get(name)).toLowerCase())}</span>`
    : held ? `${held.advice[name + ' ' + v]} av ${held.analyses} analyser` : '';
  const color = v => v === 'ÖVERVIKT' ? 'var(--green)' : v === 'UNDERVIKT' ? 'var(--red)' : 'var(--text)';
  const advice = cioAdvice(a), tiles = advice.filter(([k]) => !SECTOR_MAP[k]), gone = [...was].filter(([k]) => SECTOR_MAP[k] && !advice.some(([n]) => n === k));
  const sectors = v => advice.filter(([k, x]) => SECTOR_MAP[k] && x === v).map(([k]) => `<b>${escHtml(k)}</b> <span class="cio-note">${note(k, v)}</span>`).join(' · ') || 'ingen';
  return `<div class="cio-strip">${tiles.map(([k, v]) => `<div${k === 'Regim' ? ' style="grid-column:span 2"' : ''}><div class="cio-note">${escHtml(k)}</div><div style="font-weight:600;color:${color(v)}">${escHtml(nice(v))}</div><div class="cio-note">${note(k, v)}</div></div>`).join('')}</div>
    <div class="cio-sectors"><span style="color:var(--green)">Övervikt:</span> ${sectors('ÖVERVIKT')}<br><span style="color:var(--red)">Undervikt:</span> ${sectors('UNDERVIKT')}${gone.length
      ? `<br>Inte längre med: ${gone.map(([k, v]) => `<b>${escHtml(k)}</b> <span class="cio-new">var ${escHtml(v.toLowerCase())}</span>`).join(' · ')}` : ''}</div>`;
}

// Din senaste egna CIO-analys ur Sparade analyser (molnet om inloggad, annars lokalt) –
// den nyaste av de två, så att en körning som inte hunnit synka ändå syns.
async function latestMyCio() {
  const isCio = t => /^CIO-analys/.test(t || '');
  const local = aiAnalyses.find(a => isCio(a.title));
  let best = local ? { ts: local.ts, answer: local.answer } : null;
  if(sb && currentUser) {
    try {
      const { data } = await sb.from('analyses').select('created_at,answer').ilike('title', 'CIO-analys%').order('created_at', { ascending: false }).limit(1);
      const r = data && data[0];
      if(r && (!best || Date.parse(r.created_at) > best.ts)) best = { ts: Date.parse(r.created_at), answer: r.answer };
    } catch(e) {}
  }
  return best;
}
const cioStamp = ts => new Date(ts).toLocaleString('sv-SE', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' });
const cioMineLine = () => cioMine
  ? `<div style="margin-top:3px">Din senaste körning: <b style="color:var(--text2)">${escHtml(cioStamp(cioMine.ts))}</b> · <span class="card-link" style="float:none;margin-left:0" onclick="showCioMine()">visa</span></div>`
  : '';

// Det som inte gick att hämta till underlaget – ska synas utan att man fäller ut analysen.
const cioMissingLine = missing => Array.isArray(missing) && missing.length
  ? `<div class="cio-missing" style="margin-top:3px;color:var(--amber)">⚠ Saknat underlag: ${escHtml(missing.join(', '))}</div>` : '';

function showCioMine() {
  if(!cioMine) return;
  cioRunId++;
  cioMode = 'mine';
  document.getElementById('cio-sub').innerHTML = `Din körning · ${escHtml(cioStamp(cioMine.ts))} · <span class="card-link" style="float:none;margin-left:0" onclick="showCioDaily()">visa motorns dagliga</span>`;
  document.getElementById('cio-out').innerHTML = cioStripHtml(cioAllocation(cioMine.answer)) + cioHtml(cioMine.answer);
  const btn = document.getElementById('cio-btn'); btn.disabled = false; btn.textContent = '↻ Kör ny CIO-analys';
}

async function renderCioCard(force) {
  if(cioMode !== 'daily') return; // din egen körning ligger kvar tills du väljer motorns igen
  if(!force && cioDailyAt && Date.now() - cioDailyAt < 10 * 60 * 1000) return;
  const sub = document.getElementById('cio-sub'), out = document.getElementById('cio-out');
  if(!sub || !out) return;
  if(!cloudEnabled || !sb) { sub.textContent = 'Molnet är inte konfigurerat – kör analysen med knappen.'; return; }
  cioDailyAt = Date.now();
  try {
    const { data, error } = await sb.from('cio_analysis').select('date,analysis,model,missing:snapshot->missing_data,allocation:snapshot->allocation,previous:snapshot->previous').order('date', { ascending: false }).limit(1);
    if(error) throw new Error(error.message);
    const a = data && data[0];
    cioMine = await latestMyCio();
    const held = a && a.allocation ? cioHeldIn(a.allocation, (await cioCandidates()).history) : null;
    if(cioMode !== 'daily') return;
    if(!a) {
      sub.innerHTML = 'Ingen daglig analys ännu – motorn skriver en varje morgon utom söndag (05:17 UTC). Kör en själv med knappen.' + cioMineLine();
      out.innerHTML = '';
      return;
    }
    const modelShort = a.model ? ' · ' + aiModelName(a.model) : '';
    sub.innerHTML = `Motorns dagliga analys · ${escHtml(a.date + modelShort)}` + cioMissingLine(a.missing) + cioMineLine();
    out.innerHTML = cioStripHtml(a.allocation, a.previous, held) + cioHtml(a.analysis);
  } catch(e) {
    cioDailyAt = 0;
    sub.textContent = /cio_analysis/.test(e.message)
      ? 'Tabellen cio_analysis saknas – kör supabase-cio-analysis.sql i Supabase. Knappen fungerar ändå.'
      : 'Kunde inte läsa dagens analys: ' + e.message;
  }
}

function showCioDaily() {
  cioRunId++; // en pågående körning slutar skriva i vyn (men sparas ändå när den är klar)
  cioMode = 'daily';
  const btn = document.getElementById('cio-btn'); btn.disabled = false; btn.textContent = '✦ Kör CIO-analys';
  document.getElementById('cio-out').innerHTML = '';
  renderCioCard(true);
}

async function cioLoadMegatrends() {
  if(!cloudEnabled || !sb) return [];
  try {
    const { data } = await sb.from('megatrends').select('date,name,analysis').order('date', { ascending: false }).limit(30);
    return data && data.length ? data.filter(r => r.date === data[0].date) : [];
  } catch(e) { return []; }
}

// Samma nyhetsurval som motorn (recentSignals i engine/lib/store.js), så att knappen och den dagliga
// körningen ser samma nyheter. loadSignals tar i stället de 300 senaste raderna.
async function cioLoadNews() {
  if(!cloudEnabled || !sb) return [];
  try {
    const { data } = await sb.from('signals').select('summary,ticker,impact_score,source,sentiment,published_at').neq('source', 'demo')
      .gte('published_at', new Date(Date.now() - 5 * 86400000).toISOString()).order('impact_score', { ascending: false }).limit(400);
    return data || [];
  } catch(e) { return []; }
}

async function runCioNow() {
  const out = document.getElementById('cio-out'), sub = document.getElementById('cio-sub'), btn = document.getElementById('cio-btn');
  if(!getApiKey()) {
    out.innerHTML = '<div class="error-msg">Ingen API-nyckel. Klistra in din Anthropic-nyckel i AI-panelen (✦ AI-analys) först.</div>';
    return;
  }
  const id = ++cioRunId, live = () => id === cioRunId;
  cioMode = 'mine';
  const stamp = new Date().toLocaleString('sv-SE', { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' });
  sub.innerHTML = `Din körning · ${escHtml(stamp)} · <span class="card-link" style="float:none;margin-left:0" onclick="showCioDaily()">visa motorns dagliga</span>`;
  const doneBtn = label => { if(live()) { btn.disabled = false; btn.textContent = label; } };
  const status = txt => { if(live()) memoStatus(out, txt); };
  btn.disabled = true; btn.textContent = '✦ Analyserar…';

  status('Samlar underlag: räntor, inflation, valutor, råvaror, riskindikatorer, megatrender och nyhetsrubriker…');
  let ctx;
  try {
    const [market, megatrends, headlines, c] = await Promise.all([cioGatherMarketData({ base: '' }), cioLoadMegatrends(), cioLoadNews(), cioCandidates()]);
    // Förra analysen: den nyaste av motorns och din egen som har råden i fast form.
    const prev = newestCio(...[c.engine, c.own].filter(x => x && x.allocation));
    ctx = buildCioContext({ ...market, megatrends, headlines, previous: prev && { date: new Date(prev.ts).toLocaleDateString('sv-SE'), allocation: prev.allocation,
      ...(prev.readings ? { readings: prev.readings } : {}) } });
    if(live()) sub.innerHTML += cioMissingLine(ctx.missing_data);
  } catch(e) {
    if(live()) out.innerHTML = `<div class="error-msg">Kunde inte samla underlaget: ${escHtml(e.message)}</div>`;
    return doneBtn('↻ Försök igen');
  }
  status('CIO:n läser av regimen – modellen tänker innan den skriver, det kan ta en minut…');

  const pick = await aiPick('app-cio'); // modell + tankenivå: AI-kostnader → Modeller per analys
  const body = { ...pick.request(AI_LONG_OUTPUT), system: CIO_SYSTEM_PROMPT, messages: [{ role: 'user', content: cioUserMessage(ctx) }] };
  const result = await streamMemo('app-cio', body, { getOut: () => out, live, html: cioHtml });
  if(result.error) return doneBtn('↻ Försök igen');
  const { text, cost: costMeta } = result;
  const ts = Date.now();
  saveAnalysis({ ts, title: `CIO-analys · taktisk allokering (${ctx.as_of})`, model: pick.model, answer: text, cost: costMeta });
  cioMine = { ts, answer: text };
  renderCioPicks();
  if(live()) {
    out.innerHTML = cioStripHtml(cioAllocation(text), ctx.previous) + cioHtml(text) +
      (result.cut ? memoCutHtml('app-cio', body, 'Den kapade analysen sparas, men används inte som direktiv i genomlysningen och triagen.') : '') +
      `<div class="deep-meta">Sparad i Sparade analyser · ${escHtml(costMeta)}${currentUser ? '' : ' · logga in för att kostnaden ska synas i AI-kostnader'}</div>`;
  }
  doneBtn('↻ Kör ny CIO-analys');
}

function renderSectorChart() {
  const sectorData = {};
  stocks.forEach(s => {
    if(!sectorData[s.sektor]) sectorData[s.sektor] = [];
    sectorData[s.sektor].push(s.ytd);
  });
  const labels = Object.keys(sectorData);
  const avgs = labels.map(l => { const arr=sectorData[l]; return +(arr.reduce((a,b)=>a+b,0)/arr.length).toFixed(1); });
  const colors = labels.map(l => (sectorColors[l]||['rgba(100,100,100,0.2)','#666'])[1]);
  const ctx = document.getElementById('sectorChart').getContext('2d');
  if(sectorChartInstance) sectorChartInstance.destroy(); // undvik "Canvas already in use" när översikten ritas om var 60:e sek
  sectorChartInstance = new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets: [{ data: avgs, backgroundColor: colors.map(c=>c+'44'), borderColor: colors, borderWidth: 1.5, borderRadius: 4 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
      scales: { x: { grid: { color: 'rgba(255,255,255,0.04)' }, ticks: { color: '#8b91a8', font: { size: 11 } } },
        y: { grid: { color: 'rgba(255,255,255,0.04)' }, ticks: { color: '#8b91a8', font: { size: 11 }, callback: v=>v+'%' } } } }
  });
}
