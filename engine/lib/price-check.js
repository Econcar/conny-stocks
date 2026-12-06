// Priskontrollen: läser Anthropics prissida (Markdown-versionen, pricing.md) och jämför
// priserna med katalogen i shared/ai-models.js. Körs av modellkollen (models-check.js).
// Tabellen tolkas efter kolumnrubrikernas namn, inte position – en ny kolumn ska inte
// ge felaktiga priser. Hittas för få av katalogens modeller räknas sidan som oläslig
// (formatet har ändrats) i stället för att larma om påhittade prisskillnader.

const PRICING_URL = 'https://platform.claude.com/docs/en/about-claude/pricing.md';

const money = cell => {
  const m = String(cell || '').match(/\$\s*([\d.,]+)/);
  return m ? Number(m[1].replace(/,/g, '')) : null;
};
// "Claude Mythos 5.2 ([limited availability](…))<sup>1</sup>" → "Claude Mythos 5.2 (limited availability)"
const cleanName = cell => String(cell || '').replace(/<[^>]+>/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/\s+/g, ' ').trim();

// → { 'Claude Opus 5.5': { in, out, cacheHit }, 'Claude Haiku 5.5 (for prompts up to …)': … }
function parsePricing(md) {
  const lines = String(md || '').replace(/\r/g, '').split('\n');
  const start = lines.findIndex(l => /^#{1,3}\s+Model pricing\s*$/i.test(l.trim()));
  if (start < 0) throw new Error('rubriken "Model pricing" saknas');
  const split = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  let i = start + 1;
  while (i < lines.length && !lines[i].trim().startsWith('|')) i++;
  if (i >= lines.length) throw new Error('pristabellen saknas');
  const head = split(lines[i]).map(h => h.toLowerCase());
  const col = re => head.findIndex(h => re.test(h));
  const cIn = col(/base input/), cOut = col(/output/), cHit = col(/cache hits/);
  if (cIn < 0 || cOut < 0) throw new Error('kolumnerna för in-/utpris saknas: ' + head.join(' | '));
  const out = {};
  for (i += 2; i < lines.length && lines[i].trim().startsWith('|'); i++) {
    const c = split(lines[i]);
    const name = cleanName(c[0]);
    const p = { in: money(c[cIn]), out: money(c[cOut]), cacheHit: cHit >= 0 ? money(c[cHit]) : null };
    if (name && p.in != null && p.out != null) out[name] = p;
  }
  return out;
}

// Katalogmodellens rader på sidan: "Claude <namn>" (Haiku 5.5 har två – upp till/över 100k).
function pageRows(parsed, m) {
  const base = 'Claude ' + m.name;
  const rows = Object.entries(parsed).filter(([n]) => n === base || n.startsWith(base + ' ('));
  const normal = rows.find(([n]) => n === base || /up to/i.test(n));
  const long = rows.find(([n]) => /over/i.test(n));
  return { normal: normal && normal[1], long: long && long[1] };
}

const r3 = v => Math.round(v * 1000) / 1000;

// → { checked, diffs: [{ id, name, field, catalog, page }], not_found: [id] }
function comparePrices(parsed, models) {
  const diffs = [], notFound = [];
  let checked = 0;
  for (const m of models) {
    const { normal, long } = pageRows(parsed, m);
    if (!normal) { notFound.push(m.id); continue; }
    checked++;
    const d = (field, catalog, page) => {
      if (catalog == null || page == null || Math.abs(catalog - page) < 1e-9) return;
      diffs.push({ id: m.id, name: m.name, field, catalog, page });
    };
    d('in', m.in, normal.in);
    d('out', m.out, normal.out);
    if (normal.cacheHit != null && normal.in) d('cacheRead', m.cacheRead, r3(normal.cacheHit / normal.in));
    if (m.long || long) {
      d('long.in', m.long && m.long.in, long && long.in);
      d('long.out', m.long && m.long.out, long && long.out);
    }
  }
  if (checked < Math.min(3, models.length)) {
    throw new Error(`hittade bara ${checked} av katalogens ${models.length} modeller – sidans format har troligen ändrats`);
  }
  return { checked, diffs, not_found: notFound };
}

async function fetchPricing(fetchImpl = fetch) {
  const res = await fetchImpl(PRICING_URL, { headers: { 'User-Agent': 'conny-stocks-engine', Accept: 'text/markdown, text/plain' } });
  if (!res.ok) throw new Error(`prissidan svarade ${res.status}`);
  return res.text();
}

const FIELD_SV = { in: 'in', out: 'ut', cacheRead: 'cache-läsning (×in)', 'long.in': 'in >100k', 'long.out': 'ut >100k' };
const fmtVal = (field, v) => field === 'cacheRead' ? `${v}×` : `$${v}`;

// Ett ärende per modell och nya prisnivå – samma ändring larmar bara en gång.
function priceIssue(id, name, diffs) {
  const key = `${id} → ${diffs.map(d => `${FIELD_SV[d.field] || d.field} ${fmtVal(d.field, d.page)}`).join(', ')}`;
  return {
    key,
    title: `Ändrat Claude-pris: ${name} (${key})`,
    body: [
      `Priskontrollen i motorn ser att Anthropics prislista (${PRICING_URL.replace(/\.md$/, '')}) inte stämmer med appens katalog (\`shared/ai-models.js\`).`,
      '',
      '| Fält | I appen | På prissidan |', '|---|---|---|',
      ...diffs.map(d => `| ${FIELD_SV[d.field] || d.field} | ${fmtVal(d.field, d.catalog)} | ${fmtVal(d.field, d.page)} |`),
      '',
      '**Att göra:** be Claude Code uppdatera priset i `shared/ai-models.js`. Fram till dess räknar kostnadsloggen med det gamla priset.',
      '',
      '_Skapat automatiskt av motorn (engine/lib/price-check.js)._'
    ].join('\n')
  };
}

function unreadableIssue(message) {
  return {
    key: 'prissidan',
    title: 'Priskontrollen kan inte läsa Anthropics prissida (prissidan)',
    body: [
      `Priskontrollen kunde inte tolka ${PRICING_URL}: **${message}**.`,
      '',
      'Sidans format har troligen ändrats. Modellkollen fungerar som vanligt, men prisändringar upptäcks inte förrän `engine/lib/price-check.js` anpassats – be Claude Code titta på det.',
      '',
      '_Skapat automatiskt av motorn (engine/lib/price-check.js)._'
    ].join('\n')
  };
}

module.exports = { PRICING_URL, parsePricing, comparePrices, fetchPricing, priceIssue, unreadableIssue };
