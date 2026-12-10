// conny-stocks · Vad innehaven innehåller (uppgifter från Avanza per ISIN) och portföljen som triagen och
// djupanalysen får den. Reglerna för tillgångsslag, sektorer och bolag ligger i shared/holdings.js.
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.

// ── Uppgifter från Avanza ──
// Vad ISIN-koden står för ändras inte, och fondernas innehåll uppdateras en gång i månaden. Sparas därför i
// webbläsaren i 30 dagar. En kod som Avanza inte känner till prövas igen efter tre.
const INSTRUMENTS_LS = 'instruments';
let instruments = (() => { try { return JSON.parse(localStorage.getItem(INSTRUMENTS_LS)) || {}; } catch(e) { return {}; } })(); // { isin: { kind, id, name, fund?, at } }

async function loadInstruments(isins) {
  const fresh = x => x && daysAgo(x.at) < (x.kind ? 30 : 3);
  const need = [...new Set(isins)].filter(i => ISIN_RE.test(i || '') && !fresh(instruments[i]));
  const load = async isin => {
    try {
      const r = await avanzaSearch(isin, []);
      if(!Array.isArray(r.hits)) return; // fel hos Avanza – säger inget om koden
      const hit = r.hits[0], guide = hit && hit.type === 'FUND' ? await avanzaGet('/_api/fund-guide/guide/' + hit.orderBookId) : null;
      instruments[isin] = { ...(avanzaInstrument(hit, guide && guide.isin === isin ? guide : null) || { kind: null }), at: Date.now() };
    } catch(e) { /* de sparade uppgifterna gäller, annars Yahoos */ }
  };
  for(let i = 0; i < need.length; i += 5) await Promise.all(need.slice(i, i + 5).map(load));
  if(need.length) try { localStorage.setItem(INSTRUMENTS_LS, JSON.stringify(instruments)); } catch(e) {}
}

// "Aktier" eller "Aktier 76 %, Långa räntor 24 %".
const classText = content => Object.entries(content.classes).map(([k, v], i, all) => all.length > 1 ? `${k} ${Math.round(v * 100)} %` : k).join(', ');
// Innehaven ur pmHoldings eller pmFundHoldings → hela portföljens innehåll.
const holdingsContent = (holdings, cash) => portfolioContent(holdings.map(h => ({ name: h.name, isin: h.isin, longName: h.long_name, value: h.value_sek, content: h.content })), cash);
const largestCompanies = (c, min = 1, max = 10) => c.companies.filter(x => x.direct + x.viaFunds >= min).slice(0, max)
  .map(x => ({ name: x.name, direct_pct: pmR(x.direct), via_funds_pct: pmR(x.viaFunds) }));

// Hur många bolag som ägs direkt. A- och B-aktien, eller depåbeviset och hemmaaktien, är samma bolag.
const directCompanies = holdings => new Set(holdings.filter(h => h.content && h.content.kind === 'aktie').map(h => h.long_name ? companyKey(h.long_name) : companyKey(h.name, true))).size;

// ── Rutan i Min portfölj: innehållet mot CIO-råden och profilens mål ──
async function renderPortfolioContent() {
  const el = document.getElementById('pf-content'), c = holdingsContent(pmHoldings(), portfolioCash);
  if(!el || !c) return;
  const cio = await latestCioDirective(), advice = new Map(cioAdvice(cio && cio.allocation)), known = Object.values(CIO_CLASSES);
  const pct = v => fmtSekNum(v, v < 10 ? 1 : 0) + ' %', nice = v => v[0] + v.slice(1).toLowerCase();
  const color = v => v === 'ÖVERVIKT' ? 'var(--green)' : v === 'UNDERVIKT' ? 'var(--red)' : 'var(--text3)';
  const tiles = [...known, ...Object.keys(c.classes).filter(k => !known.includes(k))].filter(k => c.classes[k] || advice.has(k));
  const list = (o, n) => Object.entries(o).slice(0, n).map(([k, v]) => `${escHtml(k)} ${pct(v)}`).join(' · ');
  const companies = largestCompanies(c, 2, 5).map(x => `${escHtml(x.name)} ${pct(x.direct_pct + x.via_funds_pct)}${!x.direct_pct ? ' via fonder' : x.via_funds_pct >= 0.1 ? ` (varav ${pct(x.via_funds_pct)} via fonder)` : ''}`).join(' · ');
  const profile = investorProfile(), targets = profileTargets(profile, c, cio && cio.allocation), direct = directCompanies(pmHoldings());
  const mark = (off, txt) => `<span style="color:${off ? 'var(--amber)' : 'var(--text3)'}">${txt}</span>`;
  const goals = !targets ? '' : `<span class="muted" title="Normalläget i din profil, flyttat åt det håll CIO-analysen råder">Mål enligt din profil:</span> ${[...targets.filter(t => t.target_pct).map(t => `${t.part} ${t.target_pct.join('–')} % ${mark(t.gap_pp, `(nu ${pct(t.now_pct)}${t.gap_pp ? t.gap_pp < 0 ? ', över' : ', under' : ''})`)}`),
    profile.min_companies && `minst ${profile.min_companies} bolag ${mark(direct < profile.min_companies, `(nu ${direct})`)}`].filter(Boolean).join(' · ')}<br>`;
  el.innerHTML = `<div style="font-weight:600;margin-bottom:8px">Vad portföljen innehåller <span class="muted" style="font-weight:400;font-size:12px">· fonderna räknas efter sitt innehåll${advice.size ? `, mot CIO-råden från ${escHtml(cio.date)}` : ''}</span></div>
    <div class="cio-strip">${tiles.map(k => `<div><div class="cio-note">${escHtml(k)}</div><div style="font-weight:600">${pct(c.classes[k] || 0)}</div><div class="cio-note" style="color:${color(advice.get(k))}">${advice.has(k) ? 'CIO: ' + nice(advice.get(k)) : ''}</div></div>`).join('')}</div>
    <div class="cio-sectors">${goals}${Object.keys(c.sectors).length ? `<span class="muted">Sektorer:</span> ${list(c.sectors, 8)}<br>` : ''}<span class="muted">Valutor:</span> ${list(c.currencies, 6)}${companies ? `<br><span class="muted">Största bolag:</span> ${companies}` : ''}${
      c.unknown.length ? `<br><span style="color:var(--amber)">Gick inte att klassa: ${escHtml(c.unknown.join(', '))}</span>` : ''}${c.estimated.length ? `<br><span class="cio-note">Uppskattad fördelning: ${escHtml(c.estimated.join(', '))}</span>` : ''}</div>`;
}

// ── Senaste genomlysningen av en portfölj ──
// → { ts, needs, decisions } eller null. needs = avsnitt 5 (Strategisk vägledning): vad portföljen behöver.
// decisions = blocket <decisions> med målvikterna, till slutsteget (js/final-step.js). null för genomlysningar före 2026-12-08.
let reviewCache = {}; // titel → { at, uid, value } – raden ritas på flera ställen
async function latestReview(title) {
  const uid = currentUser ? currentUser.id : null, local = aiAnalyses.find(a => a.title === title);
  let hit = reviewCache[title];
  if(!hit || hit.uid !== uid || Date.now() - hit.at > 60000) {
    hit = { at: Date.now(), uid, value: null };
    if(sb && uid) try {
      const { data } = await sb.from('analyses').select('created_at,answer').eq('title', title).order('created_at', { ascending: false }).limit(1);
      if(data && data[0]) hit.value = { ts: Date.parse(data[0].created_at), answer: data[0].answer };
    } catch(e) {}
    reviewCache[title] = hit;
  }
  const a = [hit.value, local].filter(Boolean).sort((x, y) => y.ts - x.ts)[0];
  if(!a) return null;
  const m = ('\n' + a.answer).match(/\n#{1,4}\s*5[.)][^\n]*\n([\s\S]*?)(?=\n#{1,4}\s*6[.)]|\n<|$)/);
  const decisions = parseTagJson(a.answer, 'decisions');
  return { ts: a.ts, needs: m ? m[1].trim().slice(0, 2000) : null, decisions: Array.isArray(decisions) ? decisions : null };
}

// ── Portföljen till triagen och djupanalysen ──
// Andelar och innehåll, inga belopp. reviewTitle = genomlysningen som screenerns filter kom från: gällde den en
// AI-fond eller modellportfölj är det den portföljen som räknas, annars Min portfölj. Går att stänga av med
// krysset på raden "Väg in" (inställningen 'ai_portfolio').
const aiPortfolioOn = () => getSetting('ai_portfolio', { use: true }).use !== false;
function setAiPortfolio(use) { setSetting('ai_portfolio', { use }); renderPortfolioUse(); }
const reviewedFund = title => { const m = String(title || '').match(/· (?:AI-fond|Modellportfölj): (.+)$/); return m ? aiFunds.find(f => f.name === m[1]) : null; };

// → { label, content, holdings, fund, brief } eller null. brief = det modellen får, fund = en AI-fond eller modellportfölj.
async function aiPortfolio(reviewTitle, cio) {
  if(!aiPortfolioOn()) return null;
  try {
    const fund = reviewedFund(reviewTitle);
    if(!fund) { await syncPortfolio(); if(portfolio.length && (!pfEnriched.length || Date.now() - pfPricedAt > 15 * 60 * 1000)) await pricePortfolio(false); }
    const holdings = fund ? await pmFundHoldings(fund) : portfolio.length ? pmHoldings() : [], content = holdingsContent(holdings, fund ? fund.cashSek : portfolioCash);
    if(!holdings.length || !content) return null;
    const review = await latestReview(fund ? reviewTitle : PM_TITLE_PORTFOLIO), day = ts => new Date(ts).toLocaleDateString('sv-SE'), imported = !fund && portfolioMeta().imported_at;
    const weight = h => h.value_sek != null ? pmR(h.value_sek / content.total * 100) : null;
    const targets = fund ? null : profileTargets(investorProfile(), content, cio && cio.allocation);
    return { holdings, content, fund: !!fund, label: `${fund ? fund.name : 'Min portfölj'}${imported ? ` importerad ${day(imported)}` : ''}${review && review.needs ? `, behov ur genomlysningen ${day(review.ts)}` : ''}`,
      brief: { name: fund ? fund.name : 'Min portfölj', ...(fund ? {} : { imported_at: imported ? day(imported) : null }),
        ...(targets ? { allocation_targets: targets.map(({ gap_pp, ...t }) => t) } : {}), direct_companies: directCompanies(holdings),
        asset_class_weights_pct: content.classes, sector_weights_pct: content.sectors, currency_exposure_pct: content.currencies, largest_companies: largestCompanies(content),
        holdings: holdings.map(h => ({ name: h.name, weight_pct: weight(h), asset_class: classText(h.content), ...(h.content.kind === 'aktie' ? { sector: h.content.label } : {}) })).sort((a, b) => (b.weight_pct || 0) - (a.weight_pct || 0)),
        needs: review && review.needs ? { from_review: day(review.ts), age_days: daysAgo(review.ts), text: review.needs } : null } };
  } catch(e) { console.warn('portföljen till AI:n:', e.message); return null; }
}

// Raden "Väg in" vid triagen och djupanalysen: vilken portfölj och vilken genomlysning, och hur gamla de är.
async function renderPortfolioUse() {
  const els = document.querySelectorAll('.pf-use');
  if(!els.length) return;
  if(!portfolio.length) await syncPortfolio(); // ny webbläsare: innehaven kan ligga i molnet
  const fund = reviewedFund(screenerReviewTitle()), name = fund ? fund.name : 'Min portfölj', review = await latestReview(fund ? screenerReviewTitle() : PM_TITLE_PORTFOLIO);
  const imported = portfolioMeta().imported_at, old = ts => `<span style="color:${daysAgo(ts) > PF_OLD_DAYS ? 'var(--amber)' : 'inherit'}">${agoText(ts)}</span>`;
  const html = !fund && !portfolio.length ? 'Ingen portfölj är sparad, så AI:n vet inte vad du redan äger.'
    : `<label style="cursor:pointer"><input type="checkbox" ${aiPortfolioOn() ? 'checked' : ''} onchange="setAiPortfolio(this.checked)"> Väg in ${escHtml(name)}</label>${!aiPortfolioOn() ? '' : `<span>${
      fund ? `${fund.holdings.length} innehav` : `${portfolio.length} innehav, ${imported ? 'importerade ' + old(imported) : 'okänt importdatum'}`} · ${
      review && review.needs ? 'behov ur genomlysningen ' + old(review.ts) : 'ingen genomlysning att hämta behov ur'}</span>`}`;
  const missing = fund || investorProfile() ? '' : `<span>Profil saknas, <span class="card-link" style="float:none;font-size:12px" onclick="showSection('portfolio')">fyll i den i Min portfölj</span></span>`;
  els.forEach(el => { el.innerHTML = html + missing; });
}
