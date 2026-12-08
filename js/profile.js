// conny-stocks · Investerarprofilen: kortet och formuläret i Min portfölj. Reglerna och texten som AI:n får ligger
// i shared/profile.js.
// Laddas av index.html som vanligt <script> i fast ordning – alla filer delar globalt
// scope. Kod som körs direkt vid laddning får bara använda det som redan definierats
// i tidigare filer; allt annat anropas först från init.js eller vid användning.

// Sparas i webbläsaren och i molnet (user-settings.js, nyckeln 'profile'). null = inte ifylld.
const investorProfile = () => getSetting('profile', null);
// Vem ett AI-steg arbetar för. AI-fonder och modellportföljer följer sitt eget mandat, inte profilen.
const clientOf = testPortfolio => testPortfolio ? 'test' : investorProfile();
// Till raden "Byggde på" i den sparade analysen.
const profileBasis = () => investorProfile() ? `din profil (${new Date(userSettings.profile.at).toLocaleDateString('sv-SE')})` : 'ingen investerarprofil';

let profileOpen = false; // formuläret är öppet – portföljvyn ritas om ibland och får inte skriva över det
function renderProfile() {
  const el = document.getElementById('pf-profile');
  if(!el || profileOpen) return;
  const p = investorProfile(), note = p && settingsCloudNote('Uppgifterna');
  const more = (title, html) => `<details><summary>${title}</summary><div>${html}</div></details>`;
  el.innerHTML = `<div class="profile-head"><b>Din investerarprofil</b><span class="muted">· följs av genomlysningen, AI-triagen och djupanalysen</span>
      <button class="${p ? 'ghost-btn' : 'action-btn'}" onclick="editProfile()">${p ? 'Ändra' : 'Fyll i'}</button></div>
    <div class="profile-text">${p ? escHtml(profileSummary(p)) + (p.goal ? `<br>Mål: ${escHtml(p.goal)}` : '')
      : 'Utan profil vet AI:n inte hur länge du sparar, hur portföljen ska vara fördelad eller vilka affärer som är för små, så den får gissa.'}${note ? `<br><span class="muted">${escHtml(note)}</span>` : ''}</div>
    ${!p ? '' : more('Det här får AI:n veta', `<span style="white-space:pre-line">${escHtml(clientFrame(p, true))}</span><br><span class="muted">Triagen och djupanalysen får inga belopp.</span>`) +
      more('Billigaste courtageklassen hos Avanza', `Svenska aktier: ${courtageText('SEK')}.<br>Amerikanska aktier: ${courtageText('USD')}. Aktier i euro, pund och franc har samma gränser i sin valuta.<br>
        <a href="https://www.avanza.se/min-profil/installningar/courtageklasser.html" target="_blank" rel="noopener" style="color:var(--accent)">Byt klass hos Avanza</a> före affären. Det går att göra hur ofta som helst.`)}`;
}

function editProfile() {
  const el = document.getElementById('pf-profile');
  const p = investorProfile() || { years: [], normal: {}, band: 15, risk: 'medium', act: 'month', funds: true };
  const num = (key, v, unit, label) => `<input class="filter-input" data-p="${key}" inputmode="decimal" aria-label="${label}" value="${v == null ? '' : v >= 1000 ? fmtSekNum(v, 0) : String(v).replace('.', ',')}" oninput="showProfileSum()"> ${unit}`;
  const pick = (key, v, options) => `<select class="filter-input" data-p="${key}">${options.map(([k, txt]) => `<option value="${k}"${k === v ? ' selected' : ''}>${txt}</option>`).join('')}</select>`;
  const field = (title, html, hint) => `<div><b>${title}</b><div>${html}</div><div class="cio-note">${hint}</div></div>`;
  profileOpen = true;
  el.innerHTML = `<div class="profile-head"><b>Din investerarprofil</b><span class="muted">· fyll i horisont och normalläge. Resten får vara tomt om du inte har något krav</span></div>
    <div class="profile-form">
      ${field('Horisont', `${num('from', p.years[0], 'till', 'Horisont från')} ${num('to', p.years[1], 'år', 'Horisont till')}`, 'När du tror att du behöver pengarna')}
      ${field('Mål', `<input class="filter-input" data-p="goal" maxlength="200" aria-label="Mål" style="width:100%" placeholder="vad pengarna ska gå till" value="${escHtml(p.goal || '')}">`, 'Med egna ord')}
      <div class="wide">${field('Normalläge', PROFILE_PARTS.map(x => `<span>${x.name} ${num(x.key, p.normal[x.key], '%', x.name)}</span>`).join(' ') + ' <span id="pf-profile-sum"></span>', 'Så ska portföljen vara fördelad när inget särskilt talar för något annat. Fonder räknas efter sitt innehåll.')}</div>
      ${field('Får avvika', num('band', p.band, 'procentenheter', 'Får avvika'), 'Så långt CIO-analysens råd får flytta varje del')}
      ${field('Risk', pick('risk', p.risk, [['low', 'Låg: undviker stora nedgångar'], ['medium', 'Medelhög: tål en vanlig nedgång'], ['high', 'Hög: tål stora nedgångar']]), 'Högre risk för högre avkastning på sikt')}
      ${field('Minsta antal bolag', num('min_companies', p.min_companies, 'bolag', 'Minsta antal bolag'), 'Som du äger direkt, inte via fonder')}
      ${field('Största andel i en aktie', num('max_stock_pct', p.max_stock_pct, '%', 'Största andel i en aktie'), 'Tomt = inget tak')}
      ${field('Minsta affär', num('min_trade_sek', p.min_trade_sek, 'kr', 'Minsta affär'), 'Mindre affärer föreslås inte')}
      ${field('Sparande', num('monthly_sek', p.monthly_sek, 'kr i månaden', 'Sparande per månad'), 'Går till köp, så att mindre behöver säljas')}
      ${field('Du handlar på råden', pick('act', p.act, Object.entries(PROFILE_ACT)), 'Råden ska hålla till nästa gång')}
      ${field('Fonder', `<label style="cursor:pointer"><input type="checkbox" data-p="funds"${p.funds ? ' checked' : ''}> Råden får gälla fonderna</label>`, 'Annars bara aktierna')}
    </div>
    <div id="pf-profile-msg" style="color:var(--red);font-size:12px;margin-bottom:10px"></div>
    <button class="action-btn" onclick="saveProfile()">Spara</button> <button class="ghost-btn" onclick="closeProfile()">Avbryt</button>`;
  showProfileSum();
}

const profileFields = () => Object.fromEntries([...document.querySelectorAll('#pf-profile [data-p]')].map(i => [i.dataset.p, i.type === 'checkbox' ? i.checked : i.value]));
// Summan av normalläget medan man skriver.
function showProfileSum() {
  const f = profileFields(), sum = PROFILE_PARTS.reduce((s, x) => s + (pfNum(f[x.key]) || 0), 0), el = document.getElementById('pf-profile-sum');
  el.textContent = `Summa ${fmtSekNum(sum, sum % 1 ? 1 : 0)} %`;
  el.style.color = Math.abs(sum - 100) < 0.05 ? 'var(--green)' : 'var(--amber)';
}
function closeProfile() { profileOpen = false; renderProfile(); }
async function saveProfile() {
  const { profile, errors } = readProfile(profileFields());
  if(!profile) { document.getElementById('pf-profile-msg').innerHTML = errors.map(escHtml).join('<br>'); return; }
  const stored = setSetting('profile', profile);
  closeProfile();
  renderPortfolioContent(); renderPortfolioUse(); // målen och raden vid triagen följer profilen
  await stored; renderProfile();                  // raden om molnet, när svaret har kommit
}
