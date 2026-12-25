// Rapportradarns poäng. Ren räkning på råvärdena som lib/radar.js sparar, så att poängen går att räkna om.
//
// Fyra signaler ger 0–25 poäng var. 12,5 är neutralt (inget har hänt, eller så tar det ut varandra), 25 är
// tydligt positivt och 0 tydligt negativt. Summan blir 0–100 och 50 är alltså neutralt.
// null = signalen går inte att räkna. Då räknas poängen på de övriga, och minst tre krävs.
//
// FULL är värdet som ger fullt utslag. Av bolagen där något hade hänt nådde 13–19 % dit 2026-12-25, för
// alla fyra signaler, så de väger ungefär lika. Gränserna är satta ur hur värdena fördelar sig, inte ur
// hur kurserna gick efteråt. Ändras de ska VERSION bytas, och det
// görs inte under en pågående rapportsäsong. Se docs/beslutslogg.md.

const VERSION = 'poäng-1';
const FULL = {
  result: 2,      // resultat per kvartal, i procent av börsvärdet
  estimates: 0.2, // ändrad vinstprognos på 90 dagar (0,2 = 20 %)
  insider: 0.3,   // köp minus sälj på 90 dagar, i procent av börsvärdet
  short: 1.5      // sänkt blankning på 60 dagar, i procentenheter
};
const MIN_SIGNALS = 3;
const DAY = 86400000;

const round1 = (x) => Math.round(x * 10) / 10;
// −full → 0, 0 → 12,5, +full → 25, och rakt däremellan.
const scale = (x, full) => 12.5 + 12.5 * Math.max(-1, Math.min(1, x / full));
const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;

// Vändningsläge: lätta jämförelsetal och ett resultat på väg upp. Hälften var:
//   svagt  – kvartalet i fjol som rapporten jämförs med var sämre än samma kvartal året innan
//   bättre – det senaste kvartalet var bättre än samma kvartal i fjol
// Alltid samma kvartal mot varandra, så att en handlares starka jul inte ser ut som en vändning. Resultatet
// räknas i procent av börsvärdet: det fungerar för förlustbolag, där marginal och tillväxt inte säger något.
// null om resultatet är för gammalt: då är det inte kvartalet efter det senaste som ska rapporteras.
function turnaround(result, reportDate, marketCap) {
  if (!result || !marketCap) return null;
  const age = daysBetween(result.end, reportDate);
  if (age < 85 || age > 205) return null;
  const q = result.quarters.map((x) => (x / marketCap) * 100); // nyast först: q[3] = jämförelsekvartalet
  return round1((scale(q[7] - q[3], FULL.result) + scale(q[0] - q[4], FULL.result)) / 2);
}

// Prognosändringar: snittet av ändringen för kvartalet som ska rapporteras, innevarande år och nästa år.
// Ändringen räknas mot snittet av gammal och ny prognos, så att en vinst nära noll inte ger tusentals procent.
function estimateChange(est, reportDate) {
  if (!est) return null;
  const changes = [];
  for (const id of ['0q', '0y', '+1y']) {
    const p = est[id];
    if (!p || (id === '0q' && !(p.end < reportDate))) continue; // 0q kan redan ha bytt till nästa kvartal
    const before = p.d90 != null ? p.d90 : p.d60;
    if (before == null) continue;
    const size = (Math.abs(p.now) + Math.abs(before)) / 2;
    changes.push(size ? (p.now - before) / size : 0);
  }
  return changes.length ? changes.reduce((a, b) => a + b, 0) / changes.length : null;
}

// Insynsköp: bara affärer över en handelsplats. De utanför är ofta flyttar mellan egna bolag.
function insiderNet(ins, marketCap) {
  if (!ins || !marketCap) return null;
  return ((ins.buy_sek - ins.buy_off_sek) - (ins.sell_sek - ins.sell_off_sek)) / marketCap * 100;
}

const signal = (x, full) => (x == null ? null : round1(scale(x, full)));

// row = { report_date, market_cap, raw } → kolumnerna i report_radar.
function scoreRow({ report_date, market_cap, raw }) {
  const s = {
    s_turnaround: turnaround(raw.result, report_date, market_cap),
    s_estimates: signal(estimateChange(raw.estimates, report_date), FULL.estimates),
    s_insider: signal(insiderNet(raw.insider, market_cap), FULL.insider),
    s_short: signal(raw.short ? raw.short.d60 - raw.short.now : null, FULL.short)
  };
  const got = Object.values(s).filter((x) => x != null);
  const score = got.length >= MIN_SIGNALS ? round1(got.reduce((a, b) => a + b, 0) / got.length * 4) : null;
  return { ...s, score };
}

module.exports = { VERSION, FULL, scoreRow, turnaround, estimateChange, insiderNet };
