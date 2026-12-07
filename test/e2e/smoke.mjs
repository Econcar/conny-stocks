// Webbläsartest (röktest) av appen – körs av verify.mjs före varje deploy.
// Inga npm-beroenden: startar Chrome/Edge headless och styr den via DevTools-
// protokollet med Nodes inbyggda WebSocket (Node 22+). Den LOKALA koden servas
// från repot; /api/* skickas vidare till sajten, så det är den nya koden som
// testas – mot riktig data. Inga AI-anrop görs (kostar inget).
//
//   node test/e2e/smoke.mjs          (SKIP_E2E=1 hoppar över)
// Avslutar med kod ≠ 0 om något test fallerar. Saknas webbläsare: varning, kod 0.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, extname, normalize } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PROD = process.env.E2E_API_BASE || 'https://conny-stocks.pages.dev';
const BROWSERS = [
  process.env.E2E_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].filter(Boolean);

if (process.env.SKIP_E2E === '1') { console.log('  – webbläsartest överhoppat (SKIP_E2E=1)'); process.exit(0); }
const browserPath = BROWSERS.find(p => existsSync(p));
if (!browserPath) { console.log('  ⚠ ingen Chrome/Edge hittad – webbläsartestet hoppas över'); process.exit(0); }
if (typeof WebSocket === 'undefined') { console.log('  ⚠ Node saknar WebSocket (kräver Node 22+) – webbläsartestet hoppas över'); process.exit(0); }

// ── Lokal server: statiska filer från repot + /api/* vidare till sajten ──
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const server = createServer(async (req, res) => {
  try {
    if (req.url.startsWith('/api/')) {
      const body = req.method === 'GET' ? undefined : await new Promise(r => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => r(Buffer.concat(c))); });
      const up = await fetch(PROD + req.url, { method: req.method, body, headers: { 'content-type': req.headers['content-type'] || 'application/json' } });
      res.writeHead(up.status, { 'content-type': up.headers.get('content-type') || 'application/json' });
      return res.end(Buffer.from(await up.arrayBuffer()));
    }
    const path = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^([/\\])+/, '') || 'index.html';
    if (path.startsWith('..')) { res.writeHead(403); return res.end(); }
    const file = join(ROOT, path);
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch (e) { if (!res.headersSent) res.writeHead(404); res.end(String(e.message)); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const APP = `http://127.0.0.1:${server.address().port}/`;

// ── Webbläsare + minimal DevTools-klient ──
const profile = mkdtempSync(join(tmpdir(), 'conny-e2e-'));
const chrome = spawn(browserPath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1400,1000', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsBrowser = await new Promise((resolve, reject) => {
  let buf = '';
  const t = setTimeout(() => reject(new Error('webbläsaren startade inte')), 20000);
  chrome.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); resolve(m[1]); } });
});
const port = new URL(wsBrowser).port;
const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 0;
const pending = new Map(), listeners = [];
ws.onmessage = ev => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result); }
  else if (msg.method) listeners.forEach(l => l(msg));
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Okontrollerade fel i sidan (exceptions + ohanterade promise-avvisningar).
const pageErrors = [];
listeners.push(m => {
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    pageErrors.push(((d.exception && d.exception.description) || d.text || '').split('\n')[0]);
  }
});
await send('Runtime.enable');
await send('Page.enable');

async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text).split('\n')[0]);
  return r.result.value;
}
async function open(url) {
  const loaded = new Promise(r => listeners.push(m => { if (m.method === 'Page.loadEventFired') r(); }));
  await send('Page.navigate', { url });
  await Promise.race([loaded, sleep(20000)]);
  await sleep(1500);
}

// ── Testerna ──
let failed = 0;
async function check(name, fn) {
  const before = pageErrors.length;
  try {
    await fn();
    const fresh = pageErrors.slice(before);
    if (fresh.length) throw new Error('fel i sidan: ' + fresh.join(' | '));
    console.log(`  ✔ ${name}`);
  } catch (e) { failed++; console.error(`  ✖ ${name}\n    ${e.message}`); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

try {
  await check('sidan laddar utan fel', async () => {
    await open(APP);
    assert(await evaluate(`return typeof showSection === 'function' && typeof formatMemo === 'function'`), 'appens funktioner saknas');
    assert(/^Version \d+ · /.test(await evaluate(`return document.getElementById('app-version').textContent`)), 'versionsnumret visas inte');
  });

  await check('alla flikar går att öppna', async () => {
    const sections = await evaluate(`return [...document.querySelectorAll('.section')].map(s => s.id.replace('section-', '')).filter(s => s !== 'detail')`);
    assert(sections.length >= 10, `bara ${sections.length} flikar hittades`);
    for (const s of sections) {
      await evaluate(`showSection('${s}')`);
      await sleep(700);
      assert(await evaluate(`return document.getElementById('section-${s}').classList.contains('active')`), `fliken ${s} aktiverades inte`);
    }
    await sleep(2500); // låt flikarnas hämtningar landa – fel där fångas också
  });

  await check('aktiesidan laddar (Aktiedetalj)', async () => {
    await evaluate(`await loadStock('AAPL', 'Apple')`);
    await sleep(1500);
    const r = await evaluate(`return { ticker: currentTicker, deep: !!document.getElementById('d-deep-btn'), price: document.getElementById('d-price').textContent }`);
    assert(r.ticker === 'AAPL' && r.deep, 'aktiesidan eller djupanalysknappen saknas');
  });

  await check('guiden "Så kör du AI-analyserna" finns vid varje steg', async () => {
    const n = await evaluate(`return [...document.querySelectorAll('.ai-guide[data-here]')].filter(e => e.textContent.includes('Så kör du AI-analyserna')).length`);
    assert(n >= 3, `bara ${n} ifyllda guider`);
  });

  await check('promemorian döljer <screener_config> och escapar HTML', async () => {
    const html = await evaluate(`return formatMemo('### Rubrik\\nP/E < 15 **fet**\\n<screener_config>{"sectors":["Försvar"]}</screener_config>')`);
    assert(!html.includes('screener_config') && !html.includes('Försvar'), 'blocket syns i texten');
    assert(html.includes('&lt; 15') && html.includes('<strong>fet</strong>'), 'escaping/fetstil fel');
    // Tabeller radbryter i cellerna i stället för att kapas i kanten (övriga tabeller är nowrap).
    const wrap = await evaluate(`const d = document.createElement('div'); d.className = 'memo'; d.style.width = '400px';
      d.innerHTML = formatMemo('| Slag | Kommentar |\\n|---|---|\\n| Aktier | ' + 'lång kommentar '.repeat(30) + '|');
      document.body.appendChild(d); const td = d.querySelector('td:last-child'), m = d.querySelector('.memo-table');
      const r = { ws: getComputedStyle(td).whiteSpace, fits: m.scrollWidth <= m.clientWidth + 1 }; d.remove(); return r;`);
    assert(wrap.ws === 'normal' && wrap.fits, 'tabellcellerna radbryts inte: ' + JSON.stringify(wrap));
  });

  await check('⚡ Applicera AI:ns filter fyller i Aktiescreenern', async () => {
    const answer = '### 1. Åtgärder\\n- SÄLJ: X\\n\\n<screener_config>\\n{"sectors":["Försvar","Hälsovård"],"regions":["USA","Norden"],"max_pe":22,"max_ev_ebitda":12,"min_roe":15,"require_positive_fcf":true}\\n</screener_config>';
    await evaluate(`localStorage.setItem('ai_analyses', JSON.stringify([{ ts: Date.now(), title: 'Portföljgenomlysning · Min portfölj', model: 'test', answer: '${answer}' }]))`);
    await open(APP);
    await evaluate(`showSection('analyses')`);
    await sleep(1500);
    const clicked = await evaluate(`const b = [...document.querySelectorAll('#analyses-list button')].find(x => x.textContent.includes('Applicera')); if (b) b.click(); return !!b`);
    assert(clicked, 'knappen saknas i Sparade analyser');
    await sleep(1500);
    const r = await evaluate(`return { section: currentSection,
      regions: [...document.querySelectorAll('#region-filters .filter-chip.on')].map(c => c.dataset.r).sort().join(','),
      sectors: [...document.querySelectorAll('#sector-filters .filter-chip.on')].map(c => c.dataset.s).sort().join(','),
      pe: document.getElementById('nf-maxPe').value, ev: document.getElementById('nf-maxEvEbitda').value,
      roe: document.getElementById('nf-minRoe').value, fcf: document.getElementById('nf-posFcf').checked,
      params: screenerParams(0, 50) }`);
    assert(r.section === 'screener', 'screenern öppnades inte');
    assert(r.regions === 'norden,us' && r.sectors === 'Försvar,Hälsovård', `fel chips: ${r.regions} / ${r.sectors}`);
    assert(r.pe === '22' && r.ev === '12' && r.roe === '15' && r.fcf, 'nyckeltalsfälten fylldes inte i');
    assert(/maxPe=22/.test(r.params) && /posFcf=1/.test(r.params), 'filtren följer inte med i frågan');
    await evaluate(`localStorage.removeItem('ai_analyses')`);
  });

  await check('kostnadstaket stoppar AI-anrop när budgeten är slut', async () => {
    // Simulerad månadskostnad + "Avbryt" i dialogen – inget riktigt anrop görs.
    const r = await evaluate(`
      const realSpend = aiMonthSpend, realConfirm = window.confirm, realFetch = window.fetch;
      let claudeCalls = 0, asked = '';
      window.fetch = (u, o) => { if(String(u).includes('/api/claude')) claudeCalls++; return realFetch(u, o); };
      aiMonthSpend = async () => ({ usd: 12.5, mine: 10, engine: 2.5 });
      window.confirm = msg => { asked = msg; return false; };
      try {
        localStorage.setItem('ai_budget_usd', '10');
        const stopped = await callClaudeStream({ model: 'x', max_tokens: 1, messages: [] });
        localStorage.setItem('ai_budget_usd', '100');
        const underBudget = await aiBudgetGate();
        localStorage.removeItem('ai_budget_usd');
        const noBudget = await aiBudgetGate();
        showSection('aicost');
        await new Promise(r => setTimeout(r, 800));
        return { stopped: stopped.error && stopped.error.message, asked, claudeCalls, underBudget, noBudget,
                 card: document.getElementById('aicost-budget').textContent.includes('Månadsbudget') };
      } finally { aiMonthSpend = realSpend; window.confirm = realConfirm; window.fetch = realFetch; }`);
    assert(/månadsbudgeten/i.test(r.stopped || ''), 'anropet stoppades inte');
    assert(r.asked.includes('$12.50 av $10.00') && r.claudeCalls === 0, 'fel fråga eller anrop gick ändå iväg');
    assert(r.underBudget === true && r.noBudget === true, 'spärren slog till under taket/utan tak');
    assert(r.card, 'budgetkortet visas inte i AI-kostnader');
  });

  await check('kreditvarningen: slut på krediter, lågt saldo och motorns stopp', async () => {
    // Simulerat 400-svar och simulerad kostnadslogg – inget riktigt anrop görs.
    const r = await evaluate(`
      const realFetch = window.fetch, realUser = currentUser, realFrom = sb.from;
      const banner = () => document.getElementById('ai-credit-banner').textContent;
      const wait = () => new Promise(r => setTimeout(r, 300));
      let rows = [];
      try {
        localStorage.removeItem('ai_credit_balance'); localStorage.removeItem('ai_credits_out_at'); aiCreditBannerClosed = false;
        window.fetch = async (u, o) => String(u).includes('/api/claude')
          ? new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }), { status: 400, headers: { 'content-type': 'application/json' } })
          : realFetch(u, o);
        const out = await callClaudeStream({ model: 'x', max_tokens: 1, messages: [] });
        await wait();
        const outBanner = banner();
        // Inloggad med påhittad logg: saldo $20 angivet för 2 dagar sedan, $17 förbrukat sedan dess.
        currentUser = { id: 'test' };
        // Supabase skickar högst 1000 rader per svar: aiUsageRows ska bläddra (1000 + 1000 + 500 = 2500).
        const pages = [];
        const big = { select(){ return big; }, gte(){ return big; }, order(){ return big; },
          range(a, b){ pages.push(a + '-' + b); return Promise.resolve({ data: Array.from({ length: Math.max(0, Math.min(b + 1, 2500) - a) }, () => ({ cost_usd: 0.001 })), error: null }); } };
        sb.from = () => big;
        const paged = await aiUsageRows('cost_usd', null);
        var paging = { n: paged.data.length, pages: pages.join(',') };
        const q = { select(){ return q; }, gte(){ return q; }, order(){ return q; }, range(){ return Promise.resolve({ data: rows, error: null }); } };
        sb.from = () => q;
        setAiCreditBalance('20'); await wait();
        const refilled = banner();
        localStorage.setItem('ai_credit_balance', JSON.stringify({ usd: 20, at: new Date(Date.now() - 2*86400000).toISOString() }));
        rows = [{ created_at: new Date(Date.now() - 3600000).toISOString(), context: 'engine-deep', cost_usd: 17 }];
        aiCreditCache = null; await renderAiCreditBanner();
        const lowBanner = banner();
        rows.unshift({ created_at: new Date().toISOString(), context: 'engine-credits-out', cost_usd: 0 });
        aiCreditCache = null; await renderAiCreditBanner();
        const engineBanner = banner();
        showSection('aicost'); await new Promise(r => setTimeout(r, 800));
        const card = document.getElementById('aicost-credits').innerHTML;
        return { msg: out.error && out.error.message, outBanner, refilled, lowBanner, engineBanner, paging,
                 card: card.includes('Anthropic-krediter') && card.includes('console.anthropic.com/settings/billing') };
      } finally {
        window.fetch = realFetch; currentUser = realUser; sb.from = realFrom; aiCreditCache = null;
        localStorage.removeItem('ai_credit_balance'); localStorage.removeItem('ai_credits_out_at'); renderAiCreditBanner();
      }`);
    assert(r.paging.n === 2500 && r.paging.pages === '0-999,1000-1999,2000-2999', 'kostnadsloggen bläddras inte förbi 1000 rader: ' + JSON.stringify(r.paging));
    assert(/krediterna på Anthropic-kontot är slut/i.test(r.msg || ''), 'kreditfelet översattes inte: ' + r.msg);
    assert(/krediterna är slut/i.test(r.outBanner), 'ingen varning när ett anrop stoppades');
    assert(r.refilled === '', 'varningen låg kvar efter nytt saldo');
    assert(/börjar ta slut[\s\S]*\$3\.00/.test(r.lowBanner), 'ingen förvarning vid lågt saldo: ' + r.lowBanner);
    assert(/motorn stoppades/.test(r.engineBanner), 'motorns stopp syns inte');
    assert(r.card, 'kreditkortet/Billing-länken saknas i AI-kostnader');
  });

  await check('motorns schema: pausa jobb och ändra intervall på AI-kostnader', async () => {
    // Simulerad engine_settings + kostnadslogg – inget sparas på riktigt.
    const r = await evaluate(`
      const realUser = currentUser, realFrom = sb.from;
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const iso = d => new Date(Date.now() - d*86400000).toISOString();
      const settingsRows = [{ id: 'megatrends', enabled: true, every_days: 7, last_run_at: iso(2) }, { id: 'cio', enabled: false, every_days: 1 }];
      const usage = [{ created_at: iso(0.1), context: 'engine-megatrends', model: 'claude-sonnet-5', cost_usd: 0.5 },
                     { created_at: iso(0.2), context: 'engine-cio', model: 'claude-sonnet-5', cost_usd: 0.1 },
                     { created_at: iso(0.3), context: 'chat', model: 'claude-sonnet-5', cost_usd: 0.05 }];
      const saved = [];
      let tableError = null;
      const freq = label => { const tr = [...document.querySelectorAll('#aicost-body tr')].find(t => t.textContent.includes(label)); return tr ? tr.children[1].textContent : null; };
      const job = id => document.querySelector('#engine-jobs tr[data-job="' + id + '"]');
      try {
        sb.from = t => {
          if(t === 'engine_settings') return {
            select: () => Promise.resolve(tableError ? { data: null, error: tableError } : { data: settingsRows.map(x => ({ ...x })), error: null }),
            upsert: row => { saved.push(row); const i = settingsRows.findIndex(x => x.id === row.id); if(i >= 0) Object.assign(settingsRows[i], row); else settingsRows.push({ ...row }); return Promise.resolve({ error: null }); } };
          const q = { select(){ return q; }, gte(){ return q; }, order(){ return q; }, eq(){ return q; },
            limit(){ return Promise.resolve({ data: [], error: null }); }, range(){ return Promise.resolve({ data: usage, error: null }); } };
          return q;
        };
        currentUser = { id: 'test' };
        showSection('aicost'); await wait(900);
        const before = { rows: document.querySelectorAll('#engine-jobs tbody tr').length,
          megaEvery: job('megatrends').querySelector('select').value, megaNext: job('megatrends').querySelector('.engine-next').textContent,
          cioOn: job('cio').querySelector('input[type=checkbox]').checked, cioNext: job('cio').querySelector('.engine-next').textContent,
          freqMega: freq('Motor · megatrender'), freqCio: freq('Motor · CIO-analys'), freqChat: freq('Du · AI-chatt') };
        const sel = job('megatrends').querySelector('select'); sel.value = '14'; sel.dispatchEvent(new Event('change'));
        await wait(400);
        const changed = { saved: saved[saved.length - 1], freqMega: freq('Motor · megatrender') };
        document.getElementById('engine-pause-all').click(); await wait(400);
        const paused = { saved: saved[saved.length - 1], status: document.getElementById('engine-status').textContent,
          freqMega: freq('Motor · megatrender'), btn: document.getElementById('engine-pause-all').textContent };
        currentUser = null; await renderEngineSchedule();
        const loggedOut = { disabled: job('news').querySelector('input').disabled, note: document.getElementById('aicost-schedule').textContent.includes('Logga in') };
        currentUser = { id: 'test' }; tableError = { code: 'PGRST205', message: "Could not find the table 'public.engine_settings'" }; await renderEngineSchedule();
        const missing = document.getElementById('aicost-schedule').textContent.includes('supabase-engine-settings.sql');
        return { before, changed, paused, loggedOut, missing };
      } finally { currentUser = realUser; sb.from = realFrom; renderEngineSchedule(); }`);
    const b = r.before;
    assert(b.rows === 8, `fel antal jobb i schemat: ${b.rows}`);
    assert(b.megaEvery === '7' && /ca \d\d:\d\d/.test(b.megaNext), `megatrenderna visas fel: ${b.megaEvery} / ${b.megaNext}`);
    assert(!b.cioOn && /pausad/.test(b.cioNext), 'pausad CIO-analys visas inte som pausad');
    assert(b.freqMega === 'en gång i veckan' && b.freqCio === 'pausad' && b.freqChat === 'när du kör den', `"Hur ofta" i Vad kostar: ${b.freqMega} / ${b.freqCio} / ${b.freqChat}`);
    assert(r.changed.saved && r.changed.saved.id === 'megatrends' && r.changed.saved.every_days === 14 && r.changed.saved.enabled === true, 'intervallet sparades inte: ' + JSON.stringify(r.changed.saved));
    assert(r.changed.freqMega === 'varannan vecka', 'tabellen ritades inte om: ' + r.changed.freqMega);
    assert(r.paused.saved.id === 'all' && r.paused.saved.enabled === false, 'pausa hela motorn sparades inte');
    assert(/Pausad/.test(r.paused.status) && r.paused.freqMega === 'pausad' && /Starta motorn igen/.test(r.paused.btn), 'pausen syns inte');
    assert(r.loggedOut.disabled && r.loggedOut.note, 'utloggad går det att ändra schemat');
    assert(r.missing, 'ingen hänvisning till SQL-filen när tabellen saknas');
  });

  await check('modell och tankenivå per analys på AI-kostnader', async () => {
    // Simulerad engine_settings med kolumnerna model/effort – inget sparas på riktigt.
    const r = await evaluate(`
      const realUser = currentUser, realFrom = sb.from;
      const rows = [{ id: 'all', enabled: true, model: null, effort: null }, { id: 'news', enabled: true, every_days: 1, model: 'claude-haiku-5-5', effort: 'low' }];
      const saved = [];
      const row = id => document.querySelector('#ai-models-table tr[data-analysis="' + id + '"]');
      try {
        sb.from = t => {
          if(t === 'engine_settings') return {
            select: () => Promise.resolve({ data: rows.map(x => ({ ...x })), error: null }),
            upsert: x => { saved.push(x); const i = rows.findIndex(y => y.id === x.id); if(i >= 0) Object.assign(rows[i], x); else rows.push({ ...x }); return Promise.resolve({ error: null }); } };
          if(t === 'ai_model_check') return { select: () => ({ eq: () => ({ limit: () => Promise.resolve({ error: null, data: [{ id: 'latest', checked_at: new Date().toISOString(),
            result: { api_count: 20, issues: {}, new_models: [{ id: 'claude-opus-6', base_id: 'claude-opus-6', name: 'Claude Opus 6', released: '2026-12-04', caps: { thinking: 'adaptiv', efforts: ['low', 'high'] } }],
              missing: [{ id: 'claude-sonnet-4-6', name: 'Sonnet 4.6', used_by: ['CIO-analys (knappen)'] }],
              prices: { checked: 9, not_found: [], diffs: [{ id: 'claude-sonnet-5', name: 'Sonnet 5', field: 'in', catalog: 2, page: 3 }] } } }] }) }) }) };
          const q = { select(){ return q; }, gte(){ return q; }, order(){ return q; }, eq(){ return q; },
            limit(){ return Promise.resolve({ data: [], error: null }); }, range(){ return Promise.resolve({ data: [], error: null }); } };
          return q;
        };
        currentUser = { id: 'test' }; aiChoiceCache = null;
        localStorage.removeItem(AI_CHOICE_LS); // tidigare test kan ha speglat riktiga val hit
        await renderAiModels();
        const before = { count: document.querySelectorAll('#ai-models-table tr[data-analysis]').length,
          news: row('news').querySelector('select').value, newsEffort: row('news').querySelectorAll('select')[1].value,
          guide: document.getElementById('aicost-models').textContent.includes('Vilken modell till vad'),
          check: document.getElementById('ai-model-check').textContent };
        await setAiModelChoice('app-cio', { model: 'claude-opus-5-5' });
        const pick = await aiPick('app-cio'), body = pick.request(32000);
        await setAiModelChoice('app-cio', { model: 'claude-haiku-4-5' });
        const haiku = { disabled: row('app-cio').querySelectorAll('select')[1].disabled, body: (await aiPick('app-cio')).request(32000) };
        return { before, saved: saved[0], pick: { model: pick.model, effort: pick.effort }, body, haiku };
      } finally {
        currentUser = realUser; sb.from = realFrom; aiChoiceCache = null;
        try { localStorage.removeItem(AI_CHOICE_LS); } catch(e){}
      }`);
    assert(r.before.count === 11, 'fel antal analyser: ' + r.before.count);
    assert(r.before.news === 'claude-haiku-5-5' && r.before.newsEffort === 'low', 'sparat val visas inte: ' + JSON.stringify(r.before));
    assert(r.before.guide, 'modellguiden saknas');
    assert(/Claude Opus 6/.test(r.before.check) && /borta hos Anthropic/.test(r.before.check) && /20 modeller/.test(r.before.check), 'modellkollen visas inte: ' + r.before.check);
    assert(/ändrat priser/.test(r.before.check) && /Sonnet 5/.test(r.before.check) && /\$2 → \$3/.test(r.before.check), 'prisändringen visas inte: ' + r.before.check);
    assert(r.saved && r.saved.id === 'app-cio' && r.saved.model === 'claude-opus-5-5' && r.saved.effort === 'high', 'valet sparades inte: ' + JSON.stringify(r.saved));
    assert(r.pick.model === 'claude-opus-5-5' && r.body.output_config.effort === 'high' && r.body.max_tokens === 32000, 'aiPick: ' + JSON.stringify(r));
    assert(r.haiku.disabled && !r.haiku.body.output_config, 'Haiku 4.5 ska inte få effort: ' + JSON.stringify(r.haiku));
  });

  await check('modellval som bara finns i webbläsaren skickas till molnet', async () => {
    // 2026-12-07: CIO-valet låg bara lokalt – appen visade Sonnet 5.5, motorn körde Sonnet 5.
    const r = await evaluate(`
      const realUser = currentUser, realFrom = sb.from;
      const rows = [{ id: 'all', enabled: true, model: null, effort: null, updated_at: '2026-12-01T00:00:00Z' },
                    { id: 'risk', enabled: true, model: 'claude-opus-5-5', effort: 'high', updated_at: '2026-12-05T00:00:00Z' }];
      const saved = [];
      const text = id => document.querySelector('#ai-models-table tr[data-analysis="' + id + '"]').textContent;
      try {
        sb.from = t => {
          if(t === 'engine_settings') return {
            select: () => Promise.resolve({ data: rows.map(x => ({ ...x })), error: null }),
            upsert: x => { saved.push(x); const i = rows.findIndex(y => y.id === x.id); if(i >= 0) Object.assign(rows[i], x); else rows.push({ ...x }); return Promise.resolve({ error: null }); } };
          return { select: () => ({ eq: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) };
        };
        // cio finns bara lokalt; risk lokalt är äldre än molnets och ska inte skriva över det.
        localStorage.setItem(AI_CHOICE_LS, JSON.stringify({ cio: { model: 'claude-sonnet-5-5', effort: 'high' },
          risk: { model: 'claude-haiku-5-5', effort: null, at: '2026-12-01T00:00:00Z' } }));
        currentUser = null; aiChoiceCache = null;
        await renderAiModels();
        const loggedOut = { saved: saved.length, cio: text('cio'), cioSel: document.querySelector('#ai-models-table tr[data-analysis="cio"] select').value };
        currentUser = { id: 'test' }; // inloggning → ny avstämning (cachen gäller per användare)
        await renderAiModels();
        const loggedIn = { saved: saved.map(x => x.id + ':' + x.model + ':' + x.effort), cio: text('cio'),
          riskSel: document.querySelector('#ai-models-table tr[data-analysis="risk"] select').value,
          local: JSON.parse(localStorage.getItem(AI_CHOICE_LS)) };
        await renderAiModels(); // ingen ny uppladdning när allt redan stämmer
        return { loggedOut, loggedIn, savedAfter: saved.length };
      } finally {
        currentUser = realUser; sb.from = realFrom; aiChoiceCache = null;
        try { localStorage.removeItem(AI_CHOICE_LS); } catch(e){}
      }`);
    const o = r.loggedOut, i = r.loggedIn;
    assert(o.saved === 0 && o.cioSel === 'claude-sonnet-5-5', 'utloggad: ' + JSON.stringify(o));
    assert(/Sparat bara i den här webbläsaren – motorn kör Sonnet 5\./.test(o.cio) && /Logga in/.test(o.cio), 'varningen saknas: ' + o.cio);
    assert(i.saved.join() === 'cio:claude-sonnet-5-5:high', 'fel uppladdning: ' + i.saved.join());
    assert(!/bara i den här webbläsaren/.test(i.cio), 'varningen ligger kvar efter uppladdningen: ' + i.cio);
    assert(i.riskSel === 'claude-opus-5-5' && i.local.risk.model === 'claude-opus-5-5', 'molnets nyare val skrevs över: ' + JSON.stringify(i));
    assert(r.savedAfter === 1, 'laddades upp igen: ' + r.savedAfter);
  });

  await check('CIO-kortet visar när du senast körde en egen CIO-analys', async () => {
    const r = await evaluate(`
      const saved = aiAnalyses;
      const ts = new Date(2026, 9, 30, 10, 55).getTime();
      try {
        aiAnalyses = [{ ts, title: 'CIO-analys · taktisk allokering (2026-10-30)', model: 'x', answer: '## Testpromemoria' }];
        showSection('dashboard'); cioMode = 'daily';
        await renderCioCard(true);
        const sub = document.getElementById('cio-sub').textContent;
        showCioMine();
        const shown = { sub: document.getElementById('cio-sub').textContent, out: document.getElementById('cio-out').textContent };
        showCioDaily(); await new Promise(r => setTimeout(r, 1500));
        return { sub, shown };
      } finally { aiAnalyses = saved; }`);
    assert(/Din senaste körning: 30 okt\.? 10:55/.test(r.sub), 'raden saknas: ' + r.sub);
    assert(/Din körning · 30 okt/.test(r.shown.sub) && r.shown.out.includes('Testpromemoria'), 'visa öppnade inte körningen');
  });

  await check('Gemini-chatten på Översikt: underlag, strömmat svar och kostnad', async () => {
    // Simulerat SSE-svar från Google (direktanrop) – inget riktigt anrop görs. Andra frågan: direktanropet
    // når inte fram (TypeError) → reserven /api/gemini används, med modellen i bodyn.
    const r = await evaluate(`
      const realFetch = window.fetch;
      let sent = null;
      const sse = chunks => new Response(chunks.map(c => 'data: ' + JSON.stringify(c) + '\\r\\n\\r\\n').join(''), { headers: { 'content-type': 'text/event-stream' } });
      try {
        showSection('dashboard');
        localStorage.removeItem('gemini_api_key'); renderChatCard();
        const lockedBefore = document.getElementById('chat-input').disabled && !!document.getElementById('chat-key-input');
        document.getElementById('chat-key-input').value = 'AIza' + 'x'.repeat(35);
        saveGeminiKey();
        window.fetch = async (u, o) => {
          if(!String(u).includes('generativelanguage.googleapis.com')) return realFetch(u, o);
          sent = { url: String(u), key: o.headers['x-goog-api-key'], body: JSON.parse(o.body) };
          return sse([
            { candidates: [{ content: { parts: [{ text: 'Enligt **CIO-analysen** ' }] } }] },
            { candidates: [{ content: { parts: [{ text: 'tänker…', thought: true }, { text: 'är läget neutralt.' }] }, finishReason: 'STOP' }],
              usageMetadata: { promptTokenCount: 20000, cachedContentTokenCount: 15000, candidatesTokenCount: 200, thoughtsTokenCount: 100 } }
          ]);
        };
        document.getElementById('chat-input').value = 'Vad säger CIO:n?';
        await chatSend();
        const log = document.getElementById('chat-log').textContent;
        const sys = sent.body.systemInstruction.parts[0].text;
        const direct = sent;
        let proxied = null;
        window.fetch = async (u, o) => {
          if(String(u).includes('generativelanguage.googleapis.com')) throw new TypeError('Failed to fetch');
          if(!String(u).includes('/api/gemini')) return realFetch(u, o);
          proxied = JSON.parse(o.body);
          return sse([{ candidates: [{ content: { parts: [{ text: 'Via reserven.' }] }, finishReason: 'STOP' }] }]);
        };
        document.getElementById('chat-input').value = 'Och sedan?';
        await chatSend();
        const fallback = { model: proxied && proxied.model, turns: proxied && proxied.contents.length, shown: document.getElementById('chat-log').textContent.includes('Via reserven.') };
        // Svarsformat: sista händelsen utan radslut, JSON över flera data:-rader, och tomma svar med orsak.
        const raw = body => readGeminiResponse(new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
        const noEol = await raw('data: {"candidates":[{"content":{"parts":[{"text":"Utan "}]}}]}\\r\\n\\r\\ndata: {"candidates":[{"content":{"parts":[{"text":"radslut."}]},"finishReason":"STOP"}]}');
        const multi = await raw('data: {"candidates":[{"content":{"parts":\\ndata: [{"text":"Flera rader."}]}}]}\\n\\n');
        const blocked = geminiEmptyText(await raw('data: {"promptFeedback":{"blockReason":"OTHER"}}\\n\\n'));
        const garbage = geminiEmptyText(await raw('hej hopp'));
        const historyBefore = chatHistory.length;
        window.fetch = async (u, o) => String(u).includes('generativelanguage.googleapis.com')
          ? sse([{ candidates: [{ content: { parts: [] }, finishReason: 'MAX_TOKENS' }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 0, thoughtsTokenCount: 32000 } }])
          : realFetch(u, o);
        document.getElementById('chat-input').value = 'Tom?';
        await chatSend();
        const empty = { shown: document.getElementById('chat-log').textContent, history: chatHistory.length - historyBefore };
        // 503 "high demand" som vanlig JSON i SSE-strömmen: nytt försök – lyckas andra gången, resp. ger upp efter tre.
        const realDelays = GEMINI_RETRY_DELAYS; GEMINI_RETRY_DELAYS = [10, 10];
        const busy = () => new Response('{\\n  "error": {\\n    "code": 503,\\n    "message": "This model is currently experiencing high demand.",\\n    "status": "UNAVAILABLE"\\n  }\\n}\\n', { headers: { 'content-type': 'text/event-stream' } });
        let calls = 0;
        window.fetch = async (u, o) => String(u).includes('generativelanguage.googleapis.com')
          ? (++calls === 1 ? busy() : sse([{ candidates: [{ content: { parts: [{ text: 'Andra försöket.' }] }, finishReason: 'STOP' }] }]))
          : realFetch(u, o);
        document.getElementById('chat-input').value = 'Upptaget?';
        await chatSend();
        const retried = { calls, shown: document.getElementById('chat-log').textContent.includes('Andra försöket.') };
        calls = 0;
        window.fetch = async (u, o) => String(u).includes('generativelanguage.googleapis.com') ? (calls++, busy()) : realFetch(u, o);
        document.getElementById('chat-input').value = 'Fortfarande upptaget?';
        await chatSend();
        const gaveUp = { calls, shown: document.getElementById('chat-log').textContent };
        GEMINI_RETRY_DELAYS = realDelays;
        var formats = { noEol: noEol.text, multi: multi.text, blocked, garbage, empty, retried, gaveUp };
        return { lockedBefore, formats, key: direct.key, model: direct.url.endsWith(':streamGenerateContent?alt=sse') && direct.url.split('/models/')[1].split(':')[0],
                 bodyModel: direct.body.model, turns: direct.body.contents.length, fallback,
                 hasCtx: ['cio_analysis', 'my_portfolio', 'news_signals_last_7_days', 'ai_decision_log', 'watchlist'].every(k => sys.includes('"' + k + '"')),
                 ctxChars: sys.length, log, history: historyBefore };
      } finally { window.fetch = realFetch; localStorage.removeItem('gemini_api_key'); chatClear(); renderChatCard(); }`);
    assert(r.lockedBefore, 'chatten var inte låst utan nyckel');
    assert(r.key.startsWith('AIza') && r.model === 'gemini-3.8-flash' && r.turns === 1, 'fel anrop: ' + JSON.stringify(r));
    assert(r.hasCtx, 'underlaget saknar delar');
    assert(r.log.includes('Enligt CIO-analysen är läget neutralt.') && !r.log.includes('tänker'), 'svaret visades fel: ' + r.log);
    assert(/gemini-3\.8-flash/.test(r.log) && /underlaget cachat/.test(r.log), 'kostnadsraden saknas');
    assert(r.history === 4, 'historiken sparades inte: ' + r.history);
    assert(r.bodyModel === undefined, 'modellen ska ligga i URL:en vid direktanrop');
    assert(r.fallback.model === 'gemini-3.8-flash' && r.fallback.turns === 3 && r.fallback.shown, 'reserven via /api/gemini fungerade inte: ' + JSON.stringify(r.fallback));
    const f = r.formats;
    assert(f.noEol === 'Utan radslut.' && f.multi === 'Flera rader.', 'svarsformaten lästes fel: ' + JSON.stringify(f));
    assert(/avvisade frågan \(OTHER\)/.test(f.blocked) && /Början av svaret: hej hopp/.test(f.garbage), 'orsaken till tomt svar visas inte: ' + JSON.stringify(f));
    assert(/längdgränsen/.test(f.empty.shown) && f.empty.history === 0, 'tomt svar (MAX_TOKENS) hanteras fel: ' + JSON.stringify(f.empty));
    assert(f.retried.calls === 2 && f.retried.shown, 'inget nytt försök efter 503: ' + JSON.stringify(f.retried));
    assert(f.gaveUp.calls === 3 && /överbelastat/.test(f.gaveUp.shown), '503 efter tre försök visas fel: ' + f.gaveUp.calls + ' ' + f.gaveUp.shown.slice(-200));
  });

  await check('beslutsloggen loggar och följer upp mot index', async () => {
    const r = await evaluate(`
      localStorage.removeItem('ai_decisions'); aiDecisionsLocal = [];
      const parsed = parseTagJson('text <decisions>[{"ticker":"VOLV-B.ST","action":"MINSKA EXPONERING"}]</decisions>', 'decisions');
      const n = await recordDecisions('triage', 'test', [{ ticker: 'VOLV-B.ST', name: 'Volvo B', action: 'KANDIDAT', note: 'test' },
                                                         { ticker: 'PAHITTAD-XYZ.ST', action: 'KÖP' }]);
      const dup = await recordDecisions('triage', 'test igen', [{ ticker: 'VOLV-B.ST', action: 'KANDIDAT' }]);
      // Datera om beslutet 100 dagar bakåt (med kurs/index från då okända) – 1 och 3 mån ska då vara klara, 6 mån väntar.
      const d = aiDecisionsLocal[0];
      d.created_at = new Date(Date.now() - 100 * 86400000).toISOString(); d.bench_price = null;
      const s = await fetchChartSeries('VOLV-B.ST', '6mo', '1d'); d.price = closeOnOrAfter(s, Date.parse(d.created_at));
      saveDecisionsLocal();
      showSection('track');
      for(let i = 0; i < 40 && !document.querySelector('#track-body table'); i++) await new Promise(r => setTimeout(r, 250));
      const cells = [...document.querySelectorAll('#track-body tbody tr:first-child td')].map(td => td.textContent.trim());
      const next = (document.getElementById('track-next') || {}).textContent || '';
      const csv = trackCsv(trackRows).split('\\r\\n');
      // Starta ny period: sparas (lokalt – inte inloggad) med ögonblicksbild + CSV, nya perioden är tom,
      // och den avslutade perioden går att öppna igen med samma beslut.
      const realConfirm = window.confirm, realDl = window.downloadCsv;
      let dl = null; window.confirm = () => true; window.downloadCsv = (t, f) => { dl = f; };
      localStorage.removeItem('ai_track_periods'); trackPeriodsLocal = [];
      let period = {};
      try {
        // Inför genomlysningen: perioden har pågått 100 dagar → frågan ställs; Avbryt = ingen ny period.
        let asked = '';
        window.confirm = m => { asked = m; return false; };
        const declined = await maybeStartNewPeriod();
        period.prompt = { asked: /startade för 100 dagar sedan/.test(asked), declined: declined === false && trackPeriodsLocal.length === 0 };
        window.confirm = () => true;
        await startNewPeriod();
        const p = trackPeriodsLocal[0] || {};
        Object.assign(period, { n: trackPeriodsLocal.length, label: p.label, snapRows: (p.rows || []).length, snapN: p.summary && p.summary.all.n,
          m1done: p.summary && p.summary.all.h['1m'].done, dl,
          emptyNow: document.getElementById('track-body').textContent.includes('i den nya perioden än'),
          selector: !!document.getElementById('track-period'),
          cmpRows: [...document.querySelectorAll('#track-periods tbody tr')].map(tr => tr.textContent.replace(/\\s+/g, ' ').trim()) });
        // Nyss avslutad period: ingen fråga inför nästa genomlysning.
        asked = ''; window.confirm = m => { asked = m; return false; };
        await maybeStartNewPeriod();
        period.noPromptAfter = asked === '';
        window.confirm = () => true;
        // Ögonblicksbilden uppdateras i efterhand när en horisont nåtts som saknades vid avslutet.
        p.summary.all.h['1m'].done = 0;
        await renderTrack();
        period.refreshed = p.summary.all.h['1m'].done === 1 && !!p.summary.refreshed_at;
        setTrackPeriod(p.id);
        for(let i = 0; i < 40 && !document.querySelector('#track-body table'); i++) await new Promise(r => setTimeout(r, 250));
        period.reopened = !!document.querySelector('#track-body tbody tr') && !!document.getElementById('track-period-note')
          && !document.getElementById('track-new-period');
      } finally {
        window.confirm = realConfirm; window.downloadCsv = realDl;
        localStorage.removeItem('ai_track_periods'); trackPeriodsLocal = []; trackPeriodsAll = []; trackPeriod = 'current';
      }
      const out = { parsedAction: normAction(parsed[0].action), n, dup, bench: decisionBenchmark('VOLV-B.ST'), us: decisionBenchmark('AAPL'), cells, next, csv, period,
        hidden: !formatMemo('a <decision>{"action":"KÖP"}</decision>').includes('KÖP') };
      localStorage.removeItem('ai_decisions'); aiDecisionsLocal = [];
      return out;`);
    assert(r.parsedAction === 'MINSKA' && r.bench === '^OMX' && r.us === '^GSPC', 'tolkning/index fel');
    assert(r.n === 1, `skulle logga 1 beslut (påhittad ticker bort), loggade ${r.n}`);
    assert(r.hidden, '<decision>-blocket syns i texten');
    assert(r.dup === 0, `samma beslut inom ett dygn loggades igen (${r.dup})`);
    const [, , bolag, action, , , , , m1, m3, m6] = r.cells;
    assert(bolag.includes('VOLV-B.ST') && action === 'KANDIDAT', 'raden saknas i vyn: ' + r.cells.join(' | '));
    assert(/%/.test(m1) && /%/.test(m3) && /^om \d+ d$/.test(m6), `horisonter fel: ${m1} / ${m3} / ${m6}`);
    assert(r.csv.length === 2 && r.csv[0].startsWith('\uFEFFDatum;Källa;Bolag') && /;VOLV-B\.ST;KANDIDAT;\d+,\d\d;/.test(r.csv[1])
      && /;väntar \d{4}-\d\d-\d\d;;test$/.test(r.csv[1]), 'CSV-exporten fel: ' + r.csv.join(' / '));
    const p = r.period;
    assert(p.n === 1 && p.label === 'Period 1' && p.snapRows === 1 && p.snapN === 1 && p.m1done === 1 && /^ai-traffsakerhet-period-1-.*\.csv$/.test(p.dl),
      'perioden sparades fel: ' + JSON.stringify(p));
    assert(p.emptyNow && p.selector && p.reopened, 'ny period/periodväljaren fungerar inte: ' + JSON.stringify(p));
    assert(p.prompt.asked && p.prompt.declined && p.noPromptAfter, 'frågan inför genomlysningen fel: ' + JSON.stringify(p));
    assert(p.cmpRows.length === 2 && /^Period 1 .* 1 [+−]?[\d,]+ %/.test(p.cmpRows[0]) && /^Nuvarande sedan .* 0 –/.test(p.cmpRows[1]),
      'jämförelsetabellen fel: ' + JSON.stringify(p.cmpRows));
    assert(p.refreshed, 'ögonblicksbilden uppdaterades inte i efterhand');
    // 100 dagar gammalt beslut: 1 och 3 mån klara, 6 mån förfaller om 82 dagar.
    assert(/Nästa utvärdering · 6 mån: om 8[123] dagar \(.+, 1 beslut\)/.test(r.next) && !/1 mån|3 mån/.test(r.next), 'nästa utvärdering fel: ' + r.next);
  });

  await check('modellportfölj: skapa, köp, sälj och kassa', async () => {
    const r = await evaluate(`
      const realConfirm = window.confirm; window.confirm = () => true;
      const f = await createModelPortfolio('Testportfölj', 100000);
      try {
        await modelBuy(f, 'VOLV-B.ST', 'Volvo B', 20000);
        const afterBuy = { cash: f.cashSek, shares: f.holdings[0] && f.holdings[0].shares };
        const value = fundValue(f, await fetchQuotesChunked(['VOLV-B.ST']), await getFxRates(['SEK'])).total;
        currentModelView = f.id; showSection('model');
        for(let i = 0; i < 60 && !document.querySelector('#model-view tbody tr'); i++) await new Promise(r => setTimeout(r, 250));
        const rows = [...document.querySelectorAll('#model-view tbody tr')].map(tr => tr.textContent.replace(/\\s+/g, ' ').trim());
        const inAiList = (showSection('aifund'), await new Promise(r => setTimeout(r, 800)), document.getElementById('aifund-view').textContent.includes('Testportfölj'));
        await modelSell(f.id, 'VOLV-B.ST');
        const afterSell = { cash: f.cashSek, n: f.holdings.length, log: f.reevalLog.length };
        openModelAdd('SAAB-B.ST', 'Saab B');
        const dialog = document.getElementById('ma-fund') ? document.getElementById('ma-fund').options.length : 0;
        closeModelAdd();
        return { afterBuy, value, rows, inAiList, afterSell, dialog };
      } finally {
        window.confirm = realConfirm; currentModelView = null;
        aiFunds = aiFunds.filter(x => x.id !== f.id); saveAIFundsLocal();
      }`);
    assert(r.afterBuy.cash === 80000 && r.afterBuy.shares > 0, `köpet drog fel från kassan: ${JSON.stringify(r.afterBuy)}`);
    assert(Math.abs(r.value - 100000) < 2000, `värdet (innehav + kassa) borde vara ≈ 100 000 kr, är ${Math.round(r.value)}`);
    assert(r.rows.some(t => t.includes('VOLV-B.ST')) && r.rows.some(t => t.startsWith('Kassa')), 'innehav/kassarad saknas: ' + r.rows.join(' | '));
    assert(!r.inAiList, 'modellportföljen syns bland AI-fonderna');
    assert(r.afterSell.n === 0 && Math.abs(r.afterSell.cash - 100000) < 2000 && r.afterSell.log === 3, `sälj fel: ${JSON.stringify(r.afterSell)}`);
    assert(r.dialog >= 2, 'dialogen "Lägg i modellportfölj" visar inga portföljer');
  });

  await check('djupanalysens utlåtande och triagens ✦ syns i screenern', async () => {
    const r = await evaluate(`
      const saved = aiDecisionsLocal, savedAll = aiDecisionsAll;
      aiDecisionsLocal = [{ source: 'deep_analysis', ticker: 'PBR', action: 'AVVAKTA', direction: 0, created_at: new Date().toISOString(), title: 't' }];
      aiDecisionsAll = null;
      const badge = verdictBadge('PBR'), none = verdictBadge('AAPL');
      triageState = { key: 'x', picks: [{ ticker: 'NVDA' }, { ticker: 'SAAB-B.ST' }] };
      const rank = triagePickRank('SAAB-B.ST'), notPicked = triagePickRank('AAPL');
      triageState = null; aiDecisionsLocal = saved; aiDecisionsAll = savedAll;
      return { badge, none, rank, notPicked };`);
    assert(r.badge.includes('AVVAKTA') && r.none === '', 'utlåtandet visas fel');
    assert(r.rank === 2 && r.notPicked === 0, 'triagens rangordning fel');
  });

  await check('✦ Visa bara triagens val: listan visar de utvalda i AI:ns ordning', async () => {
    // Simulerad bruttolista och AI-svar – inget riktigt anrop görs.
    const r = await evaluate(`
      const real = { gross: triageGrossList, cio: latestCioDirective, claude: callClaudeStream, key: getApiKey, spark: fetchSparkPrices,
                     dec: recordDecisions, save: saveAnalysis, usage: recordAiUsage, results: screenerResults,
                     analyses: aiAnalyses, fund: fetchFundamentals, user: currentUser, pick: aiPick };
      // Modellvalet läses annars från Supabase (nätverksanrop mitt i flödet).
      aiPick = async () => ({ model: 'claude-sonnet-5', effort: 'high', request: n => ({ model: 'claude-sonnet-5', max_tokens: n }) });
      const q = (symbol, pe, mcap) => ({ symbol, shortName: 'Bolag ' + symbol, regularMarketPrice: 100, currency: 'USD', trailingPE: pe, marketCap: mcap * 1e9, market: 'us_market' });
      const quotes = [q('AAA', 10, 50), q('BBB', 20, 40), q('CCC', 30, 30), q('DDD', 40, 20)];
      quotes[2].shortName = 'Foo (Holdings) plc'; // parentes i namnet – den sparade texten ska ändå gå att läsa
      let savedEntry = null;
      const tickers = () => [...document.querySelectorAll('#screener-tbody .td-ticker')].map(e => e.textContent.trim().split(' ')[0]);
      try {
        showSection('screener');
        // Vänta ut flikens riktiga hämtning – annars kan den skriva över testets lista mitt i flödet.
        await new Promise(r => setTimeout(r, 300));
        for(let i = 0; i < 150 && screenerLoading; i++) await new Promise(r => setTimeout(r, 200));
        triageGrossList = async () => ({ total: 4, quotes, list: quotes.map(x => ({ ticker: x.symbol, name: x.shortName, price: 100, currency: 'USD', pe_ttm: x.trailingPE })) });
        latestCioDirective = async () => null;
        getApiKey = () => 'sk-test';
        callClaudeStream = async () => ({ text: '<triage_result>{"top_picks":[{"ticker":"CCC","justification":"a"},{"ticker":"AAA","justification":"b"}]}</triage_result>', usage: { input_tokens: 1, output_tokens: 1 } });
        fetchSparkPrices = async syms => Object.fromEntries(syms.map(s => [s, { ytd: 5, price: 101, currency: 'USD' }]));
        recordDecisions = () => {}; saveAnalysis = e => { savedEntry = e; }; recordAiUsage = () => {};
        screenerResults = [screenerRow(q('ZZZ', 5, 99)), screenerRow(q('AAA', 10, 50))];
        document.getElementById('triage-count').value = '3';
        await runTriage();
        const before = tickers();
        document.getElementById('triage-only-btn').click();
        await new Promise(r => setTimeout(r, 200));
        const only = { tickers: tickers(), info: document.getElementById('pg-info').textContent,
          next: document.getElementById('pg-next').disabled, btn: document.getElementById('triage-only-btn').textContent,
          ytd: triageState.rows.every(x => x.ytd === 5) };
        sortCol = 'pe'; sortDir = 'asc'; triageRankSort = false; paintScreener();
        const sorted = tickers();
        closeTriage();
        const after = tickers(), flag = triageOnly;
        // ✦ Visa senaste triagen: samma sparade text tillbaka som kort + lista, med dagens kurser.
        aiAnalyses = [{ title: 'Annan analys', ts: Date.now(), answer: '1. **X (Y)**, Z – w' }, savedEntry]; currentUser = null;
        fetchFundamentals = async t => ({ evEbitda: 7, summary: { price: { shortName: 'Nu ' + t, regularMarketPrice: { raw: 123 }, currency: 'USD', market: 'us_market',
          regularMarketChangePercent: { raw: 0.012 } }, summaryDetail: { trailingPE: { raw: 12 } }, defaultKeyStatistics: {},
          financialData: { recommendationMean: { raw: 1.4 }, recommendationKey: 'strong_buy' } } });
        sortCol = 'mcap'; sortDir = 'desc';
        const hasBtn = /showLastTriage/.test(document.getElementById('triage-last-btn').getAttribute('onclick'));
        await showLastTriage();
        const restored = { hasBtn, tickers: tickers(), header: document.getElementById('triage-out').textContent, only: triageOnly,
          names: triageState.picks.map(p => p.name).join('|'), why: triageState.picks.map(p => p.justification).join(),
          rating: triageState.rows[0].rating, dag: triageState.rows[0].dag, pe: triageState.picks[0].data.pe_ttm, ev: triageState.picks[0].data.ev_ebitda };
        return { before, only, sorted, after, flag, restored };
      } finally {
        triageGrossList = real.gross; latestCioDirective = real.cio; callClaudeStream = real.claude; getApiKey = real.key;
        fetchSparkPrices = real.spark; recordDecisions = real.dec; saveAnalysis = real.save; recordAiUsage = real.usage;
        screenerResults = real.results; sortCol = 'mcap'; sortDir = 'desc'; triageRankSort = true; closeTriage();
        aiAnalyses = real.analyses; fetchFundamentals = real.fund; currentUser = real.user; aiPick = real.pick;
      }`);
    assert(r.before.join() === 'ZZZ,AAA', 'listan ändrades innan knappen trycktes: ' + r.before.join());
    assert(r.only.tickers.join() === 'CCC,AAA', 'visar inte bara valen i AI:ns ordning: ' + r.only.tickers.join());
    assert(/bara AI-triagens 2 val/.test(r.only.info) && r.only.next && /Visa hela listan/.test(r.only.btn), 'sidinfo/knapp fel: ' + JSON.stringify(r.only));
    assert(r.only.ytd, 'ÅTD hämtades inte för valen');
    assert(r.sorted.join() === 'AAA,CCC', 'rubriksorteringen gäller inte valen: ' + r.sorted.join());
    assert(r.after.join() === 'ZZZ,AAA' && r.flag === false, 'Stäng korten gav inte tillbaka hela listan: ' + r.after.join());
    const s = r.restored;
    assert(s.hasBtn, 'knappen ✦ Visa senaste triagen saknas');
    assert(s.only && s.tickers.join() === 'CCC,AAA', 'Visa senaste triagen visar inte valen i AI:ns ordning: ' + JSON.stringify(s));
    assert(s.names === 'Foo (Holdings) plc|Bolag AAA' && s.why === 'a,b', 'den sparade triagen lästes fel: ' + JSON.stringify(s));
    assert(/körd/.test(s.header) && /Hämtad ur Sparade analyser/.test(s.header), 'rubriken visar inte att triagen är sparad: ' + s.header.slice(0, 200));
    assert(s.rating === '1.4 - Strong Buy' && s.dag === 1.2 && s.pe === 12 && s.ev === 7, 'dagens kurser/nyckeltal saknas: ' + JSON.stringify(s));
  });

  await check('AI-triagens svarstolkning och prompt', async () => {
    const r = await evaluate(`return { picks: parseTriageResult('<triage_result>{"top_picks":[{"ticker":"SAAB-B.ST","name":"Saab","sector":"Försvar","justification":"x"}]}</triage_result>'),
      prompt: triageSystemPrompt(7), row: !!document.getElementById('triage-btn') }`);
    assert(r.row, 'triageknappen saknas');
    assert(r.picks && r.picks[0].ticker === 'SAAB-B.ST', 'svaret tolkades inte');
    assert(r.prompt.includes('EXAKT 7 bolag') && !r.prompt.includes('${'), 'antalet sattes inte in i prompten');
  });
} finally {
  try { ws.close(); } catch (e) {}
  chrome.kill();
  server.close();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}
}

if (failed) { console.error(`  ✖ ${failed} webbläsartest fallerade`); process.exit(1); }
