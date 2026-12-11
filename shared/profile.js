// Investerarprofilen: vem råden är till för. Genomlysningen, AI-triagen och djupanalysen får samma klient på samma
// plats i systemprompten som CIO-analysen har sin ("DIN KLIENT", shared/cio.js). Innan profilen fanns arbetade de åt
// en fond utan mandat, så varje körning hittade på horisont, kassamål och hur små affärer som var värda att göra.
// Ren JS utan nätverk, så att reglerna går att enhetstesta (test/profile.test.mjs). Laddas av appen:
//   <script src="shared/profile.js">   Formuläret ligger i js/profile.js.
//
// Profilen är privat och motorns CIO-analys är publik, så motorn får aldrig se den. CIO-analysen ger därför bara
// råd i ord (övervikt, neutral, undervikt), och profileTargets räknar om dem till procent i appen.
//
//   { years: [från, till], goal, normal: { stocks, rates, gold } i procent, band i procentenheter,
//     risk: 'low' | 'medium' | 'high', act: 'week' | 'month' | 'quarter' | 'year', funds: får råden gälla fonder?,
//     min_companies, max_stock_pct, min_trade_sek, monthly_sek }    de fyra sista är null när de inte angetts

// Korta räntefonder och pengar på kontot gör samma jobb, så räntor och kassa har ett gemensamt mål.
const PROFILE_PARTS = [
  { key: 'stocks', name: 'Aktier', classes: ['Aktier'], advice: ['equities'] },
  { key: 'rates', name: 'Räntor och kassa', classes: ['Korta räntor', 'Långa räntor', 'Företagsobligationer', 'Likvider'], advice: ['rates_short', 'rates_long', 'cash'] },
  { key: 'gold', name: 'Guld', classes: ['Guld'], advice: ['gold'] }
];
const PROFILE_RISK = {
  low: ['Låg', 'Klienten avstår hellre från avkastning än tar stora nedgångar.'],
  medium: ['Medelhög', 'Klienten tål en vanlig börsnedgång men vill inte ta extra risk.'],
  high: ['Hög', 'Klienten tål stora nedgångar på vägen för högre avkastning över hela horisonten.']
};
const PROFILE_ACT = { week: 'en gång i veckan', month: 'en gång i månaden', quarter: 'en gång i kvartalet', year: 'en gång om året' };
const PROFILE_NUMBERS = { from: 'Horisont', to: 'Horisont', stocks: 'Aktier', rates: 'Räntor och kassa', gold: 'Guld', band: 'Får avvika',
  min_companies: 'Minsta antal bolag', max_stock_pct: 'Största andel i en aktie', min_trade_sek: 'Minsta affär', monthly_sek: 'Sparande per månad' };

const profileKr = n => Math.round(n).toLocaleString('sv-SE').replace(/\s/g, ' ') + ' kr';
const profileNum = v => String(v).replace('.', ',');
const profileYears = ([from, to]) => `${from === to ? '' : profileNum(from) + '–'}${profileNum(to)} år`;
const profileNormal = p => PROFILE_PARTS.map(x => `${profileNum(p.normal[x.key])} % ${x.name.toLowerCase()}`).join(', ');

// Formulärets fält (text) → { errors, profile }. Ett tomt fält är inget krav, utom för horisonten, normalläget och
// hur långt det får avvika.
function readProfile(f) {
  const errors = [], n = {};
  for (const [key, label] of Object.entries(PROFILE_NUMBERS)) {
    const s = String(f[key] == null ? '' : f[key]).replace(/\s|%|kr$/gi, '').replace(',', '.');
    n[key] = s === '' ? null : Number(s);
    if (n[key] != null && !(n[key] >= 0)) { errors.push(`${label}: skriv ett tal.`); n[key] = null; }
  }
  if (errors.length) return { errors, profile: null };
  const from = n.from || n.to, to = n.to || n.from, normal = Object.fromEntries(PROFILE_PARTS.map(p => [p.key, n[p.key] || 0]));
  const sum = Math.round(Object.values(normal).reduce((a, b) => a + b, 0) * 10) / 10;
  if (!from || from > to) errors.push('Ange horisonten i år, till exempel 3 till 8.');
  if (sum !== 100) errors.push(`Normalläget ska bli 100 % tillsammans. Nu blir det ${profileNum(sum)} %.`);
  if (!(n.band >= 3 && n.band <= 50)) errors.push('Ange hur många procentenheter varje del får avvika, 3 till 50.');
  if (n.max_stock_pct > 100) errors.push('Största andel i en aktie kan inte vara mer än 100 %.');
  return errors.length ? { errors, profile: null } : { errors, profile: { years: [from, to], goal: String(f.goal || '').replace(/\s+/g, ' ').trim().slice(0, 200), normal, band: n.band,
    risk: f.risk in PROFILE_RISK ? f.risk : 'medium', act: f.act in PROFILE_ACT ? f.act : 'month', funds: f.funds !== false,
    min_companies: Math.round(n.min_companies) || null, max_stock_pct: n.max_stock_pct || null, min_trade_sek: n.min_trade_sek || null, monthly_sek: n.monthly_sek || null } };
}

// Profilen på en rad, till kortet i Min portfölj.
const profileSummary = p => [profileYears(p.years), `normalt ${profileNormal(p)} (±${profileNum(p.band)})`, `${PROFILE_RISK[p.risk][0].toLowerCase()} risk`,
  p.min_companies && `minst ${p.min_companies} bolag`, p.max_stock_pct && `högst ${profileNum(p.max_stock_pct)} % i en aktie`, p.min_trade_sek && `affärer från ${profileKr(p.min_trade_sek)}`,
  p.monthly_sek && `sparar ${profileKr(p.monthly_sek)} i månaden`, `handlar ${PROFILE_ACT[p.act]}`, !p.funds && 'inga råd om fonderna'].filter(Boolean).join(' · ');

// Klienten som systemprompten beskriver den. who = profilen, null (inte ifylld) eller 'test' (en AI-fond eller
// modellportfölj, som följer sitt eget mandat). trades = steget föreslår affärer och får därför också belopp, skatt
// och avgifter. Triagen och djupanalysen får inga kronor.
// Skatten är kontrollerad mot skatteverket.se/investeringssparkonto 2026-12-11, avgifterna står i shared/fees.js.
function clientFrame(who, trades, now = new Date()) {
  const p = who && who !== 'test' ? who : null;
  const lines = !p ? [who === 'test' ? 'Portföljen i underlaget är en fiktiv testportfölj vid sidan av klientens sparande. Följ dess eget mandat.'
    : 'Klienten har inte fyllt i någon investerarprofil. Horisont, normalläge och risk är alltså okända.'] : [
    `Horisont: ${profileYears(p.years)}.${p.goal ? ` Mål: ${p.goal.replace(/\.$/, '')}.` : ''}`,
    `Normalläge: ${profileNormal(p)}. Varje del får avvika ${profileNum(p.band)} procentenheter.`,
    `Risk: ${PROFILE_RISK[p.risk][0].toLowerCase()}. ${PROFILE_RISK[p.risk][1]}`,
    `Riskspridning: ${p.min_companies ? `minst ${p.min_companies} bolag som ägs direkt. ` : ''}${p.max_stock_pct ? `En enskild aktie får vara högst ${profileNum(p.max_stock_pct)} % av portföljen.` : 'Klienten har inget tak för enskilda innehav, så sätt inget eget.'}`,
    `Klienten handlar på råden ${PROFILE_ACT[p.act]}, så de ska hålla till nästa gång.`
  ];
  if (p && trades) lines.push(p.funds ? 'Råden får gälla alla innehav, även fonderna.' : 'Föreslå inga affärer i fonderna, bara i aktierna.',
    p.min_trade_sek && `Minsta affär: ${profileKr(p.min_trade_sek)}. Föreslå inga mindre. Innehav som är värda mindre än så ska ligga kvar eller ökas, inte säljas.`,
    p.monthly_sek && `Sparande: ${profileKr(p.monthly_sek)} i månaden utöver kassan. ${p.monthly_sek < p.min_trade_sek ? 'Låt det samlas tills det räcker till en affär.'
      : 'Säg vad månadens sparande ska köpa.'} Ombalansera med köp före försäljningar när pengarna räcker.`);
  if (trades) lines.push('Skatt: på ISK beskattas inte vinster och förluster går inte att dra av, så skatt är aldrig ett skäl att sälja eller behålla. I stället tas en årlig skatt på det som ligger på kontot över ett fribelopp, även pengar, och på nya insättningar. Pengar som tas ut och sätts in igen räknas som en ny insättning.',
    iskTaxText(now),
    'Avgifter: högst 0,25 % i courtage för aktier och börshandlade fonder, och 0,25 % i valutaväxling när de inte handlas i kronor. Vanliga fonder kostar inget att köpa och sälja.',
    'Amerikanska fonder och ETF:er (t.ex. SPY och QQQ) får inte säljas till privatpersoner i EU. Föreslå europeiskt noterade i stället.');
  return `DIN KLIENT: en svensk privatperson som räknar i kronor (SEK) och handlar via Avanza, främst
på ISK (investeringssparkonto). Allt du föreslår ska gå att genomföra därifrån.
${lines.filter(Boolean).map(l => '- ' + l).join('\n')}`;
}

// ISK-skatten: 30 % av en schablonränta som är statslåneräntan den 30 november året före plus en procentenhet, minst
// 1,25 %. Fribeloppet gäller det samlade sparandet på ISK, kapitalförsäkring och PEPP. Riksgälden fastställer räntan
// i slutet av november: lägg då till nästa år här (skatteverket.se/investeringssparkonto).
const ISK_TAX = [
  { year: 2025, rate: 2.96, free: 150000 },
  { year: 2026, rate: 3.55, free: 300000 },
  { year: 2027, rate: 3.88, free: 300000 }
];
// Raden om räntor och kassa efter skatt. Årets nivå och nästa års när den är fastställd; efter tabellens sista år
// används det året, med årtalet utskrivet. Ett sparkonto utanför ISK beskattas med 30 % av räntan, så det ger mer
// än en räntefond på ISK så länge räntan är lägre än schablonräntan.
function iskTaxText(now = new Date()) {
  const y = now.getFullYear(), known = ISK_TAX.filter(t => t.year <= y), cur = known[known.length - 1] || ISK_TAX[0];
  const next = ISK_TAX.find(t => t.year === cur.year + 1), pct = v => profileNum(+(v * 0.3).toFixed(3)), years = [cur, next].filter(Boolean);
  return `ISK-skatten är 30 % av en schablonränta, ${years.map(t => `${profileNum(t.rate)} % för ${t.year}`).join(' och ')}, alltså ${years.map(t => `${pct(t.rate)} %`).join(' respektive ')} av kontots värde per år. ` +
    `Fribeloppet är ${profileKr((next || cur).free)} för klientens samlade sparande på ISK och kapitalförsäkring. Hur stort det sparandet är vet du inte. ` +
    `Bedöm därför räntor och kassa efter skatt: över fribeloppet ger räntefonder på ISK räntan minus skatten och fondavgiften. Ett sparkonto med insättningsgaranti utanför ISK beskattas med 30 % av räntan och ger därför mer så länge räntan är lägre än schablonräntan. ` +
    `Säg det med siffror när du föreslår korta räntor eller en målnivå för kassan, och att det bara gäller sparande över fribeloppet. Pengar som ska ligga kvar på ISK, t.ex. inför köp, gör mer nytta i korta räntefonder än som kontanter, eftersom båda beskattas lika.`;
}

// Var varje del av portföljen ligger och var den ska ligga, i procent. Målet är normalläget flyttat åt det håll
// CIO-analysen råder: från normalläget och uppåt vid övervikt, nedåt vid undervikt och nära det vid neutral.
// Utan råd i fast form är målet hela det spann profilen tillåter.
// content = portfolioContent (shared/holdings.js), allocation = råden ur cioAllocation (shared/cio.js) eller null.
// → [{ part, now_pct, normal_pct, target_pct: [från, till], cio_advice, gap_pp }]. gap_pp = procentenheter som ska köpas (+)
//   eller säljas (−) för att komma inom målet. Målen är hela procent, så mindre än en halv är ingen avvikelse.
//   Det profilen inte har något normalläge för (råvaror, krypto) blir "Övrigt".
function profileTargets(p, content, allocation) {
  if (!p || !content) return null;
  const r1 = v => Math.round(v * 10) / 10, within = v => Math.round(Math.min(100, Math.max(0, v)));
  const rows = PROFILE_PARTS.map(x => {
    const now = r1(x.classes.reduce((s, c) => s + (content.classes[c] || 0), 0)), normal = p.normal[x.key];
    const lean = allocation ? Math.sign(x.advice.reduce((s, k) => s + ({ 'ÖVERVIKT': 1, 'UNDERVIKT': -1 }[allocation[k]] || 0), 0)) : null;
    const [down, up] = lean == null ? [p.band, p.band] : lean > 0 ? [0, p.band] : lean < 0 ? [p.band, 0] : [p.band / 3, p.band / 3];
    const target = [within(normal - down), within(normal + up)], gap = now < target[0] ? target[0] - now : now > target[1] ? target[1] - now : 0;
    return { part: x.name, now_pct: now, normal_pct: normal, target_pct: target, ...(lean == null ? {} : { cio_advice: lean > 0 ? 'ÖVERVIKT' : lean < 0 ? 'UNDERVIKT' : 'NEUTRAL' }),
      gap_pp: Math.abs(gap) < 0.5 ? 0 : r1(gap) };
  });
  const other = r1(Object.entries(content.classes).filter(([c]) => !PROFILE_PARTS.some(x => x.classes.includes(c))).reduce((s, [, v]) => s + v, 0));
  return other ? [...rows, { part: 'Övrigt', now_pct: other, normal_pct: 0 }] : rows;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { PROFILE_PARTS, ISK_TAX, readProfile, profileSummary, clientFrame, iskTaxText, profileTargets };
}
