// AI-modellerna – EN katalog för appen och motorn:
//   appen:  <script src="shared/ai-models.js">   (priser, AI-kostnader → Modeller per analys)
//   motorn: require('../../shared/ai-models')     (engine/lib/anthropic.js, aifunds.js)
// Priser, vad API:et tillåter per modell, beskrivningar och vilka analyser som går att
// ställa in. Ändra här – inte i varje fil. Ren JS utan beroenden.
//
// Priser: USD per 1M tokens, Anthropics prislista (platform.claude.com/docs/en/about-claude/pricing,
// kontrollerad 2026-12-25). cacheRead = multiplikator på in-priset för cache-träffar.
// Cache-skapande (5 min) är 1,25× för alla. Webbsök $10 per 1 000 sökningar.

const AI_MODELS = [
  { id: 'claude-haiku-5-5',  name: 'Haiku 5.5',  family: 'Haiku', newTokenizer: true,  in: 0.10, out: 0.50, cacheRead: 0.1,
    long: { over: 100000, in: 0.50, out: 2.50 }, // prompter över 100k tokens kostar mer
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium', thinking: 'default', forcedTool: false,
    quality: 3, speed: 5,
    desc: 'Nyaste lilla modellen. Snabb och extremt billig, och tänker till skillnad från Haiku 4.5.',
    bestFor: 'Stora volymer och enkla bedömningar: nyhetstriage, sortering, korta sammanfattningar.' },
  { id: 'claude-haiku-4-5',  name: 'Haiku 4.5',  family: 'Haiku', newTokenizer: false,  in: 1,    out: 5,    cacheRead: 0.1, legacy: true,
    efforts: [], defaultEffort: null, thinking: 'none', forcedTool: true, maxOut: 64000,
    quality: 2, speed: 5,
    desc: 'Äldre lilla modellen. Tänker inte och kan inte ställas in. Haiku 5.5 är bättre och tio gånger billigare.',
    bestFor: 'Inget som Haiku 5.5 inte gör bättre.' },
  { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', family: 'Sonnet', newTokenizer: true, in: 2,    out: 10,   cacheRead: 0.05,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium', thinking: 'always', forcedTool: false,
    quality: 4, speed: 4,
    desc: 'Nyaste mellanmodellen – appens standard. Samma pris som Sonnet 5.5, med kunskap till oktober 2026.',
    bestFor: 'Det mesta: analyser, sammanvägningar, triage med resonemang. Bra standardval.' },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', family: 'Sonnet', newTokenizer: true, in: 2,    out: 10,   cacheRead: 0.05, legacy: true,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'high', thinking: 'default', forcedTool: false,
    quality: 4, speed: 4,
    desc: 'Förra mellanmodellen. Sonnet 5.6 har ersatt den till samma pris.',
    bestFor: 'Samma som Sonnet 5.6 – finns kvar för jämförelse.' },
  { id: 'claude-sonnet-5',   name: 'Sonnet 5',   family: 'Sonnet', newTokenizer: true, in: 2,    out: 10,   cacheRead: 0.1, legacy: true,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'high', thinking: 'default', forcedTool: true,
    quality: 4, speed: 4,
    desc: 'Äldre mellanmodell, appens standard till december 2026. Samma pris som Sonnet 5.6 men dyrare cache.',
    bestFor: 'Inget längre – finns kvar för jämförelse.' },
  { id: 'claude-sonnet-4-6', name: 'Sonnet 4.6', family: 'Sonnet', newTokenizer: false, in: 3,    out: 15,   cacheRead: 0.1, legacy: true,
    efforts: ['low', 'medium', 'high', 'max'], defaultEffort: 'high', thinking: 'explicit', forcedTool: true,
    quality: 3, speed: 4,
    desc: 'Äldre generation. Dyrare än de nyare Sonnet-modellerna och sämre.',
    bestFor: 'Inget längre – finns kvar för jämförelse.' },
  { id: 'claude-opus-5-6',   name: 'Opus 5.6',   family: 'Opus', newTokenizer: true,   in: 4,    out: 20,   cacheRead: 0.05,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium', thinking: 'always', forcedTool: false,
    quality: 5, speed: 3,
    desc: 'Nyaste stora modellen. Djupare resonemang än Sonnet, dubbla priset. Samma pris som Opus 5.5, med kunskap till oktober 2026.',
    bestFor: 'Beslut där kvaliteten väger tyngst: portföljgenomlysning, institutionell djupanalys, CIO-analys.' },
  { id: 'claude-opus-5-5',   name: 'Opus 5.5',   family: 'Opus', newTokenizer: true,   in: 4,    out: 20,   cacheRead: 0.05, legacy: true,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium', thinking: 'always', forcedTool: false,
    quality: 5, speed: 3,
    desc: 'Förra stora modellen. Opus 5.6 har ersatt den till samma pris.',
    bestFor: 'Samma som Opus 5.6 – finns kvar för jämförelse.' },
  { id: 'claude-opus-4-8',   name: 'Opus 4.8',   family: 'Opus', newTokenizer: true,   in: 5,    out: 25,   cacheRead: 0.1, legacy: true,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'high', thinking: 'explicit', forcedTool: true,
    quality: 4, speed: 3,
    desc: 'Äldre stor modell. Opus 5.6 är bättre och billigare.',
    bestFor: 'Inget som Opus 5.6 inte gör bättre.' },
  { id: 'claude-fable-5-2',  name: 'Fable 5.2',  family: 'Fable', newTokenizer: true,  in: 8,    out: 40,   cacheRead: 0.025,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'high', thinking: 'always', forcedTool: false,
    quality: 5, speed: 1,
    desc: 'Anthropics mest kapabla modell. Dubbla Opus-priset och tar ofta flera minuter.',
    bestFor: 'Enstaka svåra frågor där du vill ha det bästa svaret och kan vänta. Sällan värt det för dagliga jobb.' },
  { id: 'claude-fable-5',    name: 'Fable 5',    family: 'Fable', newTokenizer: true,  in: 10,   out: 50,   cacheRead: 0.1, legacy: true,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'high', thinking: 'always', forcedTool: true,
    quality: 5, speed: 1,
    desc: 'Förra toppmodellen. Fable 5.2 är bättre och billigare.',
    bestFor: 'Inget som Fable 5.2 inte gör bättre.' },
];

// Övriga modeller med pris (chatten på Översikt kör Google Gemini – js/app-chat.js).
// 3.8 Flash har intropris t.o.m. 2026-12-31; från 2027-01-01 gäller $1,50/$7,50.
const AI_OTHER_PRICES = {
  'gemini-3.8-flash': { in: 0.75, out: 3.75, cacheRead: 0.1 },
  'gemini-3.5-flash-lite': { in: 0.30, out: 2.50, cacheRead: 0.1 }
};

const AI_FALLBACK_PRICE = { in: 3, out: 15, cacheRead: 0.1 }; // okänd modell – kostnaden blir en gissning

const AI_EFFORT_LABELS = { low: 'Låg', medium: 'Medel', high: 'Hög', xhigh: 'Extra hög', max: 'Max' };

// thinking: hur modellen tänker när inget anges
//   'none'     – tänker inte (och effort stöds inte)
//   'explicit' – tänker bara med thinking:{type:'adaptive'}; effort styr annars bara svarslängd
//   'default'  – tänker adaptivt som standard
//   'always'   – tänker alltid, kan inte stängas av
// newTokenizer: Claude 4.7 och senare räknar ~30 % fler tokens för samma text (påverkar kostnadsjämförelser).
// forcedTool: tillåter tool_choice {type:'tool'} – Opus 5.5/5.6, Sonnet 5.5/5.6 och Fable 5.2 svarar 400.
// Haiku 5.5 tar tvingat verktyg men hoppar då över tänkandet, därför false: 'auto' låter den tänka först.
// maxOut: högsta max_tokens API:et tar emot, när det är lägre än AI_MAX_OUTPUT.

function aiModel(id) { return AI_MODELS.find(m => m.id === id) || null; }
function aiModelName(id) { const m = aiModel(id); return m ? m.name : String(id || '').replace(/^claude-/, ''); }
function aiPriceKnown(id) { return !!(aiModel(id) || AI_OTHER_PRICES[id]); }
function aiPrice(id) { return aiModel(id) || AI_OTHER_PRICES[id] || AI_FALLBACK_PRICE; }

// Kostnad i USD för ett svar utifrån usage (Anthropic-format: input/output/cache-tokens,
// server_tool_use.web_search_requests).
function aiCostUsd(model, u) {
  if (!u) return 0;
  const p = aiPrice(model);
  const inT = u.input_tokens || 0, outT = u.output_tokens || 0;
  const cr = u.cache_read_input_tokens || 0, cc = u.cache_creation_input_tokens || 0;
  const sr = (u.server_tool_use && u.server_tool_use.web_search_requests) || 0;
  const long = p.long && (inT + cr + cc) > p.long.over ? p.long : null; // hela anropet får högre pris
  const pin = long ? long.in : p.in, pout = long ? long.out : p.out;
  return (inT * pin + cc * pin * 1.25 + cr * pin * (p.cacheRead || 0.1) + outT * pout) / 1e6 + sr * 0.01;
}

// Effort-nivåer modellen tar emot ([] = stöds inte).
function aiEffortOptions(id) { const m = aiModel(id); return m ? m.efforts : []; }

// Fält att lägga i request-bodyn för vald modell + effort.
//   forcedTool: verktygets namn när anropet vill tvinga ett verktyg (strukturerat svar).
// → { output_config?, thinking?, tool_choice? }
function aiRequestOptions(id, effort, { forcedTool } = {}) {
  const m = aiModel(id);
  const out = {};
  if (forcedTool) {
    // Modeller som inte tar tvingat verktyg: 'auto' – prompten säger redan "svara ALLTID
    // genom att anropa verktyget", och anroparen kastar om inget tool_use kommer.
    out.tool_choice = (!m || m.forcedTool) ? { type: 'tool', name: forcedTool } : { type: 'auto' };
  }
  if (m && effort && m.efforts.includes(effort)) {
    out.output_config = { effort };
    // Äldre modeller tänker bara när det slås på. Tvingat verktyg + tänkande ger 400 där.
    if (m.thinking === 'explicit' && !forcedTool) out.thinking = { type: 'adaptive' };
  }
  return out;
}

// Högsta utdata per svar (platform.claude.com/docs/en/models/overview, kontrollerad 2026-12-07).
const AI_MAX_OUTPUT = 128000;
// Utrymmet för de långa analyserna (CIO, genomlysning, slutsteg, triage, djupanalys) – appen och motorn. Anthropics
// rekommenderade startvärde. 2026-12-11 kapades genomlysningen på Opus 5.5 Hög vid 32 000, när underlaget hade vuxit med
// fondkandidaterna, ISK-skatten och sparkontot. Alla anrop med det här taket strömmar.
const AI_LONG_OUTPUT = 64000;

// max_tokens är ett tak för tänkande + svar TILLSAMMANS – ge tänkande modeller luft så svaret inte
// kapas. Ett kapat svar kostar lika mycket men saknar slutet, där de maskinläsbara blocken ligger.
// base = utrymmet som räcker på de vanliga tankenivåerna. Extra hög och Max tänker mycket längre och
// får det dubbla, för de långa analyserna modellens högsta (128 000).
// Taket kostar inget i sig, bara det som används debiteras.
function aiMaxTokens(id, base, effort) {
  const m = aiModel(id);
  const thinks = m && (m.thinking === 'default' || m.thinking === 'always' || (m.thinking === 'explicit' && effort));
  const deep = effort === 'max' || effort === 'xhigh';
  const want = !thinks ? base : deep ? Math.max(base * 2, 16000) : Math.max(base, 4096);
  return Math.min(want, (m && m.maxOut) || AI_MAX_OUTPUT);
}

// ── Analyserna som går att ställa in ─────────────────────────────────────────────
// id = raden i engine_settings (motorns jobb använder samma id som schemat).
// ctx = context i ai_usage (för kostnad per körning). model/effort = standard, även för motorn (null
// effort = modellens eget standardläge). rec = rekommendation i guiden.
const AI_ANALYSES = [
  { id: 'news',       where: 'motor', label: 'Nyhetstriage',      ctx: 'engine-triage',     model: 'claude-haiku-5-5', effort: 'low',
    desc: 'Sållar varje dags nyheter och rapporter (ofta 50–100 dokument).',
    rec: { model: 'claude-haiku-5-5', effort: 'low', why: 'Många enkla bedömningar – billigast möjliga som ändå tänker.' } },
  { id: 'deep',       where: 'motor', label: 'Djupanalys av nyheter', ctx: 'engine-deep',   model: 'claude-sonnet-5-6',  effort: 'medium',
    desc: 'De viktigaste nyheterna (max 10/dag) med mekanism och tidshorisont.',
    rec: { model: 'claude-sonnet-5-6', effort: 'medium', why: 'Kräver resonemang men är korta svar.' } },
  { id: 'risk',       where: 'motor', label: 'Riskbarometer',     ctx: 'engine-risk',       model: 'claude-sonnet-5-6',  effort: 'medium',
    desc: 'Daglig sammanvägning av riskindikatorerna.',
    rec: { model: 'claude-sonnet-5-6', effort: 'medium', why: 'Kort sammanfattning av siffror – Sonnet räcker gott.' } },
  { id: 'cio',        where: 'motor', label: 'CIO-analys (daglig)', ctx: 'engine-cio',      model: 'claude-sonnet-5-6',  effort: 'medium',
    desc: 'Motorns dagliga taktiska allokering.',
    rec: { model: 'claude-sonnet-5-6', effort: 'high', why: 'Lång analys som styr resten – mer tänkande lönar sig, Opus 5.6 dubblar kostnaden.' } },
  { id: 'megatrends', where: 'motor', label: 'Megatrender',       ctx: 'engine-megatrends', model: 'claude-sonnet-5-6',  effort: 'high',
    desc: 'Temaanalyser med påverkade bolag (normalt en gång i veckan).',
    rec: { model: 'claude-opus-5-6', effort: 'high', why: 'Körs sällan, så djupare analys kostar lite per månad.' } },
  { id: 'discovery',  where: 'motor', label: 'Trendspaning',      ctx: 'engine-discovery',  model: 'claude-sonnet-5-6',  effort: 'medium',
    desc: 'Föreslår nya teman att bevaka (en gång i veckan).',
    rec: { model: 'claude-sonnet-5-6', effort: 'medium', why: 'Idégenerering – mellanmodellen räcker.' } },
  { id: 'app-cio',    where: 'app',   label: 'CIO-analys (knappen)', ctx: 'cio',            model: 'claude-sonnet-5-6',  effort: 'high',
    desc: '✦ Kör CIO-analys på Översikt.',
    rec: { model: 'claude-opus-5-6', effort: 'high', why: 'Körs när du vill ha en skarp vy – värt den bästa resonerande modellen.' } },
  { id: 'app-portfolio', where: 'app', label: 'Portföljgenomlysning', ctx: 'portfolio_review', model: 'claude-sonnet-5-6', effort: 'high',
    desc: 'Sälj/köp/behåll för dina innehav mot CIO-analysen.',
    rec: { model: 'claude-opus-5-6', effort: 'high', why: 'Rör dina pengar direkt – kvaliteten väger tyngst.' } },
  { id: 'app-screener', where: 'app', label: 'AI-triage i screenern', ctx: 'screener_triage', model: 'claude-sonnet-5-6', effort: 'high',
    desc: 'Vaskar fram 3–15 bolag ur screenerlistan.',
    rec: { model: 'claude-sonnet-5-6', effort: 'high', why: 'Långt underlag med nyckeltal – Sonnet klarar det bra till halva Opus-priset.' } },
  { id: 'app-deep',   where: 'app',   label: 'Institutionell djupanalys', ctx: 'deep_analysis', model: 'claude-sonnet-5-6', effort: 'high',
    desc: 'Djupanalysen av ett enskilt bolag.',
    rec: { model: 'claude-opus-5-6', effort: 'high', why: 'Ett köpbeslut i taget – värt den djupare modellen.' } },
  { id: 'app-final',  where: 'app',   label: 'Slutsteget', ctx: 'portfolio_final', model: 'claude-sonnet-5-6', effort: 'high',
    desc: 'Väger ihop genomlysningen och djupanalyserna till en orderlista i Min portfölj.',
    rec: { model: 'claude-opus-5-6', effort: 'high', why: 'Bestämmer vad som köps och säljs – samma vikt som genomlysningen.' } },
  { id: 'app-translate', where: 'app', label: 'Översättning', ctx: 'translate', model: 'claude-haiku-5-5', effort: 'low',
    desc: '🌐 Översätt till svenska – bolagsbeskrivningen på aktiesidan.',
    rec: { model: 'claude-haiku-5-5', effort: 'low', why: 'Enkel uppgift – tio gånger billigare än Haiku 4.5.' } },
];

function aiAnalysis(id) { return AI_ANALYSES.find(a => a.id === id) || null; }

// Rader ur engine_settings (kolumnerna model/effort) → { id: { model, effort, chosen } }.
// Ogiltig modell eller effort som modellen inte stöder → standardvärdet. chosen = användaren
// har valt modell (motorn låter då valet gå före miljövariabler).
function aiChoicesMerge(rows) {
  const byId = {};
  for (const r of rows || []) if (r && r.id) byId[r.id] = r;
  const out = {};
  for (const a of AI_ANALYSES) {
    const r = byId[a.id] || {};
    const chosen = !!(r.model && aiModel(r.model));
    const model = chosen ? r.model : a.model;
    const raw = r.effort === undefined || r.effort === null || r.effort === '' ? (chosen ? null : a.effort) : r.effort;
    const effort = raw && aiEffortOptions(model).includes(raw) ? raw : null;
    out[a.id] = { model, effort, chosen: chosen || !!r.effort };
  }
  return out;
}

// Webbläsarens val mot molnets (engine_settings). Ett val som bara finns lokalt – gjort utloggad
// eller innan SQL:en körts – når annars aldrig motorn (hände 2026-12-07: CIO-analysen gick på
// Sonnet 5 fast Sonnet 5.5 var vald i appen).
//   local     = { id: { model, effort, at? } }   (at = när valet gjordes, ISO)
//   cloudRows = engine_settings-rader { id, model, effort, updated_at }
// Regler: bara lokalt → skickas upp. I båda men olika → det nyaste gäller; lokalt utan
// tidsstämpel räknas som äldst. Annars gäller molnet, och det speglas lokalt.
// → { rows (till aiChoicesMerge), push: [{ id, model, effort }], local (ny lokal karta) }
function aiChoicesReconcile(local, cloudRows) {
  const has = v => !!(v && (v.model || v.effort));
  const time = s => Date.parse(s) || 0;
  const cloud = {}, loc = {};
  for (const r of cloudRows || []) if (r && r.id && has(r)) cloud[r.id] = r;
  for (const [id, v] of Object.entries(local || {})) if (aiAnalysis(id) && has(v)) loc[id] = v;
  const rows = [], push = [], next = {};
  for (const id of new Set([...Object.keys(cloud), ...Object.keys(loc)])) {
    const c = cloud[id], l = loc[id];
    const same = c && l && (c.model || null) === (l.model || null) && (c.effort || null) === (l.effort || null);
    if (l && (!c || (!same && l.at && time(l.at) > time(c.updated_at)))) {
      const v = { id, model: l.model || null, effort: l.effort || null };
      rows.push(v); push.push(v); next[id] = l;
    } else {
      rows.push({ id, model: c.model || null, effort: c.effort || null });
      if (aiAnalysis(id)) next[id] = { model: c.model || null, effort: c.effort || null, at: c.updated_at || null };
    }
  }
  return { rows, push, local: next };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { AI_MODELS, AI_OTHER_PRICES, AI_EFFORT_LABELS, AI_ANALYSES, AI_MAX_OUTPUT, AI_LONG_OUTPUT, aiModel, aiModelName, aiPriceKnown,
    aiPrice, aiCostUsd, aiEffortOptions, aiRequestOptions, aiMaxTokens, aiAnalysis, aiChoicesMerge, aiChoicesReconcile };
}
