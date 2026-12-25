# Motorn (signalpipelinen)

Schemalagt backend-jobb som hämtar kurspåverkande data, kör AI-triage och
skriver normaliserade **signaler** till Supabase. Frontend (appen) läser bara
färdiga signaler. Se `docs/signal-pipeline-spec.md` och `docs/spec-mall.md` §13.

Motorn är **dependency-fri** (Node 20+, global `fetch`, PostgREST för skrivning)
— ingen `npm install` behövs.

## Arkitektur

```
sources/*.js  →  lib/schema.js   →  lib/anthropic.js  →  lib/store.js
(adaptrar)       (normalisering)    (Haiku-triage)       (Supabase upsert)
                         ↑ run.js orkestrerar hela kedjan
```

Källoberoende: en ny datakälla = en ny adapter i `sources/`. Analys och lagring
rörs inte.

## Tester & pre-deploy-kontroll

`node verify.mjs` (från repo-roten) syntaxkollar all JS (inkl. `js/`) och kör
enhetstesterna i `test/` samt ett webbläsartest (`test/e2e/smoke.mjs`). `deploy.ps1` kör detta **före** varje push och avbryter om något
fallerar. Kör tester enskilt med `node --test test/*.test.mjs`. Allt använder Nodes inbyggda
testkörare – ingen `npm install` (viktigt: repo:t ligger på Google Drive där npm strular).

Testerna täcker den rena logiken (dubblettfilter i screener och motor). De fångar INTE att
Yahoo/Avanza ändrar svarsformat – det är en annan sorts kontroll och görs manuellt vid behov.

## Kör lokalt

1. Installera Node 20+.
2. Kopiera `engine/.env.example` → `engine/.env` och fyll i nycklarna.
   `engine/.env` laddas automatiskt av motorn (dependency-fritt, se `lib/env.js`)
   och är `.gitignore`:ad – den committas aldrig.
3. Kör tabellen i `../supabase-signals.sql` i Supabase (SQL Editor) en gång.
4. Kör:

   ```sh
   node engine/run.js --dry          # analyserar men skriver INTE (ingen prod-påverkan)
   node engine/run.js                # skarpt: skriver signaler till Supabase
   node engine/run.js --source=rss   # bara en källa
   ```

### Flaggor

| Flagga | Effekt |
|--------|--------|
| `--demo` | Inkludera demokällan (test utan riktig datakälla) |
| `--dry` | Kör allt utom skrivningen – skriv ut raderna i stället |
| `--source=<id>` | Kör bara en angiven källa |
| `--earnings-only` | Kör bara rapportkalendern (ingen AI – går bra att köra ofta) |
| `--radar-only` | Kör bara rapportradarn (ingen AI). Läser rapportkalendern, så den behöver ha körts samma dygn |

## Schemalagt (GitHub Actions)

`.github/workflows/engine.yml` kör dagligen 05:17 UTC (med reservtider 11:47 och 17:23 UTC – jobb som redan körts samma dygn hoppas över) och kan startas manuellt
(Actions → signal-engine → Run workflow, med demo-kryssruta).

Vilka jobb som körs och hur ofta ställs in i appen (AI-kostnader → Automatiska analyser)
och sparas i `engine_settings` (kräver `../supabase-engine-settings.sql`). Varje jobb kan
pausas, hela motorn kan pausas, och intervallet väljs i dagar (räknat från senaste lyckade
körningen, som motorn noterar i `last_run_at`). Reglerna finns i `../shared/engine-schedule.js`
och delas med appen. Utan tabellen gäller standardvärdena: dagligen, utom megatrender och
trendspaning som körs en gång i veckan. Flaggorna `--risk-only` m.fl. kör ett jobb oavsett schema.

Lägg in dessa som **repo-secrets** (Settings → Secrets and variables → Actions):

| Secret | Värde |
|--------|-------|
| `ANTHROPIC_API_KEY` | Din Anthropic-nyckel |
| `SUPABASE_URL` | `https://<projekt>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase **service role**-nyckeln (ej anon) |

## Källor

| id | Vad | Konfiguration |
|----|-----|---------------|
| `rss` | Finansnyheter via RSS/Atom (CNBC ×2, MarketWatch, Yahoo Finance-rubriker kring indexen, Investing.com, Dagens Industri) | `ENGINE_RSS_FEEDS` (kommaseparerade URL:er), `ENGINE_RSS_MAX_PER_FEED` (15), `ENGINE_RSS_FRESH_HOURS` (48) |
| `sec_edgar` | Amerikanska 8-K (materiella bolagshändelser) via SEC EDGAR, med dokumenttext, 8-K-punkter och CIK→ticker | `ENGINE_EDGAR_MAX` (20), `ENGINE_EDGAR_FRESH_HOURS` (48), `ENGINE_EDGAR_UA` (SEC-User-Agent) |
| `sec_insider` | Insidertransaktioner via SEC Form 4 – issuer, ticker, insider/roll och öppna marknadsköp/-sälj (koder P/S) | `ENGINE_INSIDER_MAX` (20), `ENGINE_INSIDER_FRESH_HOURS` (48), `ENGINE_EDGAR_UA` |
| `gdelt` | **Avaktiverad** (filen finns kvar). GDELT DOC 2.0 429:ar från moln-IP:n (GitHub-runners). Bredd täcks i stället av fler RSS-flöden | `ENGINE_GDELT_QUERY`, `ENGINE_GDELT_TIMESPAN`, `ENGINE_GDELT_MAX` |
| `reddit` | **Avaktiverad 2026-12-06** (filen finns kvar). Reddits RSS ger 404 på alla forum sedan 2026-11-18, även utanför molnet. Tidigare: aktieforum via subreddit-RSS (r/aktier, r/stocks, r/wallstreetbets). JSON-API:t kräver OAuth som inte går att självregistrera; `.rss` är nyckelfritt men hårt hastighetsbegränsat | `ENGINE_REDDIT_SUBS`, `ENGINE_REDDIT_MAX` (10), `ENGINE_REDDIT_FRESH_HOURS` (72), `ENGINE_REDDIT_PAUSE_MS` (20000 – lägre gav 429) |
| `demo` | Syntetiskt testdokument (endast med `--demo`) | – |

## Status

- **Fas 0 (klar):** fundament – `signals`-tabell, dokument-/output-schema,
  triage, lagring, schemalagt jobb.
- **Fas 1 (klar):** första riktiga källan – RSS-finansnyheter – end-to-end, med
  dedup mot redan lagrade signaler.
- **Fas 2 (klar):** djupanalys-kaskad – materiella dokument (impact ≥ `ENGINE_DEEP_THRESHOLD`,
  default 0.5) skickas vidare till en starkare modell (`ENGINE_DEEP_MODEL`, default Sonnet 5.6)
  som fyller `analysis` (rationale) + `model` i signalen. Kräver Fas 2-migrationen
  (`../supabase-signals-fas2.sql`). Kostnadstak: `ENGINE_DEEP_MAX` (default 20/varv).
- **Fas 3 (pågår):** fler adaptrar. Klart: **SEC EDGAR 8-K**, **SEC Form 4 (insider)**, **breddad RSS**
  (7 flöden inkl. Dagens Industri). GDELT provades men avaktiverades (429 från moln-IP:n). Kvar: analytikerbetyg.
- **Daglig riskbarometer-analys:** utöver signalerna kör motorn en daglig AI-sammanvägning av
  risk-/sentimentindikatorer (`lib/risk.js`) och sparar den i `risk_analysis` (kräver
  `../supabase-risk-analysis.sql`). Modell via `ENGINE_RISK_MODEL` (default = djupmodellen).
  Kör enbart den med `node engine/run.js --risk-only`.
- **Daglig CIO-analys (taktisk allokering):** efter megatrenderna skriver motorn en
  allokeringspromemoria (regim, räntor, riskaptit, geopolitik, sektorer, svart svan) till
  `cio_analysis` (kräver `../supabase-cio-analysis.sql`). Systemprompt, underlag och
  uträkningar ligger i `../shared/cio.js`, som även appens knapp på Översikt laddar – ändra
  där, inte på två ställen. Marknadsdatan hämtas via appens egna `/api`-proxys
  (`ENGINE_APP_URL`, default `https://conny-stocks.pages.dev`), så FRED-nyckeln behövs bara i
  Cloudflare. Modell via `ENGINE_CIO_MODEL` (default Sonnet 5.6, effort medium). Kör enbart den
  med `node engine/run.js --cio-only`. En analys som kapats eller saknar sektion 7 sparas inte:
  den förra ligger kvar och körningen slutar med kod 1. Det som inte gick att hämta till underlaget
  loggas och sparas i `snapshot.missing_data`. Analysen vilar på söndagar om lördagens körning gick.
- **Daglig megatrend-analys:** AI-analys per långsiktigt tema (`lib/megatrends.js`), grundad i
  de senaste dagarnas signaler (matchas på nyckelord). Sparas i `megatrends` (kräver
  `../supabase-megatrends.sql`). Modell via `ENGINE_TREND_MODEL`. Kör enbart den med
  `node engine/run.js --trends-only`.
- **Daglig rapportkalender:** motorn bygger ett universum av bolag som går att handla via
  Avanza (Yahoos screener, ~1 800 bolag efter börsfilter) och slår upp nästa rapportdatum per
  ticker via `v7/quote`. Sparas i `earnings_calendar` (kräver `../supabase-earnings.sql`), en
  rad per (ticker, rapportdatum) så att **passerade** rapporter ligger kvar i stället för att
  skrivas över av nästa kvartals datum. Ingen AI inblandad. Rensning: passerade rader >35 dygn
  (svenska, `.ST`, sparas för gott – rapportradarn behöver historiken) och framtida rader >14 dygn
  utan uppdatering (= ur universumet). Kör enbart den med
  `node engine/run.js --earnings-only` (lägg till `--dry` för att bara se resultatet).
  Skälet till att detta ligger i motorn: Yahoos egen kalender-endpoint är nästan tom
  (601 rader ≈ 22 unika bolag på ett år, inga nordiska) – se `../docs/beslutslogg.md`.
- **Daglig rapportradar:** för svenska bolag som rapporterar inom 14 dagar sparar motorn (`lib/radar.js`)
  åtta kvartalsresultat (TradingView), prognosändringar (Yahoo), insynsköp 90 dagar och blankning nu och för 30/60/90
  dagar sedan (FI:s register, `lib/fi.js`), och räknar en poäng 0–100 där 50 är neutralt (`../shared/radar.js`). Sparas i
  `report_radar` (kräver `../supabase-report-radar.sql`). En rad per bolag och dag, och den sista före rapporten låses. Därefter
  fylls utfallet i (`ret_*`): rapportdagen samt 20 och 60 handelsdagar senare, mot OMXSPI (Yahoo). Appen visar det i vyn
  Rapportradar. Ändras gränserna i poängen ska `RADAR_VERSION` bytas. Faller en källa sparas resten, källan står i `raw.missing` och jobbet görs
  om i dagens reservkörning. Kör enbart den med `node engine/run.js --radar-only`.
- **Teman i databasen + trendspaning:** temana ligger i `themes` (kräver
  `../supabase-themes.sql`, seedat med 5 st). Motorn spanar **veckovis** (enligt schemat, se ovan) efter
  nya framväxande teman (`lib/discovery.js`) och sparar dem som `status='suggested'` – du
  aktiverar dem i appen. Kör enbart spaningen med `node engine/run.js --discover`.

## Modellkollen

Varje körning jämför Anthropics modellista med `shared/ai-models.js` (`lib/models-check.js`, gratis).
Nya modeller och försvunna modeller som används ger ett GitHub-ärende (`GITHUB_TOKEN`, `issues: write`) och
visas på AI-kostnader (tabellen `ai_model_check`, `supabase-model-check.sql`). Kör bara kollen: `node engine/run.js --models-only`.
Samma kontroll jämför priserna med Anthropics prissida (`lib/price-check.js`, `pricing.md`) och skapar ett ärende vid skillnad.

## Exakt starttid

GitHubs schemaläggning startar ofta timmar sent. `supabase-engine-cron.sql` låter Supabase (pg_cron + pg_net)
starta workflowet 05:17 UTC via GitHubs API, med en fine-grained token (Actions: Read and write) i Supabase Vault.
GitHubs egna tider i `engine.yml` är kvar som reserv.
