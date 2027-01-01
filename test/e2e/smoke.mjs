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
  // En dialogruta som inget test väntar sig låser annars sidan för alltid.
  if (m.method === 'Page.javascriptDialogOpening') {
    pageErrors.push('oväntad dialogruta: ' + m.params.message.split('\n')[0]);
    send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
  }
});
await send('Runtime.enable');
await send('Page.enable');

async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text).split('\n')[0]);
  return r.result.value;
}
// Som evaluate, men med en vanlig funktion som körs i sidan (bara JSON-argument följer med).
const inPage = (fn, ...args) => evaluate(`return (${fn})(${args.map(a => JSON.stringify(a)).join(',')})`);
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

  await check('Rapportradarn: kommande rapporter, orsakerna bakom poängen och utfallet', async () => {
    const r = await inPage(async () => {
      const real = sb.from, today = new Date().toLocaleDateString('sv-SE'), out = {};
      const base = { as_of: today, report_date: radarShift(today, 5), estimate: false, score: 62.5, s_turnaround: null, s_estimates: 25, s_insider: 9.4, s_short: 12.5,
        raw: { lei: 'X', result: null, estimates: { '0y': { now: 6, d90: 4 } }, insider: { buy_sek: 0, sell_sek: 2e6, buy_off_sek: 0, sell_off_sek: 0 }, short: { now: 0, d60: 0 }, missing: [] } };
      const next = [{ ...base, ticker: 'X-A.ST', name: 'Test <b>A</b>' }, { ...base, ticker: 'X-B.ST', name: 'Test <b>B</b>' }];
      const done = Array.from({ length: 30 }, (_, i) => ({ ticker: 'D' + i + '.ST', name: 'D' + i, lei: 'D' + i, report_date: '2027-02-04', estimate: false, score: i, ret_day: 1, ret_day_ix: i >= 27 ? 12 : 1, ret_20d_ix: null, ret_60d_ix: null }));
      const answer = data => { const q = {}; for(const k of ['eq', 'gte', 'lt', 'not', 'order', 'limit', 'range']) q[k] = () => q; q.then = ok => ok({ data, error: null }); return q; };
      try {
        sb.from = () => ({ select: cols => answer(cols === 'as_of' ? [{ as_of: today }] : cols.includes('ret_day') ? done : next) });
        radarTab = 'next'; showSection('radar'); await renderRadar();
        const body = document.getElementById('radar-body');
        out.rows = body.querySelectorAll('.radar-row').length; out.next = body.textContent; out.html = body.querySelectorAll('.radar-row summary b').length;
        setRadarTab('done'); out.done = body.textContent;
        out.why = radarWhy({ s_turnaround: 10, raw: { result: { kind: 'ebitda', quarters: [173e6, 0, 0, 144e6, 146e6, 0, 0, 91e6] } } }, 's_turnaround');
      } finally { sb.from = real; }
      return out;
    });
    assert(r.rows === 1 && r.next.includes('X-B.ST') && !r.next.includes('X-A.ST'), 'A- och B-aktien ska ge en rad, B-aktiens: ' + r.rows);
    assert(r.html === 0, 'bolagsnamnet tolkas som HTML');
    assert(r.next.includes('höjts med 40,0 %') && r.next.includes('sålt för 2,0 mkr'), 'orsakerna bakom poängen saknas');
    assert(r.next.includes('▲ Prognoser +17') && r.next.includes('▼ Insynsköp −4'), 'signalernas bidrag visas fel');
    assert(/146 mkr i fjol \(drar upp\)/.test(r.why) && /91 mkr året innan \(drar ner\)/.test(r.why), 'vändningsläget säger inte vad som drar åt vilket håll: ' + r.why);
    assert(/50 % \(3 av 6\)/.test(r.done) && /10 % \(3 av 30\)/.test(r.done), 'träffsäkerheten visas fel');
  });

  await check('aktiesidan laddar (Aktiedetalj)', async () => {
    await evaluate(`await loadStock('AAPL', 'Apple')`);
    await sleep(1500);
    const r = await evaluate(`return { ticker: currentTicker, deep: !!document.getElementById('d-deep-btn'), price: document.getElementById('d-price').textContent,
      model: document.getElementById('d-deep-model').textContent, want: aiModelName((await aiPick('app-deep')).model) }`);
    assert(r.ticker === 'AAPL' && r.deep, 'aktiesidan eller djupanalysknappen saknas');
    assert(r.model.startsWith(r.want + ', ') && / · $/.test(r.model), 'djupanalysens kort visar inte den valda modellen: ' + r.model);
  });

  await check('EV/EBITDA räknas om när bolaget rapporterar i en annan valuta', async () => {
    // Yahoos tal 2026-12-07, låtsade svar från /api/quote och växelkurserna. Resten av djupanalysens underlag hämtas på riktigt.
    const r = await inPage(async () => {
      const realFetch = window.fetch, realMeta = currentStockMeta, v = x => x == null ? {} : { raw: x };
      //              handel rapport mcap        debt      cash      ebitda    omsättn.  fcf      EV/EBITDA P/S  P/B
      const F = { 'AZN.ST':    ['SEK', 'USD', 3023528e6, 34325e6, 8166e6, 21280e6, 62384e6, 5628e6, 144.6, 48.5, 58.5],
                  'HIK.L':     ['GBp', 'USD', 3462.6e6, 1957e6, 289e6, 879e6, 3419e6, 14e6, 6.0, 1.0, 192.3],
                  'BABA':      ['USD', 'CNY', 215194e6, 267209e6, 427241e6, 128330e6, 1068695e6, null, 0.8, 0.2, 1.2],
                  'ERIC-B.ST': ['SEK', 'SEK', 350021e6, 45334e6, 58784e6, 37271e6, 230785e6, 28756e6, 9.042, 1.5, 3.2],
                  'TSCO.L':    ['GBp', 'GBP', 34549e6, 14770e6, 4436e6, 4597e6, 75029e6, 2131e6, 9.722, 0.5, 300.2] };
      const perUsd = { SEK: 10.321, GBP: 0.7694, CNY: 6.6656 };
      let fxCalls = 0, fxDown = false;
      window.fetch = async (u, o) => {
        const s = decodeURIComponent(decodeURIComponent(String(u)));
        if(s.includes('/api/quote?symbol=') && F[s.split('symbol=')[1]]) {
          const [cur, fin, mcap, debt, cash, ebitda, rev, fcf, evE, ps, pb] = F[s.split('symbol=')[1]];
          return new Response(JSON.stringify({ quoteSummary: { result: [{ price: { currency: cur, marketCap: v(mcap) },
            summaryDetail: { priceToSalesTrailing12Months: v(ps) }, defaultKeyStatistics: { enterpriseToEbitda: v(evE), enterpriseValue: v(123), priceToBook: v(pb) },
            financialData: { financialCurrency: fin, totalDebt: v(debt), totalCash: v(cash), ebitda: v(ebitda), totalRevenue: v(rev), freeCashflow: v(fcf) } }] } }));
        }
        if(s.includes('CNY=X')) { // växelkurserna
          fxCalls++;
          if(fxDown) throw new TypeError('Failed to fetch');
          return new Response(JSON.stringify({ spark: { result: Object.entries(perUsd).map(([c, p]) => ({ symbol: c + '=X', response: [{ meta: { regularMarketPrice: p } }] })) } }));
        }
        return realFetch(u, o);
      };
      try {
        fundFxCache = null;
        const funds = Object.fromEntries(await Promise.all(Object.keys(F).map(async s => [s, await fetchFundamentals(s)])));
        const row = s => triageData({ symbol: s, currency: F[s][0] }, funds[s]);
        const triage = Object.fromEntries(Object.keys(F).map(s => [s, { ev: row(s).ev_ebitda, fcf: row(s).fcf_yield_pct, note: row(s).currency_note || null }]));
        const callsForAll = fxCalls;
        currentStockMeta = { fund: funds['AZN.ST'] };
        const aiText = stockFundamentalsText(); // före await: aktiesidans laddning av ett annat bolag kan skriva över currentStockMeta under tiden
        const deep = (await buildDeepAnalysisContext('AZN.ST', 'AstraZeneca')).company;
        renderFundamentals(funds['AZN.ST'], 'SEK');
        const card = document.getElementById('d-fundamentals').textContent;
        renderFundamentals(funds['TSCO.L'], 'GBp');
        const london = document.getElementById('d-fundamentals').textContent;
        const nordea = triageData({ symbol: 'NDA-SE.ST', currency: 'SEK', trailingPE: 12.1, forwardPE: 132.1 }, { sector: 'Financial Services', ...tradingMultiples(
          { finCurrency: 'EUR', mcap: 1, pe: 12.1, forwardPe: 132.1, pb: 19.6, roe: 14.9 }, { ccy: 'SEK', div: 1 }, { SEK: 10.341, EUR: 0.9197 }) });
        const yields = [{ dividendYield: 7.89, trailingAnnualDividendYield: 0.0072, financialCurrency: 'EUR' }, { dividendYield: 0, trailingAnnualDividendYield: 0.0024, financialCurrency: 'EUR' },
          { trailingAnnualDividendYield: 0.031, financialCurrency: 'SEK' }, {}].map(q => screenerRow({ symbol: 'X', currency: 'SEK', ...q }).div).join();
        fxDown = true; fundFxCache = null;
        const down = triageData({ symbol: 'AZN.ST', currency: 'SEK' }, await fetchFundamentals('AZN.ST'));
        const same = triageData({ symbol: 'ERIC-B.ST', currency: 'SEK' }, await fetchFundamentals('ERIC-B.ST'));
        return { triage, callsForAll, deep: { ev: deep.ev_ebitda, evMn: deep.enterprise_value_mn, ps: deep.ps_ttm, pb: deep.pb, fcf: deep.fcf_yield_pct, note: deep.currency_note },
          aiText, card, london, down: { ev: down.ev_ebitda, note: down.currency_note }, same: same.ev_ebitda,
          nordea: [nordea.pe_forward, nordea.price_to_book, triageData({ symbol: 'X', forwardPE: 9 }, null).pe_forward].join(), yields };
      } finally { window.fetch = realFetch; currentStockMeta = realMeta; fundFxCache = null; renderFundamentals(realMeta.fund || null); }
    });
    const t = r.triage;
    assert(t['AZN.ST'].ev === 15 && t['HIK.L'].ev === 7 && t['BABA'].ev === 9.9, 'triagens underlag: ' + JSON.stringify(t));
    assert(t['ERIC-B.ST'].ev === 9 && t['TSCO.L'].ev === 9.7, 'bolag med samma valuta ändrades: ' + JSON.stringify(t));
    assert(t['AZN.ST'].fcf === 1.9 && t['TSCO.L'].fcf === 6.2 && Object.values(t).every(x => x.note === null), 'FCF-yield eller not fel: ' + JSON.stringify(t));
    assert(r.callsForAll === 1, `växelkurserna hämtades ${r.callsForAll} gånger`);
    assert(r.deep.ev === 15 && r.deep.evMn === 3293515 && r.deep.ps === 4.7 && r.deep.pb === null && r.deep.fcf === 1.9 && /1 USD = 10\.32 SEK/.test(r.deep.note),
      'djupanalysens underlag: ' + JSON.stringify(r.deep));
    assert(/EV\/EBITDA15\.0/.test(r.card) && /Börsvärde3\.02T SEK/.test(r.card) && /Skuld34\.3B USD/.test(r.card) && /omräknade/.test(r.card), 'aktiesidan: ' + r.card);
    assert(/Börsvärde34\.5B GBP/.test(r.london) && /P\/B3\.0/.test(r.london), 'Londonaktie på aktiesidan: ' + r.london);
    assert(/skuld 34\.3B USD/.test(r.aiText) && /P\/S 4\.7/.test(r.aiText) && !/P\/B/.test(r.aiText), 'texten till AI-chatten: ' + r.aiText);
    assert(r.down.ev === null && /växelkursen till SEK gick inte att hämta/.test(r.down.note) && r.same === 9, 'utan växelkurs: ' + JSON.stringify(r.down));
    assert(r.nordea === '11.7,1.74,9' && r.yields === '7.9,0,3.1,0', 'forward P/E, P/B eller direktavkastning: ' + r.nordea + ' / ' + r.yields);
  });

  await check('rutan "Ny version finns" väntar tills alla filer är utbytta', async () => {
    const r = await inPage(async () => {
      const realFetch = window.fetch, realTimeout = window.setTimeout, shown = () => !!document.getElementById('new-version');
      let later = 0;
      try {
        window.fetch = async (u, o) => String(u).includes('js/version.js') ? new Response('const APP_VERSION = { number: 99999 };') : realFetch(u, o);
        window.setTimeout = (f, ms, ...a) => f === checkForNewVersion ? (later = ms, 0) : realTimeout(f, ms, ...a);
        await checkForNewVersion(); const first = shown();
        newVersionSeen -= 60000; await checkForNewVersion();
        return { first, later, second: shown() };
      } finally { window.fetch = realFetch; window.setTimeout = realTimeout; newVersionSeen = 0; if(shown()) document.getElementById('new-version').remove(); }
    });
    assert(!r.first && r.later > 60000 && r.second, JSON.stringify(r));
  });

  await check('guiden "Så kör du AI-analyserna" finns vid varje steg', async () => {
    const n = await evaluate(`return [...document.querySelectorAll('.ai-guide[data-here]')].filter(e => e.textContent.includes('Så kör du AI-analyserna')).length`);
    assert(n >= 3, `bara ${n} ifyllda guider`);
  });

  await check('guiden visar vad dina körningar brukar kosta', async () => {
    const r = await inPage(async () => {
      const realUser = currentUser, realFrom = sb.from, cache = aiChoiceCache;
      const asked = [];
      try {
        const guide = document.querySelector('.ai-guide[data-here] details');
        const before = guide.querySelector('.ai-guide-cost').textContent;
        currentUser = { id: 'test' };
        aiChoiceCache = { choices: aiChoicesMerge([{ id: 'app-cio', model: 'claude-opus-5-5', effort: 'max' }]), uid: 'test', at: Date.now() };
        sb.from = () => { let ctx; const q = { select: () => q, eq: (_, c) => { ctx = c; asked.push(c); return q; }, order: () => q,
          limit: () => Promise.resolve({ error: null, data: ctx === 'cio' ? [1, 3].map(n => ({ context: 'cio', model: 'claude-sonnet-5', input_tokens: 10000, output_tokens: n * 10000, cost_usd: 0.1, created_at: '2026-12-0' + n })) : [] }) }; return q; };
        guide.open = true; // ska trigga hämtningen av sig självt
        await new Promise(r => setTimeout(r, 300));
        return { before, after: guide.querySelector('.ai-guide-cost').textContent, asked, all: document.querySelector('.ai-guide[data-here]').textContent };
      } finally { currentUser = realUser; sb.from = realFrom; aiChoiceCache = cache; document.querySelector('.ai-guide[data-here] details').open = false; }
    });
    assert(/AI-kostnader/.test(r.before) && !/0,10/.test(r.all), 'standardtexten fel: ' + r.before);
    assert(r.asked.join() === 'cio,portfolio_review,screener_triage,deep_analysis,portfolio_final', 'fel analyser: ' + r.asked.join());
    // Snitt 10 000 in och 20 000 ut, omräknat till Opus 5.5 ($4/$20): 0,04 + 0,40.
    assert(/i snitt: CIO-analys \(knappen\) \$0\.44 \(omräknat/.test(r.after), 'snittet fel: ' + r.after);
  });

  await check('kapade, tomma och avbrutna AI-svar loggas och förklaras', async () => {
    // Låtsade strömmar från /api/claude – inget riktigt anrop görs.
    const r = await inPage(async () => {
      const real = { fetch: window.fetch, key: getApiKey, pick: aiPick, usage: recordAiUsage, save: saveAnalysis, dec: recordDecisions, gather: cioGatherMarketData,
        trends: cioLoadMegatrends, signals: loadSignals, gross: triageGrossList, cio: latestCioDirective, deep: buildDeepAnalysisContext, risk: holdingsRisk, priced: pfPricedAt,
        period: maybeStartNewPeriod, enriched: pfEnriched, analyses: aiAnalyses, mine: cioMine, ticker: currentTicker, name: currentStockName, fund: currentIsFund };
      const usage = [], saved = [], decided = [], out = {};
      let answer = null;
      const sse = ({ text = '', stop = 'end_turn', error = null, drop = false }) => {
        const ev = [{ type: 'message_start', message: { usage: { input_tokens: 10000, output_tokens: 1 } } }, { type: 'content_block_delta', delta: { type: 'text_delta', text } }];
        if(error) ev.push({ type: 'error', error }); else if(stop) ev.push({ type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 64000 } });
        const bytes = new TextEncoder().encode(ev.map(e => 'data: ' + JSON.stringify(e) + '\n\n').join(''));
        let sent = false;
        return new Response(new ReadableStream({ pull(c) { if(!sent) { sent = true; c.enqueue(bytes); } else if(drop) c.error(new TypeError('network error')); else c.close(); } }),
          { headers: { 'content-type': 'text/event-stream' } });
      };
      const el = id => document.getElementById(id);
      const grab = (key, node, btn) => { out[key] = { text: node.textContent.replace(/\s+/g, ' '), btn: btn && btn.disabled, usage: usage.splice(0).join(), saved: saved.splice(0).map(a => a.answer), decided: decided.splice(0).length }; };
      document.body.insertAdjacentHTML('beforeend', '<div id="e2e-pf"><div id="pf-review-out"></div><button id="pf-review-btn"></button></div>');
      try {
        window.fetch = async (u, o) => String(u).includes('/api/claude') ? sse(answer) : real.fetch(u, o);
        getApiKey = () => 'sk-test';
        aiPick = async () => ({ model: 'claude-opus-5-5', effort: 'max', request: n => ({ model: 'claude-opus-5-5', max_tokens: aiMaxTokens('claude-opus-5-5', n, 'max'), ...aiRequestOptions('claude-opus-5-5', 'max') }) });
        recordAiUsage = (ctx, model, u) => { usage.push(ctx + ':' + u.output_tokens); };
        saveAnalysis = a => { saved.push(a); }; recordDecisions = (s, t, list) => { decided.push(list); };
        cioGatherMarketData = async () => ({ spark: {}, rates: {}, macro: {} }); cioLoadMegatrends = async () => []; loadSignals = async () => [];
        latestCioDirective = async () => null; holdingsRisk = async () => null; pfPricedAt = Date.now(); maybeStartNewPeriod = async () => false;
        triageGrossList = async () => ({ total: 1, quotes: [], list: [{ ticker: 'AAA', name: 'A' }] });
        buildDeepAnalysisContext = async () => ({ company: { ticker: 'AAA', name: 'A', price: 1, currency: 'SEK' } });
        pfEnriched = [{ h: { ticker: 'AAA', name: 'A', qty: 1, gav: 1 }, valSek: 1, price: 1, rets: {} }];

        showSection('dashboard');
        answer = { text: '', stop: 'max_tokens' };              await runCioNow(); out.missing = el('cio-sub').textContent; grab('cioEmpty', el('cio-out'), el('cio-btn'));
        answer = { text: '# 1. Regim\nText', stop: 'max_tokens' }; await runCioNow(); grab('cioCut', el('cio-out'), el('cio-btn'));
        answer = { text: 'Halva ', stop: null, drop: true };    await runCioNow(); grab('cioDropped', el('cio-out'), el('cio-btn'));
        answer = { text: 'Halva ', stop: null };                await runCioNow(); grab('cioShort', el('cio-out'), el('cio-btn'));
        answer = { text: '', error: { type: 'overloaded_error', message: 'Overloaded' } }; await runCioNow(); grab('cioError', el('cio-out'), el('cio-btn'));

        answer = { text: '<triage_result>{"top_pi', stop: 'max_tokens' }; await runTriage(); grab('triageCut', el('triage-out'), el('triage-btn'));
        answer = { text: 'Jag kan inte välja.' };               await runTriage(); grab('triageBad', el('triage-out'), el('triage-btn'));
        answer = { text: '<triage_result>{"top_picks":[{"ticker":"ZZZ"}]}</triage_result>' }; await runTriage(); grab('triageUnknown', el('triage-out'), el('triage-btn'));

        answer = { text: '### 1. Åtgärder\n- SÄLJ: A', stop: 'max_tokens' }; await runPortfolioReview('portfolio'); grab('pmCut', el('pf-review-out'), el('pf-review-btn'));
        answer = { text: '### 1. Åtgärder\n- SÄLJ: A' };       await runPortfolioReview('portfolio'); grab('pmNoConfig', el('pf-review-out'), el('pf-review-btn'));

        currentTicker = 'AAA'; currentStockName = 'A'; currentIsFund = false;
        answer = { text: '### 1. Tes\nKöp.', stop: 'max_tokens' }; await runDeepAnalysis(); grab('deepCut', el('d-deep-out'), el('d-deep-btn'));
        answer = { text: '### 1. Tes\nKöp.\n<decision>{"action":"KÖP"}</decision>' }; await runDeepAnalysis(); grab('deepOk', el('d-deep-out'), el('d-deep-btn'));

        // Nästa steg följer den senaste HELA CIO-analysen, inte nyare som kapades eller avbröts.
        latestCioDirective = real.cio;
        const day = 86400000, at = Date.now() + 10 * day; // nyare än motorns, så att de egna körningarna avgör
        aiAnalyses = [{ ts: at + day, title: 'CIO-analys · c', answer: '# 1. Avbruten\nX\n\n' + MEMO_STOPPED }, { ts: at, title: 'CIO-analys · b', answer: out.cioCut.saved[0] }, { ts: at - day, title: 'CIO-analys · a', answer: '# 1. Hel\nX\n\n# 7. Sverige\nY' }];
        out.directive = (await latestCioDirective()).conclusions;
        return out;
      } finally {
        window.fetch = real.fetch; getApiKey = real.key; aiPick = real.pick; recordAiUsage = real.usage; saveAnalysis = real.save; recordDecisions = real.dec;
        cioGatherMarketData = real.gather; cioLoadMegatrends = real.trends; loadSignals = real.signals; triageGrossList = real.gross; latestCioDirective = real.cio;
        buildDeepAnalysisContext = real.deep; holdingsRisk = real.risk; pfPricedAt = real.priced; marketBlockCache = null; maybeStartNewPeriod = real.period; pfEnriched = real.enriched; aiAnalyses = real.analyses; cioMine = real.mine;
        currentTicker = real.ticker; currentStockName = real.name; currentIsFund = real.fund;
        el('e2e-pf').remove(); el('triage-out').innerHTML = ''; resetDeepAnalysis(true); showCioDaily();
      }
    });
    const cutText = label => new RegExp('kapades vid längdgränsen \\(128\\s000 tokens.*lägre tankenivå för ' + label + ' under AI-kostnader.*nu Opus 5\\.5, max');
    const all = Object.entries(r).filter(([, v]) => v.usage !== undefined);
    assert(all.length === 12 && all.every(([, v]) => v.btn === false), 'en knapp hänger kvar: ' + JSON.stringify(all.map(([k, v]) => [k, v.btn])));
    const ctx = { cio: 'cio', triage: 'screener_triage', pm: 'portfolio_review', deep: 'deep_analysis' };
    for (const [k, v] of all) {
      const broken = ['cioDropped', 'cioShort', 'cioError'].includes(k); // då är bara början av kostnaden känd
      assert(v.usage === `${ctx[k.match(/^[a-z]+/)[0]]}:${broken ? 1 : 64000}`, `${k}: kostnaden loggades fel (${v.usage})`);
      assert(/≈ \$/.test(v.text), `${k}: kostnaden visas inte: ${v.text}`);
    }
    assert(cutText('CIO-analys \\(knappen\\)').test(r.cioEmpty.text) && /hann inte börja skriva/.test(r.cioEmpty.text) && !r.cioEmpty.saved.length, 'tomt och kapat: ' + r.cioEmpty.text);
    assert(/Saknat underlag: .*USA:s inflation \(KPI\)/.test(r.missing), 'luckorna visas inte vid egen körning: ' + r.missing);
    assert(cutText('CIO-analys \\(knappen\\)').test(r.cioCut.text) && /används inte som direktiv/.test(r.cioCut.text) && r.cioCut.saved.length === 1, 'kapad CIO: ' + r.cioCut.text);
    for (const k of ['cioDropped', 'cioShort']) assert(/Halva/.test(r[k].text) && /Anslutningen bröts innan svaret var klart/.test(r[k].text) && !r[k].saved.length, k + ': ' + r[k].text);
    assert(/API-fel: Overloaded/.test(r.cioError.text), 'fel i strömmen: ' + r.cioError.text);
    assert(cutText('AI-triage i screenern').test(r.triageCut.text), 'kapad triage: ' + r.triageCut.text);
    assert(/inte med ett giltigt urval\. Försök igen/.test(r.triageBad.text) && /matchade inga bolag/.test(r.triageUnknown.text), 'oläsbar triage: ' + r.triageBad.text);
    assert(cutText('Portföljgenomlysning').test(r.pmCut.text) && /Screenerfiltren i slutet saknas\. Det gör också orderlistan, och åtgärderna följs inte upp/.test(r.pmCut.text), 'kapad genomlysning: ' + r.pmCut.text);
    assert(/ingen giltig screener-konfiguration/.test(r.pmNoConfig.text) && !/kapades/.test(r.pmNoConfig.text), 'genomlysning utan filter: ' + r.pmNoConfig.text);
    assert(cutText('Institutionell djupanalys').test(r.deepCut.text) && /Utlåtandet i slutet saknas/.test(r.deepCut.text) && r.deepCut.decided === 0, 'kapad djupanalys: ' + r.deepCut.text);
    assert(!/kapades/.test(r.deepOk.text) && r.deepOk.decided === 1 && r.deepOk.saved.length === 1, 'hel djupanalys: ' + r.deepOk.text);
    assert(/^# 1\. Hel/.test(r.directive), 'en kapad eller avbruten CIO-analys blev direktiv: ' + r.directive);
  });

  await check('CIO-kortet visar vad som saknades i motorns underlag', async () => {
    const r = await inPage(async () => {
      const realFrom = sb.from;
      let cols = '', missing = ['USA:s inflation (KPI)', 'VIX <x>'];
      try {
        sb.from = t => { const q = { select: c => { if(t === 'cio_analysis') cols = c; return q; }, order: () => q, ilike: () => q, limit: () => Promise.resolve({ error: null, data: t === 'cio_analysis' ? [{ date: '2026-12-08', analysis: '# 1. A', model: 'claude-sonnet-5-5', missing }] : [] }) }; return q; };
        showSection('dashboard'); cioMode = 'daily';
        await renderCioCard(true);
        const withGaps = document.getElementById('cio-sub').textContent;
        missing = []; await renderCioCard(true);
        const complete = document.getElementById('cio-sub').textContent;
        missing = null; await renderCioCard(true); // rader från före 2026-12-08 saknar listan
        return { cols, withGaps, complete, old: document.getElementById('cio-sub').textContent };
      } finally { sb.from = realFrom; }
    });
    assert(/snapshot->missing_data/.test(r.cols), 'kortet hämtar hela underlaget: ' + r.cols);
    assert(/Saknat underlag: USA:s inflation \(KPI\), VIX <x>/.test(r.withGaps), 'luckan syns inte: ' + r.withGaps);
    assert(!/Saknat/.test(r.complete) && !/Saknat/.test(r.old), 'varning utan lucka: ' + r.complete + ' / ' + r.old);
  });

  await check('CIO-råden i fast form: kortet, knappens minne och vad nästa steg får veta', async () => {
    // Låtsade CIO-analyser och modellsvar – inget riktigt AI-anrop görs.
    const r = await inPage(async () => {
      const real = { from: sb.from, claude: callClaudeStream, key: getApiKey, pick: aiPick, save: saveAnalysis, usage: recordAiUsage, gather: cioGatherMarketData,
        analyses: aiAnalyses, mine: cioMine, user: currentUser, settings: userSettings };
      const R = { regime: 'Likviditetsåtstramning', equities: 'UNDERVIKT', rates_short: 'ÖVERVIKT', rates_long: 'UNDERVIKT', gold: 'NEUTRAL', cash: 'ÖVERVIKT', usd_hedge: 'NEJ',
        overweight_sectors: ['Försvar', 'Finans'], underweight_sectors: ['Fastigheter'] };
      const day = d => new Date(Date.now() - d * 86400000).toISOString(), out = {}, newsQuery = [];
      // Motorns tio senaste. Dagens: guld ner och finans utbytt mot hälsovård. Aktier var neutral i en av dem.
      let rows = [{ ...R, gold: 'UNDERVIKT', overweight_sectors: ['Försvar', 'Hälsovård'] }, R, R, { ...R, equities: 'NEUTRAL' }, R, R, R, R, R, R].map((allocation, i) =>
        ({ date: day(i).slice(0, 10), created_at: day(i), model: 'claude-sonnet-5-5', analysis: '# 1. Motorns ' + i + '\nText\n\n# 7. Sverige\nBehåll', missing: [], allocation, readings: { us_10y_pct: 5.02 },
          previous: i ? null : { date: day(1).slice(0, 10), allocation: R, readings: {} } }));
      sb.from = t => { const q = { select: () => q, like: () => q, ilike: () => q, neq: () => q, gte: (c, v) => { newsQuery.push(Math.round((Date.now() - Date.parse(v)) / 86400000)); return q; },
        order: c => { if(t === 'signals') newsQuery.push(c); return q; },
        limit: n => Promise.resolve({ error: null, data: t === 'cio_analysis' ? rows.slice(0, n) : t === 'signals' ? (newsQuery.push(n), [{ summary: 'Tullar höjs', ticker: '', impact_score: 0.5, source: 'rss', published_at: day(1) }]) : [] }) }; return q; };
      const text = sel => document.querySelector(sel) ? document.querySelector(sel).textContent.replace(/\s+/g, ' ').trim() : null;
      try {
        currentUser = null; userSettings = {}; aiAnalyses = []; cioCloudCache = null; showSection('dashboard'); cioMode = 'daily';
        await renderCioCard(true);
        out.strip = [...document.querySelectorAll('#cio-out .cio-strip > div')].map(t => [...t.children].map(c => c.textContent).join(' ')).join(' | '); out.sectors = text('#cio-out .cio-sectors');
        const d = await latestCioDirective();
        out.directive = { gold: d.allocation.gold, held: d.held };
        out.pm = pmUserMessage({ portfolio: {}, cio_directive: d }); out.triage = triageUserMessage({ filters: activeFilters(), gross: [], total: 0, missing: 0, cio: d });

        // Knappen: får motorns råd och nivåer, och dess egna råd visas mot dem.
        let sent = ''; const saved = [], answer = a => '# 1. Regim\n**Ändrat:** guld.\n\n# 7. Så gör du i Sverige\n- Behåll.\n\n<allocation>\n' + JSON.stringify(a) + '\n</allocation>';
        getApiKey = () => 'sk-test'; recordAiUsage = () => {}; cioGatherMarketData = async () => ({ spark: {}, rates: {}, macro: {} });
        aiPick = async () => ({ model: 'claude-sonnet-5', effort: 'high', request: n => ({ model: 'claude-sonnet-5', max_tokens: n }) });
        saveAnalysis = a => { saved.push(a); aiAnalyses.unshift(a); };
        callClaudeStream = async b => { sent = b.messages[0].content; return { text: answer({ ...R, gold: 'ÖVERVIKT', overweight_sectors: ['Försvar', 'Hälsovård'] }), usage: { input_tokens: 1000, output_tokens: 10 }, stop_reason: 'end_turn' }; };
        const previous = () => JSON.parse(sent.split('<underlag>')[1].split('</underlag>')[0]).previous;
        await runCioNow();
        out.run1 = { previous: previous(), readings: /previous\.readings är/.test(sent), news: /Tullar höjs/.test(sent), strip: text('#cio-out .cio-strip'), card: text('#cio-out'), saved: /<allocation>/.test(saved[0].answer) };
        out.newsQuery = newsQuery.join();
        // Nästa körning jämförs med den egna, som är nyast. Dess nivåer är inte sparade.
        await runCioNow();
        out.run2 = { previous: previous(), readings: /säger inte vilka marknadsnivåer/.test(sent) };
        const own = await latestCioDirective();
        out.own = { source: own.source, gold: own.allocation.gold, held: own.held.advice['Guld ÖVERVIKT'], block: /allocation|regime/.test(own.conclusions) };
        showCioMine(); out.mine = text('#cio-out .cio-strip');

        // För få analyser att räkna på, och analyser från före 2026-12-09 som saknar råden.
        aiAnalyses = []; rows = rows.slice(0, 4); cioCloudCache = null;
        const few = await latestCioDirective(); out.few = [few.held, cioHeldText(few, 'x')];
        rows = rows.map(x => ({ ...x, allocation: null, previous: null })); cioCloudCache = null; cioMode = 'daily';
        await renderCioCard(true); const old = await latestCioDirective();
        out.old = { strip: text('#cio-out .cio-strip'), card: text('#cio-out'), keys: Object.keys(old).join() };
        return out;
      } finally {
        sb.from = real.from; callClaudeStream = real.claude; getApiKey = real.key; aiPick = real.pick; saveAnalysis = real.save; recordAiUsage = real.usage; cioGatherMarketData = real.gather;
        aiAnalyses = real.analyses; cioMine = real.mine; currentUser = real.user; userSettings = real.settings; cioCloudCache = null; showCioDaily();
      }
    });
    assert(r.strip === 'Regim Likviditetsåtstramning 10 av 10 analyser | Aktier Undervikt 9 av 10 analyser | Korta räntor Övervikt 10 av 10 analyser | Långa räntor Undervikt 10 av 10 analyser | ' +
      'Guld Undervikt nytt, var neutral | Likvider Övervikt 10 av 10 analyser | Säkra dollarn Nej 10 av 10 analyser', 'kortets råd: ' + r.strip);
    assert(/^Övervikt: Försvar 10 av 10 analyser · Hälsovård nytt, var neutral ?Undervikt: Fastigheter 10 av 10 analyser ?Inte längre med: Finans var övervikt$/.test(r.sectors), 'kortets sektorer: ' + r.sectors);
    const h = r.directive.held;
    assert(r.directive.gold === 'UNDERVIKT' && h.analyses === 10 && h.advice['Guld UNDERVIKT'] === 1 && h.advice['Försvar ÖVERVIKT'] === 10, 'direktivet: ' + JSON.stringify(r.directive));
    assert(/i hur många av de 10 senaste dagliga CIO-analyserna.*Låt det inte ensamt motivera en affär/.test(r.pm) && /Låt det inte ensamt avgöra ett val/.test(r.triage), 'genomlysningen eller triagen får inte veta hur länge råden gällt');
    assert(r.run1.previous.allocation.gold === 'UNDERVIKT' && r.run1.previous.readings.us_10y_pct === 5.02 && r.run1.readings && r.run1.news, 'knappens underlag: ' + JSON.stringify(r.run1));
    assert(/Guld\s*Övervikt\s*nytt, var undervikt/.test(r.run1.strip) && !/allocation|"regime"/.test(r.run1.card) && r.run1.saved, 'knappens kort: ' + r.run1.card);
    assert(r.newsQuery === '5,impact_score,400', 'knappen ska ha samma nyhetsurval som motorn: ' + r.newsQuery);
    assert(r.run2.previous.allocation.gold === 'ÖVERVIKT' && !r.run2.previous.readings && r.run2.readings, 'andra körningen: ' + JSON.stringify(r.run2));
    assert(/din senaste/.test(r.own.source) && r.own.gold === 'ÖVERVIKT' && r.own.held === 0 && !r.own.block && /Guld\s*Övervikt/.test(r.mine), 'egen körning som direktiv: ' + JSON.stringify([r.own, r.mine]));
    assert(r.few[0] == null && r.few[1] === '', 'räknar på för få analyser: ' + JSON.stringify(r.few));
    assert(r.old.strip === null && /Motorns 0/.test(r.old.card) && r.old.keys === 'source,date,age_days,conclusions', 'äldre analyser: ' + JSON.stringify(r.old));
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

  await check('alla sektorer har knapp, förklaring, färg och rätt namn hos Yahoo', async () => {
    const r = await inPage(async () => {
      const names = Object.keys(SECTOR_MAP), chips = [...document.querySelectorAll('#sector-filters [data-s]')];
      // Ett fel på vägen säger inget om namnet, men noll träffar i Norden gör det.
      const hits = await Promise.all(names.map(s => fetchScreener(screenerQuery({ regions: ['norden'], sectors: [s], num: {} }, { size: 1 })).then(x => x.total, () => 'fel')));
      return { names, chips: chips.map(c => c.dataset.s), noTip: chips.slice(1).filter(c => !c.title).length, noColor: names.filter(s => !sectorColors[s]), hits };
    });
    assert(r.names.length === 13 && r.chips.join() === ['alla', ...r.names].join() && !r.noTip && !r.noColor.length, 'sektorerna är inte i synk: ' + JSON.stringify(r));
    assert(!r.hits.includes(0) && r.hits.some(h => h > 0), 'träffar per sektor: ' + r.names.map((s, i) => `${s} ${r.hits[i]}`).join(', '));
  });

  await check('genomlysningens filter: en knapp per uppsättning, med träffantal och ursprung', async () => {
    const r = await inPage(async () => {
      const realFetch = window.fetch, box = document.createElement('div'), asked = [];
      const sets = [
        { name: 'Defensiv <kvalitet>', sectors: ['Consumer staples', 'Utilities', 'Rymdturism'], regions: ['USA', 'Norden'], max_pe: 20, max_ev_ebitda: 12, min_roe: 15, require_positive_fcf: true },
        { name: 'Kvalitetsbanker', sectors: ['Banker'], regions: ['Sverige'], max_pe: 14, max_ev_ebitda: null, min_roe: 12, require_positive_fcf: false },
        { name: 'För hårt', sectors: ['Fastigheter'], regions: ['Schweiz'], max_pe: 1 }, { sectors: ['Månen'], regions: ['USA'] }, 'skräp'];
      const cfg = j => 'x\n<screener_config>' + JSON.stringify(j) + '</screener_config>';
      const text = sel => document.querySelector(sel).textContent.replace(/\s+/g, ' ').trim();
      const idle = async () => { for(let i = 0; i < 100 && screenerLoading; i++) await new Promise(r => setTimeout(r, 50)); };
      document.body.appendChild(box);
      try {
        await idle();
        window.fetch = async (u, o) => {
          if(!String(u).includes('/api/screener?')) return realFetch(u, o);
          const q = new URLSearchParams(String(u).split('?')[1]); asked.push(q.get('size') + ':' + (q.get('sector') || '–'));
          if(!q.get('sector')) return new Response('{"error":"Yahoo nere"}', { status: 503 });
          const total = q.get('region') === 'ch' ? 0 : q.get('sector') === 'Financial Services' ? 64 : 1234;
          return new Response(JSON.stringify({ finance: { result: [{ quotes: [], total, tradableFilter: { estimated: total > 250 } }] } }));
        };
        box.innerHTML = screenerPanelHtml(cfg({ sets }), 'e2e', { title: 'Portföljgenomlysning · Min portfölj', ts: new Date(2026, 11, 8, 10, 12).getTime() });
        const early = asked.length;
        await fillScreenerCounts(box);
        await fillScreenerCounts(box); // en gång till, t.ex. när kortet fälls ihop och ut
        const out = { early, asked: asked.splice(0), rows: [...box.querySelectorAll('.scr-set')].map(e => e.textContent.replace(/\s+/g, ' ').trim()) };
        box.querySelectorAll('button')[1].click(); await idle();
        out.applied = [currentSection, [...activeRegions].join(), [...activeSectors].join(), JSON.stringify(numFilters)].join(' ');
        out.banner = text('#screener-origin'); out.bankHint = text('#filter-hint');
        document.getElementById('nf-maxEvEbitda').value = '20'; setNumFilters(); await idle();
        out.edited = text('#screener-origin'); out.noBanks = text('#filter-hint');
        [...document.querySelectorAll('#screener-origin button')].find(b => b.textContent.includes('Defensiv')).click(); await idle();
        out.switched = [...activeSectors].join() + ' ' + text('#screener-origin');
        clearNumFilters(); await idle();
        out.cleared = text('#screener-origin');
        // Genomlysningar från före 2026-12-08 har en enda uppsättning utan namn.
        out.old = parseScreenerConfig(cfg({ sectors: ['Försvar', 'Energi'], max_pe: 22 })).map(resolveScreenerConfig).map(s => s.name + ' ' + s.num.maxPe).join('|');
        out.bad = [cfg({ sets: [] }), cfg(['x']), cfg(null), 'inget block'].map(t => screenerPanelHtml(t, 'bad')).join('');
        return out;
      } finally {
        window.fetch = realFetch; box.remove(); screenerOrigin = null;
        activeRegions = new Set(['se']); activeSectors = new Set(); numFilters = { maxPe: null, maxEvEbitda: null, minRoe: null, posFcf: false }; paintFilterChips(); paintNumFilters();
      }
    });
    assert(r.early === 0 && r.asked.length === 4 && r.asked.every(a => a.startsWith('1:')), 'träffantalen ska hämtas en gång, när panelen visas: ' + JSON.stringify([r.early, r.asked]));
    const [a, b, c, d] = r.rows;
    assert(r.rows.length === 4 && /^Defensiv <kvalitet> · USA, Norden · Dagligvaror, Kraftförsörjning · P\/E ≤ 20 · EV\/EBITDA ≤ 12 · ROE ≥ 15 % · positivt fritt kassaflöde/.test(a) && /hoppas över: Rymdturism ⚡ Applicera i Screenern · ≈ 1 234 träffar$/.test(a), 'första uppsättningen: ' + a);
    assert(/^Kvalitetsbanker · Sverige · Finans · P\/E ≤ 14 · ROE ≥ 12 % ⚡ Applicera i Screenern · 64 träffar$/.test(b), 'andra uppsättningen: ' + b);
    assert(/Inget bolag klarar alla trösklar.* · 0 träffar$/.test(c), 'noll träffar förklaras inte: ' + c);
    assert(/Månen\. Filtret gäller därför alla sektorer .* antal okänt$/.test(d), 'fel eller okänd sektor: ' + d);
    assert(r.applied === 'screener se Finans {"maxPe":14,"maxEvEbitda":null,"minRoe":12,"posFcf":false}', 'fel filter: ' + r.applied);
    assert(/Filtren kommer från Portföljgenomlysning · Min portfölj 8 dec\.? 10:12, uppsättningen Kvalitetsbanker\. .*Byt uppsättning: ⚡ Defensiv <kvalitet> ⚡ För hårt ⚡ Alla sektorer/.test(r.banner), 'bannern: ' + r.banner);
    assert(/Kvalitetsbanker \(ändrad för hand\)/.test(r.edited) && /tar bort alla banker/.test(r.noBanks) && !/banker/.test(r.bankHint), 'ändrade filter: ' + r.edited + ' / ' + r.noBanks);
    assert(/^Dagligvaror,Kraftförsörjning .*uppsättningen Defensiv <kvalitet>\./.test(r.switched) && r.cleared === '', 'byta uppsättning: ' + r.switched + ' / ' + r.cleared);
    assert(r.old === 'Försvar, Energi 22' && r.bad === '', 'äldre format: ' + r.old + ' / ' + r.bad);
  });

  await check('CIO-direktivet: valbar källa, synlig ålder och fråga när det är för gammalt', async () => {
    const r = await inPage(async () => {
      const real = { from: sb.from, analyses: aiAnalyses, settings: userSettings, cache: cioCloudCache, user: currentUser, confirm: window.confirm, key: getApiKey,
        claude: callClaudeStream, gross: triageGrossList, enriched: pfEnriched, period: maybeStartNewPeriod };
      const ago = d => Date.now() - d * 86400000, out = {}, asked = [];
      let engineDays = 1, aiCalls = 0;
      document.body.insertAdjacentHTML('beforeend', '<div id="e2e-pf"><div class="cio-pick"></div><div id="pf-review-out"></div><button id="pf-review-btn"></button></div>');
      const el = id => document.getElementById(id);
      const row = () => { const p = document.querySelector('#e2e-pf .cio-pick'); return { age: (p.querySelector('.cio-age') || p).textContent, use: p.querySelector('select') && p.querySelector('select').value,
        options: [...p.querySelectorAll('select:first-of-type option')].map(o => o.textContent + (o.disabled ? ' (av)' : '')).join('|') }; };
      const directive = async () => { const c = await latestCioDirective(); return c ? `${c.source} ${c.age_days} ${c.conclusions}` : null; };
      try {
        sb.from = t => { const q = { select: () => q, like: () => q, order: () => q, limit: () => Promise.resolve({ error: null, data: t === 'cio_analysis' && engineDays != null ? [{ date: 'x', created_at: new Date(ago(engineDays)).toISOString(), analysis: '# 1. Motorns' }] : [] }) }; return q; };
        currentUser = null; userSettings = {}; cioCloudCache = null;
        aiAnalyses = [{ ts: ago(5), title: 'CIO-analys · egen', answer: '# 1. Egen' }];
        await renderCioPicks(); out.newest = [await directive(), row()];
        await setCioPref({ use: 'own' }); await new Promise(r => setTimeout(r, 50)); out.own = [await directive(), row()];
        out.saved = JSON.parse(localStorage.getItem('user_settings')).cio_pref.value;

        getApiKey = () => 'sk-test'; callClaudeStream = async () => { aiCalls++; return { error: { message: 'stopp' } }; };
        triageGrossList = async () => { asked.push('bruttolista'); return { total: 1, quotes: [], list: [{ ticker: 'AAA', name: 'A' }] }; };
        maybeStartNewPeriod = async () => { asked.push('period'); }; pfEnriched = [{ h: { ticker: 'AAA', name: 'A', qty: 1, gav: 1 }, valSek: 1, price: 1, rets: {} }];
        window.confirm = m => { asked.push(m.split('\n')[0]); return false; };
        await runTriage(); out.triageStop = [asked.splice(0).join(), el('triage-out').textContent, el('triage-btn').disabled];
        await runPortfolioReview('portfolio'); out.pmStop = [asked.splice(0).join(), el('pf-review-out').textContent, el('pf-review-btn').disabled];
        out.callsAfterStop = aiCalls;
        setCioPref({ max_age_days: 5 }); await runTriage(); out.withinLimit = [asked.splice(0).join(), aiCalls];
        setCioPref({ max_age_days: 1 }); window.confirm = m => { asked.push('fråga'); return true; };
        await runPortfolioReview('portfolio'); out.anyway = [asked.splice(0).join(), aiCalls];

        // Den valda källan finns inte längre → den nyaste gäller. Och ingen analys alls är inget fel.
        aiAnalyses = []; await renderCioPicks(); out.fallback = [await directive(), row()];
        engineDays = null; cioCloudCache = null; await renderCioPicks(); out.none = [await directive(), row().age];
        // Kalenderdagar: en analys från 23:59 i går är från i går, även 00:01.
        out.days = [daysAgo(new Date().setHours(0, 0, 0, 0) - 1), daysAgo(Date.now()), agoText(ago(1)), agoText(Date.now()), agoText(ago(9))].join();
        return out;
      } finally {
        sb.from = real.from; aiAnalyses = real.analyses; userSettings = real.settings; cioCloudCache = null; currentUser = real.user; window.confirm = real.confirm; getApiKey = real.key;
        callClaudeStream = real.claude; triageGrossList = real.gross; pfEnriched = real.enriched; maybeStartNewPeriod = real.period;
        localStorage.removeItem('user_settings'); el('e2e-pf').remove(); el('triage-out').innerHTML = ''; renderCioPicks();
      }
    });
    assert(r.newest[0] === 'motorns dagliga CIO-analys 1 # 1. Motorns' && r.newest[1].use === 'newest' && r.newest[1].age === 'i går', 'nyaste: ' + JSON.stringify(r.newest));
    assert(/^Nyaste: motorns dagliga \d+ \S+ \d\d:\d\d\|Alltid motorns dagliga .*\|Alltid din körning /.test(r.newest[1].options), 'valen: ' + r.newest[1].options);
    assert(r.own[0] === 'din senaste CIO-körning 5 # 1. Egen' && r.own[1].use === 'own' && r.own[1].age === '⚠ 5 dagar sedan' && r.saved.use === 'own', 'egen körning: ' + JSON.stringify([r.own, r.saved]));
    for (const k of ['triageStop', 'pmStop']) assert(/^CIO-analysen som ska styra är 5 dagar gammal \(din senaste CIO-körning, \d{4}-\d\d-\d\d\)\. Din gräns är 3 dagar\.$/.test(r[k][0]) && /Avbrutet, inget AI-anrop gjordes/.test(r[k][1]) && r[k][2] === false, k + ': ' + JSON.stringify(r[k]));
    assert(r.callsAfterStop === 0 && r.withinLimit.join() === 'bruttolista,1' && r.anyway[0] === 'fråga,period' && r.anyway[1] === 2, 'körningarna: ' + JSON.stringify([r.callsAfterStop, r.withinLimit, r.anyway]));
    assert(/^motorns/.test(r.fallback[0]) && /Ingen hel egen körning \(av\)/.test(r.fallback[1].options) && r.none[0] === null && /ingen analys hittades/.test(r.none[1]), 'saknade analyser: ' + JSON.stringify([r.fallback, r.none]));
    assert(r.days === '1,0,i går,i dag,9 dagar sedan', 'dagarna: ' + r.days);
  });

  await check('Min portfölj: importdatum, kassa och osäkra siffror följer med till genomlysningen', async () => {
    // Kassan från tiden före user_settings ska finnas kvar, men utan datum.
    await evaluate(`localStorage.removeItem('user_settings'); localStorage.setItem('portfolio_cash', '12345')`);
    await open(APP);
    const r = await inPage(async () => {
      const real = { quotes: fetchQuotesChunked, info: fetchHoldingInfo, series: fetchSparkSeries, spark: fetchSparkData, chart: renderPortfolioChart, list: portfolio, from: sb.from, user: currentUser };
      const out = { migrated: [portfolioCash, portfolioMeta().cash_at === undefined] };
      let price = { 'AAA.ST': 100, 'BBB.ST': 100, 'DDD.ST': 100 };
      const view = () => document.getElementById('pf-view').textContent.replace(/\s+/g, ' ');
      const flagged = () => pfEnriched.filter(x => x.off).map(x => x.h.ticker).join();
      const row = (namn, ticker, mv) => ({ namn, ticker, isin: '', qty: 10, gav: 90, mv, currency: 'SEK' });
      const table = {}; // låtsad molntabell user_settings
      const cloud = err => t => { const q = { select: () => q, order: () => q, eq: () => q, in: () => q, limit: () => q, like: () => q, delete: () => q,
        upsert: v => { if(t === 'user_settings' && !err) table[v.key] = JSON.parse(JSON.stringify(v)); return Promise.resolve({ error: err }); },
        then: (ok, no) => Promise.resolve(t === 'user_settings' ? { error: err, data: err ? null : Object.values(table) }
          : t === 'portfolio' ? { error: null, data: ['AAA', 'BBB', 'CCC'].map(n => ({ ticker: n + '.ST', name: n, quantity: 10, gav: 90, currency: 'SEK' })) } : { error: null, data: [] }).then(ok, no) }; return q; };
      try {
        fetchQuotesChunked = async t => Object.fromEntries(t.filter(x => price[x]).map(x => [x, { price: price[x], currency: 'SEK', day: 0 }]));
        fetchHoldingInfo = async () => ({}); fetchSparkSeries = async () => ({}); fetchSparkData = async () => ({}); renderPortfolioChart = async () => {};
        showSection('portfolio');
        pfParsed = [row('Rätt AB', 'AAA.ST', 1010), row('Fel börs', 'BBB.ST', 100), row('Utan kurs', 'CCC.ST', 500)];
        renderPortfolioMap();
        await savePortfolio();
        const m = portfolioMeta();
        out.imported = { today: daysAgo(m.imported_at), checks: JSON.stringify(m.checks), flagged: flagged(), view: view() };
        out.pm = pmPortfolioStructure();
        const msg = pmUserMessage({ portfolio: out.pm });
        out.msg = [/imported_at = när innehaven/.test(msg), /missing_price: kursen saknas/.test(msg), /föreslå ingen affär i dem/.test(msg)];
        out.clean = /data_quality/.test(pmUserMessage({ portfolio: pmStructure([{ ticker: 'A', name: 'A', value_sek: 1 }], 0) }));
        out.fund = pmStructure([{ ticker: 'A', name: 'A', value_sek: null }], 0).data_quality.missing_price.join();

        // Dagen efter har kurserna rört sig: det är ingen felaktig ticker, och det gamla fyndet ligger kvar.
        setPortfolioMeta({ imported_at: new Date(Date.now() - 86400000).toISOString() });
        price = { 'AAA.ST': 150, 'BBB.ST': 100, 'CCC.ST': 50 };
        await renderPortfolio(); out.later = flagged();
        setPortfolioMeta({ imported_at: new Date(Date.now() - 45 * 86400000).toISOString() });
        setCash('20 000'); await new Promise(r => setTimeout(r, 300));
        out.old = { dates: document.getElementById('pf-dates').innerHTML, cash: portfolioMeta().cash, at: daysAgo(portfolioMeta().cash_at) };

        // Inloggad: det nyaste gäller åt båda håll, och Avanzas värden följer med trots att molnets innehav saknar dem.
        currentUser = { id: 'test' }; sb.from = cloud(null);
        table.cio_pref = { key: 'cio_pref', value: { use: 'engine' }, updated_at: new Date().toISOString() };
        table.portfolio = { key: 'portfolio', value: { cash: 1 }, updated_at: '2026-01-01T00:00:00Z' };
        await syncUserSettings();
        out.synced = [userSettingsCloud, cioPref().use, table.portfolio.value.cash, portfolioMeta().cash, table.portfolio.user_id].join();
        await renderPortfolio();
        out.cloudMv = portfolio.map(h => h.mv).join(); out.note = document.getElementById('pf-dates').textContent;
        table.portfolio = { key: 'portfolio', value: { cash: 777 }, updated_at: new Date(Date.now() + 1000).toISOString() };
        await syncUserSettings(); out.newer = portfolioMeta().cash;
        sb.from = cloud({ code: 'PGRST205', message: "Could not find the table 'public.user_settings' in the schema cache" });
        await syncUserSettings(); out.missing = [userSettingsCloud, portfolioMeta().cash, settingsCloudNote('Kassan och datumen')];
        return out;
      } finally {
        fetchQuotesChunked = real.quotes; fetchHoldingInfo = real.info; fetchSparkSeries = real.series; fetchSparkData = real.spark; renderPortfolioChart = real.chart;
        portfolio = real.list; savePortfolioLocal(); pfEnriched = []; sb.from = real.from; currentUser = real.user; userSettings = {}; userSettingsCloud = null; portfolioCash = 0;
        localStorage.removeItem('user_settings'); localStorage.removeItem('portfolio_cash');
      }
    });
    assert(r.migrated.join() === '12345,true', 'kassan från tidigare version: ' + r.migrated);
    const i = r.imported;
    assert(i.today === 0 && i.checks === '{"AAA.ST":null,"BBB.ST":{"ours":1000,"avanza":100}}' && i.flagged === 'BBB.ST', 'importkontrollen: ' + JSON.stringify(i));
    assert(/Innehaven importerades .*\(i dag\)/.test(i.view) && /avvek mer än 10 % från Avanzas värde vid importen.*Fel börs \(BBB\.ST\): vårt värde 1 000 kr mot Avanzas 100 kr/.test(i.view), 'portföljvyn: ' + i.view);
    const q = r.pm.data_quality;
    assert(/^\d{4}-\d\d-\d\d$/.test(r.pm.imported_at) && r.pm.cash_updated_at === null && q.missing_price.join() === 'Utan kurs (CCC.ST)' && q.value_deviated_at_import[0].holding === 'Fel börs (BBB.ST)', 'underlaget: ' + JSON.stringify(r.pm));
    assert(r.msg.every(Boolean) && !r.clean && r.fund === 'A (A)', 'förklaringarna i prompten: ' + JSON.stringify([r.msg, r.clean, r.fund]));
    assert(r.later === 'BBB.ST', 'vanliga kursrörelser flaggades, eller fyndet försvann: ' + r.later);
    assert(/var\(--amber\).*45 dagar sedan.*kassan angavs .*var\(--text2\).*i dag/.test(r.old.dates) && r.old.cash === 20000 && r.old.at === 0, 'datumraden: ' + JSON.stringify(r.old));
    assert(r.synced === 'ok,engine,20000,20000,test' && r.newer === 777, 'nyast gäller inte: ' + r.synced + ' / ' + r.newer);
    assert(r.cloudMv === '1010,100,500' && !/Logga in|webbläsaren/.test(r.note), 'inloggad vy: ' + r.cloudMv + ' ' + r.note);
    assert(r.missing[0] === 'missing' && r.missing[1] === 777 && /supabase-user-settings\.sql/.test(r.missing[2]), 'utan tabell: ' + JSON.stringify(r.missing));
  });

  await check('portföljens innehåll: fonder klassas via Avanza och följer med till triagen och djupanalysen', async () => {
    // Låtsad Avanza, Yahoo och modell, påhittad portfölj. Inget riktigt AI-anrop görs.
    const r = await inPage(async () => {
      const real = { fetch: window.fetch, quotes: fetchQuotesChunked, spark: fetchSparkData, series: fetchSparkSeries, chart: renderPortfolioChart, list: portfolio, inst: instruments, settings: userSettings, cash: portfolioCash, user: currentUser,
        analyses: aiAnalyses, funds: aiFunds, cio: latestCioDirective, claude: callClaudeStream, key: getApiKey, pick: aiPick, save: saveAnalysis, dec: recordDecisions, usage: recordAiUsage, gross: triageGrossList, deep: buildDeepAnalysisContext,
        local: aiDecisionsLocal, all: aiDecisionsAll, confirm: window.confirm, ticker: currentTicker, name: currentStockName, isFund: currentIsFund, fx: getFxRates };
      const out = {}, asked = [], saved = [], v = x => ({ raw: x }); let sent = '', answer = '', avanzaDown = false;
      const text = sel => document.querySelector(sel).textContent.replace(/\s+/g, ' ').trim(), underlag = () => JSON.parse(sent.split('<underlag>')[1].split('</underlag>')[0]);
      const FUND = { isin: 'SE0011527613', name: 'Global Index', fundType: 'EQUITY_FUND', categories: ['Global', 'Mix bolag'], productFee: 0.1, risk: 4, sectorChartData: [{ name: 'Teknik', y: 60 }, { name: 'Sjukvård', y: 40 }],
        countryChartData: [{ countryCode: 'US', y: 100 }], holdingChartData: [{ name: 'Eli Lilly', isin: 'US5324571083', y: 10, type: 'HOLDING_TYPE_EQUITY' }] };
      const AVANZA = { SE0011527613: { type: 'FUND', orderBookId: '1', title: 'Global Index' }, SE0001184961: { type: 'FUND', orderBookId: '2', title: 'Räntefond Kort' }, US6701002056: { type: 'STOCK', orderBookId: '3', title: 'Novo Nordisk ADR (NVO)' } };
      const GUIDE = { 1: FUND, 2: { isin: 'SE0001184961', fundType: 'INTEREST_FUND', categories: ['Ränte - SEK obligationer', 'Korta'] } };
      const YAHOO = { NVO: { price: { longName: 'Novo Nordisk A/S', quoteType: 'EQUITY' }, assetProfile: { sector: 'Healthcare', industry: 'Drug Manufacturers' } }, 'OKAND.ST': { price: { longName: 'Okänd', quoteType: 'EQUITY' } },
        'MIX.ST': { price: { longName: 'Mixfonden', quoteType: 'MUTUALFUND' }, topHoldings: { stockPosition: v(0.6), bondPosition: v(0.4), sectorWeightings: [{ technology: v(1) }], holdings: [{ holdingName: 'Apple Inc', holdingPercent: v(0.1) }] } } };
      try {
        window.fetch = async (u, o) => {
          const s = decodeURIComponent(String(u));
          if(s.includes('/api/avanza')) {
            if(s.includes('filtered-search')) { const q = JSON.parse(o.body); asked.push(q.query + ':' + q.searchFilter.types.length); return new Response(avanzaDown ? '{"statusCode":"INTERNAL_SERVER_ERROR"}' : JSON.stringify({ hits: AVANZA[q.query] ? [AVANZA[q.query]] : [] })); }
            return new Response(JSON.stringify(GUIDE[s.split('/guide/')[1]]));
          }
          if(s.includes('/api/quote?symbol=')) return new Response(JSON.stringify({ quoteSummary: { result: [YAHOO[s.split('symbol=')[1]] || { price: {} }] } }));
          return real.fetch(u, o);
        };
        fetchQuotesChunked = async t => Object.fromEntries(t.map(x => [x, { price: 100, currency: 'SEK', day: 0 }])); fetchSparkSeries = async () => ({}); fetchSparkData = async () => ({}); renderPortfolioChart = async () => {}; getFxRates = async () => ({ SEK: 1 });
        currentUser = null; userSettings = {}; instruments = {}; pfEnriched = []; portfolioCash = 1000; aiDecisionsAll = null; window.confirm = m => { asked.push('fråga'); return false; };
        const h = (name, ticker, isin, qty) => ({ name, ticker, isin, qty, gav: 80, currency: 'SEK' });
        portfolio = [h('Global Index', '0P1.ST', 'SE0011527613', 50), h('Räntefond Kort', '0P2.ST', 'SE0001184961', 20), h('Novo Nordisk ADR', 'NVO', 'US6701002056', 10), h('Okänd produkt', 'OKAND.ST', 'XX0000000001', 10)];
        const R = { regime: 'Stagflation', equities: 'UNDERVIKT', rates_short: 'ÖVERVIKT', rates_long: 'UNDERVIKT', gold: 'NEUTRAL', cash: 'ÖVERVIKT', usd_hedge: 'NEJ', overweight_sectors: ['Hälsovård'], underweight_sectors: [] };
        let cioAge = 0; latestCioDirective = async () => ({ source: 'motorns dagliga CIO-analys', date: '2026-12-08', age_days: cioAge, allocation: R, conclusions: '# 1. Regim' });
        aiAnalyses = [{ ts: Date.now() - 2 * 86400000, title: PM_TITLE_PORTFOLIO, answer: '### 4. X\nhemligt\n\n### 5. Strategisk Vägledning\n#### Behov\n- Sök hälsovård.\n\n### 6. Y\n<screener_config>{}</screener_config>' }];

        // Min portfölj: rutan, tabellen och underlaget till genomlysningen.
        avanzaDown = true; await loadInstruments(portfolio.map(x => x.isin)); out.afterError = Object.keys(instruments).length; avanzaDown = false; asked.length = 0;
        await renderPortfolio(); await renderPortfolioContent();
        out.tiles = [...document.querySelectorAll('#pf-content .cio-strip > div')].map(t => [...t.children].map(c => c.textContent).join(' ')).join(' | '); out.box = text('#pf-content .cio-sectors'); out.row = text('#pf-table-wrap tbody tr');
        out.lookups = asked.splice(0).join(); await renderPortfolio(); out.again = asked.splice(0).join();
        instruments.XX0000000001.at = Date.now() - 4 * 86400000; instruments.SE0011527613.at = Date.now() - 10 * 86400000; await loadInstruments(portfolio.map(x => x.isin)); out.retry = asked.splice(0).join();
        out.pm = pmPortfolioStructure(); const msg = pmUserMessage({ portfolio: out.pm }); out.pmRules = [/Räkna dem som likviditet/, /unclassified: det går inte att se/].every(x => x.test(msg));

        // Triagen, startad utan att portföljvyn har öppnats.
        pfEnriched = []; getApiKey = () => 'sk-test'; recordAiUsage = () => {}; const rec = []; recordDecisions = (s, t, l) => { rec.push(...l); }; saveAnalysis = a => { saved.unshift(a); };
        aiPick = async () => ({ model: 'claude-sonnet-5', effort: 'high', request: n => ({ model: 'claude-sonnet-5', max_tokens: n }) });
        triageGrossList = async () => ({ total: 3, quotes: [], list: [{ ticker: 'NOVO-B.CO', name: 'Novo Nordisk A/S' }, { ticker: 'LLY', name: 'Eli Lilly and Company' }, { ticker: 'LLY2', name: 'Eli Lilly' }, { ticker: 'AZN.ST', name: 'AstraZeneca PLC' }] });
        callClaudeStream = async b => { sent = b.messages[0].content; return { text: answer, usage: { input_tokens: 1000, output_tokens: 10 }, stop_reason: 'end_turn' }; };
        answer = '<triage_result>{"top_picks":[{"ticker":"NOVO-B.CO","justification":"Billig."},{"ticker":"LLY2","justification":"Stark."}],"note":null}</triage_result>';
        showSection('screener'); await new Promise(r => setTimeout(r, 300)); for(let i = 0; i < 100 && screenerLoading; i++) await new Promise(r => setTimeout(r, 100));
        out.use = text('#section-screener .pf-use'); await runTriage();
        const u = underlag(); out.triage = { owned: u.gross_list.map(g => g.owned ? g.owned.direct_pct + '/' + g.owned.via_funds_pct : '–').join(), needs: u.portfolio.needs, kronor: /value_sek|"shares"|"gav"/.test(sent), names: u.portfolio.holdings.map(x => x.name + ' ' + x.weight_pct).join(), rule: /Säg i motiveringen vilket behov/.test(sent) && /Välj inte ett bolag som ägs direkt/.test(sent) };
        out.cards = text('#triage-out'); out.savedTriage = saved[0].answer.split('\n\n')[1];

        // Djupanalysen av triagens val: direktivet, portföljen, triagens skäl och förra utlåtandet.
        aiDecisionsLocal = [{ id: 'd', source: 'deep_analysis', ticker: 'NOVO-B.CO', action: 'AVVAKTA', direction: 0, price: 300, created_at: '2026-11-01T10:00:00Z', title: 't', note: 'För dyr', entry_price: 260, horizon_months: 24 }];
        buildDeepAnalysisContext = async () => ({ company: { ticker: 'NOVO-B.CO', name: 'Novo Nordisk B', full_name: 'Novo Nordisk A/S', sector: 'Healthcare', industry: 'Drug Manufacturers', price: 281, currency: 'DKK' } });
        currentTicker = 'NOVO-B.CO'; currentStockName = 'Novo Nordisk B'; currentIsFund = false; answer = '### 1. Tes\nKöp.\n<decision>{"action":"KÖP","entry_price":"285,5","horizon_months":36}</decision>';
        rec.length = 0; await runDeepAnalysis(); const d = underlag(); out.rec = rec.map(x => [x.action, x.entry_price, x.horizon_months].join()).join(' / ');
        out.deep = { own: d.portfolio.this_company, sector: d.portfolio.company_sector, holdings: 'holdings' in d.portfolio, triage: d.triage, prev: d.previous_deep_analysis, cio: d.cio_directive.allocation.equities,
          rules: [/i stället för att härleda en egen regim/, /Rekommendationen i avsnitt 1 gäller aktien i sig/, /Pröva skälen mot siffrorna/, /Säg i avsnitt 1 om du ändrar det/, /entry_price är ingångsnivån ur avsnitt 1/].every(x => x.test(sent)), saved: saved[0].answer.split('\n')[0] };
        // För gammal CIO-analys: frågan ställs även här, och Avbryt gör inget anrop.
        cioAge = 9; sent = ''; asked.length = 0; await runDeepAnalysis(); out.old = [asked.join(), sent === '', document.getElementById('d-deep-btn').disabled, text('#d-deep-out')]; cioAge = 0;

        // Krysset av: ingen portfölj skickas. Filter från en modellportföljs genomlysning: den portföljen gäller, inte Min portfölj.
        setAiPortfolio(false); answer = '<triage_result>{"top_picks":[{"ticker":"AZN.ST","justification":"x"}]}</triage_result>';
        await runTriage(); out.off = ['portfolio' in underlag(), /- portfolio är/.test(sent), /Ingen portfölj vägdes in/.test(saved[0].answer)]; setAiPortfolio(true);
        aiFunds = [{ id: 'f1', name: 'Testfonden', cashSek: 2000, holdings: [{ ticker: 'MIX.ST', name: 'Mixfonden', shares: 80, buyPrice: 90, currency: 'SEK' }], createdAt: '2026-11-01' }];
        screenerCfgs.e2e = { sets: [{ name: 'A' }], origin: { title: 'Portföljgenomlysning · Modellportfölj: Testfonden', ts: Date.now() } }; screenerOrigin = { key: 'e2e', i: 0, filters: screenerFilterKey() };
        await runTriage(); out.fund = { name: underlag().portfolio.name, classes: JSON.stringify(underlag().portfolio.asset_class_weights_pct) }; await renderPortfolioUse(); out.fundUse = text('#section-screener .pf-use');
        return out;
      } finally {
        window.fetch = real.fetch; fetchQuotesChunked = real.quotes; fetchSparkData = real.spark; fetchSparkSeries = real.series; renderPortfolioChart = real.chart; portfolio = real.list; savePortfolioLocal(); pfEnriched = []; instruments = real.inst; userSettings = real.settings;
        portfolioCash = real.cash; currentUser = real.user; aiAnalyses = real.analyses; aiFunds = real.funds; latestCioDirective = real.cio; callClaudeStream = real.claude; getApiKey = real.key; aiPick = real.pick; saveAnalysis = real.save; recordDecisions = real.dec;
        recordAiUsage = real.usage; triageGrossList = real.gross; buildDeepAnalysisContext = real.deep; aiDecisionsLocal = real.local; aiDecisionsAll = real.all; window.confirm = real.confirm; getFxRates = real.fx; currentTicker = real.ticker; currentStockName = real.name;
        currentIsFund = real.isFund; screenerOrigin = null; reviewCache = {}; localStorage.removeItem('instruments'); localStorage.removeItem('user_settings'); closeTriage(); resetDeepAnalysis(true);
      }
    });
    // 5 000 + 2 000 + 1 000 + 1 000 i värdepapper och 1 000 i kassa.
    assert(r.tiles === 'Aktier 60 % CIO: Undervikt | Korta räntor 20 % CIO: Övervikt | Långa räntor 0,0 % CIO: Undervikt | Guld 0,0 % CIO: Neutral | Likvider 10 % CIO: Övervikt | Okänt 10 % ', 'rutan: ' + r.tiles);
    assert(/Sektorer: Teknik 30 % · Hälsovård 30 % ?Valutor: USD 50 % · SEK 40 % · okänd 10 % ?Största bolag: Novo Nordisk ADR 10 % · Eli Lilly 5,0 % via fonder ?Gick inte att klassa: Okänd produkt/.test(r.box), 'rutans fördelning: ' + r.box);
    assert(/^Global Index.*Aktier/.test(r.row), 'tabellen: ' + r.row);
    assert(r.afterError === 0 && r.lookups === 'SE0011527613:0,SE0001184961:0,US6701002056:0,XX0000000001:0' && r.again === '' && r.retry === 'XX0000000001:0', 'uppslagen hos Avanza: ' + JSON.stringify([r.afterError, r.lookups, r.again, r.retry]));
    const p = r.pm, global = p.holdings.find(h => h.name === 'Global Index');
    assert(JSON.stringify(p.asset_class_weights_pct) === '{"Aktier":60,"Korta räntor":20,"Okänt":10,"Likvider":10}' && p.data_quality.unclassified.join() === 'Okänd produkt' && !p.data_quality.missing_price && r.pmRules, 'genomlysningens underlag: ' + JSON.stringify(p));
    assert(global.product === 'Global, Mix bolag' && global.largest_sectors_pct.Teknik === 60 && global.fee_pct === 0.1 && !('content' in global) && !('isin' in global) && p.holdings.find(h => h.ticker === 'NVO').sector === 'Hälsovård', 'innehaven: ' + JSON.stringify(p.holdings));
    const t = r.triage;
    assert(t.owned === '10/0,0/5,0/5,–' && t.needs.text === '#### Behov\n- Sök hälsovård.' && t.needs.age_days === 2 && !t.kronor && t.names === 'Global Index 50,Räntefond Kort 20,Novo Nordisk ADR 10,Okänd produkt 10' && t.rule, 'triagens underlag: ' + JSON.stringify(t));
    assert(/Väg in Min portfölj ?4 innehav, okänt importdatum · behov ur genomlysningen 2 dagar sedan/.test(r.use), 'raden Väg in: ' + r.use);
    assert(/Du äger redan bolaget: 10,0 % av portföljen/.test(r.cards) && /Ägs via fonder: 5,0 % av portföljen/.test(r.cards) && /^Portföljen vägdes in: Min portfölj, behov ur genomlysningen \d{4}-\d\d-\d\d\.\nIngen investerarprofil var ifylld\.$/.test(r.savedTriage), 'triagens kort: ' + r.cards + ' / ' + r.savedTriage);
    const d = r.deep;
    assert(d.own.direct_pct === 10 && d.own.held_as === 'Novo Nordisk ADR' && d.own.return_since_purchase_pct === 25 && d.sector === 'Hälsovård' && !d.holdings && d.cio === 'UNDERVIKT', 'djupanalysens underlag: ' + JSON.stringify(d));
    assert(d.triage.reason === 'Billig.' && d.triage.rank === 1 && d.prev.action === 'AVVAKTA' && d.prev.price_then === 300 && d.prev.reason === 'För dyr' && d.prev.entry_price === 260 && d.prev.horizon_months === 24 && d.prev.price_change_since_pct === -6.3 && d.rules, 'djupanalysens bakgrund: ' + JSON.stringify(d));
    // Ingångsnivån skrevs med decimalkomma, som text. Den läses ändå.
    assert(r.rec === 'KÖP,285.5,36', 'djupanalysens utlåtande till loggen: ' + r.rec);
    assert(/^_Byggde på: motorns dagliga CIO-analys \(2026-12-08\), Min portfölj, behov ur genomlysningen .*, AI-triagen \d{4}-\d\d-\d\d\._$/.test(d.saved), 'sparad djupanalys: ' + d.saved);
    assert(r.old[0] === 'fråga' && r.old[1] && r.old[2] === false && /Avbrutet, inget AI-anrop gjordes/.test(r.old[3]), 'gammal CIO-analys: ' + JSON.stringify(r.old));
    assert(r.off.join() === 'false,false,true' && r.fund.name === 'Testfonden' && r.fund.classes === '{"Aktier":48,"Långa räntor":32,"Likvider":20}' && /Väg in Testfonden ?1 innehav · ingen genomlysning/.test(r.fundUse), 'av eller annan portfölj: ' + JSON.stringify([r.off, r.fund, r.fundUse]));
  });

  await check('investerarprofilen: formuläret, målen och samma klient i genomlysningen, triagen och djupanalysen', async () => {
    // Påhittad profil och portfölj, låtsad Yahoo och modell. Inget riktigt AI-anrop görs.
    const r = await inPage(async () => {
      const real = { quotes: fetchQuotesChunked, info: fetchHoldingInfo, spark: fetchSparkData, series: fetchSparkSeries, chart: renderPortfolioChart, list: portfolio, settings: userSettings, cash: portfolioCash, user: currentUser, from: sb.from, analyses: aiAnalyses, funds: aiFunds,
        cio: latestCioDirective, claude: callClaudeStream, key: getApiKey, pick: aiPick, save: saveAnalysis, dec: recordDecisions, usage: recordAiUsage, gross: triageGrossList, deep: buildDeepAnalysisContext, period: maybeStartNewPeriod, fx: getFxRates, confirm: window.confirm,
        ticker: currentTicker, name: currentStockName, isFund: currentIsFund, saved: lastSavedTriage };
      const out = {}, table = {}, saved = []; let req = null, answer = '';
      const el = sel => document.querySelector(sel), text = sel => el(sel).textContent.replace(/\s+/g, ' ').trim(), basis = () => saved[0].answer.split('\n')[0];
      const user = () => req.messages[0].content.split('<underlag>')[0], data = () => JSON.parse(req.messages[0].content.split('<underlag>')[1].split('</underlag>')[0]);
      const fill = v => { for(const [k, x] of Object.entries(v)) { const i = el('#pf-profile [data-p="' + k + '"]'); if(i.type === 'checkbox') i.checked = x; else i.value = x; i.dispatchEvent(new Event('input')); } };
      const R = { regime: 'Stagflation', equities: 'UNDERVIKT', rates_short: 'ÖVERVIKT', rates_long: 'UNDERVIKT', gold: 'NEUTRAL', cash: 'ÖVERVIKT', usd_hedge: 'NEJ', overweight_sectors: ['Hälsovård'], underweight_sectors: [] };
      const REVIEW = '### 1. Åtgärder\nText.\n<decisions>[]</decisions>\n<screener_config>{"sets":[{"name":"A","sectors":["Hälsovård"],"regions":["USA"]}]}</screener_config>';
      try {
        currentUser = null; userSettings = {}; pfEnriched = []; portfolioCash = 20000; aiAnalyses = []; maybeStartNewPeriod = async () => {}; window.confirm = () => true; lastSavedTriage = async () => null;
        fetchQuotesChunked = async t => Object.fromEntries(t.map(x => [x, { price: 100, currency: 'SEK', day: 0 }])); fetchSparkSeries = async () => ({}); fetchSparkData = async () => ({}); renderPortfolioChart = async () => {}; getFxRates = async () => ({ SEK: 1 });
        fetchHoldingInfo = async t => Object.fromEntries(t.map(x => [x, { sector: 'Industrials', industry: 'X', quoteType: 'EQUITY', langtNamn: /^STORA/.test(x) ? 'Stora Bolaget AB (publ)' : x }]));
        const h = (name, ticker, qty) => ({ name, ticker, isin: '', qty, gav: 80, currency: 'SEK' });
        portfolio = [h('Stora A', 'STORA-A.ST', 300), h('Stora B', 'STORA-B.ST', 300), h('Andra', 'ANDRA.ST', 180), h('Lilla', 'LILLA.ST', 20)]; // 80 000 kr i aktier och 20 000 i kassa
        latestCioDirective = async () => ({ source: 'motorns dagliga CIO-analys', date: '2026-12-08', age_days: 0, allocation: R, conclusions: '# 1. Regim' });
        getApiKey = () => 'sk-test'; recordAiUsage = () => {}; recordDecisions = () => {}; saveAnalysis = a => { saved.unshift(a); };
        aiPick = async () => ({ model: 'claude-sonnet-5', effort: 'high', request: n => ({ model: 'claude-sonnet-5', max_tokens: n }) });
        callClaudeStream = async b => { req = b; return { text: answer, usage: { input_tokens: 1000, output_tokens: 10 }, stop_reason: 'end_turn' }; };

        // Utan profil: kortet säger det, och modellen får inte låtsas att den vet något.
        showSection('portfolio'); await renderPortfolio(); await renderPortfolioContent();
        answer = REVIEW; await runPortfolioReview('portfolio');
        out.none = { card: text('#pf-profile'), box: text('#pf-content'), system: /inte fyllt i någon investerarprofil/.test(req.system), user: /Klientens profil saknas\. Skriv i avsnitt 1/.test(user()), targets: 'allocation_targets' in data(), basis: basis() };

        // Formuläret: fel förklaras, en omritning av portföljvyn rör inte det som skrivits, och Avbryt sparar inget.
        editProfile(); fill({ from: '3', to: '7', goal: 'En <b>resa</b>', stocks: '60', rates: '25', gold: '10', band: '12', risk: 'high', min_companies: '5', min_trade_sek: '8 000', monthly_sek: '9000' });
        out.sum = text('#pf-profile-sum'); await renderPortfolio(); await saveProfile();
        out.wrong = { msg: text('#pf-profile-msg'), typed: el('#pf-profile [data-p="to"]').value, stored: !!investorProfile() };
        closeProfile(); out.cancelled = text('#pf-profile') === out.none.card;
        currentUser = { id: 'test' }; sb.from = t => ({ upsert: v => { table[v.key] = v; return Promise.resolve({ error: null }); }, select: () => ({ order: () => Promise.resolve({ data: [] }) }) });
        editProfile(); fill({ from: '3', to: '7', goal: 'En <b>resa</b>', stocks: '60', rates: '30', gold: '10', band: '12', risk: 'high', min_companies: '5', min_trade_sek: '8 000', monthly_sek: '9000' });
        out.sumOk = text('#pf-profile-sum'); await saveProfile(); await renderPortfolioContent();
        out.cloud = table.profile && table.profile.value.min_trade_sek + '/' + table.profile.user_id; currentUser = null; sb.from = real.from;
        out.card = text('#pf-profile'); out.html = el('#pf-profile').innerHTML.includes('<b>resa'); out.box = text('#pf-content');
        editProfile(); out.refilled = ['from', 'to', 'stocks', 'min_trade_sek', 'risk', 'act'].map(k => el('#pf-profile [data-p="' + k + '"]').value).join().replace(/\s/g, ' '); closeProfile();

        // Genomlysningen: rollen, klienten med belopp, målen i kronor och innehaven som är för små.
        await runPortfolioReview('portfolio');
        out.review = { system: req.system, user: user(), targets: data().allocation_targets, direct: data().portfolio.direct_companies, small: data().portfolio.holdings.filter(x => x.too_small_to_trade).map(x => x.ticker).join(), basis: basis() };

        // Triagen och djupanalysen: samma klient, men inga kronor.
        triageGrossList = async () => ({ total: 1, quotes: [], list: [{ ticker: 'AZN.ST', name: 'AstraZeneca PLC' }] });
        answer = '<triage_result>{"top_picks":[{"ticker":"AZN.ST","justification":"x"}],"note":null}</triage_result>';
        showSection('screener'); await new Promise(r => setTimeout(r, 300)); for(let i = 0; i < 100 && screenerLoading; i++) await new Promise(r => setTimeout(r, 100));
        await renderPortfolioUse(); out.useOk = text('#section-screener .pf-use'); await runTriage();
        out.triage = { system: req.system, user: user(), targets: JSON.stringify(data().portfolio.allocation_targets), saved: saved[0].answer.split('\n\n')[1] };
        buildDeepAnalysisContext = async () => ({ company: { ticker: 'AZN.ST', name: 'AstraZeneca', full_name: 'AstraZeneca PLC', sector: 'Healthcare', industry: 'Drug Manufacturers', price: 1000, currency: 'SEK' } });
        currentTicker = 'AZN.ST'; currentStockName = 'AstraZeneca'; currentIsFund = false; answer = '### 1. Tes\nKöp.\n<decision>{"action":"KÖP"}</decision>'; await runDeepAnalysis();
        out.deep = { system: req.system, user: user(), basis: basis() };

        // En AI-fond har sitt eget mandat: profilen gäller inte, varken i genomlysningen eller i triagen efter den.
        aiFunds = [{ id: 'f1', name: 'Testfonden', cashSek: 0, instructions: 'Bara teknik', holdings: [{ ticker: 'X.ST', name: 'X', shares: 10, buyPrice: 90, currency: 'SEK' }], createdAt: '2026-11-01' }];
        answer = REVIEW; await runPortfolioReview('fund', 'f1');
        out.fund = { system: req.system, user: /Klientens profil saknas|allocation_targets/.test(user()), mandate: data().portfolio.mandate.instructions, targets: 'allocation_targets' in data(), basis: basis() };
        screenerCfgs.e2e = { sets: [{ name: 'A' }], origin: { title: saved[0].title, ts: Date.now() } }; screenerOrigin = { key: 'e2e', i: 0, filters: screenerFilterKey() };
        answer = '<triage_result>{"top_picks":[],"note":"x"}</triage_result>'; await runTriage();
        out.fundTriage = [/fiktiv testportfölj/.test(req.system), /Horisont: /.test(req.system), 'allocation_targets' in data().portfolio, /Följde|investerarprofil/.test(saved[0].answer)].join(); screenerOrigin = null;

        // Raden vid triagen pekar dit man fyller i profilen när den saknas. Chatten får den också.
        out.chat = (await chatBuildContext(true)).my_investor_profile; chatCtx = null;
        userSettings = {}; await renderPortfolioUse(); out.useMissing = text('#section-screener .pf-use');
        await runDeepAnalysis(); out.deepNone = [/Skriv i avsnitt 1 vilken horisont rekommendationen gäller/.test(user()), /klientens horisont\. Marknadsläget/.test(user()), basis()];
        return out;
      } finally {
        fetchQuotesChunked = real.quotes; fetchHoldingInfo = real.info; fetchSparkData = real.spark; fetchSparkSeries = real.series; renderPortfolioChart = real.chart; portfolio = real.list; savePortfolioLocal(); pfEnriched = []; userSettings = real.settings; portfolioCash = real.cash;
        currentUser = real.user; sb.from = real.from; aiAnalyses = real.analyses; aiFunds = real.funds; latestCioDirective = real.cio; callClaudeStream = real.claude; getApiKey = real.key; aiPick = real.pick; saveAnalysis = real.save; recordDecisions = real.dec; recordAiUsage = real.usage;
        triageGrossList = real.gross; buildDeepAnalysisContext = real.deep; maybeStartNewPeriod = real.period; getFxRates = real.fx; window.confirm = real.confirm; currentTicker = real.ticker; currentStockName = real.name; currentIsFund = real.isFund; lastSavedTriage = real.saved;
        screenerOrigin = null; reviewCache = {}; chatCtx = null; profileOpen = false; localStorage.removeItem('user_settings'); closeTriage(); resetDeepAnalysis(true);
      }
    });
    const n = r.none;
    assert(/Utan profil vet AI:n inte.*så den får gissa\.$/.test(n.card) && !/Mål enligt din profil/.test(n.box) && n.system && n.user && !n.targets && /, ingen investerarprofil, /.test(n.basis), 'utan profil: ' + JSON.stringify(n));
    assert(r.sum === 'Summa 95 %' && r.sumOk === 'Summa 100 %' && /Nu blir det 95 %/.test(r.wrong.msg) && r.wrong.typed === '7' && !r.wrong.stored && r.cancelled, 'formuläret: ' + JSON.stringify([r.sum, r.sumOk, r.wrong, r.cancelled]));
    assert(r.cloud === '8000/test' && /3–7 år · normalt 60 % aktier, 30 % räntor och kassa, 10 % guld \(±12\) · hög risk · minst 5 bolag · affärer från 8 000 kr · sparar 9 000 kr i månaden/.test(r.card) && !r.html, 'sparad profil: ' + r.cloud + ' ' + r.card);
    assert(/Det här får AI:n veta ?DIN KLIENT: .*Svenska aktier: Mini under 15 600 kr/.test(r.card) && r.refilled === '3,7,60,8 000,high,month', 'kortet och formuläret igen: ' + r.refilled + ' ' + r.card);
    assert(/Mål enligt din profil: Aktier 48–60 % \(nu 80 %, över\) · Räntor och kassa 30–42 % \(nu 20 %, under\) · Guld 6–14 % \(nu 0,0 %, under\) · minst 5 bolag \(nu 3\)/.test(r.box), 'målen i rutan: ' + r.box);
    // Aktierna ska ned 20 procentenheter och räntor och kassa upp 10. Guldet fattas 6 000 kr, mindre än minsta affären.
    const v = r.review, cut = s => s.split('TEKNISKA REGLER')[0];
    assert(/^Du är Lead Portfolio Manager för en svensk privatperson\. [\s\S]*klientens horisont[\s\S]*\n\nDIN KLIENT: [\s\S]*- Horisont: 3–7 år\. Mål: En <b>resa<\/b>\.[\s\S]*- Minsta affär: 8 000 kr\.[\s\S]*- Sparande: 9 000 kr/.test(v.system) && /### 1\. Portföljåtgärder/.test(v.system) && !/fond\b|fondens/.test(cut(v.system)), 'genomlysningens systemprompt: ' + v.system.slice(0, 2500));
    assert(v.targets.map(t => t.part + ' ' + t.target_pct.join('–') + ' ' + t.move_sek).join() === 'Aktier 48–60 -20000,Räntor och kassa 30–42 10000,Guld 6–14 0' && !('gap_pp' in v.targets[0]) && v.direct === 3 && v.small === 'LILLA.ST', 'målen i underlaget: ' + JSON.stringify(v.targets) + v.direct + v.small);
    assert(/flyttat åt det håll CIO-direktivet råder/.test(v.user) && /Sätt inga egna mål utanför target_pct/.test(v.user) && /too_small_to_trade = /.test(v.user) && !/fondens senaste/.test(v.user) && /, din profil \(\d{4}-\d\d-\d\d\), /.test(v.basis), 'genomlysningens regler: ' + v.basis + v.user);
    const t = r.triage, d = r.deep;
    for(const [what, x] of [['triagen', t], ['djupanalysen', d]]) assert(/som arbetar för en svensk privatperson\.[\s\S]*\n\nDIN KLIENT: [\s\S]*- Horisont: 3–7 år\./.test(x.system) && !/\d kr\b|Sparande|Minsta affär|institutionell fond|hedgefond/.test(x.system), what + 's systemprompt: ' + x.system.slice(0, 1500));
    assert(/äga bolaget hela sin horisont/.test(t.user) && /Klienten äger bara 3 bolag direkt/.test(t.user) && /"target_pct":\[48,60\]/.test(t.targets) && !/sek|gap/.test(t.targets) && /\nFöljde din profil \(\d{4}-\d\d-\d\d\)\.$/.test(t.saved) && !/Profil saknas/.test(r.useOk), 'triagen: ' + JSON.stringify([t.targets, t.saved, r.useOk]) + t.user);
    assert(/ska gälla på klientens horisont\. Marknadsläget de närmaste månaderna hör hemma i avsnitt 7/.test(d.user) && /om aktiedelen har plats för ett köp/.test(d.user) && /, din profil \(/.test(d.basis), 'djupanalysen: ' + d.basis + d.user);
    const f = r.fund;
    assert(/fiktiv testportfölj.*Följ dess eget mandat/.test(f.system) && !/Horisont: |Minsta affär/.test(f.system) && !f.user && f.mandate === 'Bara teknik' && !f.targets && !/profil/.test(f.basis) && r.fundTriage === 'true,false,false,false', 'AI-fondens mandat: ' + JSON.stringify([f.user, f.targets, f.basis, r.fundTriage]));
    assert(/^3–7 år/.test(r.chat.summary) && /Profil saknas, fyll i den i Min portfölj/.test(r.useMissing) && r.deepNone[0] && !r.deepNone[1] && /ingen investerarprofil/.test(r.deepNone[2]), 'utan profil igen: ' + JSON.stringify([r.chat, r.useMissing, r.deepNone]));
  });

  await check('importen från Avanza: ändringarna syns före Spara, kända tickers behålls och vinsten räknas i rätt valuta', async () => {
    const r = await inPage(async () => {
      const real = { quotes: fetchQuotesChunked, info: fetchHoldingInfo, spark: fetchSparkData, series: fetchSparkSeries, chart: renderPortfolioChart, best: resolveBestTicker, list: portfolio, settings: userSettings, cash: portfolioCash, user: currentUser };
      const out = {}, PRICE = { 'A.ST': [100, 'SEK'], 'RATTAD.L': [20000, 'GBp'], '0P1.ST': [250, 'SEK'], 'GAMMAL.ST': [10, 'SEK'] }, text = sel => document.querySelector(sel).textContent.replace(/\s+/g, ' ').trim(), el = id => document.getElementById(id);
      const h = (name, ticker, isin, qty, currency = 'SEK') => ({ name, ticker, isin, qty, gav: 100, currency }), head = 'Namn;Kortnamn;Volym;Marknadsvärde;GAV (SEK);GAV;Valuta;Land;ISIN;Marknad;Typ';
      const file = [head, 'Bolaget A;A;30;3000,50;90;90;SEK;SE;SE0000000017;XSTO;STOCK', 'Guld-ETC;GULD;4;10000;1000;100,00;EUR;DE;JE0000000019;XETR;CERTIFICATE', 'Fonden;Fonden;100,6406;25000;200;200;SEK;SE;SE0000000025;FUND;FUND', 'Fonden;Fonden;20;5000;200;200;SEK;SE;SE0000000025;FUND;FUND', 'Okänt papper;OKÄNT;5;100;20;20;SEK;SE;SE0000000033;XXXX;STOCK'].join('\r\n');
      try {
        currentUser = null; userSettings = {}; portfolioCash = 0; fetchHoldingInfo = async () => ({}); fetchSparkSeries = async () => ({}); renderPortfolioChart = async () => {}; fetchSparkData = async () => ({ 'GBPSEK=X': { price: 13.5 }, 'EURSEK=X': { price: 11.25 } });
        let seen = null; fetchQuotesChunked = async t => { if(el('pf-save-btn')) seen = el('pf-save-btn').disabled; return Object.fromEntries(t.filter(x => PRICE[x]).map(x => [x, { price: PRICE[x][0], currency: PRICE[x][1], day: 0 }])); };
        const asked = []; resolveBestTicker = async row => { asked.push(row.namn); return row.namn === 'Fonden' ? '0P1.ST' : ''; };
        portfolio = [h('Bolaget A', 'A.ST', 'SE0000000017', 30), h('Guld-ETC', 'RATTAD.L', 'JE0000000019', 2, 'EUR'), h('Såld fond', 'GAMMAL.ST', 'SE0000000041', 7)]; savePortfolioLocal();
        showSection('portfolio'); await renderPortfolio();
        await ingestPortfolioCells(parseCellRows(file));
        out.card = text('#pf-map'); out.locked = seen; out.tickers = pfParsed.map((_, i) => el('pf-tk-' + i).value).join(); out.asked = asked.join(); out.unlocked = !el('pf-save-btn').disabled; out.still = portfolio.length + ' ' + text('#pf-table-wrap tbody').includes('Såld fond');
        pfVisibleCols = [...PF_DEFAULT_COLS, 'plkr']; await savePortfolio(); out.saved = text('#pf-map'); out.list = portfolio.map(x => x.ticker + ':' + x.qty).join(); out.rows = [...document.querySelectorAll('#pf-table-wrap tbody tr')].map(x => x.textContent.replace(/\s+/g, ' ').trim());
        out.gold = pmHoldings().find(x => x.ticker === 'RATTAD.L'); await ingestPortfolioCells(parseCellRows(file)); out.again = text('#pf-map');
        return out;
      } finally {
        fetchQuotesChunked = real.quotes; fetchHoldingInfo = real.info; fetchSparkData = real.spark; fetchSparkSeries = real.series; renderPortfolioChart = real.chart; resolveBestTicker = real.best; portfolio = real.list; savePortfolioLocal(); userSettings = real.settings; portfolioCash = real.cash; currentUser = real.user;
        pfEnriched = []; pfParsed = []; pfVisibleCols = getPfCols(); el('pf-map').innerHTML = ''; localStorage.removeItem('user_settings');
      }
    });
    assert(/^5 innehav inlästa, men inte sparade än/.test(r.card) && /visar sidan den förra importen\. ?Nytt: Fonden, Okänt papper ?Finns inte i filen och tas bort: Såld fond ?Ändrat antal: Guld-ETC 2 → 4 ?1 innehav har samma antal/.test(r.card), 'ändringarna: ' + r.card);
    assert(r.tickers === 'A.ST,RATTAD.L,0P1.ST,0P1.ST,OKÄNT' && r.asked === 'Fonden,Fonden,Okänt papper' && r.locked === true && r.unlocked && /Hittar ingen kurs för Okänt papper\./.test(r.card) && r.still === '3 true', 'tickers: ' + JSON.stringify(r));
    assert(/^✓ 4 innehav sparade\.$/.test(r.saved) && r.list === 'A.ST:30,RATTAD.L:4,0P1.ST:120.6406,OKÄNT:5', 'sparat: ' + r.saved + ' ' + r.list);
    // Guldet: 200 pund × 13,50 = 2 700 kr = 240 euro, köpt för 100 euro (+140 %) eller 1 000 kr (+170 %, eurons uppgång inräknad).
    assert(r.gold.return_vs_gav_pct === 140 && r.gold.return_vs_gav_sek_pct === 170 && r.rows.some(x => /^Guld-ETC.*200,00 GBP.*\+140,0%.*\+6 800 kr/.test(x)), 'vinsten i rätt valuta: ' + JSON.stringify([r.gold, r.rows]));
    assert(/Antalen är desamma som förut/.test(r.again) && !/Nytt:|tas bort/.test(r.again), 'samma fil igen: ' + r.again);
  });

  await check('genomlysningens siffror: risken, marknadsdatan och orderlistan räknas av appen', async () => {
    // Påhittad portfölj, påhittade kurser och låtsad modell. Inget riktigt AI-anrop görs.
    const r = await inPage(async () => {
      const real = { quotes: fetchQuotesChunked, info: fetchHoldingInfo, spark: fetchSparkData, series: fetchSparkSeries, chart: renderPortfolioChart, list: portfolio, settings: userSettings, cash: portfolioCash, user: currentUser, analyses: aiAnalyses, funds: aiFunds, yahoo: fetchYahoo,
        cio: latestCioDirective, claude: callClaudeStream, key: getApiKey, pick: aiPick, save: saveAnalysis, dec: recordDecisions, usage: recordAiUsage, period: maybeStartNewPeriod, fx: getFxRates, gather: cioGatherMarketData, confirm: window.confirm, annual: fetchAnnualFundamentals, perf: buildPerfContext, insider: deepInsider, mega: deepMegatrends, news: deepNews, meta: currentStockMeta, best: resolveBestTicker };
      const out = {}, saved = [], logged = []; let req = null, answer = '', noHistory = false;
      const text = sel => document.querySelector(sel).textContent.replace(/\s+/g, ' ').trim(), user = () => req.messages[0].content.split('<underlag>')[0], data = () => JSON.parse(req.messages[0].content.split('<underlag>')[1].split('</underlag>')[0]);
      // 520 vardagar. Världsindex svänger. A följer det men faller dessutom 20 % ett tag, B följer det dubbelt.
      const days = []; for(let t = Date.now() - 728 * 864e5; days.length < 520; t += 864e5) if(new Date(t).getUTCDay() % 6) days.push(new Date(t).toISOString().slice(0, 10));
      const wave = i => Math.exp(0.05 * Math.sin(i / 9)), line = f => ({ dates: days, closes: days.map((_, i) => f(i)), currency: 'SEK' });
      const SERIES = { ACWI: line(wave), 'GC=F': line(() => 100), 'SEK=X': line(i => i < 400 ? 8 : 10), 'A.ST': line(i => wave(i) * (i > 100 && i < 200 ? 0.8 : 1)), B: line(i => wave(i) ** 2), '0P1.ST': line(wave) };
      const PRICE = { 'A.ST': [100, 'SEK'], B: [50, 'USD'], '0P1.ST': [250, 'SEK'], 'C.ST': [100, 'SEK'], 'NY.ST': [333, 'SEK'], SPY: [500, 'USD'] };
      const D = [{ ticker: 'A.ST', action: 'MINSKA', target_pct: '20,0', note: 'För stor | svänger' }, { ticker: 'b', action: 'SÄLJ', note: 'Dyr' }, { ticker: 'C.ST', action: 'SÄLJ', note: 'Liten' }, { ticker: 'NY.ST', action: 'KÖP', target_pct: 10, note: 'Ny' }, { ticker: null, name: 'Dagligvaror via screenern', action: 'KÖP', target_pct: 5, note: 'Saknas' }, { ticker: 'SPY', action: 'KÖP', target_pct: 5 }, { ticker: 'HITTEPÅ', action: 'KÖP', target_pct: 5 }];
      const reply = list => '### 1. Åtgärder\nMINSKA: A från 30 % till 20 %.\n\n### 5. Vägledning\nSök.\n' + (list ? '<decisions>' + JSON.stringify(list) + '</decisions>' : '') + '<screener_config>{"sets":[{"name":"X","sectors":["Hälsovård"],"regions":["USA"]}]}</screener_config>';
      try {
        currentUser = null; userSettings = {}; pfEnriched = []; portfolioCash = 10000; aiAnalyses = []; riskMarket = null; marketBlockCache = null; window.confirm = () => true; maybeStartNewPeriod = async () => {}; renderPortfolioChart = async () => {};
        fetchQuotesChunked = async t => Object.fromEntries(t.filter(x => PRICE[x]).map(x => [x, { price: PRICE[x][0], currency: PRICE[x][1], day: 0 }])); getFxRates = async () => ({ SEK: 1, USD: 10 }); fetchSparkData = async () => ({ 'SEK=X': { price: 10 } });
        fetchSparkSeries = async t => noHistory ? {} : Object.fromEntries(t.filter(x => SERIES[x]).map(x => [x, SERIES[x]]));
        fetchHoldingInfo = async t => Object.fromEntries(t.map(x => [x, x === 'SPY' ? { quoteType: 'ETF', langtNamn: 'S&P-fonden' } : x === '0P1.ST' ? { quoteType: 'MUTUALFUND', mix: { stock: 1, bond: 0, sectors: [], top: [] } } : { quoteType: 'EQUITY', sector: 'Industrials', industry: 'X', langtNamn: 'Bolag ' + x }]));
        cioGatherMarketData = async () => ({ spark: { '^VIX': { price: 25, closes: Array(130).fill(20) }, 'SI=F': { price: 30, closes: Array(130).fill(30) } }, rates: { se: { tbill_3m: { rate: 1.9, date: '2026-12-07' } } }, macro: {} });
        latestCioDirective = async () => ({ source: 'motorns dagliga CIO-analys', date: '2026-12-08', age_days: 0, conclusions: '# 1. Regim' }); getApiKey = () => 'sk-test'; recordAiUsage = () => {}; saveAnalysis = a => { saved.unshift(a); }; recordDecisions = (s, t, l) => { logged.push(...l); };
        aiPick = async () => ({ model: 'claude-sonnet-5', effort: 'high', request: n => ({ model: 'claude-sonnet-5', max_tokens: n }) });
        callClaudeStream = async b => { req = b; return { text: answer, usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' }; };

        // Importen: båda GAV-kolumnerna läses, och kronkolumnen blandas inte ihop med den i aktiens valuta.
        resolveBestTicker = async row => row.namn === 'Fonden' ? '0P1.ST' : '';
        const head = 'Namn;Kortnamn;Volym;Marknadsvärde;GAV (SEK);GAV;Valuta;ISIN;Marknad';
        await ingestPortfolioCells(parseCellRows([head, 'A;A;300;;90;90;SEK;;XSTO', 'B;B;20;;260;40;USD;;XNAS', 'B;B;20;;500;40;USD;;XNAS', 'Fonden;;100;;200;200;SEK;;', 'C;C;20;;90;90;SEK;;XSTO'].join('\n')));
        out.parsed = pfParsed.map(x => x.gav + '/' + x.gavSek).join(); await ingestPortfolioCells(parseCellRows('Namn;Kortnamn;Volym;GAV (SEK);Valuta;Marknad\nB;B;20;260;USD;XNAS')); out.onlySek = pfParsed.map(x => x.gav + '/' + x.gavSek).join();
        await ingestPortfolioCells(parseCellRows([head, 'A;A;300;;90;90;SEK;;XSTO', 'B;B;20;;260;40;USD;;XNAS', 'B;B;20;;500;40;USD;;XNAS', 'Fonden;;100;;200;200;SEK;;', 'C;C;20;;90;90;SEK;;XSTO'].join('\n')));
        showSection('portfolio'); await savePortfolio(); out.meta = JSON.stringify(portfolioMeta().gav_sek);
        // A 30 000, B 40 × 50 dollar = 20 000, fonden 25 000, C 2 000 och kassa 10 000 = 87 000 kr.
        setSetting('profile', readProfile({ to: '5', stocks: '60', rates: '40', band: '10', min_companies: '4', min_trade_sek: '4000', monthly_sek: '3000' }).profile);
        await renderPortfolioRisk(); out.card = text('#pf-risk');

        answer = reply(D); await runPortfolioReview('portfolio');
        const u = data(), by = t => u.portfolio.holdings.find(h => h.ticker === t);
        out.sent = { risk: u.portfolio_risk, b: by('B'), a: by('A.ST'), savings: u.monthly_savings_pct, vix: u.market.risk_and_credit.vix, silver: !!u.market.commodities.silver_usd_oz, se: u.market.swedish_rates.se_tbill_3m_pct.value, old: 'risk_barometer' in u || 'interest_rates' in u || 'headlines' in u.market, user: user() };
        out.saved = saved[0].answer; out.rows = saved[0].answer.split('\n').filter(l => /^\| /.test(l)).map(l => l.replace(/\s/g, ' ')); out.logged = logged.splice(0).map(x => x.ticker + ' ' + x.action).join(); out.shown = text('#pf-review-out'); out.needs = (reviewCache = {}, aiAnalyses = [saved[0]], (await latestReview(PM_TITLE_PORTFOLIO)).needs);

        // Köp för mer än det finns pengar till, och bara en del av innehaven nämnda.
        answer = reply([{ ticker: 'C.ST', action: 'ÖKA', target_pct: 60 }, { ticker: 'A.ST', action: 'BEHÅLL' }]); await runPortfolioReview('portfolio'); out.over = saved[0].answer.replace(/\s/g, ' '); out.keep = logged.splice(0).map(x => x.action).join();
        // En räntefond som inte är vald än: räknas till räntorna, utan courtage.
        answer = reply([{ ticker: null, name: 'Kort svensk räntefond', action: 'KÖP', target_pct: 10 }]); await runPortfolioReview('portfolio'); out.rate = saved[0].answer.replace(/\s/g, ' '); logged.splice(0);
        // Sparkontot utanför ISK: med i totalen och likviderna, inte i kassan på kontot. Köpen tar det som saknas därifrån.
        portfolioSparkonto = 20000; answer = reply([{ ticker: 'NY.ST', action: 'KÖP', target_pct: 20 }]); await runPortfolioReview('portfolio');
        out.spar = { p: (({ total_value_sek, cash_sek, savings_account_sek, savings_account_pct, asset_class_weights_pct }) => ({ total_value_sek, cash_sek, savings_account_sek, savings_account_pct, likv: asset_class_weights_pct.Likvider }))(data().portfolio),
          note: /savings_account_sek och savings_account_pct är pengar på Avanzas sparkonto/.test(user()), text: saved[0].answer.replace(/\s/g, ' '), kpi: (await renderPortfolio(), text('#section-portfolio')).replace(/\s/g, ' '), input: (document.getElementById('pf-sparkonto') || {}).value };
        portfolioSparkonto = 0; logged.splice(0); await renderPortfolio();

        // Paket H. Fondkandidaterna: en riktig räntefond köps för ett belopp, och ett guldcertifikat får sin ticker.
        const FUNDS = [{ asset_class: 'Korta räntor', name: 'AMF Räntefond Kort', id: '2802', kind: 'fond', ticker: null, fee_pct: 0.1, risk_1_to_7: 1, owners_at_avanza: 29356 },
          { asset_class: 'Guld', name: 'Xetra-Gold ETC', id: '1077331', kind: 'börshandlad', ticker: '4GLD.DE', fee_pct: null, owners_at_avanza: 11798, currency: 'EUR' }];
        const realFunds = loadFundCandidates, realSavings = loadSavingsRates, realLocal = aiDecisionsLocal, realAll = aiDecisionsAll; loadFundCandidates = async () => ({ at: Date.now(), list: FUNDS });
        loadSavingsRates = async () => ({ avanza_savings_account_pct: 1.55, se_tbill_3m_pct: 2.2, riksbank_policy_rate_pct: 2 });
        PRICE['DYR.ST'] = [200, 'SEK']; PRICE['4GLD.DE'] = [110, 'EUR']; getFxRates = async () => ({ SEK: 1, USD: 10, EUR: 11 });
        try {
          answer = reply([{ ticker: null, name: 'amf räntefond kort', action: 'KÖP', target_pct: 10 }]); await runPortfolioReview('portfolio');
          out.fundReview = [saved[0].answer.replace(/\s/g, ' '), JSON.stringify(data().fund_candidates), /fund_candidates är riktiga fonder/.test(user()), JSON.stringify(data().savings_rates), /savings_rates: avanza_savings_account_pct är räntan på Avanzas eget sparkonto/.test(user())]; logged.splice(0);
          // Slutsteget stannar utan genomlysning och utan djupanalyser, innan något AI-anrop.
          const calls = () => req; req = null; aiAnalyses = []; reviewCache = {}; aiDecisionsLocal = [];
          await runFinalStep(); out.noReview = [text('#pf-final-out'), calls()];
          aiAnalyses = [{ ts: Date.now() - 864e5, title: PM_TITLE_PORTFOLIO, answer: reply(D) }]; reviewCache = {};
          await runFinalStep(); out.noDeep = [text('#pf-final-out'), calls()];
          const deepAt = days => new Date(Date.now() - days * 864e5).toISOString();
          aiDecisionsLocal = [{ id: 'd1', source: 'deep_analysis', ticker: 'NY.ST', name: 'Nya bolaget', action: 'KÖP', created_at: deepAt(2), price: 320, currency: 'SEK', entry_price: 400, horizon_months: 24, note: 'Bra' },
            { id: 'd2', source: 'deep_analysis', ticker: 'DYR.ST', name: 'Dyra bolaget', action: 'AVVAKTA', created_at: deepAt(1), price: 210, currency: 'SEK', entry_price: 150, note: 'För dyr' },
            { id: 'd3', source: 'deep_analysis', ticker: 'GML.ST', name: 'Gamla', action: 'KÖP', created_at: deepAt(60), price: 10, currency: 'SEK' }];
          answer = '### 1. Orderlistan i ord\nKÖP Nya bolaget (NY.ST) från 0 % till 8 %.\n<decisions>' + JSON.stringify([{ ticker: 'A.ST', action: 'MINSKA', target_pct: 20, note: 'Ge plats' }, { ticker: 'B', action: 'BEHÅLL' },
            { ticker: 'NY.ST', action: 'KÖP', target_pct: 8, note: 'Under ingångsnivån' }, { ticker: 'DYR.ST', action: 'KÖP', target_pct: 5 }, { ticker: null, name: 'AMF Räntefond Kort', action: 'KÖP', target_pct: 6 },
            { ticker: null, name: 'Xetra-Gold ETC', action: 'KÖP', target_pct: 5 }, { ticker: 'HITTEPÅ', action: 'KÖP', target_pct: 3 }, { ticker: null, name: 'Hälsovård via screenern', action: 'KÖP', target_pct: 3 }]) + '</decisions>';
          await runFinalStep();
          const f = data();
          out.final = { sys: req.system, user: user(), review: f.first_review.decisions.length, cands: f.candidates.map(c => [c.ticker, c.can_buy_now, c.why_not || '', c.sector, c.owned_weight_pct].join(':')).join(' '),
            funds: f.fund_candidates.map(x => x.name + (x.id ? '!' : '')).join(), savings: JSON.stringify(f.savings_rates), cio: Object.keys(f.cio_directive).join(), title: saved[0].title, saved: saved[0].answer.replace(/\s/g, ' '),
            rows: saved[0].answer.split('\n').filter(l => /^\| /.test(l)).map(l => l.replace(/\s/g, ' ')), logged: logged.splice(0).map(x => x.ticker + ' ' + x.action + ' ' + x.kind).join(), shown: text('#pf-final-out') };
        } finally { loadFundCandidates = realFunds; loadSavingsRates = realSavings; aiDecisionsLocal = realLocal; aiDecisionsAll = realAll; aiAnalyses = []; reviewCache = {}; getFxRates = async () => ({ SEK: 1, USD: 10 }); }
        // Utan målvikter: ingen lista, och det sägs. Utan historik: modellen ska inte uppskatta risken själv.
        answer = reply(null); noHistory = true; riskMarket = null; pfHistory = {}; await runPortfolioReview('portfolio'); out.none = [/Orderlista/.test(saved[0].answer), text('#pf-review-out'), data().portfolio_risk, user()]; await renderPortfolioRisk(); out.noCard = text('#pf-risk'); noHistory = false;

        // En AI-fond: bråkdelar av aktier, ingen profil och inget sparande.
        aiFunds = [{ id: 'f1', name: 'Testfonden', instructions: 'Bara teknik', holdings: [{ ticker: 'A.ST', name: 'A', shares: 10.5, buyPrice: 90, currency: 'SEK' }, { ticker: 'B', name: 'B', shares: 4, buyPrice: 40, currency: 'USD' }], createdAt: '2026-11-01' }];
        answer = reply([{ ticker: 'A.ST', action: 'MINSKA', target_pct: 20 }, { ticker: 'B', action: 'BEHÅLL' }]); await runPortfolioReview('fund', 'f1');
        out.fund = [saved[0].answer.replace(/\s/g, ' '), 'monthly_savings_pct' in data(), !!data().portfolio_risk];

        // Valutakursens datum: stämplad vid midnatt i London, och gäller handelsdagen före. Aktier rörs inte.
        fetchSparkSeries = real.series; const z = s => Date.parse(s) / 1000;
        fetchYahoo = async () => ({ spark: { result: [['SEK=X', ['2026-07-02T23:00Z', '2026-07-05T23:00Z', '2026-07-06T23:00Z', '2026-07-08T09:30Z']], ['AAPL', ['2026-07-02T13:30Z', '2026-07-06T13:30Z', '2026-07-07T13:30Z', '2026-07-08T09:30Z']]].map(([symbol, t]) => ({ symbol, response: [{ meta: { currency: 'SEK' }, timestamp: t.map(z), indicators: { quote: [{ close: [1, 2, 3, 4] }] } }] })) } });
        const s = await fetchSparkSeries(['SEK=X', 'AAPL'], '5y'); out.dates = [s['SEK=X'], s.AAPL].map(x => x.dates.map((d, i) => d.slice(5) + '=' + x.closes[i]).join(' '));
        // Djupanalysen: kursen vid ett bokslut i september, stämplad i New Yorks sommartid.
        currentStockMeta = { fund: { currency: 'USD', mcap: 8800 * 1e6 } }; /* 88 miljoner aktier à 100 */ buildPerfContext = async () => ''; deepInsider = deepMegatrends = deepNews = async () => null; const M = 1e6, year = { NetIncome: 1000 * M, FreeCashFlow: 450 * M, EBIT: 1200 * M, ReconciledDepreciation: 300 * M, OperatingRevenue: 5000 * M, NetDebt: 1500 * M };
        let annual = [{ period: '2025-09-30', NetIncome: 1, OrdinarySharesNumber: 110 * M }, { ...year, period: '2026-09-30', OrdinarySharesNumber: 90 * M }]; fetchAnnualFundamentals = async () => ({ currency: 'USD', rows: annual });
        fetchYahoo = async () => ({ chart: { result: [{ meta: { currency: 'USD', gmtoffset: -18000, regularMarketPrice: 100 }, timestamp: ['2026-08-01T04:00Z', '2026-09-01T04:00Z', '2026-10-01T04:00Z'].map(z), indicators: { quote: [{ close: [80, 90, 100] }] } }] } });
        // Yahoo saknar omsättning, EBITDA och snittet av antalet aktier: de räknas fram. 90 dollar × 100 miljoner aktier = 9 miljarder.
        const deep = await buildDeepAnalysisContext('AAPL', 'Apple'), h = x => { const y = x.historical_annual[x.historical_annual.length - 1]; return [y.price_at_fy_end, y.pe, y.eps, y.ev_ebitda, y.fcf_yield_pct, y.revenue_mn, y.ebitda_mn, x.historical_note].join(); };
        out.history = [h(deep)]; annual = [{ ...year, period: '2026-09-30', EBITDA: 2000 * M, TotalRevenue: 6000 * M, DilutedAverageShares: 200 * M }]; out.history.push(h(await buildDeepAnalysisContext('AAPL', 'Apple'))); // depåbevis = två aktier, och Yahoos egna fält när de finns
        annual = [{ period: '2026-09-30', NetIncome: 1000 * M }]; const gap = await buildDeepAnalysisContext('AAPL', 'Apple'); out.gap = [gap.historical_note, /Skriv det i avsnitt 5 i stället för att uppskatta/.test(deepUserMessage(gap, null)), /Skriv det i avsnitt 5/.test(deepUserMessage(deep, null))].join();
        annual = [{ ...year, period: '2026-08-31', OrdinarySharesNumber: 90 * M }, { ...year, period: '2026-09-30', OrdinarySharesNumber: 90 * M }]; const annUsd = fetchAnnualFundamentals;
        fetchAnnualFundamentals = async () => ({ currency: 'DKK', rows: annual }); const dkk = await buildDeepAnalysisContext('AAPL', 'Apple'); fetchAnnualFundamentals = annUsd;
        out.dkk = [dkk.historical_annual.map(y => y.pe + '@' + y.fx_report_to_trade).join(), dkk.valuation_vs_history && dkk.valuation_vs_history.average.pe, dkk.historical_note,
          /valuation_vs_history är plattformens snitt/.test(deepUserMessage(dkk, null)), /Jämförelsebolag gick inte att hämta/.test(deepUserMessage(dkk, null)), !!dkk.peers].join('|');
        out.deep = [deep.market.risk_and_credit.vix.regime, 'macro' in deep || 'risk_regime' in deep, /- market är dagens marknadsdata/.test(deepUserMessage({ ...deep, cio_directive: null }, null))].join();
        return out;
      } finally {
        fetchQuotesChunked = real.quotes; fetchHoldingInfo = real.info; fetchSparkData = real.spark; fetchSparkSeries = real.series; renderPortfolioChart = real.chart; portfolio = real.list; savePortfolioLocal(); pfEnriched = []; pfHistory = {}; userSettings = real.settings; portfolioCash = real.cash; currentUser = real.user;
        aiAnalyses = real.analyses; aiFunds = real.funds; fetchYahoo = real.yahoo; latestCioDirective = real.cio; callClaudeStream = real.claude; getApiKey = real.key; aiPick = real.pick; saveAnalysis = real.save; recordDecisions = real.dec; recordAiUsage = real.usage; maybeStartNewPeriod = real.period; getFxRates = real.fx;
        cioGatherMarketData = real.gather; window.confirm = real.confirm; fetchAnnualFundamentals = real.annual; buildPerfContext = real.perf; deepInsider = real.insider; deepMegatrends = real.mega; deepNews = real.news; currentStockMeta = real.meta; resolveBestTicker = real.best; document.getElementById('pf-map').innerHTML = ''; riskMarket = null; marketBlockCache = null; reviewCache = {}; localStorage.removeItem('user_settings');
      }
    });
    assert(r.parsed === '90/90,40/260,40/500,200/200,90/90' && r.onlySek === 'null/260' && r.meta === '{"A.ST":90,"B":380,"0P1.ST":200,"C.ST":90}', 'importen av GAV: ' + [r.parsed, r.onlySek, r.meta].join(' / '));
    assert(/Största nedgången ?−\d+ %.*Sämsta månaden ?−\d+ %.*Svängningar per år ?\d+ % ?världsindex \d+ %.*Om världsindex faller 30 % ?−\d+ % ?som våren 2020, ungefär −\d+ 000 kr.*Står för mest av svängningarna: /.test(r.card), 'riskkortet: ' + r.card);
    const s = r.sent;
    assert(s.risk.beta_world > 0.5 && s.risk.beta_world < 1 && s.risk.drawdowns[0].pct < -5 && s.risk.if_world_index_falls_30_pct.sek < -10000 && /^\d{4}-/.test(s.risk.history_from) && !('holdings' in s.risk), 'risken i underlaget: ' + JSON.stringify(s.risk));
    // B: köpt för i snitt 380 kr, värd 500. I dollar har den gått från 40 till 50, och dollarn har stigit sedan köpet.
    assert(s.b.return_vs_gav_pct === 25 && s.b.return_vs_gav_sek_pct === 31.6 && s.b.risk_share_pct > s.b.weight_pct && s.b.volatility_pct > 0 && s.b.return_1y_sek_pct - s.b.return_1y_pct > 20 && s.a.return_1y_sek_pct === s.a.return_1y_pct, 'innehaven: ' + JSON.stringify([s.a, s.b]));
    assert(!('shares' in s.b) && !('price_sek' in s.b) && !('rate' in s.b) && s.savings === 3.4 && s.vix.regime === 'Oro' && s.silver && s.se === 1.9 && !s.old, 'underlaget: ' + JSON.stringify([s.b, s.savings, s.vix, s.silver, s.se, s.old]));
    assert(/uppskatta inga egna/.test(s.user) && /men inga antal och inga belopp/.test(s.user) && /Månadens sparande är inräknat och motsvarar 3,4 % av portföljen/.test(s.user) && /efter affärerna, månadens sparande inräknat, och behövs inte/.test(s.user) && /Skriv en post för varje innehav/.test(s.user) && /copper_gold_ratio_x1000 = /.test(s.user) && !/Gör varje åtgärd/.test(s.user), 'reglerna: ' + s.user);
    // A: 30 000 → 20 % av 90 000 (med sparandet) = 18 000, alltså 120 aktier. B säljs helt: 2 000 dollar, 5 dollar i courtage och 50 kr växling.
    const row = n => r.rows.find(l => l.includes(n)) || '';
    assert(/\| \*\*MINSKA\*\* \| 34 → 20 % \| Sälj 120 av 300 \| 12 000 kr \| 30 kr \(Mini\) \| För stor \/ svänger \|$/.test(row('(A.ST)')) && /\| \*\*SÄLJ\*\* \| 23 → 0 % \| Sälj alla 40 \| 20 000 kr \| 100 kr \(Mini\) \|/.test(row('| B |') || row('(B)')), 'sälj: ' + r.rows.join('\n'));
    assert(/Bolag NY\.ST \(NY\.ST\) \| \*\*KÖP\*\* \| 0 → 10 % \| Köp 27 st \| 8 991 kr \| 22 kr \(Mini\) \| Ny \|$/.test(row('NY.ST')) && /\| \*\*KÖP\*\* \| 0 → 5,0 % \| Välj bolag i screenern \| 4 500 kr \|/.test(row('Dagligvaror')), 'köp: ' + r.rows.join('\n'));
    assert(/SÄLJ \| 2,3 % \| Struken: 2 000 kr är under din minsta affär/.test(row('C.ST')) && /Struken: amerikansk ETF/.test(row('SPY')) && /Struken: kursen gick inte att hämta/.test(row('HITTEPÅ')) && /_AI:n nämnde inte innehavet_/.test(row('0P1.ST')), 'struket: ' + r.rows.join('\n'));
    const t = r.saved.replace(/\s/g, ' ');
    assert(/^_Byggde på: .*?_ {2}### Orderlista .*### 1\. Åtgärder/.test(t) && /\*\*Kassan:\*\* 10 000 kr \+ månadens sparande 3 000 kr \+ sålt 32 000 kr − köpt 13 491 kr − avgifter 164 kr = \*\*31 345 kr\*\*, 35 % av portföljen\./.test(t), 'kassan: ' + t.slice(0, 2600));
    assert(/\*\*Fördelningen efteråt:\*\* Aktier 65 % \(mål 50–70 %\) · Räntor och kassa 35 % \(mål 30–50 %\) · Guld 0 % \(mål 0–10 %\)\./.test(t) && /\*\*Risken efteråt:\*\* .*\(nu −\d+ %\)/.test(t) && !/över målet|under målet/.test(t), 'efteråt: ' + t.slice(0, 2600));
    assert(r.logged === 'A.ST MINSKA,b SÄLJ,C.ST SÄLJ,NY.ST KÖP, KÖP,SPY KÖP,HITTEPÅ KÖP'.replace(', KÖP', ',null KÖP') && /Orderlista.*Sälj 120 av 300.*1\. Åtgärder/.test(r.shown) && r.needs === 'Sök.', 'logg, vy och behov: ' + [r.logged, r.needs, r.shown.slice(0, 300)].join(' / '));
    assert(/Köpen kostar [\d ]+ kr mer än det finns pengar till/.test(r.over) && /Aktier blir \d+ %, över målet 50–70 % i din profil/.test(r.over) && /Du äger 3 bolag direkt efter affärerna, färre än dina 4/.test(r.over) && r.keep === 'ÖKA', 'kontrollerna: ' + r.keep + r.over.slice(0, 2400));
    // 87 000 kr och 3 000 i sparande: 9 000 till räntefonden. Aktierna 77 000 är 86 % efteråt, räntor och kassa 13 000 är 14 %.
    // 87 000 kr + 20 000 på sparkontot = 107 000. Köpet 21 978 kr + 39 kr i avgift mot 10 000 i kassan och 3 000 i sparande: 9 017 kr från sparkontot.
    assert(JSON.stringify(r.spar.p) === '{"total_value_sek":107000,"cash_sek":10000,"savings_account_sek":20000,"savings_account_pct":18.7,"likv":28}' && r.spar.note && /Totalt värde107 000 kr/.test(r.spar.kpi) && /^20\s000$/.test(r.spar.input), 'sparkontot i underlaget: ' + JSON.stringify([r.spar.p, r.spar.note, r.spar.input, r.spar.kpi.slice(0, 200)]));
    assert(/\*\*Kassan:\*\* 10 000 kr på kontot \+ 20 000 kr på sparkontot \+ månadens sparande 3 000 kr .*= \*\*10 983 kr\*\*, 10,0 % av portföljen, varav 10 983 kr på sparkontot\./.test(r.spar.text) && /Flytta 9 100 kr från sparkontot till ISK före köpen\. Det räknas som en insättning/.test(r.spar.text), 'sparkontot i orderlistan: ' + r.spar.text.slice(0, 2000));
    assert(/\| Kort svensk räntefond \| \*\*KÖP\*\* \| 0 → 10 % \| Välj fond \| 9 000 kr \| 0 kr \|/.test(r.rate) && /\*\*Fördelningen efteråt:\*\* Aktier 86 % \(mål 50–70 %\) · Räntor och kassa 14 % \(mål 30–50 %\)/.test(r.rate), 'räntefonden: ' + r.rate.slice(0, 2400));
    // Paket H. Fondkandidaterna i genomlysningen, utan Avanzas id.
    assert(/\| AMF Räntefond Kort \| \*\*KÖP\*\* \| 0 → 10 % \| Köp andelar \| 9 000 kr \| 0 kr \|/.test(r.fundReview[0]) && !/"id"/.test(r.fundReview[1]) && /"ticker":"4GLD\.DE"/.test(r.fundReview[1]) && r.fundReview[2] && r.fundReview[3] === '{"avanza_savings_account_pct":1.55,"se_tbill_3m_pct":2.2,"riksbank_policy_rate_pct":2}' && r.fundReview[4], 'fondkandidaterna och sparkontot i genomlysningen: ' + JSON.stringify(r.fundReview).slice(0, 1500));
    assert(/Kör ✦ Kör Portföljgenomlysning först/.test(r.noReview[0]) && r.noReview[1] === null && /Inga djupanalyser de senaste 45 dagarna/.test(r.noDeep[0]) && r.noDeep[1] === null, 'slutsteget utan underlag: ' + JSON.stringify([r.noReview, r.noDeep]));
    const fs = r.final, frow = n => fs.rows.find(l => l.includes(n)) || '';
    assert(/slutsteget före handel/.test(fs.sys) && /DIN KLIENT/.test(fs.sys) && /Minsta affär: 4 000 kr/.test(fs.sys) && /first_review är genomlysningen från/.test(fs.user) && /can_buy_now har plattformen räknat fram/.test(fs.user) && /fund_candidates är riktiga fonder/.test(fs.user) && /savings_rates: .*sparkontot ger 70 % av sin ränta/.test(fs.user) && !/savings_account_sek och/.test(fs.user) && /"avanza_savings_account_pct":1\.55/.test(fs.savings), 'slutstegets prompt: ' + fs.user.slice(0, 1500));
    assert(fs.review === 7 && fs.cands === 'DYR.ST:false:kursen är över ingångsnivån:Industri:0 NY.ST:true::Industri:0' && fs.funds === 'AMF Räntefond Kort,Xetra-Gold ETC' && fs.cio === 'source,date,age_days' && fs.title === 'Slutsteg · Min portfölj', 'slutstegets underlag: ' + JSON.stringify(fs).slice(0, 1500));
    assert(/\| Sälj 120 av 300 \| 12 000 kr/.test(frow('(A.ST)')) && /\| \*\*KÖP\*\* \| 0 → 8,1 % \| Köp 22 st \| 7 326 kr/.test(frow('NY.ST')) && /\| Köp andelar \| 5 400 kr \| 0 kr/.test(frow('AMF Räntefond Kort')) && /^\| Xetra-Gold ETC \(4GLD\.DE\) \| \*\*KÖP\*\* \| 0 → 5,4 % \| Köp 4 st \| 4 840 kr \| 24 kr \(Mini\)/.test(frow('4GLD.DE')), 'slutstegets köp: ' + fs.rows.join('\n'));
    assert(/Struken: kursen är över djupanalysens ingångsnivå/.test(frow('DYR.ST')) && /Struken: ingen djupanalys med Köp/.test(frow('HITTEPÅ')) && /Struken: ingen djupanalys med Köp/.test(frow('Hälsovård via screenern')) && !/GML/.test(fs.saved), 'slutstegets strukna: ' + fs.rows.join('\n'));
    assert(/^_Byggde på: .*genomlysningen \d{4}-\d\d-\d\d, 2 djupanalyser, .*_ {2}### Orderlista/.test(fs.saved) && /Guld 5,4 % \(mål 0–10 %\)/.test(fs.saved) && fs.logged === 'A.ST MINSKA aktie,NY.ST KÖP aktie,4GLD.DE KÖP etf' && /Orderlista.*1\. Orderlistan i ord/.test(fs.shown), 'slutstegets text och logg: ' + [fs.logged, fs.saved.slice(0, 2500)].join(' / '));
    assert(!r.none[0] && /Orderlistan gick inte att räkna/.test(r.none[1]) && r.none[2] === null && /i stället för att uppskatta ett värdetapp/.test(r.none[3]) && /Risken gick inte att räkna/.test(r.noCard), 'utan målvikter och historik: ' + JSON.stringify([r.none.slice(0, 3), r.noCard]));
    assert(/\| \*\*MINSKA\*\* \| 34 → 21 % \| Sälj 4 av 10,50 \| 400 kr/.test(r.fund[0]) && !/sparande|i din profil|Fördelningen/.test(r.fund[0]) && !r.fund[1] && r.fund[2], 'AI-fonden: ' + JSON.stringify(r.fund));
    assert(r.dates[0] === '07-03=2 07-06=3 07-07=4 07-08=4' && r.dates[1] === '07-02=1 07-06=2 07-07=3 07-08=4', 'valutakursens datum: ' + r.dates.join(' / '));
    assert(r.deep === 'Oro,false,true', 'djupanalysens marknadsdata: ' + r.deep);
    assert(r.history[0] === '90,9,10,7,5,5000,1500,' && r.history[1] === '90,9,10,5.3,5,6000,2000,', 'djupanalysens historik: ' + r.history.join(' / '));
    assert(r.gap === 'Historiska multiplar gick inte att räkna, eftersom bokslutssiffrorna saknas.,true,false', 'saknad historik: ' + r.gap);
    // Rapporterar i danska kronor, handlas i dollar: 80 och 90 kronor per dollar vid de två boksluten. Augusti: 7 200 miljoner dollar mot
    // 1 000 / 80 = 12,5 miljoner. September: 8 100 mot 11,1.
    assert(r.dkk === '576@0.0125,729@0.0111|652.5||true|true|false', 'historik i annan valuta: ' + r.dkk);
  });

  await check('ett fel hos Yahoo ser inte ut som "inga bolag matchar"', async () => {
    const r = await inPage(async () => {
      const realFetch = window.fetch, realResults = screenerResults;
      try {
        showSection('screener');
        for(let i = 0; i < 150 && screenerLoading; i++) await new Promise(r => setTimeout(r, 200));
        window.fetch = async (u, o) => String(u).includes('/api/screener') ? new Response('{"error":"Yahoo gav ingen crumb (query1 429, query2 429)"}', { status: 503 }) : realFetch(u, o);
        await loadScreener();
        const table = document.getElementById('screener-tbody').textContent;
        const gross = await triageGrossList().then(() => 'gick igenom', e => e.message);
        return { table, gross };
      } finally { window.fetch = realFetch; screenerResults = realResults; }
    });
    assert(/Kunde inte hämta aktier/.test(r.table), 'tabellen: ' + r.table);
    assert(/ingen crumb/.test(r.gross), 'triagens bruttolista: ' + r.gross);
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
    assert(b.rows === 9, `fel antal jobb i schemat: ${b.rows}`);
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
    assert(r.before.count === 12, 'fel antal analyser: ' + r.before.count);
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
    assert(/Sparat bara i den här webbläsaren – motorn kör Sonnet 5\.6\./.test(o.cio) && /Logga in/.test(o.cio), 'varningen saknas: ' + o.cio);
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
      const n = await recordDecisions('deep_analysis', 'test', [{ ticker: 'VOLV-B.ST', name: 'Volvo B', action: 'KÖP', note: 'test' },
                                                         { ticker: 'PAHITTAD-XYZ.ST', action: 'KÖP' }]);
      const dup = await recordDecisions('deep_analysis', 'test igen', [{ ticker: 'VOLV-B.ST', action: 'KÖP' }]);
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
    assert(bolag.includes('VOLV-B.ST') && action === 'KÖP', 'raden saknas i vyn: ' + r.cells.join(' | '));
    assert(/%/.test(m1) && /%/.test(m3) && /^om \d+ d$/.test(m6), `horisonter fel: ${m1} / ${m3} / ${m6}`);
    assert(r.csv.length === 2 && r.csv[0].startsWith('\uFEFFDatum;Källa;Bolag') && /;VOLV-B\.ST;KÖP;\d+,\d\d;/.test(r.csv[1])
      && /;väntar \d{4}-\d\d-\d\d;;;;;;;test$/.test(r.csv[1]), 'CSV-exporten fel: ' + r.csv.join(' / '));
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

  await check('uppföljningen: ingångsnivån, CIO-råden och triagen mot de bortvalda', async () => {
    const r = await evaluate(`
      localStorage.removeItem('ai_decisions'); aiDecisionsLocal = [];
      const realA = aiAnalyses, realDays = cioTrackDays;
      try {
        const s = await fetchChartSeries('VOLV-B.ST', '3mo', '1d'), t0 = Date.now() - 40 * 86400000, p0 = closeOnOrAfter(s, t0);
        aiDecisionsLocal = [{ id: 'e2e-1', source: 'deep_analysis', ticker: 'VOLV-B.ST', name: 'Volvo B', action: 'AVVAKTA', direction: 0, price: p0, currency: 'SEK', benchmark: '^OMX', bench_price: null,
          created_at: new Date(t0).toISOString(), entry_price: Math.round(p0 / 2), horizon_months: 36, title: 't' }];
        saveDecisionsLocal();
        cioTrackDays = async () => [{ date: new Date(t0).toISOString().slice(0, 10), rf: 2, allocation: { equities: 'UNDERVIKT', gold: 'NEUTRAL', usd_hedge: 'JA' } }];
        aiAnalyses = [{ ts: t0, title: 'AI-triage: 1 av 3 bolag (Sverige)', answer: '### AI-triage: 1 av 3 bolag\\nFilter: Sverige\\n\\n1. **Volvo B (VOLV-B.ST)**, Industri – Stark.\\n\\n<gross_list>["VOLV-B.ST","ERIC-B.ST","SAND.ST"]</gross_list>' }];
        trackFilter = 'alla'; trackPeriod = 'current'; showSection('track');
        for(let i = 0; i < 80 && !(document.querySelector('#track-body table') && document.querySelector('#track-cio table')); i++) await new Promise(r => setTimeout(r, 250));
        const t = sel => (document.querySelector(sel) || {}).textContent.replace(/\\s+/g, ' ').trim();
        const action = t('#track-body tbody tr td:nth-child(4)'), cio = t('#track-cio');
        await runTriageTrack();
        return { action, cio, tri: t('#track-triage-body') };
      } finally { cioTrackDays = realDays; aiAnalyses = realA; localStorage.removeItem('ai_decisions'); aiDecisionsLocal = []; }`);
    assert(/^AVVAKTA ?ingång [\d\s\u00a0]+(,\d+)? · nu \+[\d,]+ % över$/.test(r.action), 'ingångsnivån: ' + r.action);
    assert(/CIO-råden per tillgångsslag · 1 dagliga analyser/.test(r.cio) && /Aktier ?världsindex \(ACWI\) i kronor ?undervikt 1 ?(100|0) % \(\d\/1\)/.test(r.cio) && /Säkra dollarn ?dollarn mot kronan ?ja 1/.test(r.cio), 'CIO-råden: ' + r.cio);
    assert(/\d{4}-\d\d-\d\d ?Sverige ?[+−]?[\d,]+ % \(1\) ?[+−]?[\d,]+ % \(2\) ?[+−]?[\d,]+ % ?[+−]?[\d,]+ % ?om \d+ d ?om \d+ d/.test(r.tri), 'triagen mot de bortvalda: ' + r.tri);
  });

  await check('modellportfölj: skapa, köp, sälj och kassa', async () => {
    const r = await evaluate(`
      const realConfirm = window.confirm; window.confirm = () => true;
      const f = await createModelPortfolio('Testportfölj', 100000);
      try {
        await modelBuy(f, 'VOLV-B.ST', 'Volvo B', 20000);
        const h = f.holdings[0] || {}, spent = 100000 - f.cashSek;
        const afterBuy = { spent, shares: h.shares, price: h.buyPrice, fee: spent - h.shares * h.buyPrice, log: f.reevalLog[0].commentary };
        // Avgifter och antal: billigaste courtageklassen, 0,25 % växling i annan valuta, fonder i andelar utan avgift.
        const fees = [modelFee('X.ST', 20000, 'SEK', 1), modelFee('X', 20000, 'USD', 10), modelFee('X.ST', 100, 'SEK', 1), modelFee('X', 100, 'USD', 10), modelFee('0P00001.ST', 20000, 'SEK', 1)];
        const fits = [[20000, 311.2, 'SEK', 1], [10000, 2.5, 'USD', 9.5], [100, 0.05, 'SEK', 1], [300, 99, 'USD', 9.5], [101, 100, 'SEK', 1]].map(([amt, unit, ccy, rate]) => {
          const n = modelSharesFor('X', amt, unit, ccy, rate), cost = k => k * unit + modelFee('X', k * unit, ccy, rate);
          return Number.isInteger(n) && n >= 1 && cost(n) <= amt + 0.01 && cost(n + 1) > amt - 0.01; });
        const tooLittle = await modelBuy(f, 'VOLV-B.ST', 'Volvo B', 5).then(() => 'köptes', e => e.message);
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
        return { afterBuy, fees, fits, tooLittle, units: modelSharesFor('0P00001.ST', 1000, 300, 'SEK', 1), value, rows, inAiList, afterSell, dialog };
      } finally {
        window.confirm = realConfirm; currentModelView = null;
        aiFunds = aiFunds.filter(x => x.id !== f.id); saveAIFundsLocal();
      }`);
    const b = r.afterBuy;
    assert(Number.isInteger(b.shares) && b.shares > 0 && b.spent <= 20000 && b.spent > 20000 - b.price * 1.01, `köpet ska bli så många hela aktier som ryms: ${JSON.stringify(b)}`);
    assert(Math.abs(b.fee - 39) < 0.1 && /avgift 39 kr/.test(b.log), `avgiften drogs fel från kassan: ${JSON.stringify(b)}`); // Small, minst 39 kr
    assert(r.fees.join() === '39,100,1,10.25,0', 'avgifterna: ' + r.fees.join());
    assert(r.fits.every(Boolean) && Math.abs(r.units - 3.3333) < 0.001, 'antalet aktier: ' + JSON.stringify([r.fits, r.units]));
    assert(/räcker inte till en aktie – en kostar \d+ kr/.test(r.tooLittle), 'för litet belopp: ' + r.tooLittle);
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

  await check('AI-triagens underlag, prompt, svarstolkning och sparade text', async () => {
    // Låtsad screener, Yahoo, rapportkalender och modell – inget riktigt anrop görs.
    const r = await inPage(async () => {
      const real = { fetch: window.fetch, from: sb.from, claude: callClaudeStream, key: getApiKey, pick: aiPick, save: saveAnalysis, dec: recordDecisions, usage: recordAiUsage, cio: latestCioDirective,
        local: aiDecisionsLocal, all: aiDecisionsAll, user: currentUser, analyses: aiAnalyses, confirm: window.confirm, sort: screenerSortField };
      const out = {}, asked = [], saved = [], decided = [], quoteCalls = {};
      let answer = '', sent = null, dead = new Set(['TOM.ST']);
      const raw = v => ({ raw: v });
      const company = (industry, sector) => ({ assetProfile: { industry, sector }, price: { currency: 'SEK', regularMarketPrice: raw(10), marketCap: raw(5e9) }, summaryDetail: { trailingPE: raw(11) },
        defaultKeyStatistics: { priceToBook: raw(1.234), enterpriseToEbitda: raw(8), enterpriseValue: raw(6e9) },
        financialData: { returnOnEquity: raw(0.14), freeCashflow: raw(4e8), totalDebt: raw(2e9), totalCash: raw(1e9), ebitda: raw(7.5e8), financialCurrency: 'SEK' } });
      const yahoo = { 'BANK.ST': company('Banks - Regional', 'Financial Services'), 'FORS.ST': company('Insurance - Property & Casualty', 'Financial Services'),
        'MAKL.ST': company('Insurance Brokers', 'Financial Services'), 'VERK.ST': company('Specialty Industrial Machinery', 'Industrials') };
      const quotes = [...Object.keys(yahoo), 'TOM.ST'].map((symbol, i) => ({ symbol, longName: 'Bolag ' + symbol, currency: 'SEK', market: 'se_market', marketCap: (9 - i) * 1e9, trailingPE: 11, regularMarketPrice: 10 }));
      const el = id => document.getElementById(id), cards = () => el('triage-out').textContent.replace(/\s+/g, ' ');
      try {
        showSection('screener');
        await new Promise(r => setTimeout(r, 300));
        for(let i = 0; i < 150 && screenerLoading; i++) await new Promise(r => setTimeout(r, 200));
        window.fetch = async (u, o) => {
          u = String(u);
          if(u.includes('/api/screener?')) { asked.push(new URLSearchParams(u.split('?')[1])); return new Response(JSON.stringify({ finance: { result: [{ quotes, total: 400 }] } })); }
          if(!u.includes('/api/quote?symbol=')) return real.fetch(u, o);
          const t = decodeURIComponent(u.split('symbol=')[1]); quoteCalls[t] = (quoteCalls[t] || 0) + 1;
          if(dead.has(t) || (t === 'VERK.ST' && quoteCalls[t] === 1)) return new Response('{"error":"Yahoo gav ingen crumb"}', { status: 503 });
          return new Response(JSON.stringify({ quoteSummary: { result: [yahoo[t]] } }));
        };
        sb.from = t => { const q = { select: () => q, in: (_, v) => { out.reportTickers = v.length; return q; }, gte: () => q, order: () => Promise.resolve({ error: null, data: t !== 'earnings_calendar' ? []
          : [{ ticker: 'BANK.ST', report_date: '2027-01-28', estimate: true }, { ticker: 'VERK.ST', report_date: '2026-12-17' }, { ticker: 'VERK.ST', report_date: '2027-03-01' }] }) }; return q; };
        currentUser = null; aiDecisionsAll = null;
        aiDecisionsLocal = [{ id: 'x', source: 'deep_analysis', ticker: 'VERK.ST', action: 'AVVAKTA', direction: 0, created_at: '2026-11-20T10:00:00Z', title: 't' }];
        latestCioDirective = async () => ({ source: 'motorns dagliga CIO-analys', date: '2026-12-08', age_days: 0, conclusions: '# 1. Regim' });
        getApiKey = () => 'sk-test'; recordAiUsage = () => {};
        aiPick = async () => ({ model: 'claude-sonnet-5', effort: 'high', request: n => ({ model: 'claude-sonnet-5', max_tokens: n }) });
        saveAnalysis = a => { saved.push(a); }; recordDecisions = (s, t, list) => { decided.push(list.length); };
        callClaudeStream = async b => { sent = { system: b.system, user: b.messages[0].content, status: cards() }; return { text: answer, usage: { input_tokens: 1000, output_tokens: 10 } }; };
        window.confirm = m => { out.confirm = m; return false; };

        // Filtren från en genomlysning, tabellen sorterad på något annat än börsvärde.
        screenerPanelHtml('<screener_config>{"sets":[{"name":"Svensk finans","sectors":[],"regions":["Sverige"]}]}</screener_config>', 'e2e', { title: 'Portföljgenomlysning · X', ts: new Date(2026, 11, 8, 10, 12).getTime() });
        screenerOrigin = { key: 'e2e', i: 0, filters: screenerFilterKey() };
        screenerSortField = 'dayvolume';
        el('triage-count').value = '3';
        answer = '<triage_result>{"top_picks":[{"ticker":"bank.st","name":"Banken (A) AB","sector":"Finans","justification":"Billig\\nmot ROE."},{"ticker":"HITTEPA"}],"note":"Bara en\\nhöll."}</triage_result>';
        await runTriage();
        out.sort = asked.map(q => q.get('sortField') + ' ' + q.get('sortType')).join(); out.retries = JSON.stringify(quoteCalls);
        out.system = sent.system; out.status = sent.status;
        out.user = sent.user.split('<underlag>')[0];
        const data = JSON.parse(sent.user.split('<underlag>')[1].split('</underlag>')[0]);
        out.gross = Object.fromEntries(data.gross_list.map(g => [g.ticker, g])); out.cio = data.cio_directive.date;
        out.cards = cards(); out.saved = saved[0]; out.memo = formatMemo(saved[0].answer); out.decided = decided.splice(0).join(); out.btn = el('triage-btn').textContent;

        // Inget bolag håller måttet: ett giltigt svar som visas, sparas och går att ta fram igen.
        answer = '<triage_result>{"top_picks":[],"note":"Allt är för dyrt."}</triage_result>';
        await runTriage();
        out.none = { cards: cards(), title: saved[1].title, decided: decided.splice(0).join(), only: !!el('triage-only-btn'), btn: el('triage-btn').disabled };
        aiAnalyses = [saved[1]]; closeTriage(); await showLastTriage();
        out.noneRestored = { cards: cards(), only: triageOnly };
        aiAnalyses = [saved[0]]; await showLastTriage(); out.restored = cards();
        closeTriage();

        // Fler än en tredjedel utan nyckeltal: frågan ställs, och Avbryt gör inget AI-anrop.
        dead = new Set(['TOM.ST', 'BANK.ST']); sent = null; out.confirm = '';
        await runTriage(); out.poor = { confirm: out.confirm, cards: cards(), sent: !!sent, btn: el('triage-btn').disabled };

        // "Visa senaste triagen" mitt i en körning tar över rutan, men knappen får inte låsa sig.
        dead = new Set(); answer = '<triage_result>{"top_picks":[{"ticker":"VERK.ST","justification":"x"}]}</triage_result>';
        const run = runTriage(); triageRunId++; await run;
        out.takenOver = [el('triage-btn').disabled, saved.length].join();
        out.parsed = ['<triage_result>{"top_picks":[{"ticker":"A"}]}</triage_result>', '<triage_result>{"top_picks":"A"}</triage_result>', '<triage_result>{', ''].map(t => JSON.stringify(parseTriageResult(t))).join(' ');
        return out;
      } finally {
        window.fetch = real.fetch; sb.from = real.from; callClaudeStream = real.claude; getApiKey = real.key; aiPick = real.pick; saveAnalysis = real.save; recordDecisions = real.dec; recordAiUsage = real.usage;
        latestCioDirective = real.cio; aiDecisionsLocal = real.local; aiDecisionsAll = real.all; currentUser = real.user; aiAnalyses = real.analyses; window.confirm = real.confirm;
        screenerSortField = real.sort; screenerOrigin = null; closeTriage();
      }
    });
    assert(/HÖGST 3 bolag/.test(r.system) && /Rangordna dem/.test(r.system) && !/EXAKT|grundkrav|\$\{/.test(r.system), 'systemprompten: ' + r.system);
    assert(r.sort === 'intradaymarketcap DESC' && r.retries === '{"BANK.ST":1,"FORS.ST":1,"MAKL.ST":1,"VERK.ST":2,"TOM.ST":2}' && r.reportTickers === 5, 'hämtningen: ' + [r.sort, r.retries, r.reportTickers].join(' / '));
    assert(/Filter i aktiescreenern: Sverige · alla sektorer\. Inga nyckeltalsfilter är satta/.test(r.user) && /Filtren kommer från Portföljgenomlysning · X 8 dec\.? 10:12, uppsättningen Svensk finans\./.test(r.user)
      && /Ungefär 400 bolag matchar\. Listan är de 5 med störst börsvärde\. Ordningen/.test(r.user) && /Nyckeltalen saknas för 1 av bolagen/.test(r.user), 'så togs listan fram: ' + r.user);
    const g = r.gross, money = t => [g[t].ev_ebitda, g[t].fcf_mn, g[t].fcf_yield_pct, g[t].net_debt_to_ebitda, g[t].price_to_book].join('|');
    assert(money('BANK.ST') === '||||1.23' && money('FORS.ST') === '||||1.23' && money('MAKL.ST') === '8|400|8|1.33|1.23' && money('VERK.ST') === '8|400|8|1.33|', 'bank och försäkring: ' + ['BANK.ST', 'FORS.ST', 'MAKL.ST', 'VERK.ST'].map(money).join('  '));
    assert(g['BANK.ST'].next_report === '2027-01-28 (preliminärt)' && g['VERK.ST'].next_report === '2026-12-17' && g['FORS.ST'].next_report === null, 'rapportdatum: ' + JSON.stringify(g));
    assert(JSON.stringify(g['VERK.ST'].previous_deep_analysis) === '{"date":"2026-11-20","action":"AVVAKTA"}' && !g['BANK.ST'].previous_deep_analysis, 'tidigare djupanalys: ' + JSON.stringify(g['VERK.ST']));
    assert(g['TOM.ST'].fundamentals_missing === true && !g['BANK.ST'].fundamentals_missing && r.cio === '2026-12-08', 'luckor: ' + JSON.stringify(g['TOM.ST']));
    assert(/högst 3 av 5 bolag \(de största av ≈400 som matchar\) mot CIO-direktivet.*Nyckeltalen saknas för 1 av 5 bolag/.test(r.status), 'statusraden: ' + r.status);
    assert(/1 av 5 bolag/.test(r.cards) && /AI:ns kommentar: Bara en höll\. 1 av AI:ns val fanns inte i bruttolistan/.test(r.cards) && /P\/B 1,2/.test(r.cards) && /Rapport 28 jan\.? \(prel\.\)/.test(r.cards) && !/EV\/EBITDA/.test(r.cards), 'korten: ' + r.cards);
    assert(r.decided === '1' && r.btn === '↻ Kör ny AI-triage' && /\n\n<gross_list>\["BANK\.ST","FORS\.ST","MAKL\.ST","VERK\.ST","TOM\.ST"\]<\/gross_list>$/.test(r.saved.answer), 'sparad text: ' + r.saved.answer);
    assert(!/gross_list|TOM\.ST/.test(r.memo) && /Filtren kom från Portföljgenomlysning · X/.test(r.memo), 'bruttolistan syns i texten: ' + r.memo);
    const n = r.none;
    assert(/Inget bolag i bruttolistan höll måttet enligt AI:n\. AI:ns kommentar: Allt är för dyrt\./.test(n.cards) && n.title.startsWith('AI-triage: 0 av 5 bolag') && n.decided === '0' && !n.only && !n.btn, 'inget val: ' + JSON.stringify(n));
    assert(/0 av 5 bolag · körd.*CIO-direktiv: motorns dagliga CIO-analys \(2026-12-08\).*Allt är för dyrt/.test(r.noneRestored.cards) && !r.noneRestored.only, 'inget val, hämtat igen: ' + JSON.stringify(r.noneRestored));
    assert(/1 av 5 bolag · körd.*Bara en höll\..*Filtren kom från.*1\. Banken \(A\) AB.*Rapport 28 jan.*Billig mot ROE\./.test(r.restored), 'hämtad igen: ' + r.restored);
    assert(/^Nyckeltalen saknas för 2 av 5 bolag/.test(r.poor.confirm) && /Avbrutet, inget AI-anrop gjordes/.test(r.poor.cards) && !r.poor.sent && !r.poor.btn, 'många luckor: ' + JSON.stringify(r.poor));
    assert(r.takenOver === 'false,3', 'knappen låste sig när rutan togs över: ' + r.takenOver);
    assert(r.parsed === '{"picks":[{"ticker":"A"}],"note":""} null null null', 'svarstolkningen: ' + r.parsed);
  });
} finally {
  try { ws.close(); } catch (e) {}
  chrome.kill();
  server.close();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch (e) {}
}

if (failed) { console.error(`  ✖ ${failed} webbläsartest fallerade`); process.exit(1); }
