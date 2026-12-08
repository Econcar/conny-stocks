// Enhetstester för vad innehaven innehåller (shared/holdings.js). Fonderna är riktiga, med uppgifter ur
// Avanzas fondguide 2026-12-08. Portföljerna är påhittade.
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { ASSET_CLASSES, sectorName, companyKey, avanzaInstrument, holdingContent, portfolioContent, ownedShare } = require('../shared/holdings.js');
const { SECTOR_MAP } = require('../shared/sectors.js');

const fund = (name, type, cat, more = {}) => ({ kind: 'FUND', id: '1', name, fund: { type, cat, sectors: [], countries: [], top: [], ...more } });
const content = (inst, yahoo, currency = 'SEK') => holdingContent(inst && inst.name, currency, inst, yahoo);
const classes = (...a) => Object.entries(content(...a).classes).map(([k, v]) => k + (v < 1 ? ' ' + Math.round(v * 100) : '')).join(' + ');
const GLOBAL = fund('Avanza Global', 'EQUITY_FUND', ['Global', 'Mix bolag'], { sectors: [['Teknik', 30.16], ['Sjukvård', 10.87], ['Konsument, stabil', 6.58], ['Allmännyttigt', 1.52]],
  countries: [['US', 72.38], ['JP', 5.92], ['DE', 1.98], ['FR', 1.73], ['SE', 1.18], ['KR', 2]], top: [['Apple', 'US0378331005', 6.52], ['Alphabet Inc Class A', 'US02079K3059', 2.24]] });

test('räntefonder delas i korta, långa och företagsobligationer', () => {
  for (const [name, cat, want] of [
    ['AMF Räntefond Kort', ['Ränte - SEK obligationer', 'Korta'], 'Korta räntor'], ['Swedbank Robur Räntefond Kort Plus A', ['Ränte - SEK obligationer', 'Medellånga'], 'Korta räntor'],
    ['Carnegie Likviditetsfond A', ['Ränte - SEK obligationer', 'Korta'], 'Korta räntor'], ['AMF Räntefond Lång', ['Ränte - SEK obligationer', 'Mix'], 'Långa räntor'],
    ['Evli Statsobligation B', ['Ränte - euro obligationer', 'Statliga'], 'Långa räntor'], ['SEB Obligationsfond Flexibel SEK A (SEK)', ['Ränte - SEK obligationer', 'Medellånga'], 'Långa räntor'],
    ['Spiltan Räntefond Sverige', ['Ränte - SEK obligationer', 'Företag'], 'Företagsobligationer'], ['Simplicity Företagsobligationer A', ['Ränte - SEK obligationer', 'Flexibel'], 'Företagsobligationer'],
    ['Nordea FRN Fund', ['Ränte - SEK obligationer', 'Medellånga'], 'Företagsobligationer'], ['Alfred Berg Nordic HY R (SEK)', ['Ränte - övriga obligationer'], 'Företagsobligationer'],
    ['GAM Swiss Re Cat Bond USD Acc', ['Ränte - övriga obligationer'], 'Alternativt']
  ]) assert.equal(classes(fund(name, 'INTEREST_FUND', cat)), want, name);
});

test('övriga fonder: aktier, hedgefonder, råvaror och blandfonder', () => {
  for (const [name, type, cat, want, mix] of [
    ['AuAg Silver Bullet A', 'EQUITY_FUND', ['Branschfond', 'Ädelmetaller'], 'Aktier'], ['Alcur Select', 'EQUITY_FUND', ['Lång/kort', 'Övriga'], 'Alternativt'],
    ['Lynx Dynamic', 'ALTERNATIVE_FUND', ['Hedgefond', 'Modellbaserad terminshandel'], 'Alternativt'], ['AuAg Precious Core A', 'MISC_FUND', ['Övriga'], 'Guld'],
    ['Invesco Commodity Allocation A Acc', 'MISC_FUND', ['Råvaror - Blandade'], 'Råvaror'], ['Carnegie Sverige Plus A SEK', 'MISC_FUND', ['Bull/Bear', 'Aktier'], 'Hävstång'],
    // Yahoos tal för Avanza 75 (0,7643 aktier och 0,2569 räntor, med lånat till resten) går före talet i namnet.
    ['Avanza 75', 'MIXED_FUND', ['Blandfond - SEK', 'Aggressiv'], 'Aktier 75 + Långa räntor 25', { stock: 0.7643, bond: 0.2569, sectors: [], top: [] }],
    ['Avanza 75', 'MIXED_FUND', ['Blandfond - SEK', 'Aggressiv'], 'Aktier 75 + Långa räntor 25'], ['KPA Blandfond', 'MIXED_FUND', ['Blandfond - SEK', 'Aggressiv'], 'Aktier 80 + Långa räntor 20'],
    ['Skandia Försiktig', 'MIXED_FUND', ['Blandfond - SEK', 'Försiktig'], 'Aktier 25 + Långa räntor 75'], ['SPP Generation 70-tal', 'MIXED_FUND', ['Blandfond - Generation 2041-2045'], 'Aktier 90 + Långa räntor 10'],
    ['Länsförsäkringar Sparmål 2040', 'MIXED_FUND', ['Blandfond - Generation 2036-2040'], 'Aktier 85 + Långa räntor 15'],
    ['SEB Blandfond Sverige', 'MIXED_FUND', ['Blandfond - SEK', 'Balanserad'], 'Aktier 60 + Långa räntor 40', { stock: 0.6, bond: 0.4, sectors: [], top: [] }]
  ]) {
    const f = fund(name, type, cat);
    assert.equal(classes(f, { mix }), want, name);
    assert.equal(content(f, { mix }).estimated, type === 'MIXED_FUND' && !mix, name);
  }
});

test('börshandlade produkter känns igen på typ och namn', () => {
  const av = (kind, name) => ({ kind, id: '1', name });
  for (const [inst, yahoo, want] of [
    [av('CERTIFICATE', 'Xetra-Gold ETC (4GLD)'), {}, 'Guld'], [av('CERTIFICATE', 'WisdomTree Physical Silver ETC (VZLC)'), {}, 'Råvaror'], [av('CERTIFICATE', 'Virtune Bitcoin (VIRBTC)'), {}, 'Krypto'],
    [av('CERTIFICATE', 'BULL GULD X15 AVA 5'), {}, 'Hävstång'], [av('WARRANT', 'ERI6L 92AVA'), {}, 'Hävstång'], [av('CERTIFICATE', 'Okänd produkt'), {}, 'Okänt'],
    [av('EXCHANGE_TRADED_FUND', 'XACT OMXS30 ESG (UCITS ETF) (XACT OMXS30)'), { quoteType: 'EQUITY' }, 'Aktier'],
    [av('EXCHANGE_TRADED_FUND', 'iShares Govt Bond 7-10yr UCITS ETF EUR (Dist) (IBCM)'), {}, 'Långa räntor'],
    [av('EXCHANGE_TRADED_FUND', 'iShares € Corp Bond 1-5yr UCITS ETF'), { quoteType: 'ETF', mix: { stock: 0, bond: 0.9985, sectors: [], top: [] } }, 'Företagsobligationer'],
    [av('EXCHANGE_TRADED_FUND', 'VanEck Gold Miners UCITS ETF'), { quoteType: 'ETF', mix: { stock: 0.9992, bond: 0, sectors: [['basic_materials', 1]], top: [['Newmont Corp', 0.1]] } }, 'Aktier'],
    [null, { quoteType: 'ETF', mix: { stock: 0.995, bond: 0, sectors: [], top: [] } }, 'Aktier'],
    // Modellportföljer saknar ISIN, men Yahoo har aktie- och räntedelen även för svenska fonder.
    [null, { quoteType: 'MUTUALFUND', mix: { stock: 0.75, bond: 0.25, sectors: [['technology', 0.4]], top: [] } }, 'Aktier 75 + Långa räntor 25'],
    // Utan uppgift från Avanza: Yahoo kallar guld-ETC:er för aktier, men de saknar sektor.
    [null, { quoteType: 'MUTUALFUND' }, 'Okänt'], [null, { quoteType: 'EQUITY' }, 'Okänt'], [null, { quoteType: 'EQUITY', sector: 'Industrials' }, 'Aktier']
  ]) assert.equal(classes(inst, yahoo), want, JSON.stringify([inst && inst.name, yahoo]));
  assert.deepEqual(holdingContent('iShares Physical Gold ETC', 'EUR', null, { quoteType: 'EQUITY' }).classes, { Guld: 1 });
  const g2x = content(av('EXCHANGE_TRADED_FUND', 'VanEck Gold Miners UCITS ETF'), { mix: { stock: 1, bond: 0, sectors: [['basic_materials', 1]], top: [['Newmont Corp', 0.1]] } });
  assert.deepEqual(holdingContent('AMF Räntefond Kort', 'SEK', null, { quoteType: 'MUTUALFUND', mix: { stock: 0, bond: 0.82, sectors: [], top: [] } }).classes, { 'Korta räntor': 1 });
  assert.deepEqual([g2x.sectors, g2x.companies[0].name], [{ 'Råvaror': 1 }, 'Newmont Corp']);
});

test('sektorer, valutor och bolag följer fondens innehåll', () => {
  const g = content(GLOBAL);
  assert.deepEqual(Object.keys(g.sectors), ['Teknik', 'Hälsovård', 'Dagligvaror', 'Kraftförsörjning']);
  assert.ok(Math.abs(g.currencies.USD - 0.7238) < 1e-9 && Math.abs(g.currencies.EUR - 0.0371) < 1e-9 && g.currencies['övriga'] === 0.02);
  assert.deepEqual(content({ ...GLOBAL, name: 'Global Index valutasäkrad' }).currencies, { SEK: 1 });
  assert.deepEqual(content(fund('AMF Räntefond Kort', 'INTEREST_FUND', ['Ränte - SEK obligationer', 'Korta'])).currencies, { SEK: 1 });
  assert.deepEqual(content(fund('Evli High Yield B', 'INTEREST_FUND', ['Ränte - euro obligationer', 'Högrisk'])).currencies, { EUR: 1 });
  // Halva fonden aktier: sektorer och länder gäller bara aktiedelen, resten är fondens egen valuta.
  const mix = content(fund('Blandfond', 'MIXED_FUND', ['Blandfond - SEK', 'Balanserad'], { sectors: [['Industri', 100]], countries: [['US', 100]] }));
  assert.deepEqual([mix.sectors, mix.currencies], [{ Industri: 0.5 }, { USD: 0.5, SEK: 0.5 }]);
  // Belånade hedgefonder kan summera till mer än hela fonden.
  const hedge = content(fund('Nordea 1 - Alpha 10', 'ALTERNATIVE_FUND', ['Hedgefond'], { countries: [['US', 42], ['GB', 90]] })).currencies;
  assert.ok(Math.abs(hedge.USD + hedge.GBP - 1) < 1e-9);
});

test('namnen: alla sektorer går att översätta, och samma bolag får samma nyckel', () => {
  for (const [name, m] of Object.entries(SECTOR_MAP)) assert.equal(sectorName(m.sector, m.industry), name);
  assert.deepEqual([sectorName('Industrials', 'Aerospace & Defense'), sectorName('financial_services'), sectorName('realestate'), sectorName('', ''), sectorName('Okänd')], ['Försvar', 'Finans', 'Fastigheter', null, null]);
  // Avanzas namn först, sedan Yahoos.
  for (const [avanza, ...yahoo] of [['Novo Nordisk B', 'Novo Nordisk A/S', 'NOVO NORDISK A/S ADR'], ['Volvo B', 'AB Volvo (publ)', 'Volvo, AB ser. B'], ['Investor B', 'Investor AB (publ)'], ['Alphabet Inc Class A', 'Alphabet Inc.'],
    ['Alibaba Group Holding Ltd ADR', 'Alibaba Group Holding Limited'], ['AstraZeneca', 'AstraZeneca PLC'], ['Take Two Interactive Software', 'Take-Two Interactive Software, Inc.'], ['Enel SpA', 'Enel S.p.A.'],
    ['SEB A', 'Skandinaviska Enskilda Banken AB (publ)'], ['Ericsson B', 'Telefonaktiebolaget LM Ericsson (publ)'], ['Nordea', 'Nordea Bank Abp'], ['Handelsbanken A', 'Svenska Handelsbanken AB (publ)'],
    ['SCA B', 'Svenska Cellulosa Aktiebolaget SCA (publ)'], ['H&M B', 'H & M Hennes & Mauritz AB (publ)'], ['Eli Lilly', 'Eli Lilly and Company'], ['Nestle SA', 'Nestlé S.A.'], ['Balder B', 'Fastighets AB Balder (publ)']]) {
    for (const y of yahoo) assert.equal(companyKey(avanza, true), companyKey(y), avanza + ' / ' + y);
  }
  assert.notEqual(companyKey('SEB A', true), companyKey('SEB SA')); // franska SEB gör kastruller
  for (const [a, b] of [['Volvo B', 'Volvo Car AB (publ)'], ['Merck & Co', 'Merck KGaA Darmstadt'], ['Atlas Copco A', 'Epiroc A'], ['Siemens AG', 'Siemens Energy AG'], ['Deutsche Bank AG', 'Deutsche Telekom AG']]) assert.notEqual(companyKey(a), companyKey(b));
});

test('hela portföljen: fondernas innehåll räknas in, och samma bolag slås ihop', () => {
  const stock = (name, sector, industry, currency) => holdingContent(name, currency || 'SEK', { kind: 'STOCK', id: '1', name }, { sector, industry });
  const rows = [
    { name: 'Avanza Global', isin: 'SE0011527613', value: 50000, content: content(GLOBAL) },
    { name: 'Apple', isin: 'US0378331005', longName: 'Apple Inc.', value: 10000, content: stock('Apple', 'Technology', 'Consumer Electronics', 'USD') },
    { name: 'SAAB B', isin: 'SE0021921269', longName: 'Saab AB (publ)', value: 10000, content: stock('SAAB B', 'Industrials', 'Aerospace & Defense') },
    { name: 'AMF Räntefond Kort', isin: 'SE0001184961', value: 20000, content: content(fund('AMF Räntefond Kort', 'INTEREST_FUND', ['Ränte - SEK obligationer', 'Korta'])) },
    { name: 'Utan kurs', isin: 'x', value: null, content: stock('Utan kurs', 'Energy') }
  ];
  const p = portfolioContent(rows, 10000);
  assert.deepEqual(p.classes, { Aktier: 70, 'Korta räntor': 20, Likvider: 10 });
  assert.deepEqual([p.sectors.Teknik, p.sectors['Försvar'], p.sectors['Hälsovård']], [25.1, 10, 5.4]); // 50 × 0,3016 + 10
  assert.deepEqual([p.currencies.USD, p.currencies.SEK], [46.2, 40.6]);
  const apple = p.companies[0];
  assert.deepEqual([apple.name, apple.direct, Math.round(apple.viaFunds * 100) / 100], ['Apple', 10, 3.26]);
  // Kandidater från Yahoo känns igen oavsett börs och aktieslag, också när de bara ägs via en fond.
  for (const order of [rows, [...rows].reverse()]) assert.deepEqual(ownedShare(portfolioContent(order, 10000), 'Apple Inc.'), { name: 'Apple', direct: 10, viaFunds: 3.3 });
  assert.deepEqual(ownedShare(p, 'Saab AB (publ)', 'SAAB AB ser. B'), { name: 'SAAB B', direct: 10, viaFunds: 0 });
  assert.deepEqual(ownedShare(p, 'Alphabet Inc.'), { name: 'Alphabet Inc Class A', direct: 0, viaFunds: 1.1 });
  assert.deepEqual([ownedShare(p, 'Volvo AB'), ownedShare(p, ''), ownedShare(null, 'Apple Inc.')], [null, null, null]);
  assert.equal(portfolioContent([], 0), null);
  assert.deepEqual(portfolioContent([], 500).classes, { Likvider: 100 });
  for (const k of Object.keys(p.classes)) assert.ok(ASSET_CLASSES.includes(k));
});

test('Avanzas svar kokas ner till det som behövs', () => {
  const hit = { type: 'FUND', orderBookId: '377804', title: 'Avanza 75', price: {} };
  const guide = { fundType: 'MIXED_FUND', categories: ['Blandfond - SEK', 'Aggressiv'], productFee: 0.62, risk: 3, portfolioDate: '2026-11-30', sectorChartData: [{ name: 'Teknik', y: 30.004 }, { name: 'Tom', y: 0 }],
    countryChartData: [{ name: 'USA', countryCode: 'US', y: 52 }, { name: 'Övrigt', countryCode: null, y: 3 }],
    holdingChartData: [{ name: 'NVIDIA', isin: 'US67066G1040', y: 3.1, type: 'HOLDING_TYPE_EQUITY' }, { name: 'Kommuninvest', isin: 'x', y: 2, type: 'HOLDING_TYPE_BOND' }, { name: 'Kort', isin: 'y', y: -1, type: 'HOLDING_TYPE_EQUITY' }] };
  assert.deepEqual(avanzaInstrument(hit, guide), { kind: 'FUND', id: '377804', name: 'Avanza 75', fund: { type: 'MIXED_FUND', cat: ['Blandfond - SEK', 'Aggressiv'], sectors: [['Teknik', 30]], countries: [['US', 52]],
    top: [['NVIDIA', 'US67066G1040', 3.1]], fee: 0.62, risk: 3, date: '2026-11-30' } });
  assert.deepEqual(avanzaInstrument({ type: 'STOCK', orderBookId: '5247', title: 'Investor B (INVE B)' }), { kind: 'STOCK', id: '5247', name: 'Investor B (INVE B)' });
  assert.equal(avanzaInstrument(null), null);
});
