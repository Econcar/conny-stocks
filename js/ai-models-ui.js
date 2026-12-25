// conny-stocks · Modell och tankenivå (effort) per analys – AI-kostnader → Modeller per analys.
// Katalogen (modeller, priser, analyser, rekommendationer) ligger i shared/ai-models.js och delas
// med motorn. Valen sparas i engine_settings (kolumnerna model/effort, supabase-engine-settings.sql)
// så att motorn läser dem, och alltid även lokalt – appens egna analyser fungerar då utan
// inloggning och innan SQL:en körts.

const AI_CHOICE_LS = 'ai_model_choices';
// { choices, cloudChoices, localOnly, pushError, cloudCols, tableExists, error, uid, at }
//   choices      = det som gäller i appen · cloudChoices = det motorn kör (molnet, annars standard)
//   localOnly    = analyser vars val bara finns i den här webbläsaren (når inte motorn)
let aiChoiceCache = null;
let aiChoiceLoading = null; // pågående laddning – parallella anrop delar den (ingen dubbel uppladdning)

function aiChoicesLocal(){ try { return JSON.parse(localStorage.getItem(AI_CHOICE_LS)) || {}; } catch(e){ return {}; } }
function aiChoicesLocalSave(map){ try { localStorage.setItem(AI_CHOICE_LS, JSON.stringify(map)); } catch(e){} }

// Läser molnets val och stämmer av dem mot webbläsarens (aiChoicesReconcile i shared/ai-models.js).
// Inloggad och med kolumnerna på plats skickas val som bara finns lokalt upp – annars skulle
// motorn köra standardmodellen medan appen visar ditt val.
async function aiChoicesFetch(uid){
  let rows = null, error = null;
  if(cloudEnabled && sb){
    try {
      const r = await sb.from('engine_settings').select('*');
      if(r.error) error = r.error.message; else rows = r.data || [];
    } catch(e){ error = e.message; }
  }
  const cloudCols = !!(rows && rows.some(r => 'model' in r));
  const rec = aiChoicesReconcile(aiChoicesLocal(), cloudCols ? rows : []);
  const pushed = [];
  let pushError = null;
  if(rec.push.length && cloudCols && uid && sb){
    for(const p of rec.push){
      try {
        const at = new Date().toISOString();
        const r = await sb.from('engine_settings').upsert({ id: p.id, model: p.model, effort: p.effort, updated_at: at });
        if(r.error){ pushError = r.error.message; break; }
        pushed.push(p.id);
        rec.local[p.id] = { model: p.model, effort: p.effort, at };
      } catch(e){ pushError = e.message; break; }
    }
    const motor = pushed.filter(id => aiAnalysis(id).where === 'motor').length;
    if(pushed.length) showToast(`${pushed.length} modellval fanns bara i den här webbläsaren och är nu sparade i molnet` +
      (motor ? ' – motorn använder dem från nästa körning.' : '.'));
  }
  aiChoicesLocalSave(rec.local);
  // Det motorn faktiskt kör: molnets val (plus det som just skickats upp), annars standardmodellen.
  const cloudNow = cloudCols ? rows.filter(r => (r.model || r.effort) && !pushed.includes(r.id)) : [];
  const cloudChoices = aiChoicesMerge([...cloudNow, ...rec.push.filter(p => pushed.includes(p.id))]);
  return { choices: aiChoicesMerge(rec.rows), cloudChoices, localOnly: rec.push.map(p => p.id).filter(id => !pushed.includes(id)),
    pushError, cloudCols, tableExists: rows != null, error, uid, at: Date.now() };
}

async function aiChoicesLoad(force){
  const uid = currentUser ? currentUser.id : null; // in-/utloggning → läs om (och skicka upp lokala val)
  if(!force && aiChoiceCache && aiChoiceCache.uid === uid && Date.now() - aiChoiceCache.at < 5 * 60000) return aiChoiceCache;
  if(aiChoiceLoading){
    if(!force) return aiChoiceLoading;
    try { await aiChoiceLoading; } catch(e){} // en tvingad omläsning väntar ut den pågående och läser sedan färskt
  }
  const p = aiChoiceLoading = aiChoicesFetch(uid);
  try { aiChoiceCache = await p; } finally { if(aiChoiceLoading === p) aiChoiceLoading = null; }
  return aiChoiceCache;
}

// Modellen + tankenivån för en analys. request(maxTokens) → fält till request-bodyn
// (model, max_tokens med luft för tänkandet, output_config/thinking efter modellens stöd).
async function aiPick(id){
  const a = aiAnalysis(id);
  let c = null;
  try { c = (await aiChoicesLoad()).choices[id]; } catch(e){}
  const model = (c && c.model) || a.model;
  const effort = c ? c.effort : a.effort;
  return { model, effort,
    request: base => ({ model, max_tokens: aiMaxTokens(model, base, effort), ...aiRequestOptions(model, effort) }) };
}

async function setAiModelChoice(id, patch){
  const cache = await aiChoicesLoad();
  const cur = cache.choices[id];
  const model = patch.model || cur.model;
  let effort = patch.effort !== undefined ? (patch.effort || null) : cur.effort;
  if(effort && !aiEffortOptions(model).includes(effort)) effort = null; // nya modellen stöder inte nivån
  // Tidsstämpeln avgör vilket val som gäller om webbläsaren och molnet skiljer sig (aiChoicesReconcile).
  const local = aiChoicesLocal(); local[id] = { model, effort, at: new Date().toISOString() }; aiChoicesLocalSave(local);
  const a = aiAnalysis(id);
  if(currentUser && sb && cache.cloudCols){
    const { error } = await sb.from('engine_settings').upsert({ id, model, effort, updated_at: new Date().toISOString() });
    if(error) showToast('Kunde inte spara i molnet: ' + error.message);
  } else if(a.where === 'motor'){
    showToast('Sparat i den här webbläsaren – motorn ser valet först när det sparas i molnet (se rutan ovanför tabellen).');
  }
  await aiChoicesLoad(true);
  await renderAiModels();
}

async function applyAiModelRecs(){
  for(const a of AI_ANALYSES) await setAiModelChoice(a.id, { model: a.rec.model, effort: a.rec.effort });
  showToast('Rekommenderade modeller valda.');
}
async function resetAiModelChoices(){
  for(const a of AI_ANALYSES) await setAiModelChoice(a.id, { model: a.model, effort: a.effort || '' });
  showToast('Standardmodellerna återställda.');
}

const aiStars = n => '★'.repeat(n) + '<span style="opacity:0.25">' + '★'.repeat(5 - n) + '</span>';
const aiEffortText = (model, effort) => {
  const m = aiModel(model);
  if(!m || !m.efforts.length) return 'tänker inte';
  return AI_EFFORT_LABELS[effort || m.defaultEffort] + (effort ? '' : ' (standard)');
};

// Vad som hände när ett svar nådde längdgränsen, och vad man gör åt det. Att bara köra igen kostar
// lika mycket och kapas troligen på samma ställe. body = anropet (modell, max_tokens, tankenivå).
function aiCutText(id, body){
  const effort = (body.output_config && body.output_config.effort) || null;
  return `Svaret kapades vid längdgränsen (${fmtSekNum(body.max_tokens, 0)} tokens, tänkandet inräknat). ` +
    `Välj ${aiEffortOptions(body.model).length ? 'en lägre tankenivå' : 'en annan modell'} för ${aiAnalysis(id).label} under ` +
    `AI-kostnader → Modeller per analys innan du kör igen (nu ${aiModelName(body.model)}, ${aiEffortText(body.model, effort).toLowerCase()}).`;
}

// Snittkostnad per körning (motorn: per dag, appen: per anrop) ur kostnadsloggen,
// omräknad till vald modell. null = inga körningar i perioden. log = rader ur ai_usage
// (utelämnas på AI-kostnader: då gäller raderna i vald period).
function aiRunCostEstimate(a, model, log){
  const rows = (log || (typeof aiCostLastRows !== 'undefined' && aiCostLastRows) || []).filter(r => r.context === a.ctx);
  if(!rows.length) return null;
  const groups = {};
  rows.forEach((r, i) => { const k = a.where === 'motor' ? String(r.created_at).slice(0, 10) : i; (groups[k] = groups[k] || []).push(r); });
  const runs = Object.values(groups);
  // Per rad (Haiku 5.5:s pris beror på promptens längd), sedan snitt per körning. Byte mellan
  // gammal och ny tokenizer (4.7+ räknar ~30 % fler tokens för samma text) räknas om.
  const to = aiModel(model);
  const perRun = rows.reduce((s, r) => {
    const from = aiModel(r.model);
    const k = from && to ? (to.newTokenizer ? 1.3 : 1) / (from.newTokenizer ? 1.3 : 1) : 1;
    return s + aiCostUsd(model, { input_tokens: (r.input_tokens || 0) * k, output_tokens: (r.output_tokens || 0) * k,
      cache_read_input_tokens: (r.cache_read_tokens || 0) * k, cache_creation_input_tokens: (r.cache_create_tokens || 0) * k,
      server_tool_use: { web_search_requests: r.web_searches || 0 } });
  }, 0) / runs.length;
  const actual = rows.reduce((s, r) => s + (+r.cost_usd || 0), 0) / runs.length;
  return { usd: perRun, actual, runs: runs.length };
}

// Guiden "Så kör du AI-analyserna" (dashboard.js): vad stegen brukar kosta dig. Snittet av dina
// senaste körningar per analys, omräknat till modellen som är vald nu. Hämtas när guiden fälls ut.
// Kostnadsloggen kräver inloggning – annars, och innan första körningen, står standardtexten kvar.
async function fillGuideCosts(guide){
  const out = guide.querySelector('.ai-guide-cost');
  if(!out || !cloudEnabled || !sb || !currentUser) return;
  try {
    const steps = ['app-cio', 'app-portfolio', 'app-screener', 'app-deep', 'app-final'].map(aiAnalysis);
    const { choices } = await aiChoicesLoad();
    const costs = await Promise.all(steps.map(async a => {
      const { data } = await sb.from('ai_usage').select('created_at,context,model,input_tokens,output_tokens,cache_read_tokens,cache_create_tokens,web_searches,cost_usd')
        .eq('context', a.ctx).order('created_at', { ascending: false }).limit(10);
      const est = aiRunCostEstimate(a, choices[a.id].model, data || []);
      return est && `${a.label} ${aiUsd(est.usd)}`;
    }));
    const known = costs.filter(Boolean);
    if(known.length) out.textContent = `Dina senaste körningar kostade i snitt: ${known.join(', ')} (omräknat till modellerna du valt nu).`;
  } catch(e){ /* standardtexten står kvar */ }
}

// Modellkollen (motorn, engine/lib/models-check.js): nya och försvunna Claude-modeller.
const AI_MODEL_ISSUES_URL = 'https://github.com/Econcar/conny-stocks/issues';
async function aiModelCheckLoad(){
  if(!cloudEnabled || !sb) return null;
  try {
    const r = await sb.from('ai_model_check').select('*').eq('id', 'latest').limit(1);
    if(r.error) return /PGRST205|42P01|ai_model_check/.test((r.error.code || '') + (r.error.message || '')) ? { tableMissing: true } : null;
    return (r.data && r.data[0]) || null;
  } catch(e){ return null; }
}

function aiModelCheckHtml(check){
  if(!check) return '';
  if(check.tableMissing) return '<div style="font-size:11px;color:var(--text3);margin-top:8px">Modellkollen: kör <b>supabase-model-check.sql</b> i Supabase för att se här när Anthropic släppt nya modeller.</div>';
  const r = check.result || {};
  const when = check.checked_at ? fmtWhen(check.checked_at) : '';
  const link = id => {
    const u = r.issues && r.issues[id];
    return `<a href="${/^https:\/\//.test(u || '') ? u : AI_MODEL_ISSUES_URL + '?q=' + encodeURIComponent(id)}" target="_blank" rel="noopener">ärende ↗</a>`;
  };
  const out = [];
  const fresh = r.new_models || [];
  if(fresh.length) out.push(`<div class="info-msg" style="margin:10px 0 0;background:rgba(245,158,11,0.08);border-color:rgba(245,158,11,0.3)">
    <b>✦ Ny${fresh.length > 1 ? 'a' : ''} Claude-modell${fresh.length > 1 ? 'er' : ''} som inte finns i appen än:</b>
    <ul style="margin:6px 0 4px 18px;padding:0">${fresh.map(m => `<li><b>${escHtml(m.name)}</b> <span class="muted" style="font-family:var(--mono);font-size:11px">${escHtml(m.base_id || m.id)}</span>
      · släppt ${escHtml(m.released || '?')} · tänkande ${escHtml((m.caps && m.caps.thinking) || '?')}${m.caps && m.caps.efforts && m.caps.efforts.length ? ' · effort ' + escHtml(m.caps.efforts.join('/')) : ''} · ${link(m.base_id || m.id)}</li>`).join('')}</ul>
    <span style="font-size:12px">Be Claude Code lägga in modellen (pris, beskrivning och rekommendation) – sedan går den att välja här.</span></div>`);
  const used = (r.missing || []).filter(m => m.used_by && m.used_by.length);
  if(used.length) out.push(`<div class="info-msg" style="margin:10px 0 0;background:rgba(239,68,68,0.08);border-color:rgba(239,68,68,0.3);color:var(--red)">
    <b>⚠ Modell borta hos Anthropic men används fortfarande:</b> ${used.map(m => `${escHtml(m.name)} (${escHtml(m.used_by.join(', '))}) · ${link(m.id)}`).join('; ')}. Byt modell nedan – anropen kommer att misslyckas.</div>`);
  // Priskontrollen (engine/lib/price-check.js): appens priser mot Anthropics prissida.
  const pr = r.prices || null;
  const fv = (f, v) => f === 'cacheRead' ? v + '×' : '$' + v;
  const fieldSv = { in: 'in', out: 'ut', cacheRead: 'cache-läsning', 'long.in': 'in >100k', 'long.out': 'ut >100k' };
  if(pr && pr.diffs && pr.diffs.length){
    const byModel = {};
    pr.diffs.forEach(d => (byModel[d.name] = byModel[d.name] || []).push(d));
    out.push(`<div class="info-msg" style="margin:10px 0 0;background:rgba(245,158,11,0.08);border-color:rgba(245,158,11,0.3)">
      <b>$ Anthropic har ändrat priser som appen räknar med:</b>
      <ul style="margin:6px 0 4px 18px;padding:0">${Object.entries(byModel).map(([name, ds]) => `<li><b>${escHtml(name)}</b>: ${ds.map(d =>
        `${escHtml(fieldSv[d.field] || d.field)} ${escHtml(fv(d.field, d.catalog))} → <b>${escHtml(fv(d.field, d.page))}</b>`).join(', ')} · ${link(ds[0].id)}</li>`).join('')}</ul>
      <span style="font-size:12px">Kostnaderna i loggen räknas med appens pris tills Claude Code uppdaterat katalogen.</span></div>`);
  }
  const unused = (r.missing || []).filter(m => !m.used_by || !m.used_by.length);
  const tail = [`Modellkollen ${escHtml(when)}: ${r.api_count || '?'} modeller hos Anthropic${fresh.length ? '' : ', inga nya'}.`];
  if(pr) tail.push(pr.error ? `Priskontrollen: ${escHtml(pr.error)}.` : pr.diffs && !pr.diffs.length ? `Priserna stämmer med Anthropics prislista (${pr.checked} modeller).` : '');
  if(unused.length) tail.push(`Finns inte längre hos Anthropic (används inte): ${unused.map(m => escHtml(m.name)).join(', ')}.`);
  out.push(`<div style="font-size:11px;color:var(--text3);margin-top:8px">${tail.join(' ')}</div>`);
  return out.join('');
}

function aiUsd(v){ return v >= 0.1 ? '$' + v.toFixed(2) : v >= 0.01 ? '$' + v.toFixed(3) : '$' + v.toFixed(4); }

async function renderAiModels(){
  const el = document.getElementById('aicost-models');
  if(!el) return;
  let cache;
  const checkP = aiModelCheckLoad();
  try { cache = await aiChoicesLoad(); } catch(e){ cache = { choices: aiChoicesMerge([]), cloudCols: false, tableExists: false, error: e.message }; }
  const check = await checkP;
  const { choices, cloudChoices, localOnly = [], pushError, cloudCols, tableExists, error } = cache;

  // Val som bara finns i den här webbläsaren. För motorns jobb betyder det att motorn kör något
  // annat än det som visas – det ska synas på raden. (Kunde molnet inte läsas alls vet vi inte.)
  const localNote = a => {
    if(error || !localOnly.includes(a.id)) return '';
    const why = !currentUser ? 'Logga in så skickas valet till molnet.'
      : !tableExists || !cloudCols ? 'Kör supabase-engine-settings.sql i Supabase så kan det sparas i molnet.'
      : pushError ? 'Kunde inte spara i molnet: ' + pushError : '';
    if(a.where !== 'motor') return `<div class="ai-local-note" style="font-size:11px;color:var(--text3);margin-top:4px">Sparat bara i den här webbläsaren. ${escHtml(why)}</div>`;
    const runs = (cloudChoices && cloudChoices[a.id] && cloudChoices[a.id].model) || a.model;
    return `<div class="ai-local-note" style="font-size:11px;color:var(--red);margin-top:4px">⚠ Sparat bara i den här webbläsaren – motorn kör ${escHtml(aiModelName(runs))}. ${escHtml(why)}</div>`;
  };

  const modelOpts = sel => AI_MODELS.map(m =>
    `<option value="${m.id}"${m.id === sel ? ' selected' : ''}>${escHtml(m.name)}${m.legacy ? ' (äldre)' : ''} · $${m.in}/$${m.out}</option>`).join('');
  const effortOpts = (model, sel) => {
    const m = aiModel(model);
    if(!m || !m.efforts.length) return '<option value="">Tänker inte</option>';
    return `<option value=""${sel ? '' : ' selected'}>Standard (${AI_EFFORT_LABELS[m.defaultEffort].toLowerCase()})</option>` +
      m.efforts.map(e => `<option value="${e}"${e === sel ? ' selected' : ''}>${AI_EFFORT_LABELS[e]}</option>`).join('');
  };

  const row = a => {
    const c = choices[a.id];
    const est = aiRunCostEstimate(a, c.model);
    const unit = a.where === 'motor' ? '/dag' : '/körning';
    const cost = est
      ? `<span title="Snitt av ${est.runs} ${a.where === 'motor' ? 'dagar' : 'körningar'} i vald period, omräknat till ${escHtml(aiModelName(c.model))}. Faktiskt snitt: ${aiUsd(est.actual)}. Tankenivån ändrar mängden utdata, så se det som en grov uppskattning.">≈ ${aiUsd(est.usd)}${unit}</span>`
      : '<span class="muted" title="Inga körningar i vald period">–</span>';
    const isRec = c.model === a.rec.model && (c.effort || null) === (a.rec.effort || null);
    const rec = `<div style="font-size:12px">${escHtml(aiModelName(a.rec.model))} · ${escHtml(aiEffortText(a.rec.model, a.rec.effort).toLowerCase())}${isRec
      ? ' <span style="color:var(--green)">✓</span>'
      : ` <span class="card-link" style="float:none;margin-left:4px" onclick="setAiModelChoice('${a.id}',{model:'${a.rec.model}',effort:'${a.rec.effort || ''}'})">använd</span>`}</div>
      <div style="font-size:11px;color:var(--text3)">${escHtml(a.rec.why)}</div>`;
    return `<tr data-analysis="${a.id}">
      <td><div style="font-weight:600">${escHtml(a.label)}</div><div style="font-size:11px;color:var(--text3)">${escHtml(a.desc)}</div>${localNote(a)}</td>
      <td><select class="filter-input" style="width:auto;max-width:210px" onchange="setAiModelChoice('${a.id}',{model:this.value})">${modelOpts(c.model)}</select></td>
      <td><select class="filter-input" style="width:auto" onchange="setAiModelChoice('${a.id}',{effort:this.value})"${aiEffortOptions(c.model).length ? '' : ' disabled'}>${effortOpts(c.model, c.effort)}</select></td>
      <td style="font-size:12px;white-space:nowrap;text-align:right">${cost}</td>
      <td style="min-width:200px">${rec}</td>
    </tr>`;
  };
  const group = (where, title) => `<tr><td colspan="5" style="font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:var(--text3);padding-top:14px">${title}</td></tr>` +
    AI_ANALYSES.filter(a => a.where === where).map(row).join('');

  const notes = [];
  if(error) notes.push('Kunde inte läsa valen från molnet: ' + escHtml(error) + '. Valen sparas i den här webbläsaren och gäller bara appens analyser.');
  else if(!tableExists) notes.push('Molnet är inte konfigurerat – valen sparas i den här webbläsaren och gäller bara appens analyser.');
  else if(!cloudCols) notes.push('Kör <b>supabase-engine-settings.sql</b> igen i Supabase → SQL Editor (den lägger till kolumnerna model och effort). Till dess sparas valen bara i den här webbläsaren, och <b>motorn kör sina standardmodeller</b>.');
  else if(!currentUser) notes.push('Logga in för att spara valen i molnet. Val du gör utloggad sparas i den här webbläsaren och skickas till molnet nästa gång du öppnar sidan inloggad – till dess når de inte motorn.');
  const note = notes.map(n => `<div class="info-msg" style="margin:10px 0 0">${n}</div>`).join('');

  const guideRows = AI_MODELS.map(m => `<tr${m.legacy ? ' style="opacity:0.7"' : ''}>
      <td><div style="font-weight:600">${escHtml(m.name)}${m.legacy ? ' <span class="muted" style="font-weight:400;font-size:11px">äldre</span>' : ''}</div>
        <div style="font-size:11px;color:var(--text3)">${escHtml(m.desc)}</div></td>
      <td style="white-space:nowrap;color:var(--amber,#f59e0b)">${aiStars(m.quality)}</td>
      <td style="white-space:nowrap;color:var(--accent,#3b82f6)">${aiStars(m.speed)}</td>
      <td style="white-space:nowrap;text-align:right;font-family:var(--mono);font-size:12px">$${m.in} / $${m.out}</td>
      <td style="font-size:12px">${m.efforts.length ? 'Ja' + (m.thinking === 'always' ? ', alltid' : '') : 'Nej'}</td>
      <td style="font-size:12px">${escHtml(m.bestFor)}</td>
    </tr>`).join('');

  el.innerHTML = `<div class="card" style="margin:14px 0">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
      <div style="flex:1;min-width:240px"><div class="card-title" style="margin-bottom:4px">Modeller per analys</div>
        <div style="font-size:13px">Välj modell och hur hårt den ska tänka för varje analys. Appens analyser använder valet direkt, motorns från nästa körning.</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="ghost-btn" onclick="applyAiModelRecs()">✦ Använd alla rekommendationer</button>
        <button class="ghost-btn" onclick="resetAiModelChoices()">Återställ standard</button>
      </div>
    </div>${note}<div id="ai-model-check">${aiModelCheckHtml(check)}</div>
    <div class="table-wrap" style="margin-top:12px"><table id="ai-models-table">
      <thead><tr><th>Analys</th><th>Modell</th><th>Tänkande</th><th style="text-align:right">≈ Kostnad</th><th>Rekommenderat</th></tr></thead>
      <tbody>${group('motor', 'Motorn – körs automatiskt')}${group('app', 'Appen – när du trycker på knappen')}</tbody></table></div>
    <div style="font-size:11px;color:var(--text3);margin-top:8px">Kostnaden är snittet i kostnadsloggen för vald period, omräknat till vald modell. AI-fonderna väljer modell per fond, och AI-analys-knappen uppe till höger har en egen lista.</div>

    <details style="margin-top:14px"><summary style="cursor:pointer;font-weight:600">Vilken modell till vad? ▾</summary>
      <div style="font-size:13px;line-height:1.55;margin:10px 0">
        <p style="margin:0 0 8px">Modellerna finns i fyra storlekar. <b>Haiku</b> är liten, snabb och billig. <b>Sonnet</b> är mellanmodellen och räcker för det mesta. <b>Opus</b> resonerar djupare till dubbla Sonnet-priset. <b>Fable</b> är den mest kapabla, men den är dyr och långsam. Inom varje storlek är den nyaste versionen bättre, och ofta billigare. De äldre finns kvar för jämförelse.</p>
        <p style="margin:0 0 8px"><b>Tänkande (effort)</b> styr hur länge modellen resonerar innan den svarar: Låg, Medel, Hög, Extra hög eller Max. Tänkandet debiteras som utdata, så högre nivå betyder längre väntan och högre kostnad. Låg räcker för sortering och korta sammanfattningar. Hög passar analyser som leder till beslut. Extra hög och Max ger sällan märkbart bättre svar för den här sortens analyser och kan ta flera minuter. Standard betyder modellens eget förval: Hög för de flesta, Medel för Opus 5.6, Sonnet 5.6, Opus 5.5 och Haiku 5.5. Haiku 4.5 tänker inte alls.</p>
        <p style="margin:0">Tumregel: välj modell efter hur viktigt beslutet är och tankenivå efter hur svår frågan är. En dyr modell på ett jobb som körs varje dag kostar mest. Jobb som körs en gång i veckan, som megatrenderna, tål en dyrare modell.</p>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Modell</th><th>Kapacitet</th><th>Fart</th><th style="text-align:right">Pris in / ut</th><th>Tänker</th><th>Bra till</th></tr></thead>
        <tbody>${guideRows}</tbody></table></div>
      <div style="font-size:11px;color:var(--text3);margin-top:6px">Priser i USD per miljon tokens (Anthropics prislista, december 2026). Kapacitet och fart är en ungefärlig rangordning, inte mätvärden. Haiku 4.5 och Sonnet 4.6 räknar ungefär 30 % färre tokens för samma text än de nyare modellerna – det är inräknat i kostnadsuppskattningen.</div>
    </details>
  </div>`;
}
