// Enhetstester för fondkandidaterna (shared/funds.js). Raderna är förkortade ur Avanzas svar 2026-12-10.
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const { fundFromList, goldFromCertificate, pickFundCandidates, matchFund } = createRequire(import.meta.url)('../shared/funds.js');

const view = (orderbookId, name, category, nrOfOwners, more = {}) => ({ orderbookId, name, category, nrOfOwners, managementFee: 0.1, ongoingFee: 0.12, risk: 2,
  developmentOneYear: 2.1, developmentThreeYears: 9.6, indexFund: false, currencyCode: 'SEK', ...more });
const cert = (orderbookId, name, tickerSymbol, numberOfOwners, more = {}) => ({ orderbookId, name, isin: 'X', tradable: 'BUYABLE_AND_SELLABLE',
  listing: { tickerSymbol, currency: 'EUR', marketPlaceCode: 'XETR', marketPlaceName: 'Xetra' }, keyIndicators: { leverage: 1, numberOfOwners },
  quote: { spread: 0.25 }, historicalClosingPrices: { oneDay: 112, oneYear: 100, threeYears: 56 }, ...more });

test('räntefonderna delas upp med samma regel som innehaven', () => {
  const f = [view(2802, 'AMF Räntefond Kort', 'Ränte - SEK obligationer, Korta', 29356), view(2111, 'AMF Räntefond Lång', 'Ränte - SEK obligationer, Mix', 89689),
    view(94867, 'Spiltan Räntefond Sverige', 'Ränte - SEK obligationer, Företag', 71311), view(471796, 'Spiltan Högräntefond', 'Ränte - SEK obligationer, Högrisk', 14604),
    view(801502, 'Danske Invest Sverige Kort Ränta SA', 'Ränte - SEK obligationer, Medellånga', 964)].map(fundFromList);
  assert.deepEqual(f.map(x => x.asset_class), ['Korta räntor', 'Långa räntor', 'Företagsobligationer', 'Företagsobligationer', 'Korta räntor']);
  assert.deepEqual([f[0].fee_pct, f[0].kind, f[0].ticker, f[0].id, f[0].owners_at_avanza], [0.12, 'fond', null, '2802', 29356]); // löpande avgift före förvaltningsavgift
});

test('guld: bara fysiskt guld utan hävstång och valutasäkring, med Yahoos ticker', () => {
  const g = goldFromCertificate(cert(1077331, 'Xetra-Gold ETC', '4GLD', 11798));
  assert.deepEqual([g.asset_class, g.ticker, g.kind, g.fee_pct, g.return_1y_pct, g.return_3y_pct], ['Guld', '4GLD.DE', 'börshandlad', null, 12, 100]);
  assert.equal(goldFromCertificate(cert(1, 'Xtrackers Physical Gold EUR Hedged ETC', 'XAD1', 50)), null);
  assert.equal(goldFromCertificate(cert(2, 'BULL GULD X15 AVA 4', 'BULL', 50, { keyIndicators: { leverage: 15 } })), null);
  assert.equal(goldFromCertificate(cert(3, 'iShares Physical Silver ETC', 'PPFC', 50)), null);
  assert.equal(goldFromCertificate(cert(4, 'Invesco Physical Gold ETC', '8PSG', 50, { listing: { tickerSymbol: '8PSG', marketPlaceCode: 'XXXX' } })), null); // okänd börs
});

test('kandidaterna: de mest ägda per slag, en andelsklass per fond', () => {
  const list = [...Array.from({ length: 7 }, (_, i) => fundFromList(view(i, `Kort ${i}`, 'Ränte - SEK obligationer, Korta', 100 - i))),
    fundFromList(view(20, 'SEB Obligationsfond Flexibel SEK A (SEK)', 'Ränte - SEK obligationer, Mix', 50)), fundFromList(view(21, 'SEB Obligationsfond Flexibel SEK B (SEK)', 'Ränte - SEK obligationer, Mix', 60)),
    goldFromCertificate(cert(30, 'iShares Physical Gold ETC', 'PPFB', 3876)), goldFromCertificate(cert(31, 'Xetra-Gold ETC', '4GLD', 11798))];
  const p = pickFundCandidates(list, 5);
  assert.deepEqual(p.filter(f => f.asset_class === 'Korta räntor').map(f => f.name), ['Kort 0', 'Kort 1', 'Kort 2', 'Kort 3', 'Kort 4']);
  assert.deepEqual(p.filter(f => f.asset_class === 'Långa räntor').map(f => f.name), ['SEB Obligationsfond Flexibel SEK B (SEK)']);
  assert.deepEqual(p.filter(f => f.asset_class === 'Guld').map(f => f.ticker), ['4GLD.DE', 'PPFB.DE']);
});

test('modellens fondnamn och ticker känns igen, men inte ett annat namn', () => {
  const c = pickFundCandidates([fundFromList(view(2802, 'AMF Räntefond Kort', 'Ränte - SEK obligationer, Korta', 1)), goldFromCertificate(cert(30, 'Xetra-Gold ETC', '4GLD', 2))]);
  assert.equal(matchFund('amf räntefond  kort', c).id, '2802');
  assert.equal(matchFund('4gld.de', c).name, 'Xetra-Gold ETC');
  assert.equal(matchFund('AMF Räntefond', c), null);
  assert.equal(matchFund(null, c), null);
});
