// Skriver signaler till Supabase via PostgREST (ingen npm-dependency behövs).
// Använder service-nyckeln → kringgår RLS. Upsert på unika constraint:en
// (source, external_id, ticker) ger idempotens. Se supabase-signals.sql.

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Hur många rader per POST. Ett dygns skörd skrevs tidigare som EN batch – då
// sänkte en enda trasig rad hela dagen (Postgres avvisar hela statementet).
const SIGNALS_CHUNK = 200;

// Skriv rader till signals. Upsert (merge-duplicates) så en omkörning inte
// dubblerar. Kastar bara om miljön saknas – batchfel rapporteras i stället i
// returvärdet { written, failed, firstError } så anroparen kan fortsätta med
// resten av dygnets jobb och ändå fallera körningen till sist.
async function upsertSignals(rows) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  if (!rows.length) return { written: 0, failed: 0, firstError: null };

  // Sista skyddet mot dubbletter i samma batch (se normalizeTickers i schema.js):
  // Postgres ON CONFLICT kan inte röra samma rad två gånger (21000) och avvisar
  // då hela skrivningen. Sist skrivna raden vinner.
  const byKey = new Map();
  for (const r of rows) byKey.set(`${r.source}\0${r.external_id}\0${r.ticker || ''}`, r);
  const unique = [...byKey.values()];
  // PostgREST kräver samma fält på alla rader i en batch (PGRST102 "All object keys
  // must match"). Ett fält som är undefined försvinner i JSON.stringify – 2026-11-30 sänkte
  // en enda sådan rad alla 110 signaler. Fyll därför saknade fält med null.
  const keys = [...new Set(unique.flatMap((r) => Object.keys(r)))];
  for (const r of unique) for (const k of keys) if (r[k] === undefined) r[k] = null;

  const url =
    `${SUPABASE_URL}/rest/v1/signals?on_conflict=source,external_id,ticker`;
  let written = 0;
  let failed = 0;
  let firstError = null;

  for (let i = 0; i < unique.length; i += SIGNALS_CHUNK) {
    const chunk = unique.slice(i, i + SIGNALS_CHUNK);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
          'Content-Type': 'application/json',
          // merge-duplicates = upsert; minimal = returnera inget (snabbare).
          Prefer: 'resolution=merge-duplicates,return=minimal'
        },
        body: JSON.stringify(chunk)
      });
      if (res.ok) {
        written += chunk.length;
        continue;
      }
      failed += chunk.length;
      firstError = firstError || `${res.status}: ${(await res.text()).slice(0, 400)}`;
    } catch (err) {
      failed += chunk.length;
      firstError = firstError || err.message;
    }
  }
  return { written, failed, firstError };
}

// Hämtar redan lagrade external_id:n för en källa (senaste raderna) så motorn
// kan hoppa över dokument som redan analyserats – sparar AI-kostnad vid omkörning.
async function recentExternalIds(source, limit = 1000) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const url =
    `${SUPABASE_URL}/rest/v1/signals?select=external_id&source=eq.` +
    `${encodeURIComponent(source)}&order=created_at.desc&limit=${limit}`;
  const res = await fetch(url, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Supabase-läsning misslyckades (${res.status}): ${detail}`);
  }
  const rows = await res.json();
  return new Set(rows.map((r) => r.external_id));
}

// Skriver dagens riskbarometer-analys (en rad per dag, upsert på date).
async function upsertRiskAnalysis(row) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/risk_analysis?on_conflict=date`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal'
    },
    body: JSON.stringify(row)
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Supabase-skrivning (risk_analysis) misslyckades (${res.status}): ${detail}`);
  }
}

// Läser de senaste signalerna (för att grunda megatrend-analysen i färska nyheter).
async function recentSignals({ days = 5, limit = 400 } = {}) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const since = new Date(Date.now() - days * 86400 * 1000).toISOString();
  const url =
    `${SUPABASE_URL}/rest/v1/signals?select=summary,ticker,sector,impact_score,source,sentiment,published_at` +
    `&published_at=gte.${encodeURIComponent(since)}&order=impact_score.desc&limit=${limit}`;
  const res = await fetch(url, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
  });
  if (!res.ok) throw new Error(`Supabase-läsning (signals) misslyckades (${res.status}): ${await res.text()}`);
  return res.json();
}

// Skriver en megatrend-analys (en rad per dag och tema, upsert).
async function upsertMegatrend(row) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/megatrends?on_conflict=date,theme`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal'
    },
    body: JSON.stringify(row)
  });
  if (!res.ok) throw new Error(`Supabase-skrivning (megatrends) misslyckades (${res.status}): ${await res.text()}`);
}

// Läser teman (valfritt filtrerat på status).
async function getThemes(status) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const filter = status ? `&status=eq.${encodeURIComponent(status)}` : '';
  const res = await fetch(`${SUPABASE_URL}/rest/v1/themes?select=id,name,keywords,status,origin${filter}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
  });
  if (!res.ok) throw new Error(`Supabase-läsning (themes) misslyckades (${res.status}): ${await res.text()}`);
  return res.json();
}

// Lägger till nya teman (t.ex. AI-förslag). Hoppar över id:n som redan finns.
async function insertThemes(rows) {
  if (!rows.length) return 0;
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/themes?on_conflict=id`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=ignore-duplicates,return=minimal'
    },
    body: JSON.stringify(rows)
  });
  if (!res.ok) throw new Error(`Supabase-skrivning (themes) misslyckades (${res.status}): ${await res.text()}`);
  return rows.length;
}

// Läser alla AI-fonder (service-nyckel kringgår RLS) för schemalagd omvärdering.
async function getAIFunds() {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/ai_funds?select=id,data`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
  });
  if (!res.ok) throw new Error(`Supabase-läsning (ai_funds) misslyckades (${res.status}): ${await res.text()}`);
  return res.json();
}

// Uppdaterar en AI-fonds data-blob efter omvärdering.
async function updateAIFundData(id, data) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/ai_funds?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body: JSON.stringify({ data })
  });
  if (!res.ok) throw new Error(`Supabase-skrivning (ai_funds) misslyckades (${res.status}): ${await res.text()}`);
}

// Rapportkalendern: en rad per (ticker, rapportdatum). Upsert på den sammansatta
// nyckeln – nästa datum läggs till som ny rad, passerade rader lämnas orörda.
async function upsertEarnings(rows) {
  if (!rows.length) return 0;
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/earnings_calendar?on_conflict=ticker,report_date`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal'
    },
    body: JSON.stringify(rows)
  });
  if (!res.ok) {
    const detail = await res.text();
    // 42P10: on_conflict-målet (ticker,report_date) saknar unik constraint = tabellen
    // ligger kvar på den gamla nyckeln. Ge ett handlingsbart meddelande.
    if (res.status === 400 && /42P10|no unique or exclusion constraint/i.test(detail)) {
      throw new Error(
        'earnings_calendar ligger kvar på den gamla nyckeln (ticker) – passerade rapporter ' +
        'skulle skrivas över. Kör om supabase-earnings.sql (migrerar till ticker+report_date).'
      );
    }
    throw new Error(`Supabase-skrivning (earnings_calendar) misslyckades (${res.status}): ${detail}`);
  }
  return rows.length;
}

// Finns tabellen? Ett lätt GET som skiljer "saknas" (relation finns inte) från allt
// annat. Används för ett tydligt felmeddelande innan skrivning.
async function earningsTableExists() {
  if (!SUPABASE_URL || !SERVICE_KEY) return false;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/earnings_calendar?select=ticker&limit=1`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
  });
  if (res.ok) return true;
  const detail = await res.text();
  if (res.status === 404 || /PGRST205|could not find the table|does not exist/i.test(detail)) return false;
  // Andra fel (t.ex. nätverk/behörighet) ska inte tolkas som "saknas" – låt skrivningen
  // rapportera dem i stället.
  return true;
}

// Två sorters bortrensning:
//  1) Passerade rapporter äldre än `pastCutoffDate` (håller "senaste veckan/månaden"
//     men slänger gammalt). Tickers som slutar på `keepPastSuffix` behålls för gott.
//  2) FRAMTIDA rader som inte skrivits om sedan `staleBeforeIso` = bolag som fallit ur
//     universumet (passerade rader rör vi inte här – deras updated_at fryser med flit).
async function pruneEarnings({ pastCutoffDate, staleBeforeIso, keepPastSuffix }) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const del = async (query) => {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/earnings_calendar?${query}`, {
      method: 'DELETE', headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Prefer: 'return=minimal' }
    });
    if (!res.ok) throw new Error(`Supabase-rensning (earnings_calendar) misslyckades (${res.status}): ${await res.text()}`);
  };
  if (pastCutoffDate) {
    const keep = keepPastSuffix ? `&ticker=not.like.${encodeURIComponent('*' + keepPastSuffix)}` : '';
    await del(`report_date=lt.${encodeURIComponent(pastCutoffDate)}${keep}`);
  }
  if (staleBeforeIso) await del(`report_date=gte.${encodeURIComponent(new Date().toISOString().slice(0, 10))}&updated_at=lt.${encodeURIComponent(staleBeforeIso)}`);
  return true;
}

// ── Rapportradarn (supabase-report-radar.sql) ───────────────────────────────

// Läser alla rader som matchar frågan. Supabase ger högst 1 000 rader per svar, så svaret hämtas
// sidvis. `query` måste ha en entydig sortering (order), annars kan rader hoppas över mellan sidorna.
async function readAll(table, query) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const PAGE = 1000;
  const out = [];
  for (;;) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}&limit=${PAGE}&offset=${out.length}`, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
    });
    if (!res.ok) throw new Error(`Supabase-läsning (${table}) misslyckades (${res.status}): ${await res.text()}`);
    const rows = await res.json();
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

async function radarTableExists() {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/report_radar?select=ticker&limit=1`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
  });
  if (res.ok) return true;
  const detail = await res.text();
  if (res.status === 404 || /PGRST205|42P01/.test(detail)) return false;
  throw new Error(`Supabase-läsning (report_radar) misslyckades (${res.status}): ${detail}`);
}

// Rapportkalendern för tickers med ändelsen `suffix`, från–till (ISO-datum, båda med).
const readCalendar = ({ from, to, suffix }) => readAll('earnings_calendar',
  'select=ticker,name,report_date,estimate,market_cap,updated_at' +
  `&ticker=like.${encodeURIComponent('*' + suffix)}&report_date=gte.${from}&report_date=lte.${to}&order=report_date,ticker`);

// Radarns rader för rapporter från–till – bara det som låsningen behöver.
const readRadarRows = ({ from, to }) => readAll('report_radar',
  `select=ticker,as_of,report_date,locked_at&report_date=gte.${from}&report_date=lte.${to}&order=ticker,as_of`);

async function upsertRadarRows(rows) {
  for (let i = 0; i < rows.length; i += 200) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/report_radar?on_conflict=ticker,as_of`, {
      method: 'POST',
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify(rows.slice(i, i + 200))
    });
    if (!res.ok) throw new Error(`Supabase-skrivning (report_radar) misslyckades (${res.status}): ${await res.text()}`);
  }
  return rows.length;
}

// Låser raderna för en grupp bolag med samma poängdag och rapportdag. Därefter släpper databasen bara
// igenom ändringar av utfallet (triggern report_radar_guard).
async function lockRadarRows({ as_of, report_date, tickers }, at) {
  const list = tickers.map((t) => `"${t}"`).join(',');
  const res = await fetch(`${SUPABASE_URL}/rest/v1/report_radar?as_of=eq.${as_of}&report_date=eq.${report_date}` +
    `&locked_at=is.null&ticker=in.${encodeURIComponent(`(${list})`)}`, {
    method: 'PATCH',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body: JSON.stringify({ locked_at: at })
  });
  if (!res.ok) throw new Error(`Supabase-skrivning (report_radar, låsning) misslyckades (${res.status}): ${await res.text()}`);
}

// Låsta rader för rapporter från–till där något av utfallet saknas.
const readRadarOutcomes = ({ from, to }) => readAll('report_radar',
  'select=ticker,as_of,report_date,ret_day,ret_20d,ret_60d&locked_at=not.is.null&or=(ret_day.is.null,ret_20d.is.null,ret_60d.is.null)' +
  `&report_date=gte.${from}&report_date=lte.${to}&order=ticker,as_of`);

// Fyller i utfallet (ret_*) på en låst rad.
async function setRadarOutcome({ ticker, as_of }, values) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/report_radar?ticker=eq.${encodeURIComponent(ticker)}&as_of=eq.${as_of}&locked_at=not.is.null`, {
    method: 'PATCH',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body: JSON.stringify(values)
  });
  if (!res.ok) throw new Error(`Supabase-skrivning (report_radar, utfall) misslyckades (${res.status}): ${await res.text()}`);
}

// AI-kostnadslogg: en rad per AI-anrop från motorn (user_id = null). Servicerollen
// kringgår RLS. Se supabase-ai-usage.sql.
async function recordAiUsage(row) {
  if (!SUPABASE_URL || !SERVICE_KEY) return;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/ai_usage`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body: JSON.stringify({ user_id: null, ...row })
  });
  if (!res.ok) throw new Error(`ai_usage (${res.status}): ${await res.text()}`);
}

// Skriver dagens CIO-analys (en rad per dag, upsert). Se supabase-cio-analysis.sql.
async function upsertCioAnalysis(row) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/cio_analysis?on_conflict=date`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal'
    },
    body: JSON.stringify(row)
  });
  if (!res.ok) throw new Error(`Supabase-skrivning (cio_analysis) misslyckades (${res.status}): ${await res.text()}`);
}

// Råden och marknadsnivåerna ur de senaste CIO-analyserna, nyast först: [{ date, allocation, readings }].
// Båda är null för analyser från före 2026-12-09.
async function recentCioAllocations(limit = 10) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/cio_analysis?select=date,allocation:snapshot->allocation,readings:snapshot->readings&order=date.desc&limit=${limit}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
  });
  if (!res.ok) throw new Error(`Supabase-läsning (cio_analysis) misslyckades (${res.status}): ${await res.text()}`);
  return res.json();
}

// Senaste dagens megatrendanalyser (en rad per tema).
async function latestMegatrends() {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/megatrends?select=date,name,analysis&order=date.desc&limit=30`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
  });
  if (!res.ok) throw new Error(`Supabase-läsning (megatrends) misslyckades (${res.status}): ${await res.text()}`);
  const rows = await res.json();
  return rows.length ? rows.filter(r => r.date === rows[0].date) : [];
}

// Motorns schema (paus + intervall per jobb), ställs in i appen. null = tabellen finns inte
// ännu (supabase-engine-settings.sql ej körd) – då gäller standardvärdena.
async function getEngineSettings() {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error('Saknar SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY i miljön');
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/engine_settings?select=*`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
  });
  if (!res.ok) {
    const detail = await res.text();
    if (res.status === 404 || /PGRST205|42P01/.test(detail)) return null;
    throw new Error(`Supabase-läsning (engine_settings) misslyckades (${res.status}): ${detail}`);
  }
  return res.json();
}

// Noterar att ett jobb körts klart (styr när det är dags nästa gång). Raderna finns redan –
// SQL-filen lägger in en per jobb – så ingen insert behövs.
async function markEngineRun(id, at = new Date().toISOString()) {
  if (!SUPABASE_URL || !SERVICE_KEY) return;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/engine_settings?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body: JSON.stringify({ last_run_at: at })
  });
  if (!res.ok) throw new Error(`engine_settings (${res.status}): ${await res.text()}`);
}

// Senaste AI-anropet för en kontext – reserv för "senast körd" innan motorn sparat egna tider.
async function lastAiUsageAt(context) {
  if (!SUPABASE_URL || !SERVICE_KEY) return null;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/ai_usage?select=created_at&context=eq.${encodeURIComponent(context)}&order=created_at.desc&limit=1`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }
  });
  if (!res.ok) throw new Error(`Supabase-läsning (ai_usage) misslyckades (${res.status}): ${await res.text()}`);
  const rows = await res.json();
  return rows.length ? rows[0].created_at : null;
}

module.exports = {
  upsertSignals, recentExternalIds, upsertRiskAnalysis, recentSignals, upsertMegatrend,
  upsertCioAnalysis, recentCioAllocations, latestMegatrends, getEngineSettings, markEngineRun, lastAiUsageAt,
  getThemes, insertThemes, getAIFunds, updateAIFundData, upsertEarnings, pruneEarnings,
  earningsTableExists, radarTableExists, readCalendar, readRadarRows, upsertRadarRows, lockRadarRows, readRadarOutcomes, setRadarOutcome, recordAiUsage
};
