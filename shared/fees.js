// Vad en affär kostar hos Avanza. Courtageklassen går att byta när som helst, även flera gånger samma dag, så den
// klass som är billigast för affärens storlek gäller. Vanliga fonder kostar inget att köpa och sälja.
// Priserna är Avanzas för aktier, lästa 2026-12-08: avanza.se/konton-lan-prislista/prislista (handel-sverige och
// handel-utland). Certifikat, NGM och Spotlight har högre minimum än här, och finska aktier något lägre. Skatten vid köp
// av brittiska (0,5 %) och en del franska, spanska och italienska aktier (0,2–0,4 %) räknas inte.
// Ren JS utan nätverk, så att reglerna går att enhetstesta (test/fees.test.mjs). Laddas av appen:
//   <script src="shared/fees.js">

const COURTAGE_CLASSES = ['Mini', 'Small', 'Medium', 'Fast pris'];
// [rörligt courtage i procent, lägsta courtage i handelsvalutan], i klassernas ordning.
const COURTAGE_NORDIC = [[0.25, 1], [0.15, 39], [0.069, 69], [0, 99]];
const COURTAGE = { SEK: COURTAGE_NORDIC, DKK: COURTAGE_NORDIC, NOK: COURTAGE_NORDIC, CAD: [[0.25, 1], [0.15, 7], [0.089, 10], [0.079, 15]] };
const COURTAGE_OTHER = [[0.25, 1], [0.15, 6], [0.089, 8], [0.079, 12]]; // USD, EUR, GBP och CHF
const FX_FEE_PCT = 0.25; // valutaväxling, per köp och per försäljning

const courtageFor = currency => COURTAGE[currency] || COURTAGE_OTHER;
const fxFee = currency => currency === 'SEK' ? 0 : FX_FEE_PCT / 100;

// Billigaste klassen för ett belopp i handelsvalutan → { name, fee }.
function cheapestCourtage(amount, currency) {
  const fees = courtageFor(currency).map(([pct, min]) => Math.max(amount * pct / 100, min)), fee = Math.min(...fees);
  return { name: COURTAGE_CLASSES[fees.indexOf(fee)], fee };
}

// Hela avgiften i kronor: courtage och växling. rate = kronor per enhet av handelsvalutan. fund = vanlig fond, bara växling.
const tradeFee = (valueSek, currency, rate, fund) => (fund ? 0 : cheapestCourtage(valueSek / rate, currency).fee * rate) + valueSek * fxFee(currency);

// Det mesta som går att köpa för ett belopp i kronor när avgiften ska rymmas i det.
const valueAfterFee = (amountSek, currency, rate) => Math.max(0, ...courtageFor(currency).map(([pct, min]) =>
  Math.min(amountSek / (1 + pct / 100 + fxFee(currency)), (amountSek - min * rate) / (1 + fxFee(currency)))));

// "Mini under 15 600 kr, Small till 46 000 kr …". Nästa klass lönar sig när den förras rörliga courtage når upp till
// den nästas minimum.
function courtageText(currency) {
  const t = courtageFor(currency), amount = i => (Math.round(t[i + 1][1] / t[i][0]) * 100).toLocaleString('sv-SE');
  return COURTAGE_CLASSES.slice(0, -1).map((name, i) => `${name} ${i ? 'till' : 'under'} ${amount(i)} ${currency === 'SEK' ? 'kr' : currency}`).join(', ') + ', sedan Fast pris';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { cheapestCourtage, tradeFee, valueAfterFee, courtageText };
}
