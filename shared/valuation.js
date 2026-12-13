// Multiplar i handelsvalutan. Ren JS utan beroenden, så att uträkningen går att enhetstesta
// (test/valuation.test.mjs). Laddas av appen: <script src="shared/valuation.js"> (js/stock.js).
//
// Yahoo blandar valutor när ett bolag rapporterar i en annan valuta än aktien handlas i:
// börsvärdet är i handelsvalutan, men skuld, kassa, EBITDA och omsättning i rapportvalutan.
// AstraZeneca i Stockholm (SEK/USD) fick EV/EBITDA 144,6 i stället för 15,0. Därför räknas
// talen om här med dagens växelkurs. Yahoos P/E har inte felet. Forward P/E och P/B har det för
// vissa bolag: Nordea i Stockholm (SEK/EUR) fick forward P/E 132 i stället för 11,7.

// f      = { mcap, debt, cash, ebitda, revenue, fcf, ev, evEbitda, ps, pe, forwardPe, pb, roe (%), finCurrency } från Yahoo
// trade  = { ccy, div }: handelsvalutan som huvudvaluta och hur många kursenheter det går på den.
//          London handlas i pence ({ ccy: 'GBP', div: 100 }), men börsvärdet är redan i pund.
// perUsd = { SEK: 10.32, GBP: 0.77, … }: enheter per dollar
// → { ev, evEbitda, ps, pb, forwardPe, fcfYield (%), currencyNote }
//   currencyNote = null när valutorna är samma, annars hur talen räknats eller varför de saknas.
function tradingMultiples(f, trade, perUsd) {
  const fin = f.finCurrency || null, ccy = trade.ccy || null;
  const yieldPct = k => (f.fcf != null && f.mcap) ? f.fcf * k / f.mcap * 100 : null;

  if (!fin || !ccy || fin === ccy) {
    // Samma valuta (eller okänd rapportvaluta): Yahoos tal gäller. P/B räknar Yahoo på kursen
    // i pence mot eget kapital i pund, alltså hundra gånger för högt i London.
    return { ev: f.ev, evEbitda: f.evEbitda, ps: f.ps, pb: f.pb != null ? f.pb / (trade.div || 1) : null, forwardPe: f.forwardPe,
      fcfYield: fin && fin === ccy ? yieldPct(1) : null, currencyNote: null };
  }

  const out = { ev: null, evEbitda: null, ps: null, pb: null, forwardPe: null, fcfYield: null };
  const rate = c => c === 'USD' ? 1 : (perUsd || {})[c];
  const k = rate(ccy) / rate(fin); // en enhet rapportvaluta = k enheter handelsvaluta
  if (!(k > 0 && isFinite(k))) {
    return { ...out, currencyNote: `EV, EV/EBITDA, P/S, P/B, forward P/E och FCF-yield saknas: bolaget rapporterar i ${fin}, och växelkursen till ${ccy} gick inte att hämta.` };
  }

  out.ps = (f.mcap && f.revenue > 0) ? f.mcap / (f.revenue * k) : null;
  out.fcfYield = yieldPct(k);

  // Forward P/E och P/B är räknade i handelsvalutan för vissa bolag och i rapportvalutan för andra, även
  // på samma börs. Vilken det är syns mot ett tal utan valuta: forward P/E ska ligga nära P/E, och P/B
  // nära P/E × ROE. Kontrollerat på 156 bolag 2026-12-08.
  const far = (a, b) => Math.abs(Math.log(a / b));
  const pick = (v, ref) => far(v, ref) <= far(v / k, ref) ? v : v / k;
  // Är växelkursen nära 1 går valutan inte att skilja från en vanlig vinständring. Då gäller Yahoos tal.
  out.forwardPe = f.forwardPe > 0 && f.pe > 0 && far(k, 1) > Math.log(3) ? pick(f.forwardPe, f.pe) : f.forwardPe;
  const pbRef = f.pe > 0 && f.roe > 0 ? f.pe * f.roe / 100 : null;
  if (f.pb > 0 && pbRef) {
    const pb = pick(f.pb / (trade.div || 1), pbRef);
    if (far(pb, pbRef) < Math.log(1.6)) out.pb = pb; // annars passar ingen av dem, t.ex. depåbevis som motsvarar flera aktier
  }

  const how = `bolaget rapporterar i ${fin} och aktien handlas i ${ccy} (1 ${fin} = ${+k.toPrecision(4)} ${ccy})`;
  const missing = [['börsvärde', f.mcap], ['skuld', f.debt], ['kassa', f.cash], ['EBITDA', f.ebitda || null]]
    .filter(([, v]) => v == null).map(([name]) => name);
  if (missing.length) {
    return { ...out, currencyNote: `EV och EV/EBITDA saknas: ${how}, och Yahoo saknar ${missing.join(', ')}.` };
  }
  out.ev = f.mcap + (f.debt - f.cash) * k;
  out.evEbitda = out.ev / (f.ebitda * k);
  return { ...out, currencyNote: `EV, EV/EBITDA, P/S och FCF-yield är omräknade av plattformen: ${how}.${out.pb == null ? ' P/B utelämnas, för det går inte att avgöra vilken valuta Yahoo har räknat i.' : ''}` };
}

// Kolumnerna Fwd P/E och P/B i screenern och bevakningslistan, med samma valutaregler som tradingMultiples. q är en Yahoo-quote
// ({ currency, financialCurrency, trailingPE, forwardPE, priceToBook, returnOnEquity i procent }). Screenerns quote saknar
// avkastning på eget kapital, så P/B blir null när rapportvalutan är en annan än handelsvalutan: då går det inte att avgöra
// vilken valuta Yahoo har räknat i. trade = { ccy, div } (normPriceCurrency). → { forwardPe, pb }.
function quoteMultiples(q, trade, perUsd) {
  const num = v => typeof v === 'number' && isFinite(v) ? v : null;
  const m = tradingMultiples({ finCurrency: q.financialCurrency || null, pe: num(q.trailingPE), forwardPe: num(q.forwardPE), pb: num(q.priceToBook),
    roe: num(q.returnOnEquity) }, trade, perUsd);
  return { forwardPe: m.forwardPe != null ? m.forwardPe : null, pb: m.pb != null ? m.pb : null };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { tradingMultiples, quoteMultiples };
