// Enhetstester för motorns AI-anrop (engine/lib/anthropic.js) och den dagliga CIO-analysen
// (engine/lib/cio.js). Allt nätverk är låtsat – inget anrop når Anthropic eller Supabase.
// Bakgrund: ett kapat svar sparades utan markering och styrde sedan resten av AI-flödet.
// Körs med:  node --test test/
import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

process.env.SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
process.env.ANTHROPIC_API_KEY = 'test-key';
process.env.ENGINE_APP_URL = 'http://app.test';
for (const k of Object.keys(process.env)) if (/^ENGINE_.*MODEL$/.test(k)) delete process.env[k];

const { synthesize, extract, setModelChoices } = require('../engine/lib/anthropic.js');
const { runCioAnalysis } = require('../engine/lib/cio.js');
const { runMegatrends } = require('../engine/lib/megatrends.js');
const { aiChoicesMerge } = require('../shared/ai-models.js');

const realError = console.error, realLog = console.log;
let logged, usageRows, saved, sentToClaude, reply, fred, history;

// Ett strömmat Claude-svar. opts.text eller opts.tool (argumenten som JSON-text), stop = null → avbruten ström.
function sse({ text = '', tool = null, stop = 'end_turn', out = 1000, error = null, breakWith = null } = {}) {
  const ev = [{ type: 'message_start', message: { usage: { input_tokens: 10000, output_tokens: 1 } } }];
  ev.push({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }, { type: 'ping' });
  if (text) ev.push({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    ...text.match(/[\s\S]{1,40}/g).map(t => ({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: t } })));
  if (tool != null) ev.push({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't1', name: 'x', input: {} } },
    ...(tool.match(/[\s\S]{1,17}/g) || []).map(t => ({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: t } })));
  if (error) ev.push({ type: 'error', error });
  else if (stop) ev.push({ type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: out } }, { type: 'message_stop' });
  const bytes = new TextEncoder().encode(ev.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
  return new Response(new ReadableStream({
    start(c) { // i bitar som inte följer radsluten, som på riktigt
      for (let i = 0; i < bytes.length; i += 101) c.enqueue(bytes.slice(i, i + 101));
      if (!breakWith) c.close();
    },
    pull(c) { if (breakWith) c.error(new Error(breakWith)); }
  }), { headers: { 'content-type': 'text/event-stream' } });
}

const HEL = '# 1. Taktisk Allokering & Regim\nÖvervikt likvider.\n\n# 5. Sektorer\nFörsvar.\n\n# 7. Så gör du i Sverige (Avanza, ISK)\n- Behåll.';

const RÅD = { regime: 'Likviditetsåtstramning', equities: 'UNDERVIKT', rates_short: 'ÖVERVIKT', rates_long: 'UNDERVIKT', gold: 'NEUTRAL', cash: 'ÖVERVIKT', usd_hedge: 'NEJ',
  overweight_sectors: ['Försvar'], underweight_sectors: ['Fastigheter'] };
const BLOCK = `\n\n<allocation>${JSON.stringify(RÅD)}</allocation>`;

beforeEach(() => {
  logged = []; usageRows = []; saved = []; sentToClaude = []; reply = () => sse({ text: HEL + BLOCK }); fred = { value: 3.7, date: '2026-09-01' }; history = [];
  console.error = (...a) => logged.push(a.join(' '));
  console.log = () => {};
  setModelChoices({});
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url);
    const json = (x, status = 200) => new Response(JSON.stringify(x), { status });
    if (url.startsWith('https://api.anthropic.com/')) { sentToClaude.push(JSON.parse(opts.body)); return reply(); }
    if (url.includes('/rest/v1/ai_usage')) { usageRows.push(JSON.parse(opts.body)); return json({}); }
    if (url.includes('/rest/v1/cio_analysis') && opts.method === 'POST') { saved.push(JSON.parse(opts.body)); return json({}); }
    if (url.includes('/rest/v1/cio_analysis')) return history ? json(history) : json({ message: 'nere' }, 503);
    if (url.includes('/rest/v1/megatrends') && opts.method === 'POST') { saved.push(JSON.parse(opts.body)); return json({}); }
    if (url.includes('/rest/v1/themes')) return json([{ id: 'ai', name: 'AI', keywords: ['ai'] }]);
    if (url.includes('/rest/v1/megatrends')) return json([{ date: '2026-12-06', name: 'AI', analysis: 'x' }]);
    if (url.includes('/rest/v1/signals')) return json([{ summary: 'Tullar höjs', source: 'rss', impact_score: 0.5, published_at: new Date().toISOString() }]);
    if (url.includes('/api/fred')) return fred ? json(fred) : json({ error: 'ingen data' }, 404);
    if (url.includes('/api/yahoo')) return json({ spark: { result: new URL(decodeURIComponent(url.split('url=')[1])).searchParams.get('symbols').split(',').map(symbol =>
      ({ symbol, response: [{ meta: { regularMarketPrice: 5 }, indicators: { quote: [{ close: Array(100).fill(5) }] } }] })) } });
    if (url.includes('/api/rates')) return json({ fed: { low: 3.75, high: 4, effr: 3.9 }, riksbank: { rate: 2 }, ecb: { rate: 2.65 },
      se: Object.fromEntries(['tbill_1m', 'tbill_3m', 'tbill_6m', 'gov_2y', 'gov_5y', 'gov_10y'].map(k => [k, { rate: 2, date: '2026-12-04' }])) });
    if (url.includes('/api/scb')) return json({ value: [1.9], dimension: { Tid: { category: { label: { x: '2026M11' } } } } });
    throw new Error('oväntat anrop: ' + url);
  };
});
test.after(() => { console.error = realError; console.log = realLog; });

test('en hel CIO-analys sparas, med komplett underlag', async () => {
  const info = await runCioAnalysis();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].analysis, HEL);
  assert.deepEqual(saved[0].snapshot.missing_data, []);
  assert.equal(saved[0].snapshot.central_banks_and_inflation.us_cpi_yoy_pct.value, 3.7);
  assert.equal(info.model, 'claude-sonnet-5-6');
  assert.ok(!sentToClaude[0].messages[0].content.includes('Saknat underlag'));
});

test('råden sparas i fast form och skickas med till nästa dags analys', async () => {
  const day = d => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
  // Dagens rad finns redan (körningen görs om), gårdagens saknar råd och den i förrgår har dem.
  history = [{ date: day(0), allocation: { ...RÅD, gold: 'ÖVERVIKT' }, readings: { vix: 1 } }, { date: day(1), allocation: null, readings: null },
    { date: day(2), allocation: { ...RÅD, gold: 'UNDERVIKT', overweight_sectors: ['Finans'] }, readings: { vix: 21 } }];
  const info = await runCioAnalysis();
  const sent = JSON.parse(sentToClaude[0].messages[0].content.split('<underlag>')[1].split('</underlag>')[0]);
  assert.deepEqual(sent.previous, history[2]);
  assert.ok(sentToClaude[0].messages[0].content.includes(`**Ändrat sedan ${day(2)}:**`));
  assert.equal(saved[0].analysis, HEL, 'blocket ska inte ligga kvar i texten');
  assert.deepEqual(saved[0].snapshot.allocation, RÅD);
  assert.equal(saved[0].snapshot.readings.vix, 5);
  assert.deepEqual(info.changes, [{ what: 'Guld', from: 'UNDERVIKT', to: 'NEUTRAL' }, { what: 'Försvar', from: 'NEUTRAL', to: 'ÖVERVIKT' }, { what: 'Finans', from: 'ÖVERVIKT', to: 'NEUTRAL' }]);
});

test('utan läsbara råd, eller utan förra analysen, sparas analysen ändå', async () => {
  reply = () => sse({ text: HEL });
  const info = await runCioAnalysis();
  assert.deepEqual([saved[0].analysis, saved[0].snapshot.allocation, saved[0].snapshot.previous, info.changes], [HEL, null, null, null]);
  assert.ok(logged.some(l => /råden i fast form \(<allocation>\) saknas/.test(l)), logged.join('|'));
  history = null; logged = []; reply = () => sse({ text: HEL + BLOCK });
  await runCioAnalysis();
  assert.deepEqual(saved[1].snapshot.allocation, RÅD);
  assert.ok(logged.some(l => /förra analysen kunde inte läsas: .*503/.test(l)), logged.join('|'));
});

test('kapad, avbruten eller ofullständig CIO-analys sparas inte – men kostnaden loggas', async () => {
  const cases = [
    [{ text: HEL, stop: 'max_tokens', out: 32000 }, /kapades av längdgränsen/],      // kapad mitt i sektion 7
    [{ text: '', stop: 'max_tokens', out: 32000 }, /kapades av längdgränsen/],       // allt gick åt till tänkandet
    [{ text: HEL.split('# 7.')[0], stop: 'end_turn' }, /sektion 7 saknas/],
    [{ text: HEL, stop: 'refusal' }, /slutade i förtid \(refusal\)/],
    [{ text: '', stop: 'end_turn' }, /tomt svar/],
    [{ text: HEL, stop: null }, /tog slut innan svaret var klart/],
    [{ text: HEL, error: { type: 'overloaded_error', message: 'Overloaded' } }, /avbröts: Overloaded/],
    [{ text: HEL, stop: null, breakWith: 'ECONNRESET' }, /bröts: ECONNRESET/]
  ];
  for (const [answer, why] of cases) {
    usageRows = []; saved = [];
    reply = () => sse(answer);
    await assert.rejects(runCioAnalysis(), why);
    assert.equal(saved.length, 0, 'sparades ändå: ' + why);
    assert.equal(usageRows.length, 1, 'kostnaden loggades inte: ' + why);
    assert.equal(usageRows[0].context, 'engine-cio');
    assert.ok(usageRows[0].cost_usd > 0);
  }
});

test('CIO-analysen får samma utrymme som i appen, dubbelt på Max', async () => {
  await runCioAnalysis();
  setModelChoices(aiChoicesMerge([{ id: 'cio', model: 'claude-sonnet-5-5', effort: null }]));
  await runCioAnalysis();
  setModelChoices(aiChoicesMerge([{ id: 'cio', model: 'claude-opus-5-5', effort: 'max' }]));
  await runCioAnalysis();
  assert.deepEqual(sentToClaude.map(b => [b.model, b.max_tokens]),
    [['claude-sonnet-5-6', 64000], ['claude-sonnet-5-5', 64000], ['claude-opus-5-5', 128000]]);
  assert.ok(sentToClaude.every(b => b.stream === true));
});

test('luckor i underlaget loggas, sparas och skickas till modellen', async () => {
  fred = null;
  await runCioAnalysis();
  assert.deepEqual(saved[0].snapshot.missing_data, ['USA:s inflation (KPI)', 'USA:s kärninflation']);
  assert.ok(logged.some(l => /underlaget saknar USA:s inflation \(KPI\), USA:s kärninflation/.test(l)), logged.join('|'));
  assert.match(sentToClaude[0].messages[0].content, /egen rad i sektion 2 som börjar med "\*\*Saknat underlag:\*\*"/);
});

// Hela motorn som egen process, med fetch utbytt innan något laddas. Misslyckas CIO-analysen ska
// processen sluta med kod 1 (röd körning och mejl från GitHub) och jobbet inte noteras som kört.
test('en misslyckad CIO-analys gör körningen röd, en lyckad noteras i schemat', () => {
  const run = stop => {
    const stub = `globalThis.fetch = async (url, o = {}) => {
      url = String(url); const j = x => new Response(JSON.stringify(x));
      if (url.startsWith('https://api.anthropic.com/')) return new Response([
        { type: 'message_start', message: { usage: { input_tokens: 1, output_tokens: 1 } } },
        { type: 'content_block_delta', delta: { type: 'text_delta', text: '# 7. Så gör du i Sverige' } },
        { type: 'message_delta', delta: { stop_reason: '${stop}' }, usage: { output_tokens: 9 } }].map(e => 'data: ' + JSON.stringify(e) + '\\n').join(''));
      if (o.method) console.log(o.method, url.split('/rest/v1/')[1]);
      if (url.includes('/api/yahoo')) return j({ spark: { result: [{ symbol: '^VIX', response: [{ meta: { regularMarketPrice: 5 } }] }] } });
      return j([]);
    };`;
    const r = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(stub),
      fileURLToPath(new URL('../engine/run.js', import.meta.url)), '--cio-only'], { encoding: 'utf8', timeout: 30000 });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const cut = run('max_tokens');
  assert.equal(cut.code, 1, cut.out);
  assert.match(cut.out, /CIO-analys misslyckades: svaret kapades av längdgränsen – dagens analys sparas inte, den förra ligger kvar/);
  assert.ok(!/POST cio_analysis|PATCH engine_settings/.test(cut.out), cut.out);
  const ok = run('end_turn');
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /POST cio_analysis/);
  assert.match(ok.out, /PATCH engine_settings\?id=eq\.cio/);
});

test('extract: verktygets argument sätts ihop ur strömmen', async () => {
  const want = { companies: [{ name: 'Åäö "AB"', direction: 'gynnas' }], analysis: 'Rad 1\nRad 2' };
  reply = () => sse({ tool: JSON.stringify(want), stop: 'tool_use' });
  const r = await extract('p', { name: 'x' }, { context: 'engine-megatrends' });
  assert.deepEqual(r, { input: want, model: 'claude-sonnet-5-6' });
  assert.equal(usageRows[0].context, 'engine-megatrends');
  assert.deepEqual(sentToClaude[0].tool_choice, { type: 'auto' });
  assert.match(sentToClaude[0].messages[0].content, /anropa verktyget x\./);
  reply = () => sse({ tool: '', stop: 'tool_use' });                            // verktyg utan argument
  assert.deepEqual((await extract('p', { name: 'x' })).input, {});
});

test('extract: kapat eller saknat verktygsanrop ger rätt orsak, och kostnaden loggas', async () => {
  for (const [answer, why] of [
    [{ tool: '{"companies":[{"name":"AB', stop: 'max_tokens' }, /kapades av längdgränsen \(4096 tokens\)/],
    [{ text: '', stop: 'max_tokens' }, /kapades av längdgränsen/],
    [{ text: 'Jag svarar i text.', stop: 'end_turn' }, /Inget tool_use-svar/],
    [{ tool: '{trasig', stop: 'tool_use' }, /gick inte att tolka/]
  ]) {
    usageRows = [];
    reply = () => sse(answer);
    await assert.rejects(extract('p', { name: 'x' }), why);
    assert.equal(usageRows.length, 1);
  }
});

test('synthesize lämnar stop_reason vidare', async () => {
  reply = () => sse({ text: ' Läget: lugnt. ', stop: 'max_tokens' });
  assert.deepEqual(await synthesize('p', { context: 'engine-risk', maxTokens: 4096 }), { text: 'Läget: lugnt.', model: 'claude-sonnet-5-6', stop_reason: 'max_tokens' });
  assert.ok(logged.some(l => /engine-risk.*kapades av max_tokens/.test(l)));
});

// 2026-11-29 föll ett tema med "troligen avklippt svar", men det hade bara använt 1 056 av 4 096
// tokens: modellen hade lämnat fältet tomt. Felet ska säga vad som hände.
test('megatrender: större tak, och tomt fält skiljs från kapat svar', async () => {
  reply = () => sse({ tool: JSON.stringify({ companies: [], analysis: '' }), stop: 'tool_use' });
  await runMegatrends();
  assert.equal(sentToClaude[0].max_tokens, 16000);
  assert.ok(logged.some(l => /AI misslyckades: modellen lämnade analysfältet tomt/.test(l)), logged.join('|'));
  logged = [];
  reply = () => sse({ tool: '{"companies":[', stop: 'max_tokens' });
  await runMegatrends();
  assert.ok(logged.some(l => /AI misslyckades: svaret kapades av längdgränsen \(16000 tokens\)/.test(l)), logged.join('|'));
  assert.equal(saved.length, 0);
  reply = () => sse({ tool: JSON.stringify({ companies: [{ name: 'A' }], analysis: 'Bra. Utsikt: stark' }), stop: 'tool_use' });
  await runMegatrends();
  assert.equal(saved[0].analysis, 'Bra. Utsikt: stark');
});
