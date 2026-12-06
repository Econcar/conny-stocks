// Modellkollen: jämför Anthropics modellista (GET /v1/models – gratis) med katalogen i
// shared/ai-models.js vid varje körning.
//   • Ny modell (släppt efter katalogens nyaste) → GitHub-ärende (du får mejl) + rutan på
//     AI-kostnader. Själva inläggningen i katalogen görs för hand (pris, beteende i API:et).
//   • Katalogmodell som inte längre finns → samma, som varning om någon analys använder den.
//   • Priser som skiljer sig från Anthropics prissida → ärende per modell (price-check.js).
// Resultatet sparas i ai_model_check (supabase-model-check.sql). Utan tabellen eller utan
// GITHUB_TOKEN hoppas respektive del över – kollen får aldrig fälla motorn.

const { AI_MODELS, AI_ANALYSES, aiModelName } = require('../../shared/ai-models');
const { fetchPricing, parsePricing, comparePrices, priceIssue, unreadableIssue } = require('./price-check');

const API_KEY = process.env.ANTHROPIC_API_KEY;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_REPOSITORY = process.env.GITHUB_REPOSITORY; // "ägare/repo" – sätts av GitHub Actions

// API:et kan ge fullständiga id:n med datum (claude-haiku-4-5-20251001); katalogen använder alias.
const baseId = id => String(id || '').replace(/-\d{8}$/, '');

async function listAnthropicModels(fetchImpl = fetch) {
  if (!API_KEY) throw new Error('Saknar ANTHROPIC_API_KEY');
  const out = [];
  let after = null;
  for (let page = 0; page < 10; page++) {
    const url = 'https://api.anthropic.com/v1/models?limit=1000' + (after ? '&after_id=' + encodeURIComponent(after) : '');
    const res = await fetchImpl(url, { headers: { 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01' } });
    if (!res.ok) throw new Error(`/v1/models (${res.status}): ${(await res.text()).slice(0, 300)}`);
    const j = await res.json();
    out.push(...(j.data || []));
    if (!j.has_more || !j.last_id) break;
    after = j.last_id;
  }
  return out;
}

// Vad modellen stöder enligt API:ets capabilities-träd (supported:true/false i varje löv).
function summarizeCaps(caps) {
  const c = caps || {};
  const yes = x => !!(x && x.supported);
  const efforts = ['low', 'medium', 'high', 'xhigh', 'max'].filter(e => yes(c.effort && c.effort[e]));
  const t = (c.thinking && c.thinking.types) || {};
  return {
    efforts,
    thinking: yes(t.adaptive) ? 'adaptiv' : yes(t.enabled) ? 'budget' : yes(c.thinking) ? 'ja' : 'nej',
    structured_outputs: yes(c.structured_outputs),
    image_input: yes(c.image_input)
  };
}

function summarizeModel(m) {
  return { id: m.id, base_id: baseId(m.id), name: m.display_name || m.id,
    released: m.created_at ? String(m.created_at).slice(0, 10) : null,
    max_input_tokens: m.max_input_tokens || null, max_tokens: m.max_tokens || null, caps: summarizeCaps(m.capabilities) };
}

// Ren jämförelse. catalogIds = katalogens id, used = { modell-id: [analysnamn] }.
// "Ny" = finns inte i katalogen OCH släpptes efter katalogens nyaste modell – äldre modeller
// som medvetet inte finns med (Opus 4.7, Sonnet 4.5 …) larmar alltså inte.
function compareModels(apiModels, catalogIds, used = {}) {
  if (!apiModels.length) throw new Error('modellistan från Anthropic var tom');
  const api = new Map(apiModels.map(m => [baseId(m.id), m]));
  const known = catalogIds.filter(id => api.has(id));
  const t = m => Date.parse(m.created_at) || 0;
  const newest = known.length ? Math.max(...known.map(id => t(api.get(id)))) : Infinity;
  const fresh = apiModels.filter(m => !catalogIds.includes(baseId(m.id)) && t(m) > newest)
    .sort((a, b) => t(b) - t(a)).map(summarizeModel);
  const missing = catalogIds.filter(id => !api.has(id))
    .map(id => ({ id, name: aiModelName(id), used_by: used[id] || [] }));
  return { new_models: fresh, missing, api_count: apiModels.length,
    newest_known: known.length ? new Date(newest).toISOString().slice(0, 10) : null };
}

// Vilka analyser använder vilken modell (appens val eller standard).
function usedModels(choices) {
  const out = {};
  for (const a of AI_ANALYSES) {
    const id = (choices && choices[a.id] && choices[a.id].model) || a.model;
    (out[id] = out[id] || []).push(a.label);
  }
  return out;
}

const fmtTok = n => n ? (n >= 1e6 ? n / 1e6 + 'M' : Math.round(n / 1000) + 'k') : '?';

function newModelIssue(m) {
  const c = m.caps;
  return {
    title: `Ny Claude-modell: ${m.name} (${m.base_id})`,
    body: [
      `Modellkollen i motorn hittade en modell hos Anthropic som inte finns i appens katalog (\`shared/ai-models.js\`).`,
      '',
      '| | |', '|---|---|',
      `| Namn | ${m.name} |`,
      `| Id | \`${m.id}\` |`,
      `| Släppt | ${m.released || '?'} |`,
      `| Kontext / max utdata | ${fmtTok(m.max_input_tokens)} / ${fmtTok(m.max_tokens)} tokens |`,
      `| Tänkande | ${c.thinking} |`,
      `| Effort-nivåer | ${c.efforts.length ? c.efforts.join(', ') : 'stöds inte'} |`,
      `| Strukturerade svar | ${c.structured_outputs ? 'ja' : 'nej'} |`,
      '',
      '**Att göra:** be Claude Code lägga till modellen – pris från Anthropics prislista, beskrivning och rekommendationer i `shared/ai-models.js`, och id:t i `functions/api/models.js`. Kontrollera särskilt om modellen tillåter tvingat verktyg (`tool_choice: tool`).',
      '',
      '_Skapat automatiskt av motorn (engine/lib/models-check.js)._'
    ].join('\n')
  };
}

function missingModelIssue(m) {
  return {
    title: `Claude-modell försvunnen: ${m.name} (${m.id})`,
    body: [
      `Modellen \`${m.id}\` finns inte längre i Anthropics modellista, men används av: **${m.used_by.join(', ')}**.`,
      '',
      'Anrop med den kommer att misslyckas. Byt modell på **AI-kostnader → Modeller per analys** och be Claude Code ta bort den ur `shared/ai-models.js`.',
      '',
      '_Skapat automatiskt av motorn (engine/lib/models-check.js)._'
    ].join('\n')
  };
}

// Skapar ärendet om inget med samma modell-id i titeln finns (öppet eller stängt).
async function ensureIssue(issue, key, fetchImpl = fetch) {
  if (!GITHUB_TOKEN || !GITHUB_REPOSITORY) return 'ingen GITHUB_TOKEN';
  const gh = (path, init = {}) => fetchImpl(`https://api.github.com/repos/${GITHUB_REPOSITORY}${path}`, {
    ...init, headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: 'application/vnd.github+json',
      'User-Agent': 'conny-stocks-engine', 'Content-Type': 'application/json' } });
  for (let page = 1; page <= 5; page++) {
    const res = await gh(`/issues?state=all&per_page=100&page=${page}`);
    if (!res.ok) throw new Error(`GitHub-ärenden (${res.status}): ${(await res.text()).slice(0, 200)}`);
    const list = await res.json();
    if (list.some(i => !i.pull_request && i.title.includes(`(${key})`) && i.title.startsWith(issue.title.split(':')[0]))) return 'finns redan';
    if (list.length < 100) break;
  }
  const res = await gh('/issues', { method: 'POST', body: JSON.stringify(issue) });
  if (!res.ok) throw new Error(`kunde inte skapa ärende (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).html_url;
}

async function saveCheck(result, fetchImpl = fetch) {
  if (!SUPABASE_URL || !SERVICE_KEY) return false;
  const res = await fetchImpl(`${SUPABASE_URL}/rest/v1/ai_model_check?on_conflict=id`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ id: 'latest', checked_at: new Date().toISOString(), result })
  });
  if (res.ok) return true;
  const detail = await res.text();
  if (res.status === 404 || /PGRST205|42P01/.test(detail)) {
    console.log('Modellkollen: tabellen ai_model_check saknas (kör supabase-model-check.sql) – visas inte i appen.');
    return false;
  }
  throw new Error(`ai_model_check (${res.status}): ${detail.slice(0, 200)}`);
}

async function runModelCheck(choices) {
  const apiModels = await listAnthropicModels();
  const result = compareModels(apiModels, AI_MODELS.map(m => m.id), usedModels(choices));
  result.issues = {};
  for (const m of result.new_models) {
    try { result.issues[m.base_id] = await ensureIssue(newModelIssue(m), m.base_id); }
    catch (err) { console.error(`  Modellkollen: ${err.message}`); }
  }
  for (const m of result.missing.filter(x => x.used_by.length)) {
    try { result.issues[m.id] = await ensureIssue(missingModelIssue(m), m.id); }
    catch (err) { console.error(`  Modellkollen: ${err.message}`); }
  }
  result.prices = await checkPrices(result.issues);
  await saveCheck(result);
  const parts = [`${result.api_count} modeller hos Anthropic`];
  parts.push(result.new_models.length ? `NYA: ${result.new_models.map(m => m.name).join(', ')}` : 'inga nya');
  if (result.missing.length) parts.push(`försvunna ur listan: ${result.missing.map(m => m.id + (m.used_by.length ? ' (ANVÄNDS)' : '')).join(', ')}`);
  const pr = result.prices;
  parts.push(pr.error ? `priskontrollen: ${pr.error}` : pr.diffs.length
    ? `ÄNDRADE PRISER: ${[...new Set(pr.diffs.map(d => d.name))].join(', ')}` : `priserna stämmer (${pr.checked} modeller)`);
  console.log(`Modellkollen: ${parts.join(' · ')}.`);
  return result;
}

// Priskontrollen: nätverksfel → bara notering (försöks igen nästa körning); oläslig sida
// (formatet ändrat) → ett ärende; prisskillnad → ett ärende per modell och ny prisnivå.
async function checkPrices(issues) {
  let md;
  try { md = await fetchPricing(); }
  catch (err) { return { error: 'kunde inte hämta prissidan (' + err.message + ')' }; }
  let prices;
  try { prices = comparePrices(parsePricing(md), AI_MODELS); }
  catch (err) {
    const issue = unreadableIssue(err.message);
    try { issues[issue.key] = await ensureIssue({ title: issue.title, body: issue.body }, issue.key); }
    catch (e) { console.error(`  Priskontrollen: ${e.message}`); }
    return { error: 'kunde inte tolka prissidan – ' + err.message };
  }
  const byModel = {};
  for (const d of prices.diffs) (byModel[d.id] = byModel[d.id] || []).push(d);
  for (const [id, diffs] of Object.entries(byModel)) {
    const issue = priceIssue(id, diffs[0].name, diffs);
    try { issues[issue.key] = await ensureIssue({ title: issue.title, body: issue.body }, issue.key); }
    catch (e) { console.error(`  Priskontrollen: ${e.message}`); }
  }
  return prices;
}

module.exports = { checkPrices, runModelCheck, compareModels, usedModels, summarizeCaps, newModelIssue, missingModelIssue, baseId, ensureIssue };
