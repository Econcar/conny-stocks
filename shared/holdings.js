// Vad ett innehav egentligen innehåller: tillgångsslag, sektorer, valutor och bolag. En fond räknas efter
// sitt innehåll, inte som ett eget papper. Innan det fanns hamnade alla fonder under "okänd sektor",
// och en kort räntefond räknades inte som likviditet.
// Ren JS utan nätverk, så att reglerna går att enhetstesta (test/holdings.test.mjs). Laddas av appen:
//   <script src="shared/holdings.js">   efter shared/sectors.js. Uppgifterna hämtas i js/holdings.js.
//
// Uppgifterna om ett innehav kommer från två håll:
//   inst  = Avanzas post för ISIN-koden (avanzaInstrument), eller null. Säger vad det är för slags papper,
//           och för fonder även typ, kategori, sektorer, länder och de 25 största innehaven.
//   yahoo = { quoteType, sector, industry, mix } ur /api/quote. mix = { stock, bond, sectors, top } finns för
//           fonder och börshandlade fonder: aktie- och räntedel, sektorer och de tio största innehaven.

const HOLDING_SECTORS = typeof module !== 'undefined' && module.exports ? require('./sectors').SECTOR_MAP : SECTOR_MAP;

// Samma namn som i CIO-analysens råd (CIO_CLASSES i shared/cio.js), plus det som analysen inte har råd om.
const ASSET_CLASSES = ['Aktier', 'Korta räntor', 'Långa räntor', 'Guld', 'Likvider', 'Företagsobligationer', 'Råvaror', 'Krypto', 'Alternativt', 'Hävstång', 'Okänt'];

// ── Sektor- och bolagsnamn ──
const AVANZA_SECTOR = { 'Sjukvård': 'Hälsovård', 'Konsument, cyklisk': 'Konsument', 'Konsument, stabil': 'Dagligvaror', 'Allmännyttigt': 'Kraftförsörjning' };
const letters = s => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
// Yahoos "Financial Services" eller "financial_services" → Finans. Branschen går före sektorn: Saab → Försvar.
function sectorName(sector, industry) {
  const by = key => v => v && Object.keys(HOLDING_SECTORS).find(k => letters(HOLDING_SECTORS[k][key]) === letters(v));
  return by('industry')(industry) || by('sector')(sector) || null;
}

// Samma bolag har olika ticker på olika börser, och Avanza och Yahoo skriver namnet olika.
// "Novo Nordisk A/S" (ADR och Köpenhamn) och "Novo Nordisk B" blir alla "novonordisk". Bolagsformer, aktieslag
// och allmänna ord räknas inte. Hela nyckeln måste vara lika, annars blir Volvo och Volvo Cars samma bolag.
// Mätt 2026-12-08 på de 257 vanligaste bolagen i 392 fonder, Avanzas namn mot Yahoos för samma ISIN: 256 lika.
// avanza = namnet kommer från Avanza, som förkortar några svenska bolag. Yahoos "SEB SA" är franskt och gör kastruller.
const NAME_NOISE = new Set(('ab publ abp aktiebolag aktiebolaget telefonaktiebolaget lm inc incorporated corp corporation co company ltd limited plc asa oyj oy sa nv ag se spa kgaa ' +
  'aktiengesellschaft holding holdings group the and of bank class cl ser adr ads sdb pref pfd stam ord ordinary registered shares shs non voting reit mines fastighets fastighetsbolaget investment svenska l').split(' '));
const NAME_ALIAS = { seb: 'skandinaviskaenskildabanken', sca: 'cellulosasca', hm: 'hmhennesmauritz', mtg: 'moderntimesmtg' };
function companyKey(name, avanza) {
  const all = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ø/g, 'o').replace(/æ/g, 'ae').replace(/ß/g, 'ss')
    .replace(/\ba\/s\b|\bs\.p\.a\b|\bn\.v\b|\bs\.a\b|\bs\.e\b/g, ' ').split(/[^a-z0-9]+/).filter(Boolean);
  const words = all.filter(w => !NAME_NOISE.has(w));
  if (words.length > 1 && /^[a-h]$/.test(words[words.length - 1])) words.pop(); // aktieslaget
  const key = (words.length ? words : all).join('');
  return (avanza && NAME_ALIAS[key]) || key;
}

// ── Avanzas post ──
// hit = träffen ur fondsöket på ISIN, guide = fondguiden (bara fonder). Det som behövs, i kompakt form för cachen.
function avanzaInstrument(hit, guide) {
  if (!hit) return null;
  const pairs = (list, key) => (list || []).filter(x => x[key] && x.y > 0).map(x => [x[key], Math.round(x.y * 100) / 100]);
  return { kind: hit.type, id: hit.orderBookId, name: hit.title,
    ...(guide && guide.fundType ? { fund: { type: guide.fundType, cat: guide.categories || [], sectors: pairs(guide.sectorChartData, 'name'), countries: pairs(guide.countryChartData, 'countryCode'),
      top: (guide.holdingChartData || []).filter(x => x.type === 'HOLDING_TYPE_EQUITY' && x.y > 0).map(x => [x.name, x.isin || null, Math.round(x.y * 100) / 100]),
      fee: guide.productFee != null ? guide.productFee : null, risk: guide.risk != null ? guide.risk : null, date: guide.portfolioDate || null } } : {}) };
}

// ── Tillgångsslaget ──
const MINERS = /min(er|ing)|gruv|producer|bolag|equit|aktie/i;
// Certifikat, ETC:er och övriga fonder går bara att känna igen på namnet.
function classByName(name) {
  if (/\b(bull|bear|turbo|warrant|mini (long|short|future))\b|\bx\d{1,2}\b|\b\d{1,2}x\b|leverag|hävstång/i.test(name)) return 'Hävstång';
  if (/bitcoin|ethereum|solana|crypto|krypto|\bbtc|\bxrp\b/i.test(name)) return 'Krypto';
  if (MINERS.test(name)) return null;
  if (/guld|gold|ädelmetall|precious/i.test(name)) return 'Guld';
  return /silver|platin|pallad|olja|\boil\b|brent|\bwti\b|naturgas|natural gas|koppar|copper|råvar|commodit|\bmetal/i.test(name) ? 'Råvaror' : null;
}
// Räntor: korta är i praktiken likviditet, företagsobligationer har kreditrisk, resten är känsliga för räntan.
function rateClass(name, cat = '') {
  if (/\bcat(astrophe)? bond/i.test(name)) return 'Alternativt';
  if (/kort|likvid|penningmarknad|short|money market|overnight|0-[1-3] ?y|1-3 ?y/i.test(name + ' ' + cat)) return 'Korta räntor';
  return /företag|high yield|\bhy\b|corp|kredit|credit|\bfrn\b|floating|emerging/i.test(name) || /företag|högrisk|flexibel|tillväxt|östeuropa|asien/i.test(cat) ? 'Företagsobligationer' : 'Långa räntor';
}
// Blandfondens aktiedel när Yahoo inte har den: talet i namnet (Avanza 75), annars kategorins mitt.
function mixedEquityShare(name, cat) {
  const inName = !/generation|sparmål|20\d\d/i.test(name) && name.match(/\b(20|25|30|40|50|60|70|75|80|90)\b/);
  if (inName) return +inName[1] / 100;
  const year = (cat.match(/Generation (\d{4})/) || [])[1];
  if (year) return Math.min(0.9, Math.max(0.35, 0.35 + (year - 2016) * 0.025));
  return /aggressiv/i.test(cat) ? 0.8 : /försiktig/i.test(cat) ? 0.25 : 0.5;
}

const COUNTRY_CURRENCY = { US: 'USD', SE: 'SEK', GB: 'GBP', JP: 'JPY', CH: 'CHF', DK: 'DKK', NO: 'NOK', CA: 'CAD',
  ...Object.fromEntries('DE FR NL IT ES FI BE AT IE PT GR LU EE LV LT SK SI MT CY HR'.split(' ').map(c => [c, 'EUR'])) };
const HEDGED = /säkrad|hedg|\(h[- ]?sek\)|h-sek|sek[- ]h\b/i;

// → { kind, classes, sectors, currencies, companies, label, estimated }. Andelarna är av innehavet och
//   summerar till högst 1: { Aktier: 0.75, 'Långa räntor': 0.25 }. sectors gäller aktiedelen.
//   companies = [{ name, isin, share }]: bolaget självt, eller fondens största aktier.
//   estimated = fördelningen är en uppskattning (blandfond som Yahoo saknar uppgifter om).
function holdingContent(name, currency, inst, yahoo) {
  const y = yahoo || {}, cur = currency || 'okänd', official = (inst && inst.name) || name || '', fund = inst && inst.fund, kind = inst && inst.kind;
  const mix = y.mix && y.mix.stock + y.mix.bond > 0.5 ? { ...y.mix, equity: Math.min(1, Math.max(0, y.mix.stock / (y.mix.stock + y.mix.bond))) } : null;
  const out = (kind, classes, label, more = {}) => ({ kind, classes, sectors: {}, currencies: { [cur]: 1 }, companies: [], label, estimated: false, ...more });
  const scale = (pairs, k) => Object.fromEntries(pairs.map(([n, v]) => [n, v * k]));
  const sumBy = pairs => pairs.reduce((m, [k, v]) => { m[k] = (m[k] || 0) + v; return m; }, {});

  if (fund) {
    const cat = fund.cat.join(', ');
    let classes, estimated = false;
    if (fund.type === 'EQUITY_FUND') classes = { [/^Lång\/kort/.test(cat) ? 'Alternativt' : 'Aktier']: 1 };
    else if (fund.type === 'INTEREST_FUND') classes = { [rateClass(official, cat)]: 1 };
    else if (fund.type === 'MIXED_FUND') { const e = mix ? mix.equity : mixedEquityShare(official, cat); classes = { Aktier: e, 'Långa räntor': 1 - e }; estimated = !mix; }
    else classes = { [/^Bull\/Bear/.test(cat) ? 'Hävstång' : /^Råvaror/.test(cat) ? 'Råvaror' : fund.type === 'ALTERNATIVE_FUND' ? 'Alternativt' : classByName(official) || 'Alternativt']: 1 };
    const equity = classes.Aktier || 0;
    // Valutan följer länderna i aktiedelen och kategorin i räntedelen. Hedgefonder kan summera till mer än
    // allt, eftersom de lånar till en del av innehaven.
    const base = /euro/i.test(cat) ? 'EUR' : /dollar|USD/.test(cat) ? 'USD' : /NOK/.test(cat) ? 'NOK' : /SEK/.test(cat) ? 'SEK' : cur;
    const parts = fund.countries.map(([c, v]) => [COUNTRY_CURRENCY[c] || 'övriga', v / 100 * (equity || 1)]);
    if (!parts.length || equity < 1) parts.push([base, parts.length ? (equity ? 1 - equity : 0) : 1]);
    const all = parts.reduce((s, [, v]) => s + v, 0);
    const currencies = HEDGED.test(official) ? { SEK: 1 } : sumBy(parts.filter(([, v]) => v > 0).map(([c, v]) => [c, v / Math.max(1, all)]));
    return out('fond', classes, cat, { estimated, currencies, fee: fund.fee, risk: fund.risk, date: fund.date,
      sectors: equity ? scale(fund.sectors.map(([n, v]) => [AVANZA_SECTOR[n] || n, v / 100]), equity) : {},
      companies: fund.top.map(([n, isin, v]) => ({ name: n, isin, share: v / 100 })) });
  }

  if (kind === 'EXCHANGE_TRADED_FUND' || ((!kind || kind === 'FUND') && (y.quoteType === 'ETF' || (y.quoteType === 'MUTUALFUND' && mix)))) {
    const named = classByName(official), bonds = /bond|treasur|obligation|gilt|\bbund\b|govt|government|ränt|money market|overnight|\bcorp\b/i.test(official);
    const equity = named ? 0 : mix ? mix.equity : bonds ? 0 : 1, classes = named ? { [named]: 1 } : Object.fromEntries([['Aktier', equity], [rateClass(official), 1 - equity]].filter(([, v]) => v > 0.02));
    return out(y.quoteType === 'MUTUALFUND' ? 'fond' : 'etf', classes, y.quoteType === 'MUTUALFUND' ? 'Fond' : 'Börshandlad fond', { currencies: { okänd: 1 },
      sectors: equity && mix ? scale(mix.sectors.map(([n, v]) => [sectorName(n) || n, v]), equity) : {}, companies: equity && mix ? mix.top.map(([n, v]) => ({ name: n, isin: null, share: v })) : [] });
  }
  if (kind === 'CERTIFICATE' || kind === 'WARRANT' || (!kind && !y.sector && classByName(official))) {
    const c = classByName(official) || (kind === 'WARRANT' ? 'Hävstång' : 'Okänt');
    return out('certifikat', { [c]: 1 }, 'Börshandlad produkt', { currencies: { [c === 'Okänt' || c === 'Hävstång' ? cur : 'USD']: 1 } }); // råvaror och krypto prissätts i dollar
  }
  if (kind === 'STOCK' || y.sector) {
    const s = sectorName(y.sector, y.industry);
    return out('aktie', { Aktier: 1 }, s || 'Aktie', { sectors: s ? { [s]: 1 } : {}, companies: [{ name, isin: null, share: 1 }] });
  }
  return out(kind === 'FUND' || y.quoteType === 'MUTUALFUND' ? 'fond' : 'okänd', { 'Okänt': 1 }, 'uppgifter saknas', { currencies: { okänd: 1 } });
}

// ── Hela portföljen ──
// rows = [{ name, isin, value, content }], value i SEK (null = kursen saknas, räknas inte).
// → andelar i procent av allt inklusive kassan: classes, sectors och currencies, störst först, och
//   companies = de största bolagen: [{ key, name, isin, direct, viaFunds }]. unknown = innehav utan klassning.
function portfolioContent(rows, cash) {
  const priced = rows.filter(r => r.value != null && r.content), total = priced.reduce((s, r) => s + r.value, 0) + (cash || 0);
  if (!(total > 0)) return null;
  const sum = { classes: {}, sectors: {}, currencies: {} }, companies = new Map(), byIsin = new Map();
  const add = (m, k, v) => { m[k] = (m[k] || 0) + v; };
  for (const r of priced) {
    const w = r.value / total * 100;
    for (const part of Object.keys(sum)) for (const [k, v] of Object.entries(r.content[part])) add(sum[part], k, v * w);
    for (const c of r.content.companies) {
      const own = r.content.kind === 'aktie', isin = own ? r.isin : c.isin, key = (isin && byIsin.get(isin)) || (own && r.longName ? companyKey(r.longName) : companyKey(c.name, true));
      if (!key) continue;
      if (isin) byIsin.set(isin, key);
      const e = companies.get(key) || { key, name: own ? r.name : c.name, isin: isin || null, direct: 0, viaFunds: 0 };
      e[own ? 'direct' : 'viaFunds'] += c.share * w;
      if (own) e.name = r.name;
      companies.set(key, e);
    }
  }
  if (cash > 0) { add(sum.classes, 'Likvider', cash / total * 100); add(sum.currencies, 'SEK', cash / total * 100); }
  const sorted = m => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, Math.round(v * 10) / 10]).filter(([, v]) => v >= 0.1).sort((a, b) => b[1] - a[1]));
  return { total, classes: sorted(sum.classes), sectors: sorted(sum.sectors), currencies: sorted(sum.currencies),
    companies: [...companies.values()].sort((a, b) => b.direct + b.viaFunds - a.direct - a.viaFunds),
    unknown: priced.filter(r => r.content.classes['Okänt']).map(r => r.name), estimated: priced.filter(r => r.content.estimated).map(r => r.name) };
}

// Hur mycket av ett bolag som ägs, direkt och via fonder, i procent av portföljen. names = bolagets namn hos Yahoo.
function ownedShare(content, ...names) {
  const keys = names.map(n => companyKey(n)).filter(k => k.length >= 3);
  const c = content && content.companies.find(x => keys.includes(x.key));
  return c ? { name: c.name, direct: Math.round(c.direct * 10) / 10, viaFunds: Math.round(c.viaFunds * 10) / 10 } : null;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ASSET_CLASSES, sectorName, companyKey, avanzaInstrument, holdingContent, portfolioContent, ownedShare, rateClass };
}
