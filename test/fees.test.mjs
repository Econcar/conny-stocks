// Enhetstester för avgifterna hos Avanza (shared/fees.js). Gränserna är de Avanza själv anger på
// avanza.se/konton-lan-prislista/prislista/courtageklasser.html (läst 2026-12-08).
// Körs med:  node --test test/
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const { cheapestCourtage, tradeFee, valueAfterFee, courtageText } = createRequire(import.meta.url)('../shared/fees.js');
const plain = s => s.replace(/\s/g, ' ');

test('billigaste courtageklassen byts vid Avanzas egna gränser', () => {
  const name = (amount, ccy = 'SEK') => cheapestCourtage(amount, ccy).name;
  assert.deepEqual([15599, 15601, 45999, 46001, 143400, 143600].map(a => name(a)), ['Mini', 'Small', 'Small', 'Medium', 'Medium', 'Fast pris']);
  assert.deepEqual([2399, 2401, 5300, 5400, 13400, 13600, 1e6].map(a => name(a, 'USD')), ['Mini', 'Small', 'Small', 'Medium', 'Medium', 'Fast pris', 'Fast pris']);
  assert.equal(plain(courtageText('SEK')), 'Mini under 15 600 kr, Small till 46 000 kr, Medium till 143 500 kr, sedan Fast pris');
  assert.equal(plain(courtageText('USD')), 'Mini under 2 400 USD, Small till 5 300 USD, Medium till 13 500 USD, sedan Fast pris');
});

test('avgiften: lägsta courtage, rörligt courtage och växling', () => {
  const fee = (...a) => Math.round(tradeFee(...a) * 100) / 100;
  assert.equal(fee(100, 'SEK', 1), 1);            // Mini, minst 1 kr
  assert.equal(fee(10000, 'SEK', 1), 25);         // Mini 0,25 %
  assert.equal(fee(30000, 'SEK', 1), 45);         // Small 0,15 %
  assert.equal(fee(500000, 'SEK', 1), 99);        // Fast pris
  assert.equal(fee(10000, 'SEK', 1, true), 0);    // vanlig fond
  assert.equal(fee(10000, 'EUR', 11, true), 25);  // fond i euro: bara växling
  assert.equal(fee(10000, 'USD', 10), 50);        // 1 000 USD: Mini 2,50 USD, plus växling 25 kr
  assert.equal(fee(40000, 'USD', 10), 160);       // 4 000 USD: Small 6 USD, plus växling 100 kr
  assert.equal(fee(30000, 'DKK', 1.5), 133.5);    // 20 000 DKK: Small 39 DKK, plus växling 75 kr
});

test('det som går att köpa för ett belopp, avgiften inräknad', () => {
  for (const [ccy, rate] of [['SEK', 1], ['USD', 9.4], ['NOK', 0.95], ['CAD', 6.8]]) for (const amount of [50, 900, 15600, 22000, 47000, 130000, 2e6]) {
    const v = valueAfterFee(amount, ccy, rate);
    assert.ok(v + tradeFee(v, ccy, rate) <= amount + 0.01, `${amount} ${ccy}: kostar mer än beloppet`);
    assert.ok(v * 1.001 + tradeFee(v * 1.001, ccy, rate) > amount, `${amount} ${ccy}: mer hade gått att köpa`);
  }
  assert.equal(valueAfterFee(0.5, 'SEK', 1), 0); // räcker inte ens till courtaget
});
