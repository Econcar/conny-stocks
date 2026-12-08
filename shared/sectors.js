// Sektorerna som appen känner till → Yahoos sektor eller bransch. Delas av appen och motorn:
//   appen:  <script src="shared/sectors.js">   (screenerns knappar och filter, portföljgenomlysningen)
//   motorn: via shared/cio.js                  (CIO-analysens sektorråd)
// CIO-analysen väljer sina sektorer ur listan, så att råden går att jämföra från dag till dag och
// ställa in i screenern. desc säger vad sektorn omfattar: den visas när man pekar på knappen och
// skickas till AI:n. En ny sektor behöver en färg i sectorColors (js/core.js).
const SECTOR_MAP = {
  'Teknik':           { sector: 'Technology', desc: 'mjukvara, it-tjänster, hårdvara och elektronik, även halvledare' },
  'Halvledare':       { industry: 'Semiconductors', desc: 'chipbolag (utrustningsbolag som ASML ligger i Teknik)' },
  'Hälsovård':        { sector: 'Healthcare', desc: 'läkemedel, bioteknik, medicinteknik och vård' },
  'Finans':           { sector: 'Financial Services', desc: 'banker, försäkring, kapitalförvaltning, investmentbolag och betalningar' },
  'Industri':         { sector: 'Industrials', desc: 'verkstad, bygg, transport och företagstjänster, även försvar' },
  'Försvar':          { industry: 'Aerospace & Defense', desc: 'flyg och försvar' },
  'Energi':           { sector: 'Energy', desc: 'olja, gas, kol och uran (elbolag ligger i Kraftförsörjning)' },
  'Kraftförsörjning': { sector: 'Utilities', desc: 'el, gas, vatten och förnybar elproduktion' },
  'Råvaror':          { sector: 'Basic Materials', desc: 'gruvor, metaller, guld, kemi, skog och byggmaterial' },
  'Konsument':        { sector: 'Consumer Cyclical', desc: 'sällanköp: bilar, kläder, handel, resor och restauranger' },
  'Dagligvaror':      { sector: 'Consumer Defensive', desc: 'livsmedel, dryck, hushållsvaror, tobak och matbutiker' },
  'Kommunikation':    { sector: 'Communication Services', desc: 'telekom, medier, spel och internetplattformar' },
  'Fastigheter':      { sector: 'Real Estate', desc: 'fastighetsbolag' },
};

if (typeof module !== 'undefined' && module.exports) module.exports = { SECTOR_MAP };
