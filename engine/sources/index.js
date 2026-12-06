// Adapter-register. En källadapter är ett objekt:
//   {
//     id: 'sec_edgar',                 // matchar signals.source
//     async fetch() { return [ ...dokument ] }   // se ../lib/schema.js
//   }
//
// Lägg till nya källor genom att importera adaptern och lägga den i SOURCES.
// Analyssteget och lagringen är källoberoende – en ny källa = bara en ny adapter.
// (Fas 1: första riktiga källan läggs till här.)

const demo = require('./_demo');
const rss = require('./rss');
const edgar = require('./edgar');
const insider = require('./insider');
// const reddit = require('./reddit'); // avaktiverad 2026-12-06: Reddits RSS ger 404 på alla
                                      // forum sedan 2026-11-18 (även utanför molnet; kvoten är
                                      // noll redan vid första anropet). Filen finns kvar.
// const gdelt = require('./gdelt'); // avaktiverad: GDELT 429:ar från moln-IP:n
                                      // (GitHub-runners). Filen finns kvar om vi
                                      // vill återuppta den. Bredd täcks via fler RSS-flöden.

// Riktiga adaptrar registreras här. Demokällan är med endast för att kunna
// testa hela kedjan (analys + lagring) utan en riktig datakälla; kör med --demo.
const SOURCES = [rss, edgar, insider];

const DEMO_SOURCES = [demo];

function getSources({ includeDemo = false } = {}) {
  return includeDemo ? [...SOURCES, ...DEMO_SOURCES] : SOURCES;
}

module.exports = { getSources };
