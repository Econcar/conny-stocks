// AI-analyssteget (delat, källoberoende). Tvåstegs-kaskad (spec §6.1):
//   1. Triage – billig modell, körs på ALLT.
//   2. Djupanalys – starkare modell, bara på materiellt flaggade dokument.
// Tvingad tool_use ger garanterat parsbar JSON (modeller som inte tillåter det får
// tool_choice auto – se aiRequestOptions). Prompt caching på den fasta instruktionen.
//
// Modell och tankenivå (effort) per jobb väljs i appen (AI-kostnader → Modeller per analys),
// sparas i engine_settings och sätts av run.js via setModelChoices(). Ett val där går före
// standardmodellerna nedan och miljövariablerna.

const { ANALYSIS_TOOL, DEEP_ANALYSIS_TOOL } = require('./schema');
const { aiCostUsd, aiPriceKnown, aiRequestOptions, aiMaxTokens, aiAnalysis, aiEffortOptions } = require('../../shared/ai-models');
const { recordAiUsage } = require('./store');

// Priser och kostnadsberäkning: shared/ai-models.js (samma som appen).
const costUsd = aiCostUsd;

// Användarens val per jobb (aiChoicesMerge) och vilket jobb varje ai_usage-context hör till.
let modelChoices = {};
function setModelChoices(choices) { modelChoices = choices || {}; }
const CTX_JOB = { 'engine-triage': 'news', 'engine-deep': 'deep', 'engine-risk': 'risk',
  'engine-cio': 'cio', 'engine-megatrends': 'megatrends', 'engine-discovery': 'discovery' };
// → { model, effort }: användarens val om det finns, annars anroparens modell och katalogens tankenivå.
function pickModel(context, model, effort) {
  const c = modelChoices[CTX_JOB[context]];
  if (c && c.chosen) return { model: c.model, effort: c.effort };
  const a = aiAnalysis(CTX_JOB[context]);
  const want = effort || (a && a.effort);
  return { model, effort: aiEffortOptions(model).includes(want) ? want : null };
}

// Varna en gång per okänd modell så att pristabellen kan uppdateras. Kostnaden
// räknas då med reservpriset ($3/$15) och är alltså en gissning.
const _warnedModels = new Set();
function warnUnknownModel(model) {
  if (!model || aiPriceKnown(model) || _warnedModels.has(model)) return;
  _warnedModels.add(model);
  console.error(`[ai_usage] okänd modell "${model}" – saknas i shared/ai-models.js, kostnaden är en uppskattning.`);
}

// Loggar ett anrop till ai_usage (user_id null = motorn). Fire-and-forget: en
// kostnadslogg får aldrig fälla själva pipelinen, så fel sväljs.
async function logUsage(context, model, u) {
  warnUnknownModel(model);
  try {
    await recordAiUsage({
      context, model,
      input_tokens: (u && u.input_tokens) || 0,
      output_tokens: (u && u.output_tokens) || 0,
      cache_read_tokens: (u && u.cache_read_input_tokens) || 0,
      cache_create_tokens: (u && u.cache_creation_input_tokens) || 0,
      web_searches: (u && u.server_tool_use && u.server_tool_use.web_search_requests) || 0,
      cost_usd: costUsd(model, u)
    });
  } catch (err) {
    if (!logUsage._warned) { console.error(`[ai_usage] kunde inte logga kostnad: ${err.message}`); logUsage._warned = true; }
  }
}

const API_KEY = process.env.ANTHROPIC_API_KEY;

// Slut på krediter: Anthropic svarar 400 "Your credit balance is too low…". Efter första
// sådana svaret görs inga fler anrop i körningen (de skulle bara misslyckas likadant) –
// run.js ser flaggan via creditsExhausted() och fäller jobbet så att GitHub mejlar.
const BILLING_URL = 'https://console.anthropic.com/settings/billing';
const CREDITS_OUT = `Anthropic-krediterna är slut – fyll på under ${BILLING_URL}`;
let creditsOut = false;
function creditsExhausted() { return creditsOut; }

function assertReady() {
  if (!API_KEY) throw new Error('Saknar ANTHROPIC_API_KEY i miljön');
  if (creditsOut) throw new Error(CREDITS_OUT);
}

// Kastar ett läsbart fel för ett misslyckat svar (och sätter kreditflaggan vid behov).
async function apiFailure(model, res) {
  const detail = await res.text();
  if (/credit balance is too low/i.test(detail)) { creditsOut = true; throw new Error(CREDITS_OUT); }
  throw new Error(`Anthropic-anrop (${model}) misslyckades (${res.status}): ${detail}`);
}
const TRIAGE_MODEL = process.env.ENGINE_TRIAGE_MODEL || aiAnalysis('news').model;
// Djupanalys/risk/megatrender. Standarden står i shared/ai-models.js (AI_ANALYSES).
// Sätt ENGINE_DEEP_MODEL=claude-opus-5-6 (dyrare) för att byta.
const DEEP_MODEL = process.env.ENGINE_DEEP_MODEL || aiAnalysis('deep').model;

// Fasta instruktioner – ligger först med cache_control så de cachas mellan anrop.
const TRIAGE_SYSTEM = [
  {
    type: 'text',
    text:
      'Du är en finansanalytiker som bedömer om en nyhet/händelse kan påverka ' +
      'aktiekurser. För varje dokument: avgör ton (sentiment), uppskattad ' +
      'kurspåverkan (impact_score 0–1), vilka börsbolag (tickers) och sektorer ' +
      'som berörs, en kort svensk sammanfattning, samt hur säker du är ' +
      '(confidence 0–1). Var konservativ: sätt låg impact_score för rutinnyheter ' +
      'och håll tickers tom om inget specifikt bolag berörs. Svara ALLTID genom ' +
      'att anropa verktyget record_analysis.',
    cache_control: { type: 'ephemeral' }
  }
];

const DEEP_SYSTEM = [
  {
    type: 'text',
    text:
      'Du är en senior finansanalytiker. Detta dokument har flaggats som ' +
      'potentiellt materiellt. Gör en fördjupad bedömning: väg in mekanismen ' +
      '(hur påverkas intäkter/marginaler/värdering), tidshorisont, andra- ' +
      'ordningens effekter (leverantörer, konkurrenter, sektor) och de största ' +
      'osäkerheterna. Sätt sentiment, en välkalibrerad impact_score (0–1), ' +
      'berörda tickers och sektorer, en kort sammanfattning, en fördjupad ' +
      'analys (fältet analysis), samt confidence. Var ärlig med osäkerhet. ' +
      'Svara ALLTID genom att anropa verktyget record_deep_analysis.',
    cache_control: { type: 'ephemeral' }
  }
];

// Gemensamt anrop mot Messages API med tvingat tool_use.
async function runAnalysis(doc, opts) {
  assertReady();
  const { system, tool, context } = opts;
  const { model, effort } = pickModel(context, opts.model, null);
  const maxTokens = aiMaxTokens(model, opts.maxTokens, effort);

  const hint = doc.hint_tickers.length
    ? `\nKällan tror att dessa tickers berörs: ${doc.hint_tickers.join(', ')}.`
    : '';
  const userText =
    `Källa: ${doc.source} (${doc.type})\n` +
    `Rubrik: ${doc.title}\n\n` +
    `${doc.text}${hint}`;

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': API_KEY,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system,
      tools: [tool],
      ...aiRequestOptions(model, effort, { forcedTool: tool.name }),
      messages: [{ role: 'user', content: userText }]
    })
  });

  if (!res.ok) await apiFailure(model, res);

  const data = await res.json();
  await logUsage(context || 'engine', model, data.usage);
  varnaOmKapat(context || 'engine', model, data, maxTokens);
  const toolUse = (data.content || []).find((b) => b.type === 'tool_use');
  if (!toolUse) {
    throw new Error(`Inget tool_use-svar för ${doc.source}/${doc.external_id}`);
  }
  return toolUse.input;
}

// Steg 1 – triage (Haiku), körs på allt.
function analyze(doc) {
  return runAnalysis(doc, { model: TRIAGE_MODEL, system: TRIAGE_SYSTEM, tool: ANALYSIS_TOOL, maxTokens: 1024, context: 'engine-triage' });
}

// Steg 2 – djupanalys (Sonnet), bara på materiellt flaggade dokument.
function deepAnalyze(doc) {
  return runAnalysis(doc, { model: DEEP_MODEL, system: DEEP_SYSTEM, tool: DEEP_ANALYSIS_TOOL, maxTokens: 1536, context: 'engine-deep' });
}

// Varnar när ett svar kapats av max_tokens. Värt en egen kontroll: på Sonnet 5 är
// adaptivt tänkande PÅ som standard när thinking utelämnas (till skillnad från
// Sonnet 4.6), och max_tokens är ett tak på tänkande + svarstext TILLSAMMANS.
// Tankeblocken returneras dessutom tomma (display defaultar till "omitted"), så
// ett kapat svar syns bara som en text som slutar mitt i en mening.
function varnaOmKapat(context, model, data, maxTokens) {
  if (data && data.stop_reason === 'max_tokens') {
    console.error(`[${context}] ⚠ svaret kapades av max_tokens (${maxTokens}, ${model} förbrukade ` +
      `${(data.usage && data.usage.output_tokens) || '?'} utdata-tokens varav tänkandet inte syns). Höj taket.`);
  }
}

// Fri textsyntes (utan verktyg) – riskbarometern och CIO-analysen. → { text, model, stop_reason }.
// stop_reason 'max_tokens' = svaret är kapat; anroparen avgör om det duger att spara.
async function synthesize(prompt, opts = {}) {
  assertReady();
  // effort styr hur djupt modellen tänker (låg/medel/hög). Utan den ligger Sonnet 5
  // på "high", vilket är onödigt djupt för en kort sammanfattning.
  const { model, effort } = pickModel(opts.context, opts.model || process.env.ENGINE_RISK_MODEL || DEEP_MODEL, opts.effort);
  const maxTokens = aiMaxTokens(model, opts.maxTokens || 1024, effort);
  const body = { model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }], ...aiRequestOptions(model, effort) };
  if (opts.system) body.system = opts.system;
  const data = await streamMessage(opts.context || 'engine-synthesize', body);
  return { text: data.text.trim(), model, stop_reason: data.stop_reason };
}

// Strömmande anrop: ett långt svar tar minuter, och ett icke-strömmande anrop är tyst hela tiden –
// nätverk/routrar stänger då anslutningen (~60 s, "fetch failed"). Med strömning skickar API:t data
// (och ping) löpande. Kostnaden loggas innan något annat kan gå fel, även när strömmen bryts.
async function streamMessage(context, body) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ ...body, stream: true })
  });
  if (!res.ok) await apiFailure(body.model, res);
  const data = await readMessageStream(res);
  if (data.usage) await logUsage(context, body.model, data.usage);
  if (data.error) throw new Error(data.error);
  varnaOmKapat(context, body.model, data, body.max_tokens);
  return data;
}

// Läser en SSE-ström från /v1/messages → { text, tool, usage, stop_reason, error }. tool = första
// verktygsanropet { name, json } (argumenten som text, kan vara halva om svaret kapats). error = varför
// strömmen bröts; övriga fält är då det som hann komma. usage är null om inget hann debiteras.
async function readMessageStream(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', text = '', tool = null, usage = null, stop_reason = null, error = null;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        let ev;
        try { ev = JSON.parse(line.slice(5).trim()); } catch (_) { continue; }
        if (ev.type === 'message_start' && ev.message && ev.message.usage) usage = { ...usage, ...ev.message.usage };
        else if (ev.type === 'content_block_start' && !tool && ev.content_block && ev.content_block.type === 'tool_use') tool = { index: ev.index, name: ev.content_block.name, json: '' };
        else if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') text += ev.delta.text;
        else if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'input_json_delta' && tool && ev.index === tool.index) tool.json += ev.delta.partial_json;
        else if (ev.type === 'message_delta') { if (ev.delta && ev.delta.stop_reason) stop_reason = ev.delta.stop_reason; if (ev.usage) usage = { ...usage, ...ev.usage }; }
        else if (ev.type === 'error') error = 'Anthropic-strömmen avbröts: ' + ((ev.error && (ev.error.message || ev.error.type)) || 'okänt fel');
      }
    }
  } catch (err) {
    error = error || 'Anthropic-strömmen bröts: ' + err.message;
  }
  // Ett helt svar slutar alltid med en stop_reason – utan den tog strömmen slut i förtid.
  if (!error && !stop_reason) error = 'Anthropic-strömmen tog slut innan svaret var klart';
  return { text, tool, usage, stop_reason, error };
}

// Generiskt structured-output-anrop: ber om (eller tvingar) ett verktyg och returnerar dess input.
async function extract(prompt, tool, opts = {}) {
  assertReady();
  const { model, effort } = pickModel(opts.context, opts.model || process.env.ENGINE_DISCOVERY_MODEL || DEEP_MODEL, opts.effort);
  const maxTokens = aiMaxTokens(model, opts.maxTokens || 1024, effort);
  const data = await streamMessage(opts.context || 'engine-extract', {
    model, max_tokens: maxTokens,
    tools: [tool], ...aiRequestOptions(model, effort, { forcedTool: tool.name }),
    // De nya modellerna går inte att tvinga till verktyget (tool_choice auto), så prompten måste säga det.
    messages: [{ role: 'user', content: `${prompt}\n\nSvara ALLTID genom att anropa verktyget ${tool.name}.` }]
  });
  const kapat = data.stop_reason === 'max_tokens' ? `svaret kapades av längdgränsen (${maxTokens} tokens)` : null;
  if (!data.tool) throw new Error(kapat || 'Inget tool_use-svar');
  let input;
  try { input = JSON.parse(data.tool.json || '{}'); } catch (_) { throw new Error(kapat || 'verktygsanropet gick inte att tolka'); }
  return { input, model };
}

module.exports = {
  analyze, deepAnalyze, synthesize, extract, costUsd, logUsage, setModelChoices, pickModel,
  creditsExhausted, assertReady, apiFailure, BILLING_URL, TRIAGE_MODEL, DEEP_MODEL
};
