// Enhetstester för priskontrollen (engine/lib/price-check.js): Anthropics prissida mot katalogen.
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { parsePricing, comparePrices, priceIssue, unreadableIssue } = require('../engine/lib/price-check.js');
const { AI_MODELS } = require('../shared/ai-models.js');

// Utdrag i prissidans format (pricing.md, december 2026).
const PAGE = `# Pricing

## Model pricing

The following table shows pricing for all Claude models:

| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |
| :---- | :---- | :---- | :---- | :---- | :---- |
| Claude Fable 5.2 | $8 / MTok | $10 / MTok | $16 / MTok | $0.20 / MTok<sup>1</sup> | $40 / MTok |
| Claude Mythos 5.2 ([limited availability](https://support.claude.com/x)) | $8 / MTok | $10 / MTok | $16 / MTok | $0.20 / MTok<sup>1</sup> | $40 / MTok |
| Claude Fable 5 | $10 / MTok | $12.50 / MTok | $20 / MTok | $1 / MTok | $50 / MTok |
| Claude Opus 5.6 | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok<sup>2</sup> | $20 / MTok |
| Claude Opus 5.5 | $4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok<sup>2</sup> | $20 / MTok |
| Claude Opus 4.8 | $5 / MTok | $6.25 / MTok | $10 / MTok | $0.50 / MTok | $25 / MTok |
| Claude Sonnet 5.6 | $2 / MTok | $2.50 / MTok | $4 / MTok | $0.10 / MTok<sup>2</sup> | $10 / MTok |
| Claude Sonnet 5.5 | $2 / MTok | $2.50 / MTok | $4 / MTok | $0.10 / MTok<sup>2</sup> | $10 / MTok |
| Claude Sonnet 5 | $2 / MTok<sup>3</sup> | $2.50 / MTok | $4 / MTok | $0.20 / MTok | $10 / MTok<sup>3</sup> |
| Claude Sonnet 4.6 | $3 / MTok | $3.75 / MTok | $6 / MTok | $0.30 / MTok | $15 / MTok |
| Claude Haiku 5.5 (for prompts up to 100,000 tokens) | $0.10 / MTok | $0.125 / MTok | $0.20 / MTok | $0.01 / MTok | $0.50 / MTok |
| Claude Haiku 5.5 (for prompts over 100,000 tokens) | $0.50 / MTok | $0.625 / MTok | $1 / MTok | $0.05 / MTok | $2.50 / MTok |
| Claude Haiku 4.5 | $1 / MTok | $1.25 / MTok | $2 / MTok | $0.10 / MTok | $5 / MTok |

*<sup>1 Cache hits …</sup>*

## Feature-specific pricing

| Model | Batch input | Batch output |
| Claude Opus 5.5 | $2 / MTok | $10 / MTok |
`;

test('prissidan tolkas: länkar, fotnoter och Haiku 5.5:s två rader', () => {
  const p = parsePricing(PAGE);
  assert.deepEqual(p['Claude Sonnet 5'], { in: 2, out: 10, cacheHit: 0.2 });
  assert.deepEqual(p['Claude Mythos 5.2 (limited availability)'], { in: 8, out: 40, cacheHit: 0.2 });
  assert.equal(p['Claude Haiku 5.5 (for prompts over 100,000 tokens)'].out, 2.5);
  assert.equal(p['Claude Opus 5.5'].in, 4);                 // inte batchpriset från tabellen längre ner
});

test('katalogen stämmer med sidan', () => {
  const r = comparePrices(parsePricing(PAGE), AI_MODELS);
  assert.deepEqual(r, { checked: 11, diffs: [], not_found: [] });
});

test('prisändring upptäcks, även för långa prompter och cachepris', () => {
  const page = PAGE.replace('| Claude Sonnet 5 | $2 / MTok<sup>3</sup> | $2.50 / MTok | $4 / MTok | $0.20 / MTok | $10 / MTok<sup>3</sup> |',
                            '| Claude Sonnet 5 | $3 / MTok | $3.75 / MTok | $6 / MTok | $0.30 / MTok | $15 / MTok |')
                    .replace('| $0.50 / MTok | $0.625 / MTok | $1 / MTok | $0.05 / MTok | $2.50 / MTok |', '| $0.40 / MTok | $0.5 / MTok | $1 / MTok | $0.04 / MTok | $2 / MTok |');
  const r = comparePrices(parsePricing(page), AI_MODELS);
  assert.deepEqual(r.diffs.map(d => `${d.id}:${d.field}:${d.catalog}→${d.page}`).sort(), [
    'claude-haiku-5-5:long.in:0.5→0.4', 'claude-haiku-5-5:long.out:2.5→2',
    'claude-sonnet-5:in:2→3', 'claude-sonnet-5:out:10→15'].sort());   // cache 0,1× oförändrat
  const issue = priceIssue('claude-sonnet-5', 'Sonnet 5', r.diffs.filter(d => d.id === 'claude-sonnet-5'));
  assert.equal(issue.key, 'claude-sonnet-5 → in $3, ut $15');
  assert.equal(issue.title, 'Ändrat Claude-pris: Sonnet 5 (claude-sonnet-5 → in $3, ut $15)');
  assert.match(issue.body, /\| in \| \$2 \| \$3 \|/);
});

test('kolumnordningen spelar ingen roll', () => {
  const swapped = PAGE.replace('| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |',
    '| Model | Output tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Base input tokens |');
  // Med bytta rubriker men oförändrade rader ska in/ut byta plats – alltså tolkas rubrikerna.
  assert.deepEqual(parsePricing(swapped)['Claude Opus 5.5'], { in: 20, out: 4, cacheHit: 0.2 });
});

test('ändrat format → fel (oläslig sida), inte påhittade prisskillnader', () => {
  assert.throws(() => parsePricing('# Pricing\n\nInga tabeller här.'), /Model pricing/);
  assert.throws(() => parsePricing(PAGE.replace('Base input tokens', 'Input')), /kolumnerna/);
  const few = PAGE.split('\n').filter(l => !/Claude (Opus|Sonnet|Haiku|Fable 5 )/.test(l)).join('\n');
  assert.throws(() => comparePrices(parsePricing(few), AI_MODELS), /format/);
  assert.equal(unreadableIssue('x').key, 'prissidan');
});
