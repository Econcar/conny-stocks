// Enhetstester för modellkollen (engine/lib/models-check.js): nya/försvunna Claude-modeller.
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

process.env.GITHUB_TOKEN = 'test-token';
process.env.GITHUB_REPOSITORY = 'agare/repo';
const { compareModels, summarizeCaps, newModelIssue, missingModelIssue, ensureIssue, usedModels } = require('../engine/lib/models-check.js');

const m = (id, created, extra = {}) => ({ id, display_name: id, created_at: created + 'T00:00:00Z', ...extra });
const catalog = ['claude-haiku-4-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];

test('ny modell = saknas i katalogen och nyare än katalogens nyaste', () => {
  const api = [m('claude-haiku-4-5-20251001', '2025-10-01'), m('claude-sonnet-5-5', '2026-10-01'), m('claude-opus-5-5', '2026-11-01'),
               m('claude-opus-4-7', '2026-04-01'), m('claude-opus-6', '2026-12-04', { display_name: 'Claude Opus 6' })];
  const r = compareModels(api, catalog);
  assert.deepEqual(r.new_models.map(x => x.base_id), ['claude-opus-6']);   // Opus 4.7 är äldre → inget larm
  assert.equal(r.new_models[0].name, 'Claude Opus 6');
  assert.deepEqual(r.missing, []);                                          // datum-id:t matchar aliaset
  assert.equal(r.newest_known, '2026-11-01');
});

test('försvunnen modell: markeras med vilka analyser som använder den', () => {
  const r = compareModels([m('claude-sonnet-5-5', '2026-10-01'), m('claude-opus-5-5', '2026-11-01')], catalog,
    { 'claude-haiku-4-5': ['Nyhetstriage'] });
  assert.deepEqual(r.missing, [{ id: 'claude-haiku-4-5', name: 'Haiku 4.5', used_by: ['Nyhetstriage'] }]);
  assert.throws(() => compareModels([], catalog), /tom/);
});

test('vilka modeller analyserna använder: val eller standard', () => {
  const u = usedModels({ news: { model: 'claude-haiku-5-5' } });
  assert.deepEqual(u['claude-haiku-5-5'], ['Nyhetstriage', 'Översättning']);
  assert.ok(u['claude-sonnet-5-6'].includes('Riskbarometer'));
});

test('capabilities sammanfattas', () => {
  const caps = { thinking: { supported: true, types: { enabled: { supported: false }, adaptive: { supported: true } } },
    effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true }, xhigh: { supported: false }, max: { supported: true } },
    structured_outputs: { supported: true }, image_input: { supported: true } };
  assert.deepEqual(summarizeCaps(caps), { efforts: ['low', 'medium', 'high', 'max'], thinking: 'adaptiv', structured_outputs: true, image_input: true });
  assert.deepEqual(summarizeCaps(undefined).efforts, []);
});

test('ärende skapas en gång per modell', async () => {
  const issue = newModelIssue({ id: 'claude-opus-6', base_id: 'claude-opus-6', name: 'Claude Opus 6', released: '2026-12-04',
    max_input_tokens: 1e6, max_tokens: 128000, caps: { efforts: ['high'], thinking: 'adaptiv', structured_outputs: true } });
  assert.equal(issue.title, 'Ny Claude-modell: Claude Opus 6 (claude-opus-6)');
  assert.match(issue.body, /shared\/ai-models\.js/);
  const calls = [];
  const fetchWith = existing => async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', auth: init.headers.Authorization });
    if (init.method === 'POST') return { ok: true, json: async () => ({ html_url: 'https://github.com/agare/repo/issues/7' }) };
    return { ok: true, json: async () => existing };
  };
  assert.equal(await ensureIssue(issue, 'claude-opus-6', fetchWith([{ title: issue.title }])), 'finns redan');
  assert.ok(!calls.some(c => c.method === 'POST'));
  // Ett försvinnande-ärende för samma id räknas inte som dubblett av ett ny-modell-ärende.
  const gone = missingModelIssue({ id: 'claude-opus-6', name: 'Opus 6', used_by: ['CIO'] });
  assert.equal(await ensureIssue(gone, 'claude-opus-6', fetchWith([{ title: issue.title }])), 'https://github.com/agare/repo/issues/7');
  assert.ok(calls.every(c => c.url.startsWith('https://api.github.com/repos/agare/repo/') && c.auth === 'Bearer test-token'));
});
