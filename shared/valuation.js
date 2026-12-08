// Multiplar i handelsvalutan. Ren JS utan beroenden, så att uträkningen går att enhetstesta
// (test/valuation.test.mjs). Laddas av appen: <script src="shared/valuation.js"> (js/stock.js).
//
// Yahoo blandar valutor när ett bolag rapporterar i en annan valuta än aktien handlas i:
// börsvärdet är i handelsvalutan, men skuld, kassa, EBITDA och omsättning i rapportvalutan.
// AstraZeneca i Stockholm (SEK/USD) fick EV/EBITDA 144,6 i stället för 15,0. Därför räknas
// talen om här med dagens växelkurs. Yahoos P/E har inte felet och rörs inte.

// f      = { mcap, debt, cash, ebitda, revenue, fcf, ev, evEbitda, ps, pb, finCurrency } från Yahoo
// trade  = { ccy, div }: handelsvalutan som huvudvaluta och hur många kursenheter det går på den.
//          London handlas i pence ({ ccy: 'GBP', div: 100 }), men börsvärdet är redan i pund.
// perUsd = { SEK: 10.32, GBP: 0.77, … }: enheter per dollar
// → { ev, evEbitda, ps, pb, fcfYield (%), currencyNote }
//   currencyNote = null när valutorna är samma, annars hur talen räknats eller varför de saknas.
function tradingMultiples(f, trade, perUsd) {
  const fin = f.finCurrency || null, ccy = trade.ccy || null;
  const yieldPct = k => (f.fcf != null && f.mcap) ? f.fcf * k / f.mcap * 100 : null;

  if (!fin || !ccy || fin === ccy) {
    // Samma valuta (eller okänd rapportvaluta): Yahoos tal gäller. P/B räknar Yahoo på kursen
    // i pence mot eget kapital i pund, alltså hundra gånger för högt i London.
    return { ev: f.ev, evEbitda: f.evEbitda, ps: f.ps, pb: f.pb != null ? f.pb / (trade.div || 1) : null,
      fcfYield: fin && fin === ccy ? yieldPct(1) : null, currencyNote: null };
  }

  // P/B går inte att rätta: Yahoo anger eget kapital per aktie ibland i rapportvalutan och
  // ibland i handelsvalutan, olika för olika bolag på samma börs.
  const out = { ev: null, evEbitda: null, ps: null, pb: null, fcfYield: null };
  const rate = c => c === 'USD' ? 1 : (perUsd || {})[c];
  const k = rate(ccy) / rate(fin); // en enhet rapportvaluta = k enheter handelsvaluta
  if (!(k > 0 && isFinite(k))) {
    return { ...out, currencyNote: `EV, EV/EBITDA, P/S och FCF-yield saknas: bolaget rapporterar i ${fin}, och växelkursen till ${ccy} gick inte att hämta.` };
  }

  out.ps = (f.mcap && f.revenue > 0) ? f.mcap / (f.revenue * k) : null;
  out.fcfYield = yieldPct(k);
  const how = `bolaget rapporterar i ${fin} och aktien handlas i ${ccy} (1 ${fin} = ${+k.toPrecision(4)} ${ccy})`;
  const missing = [['börsvärde', f.mcap], ['skuld', f.debt], ['kassa', f.cash], ['EBITDA', f.ebitda || null]]
    .filter(([, v]) => v == null).map(([name]) => name);
  if (missing.length) {
    return { ...out, currencyNote: `EV och EV/EBITDA saknas: ${how}, och Yahoo saknar ${missing.join(', ')}.` };
  }
  out.ev = f.mcap + (f.debt - f.cash) * k;
  out.evEbitda = out.ev / (f.ebitda * k);
  return { ...out, currencyNote: `EV, EV/EBITDA, P/S och FCF-yield är omräknade av plattformen: ${how}. P/B utelämnas, för Yahoos tal går inte att räkna om.` };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { tradingMultiples };
