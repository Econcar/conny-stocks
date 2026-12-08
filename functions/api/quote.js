// Proxy mot Yahoos quoteSummary (Cloudflare Pages Function) – fundamenta för
// VALFRI ticker (P/E, börsvärde, direktavkastning, sektor, bolagsbeskrivning).
// Kräver cookie + crumb, precis som screenern – se ../lib/yahoo-auth.js.
import { yahooFetch } from '../lib/yahoo-auth.js';

export async function onRequest(context) {
  const symbol = new URL(context.request.url).searchParams.get('symbol');
  if (!symbol || !/^[A-Za-z0-9.^=\-]{1,25}$/.test(symbol)) {
    return json({ error: 'Ogiltig symbol' }, 400);
  }
  // insiderTransactions/netSharePurchaseActivity = insynshandel (SEC Form 4, dvs.
  // bara US-noterade bolag). Svenska bolag hämtas i stället från /api/insider-se.
  // topHoldings = aktie- och räntedel, sektorer och största innehav. Finns bara för fonder och ETF:er.
  const modules = 'price,summaryDetail,assetProfile,defaultKeyStatistics,financialData,' +
    'recommendationTrend,insiderTransactions,netSharePurchaseActivity,topHoldings';

  try {
    const { res, via } = await yahooFetch(
      `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=${modules}`);
    return new Response(await res.text(), {
      status: res.status,
      // Bara riktiga svar får mellanlagras: ett tillfälligt fel ska gå att försöka om direkt.
      headers: { 'Content-Type': 'application/json', 'Cache-Control': res.ok ? 'public, max-age=300' : 'no-store', 'X-Yahoo-Auth': via }
    });
  } catch (err) {
    return json({ error: err.message }, 503);
  }
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
