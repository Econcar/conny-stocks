// Rapportradarn: poängen före rapporten, utfallet efter och träffsäkerheten. Delas av appen och motorn:
//   appen:  <script src="shared/radar.js">   (vyn Rapportradar, js/radar.js)
//   motorn: require('../../shared/radar')    (engine/lib/radar.js)
// Ren räkning på råvärdena som motorn sparar i report_radar, så att poängen går att räkna om.
//
// Fyra signaler ger 0–25 poäng var. 12,5 är neutralt (inget har hänt, eller så tar det ut varandra), 25 är
// tydligt positivt och 0 tydligt negativt. Summan blir 0–100 och 50 är alltså neutralt.
// null = signalen går inte att räkna. Då räknas poängen på de övriga, och minst tre krävs.
//
// RADAR_FULL är värdet som ger fullt utslag. Av bolagen där något hade hänt nådde 13–19 % dit 2026-12-25, för
// alla fyra signaler, så de väger ungefär lika. Gränserna är satta ur hur värdena fördelar sig, inte ur
// hur kurserna gick efteråt. Ändras de ska RADAR_VERSION bytas, och det
// görs inte under en pågående rapportsäsong. Se docs/beslutslogg.md.

const RADAR_VERSION = 'poäng-1';
const RADAR_FULL = {
  result: 2,      // resultat per kvartal, i procent av börsvärdet
  estimates: 0.2, // ändrad vinstprognos på 90 dagar (0,2 = 20 %)
  insider: 0.3,   // köp minus sälj på 90 dagar, i procent av börsvärdet
  short: 1.5      // sänkt blankning på 60 dagar, i procentenheter
};
const RADAR_MIN_SIGNALS = 3;

const radarRound = (x) => Math.round(x * 10) / 10;
// −full → 0, 0 → 12,5, +full → 25, och rakt däremellan.
const radarScale = (x, full) => 12.5 + 12.5 * Math.max(-1, Math.min(1, x / full));
const radarDays = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;

// Vändningsläge: lätta jämförelsetal och ett resultat på väg upp. Hälften var:
//   svagt  – kvartalet i fjol som rapporten jämförs med var sämre än samma kvartal året innan
//   bättre – det senaste kvartalet var bättre än samma kvartal i fjol
// Alltid samma kvartal mot varandra, så att en handlares starka jul inte ser ut som en vändning. Resultatet
// räknas i procent av börsvärdet: det fungerar för förlustbolag, där marginal och tillväxt inte säger något.
// null om resultatet är för gammalt: då är det inte kvartalet efter det senaste som ska rapporteras.
function radarTurnaround(result, reportDate, marketCap) {
  if (!result || !marketCap) return null;
  const age = radarDays(result.end, reportDate);
  if (age < 85 || age > 205) return null;
  const q = result.quarters.map((x) => (x / marketCap) * 100); // nyast först: q[3] = jämförelsekvartalet
  return radarRound((radarScale(q[7] - q[3], RADAR_FULL.result) + radarScale(q[0] - q[4], RADAR_FULL.result)) / 2);
}

// Prognosändringar: snittet av ändringen för kvartalet som ska rapporteras, innevarande år och nästa år.
// Ändringen räknas mot snittet av gammal och ny prognos, så att en vinst nära noll inte ger tusentals procent.
function radarEstimateChange(est, reportDate) {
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
function radarInsiderNet(ins, marketCap) {
  if (!ins || !marketCap) return null;
  return ((ins.buy_sek - ins.buy_off_sek) - (ins.sell_sek - ins.sell_off_sek)) / marketCap * 100;
}

const radarSignal = (x, full) => (x == null ? null : radarRound(radarScale(x, full)));

// row = { report_date, market_cap, raw } → kolumnerna i report_radar.
function radarScoreRow({ report_date, market_cap, raw }) {
  const s = {
    s_turnaround: radarTurnaround(raw.result, report_date, market_cap),
    s_estimates: radarSignal(radarEstimateChange(raw.estimates, report_date), RADAR_FULL.estimates),
    s_insider: radarSignal(radarInsiderNet(raw.insider, market_cap), RADAR_FULL.insider),
    s_short: radarSignal(raw.short ? raw.short.d60 - raw.short.now : null, RADAR_FULL.short)
  };
  const got = Object.values(s).filter((x) => x != null);
  const score = got.length >= RADAR_MIN_SIGNALS ? radarRound(got.reduce((a, b) => a + b, 0) / got.length * 4) : null;
  return { ...s, score };
}

// Samma bolag kan ha flera aktieslag på listan med samma rapport. Då räknas ett, helst B-aktien som är mest
// omsatt. key(row) = det som bara får finnas en gång.
const radarShareRank = (t) => (/-B\.ST$/.test(t) ? 0 : /-A\.ST$/.test(t) ? 2 : /-/.test(t) ? 3 : 1);
const radarCompany = (r) => r.lei || (r.raw && r.raw.lei) || r.ticker;
function radarOnePer(rows, key) {
  const best = new Map();
  for (const r of rows) {
    const k = key(r), cur = best.get(k);
    if (!cur || radarShareRank(r.ticker) < radarShareRank(cur.ticker)) best.set(k, r);
  }
  return [...best.values()];
}

// ── Utfallet ────────────────────────────────────────────────────────────────
// Kurserna är stängningskurser i datumordning, [['2027-01-28', 101.5], …], och slutar med den senaste avslutade
// handelsdagen. Indexets dagar avgör vad som är en handelsdag.
const RADAR_HORIZONS = [['ret_20d', 20], ['ret_60d', 60]];
const RADAR_STALE_DAYS = 7; // så gammal får en akties senaste kurs vara, för aktier som inte handlas varje dag

// Handelsdagar sedan rapportdagen: 0 = rapportdagen är den senaste avslutade, negativt = inte avslutad än.
function radarDaysSince(index, reportDate) {
  const i = index.findIndex(([d]) => d >= reportDate);
  return i < 0 ? -1 : index.length - 1 - i;
}

// Utfallet i procent, och mot index i procentenheter (…_ix). Rapportdagen räknas från stängningen dagen före.
// 20 och 60 handelsdagar räknas från rapportdagens stängning, så att rapportlyftet inte räknas två gånger.
// Bara det som går att räkna finns med. Utan avslut på rapportdagen finns ingen kurs att räkna från.
function radarOutcome(stock, index, reportDate) {
  const i = index.findIndex(([d]) => d >= reportDate);
  if (i < 1) return {};
  const priceAt = (day) => {
    let hit = null;
    for (const p of stock) { if (p[0] > day) break; hit = p; }
    return hit && radarDays(hit[0], day) <= RADAR_STALE_DAYS ? hit : null;
  };
  const start = priceAt(index[i][0]);
  if (!start || start[0] !== index[i][0]) return {};
  const out = {};
  const put = (id, from, to, ixFrom, ixTo) => {
    if (!from || !to) return;
    const ret = (to[1] / from[1] - 1) * 100, ix = (ixTo[1] / ixFrom[1] - 1) * 100;
    out[id] = Math.round(ret * 100) / 100;
    out[id + '_ix'] = Math.round((ret - ix) * 100) / 100;
  };
  put('ret_day', priceAt(index[i - 1][0]), start, index[i - 1], index[i]);
  for (const [id, n] of RADAR_HORIZONS) if (index[i + n]) put(id, start, priceAt(index[i + n][0]), index[i], index[i + n]);
  return out;
}

// ── Träffsäkerheten ─────────────────────────────────────────────────────────
// Måttet bestämdes innan radarn startade: gick topp-femtedelen bättre än de andra, över två säsonger?
const RADAR_BIG = 10;         // stort lyft eller fall: minst så många procentenheter från index på rapportdagen
const RADAR_BASE_PCT = 9.5;   // så stor andel lyfte så mycket hösten 2026 (326 bolag på huvudlistan)
const RADAR_GOAL_PCT = 19;    // det dubbla krävs av topp-femtedelen
const RADAR_MIN_SEASON = 25;  // färre rapporter än så ger ingen meningsfull femtedel

const radarSeason = (day) => `${day.slice(0, 4)}-${Math.ceil(Number(day.slice(5, 7)) / 3)}`; // '2027-1' = jan–mar 2027

function radarStats(rows) {
  const mean = (id) => {
    const v = rows.map((r) => r[id]).filter((x) => x != null);
    return { n: v.length, mean: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null };
  };
  const up = rows.filter((r) => r.ret_day_ix >= RADAR_BIG).length, down = rows.filter((r) => r.ret_day_ix <= -RADAR_BIG).length;
  return { n: rows.length, up, down, day: mean('ret_day_ix'), d20: mean('ret_20d_ix'), d60: mean('ret_60d_ix') };
}

// Låsta rader → { rows, seasons, all, skipped }. Femtedelen väljs inom varje säsong, så att en stark säsong inte tar alla
// platser. Uppskattade rapportdatum räknas inte, eftersom kursrörelsen då kan höra till fel dag.
//   rows    – raderna som räknas, nyast först, med top = i topp-femtedelen
//   seasons – [{ id, n, enough, top, all }], nyast först    all – samma sak för säsongerna med tillräckligt många
function radarHitRate(locked) {
  const skipped = { waiting: 0, estimate: 0, noScore: 0 };
  const usable = locked.filter((r) => {
    const why = r.estimate ? 'estimate' : r.score == null ? 'noScore' : r.ret_day_ix == null ? 'waiting' : null;
    if (why) skipped[why]++;
    return !why;
  });
  const bySeason = new Map();
  for (const r of radarOnePer(usable, (x) => `${radarCompany(x)}|${radarSeason(x.report_date)}`)) {
    const id = radarSeason(r.report_date);
    if (!bySeason.has(id)) bySeason.set(id, []);
    bySeason.get(id).push(r);
  }
  const rows = [], seasons = [];
  for (const [id, list] of [...bySeason].sort((a, b) => b[0].localeCompare(a[0]))) {
    const enough = list.length >= RADAR_MIN_SEASON;
    const ranked = [...list].sort((a, b) => b.score - a.score || a.ticker.localeCompare(b.ticker));
    const cut = enough ? Math.round(ranked.length / 5) : 0;
    const marked = ranked.map((r, i) => ({ ...r, top: i < cut }));
    rows.push(...marked);
    seasons.push({ id, n: list.length, enough, top: radarStats(marked.filter((r) => r.top)), all: radarStats(marked) });
  }
  rows.sort((a, b) => b.report_date.localeCompare(a.report_date) || b.score - a.score);
  const ok = new Set(seasons.filter((s) => s.enough).map((s) => s.id));
  const counted = rows.filter((r) => ok.has(radarSeason(r.report_date)));
  return { rows, seasons, skipped, all: { n: counted.length, seasons: ok.size, top: radarStats(counted.filter((r) => r.top)), all: radarStats(counted) } };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    RADAR_VERSION, RADAR_FULL, RADAR_BIG, RADAR_MIN_SEASON, radarScoreRow, radarTurnaround, radarEstimateChange, radarInsiderNet,
    radarOnePer, radarCompany, radarOutcome, radarDaysSince, radarSeason, radarHitRate
  };
}
