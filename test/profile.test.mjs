// Enhetstester för investerarprofilen (shared/profile.js). Profilerna och portföljerna är påhittade.
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { PROFILE_PARTS, ISK_TAX, readProfile, profileSummary, clientFrame, iskTaxText, profileTargets } = require('../shared/profile.js');
const { ASSET_CLASSES } = require('../shared/holdings.js');
const { cioAllocation } = require('../shared/cio.js');

const FORM = { from: '3', to: '7', goal: ' En  resa. ', stocks: '60', rates: '30 %', gold: '10', band: '12', risk: 'low', act: 'quarter', funds: true,
  min_companies: '8', max_stock_pct: '', min_trade_sek: '4 000 kr', monthly_sek: '2500' };
const P = readProfile(FORM).profile, change = more => readProfile({ ...FORM, ...more });
const advice = more => cioAllocation(`<allocation>${JSON.stringify({ equities: 'NEUTRAL', rates_short: 'NEUTRAL', rates_long: 'NEUTRAL', gold: 'NEUTRAL', cash: 'NEUTRAL', ...more })}</allocation>`);

test('formuläret blir en profil, och tomma fält är inget krav', () => {
  assert.deepEqual(P, { years: [3, 7], goal: 'En resa.', normal: { stocks: 60, rates: 30, gold: 10 }, band: 12, risk: 'low', act: 'quarter', funds: true,
    min_companies: 8, max_stock_pct: null, min_trade_sek: 4000, monthly_sek: 2500 });
  const bare = readProfile({ to: '5', stocks: '66,7', rates: '33,3', band: '10', funds: false }).profile;
  assert.deepEqual(bare, { years: [5, 5], goal: '', normal: { stocks: 66.7, rates: 33.3, gold: 0 }, band: 10, risk: 'medium', act: 'month', funds: false,
    min_companies: null, max_stock_pct: null, min_trade_sek: null, monthly_sek: null });
});

test('fel i formuläret förklaras i stället för att sparas', () => {
  for (const [more, want] of [
    [{ stocks: '50' }, /100 % tillsammans\. Nu blir det 90 %/], [{ from: '', to: '' }, /Ange horisonten/], [{ from: '9' }, /Ange horisonten/], [{ band: '' }, /får avvika, 3 till 50/], [{ band: '2' }, /3 till 50/], [{ band: '60' }, /3 till 50/],
    [{ min_trade_sek: 'mycket' }, /Minsta affär: skriv ett tal/], [{ gold: '-10' }, /Guld: skriv ett tal/], [{ max_stock_pct: '101' }, /mer än 100 %/]
  ]) { const r = change(more); assert.equal(r.profile, null, JSON.stringify(more)); assert.match(r.errors.join(' '), want); }
});

test('klienten i systemprompten: bara steg som föreslår affärer får kronor', () => {
  const full = clientFrame(P, true), short = clientFrame(P, false);
  for (const s of [full, short]) {
    assert.match(s, /^DIN KLIENT: en svensk privatperson som räknar i kronor \(SEK\)/);
    assert.match(s, /- Horisont: 3–7 år\. Mål: En resa\.\n- Normalläge: 60 % aktier, 30 % räntor och kassa, 10 % guld\. Varje del får avvika 12 procentenheter\.\n- Risk: låg\. /);
    assert.match(s, /minst 8 bolag som ägs direkt\. Klienten har inget tak för enskilda innehav, så sätt inget eget\.\n- Klienten handlar på råden en gång i kvartalet/);
    assert.doesNotMatch(s, /null|undefined|NaN/);
  }
  assert.match(full, /Minsta affär: 4 000 kr\. Föreslå inga mindre/);
  assert.match(full, /Sparande: 2 500 kr i månaden utöver kassan\. Låt det samlas tills det räcker till en affär\./);
  assert.match(full, /Skatt: på ISK .*\n- ISK-skatten .*\n- Avgifter: .*\n- Amerikanska fonder/);
  assert.doesNotMatch(short, /\d kr|Skatt|Avgifter|Sparande|fonderna/);
  assert.match(clientFrame(change({ monthly_sek: '4000' }).profile, true), /Säg vad månadens sparande ska köpa\./);
  assert.match(clientFrame(change({ max_stock_pct: '7,5', funds: false }).profile, true), /En enskild aktie får vara högst 7,5 % av portföljen\.[\s\S]*Föreslå inga affärer i fonderna/);
});

test('ISK-skatten i siffror: årets och nästa års nivå, och räntor och kassa efter skatt', () => {
  const dec = iskTaxText(new Date('2026-12-11')), mar = iskTaxText(new Date('2027-03-01')), late = iskTaxText(new Date('2030-06-01'));
  assert.match(dec, /3,55 % för 2026 och 3,88 % för 2027, alltså 1,065 % respektive 1,164 % av kontots värde per år/);
  assert.match(dec, /Fribeloppet är 300 000 kr .*Hur stort det sparandet är vet du inte\./);
  assert.match(dec, /sparkonto med insättningsgaranti utanför ISK .*lägre än schablonräntan/);
  assert.match(mar, /3,88 % för 2027, alltså 1,164 % av/);
  assert.match(late, new RegExp(`för ${ISK_TAX[ISK_TAX.length - 1].year},`), 'efter tabellen: sista kända året med årtalet');
  for (const s of [dec, mar, late]) assert.doesNotMatch(s, /null|undefined|NaN/);
  assert.match(clientFrame(P, true, new Date('2026-12-11')), /- Skatt: på ISK .*\n- ISK-skatten är 30 % .*\n- Avgifter: /);
  assert.doesNotMatch(clientFrame(P, false), /ISK-skatten|schablon/);
});

test('utan profil påstås inget om klienten, och testportföljer följer sitt eget mandat', () => {
  const none = clientFrame(null, true), fund = clientFrame('test', true);
  assert.match(none, /inte fyllt i någon investerarprofil/);
  assert.match(fund, /fiktiv testportfölj.*Följ dess eget mandat/);
  for (const s of [none, fund]) { assert.doesNotMatch(s, /Normalläge: |Horisont: |Minsta affär|Sparande/); assert.match(s, /Skatt: på ISK/); }
});

test('profilen på en rad', () => {
  assert.equal(profileSummary(P), '3–7 år · normalt 60 % aktier, 30 % räntor och kassa, 10 % guld (±12) · låg risk · minst 8 bolag · affärer från 4 000 kr · sparar 2 500 kr i månaden · handlar en gång i kvartalet');
  assert.match(profileSummary(change({ max_stock_pct: '10', funds: false, min_companies: '' }).profile), /låg risk · högst 10 % i en aktie .* · inga råd om fonderna$/);
});

test('målen: normalläget flyttas åt CIO-analysens håll, inom det profilen tillåter', () => {
  const content = { classes: { Aktier: 75, 'Korta räntor': 4, 'Långa räntor': 2, 'Företagsobligationer': 1, Likvider: 3.5, Guld: 11, Krypto: 3, 'Okänt': 0.5 } };
  const t = profileTargets(P, content, advice({ equities: 'UNDERVIKT', rates_short: 'ÖVERVIKT', rates_long: 'UNDERVIKT', cash: 'ÖVERVIKT' }));
  assert.deepEqual(t, [
    { part: 'Aktier', now_pct: 75, normal_pct: 60, target_pct: [48, 60], cio_advice: 'UNDERVIKT', gap_pp: -15 },
    { part: 'Räntor och kassa', now_pct: 10.5, normal_pct: 30, target_pct: [30, 42], cio_advice: 'ÖVERVIKT', gap_pp: 19.5 },
    { part: 'Guld', now_pct: 11, normal_pct: 10, target_pct: [6, 14], cio_advice: 'NEUTRAL', gap_pp: 0 },
    { part: 'Övrigt', now_pct: 3.5, normal_pct: 0 }
  ]);
  // Korta räntor upp och långa ned tar ut varandra: mer av det ena och mindre av det andra, men lika mycket tillsammans.
  assert.deepEqual(profileTargets(P, content, advice({ rates_short: 'ÖVERVIKT', rates_long: 'UNDERVIKT' }))[1].target_pct, [26, 34]);
  // Utan råd i fast form: hela spannet, och inget påhittat omdöme.
  assert.deepEqual(profileTargets(P, { classes: { Aktier: 100 } }, null), [
    { part: 'Aktier', now_pct: 100, normal_pct: 60, target_pct: [48, 72], gap_pp: -28 },
    { part: 'Räntor och kassa', now_pct: 0, normal_pct: 30, target_pct: [18, 42], gap_pp: 18 },
    { part: 'Guld', now_pct: 0, normal_pct: 10, target_pct: [0, 22], gap_pp: 0 }
  ]);
  // 72,4 % visas som 72 % och är inte över ett mål på 48–72 %, men 72,5 % är det.
  assert.deepEqual([72.4, 72.5, 47.6, 47.5].map(v => profileTargets(P, { classes: { Aktier: v } }, null)[0].gap_pp), [0, -0.5, 0, 0.5]);
  assert.equal(profileTargets(null, content, null), null);
  assert.equal(profileTargets(P, null, null), null);
});

test('varje mål rymmer normalläget och håller sig mellan 0 och 100 %, så att de alltid går att nå samtidigt', () => {
  const words = ['ÖVERVIKT', 'NEUTRAL', 'UNDERVIKT'];
  for (const normal of [[60, 30, 10], [95, 5, 0], [0, 100, 0]]) for (const e of words) for (const r of words) for (const g of words) {
    const p = change({ stocks: normal[0], rates: normal[1], gold: normal[2], band: 20 }).profile;
    for (const t of profileTargets(p, { classes: { Aktier: 100 } }, advice({ equities: e, rates_short: r, cash: r, gold: g }))) {
      const [lo, hi] = t.target_pct;
      assert.ok(lo >= 0 && hi <= 100 && lo <= t.normal_pct && hi >= t.normal_pct, JSON.stringify(t));
    }
  }
});

test('motorn och CIO-analysen rör inte profilen: deras resultat är publika', () => {
  const root = new URL('../', import.meta.url), engine = readdirSync(new URL('engine/', root), { recursive: true }).filter(f => /\.js$/.test(f) && !/node_modules/.test(f));
  assert.ok(engine.length > 10);
  for (const f of [...engine.map(f => 'engine/' + f.replace(/\\/g, '/')), 'shared/cio.js']) assert.doesNotMatch(readFileSync(new URL(f, root), 'utf8'), /user_settings|investorProfile|clientFrame|shared\/profile/, f);
});

test('delarna finns bland tillgångsslagen och bland CIO-analysens råd', () => {
  const a = advice({});
  for (const p of PROFILE_PARTS) { for (const c of p.classes) assert.ok(ASSET_CLASSES.includes(c), c); for (const k of p.advice) assert.ok(k in a, k); }
});
