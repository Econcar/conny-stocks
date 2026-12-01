// Gemensamt dokumentformat (input till analys) och output-schema (från AI).
// Se docs/signal-pipeline-spec.md §5–6. Källoberoende: alla adaptrar
// normaliserar till samma dokument, analyssteget ställer samma fråga.

// Ett normaliserat dokument som en adapter producerar.
// {
//   source:       "sec_edgar",              // adapterns id
//   type:         "filing_8k",              // signaltyp
//   external_id:  "0001...",                // för dedup (unikt inom källan)
//   url:          "https://...",
//   published_at: "2026-07-08T12:00:00Z",   // ISO 8601
//   title:        "…",
//   text:         "…",                       // råtext att analysera
//   hint_tickers: ["AAPL"]                   // valfritt, om källan redan vet
// }

// Fälten AI:n ska fylla i. Används som verktygs-schema (tvingad tool_use)
// så vi garanterat får parsbar JSON tillbaka.
const ANALYSIS_TOOL = {
  name: 'record_analysis',
  description:
    'Registrera analysen av dokumentet. Bedöm kurspåverkan för berörda börsbolag.',
  input_schema: {
    type: 'object',
    properties: {
      sentiment: {
        type: 'string',
        enum: ['positiv', 'neutral', 'negativ'],
        description: 'Övergripande ton för kurspåverkan.'
      },
      impact_score: {
        type: 'number',
        description: 'Uppskattad kurspåverkan, 0 (ingen) till 1 (mycket stor).'
      },
      tickers: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Berörda börstickers (t.ex. "AAPL", "VOLV-B.ST"). Tom lista om enbart makro/marknadsbred.'
      },
      sectors: {
        type: 'array',
        items: { type: 'string' },
        description: 'Berörda sektorer (t.ex. "Teknik", "Fordon").'
      },
      summary: {
        type: 'string',
        description: 'Kort svensk sammanfattning (1–2 meningar) av vad som hänt och varför det spelar roll.'
      },
      confidence: {
        type: 'number',
        description: 'Hur säker bedömningen är, 0 till 1.'
      }
    },
    required: ['sentiment', 'impact_score', 'tickers', 'sectors', 'summary', 'confidence']
  }
};

// Djupanalys-verktyget (Fas 2): samma fält som triage + en fördjupad rationale.
// Körs bara på materiellt flaggade dokument med en starkare modell.
const DEEP_ANALYSIS_TOOL = {
  name: 'record_deep_analysis',
  description:
    'Registrera en fördjupad analys av en materiell nyhet/händelse. Väg in ' +
    'mekanism, tidshorisont och osäkerheter innan du bedömer kurspåverkan.',
  input_schema: {
    type: 'object',
    properties: {
      ...ANALYSIS_TOOL.input_schema.properties,
      analysis: {
        type: 'string',
        description:
          'Fördjupad svensk analys (2–4 meningar): varför nyheten påverkar kursen, ' +
          'genom vilken mekanism, ungefärlig tidshorisont och viktigaste osäkerheterna.'
      }
    },
    required: [...ANALYSIS_TOOL.input_schema.required, 'analysis']
  }
};

// Validera/normalisera ett adapter-dokument innan analys. Kastar vid trasig input.
function validateDocument(doc) {
  for (const field of ['source', 'type', 'external_id']) {
    if (!doc[field] || typeof doc[field] !== 'string') {
      throw new Error(`Dokument saknar obligatoriskt fält: ${field}`);
    }
  }
  if (!doc.text && !doc.title) {
    throw new Error(`Dokument ${doc.source}/${doc.external_id} saknar både text och title`);
  }
  return {
    source: doc.source,
    type: doc.type,
    external_id: String(doc.external_id),
    url: doc.url || null,
    published_at: doc.published_at || null,
    title: doc.title || '',
    text: doc.text || doc.title || '',
    hint_tickers: Array.isArray(doc.hint_tickers) ? doc.hint_tickers : []
  };
}

// Expandera ett analyserat dokument till rader för signals-tabellen –
// en rad per berörd ticker (eller en marknadsbred rad om inga tickers).
// `model` = modellen som producerade analysen. analysis.analysis (rationale)
// finns bara från djupanalysen.
function toSignalRows(doc, analysis, model) {
  const base = {
    source: doc.source,
    type: doc.type,
    external_id: doc.external_id,
    url: doc.url,
    published_at: doc.published_at,
    sentiment: analysis.sentiment ?? null,
    impact_score: clamp01(analysis.impact_score),
    summary: analysis.summary ?? null,
    confidence: clamp01(analysis.confidence),
    analysis: analysis.analysis || null,
    model: model || null
  };
  const sector = (analysis.sectors && analysis.sectors[0]) || null;
  return normalizeTickers(analysis.tickers).map((ticker) => ({ ...base, ticker, sector }));
}

// Trimmar, versaliserar och tar bort dubbletter ur AI:ns ticker-lista.
// Modellen svarar ibland med samma bolag två gånger ("NVDA", " nvda") – två rader
// med samma (source, external_id, ticker) i samma batch får Postgres upsert att
// fallera på HELA skrivningen (21000: ON CONFLICT … cannot affect row a second time).
// Tom lista → [''] = en marknadsbred rad.
function normalizeTickers(list) {
  // Modellen svarar nästan alltid med en array, men ibland med en sträng
  // ("NVDA, AAPL") – ta emot båda i stället för att tappa bolagen.
  const items = Array.isArray(list) ? list
    : typeof list === 'string' ? list.split(',')
    : [];
  const out = [];
  const seen = new Set();
  for (const raw of items) {
    const ticker = String(raw == null ? '' : raw).trim().toUpperCase();
    if (!ticker || seen.has(ticker)) continue;
    seen.add(ticker);
    out.push(ticker);
  }
  return out.length ? out : [''];
}

function clamp01(n) {
  const x = Number(n);
  if (!isFinite(x)) return null;
  return Math.max(0, Math.min(1, x));
}

module.exports = { ANALYSIS_TOOL, DEEP_ANALYSIS_TOOL, validateDocument, toSignalRows, normalizeTickers };
