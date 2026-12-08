// Daglig CIO-analys: taktisk tillgångsallokering (regim, räntor, riskaptit,
// geopolitik, sektorer, svart svan). Samma systemprompt och underlag som knappen
// på Översikt – båda hämtar från ../../shared/cio.js. Marknadsdatan tas via
// appens egna /api-proxys (samma siffror som i appen, och FRED-nyckeln ligger
// redan i Cloudflare). Sparas i cio_analysis, en rad per dag – men bara om den är hel: resten av
// AI-flödet följer den senaste analysen, så då är gårdagens hela bättre än dagens halva.
// Råden i fast form (<allocation>) och några marknadsnivåer sparas i snapshot och skickas med till nästa
// dags analys, som måste säga vad som har ändrats.

const { CIO_MODEL, CIO_SYSTEM_PROMPT, cioGatherMarketData, buildCioContext, cioUserMessage, cioFault, cioAllocation, cioChanges,
  cioReadings, cioWithoutBlock } = require('../../shared/cio');
const { AI_LONG_OUTPUT } = require('../../shared/ai-models');
const { synthesize } = require('./anthropic');
const { upsertCioAnalysis, recentCioAllocations, latestMegatrends, recentSignals } = require('./store');

const APP_URL = (process.env.ENGINE_APP_URL || 'https://conny-stocks.pages.dev').replace(/\/$/, '');

async function runCioAnalysis() {
  const [market, megatrends, signals, history] = await Promise.all([
    cioGatherMarketData({ base: APP_URL }),
    latestMegatrends().catch(err => { console.error(`  CIO: megatrender kunde inte läsas: ${err.message}`); return []; }),
    recentSignals({ days: 5, limit: 400 }).catch(err => { console.error(`  CIO: nyheter kunde inte läsas: ${err.message}`); return []; }),
    recentCioAllocations().catch(err => { console.error(`  CIO: förra analysen kunde inte läsas: ${err.message}`); return []; })
  ]);
  if (!Object.keys(market.spark).length) throw new Error(`ingen marknadsdata från ${APP_URL}/api/yahoo`);

  // Förra analysen är från en tidigare dag: körs dagens om ska den jämföras med gårdagens, inte med sig själv.
  const today = new Date().toISOString().slice(0, 10);
  const previous = history.find(h => h.allocation && h.date < today) || null;
  const ctx = buildCioContext({ ...market, megatrends, headlines: signals, previous });
  if (ctx.missing_data.length) console.error(`  CIO: underlaget saknar ${ctx.missing_data.join(', ')}`);
  // Samma utrymme som knappen i appen: modell och tankenivå väljs där (AI-kostnader → Modeller per
  // analys), och max_tokens ska räcka till både tänkandet och promemorian på alla nivåer.
  const { text, model, stop_reason } = await synthesize(cioUserMessage(ctx), {
    model: process.env.ENGINE_CIO_MODEL || CIO_MODEL, system: CIO_SYSTEM_PROMPT, maxTokens: AI_LONG_OUTPUT, effort: 'medium', context: 'engine-cio'
  });
  const fault = cioFault(text, stop_reason);
  if (fault) throw new Error(`${fault} – dagens analys sparas inte, den förra ligger kvar`);
  const allocation = cioAllocation(text);
  if (!allocation) console.error('  CIO: råden i fast form (<allocation>) saknas eller går inte att läsa. Analysen sparas, men i morgon jämförs med en äldre.');
  await upsertCioAnalysis({ date: ctx.as_of, analysis: cioWithoutBlock(text), snapshot: { ...ctx, allocation, readings: cioReadings(ctx) }, model });
  return { date: ctx.as_of, model, symbols: Object.keys(market.spark).length, headlines: ctx.headlines.length, previous,
    changes: previous && allocation ? cioChanges(previous.allocation, allocation) : null };
}

module.exports = { runCioAnalysis };
