// conny-stocks · Portföljens risk: kurshistoriken den räknas på och kortet i Min portfölj. Uträkningen ligger i
// shared/risk.js.
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.

// Valutorna, världsindex (fonden ACWI) och guldet, fem år bakåt. Innehavens egna kurser hämtas redan till portföljtabellen.
let riskMarket = null; // { at, asked, fx, world, gold }
async function loadRiskMarket(currencies) {
  const need = [...new Set(['USD', ...currencies])].filter(c => FX_SYMBOL[c]);
  if(riskMarket && Date.now() - riskMarket.at < 3600000 && need.every(c => riskMarket.asked.includes(c))) return riskMarket;
  const s = await fetchSparkSeries([...need.map(c => FX_SYMBOL[c]), 'ACWI', 'GC=F'], '5y');
  const m = { at: Date.now(), asked: need, fx: Object.fromEntries(need.filter(c => s[FX_SYMBOL[c]]).map(c => [c, s[FX_SYMBOL[c]]])), world: s.ACWI || null, gold: s['GC=F'] || null };
  if(m.world) riskMarket = m; // annars provas det igen nästa gång
  return m;
}

// holdings ur pmHoldings eller pmFundHoldings, hist = fem års kurser per ticker. null när historiken inte går att hämta.
async function holdingsRisk(holdings, cash, hist) {
  const m = await loadRiskMarket(holdings.map(h => h.currency));
  return portfolioRisk({ cash, fx: m.fx, world: m.world, gold: m.gold,
    holdings: holdings.map(h => ({ key: h.ticker, value: h.value_sek, currency: h.currency || 'SEK', classes: (h.content || {}).classes, series: hist[h.ticker] || null })) });
}

// Vad portföljen väntas falla om världsindex faller 30 %, som det gjorde i kronor våren 2020. De senaste fem åren saknar ett
// så stort fall: det värsta var 24 %, våren 2025.
const RISK_SHOCK = 30;
const riskShock = r => Math.round(r.beta_world * -RISK_SHOCK);
const riskMonth = d => new Date(d.slice(0, 7) + '-01').toLocaleDateString('sv-SE', { month: 'short', year: 'numeric' });
const riskText = v => (fmtSekNum(v, 0) + ' %').replace(/^-/, '−').replace(/^−0 /, '0 ');

// Kortet i Min portfölj.
async function renderPortfolioRisk() {
  const el = document.getElementById('pf-risk');
  if(!el) return;
  el.innerHTML = '<span class="muted" style="font-size:12px">Räknar risken på fem års kurser…</span>';
  const holdings = pmHoldings(), r = await holdingsRisk(holdings, portfolioCash, pfHistory).catch(() => null);
  if(!r) { el.innerHTML = '<span class="muted" style="font-size:12px">Risken gick inte att räkna, eftersom kurshistoriken inte gick att hämta. Försök igen om en stund.</span>'; return; }
  const total = holdings.reduce((s, h) => s + (h.value_sek || 0), 0) + portfolioCash, d = r.drawdowns[0], w = r.world;
  const tile = (label, value, note) => `<div><div class="cio-note">${label}</div><div style="font-weight:600">${value}</div><div class="cio-note">${note}</div></div>`;
  const most = holdings.map(h => ({ name: h.name, share: (r.holdings[h.ticker] || {}).risk_share_pct, weight: (h.value_sek || 0) / total * 100 })).filter(x => x.share >= 1).sort((a, b) => b.share - a.share).slice(0, 4);
  el.innerHTML = `<div style="font-weight:600;margin-bottom:8px">Risk <span class="muted" style="font-weight:400;font-size:12px">· dagens innehav i kronor, räknat bakåt till ${riskMonth(r.from)}</span></div>
    <div class="cio-strip">${tile('Största nedgången', d ? riskText(d.pct) : 'under 5 %', d ? `${riskMonth(d.from)} – ${riskMonth(d.to)}, världsindex ${riskText(d.world_pct)}` : '') +
      tile('Sämsta månaden', riskText(r.worst_month.pct), `${riskMonth(r.worst_month.month)}. Världsindex sämsta: ${riskText(w.worst_month_pct)}`) +
      tile('Svängningar per år', riskText(r.volatility_pct), `världsindex ${riskText(w.volatility_pct)}`) +
      tile(`Om världsindex faller ${RISK_SHOCK} %`, riskText(riskShock(r)), `som våren 2020, ungefär ${fmtSekNum(Math.round(riskShock(r) / 100 * total / 1000) * 1000, 0).replace(/^-/, '−')} kr`)}</div>
    <div class="cio-sectors" style="margin-bottom:0">${most.length ? `<span class="muted">Står för mest av svängningarna:</span> ${most.map(x => `${escHtml(x.name)} ${riskText(x.share)} <span class="muted">(${riskText(x.weight)} av värdet)</span>`).join(' · ')}` : ''}${
      r.own_history_pct < 90 ? `<br><span class="cio-note">Innehavens egna kurser täcker ${r.own_history_pct} %. För resten används världsindex, guldpriset eller stillastående räntor, beroende på vad innehavet är.</span>` : ''}</div>`;
}
