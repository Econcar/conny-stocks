// Enhetstester för modellkatalogen (shared/ai-models.js – delas av appen och motorn) och
// motorns modellval per jobb (engine/lib/anthropic.js).
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const M = require('../shared/ai-models.js');

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test('proxyns modellista = katalogen', () => {
  const src = fs.readFileSync(new URL('../functions/api/models.js', import.meta.url), 'utf8');
  const allowed = [...src.matchAll(/'(claude-[a-z0-9-]+)'/g)].map(m => m[1]);
  assert.deepEqual([...new Set(allowed)].sort(), M.AI_MODELS.map(m => m.id).sort());
});

test('priser: Sonnet 5 $2/$10, billigare cache på Opus 5.5, Haiku 5.5 dyrare över 100k', () => {
  near(M.aiCostUsd('claude-sonnet-5', { input_tokens: 1e6, output_tokens: 1e6 }), 12);
  near(M.aiCostUsd('claude-opus-5-5', { cache_read_input_tokens: 1e6 }), 0.2);   // 0,05 × $4
  near(M.aiCostUsd('claude-fable-5-2', { cache_read_input_tokens: 1e6 }), 0.2);  // 0,025 × $8
  near(M.aiCostUsd('claude-haiku-5-5', { input_tokens: 50000, output_tokens: 1000 }), (50000 * 0.1 + 1000 * 0.5) / 1e6);
  near(M.aiCostUsd('claude-haiku-5-5', { input_tokens: 150000, output_tokens: 1000 }), (150000 * 0.5 + 1000 * 2.5) / 1e6);
  near(M.aiCostUsd('okänd-modell', { input_tokens: 1e6 }), 3);                  // reservpris
  near(M.aiCostUsd('claude-sonnet-5', { server_tool_use: { web_search_requests: 3 } }), 0.03);
  assert.equal(M.aiPriceKnown('gemini-3.8-flash'), true);
});

test('tvingat verktyg bara där API:et tillåter det', () => {
  assert.deepEqual(M.aiRequestOptions('claude-sonnet-5', null, { forcedTool: 't' }).tool_choice, { type: 'tool', name: 't' });
  for (const id of ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2', 'claude-haiku-5-5'])
    assert.deepEqual(M.aiRequestOptions(id, null, { forcedTool: 't' }).tool_choice, { type: 'auto' }, id);
});

test('effort: bara nivåer modellen tar, tänkande på för äldre modeller utom med tvingat verktyg', () => {
  assert.deepEqual(M.aiRequestOptions('claude-haiku-4-5', 'high'), {});               // stöder inte effort
  assert.deepEqual(M.aiRequestOptions('claude-sonnet-4-6', 'xhigh'), {});             // saknar xhigh
  assert.deepEqual(M.aiRequestOptions('claude-sonnet-5', 'low'), { output_config: { effort: 'low' } });
  assert.deepEqual(M.aiRequestOptions('claude-opus-4-8', 'high'), { output_config: { effort: 'high' }, thinking: { type: 'adaptive' } });
  assert.equal(M.aiRequestOptions('claude-opus-4-8', 'high', { forcedTool: 't' }).thinking, undefined);
});

test('max_tokens får luft för tänkandet', () => {
  assert.equal(M.aiMaxTokens('claude-haiku-4-5', 800), 800);
  assert.equal(M.aiMaxTokens('claude-haiku-5-5', 1024), 4096);
  assert.equal(M.aiMaxTokens('claude-opus-5-5', 1024, 'max'), 16000);
  assert.equal(M.aiMaxTokens('claude-sonnet-5', 32000, 'high'), 32000);
  assert.equal(M.aiMaxTokens('claude-sonnet-4-6', 1024), 1024);                       // tänker bara med effort
});

// 2026-12-07: appens fyra analyser gick på Opus 5.5 Max med samma tak (32 000) som på Hög.
// 2026-12-11: genomlysningen kapades på Hög vid 32 000, så taket blev 64 000 och Extra hög och Max fick modellens högsta.
test('max_tokens: Extra hög och Max får dubbla utrymmet, aldrig mer än modellen tar emot', () => {
  for (const effort of ['xhigh', 'max']) assert.equal(M.aiMaxTokens('claude-opus-5-5', M.AI_LONG_OUTPUT, effort), 128000, effort);
  for (const effort of [null, 'low', 'medium', 'high']) assert.equal(M.aiMaxTokens('claude-opus-5-5', M.AI_LONG_OUTPUT, effort), 64000, String(effort));
  assert.equal(M.aiMaxTokens('claude-haiku-4-5', 100000), 64000);                      // Haiku 4.5 tar högst 64 000
  assert.equal(M.aiMaxTokens('claude-opus-5-5', 100000, 'max'), M.AI_MAX_OUTPUT);
  for (const m of M.AI_MODELS) for (const e of [null, ...m.efforts])
    assert.ok(M.aiMaxTokens(m.id, M.AI_LONG_OUTPUT, e) <= (m.maxOut || M.AI_MAX_OUTPUT), m.id + ' ' + e);
});

test('val: standard, eget val, ogiltigt val faller tillbaka', () => {
  const def = M.aiChoicesMerge(null);
  assert.deepEqual(def.news, { model: 'claude-haiku-5-5', effort: 'low', chosen: false });
  assert.deepEqual(def.cio, { model: 'claude-sonnet-5-6', effort: 'medium', chosen: false });
  const c = M.aiChoicesMerge([
    { id: 'news', model: 'claude-haiku-5-5', effort: 'low' },
    { id: 'cio', model: 'claude-opus-5-5', effort: null },          // standardnivå för Opus 5.5
    { id: 'risk', model: 'gpt-9', effort: 'high' },                 // okänd modell
    { id: 'deep', model: 'claude-sonnet-4-6', effort: 'xhigh' },    // nivån stöds inte
    { id: 'all', enabled: true }
  ]);
  assert.deepEqual(c.news, { model: 'claude-haiku-5-5', effort: 'low', chosen: true });
  assert.deepEqual(c.cio, { model: 'claude-opus-5-5', effort: null, chosen: true });
  assert.equal(c.risk.model, 'claude-sonnet-5-6');
  assert.deepEqual(c.deep, { model: 'claude-sonnet-4-6', effort: null, chosen: true });
});

test('varje analys har giltig standard och rekommendation', () => {
  for (const a of M.AI_ANALYSES) {
    assert.ok(M.aiModel(a.model), a.id + ' standard');
    assert.ok(M.aiModel(a.rec.model), a.id + ' rekommendation');
    if (a.effort) assert.ok(M.aiEffortOptions(a.model).includes(a.effort), a.id + ' effort');
    if (a.rec.effort) assert.ok(M.aiEffortOptions(a.rec.model).includes(a.rec.effort), a.id + ' rec-effort');
  }
});

test('motorn: appens val går före standardmodellen', () => {
  const { setModelChoices, pickModel } = require('../engine/lib/anthropic.js');
  assert.deepEqual(pickModel('engine-triage', 'claude-haiku-4-5'), { model: 'claude-haiku-4-5', effort: null });
  setModelChoices(M.aiChoicesMerge([{ id: 'news', model: 'claude-haiku-5-5', effort: 'low' }]));
  assert.deepEqual(pickModel('engine-triage', 'claude-haiku-4-5'), { model: 'claude-haiku-5-5', effort: 'low' });
  assert.deepEqual(pickModel('engine-risk', 'claude-sonnet-5', 'medium'), { model: 'claude-sonnet-5', effort: 'medium' });
  setModelChoices({});
});

test('motorn: utan eget val gäller katalogens modell och tankenivå', () => {
  const { pickModel, TRIAGE_MODEL, DEEP_MODEL } = require('../engine/lib/anthropic.js');
  const { CIO_MODEL } = require('../shared/cio.js');
  const model = { news: TRIAGE_MODEL, cio: CIO_MODEL };
  for (const a of M.AI_ANALYSES.filter(x => x.where === 'motor'))
    assert.deepEqual(pickModel(a.ctx, model[a.id] || DEEP_MODEL), { model: a.model, effort: a.effort }, a.id);
});

// 2026-12-07: ett val gjort innan kolumnerna fanns låg bara i webbläsaren – appen visade
// Sonnet 5.5 medan motorn körde Sonnet 5. Avstämningen ska skicka upp sådana val.
test('avstämning: lokalt val som saknas i molnet skickas upp', () => {
  const r = M.aiChoicesReconcile({ cio: { model: 'claude-sonnet-5-5', effort: 'high' } },
    [{ id: 'all', enabled: true, model: null, effort: null }, { id: 'cio', model: null, effort: null }]);
  assert.deepEqual(r.push, [{ id: 'cio', model: 'claude-sonnet-5-5', effort: 'high' }]);
  assert.deepEqual(r.rows, [{ id: 'cio', model: 'claude-sonnet-5-5', effort: 'high' }]);
});

test('avstämning: det nyaste valet gäller, lokalt utan tidsstämpel räknas som äldst', () => {
  const cloud = [{ id: 'risk', model: 'claude-opus-5-5', effort: 'high', updated_at: '2026-12-05T10:00:00Z' }];
  const older = M.aiChoicesReconcile({ risk: { model: 'claude-haiku-5-5', effort: null, at: '2026-12-01T00:00:00Z' } }, cloud);
  assert.deepEqual(older.push, []);
  assert.equal(older.rows[0].model, 'claude-opus-5-5');
  assert.deepEqual(older.local.risk, { model: 'claude-opus-5-5', effort: 'high', at: '2026-12-05T10:00:00Z' }); // speglas lokalt
  const noTime = M.aiChoicesReconcile({ risk: { model: 'claude-haiku-5-5', effort: null } }, cloud);
  assert.deepEqual(noTime.push, []);
  const newer = M.aiChoicesReconcile({ risk: { model: 'claude-haiku-5-5', effort: 'low', at: '2026-12-06T00:00:00Z' } }, cloud);
  assert.deepEqual(newer.push, [{ id: 'risk', model: 'claude-haiku-5-5', effort: 'low' }]);
});

test('avstämning: lika val, bara molnet, okända id', () => {
  const r = M.aiChoicesReconcile(
    { news: { model: 'claude-haiku-5-5', effort: null }, okänd: { model: 'claude-opus-5-5' } },
    [{ id: 'news', model: 'claude-haiku-5-5', effort: null, updated_at: '2026-12-07T19:21:36Z' },
     { id: 'deep', model: 'claude-sonnet-5-5', effort: null, updated_at: '2026-12-07T19:21:40Z' }]);
  assert.deepEqual(r.push, []);
  assert.deepEqual(r.rows.map(x => x.id).sort(), ['deep', 'news']);
  assert.deepEqual(Object.keys(r.local).sort(), ['deep', 'news']);      // okänt id tas bort lokalt
  assert.deepEqual(M.aiChoicesReconcile(null, null), { rows: [], push: [], local: {} });
});
