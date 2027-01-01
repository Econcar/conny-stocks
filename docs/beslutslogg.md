# Beslutslogg

En rad per icke-uppenbart vägval: **vad** som bestämdes, **varför**, och vad det **kostar oss**.
Buggfixar och vanliga funktionstillägg hör inte hemma här — de står i `git log`, som är den
fullständiga ändringshistoriken. Det här dokumentet fångar bara det som `git log` *inte* visar:
skälet bakom ett val, och vad vi medvetet valde bort.

Nyast först. Poster som ångrats stryks inte — de får en rad om vad som ersatte dem.

---

### 2027-01-01 · Historisk inflation: varje region med sitt eget huvudmått

Makro visar inflationen i årstakt för Sverige (KPIF, SCB, från 1988), euroområdet (HIKP, Eurostat, från 1997) och USA
(KPI, FRED, från 1948), via `/api/inflation`.

**Varför:** det är måtten som styr eller följs mest på varje håll, och Sverige och USA är samma mått som redan visas på sidan.
**Kostnad:** de är inte helt jämförbara. HIKP saknar till exempel kostnaden för att bo i eget hus, som ingår i USA:s KPI.

- **Den svenska historiken är SCB:s slutliga KPIF.** Kortet "Sverige" visar snabb-KPI, som kommer tidigare. De kan därför
  skilja sig någon tiondel, eller en månad, åt.
- **Årssiffran är snittet av månadernas årstakt**, inte årets prisökning från januari till december.

---

### 2026-12-25 · Rapportradarn, etapp 4: utfallet räknas mot hela börsen, och femtedelen väljs per säsong

Motorn fyller i hur kursen gick efter rapporten, och vyn Rapportradar visar kommande rapporter och träffsäkerheten.
Måttet är detsamma som i planen och bestämdes innan det fanns något utfall: femtedelen med högst poäng ska ha minst 19 % lyft på
10 procentenheter eller mer, mot normala 9,5 %.

- **Index är OMXSPI, inte OMXS30** som i resten av appen. Normalnivån mättes mot det, och de flesta bolagen på listan är små.
  Motorns räkning gav exakt samma normalnivå på höstens 326 rapporter (9,5 % upp, 8,6 % ner).
- **Femtedelen väljs inom varje säsong.** Annars kan en säsong med höga poäng ta alla platser. **Kostnad:** under pågående säsong
  ändras det vilka bolag som ingår. En säsong med färre än 25 rapporter visas inte som träffsäkerhet.
- **20 och 60 handelsdagar räknas från rapportdagens stängning**, så att rapportlyftet inte räknas två gånger. Utdelningar räknas
  inte in, vare sig för bolaget eller index, vilket drar ner bolag som delar ut under våren.
- **Rapporter efter stängning mäts på fel dag:** kursen rör sig först dagen därpå. Det är ovanligt i Sverige och gäller även
  normalnivån, så jämförelsen håller.
- **Ett ifyllt utfall ändras aldrig**, och utan avslut på rapportdagen blir det tomt.
- **A- och B-aktier räknas som ett bolag, B-aktien i första hand.** Uppskattade rapportdatum räknas inte.
- Poängräkningen flyttades till `shared/radar.js`, så att appen förklarar poängen med samma räkning som motorn. Den är oförändrad.

---

### 2026-12-25 · Rapportradarn, etapp 3: poängen är 50 när inget har hänt, och försämringar drar ner

Varje signal ger 0–25 med 12,5 som neutralt, inte 0. Annars hade ett bolag med sänkta prognoser sett likadant ut som ett
där inget hänt. **Kostnad:** poängen går inte att läsa som "antal goda tecken", och de flesta bolag hamnar nära 50. Saknas en
signal räknas snittet av de andra, så ett bolag utan analytiker straffas inte, men det får lättare ytterlighetsvärden.

- **Gränserna för fullt utslag** (2 % av börsvärdet, 20 % ändrad prognos, 0,3 % av börsvärdet, 1,5 procentenheter) är satta ur
  hur värdena fördelade sig 2026-12-25, utan att titta på kurser. De ändras inte under en rapportsäsong. Ändras de byts
  `VERSION`, som sparas på varje rad.
- **Vändningsläget jämför samma kvartal år mot år**, så att säsong inte ser ut som en vändning. Resultatet är EBITDA i procent
  av börsvärdet, eftersom det även fungerar för förlustbolag. Skillnader i EBITDA är nästan lika med skillnader i
  rörelseresultat, och nedskrivningar stör inte. Banker och investmentbolag får nettoresultatet.
- **Kvartalssiffrorna kommer från TradingView:** Yahoo ger bara fem kvartal och saknade ett av dem för två tredjedelar av
  bolagen. De fyra senaste nettoresultaten stämde för 203 av 213 bolag som gick att jämföra. Börsvärdet tas därifrån av samma skäl.
- **Insynsaffärer utanför handelsplats räknas inte**, eftersom de ofta är flyttar mellan egna bolag.

A- och B-aktier får varsin rad. Vid utvärderingen ska ett bolag räknas en gång (`raw.lei`).

---

### 2026-12-25 · Rapportradarn, etapp 2: råvärdena sparas varje natt, utan poäng

Motorn sparar nu prognosändringar, insynsköp och blankning för svenska bolag som rapporterar inom 14 dagar
(`engine/lib/radar.js`, jobbet Rapportradar i schemat). Poängen är tom med flit: gränserna ska sättas i etapp 3, när det
går att se hur värdena fördelar sig. Insamlingen kan inte vänta, eftersom Yahoos prognosändringar inte går att hämta i
efterhand. Alla svenska bolag i kalendern sparas, även First North. Vilka som räknas avgörs när radarn utvärderas.

- **Låsning:** den sista raden före rapportdagen låses, aldrig en rad från själva dagen, eftersom motorn kan starta sent och
  köra efter rapporten. Datumet måste vara bekräftat, alltså skrivet av kalendern på rapportdagen eller senare.
  **Kostnad:** flyttas en rapport i sista stund, eller står motorn still hela rapportdagen, saknas bolaget i utvärderingen.
- **ISIN från TradingView:** FI:s register har inga tickers och Yahoo inga ISIN. TradingViews skanner har båda (alla 267
  bolag med kommande rapport gick att koppla). Insynsaffärer kopplas sedan via bolagets LEI, eftersom anmälare ofta anger
  ett ISIN från före en split. Ligger TradingView nere används exakt bolagsnamn.
- **Insynsregistret hämtas veckovis:** exporten kapas tyst vid 1 000 rader. "Reviderad" räknas inte, eftersom rättelsen har en
  egen rad.
- **Blankningens historik räknas ur enskilda positioner** på minst 0,5 %, eftersom FI:s summa (med de små positionerna) bara
  finns för i dag. Var tionde gammal position avslutas aldrig i registret och räknas som avslutad efter sin sista rad.

Yahoos inloggning rättades samtidigt, även för rapportkalendern: när Yahoo svarade "Too Many Requests" användes den texten
som nyckel, och alla anrop nekades.

---

### 2026-12-25 · Rapportradarn, etapp 1: svenska rapportdatum sparas för gott, och poängen får en egen tabell

Rapportradarn ska ge svenska bolag en poäng före rapporten och sedan mäta om poängen sa något. Det kräver historik, och
motorn slängde passerade rapportdatum efter 35 dagar. Svenska rader (`.ST`) rensas därför inte längre. I stället skrivs
Yahoos trasiga, gamla datum aldrig, för alla marknader. Det svenska universumet är också större (800 i stället för 400),
eftersom ungefär vart sjätte bolag på huvudlistan annars saknades. **Kostnad:** fler små svenska bolag i rapportkalendern,
och kalendern läses sidvis eftersom Supabase normalt ger högst 1 000 rader per fråga. Flyttar Yahoo ett uppskattat datum
kan den gamla raden bli kvar som passerad. En sådan känns igen på att `updated_at` är äldre än rapportdagen.

`report_radar` (`supabase-report-radar.sql`) har en rad per bolag och dag, inte en per rapport: rapportdatum flyttas, och
det ska gå att se vad radarn sa vid varje tillfälle. Den sista raden före rapporten låses (`locked_at`), och en trigger i
databasen vägrar sedan ändra allt utom utfallet. Annars kunde en senare körning skriva om poängen med facit i hand.
Tabellen är tom tills etapp 2, och inget i appen läser den än.

---

### 2026-12-25 · Opus 5.6 och Sonnet 5.6 läggs in, och standardmodellerna byts till de nyaste

Standardmodellerna var Haiku 4.5 och Sonnet 5, och de gällde för analyser utan eget val. Nu är de Haiku 5.5 och
Sonnet 5.6. Priset är detsamma för Sonnet och en tiondel för Haiku, och Anthropic garanterar inte längre Haiku 4.5
(tidigaste avveckling var 2026-10-15). Rekommendationerna pekar på Sonnet 5.6 och Opus 5.6. Egna val i `engine_settings`
ändras inte. **Kostnad:** de nya standardmodellerna tar inte tvingat verktyg på samma sätt (`auto` används), så
enstaka dokument kan bli utan bedömning. Opus 5.6 kräver att Anthropic får spara datan i 30 dagar.

Motorns standard läses nu ur `AI_ANALYSES`, så appen och motorn kan inte visa olika. Tankenivån skrivs ut,
eftersom Sonnet 5.6 har Medel som eget förval där Sonnet 5 hade Hög.

---

### 2026-12-13 · Triagens Kandidat räknas inte som köpråd, och långa räntor följs med en räntefond

Triagekorten loggades som köpsignal (+1), så träffsäkerheten mätte dem mot index som om AI:n sagt Köp. Triagen väljer
bara vilka bolag som är värda en djupanalys, och det som ska mätas är om valen gick bättre än bolagen den valde bort
(`triageFollowUp`). Kandidat är därför neutral (0) i `DECISION_DIRECTION`, och äldre rader, som sparades med +1, läses om
ur åtgärden (`decisionDirection`) när vyn räknar. Raderna i databasen ändras inte. **Kostnad:** triagen får ingen
träffprocent i korten överst, bara jämförelsen med de bortvalda, som räknas först på knapptryck.

CIO-rådet om långa räntor följs nu upp. Yahoo saknar ett svenskt obligationsindex, så måttstocken är den mest ägda långa
räntefonden bland fondkandidaterna (`loadFundCandidates`), ur Avanzas fondgraf (`/_api/fund-guide/chart`). Andelsvärdet
är efter avgift, så rådet mäts lite strängare än mot ett index. Fonden kan bytas när ägarlistan ändras. Den heter i
tabellen. **Kostnad:** går Avanzas graf inte att hämta saknas raden.

Djupanalysens `horizon_months` används nu: utfallet mot index räknas också när utlåtandets egen horisont har gått
(`out.own` i `decisionOutcome`, kolumnen Egen horisont). Månaden räknas som 365,25 / 12 dagar.

---

### 2026-12-11 · ISK-skatten i siffror, och räntor och kassa bedöms efter skatt

Genomlysningen och slutsteget visste att ISK beskattas på värdet, men inte hur mycket, så en kort räntefond på ISK
jämfördes med ett sparkonto som om ingen skatt fanns. Nu står årets och nästa års schablonränta, skatten i procent
och fribeloppet i `clientFrame` (`ISK_TAX` och `iskTaxText` i `shared/profile.js`). Regeln: över fribeloppet ger en
räntefond på ISK räntan minus skatten, och ett sparkonto utanför ISK ger mer så länge räntan är lägre än
schablonräntan. AI:n vet inte hur stort ägarens samlade sparande är och ska säga att jämförelsen bara gäller det som
ligger över fribeloppet. Det beloppet skickas med flit inte. **Kostnad:** tabellen måste få nästa år varje december,
när Riksgälden har fastställt statslåneräntan. Glöms det bort används det senaste kända året, med årtalet utskrivet.

Samma dag fick genomlysningen och slutsteget `savings_rates`: räntan på Avanzas eget sparkonto (öppet anrop
`/_api/interest/interests/sparkonto`, effektiv ränta), statsskuldväxlar på tre månader och styrräntan. Sparkonto+ hos
samarbetsbankerna avvecklas och är inte med, och räntan på kontanter på ISK finns inte i Avanzas öppna data. Sparkontot
kan inte stå i orderlistan, så AI:n ska skriva i texten när det ger mer efter skatt än en kort räntefond på ISK.

Ägaren räknar pengarna på sparkontot som en del av sparandet, inte som en buffert vid sidan av. Min portfölj fick därför
fältet **Sparkonto utanför ISK** (`sparkonto` i inställningen `portfolio`). Det ingår i totalen, i Likvider, i risken och i
fördelningen mot profilen (`pfCash()`), men hålls isär från kassan på kontot i underlaget (`savings_account_sek`) och i
orderlistan, som säger hur mycket som ska flyttas från sparkontot när kassan på kontot inte räcker till köpen. Avanza har
inget öppet gränssnitt för saldot, så beloppet skrivs in för hand.

---

### 2026-12-10 · Ett slutsteg väger ihop sälj och köp, och räntor och guld väljs bland riktiga papper

**Slutsteget** (`js/final-step.js`, knappen ✦ Väg ihop köp och sälj i Min portfölj) körs efter djupanalyserna. Det får
portföljen, den senaste genomlysningens åtgärder med målvikter, djupanalysernas senaste utlåtande per bolag från de
senaste 45 dagarna och profilen. Det ger en orderlista som appen räknar på samma sätt som genomlysningens. Genomlysningen
körs innan kandidaterna finns, så tidigare bestämde inget steg vad som skulle säljas för att köpa, eller hur stort
varje köp skulle bli.
- **Appen prövar köpen.** Ett nytt bolag stryks om djupanalysen inte sa Köp, eller om kursen är över ingångsnivån
  (`deepCandidates`). Ett Avvakta räknas som Köp när kursen har nått nivån. Modellen ser samma prövning som
  `can_buy_now`. Det är samma princip som triagen: modellens val kontrolleras mot det som faktiskt prövats.
- **Bara Min portfölj, och bara med profil.** Steget handlar om storlek och pengar, och de gränserna finns bara i
  profilen.
- **Egen modellrad och egen källa i beslutsloggen** (`app-final`, `rebalance`), så att kostnaden och utfallet syns för
  sig. Köp som appen strök loggas inte.

**Fondkandidaterna** (`shared/funds.js`, `js/funds.js`) är de mest ägda räntefonderna i kronor ur Avanzas fondlista,
fem per tillgångsslag, och Avanzas fysiska guldcertifikat som Yahoo har kurs på. Räntefonderna delas upp med samma
regel som innehaven (`rateClass`), så att ett köp räknas till samma tillgångsslag före och efter affären. Genomlysningen
och slutsteget får välja bland dem, och appen känner igen namnet: en fond köps för ett belopp utan courtage, ett
guldcertifikat för hela antal. Tidigare skrev genomlysningen "Välj fond" eller ett påhittat fondnamn.
- **Antal ägare hos Avanza** avgör urvalet, inte avkastning eller avgift. Det ger de fonder svenska sparare faktiskt
  använder, och modellen väger avgift och risk själv.
- **Guld finns inte som vanlig fond hos Avanza.** Fondlistans "Ädelmetaller" är gruvbolag. Guldcertifikaten handlas i
  euro på Xetra, och Avanzas data saknar deras avgift. Modellen får veta det.
- **Profilen styr:** säger den att råden bara får gälla aktierna skickas inga kandidater.

**Kostnad:** fyra anrop mot Avanzas fondlista och upp till tjugo mot certifikaten, en gång per dygn. `/api/avanza`
släpper därför igenom fondlistan och certifikatens detaljer. Slutsteget är ett AI-anrop till per ombalansering.

---

### 2026-12-10 · Djupanalysen får sina jämförelser av appen, och uppföljningen räknas i kronor

**Djupanalysen:** de historiska multiplarna räknas nu även när bolaget rapporterar i en annan valuta, med växelkursen
vid varje bokslut (`shared/deep.js`). Appen räknar snittmultiplarna och kursen där dagens P/E, EV/EBITDA och FCF-yield
skulle möta snittet. Modellen ska utgå från dem för ingångsnivån i stället för att räkna fram egna kursnivåer.
Jämförelsebolagen hämtas ur screenern: de största i samma bransch bland dem som går att handla, med samma omräknade
nyckeltal som triagen. Modellens egen kunskap om kollegor är kvar men ska märkas. Underlaget har också branschens
råvara, nästa rapport och aktien mot en global indexfond i kronor. Utlåtandet har ingångsnivå och horisont, och de
sparas i `ai_decisions`.

**Uppföljningen** (`shared/track.js`) räknar varje utfall i kronor, även indexets. Jämförelseindex väljs efter vad
papperet är: fonder mot världsindex eller sin marknad, guld mot guldpriset, räntefonder utan index. Tidigare valdes det
på tickerns ändelse, och en global fond jämfördes med OMXS30. Ett äldre beslut får det nya indexet när vyn räknar.

**Två nya uppföljningar:**
- **CIO-råden per tillgångsslag** mot den svenska 3-månadersräntan, ur motorns sparade råd. Varje dags råd räknas för
  sig. Det gör att ett råd som gällt länge väger tyngre, vilket är rätt eftersom det också styrt fler beslut. Långa
  räntor följs inte upp: Yahoo har inget svenskt obligationsindex, och ett amerikanskt i kronor mäter mest dollarn.
- **Triagen mot bolagen den valde bort**, ur bruttolistan som sparas med triagen. Det räknas bara på begäran, eftersom
  det kräver kurser för upp till 150 bolag per triage.

**Kostnad:** djupanalysen gör några fler anrop mot Yahoo (jämförelsebolagen, valutor, världsindex och råvaran). Utan
de nya kolumnerna i `ai_decisions` sparas ingångsnivån bara i webbläsaren, och vyn säger till.

### 2026-12-08 · Appen räknar orderlistan och portföljens risk, och alla steg får samma marknadsdata

**Orderlistan:** modellen anger en målvikt per innehav, och appen räknar antal, belopp, avgift och kassa
(`shared/orders.js`). Det följer beslutet 2026-07-11 att appen räknar och AI:n tolkar. Målvikten gäller portföljen
efter affärerna med månadens sparande inräknat, så att allt blir 100 % och texten stämmer med tabellen. En åtgärd som
inte går att räkna eller är mindre än profilens minsta affär stryks och visas med skälet. Den rättas aldrig i
tysthet. Listan sparas som text med genomlysningen, eftersom kurserna är andra i morgon. BEHÅLL loggas inte längre i
AI:ns träffsäkerhet: varje innehav har nu en post, och de räknades ändå varken som träff eller miss.

**Risken** (`shared/risk.js`) är vad dagens innehav hade gjort de senaste fem åren, i kronor. Tidigare bad prompten om
ett värdetapp utifrån VIX och SKEW, och modellen hittade på siffran. Tre val:
- **Dagens vikter hela vägen bakåt,** inte dagens antal aktier. Annars väger det som stigit mest nästan inget när det föll.
- **Tvåveckorsperioder** för svängningar och känslighet. Dag för dag ser en global indexfond ut att bara följa
  världsindex till 80 %, eftersom den prissätts före New Yorks stängning.
- **Tillgångsslaget ersätter saknad historik** (världsindex, guld eller stillastående räntor). Andelen egna kurser visas
  när den är låg.

**Kostnad:** fem år rymmer ingen krasch. Därför visas också vad portföljen väntas tappa om världsindex faller 30 %, som
det gjorde i kronor våren 2020. Det är en rak uppräkning av känsligheten, inte en prognos.

**Marknadsdatan** i genomlysningen och djupanalysen är samma block som CIO-analysen bygger på (`marketBlock`), i stället
för egna uttag. Djupanalysen får inte längre motorns dagliga risktext. Den var en andra åsikt bredvid CIO-direktivet.

**Yahoos valutakurser** är dagens öppning, alltså gårdagens stängning. `fetchSparkSeries` flyttar dem till handelsdagen
före. Det prövades mot kvoten mellan AstraZeneca i Stockholm och i London, som stänger samtidigt.

**Djupanalysens bokslutshistorik:** Yahoo levererar inte längre omsättning, EBITDA, vinst per aktie och antal aktier i
serien, så alla historiska multiplar var tomma. De räknas nu ur rörelseresultat, avskrivningar och antalet aktier vid
årets början och slut. Antalet jämförs med dagens börsvärde, eftersom ett depåbevis kan motsvara flera aktier.

---

### 2026-12-08 · Investerarprofil, och rollerna arbetar för en privatperson i stället för en fond

**Rollerna:** genomlysningen, triagen och djupanalysen var skrivna åt en "absolutavkastande fond", en
"institutionell fond" och en "hedgefond", alla utan mandat. Varje körning hittade därför på sin egen horisont,
sitt eget kassamål och hur små affärer som var värda att göra. Nu arbetar de för en svensk privatperson, med
samma klient på samma plats i systemprompten som i CIO-analysen (`clientFrame` i `shared/profile.js`). Rubriker,
ton och regler är oförändrade. Principen från 2026-10-03 gäller i övrigt. Den bröts för att ett tillägg i
användarmeddelandet hade gett modellen två uppdragsgivare som säger emot varandra.

**Profilen är privat och CIO-analysen publik** (`cio_analysis` går att läsa utan inloggning). Motorn får därför
aldrig se profilen, och CIO-analysen fortsätter att ge råd i ord. Appen räknar om orden till procent
(`profileTargets`): normalläget flyttas åt det håll analysen råder, inom det spann profilen tillåter. Det ersätter
planen på ett kassaintervall i CIO-analysens block. **Kostnad:** var inom spannet portföljen ska ligga avgör
modellen fortfarande själv.

**Räntor och kassa har ett gemensamt mål.** En kort räntefond och pengar på kontot gör samma jobb. Med skilda mål
hade en flytt mellan dem sett ut som en avvikelse.

**Belopp** (minsta affär, sparande och målen i kronor) går bara till genomlysningen, som föreslår affärer. Triagen
och djupanalysen får horisont, risk och procent. AI-fonder och modellportföljer har egna mandat och får ingen
profil.

**Avgifterna** räknas i den courtageklass som är billigast för beloppet (`shared/fees.js`), eftersom klassen går
att byta när som helst. **Kostnad:** priserna står i koden, för Avanzas prislista går inte att läsa som data. De
måste kontrolleras för hand när listan ändras.

---

### 2026-12-08 · Fonder räknas efter sitt innehåll, och portföljen följer med till triagen och djupanalysen

**Innehållet:** varje innehav delas upp i tillgångsslag, sektorer, valutor och bolag (`shared/holdings.js`).
Tillgångsslagen heter som CIO-analysens råd, så att de går att ställa mot varandra. Tidigare räknades en fond
som "okänd sektor" och en kort räntefond inte som likviditet, och modellen fick gissa vad fonderna innehöll.

**Källorna:** Avanzas sök på ISIN säger vad innehavet är, och fondguiden ger kategori, sektorer, länder och
de 25 största innehaven. Yahoo ger aktie- och räntedelen för fonder och ETF:er. Båda behövs: Avanza skiljer
korta räntefonder från långa, och bara Yahoo har aktiedelen i en blandfond. Uppgifterna sparas i webbläsaren i
30 dagar. **Kostnad:** ett inofficiellt API till att bero på. Svarar det inte klassas innehaven ur Yahoos
uppgifter, och det som inte går att klassa visas som okänt i stället för att gissas.

**Ägda bolag känns igen på namnet,** inte på ticker eller ISIN. Ett depåbevis har både en annan ticker och en
annan ISIN än hemmaaktien, och screenerns rader saknar ISIN. Nyckeln stämmer för 256 av de 257 vanligaste
bolagen i 392 fonder. Hela nyckeln måste vara lika, så att Volvo och Volvo Cars hålls isär.

**Triagen och djupanalysen får portföljen i procent,** aldrig i kronor eller antal. De behöver veta vad som
väger tungt, inte hur mycket pengar det är. Krysset "Väg in" stänger av det. Kom filtren från en genomlysning
av en modellportfölj eller AI-fond är det den portföljen som räknas.

**Djupanalysen tillämpar CIO-direktivet** i stället för att härleda ett eget makroläge ur samma siffror, vilket
kunde ge två motstridiga svar samma dag. Dess Köp/Avvakta/Sälj gäller fortfarande aktien i sig, inte om den
passar portföljen. Annars skulle uppföljningen i AI:ns träffsäkerhet mäta två saker på en gång.

---

### 2026-12-08 · CIO-analysen får ett minne, och råden sparas i fast form

**Råden i fast form:** analysen avslutas med ett dolt JSON-block (`<allocation>`): regim ur en lista på
sju, omdöme per tillgångsslag, dollarsäkring och sektorer ur screenerns lista (`shared/sectors.js`). Utan
det fick samma läge ett nytt regimnamn varje dag, och den tredje sektorn byttes så ofta att ett endagsråd
kunde styra en hel triage. Blocket sparas i `cio_analysis.snapshot`, inte i en egen kolumn, så att inget
behöver köras för hand i Supabase. Går det inte att läsa sparas analysen ändå, men utan minne.

**Minnet:** nästa analys får förra analysens råd och tolv marknadsnivåer, inte texten. Texten hade låst
modellen vid gårdagens resonemang. Utan nivåerna hade den fått gissa vad som rört sig, och det var så de
påhittade lägena uppstod ("ner från tidigare övervikt" om guld som aldrig var övervikt). Vad som ändrats
räknas av koden genom att jämföra två block. Modellen står bara för skälen. Instruktionerna ligger i
användarmeddelandet, och systemprompten är orörd.

**Hur länge ett råd gällt** räknas i de tio senaste dagliga analyserna. Genomlysningen och triagen får
veta att ett råd som gällt i färre än tre är nytt och inte ensamt ska motivera en affär.
**Kostnad:** räkningen börjar först när det finns fem analyser med block.

**Kassan anges aldrig i procent** förrän det finns en investerarprofil. Modellen uppfann annars en egen
normalportfölj att räkna mot, olika från dag till dag. *(Profilen finns sedan samma dag, men analysen är publik.
Procenten räknas därför i appen, se posten om investerarprofilen.)*

**Rubrikerna:** en nyhet är marknadsbred om den inte gäller något bolag, gäller minst tre eller har ett
marknadsinstrument som ticker. Bara "utan bolag" hade sorterat bort Bank of Japans räntehöjning, som var
taggad med USD/JPY och bankaktier. Artiklar om samma händelse slås ihop på första meningen.
**Kostnad:** bolagsnyheter kommer med först när de marknadsbreda tar slut.

**Räntorna** i `/api/rates` sparas i Cloudflares datacenter. Riksbanken nekar täta anrop, och då kom
underlaget utan svenska räntor. Nu används senast kända värde, högst tre dagar gammalt och med sitt datum.

---

### 2026-12-08 · Flera filteruppsättningar, triagen får välja färre, valbar CIO-analys, egna inställningar i molnet

**Filter:** genomlysningen får föreslå upp till fyra filteruppsättningar (`sets` i
`<screener_config>`) i stället för en. Banker behöver andra trösklar än verkstadsbolag, och med en enda
uppsättning slogs kraven ihop. Yahoo saknar EV/EBITDA och fritt kassaflöde för banker, så de filtren tog
bort alla banker även när genomlysningen bad om just banker. Underlaget säger nu det i klartext. Sparade
genomlysningar i det gamla formatet går fortfarande att använda.

**Triagen:** "exakt N bolag" är "högst N, starkaste först", och modellen får svara att inget håller.
Bruttolistan är alltid de största efter börsvärde, oavsett hur tabellen är sorterad, så att urvalet inte
beror på senaste klicket. Banker och försäkringsbolag bedöms på P/B, ROE och P/E. Hela bruttolistans
tickers sparas med triagen, för att valen ska kunna jämföras med det som valdes bort.
**Kostnad:** små bolag utanför de 150 största ses aldrig om filtren är vida.

**Systemprompterna** för genomlysningen och triagen är ändrade i de delar som styr svarsformatet.
Principen från 2026-10-03 (systemprompten är ordagrann, tillägg görs i användarmeddelandet) gäller i
övrigt. "Exakt N" och ett format med en uppsättning går inte att motsäga i användarmeddelandet utan att
modellen får två olika order.

**CIO-analysen** som styr går att välja: den nyaste, motorns dagliga eller din egen. Är den äldre än en
gräns (3 dagar som standard) frågar appen innan något AI-anrop görs. Ingen hård spärr, för en äldre
analys kan vara rätt val när marknaden är stängd.

**`user_settings`** (`supabase-user-settings.sql`) håller kassan, importdatumet, Avanzas värden vid
importen och CIO-valet. En rad per nyckel med ett JSON-värde och en tidsstämpel, så att nästa inställning
inte kräver en ny tabell. Nyast gäller när två enheter skiljer sig åt. Jämförelsen med Avanzas värden görs
bara importdagen, eftersom vanliga kursrörelser annars ser ut som felaktiga tickers.

**Forward P/E och P/B** räknas om när Yahoo har delat kursen i kronor med ett tal i rapportvalutan (Nordea
i Stockholm: forward P/E 132 i stället för 11,7). Yahoo säger inte vilken valuta som använts, så den
avgörs mot ett tal utan valuta: forward P/E mot P/E, och P/B mot P/E × ROE. Regeln prövades på 156 bolag.
P/B kunde fastställas för 127 av 151, resten lämnas tomma. **Kostnad:** faller vinsten till under en
tredjedel i ett bolag där en enhet rapportvaluta är runt tio kronor kan forward P/E rättas av misstag.

**Yahoos crumb** delas mellan Cloudflares maskiner via Cache API (`functions/lib/yahoo-auth.js`). En
maskin som Yahoo stryper kan låna en annans i stället för att svara med tomma nyckeltal. Valt framför KV
för att slippa en bindning som måste sättas upp för hand. **Kostnad:** delningen gäller inom ett
datacenter.

---

### 2026-12-08 · Appen räknar om multiplar, kapade CIO-analyser sparas inte, luckor i underlaget syns

**Valuta:** när ett bolag rapporterar i en annan valuta än aktien handlas i räknar appen om EV,
EV/EBITDA, P/S och FCF-yield till handelsvalutan (`shared/valuation.js`). Yahoo delar börsvärdet i
kronor med EBITDA i dollar, så AstraZeneca i Stockholm fick EV/EBITDA 144,6 i stället för 15,0, och
talet gick vidare till AI-triagen och djupanalysen. Principen är densamma som 2026-07-11: appen
räknar, AI:n tolkar. Saknas växelkursen eller ett av talen blir multipeln tom, och underlaget säger
varför. **Kostnad:** P/B utelämnas för de här bolagen. Yahoos eget kapital per aktie är ibland i
rapportvalutan och ibland i handelsvalutan, så felet går inte att räkna bort. *(Ersatt samma dag: det
går att avgöra vilken valuta det är, se posten ovanför.)*

**Kapade svar:** motorn sparar en CIO-analys bara om modellen själv avslutat den och sektion 7 finns
med. Annars ligger den förra kvar, och körningen blir röd i GitHub. Resten av AI-flödet följer den
senaste analysen, så en hel från i går är bättre än en halv från i dag. I appen sparas även ett kapat
svar, eftersom du har betalat för det, men en kapad CIO-analys används inte som direktiv. Taket för de
långa analyserna är 32 000 tokens, och 64 000 på Extra hög och Max, i både appen och motorn. Det gamla
taket i motorn, 16 000, var nära att nås redan första natten med Sonnet 5.5 (15 246 tokens).
Kostnaden loggas innan svaret tolkas.

**Luckor:** `missing_data` i CIO-underlaget räknar upp det som inte gick att hämta. Listan visas på
kortet, loggas av motorn och ska stå som en egen rad i analysen. Amerikansk inflation hade saknats i
varje analys sedan mitten av november utan att det märktes, och sex av dem tog i stället en siffra ur
en veckogammal megatrendtext. Instruktionen ligger i användarmeddelandet, systemprompten är orörd.

**Söndagar:** CIO-analysen vilar på söndagen om lördagens körning gick. Lördagens analys har redan
fredagens stängningskurser. En ny på samma siffror tillför inget, och den 8 november gav den ett annat
sektorråd än dagen före. **Kostnad:** söndagens nyheter kommer med först på måndagen.

---

### 2026-12-06 · Supabase startar motorn på exakt tid, priskontroll mot Anthropics prissida

**Starttid:** GitHubs schemaläggning startade 05:17-körningen 9–13 timmar sent. Nu startar Supabase
(`pg_cron` + `pg_net`, `supabase-engine-cron.sql`) workflowet 05:17 UTC via GitHubs API. En
fine-grained token med bara Actions-behörighet ligger krypterad i Supabase Vault. GitHubs egna
tider ligger kvar som reserv. Valt framför cron-job.org för att slippa ett nytt konto och en
token hos en tredje part. **Kostnad:** tokenen går ut (högst ett år). Då faller motorn tillbaka på
GitHubs sena tider tills SQL:en körs igen med en ny token.

**Priskontroll:** modellkollen läser nu också `pricing.md` (Markdown-versionen av prissidan) och
jämför in-, ut- och cachepriser samt Haiku 5.5:s pris för långa prompter med `shared/ai-models.js`.
En skillnad ger ett ärende per modell och prisnivå. En sida som inte går att tolka ger ett eget
ärende i stället för påhittade skillnader. Kolumnerna hittas via rubrikerna, inte via sin position.

---

### 2026-12-06 · Reddit stängs av som källa, Yahoos RSS byts mot rubrikflödet

**Reddit:** `/r/<forum>/new.rss` har gett 404 på alla tre forumen i varje körning sedan
2026-11-18. Samma svar kommer från en vanlig bredbandsanslutning, med kvoten
`x-ratelimit-remaining: 0` redan vid första anropet. Reddit har alltså i praktiken stängt RSS utan
inloggning. Adaptern är borttagen ur `SOURCES` men finns kvar, som GDELT. Det sparar också ungefär
en minut per körning, eftersom adaptern väntade 20 sekunder mellan forumen.

**Yahoo:** `finance.yahoo.com/news/rssindex` har gett 404 sedan början av november. Den har
ersatts av `feeds.finance.yahoo.com/rss/2.0/headline` för S&P 500, Dow, Nasdaq och OMXS30, som ger
färska rubriker kring indexen. WSJ Markets (`feeds.a.dj.com`) togs också bort. Flödet svarar men
har inte uppdaterats sedan januari 2025, så alla artiklar sorterades bort som gamla utan någon varning.

**Kostnad:** forumsignalen, alltså att ett bolag plötsligt diskuteras, finns inte längre. Att återuppta
den kräver Reddits OAuth-API, som kräver manuellt godkännande, eller ett annat forum.

---

### 2026-12-05 · Modellkollen larmar via GitHub-ärenden när Anthropic släpper eller tar bort modeller

Vid varje körning hämtar motorn Anthropics modellista (`GET /v1/models`, gratis) och jämför den
med `shared/ai-models.js` (`engine/lib/models-check.js`). En ny modell, alltså en modell som
saknas i katalogen och är nyare än katalogens nyaste, ger ett GitHub-ärende. Det ger dig ett mejl.
Samma sak händer om en modell som någon analys använder har försvunnit. Resultatet sparas i
`ai_model_check` och visas på AI-kostnader.

**Varför ärenden och inte automatisk inläggning:** en ny modell behöver pris, beteende i API:et
(till exempel om den tillåter tvingat verktyg) och en bedömning av vad den passar till. Det kräver
omdöme. Ärendet innehåller allt som behövs för att lägga in den för hand.

**Kostnad:** workflowet har fått `issues: write`. Repot är publikt, så ärendena syns för alla (bara
modellnamn). Priser ingår inte, eftersom modell-API:et saknar dem. En kontroll mot prissidan är
uppskjuten.

---

### 2026-12-05 · Modell och tankenivå väljs per analys i appen – en gemensam modellkatalog

Varje AI-analys (motorns jobb och appens knappar) har nu en egen modell och tankenivå (effort),
vald på **AI-kostnader → Modeller per analys** och sparad i `engine_settings` (kolumnerna
`model`/`effort`). Motorn läser valen vid varje körning. Modeller, priser, vad API:et tillåter per
modell och rekommendationerna ligger i **`shared/ai-models.js`**. Tidigare fanns tre separata
pristabeller (appen, motorn, AI-fonderna), och modellerna var inskrivna i koden.

**Varför:** de nyare modellerna (Haiku 5.5, Sonnet 5.5, Opus 5.5, Fable 5.2) är bättre och oftast
billigare, men olika analyser har olika värde. Nyhetstriagen behöver en billig modell för stor
volym, medan portföljgenomlysningen bör få den bästa. Det valet är ditt, inte kodens. Samtidigt
rättades Sonnet 5:s pris till $2/$10. Introduktionspriset blev standardpris, så loggen hade räknat
50 % för högt sedan september.

**Kostnad:** Opus 5.5, Sonnet 5.5 och Fable 5.2 tillåter inte att ett verktyg tvingas fram
(`tool_choice: tool`). Där används `auto`, och prompten säger att verktyget alltid ska anropas.
Ett svar utan verktygsanrop blir ett fel för det dokumentet, inte för hela körningen. Haiku 5.5
behandlas likadant av försiktighet. Utan omkörd `supabase-engine-settings.sql` kör motorn
standardmodellerna, och valen sparas bara lokalt. De skickas upp automatiskt nästa gång sidan
öppnas inloggad och med kolumnerna på plats; vid skillnad gäller det nyaste valet (`aiChoicesReconcile`).
Tills dess markeras motorns rader med vilken modell motorn faktiskt kör (tillagt 2026-12-07,
efter att ett lokalt CIO-val aldrig nått motorn).

---

### 2026-11-21 · CIO-analysen skrivs för en svensk investerare på Avanza/ISK

CIO-analysen (motorns dagliga och knappen på Översikt, båda via `shared/cio.js`) var skriven ur
en global fonds perspektiv med amerikanska T-bills som riskfri ränta. Nu är klienten en svensk
privatperson som räknar i SEK: riskfri ränta = svensk 3-månaders statsskuldväxel, USA-räntor och
dollarn är signaler om världsläget, och en ny sektion **7. Så gör du i Sverige** översätter
allokeringen till sådant som går att köpa på Avanza, med valutarisk och valutasäkring.
Underlaget fick svenska statsskuldväxlar och statsobligationer (Riksbankens SWEA), EUR/SEK och
räntegapet USA–Sverige (≈ kostnaden för att valutasäkra dollar).

**Varför:** en dollarränta på 4 % säger inget om vad en kronsparare får. Amerikanska ränte-ETF:er
får dessutom inte säljas till privatpersoner i EU (PRIIPs), så råd som pekade dit gick inte att följa.

**Kostnad:** SWEA utan nyckel tål bara några anrop per minut, så de svenska räntorna hämtas med
två gruppanrop och bara på begäran (`/api/rates?se=1`), som senaste värde utan historik.
Sektion 7 visas överst på Översikt och följer med slutsatserna till portföljgenomlysning,
AI-triage och chatt.

---

### 2026-10-03 · AI:ns beslutslogg räknas fram i webbläsaren, inte av motorn

AI-triagen, portföljgenomlysningen och djupanalysen loggar varje rekommendation (åtgärd, kurs,
lokalt jämförelseindex och indexnivå) i `ai_decisions` (`supabase-ai-decisions.sql`; utan
tabellen bara lokalt). Vyn **AI:ns träffsäkerhet** räknar utfallet – sedan beslutet och vid
1/3/6 månader, mot index – ur Yahoos kurshistorik när den öppnas.

**Varför inte motorn (som först föreslogs):** historiken finns redan hos Yahoo, så ett dagligt
jobb som sparar kurser skulle bara duplicera den och vara ännu en sak som kan gå sönder.
Rekommendationerna hämtas ur maskinläsbara block (`<decision>`, `<decisions>`) som modellen ombeds
skriva i *användarmeddelandet* – systempromptarna är ordagranna och rörs inte. **Kostnad:**
utfallet räknas i aktiens egen valuta utan utdelningar, och vyn blir långsammare med många
beslut (en kurshistorik per ticker).

---

### 2026-10-03 · `index.html` uppdelad i klassiska skript i `js/`, inte ES-moduler

JavaScriptet (~5 800 rader) ligger nu i 16 filer i `js/` (en per flik/område + `common.js` för
delade hjälpfunktioner) och CSS:en i `css/app.css`. Filerna laddas som vanliga `<script src>` i
fast ordning och delar globalt scope; `js/init.js` laddas sist. Fortfarande inget byggsteg.

**Varför inte ES-moduler (som §13 i specen planerade):** moduler har eget scope, och HTML:en har
~175 `onclick="…"`-attribut som anropar globala funktioner — alla hade behövt skrivas om eller
exponeras via `window`. Klassiska skript gav samma vinst (mindre filer, tydligare ansvar) utan
att en enda rad logik ändrades. **Kostnad:** ordningsregeln — kod som körs direkt vid laddning
får bara använda det som definierats i tidigare filer — och beroenden syns inte som `import`.
**Skyddsnät:** `test/e2e/smoke.mjs` (Chrome headless, utan npm-beroenden) körs i `verify.mjs`
före varje deploy och fångar laddningsfel; `verify.mjs` kontrollerar också att varje fil i `js/`
är inlänkad.

---

### 2026-07-23 · Forum in via Reddits RSS, inte via API

Forumkällan blev `engine/sources/reddit.js` som läser `reddit.com/r/<sub>/new.rss`.

**Varför inte API:erna, som specen förutsatte:** StockTwits — det bästa formatet, med
bull/bear taggat per inlägg — tar inte emot nya API-registreringar medan de ser över
villkoren, och deras publika endpoint ligger bakom Cloudflares bot-skydd (svarar 200 med en
utmaningssida i stället för JSON). Reddits JSON-API ger 403 utan inloggning, och det
officiella API:t har stängt självregistreringen: nya nycklar kräver manuellt godkännande med
veckors väntetid. RSS var den enda vägen som faktiskt fungerade utan nyckel.

**Kostnad:** hastighetsbegränsningen är hård och per IP. **20 sekunders paus mellan flödena**
krävdes — vid 4s och 8s 429:ade två av tre subreddits. Det gör källan långsam (~2 min) och
sårbar för att moln-IP:n straffas hårdare, exakt det som fällde GDELT. Adaptern loggar och
går vidare i stället för att fälla körningen.

**Vad vi medvetet skjuter upp:** mentions-räkning per ticker (det är den mätbara
forumsignalen — *att* ett bolag diskuteras, inte vad som sägs), samt svenska forum som alla
kräver skrapning av JS-renderade sidor. Kartläggningen av vilka forum som lever och vad de
kräver ligger i `signal-pipeline-spec.md` §4.1 så att den inte behöver göras om.

---

### 2026-07-25 · Okänd-modell-detektering för AI-priser (i stället för att polla priser)

Priserna är hårdkodade per modell på två ställen (`AI_PRICES` i index.html, `PRICES` i
`engine/lib/anthropic.js`). När en modell utan känt pris används räknas kostnaden med
reservpriset ($3/$15) och **flaggas**: motorn loggar en varning (en gång per modell),
kostnadssidan visar en banner + ⚠ på raderna. `claude-sonnet-5` lades till i båda tabellerna.

**Varför detektering, inte automatik:** det finns ingen maskinläsbar pris-API att polla —
`/v1/messages` ger tokens men inte pris, `/v1/models` ger förmågor men inte pris, och att
skrapa dokumentationen är skört. Den verkliga driften är att en *ny modell* dyker upp med fel
reservpris; det går att fånga automatiskt utan känslig credential. Faktisk fakturerad kostnad
finns i Anthropics Admin-API men kräver en org-nivå-adminnyckel — bortvalt, samma avvägning
som Supabase-PAT:en. Priserna uppdateras för hand de fåtal gånger Anthropic ändrar dem;
flaggan säger till när det behövs.

---

### 2026-07-25 · AI-kostnader loggas centralt i en tabell, egen sida med tidslogg

Ny tabell `ai_usage` (kräver `supabase-ai-usage.sql`) som *varje* AI-anrop skriver till –
både motorn (bakgrund, `user_id=null`) och webbläsaren (on-demand, `user_id=auth.uid()`).
Ny sida "AI-kostnader": KPI:er (pengar, anrop, tokens in/ut, motor vs on-demand), dygnsgraf,
fördelning per kontext, och en tidslogg över när kostnaderna sker.

**Varför en gemensam tabell:** kostnaden uppstod på tre ställen med helt olika spårning –
motorn spårade **ingenting** (och är sannolikt den största posten, körs varje natt på allt),
on-demand fanns bara i sessionen (försvann vid omladdning), AI-fonden i sin egen logg. En
tabell ger en sanning och en tidslinje. Loggningen sker i respektive chokepoint
(`engine/lib/anthropic.js` + `aifunds.js`, samt `aiToolCall`/chatt i index.html).

**Robusthet:** kostnadsloggen är fire-and-forget – ett fel där (t.ex. saknad tabell) får
aldrig fälla själva AI-anropet eller pipelinen. Motorn varnar en gång och går vidare.

**Kostnad/avgränsning:** priserna är hårdkodade per modell (speglas i motorn och index.html –
två ställen att hålla i synk om Anthropic ändrar pris). SEK-omräkning är en grov konstant
(10,5). RLS: motorns rader är globalt läsbara, dina on-demand-rader ser bara du.

---

### 2026-07-25 · Enhetstester + pre-deploy-spärr, med Nodes inbyggda testkörare

`test/` kör med `node --test` (ingen `npm install` – repo:t ligger på Google Drive där npm
strular). `verify.mjs` syntaxkollar all JS + index.html:s inline-script och kör testerna;
`deploy.ps1` kör det före push och **avbryter vid fel**.

**Varför just detta:** den vanligaste verkliga bristen här är att Yahoo/Avanza ändrar
svarsformat – det fångar enhetstester inte. Men logikregression fångar de, och en sådan hann
redan slinka in (dubblettregeln slog ihop GOOG/GOOGL). Testerna täcker därför den rena logiken
(dubblettfilter i screener + motor); API-formkontroll får vara manuell. Spärren i deploy väger
tyngre än testerna själva – den gör att de faktiskt körs varje gång.

**Index.html testas inte** direkt: funktionerna är inte exporterbara utan att dela upp
enfilsupplägget, vilket vi valde att inte göra nu. `verify.mjs` syntaxkollar filen i stället.

**SQL-migrering:** valde detektering framför automatik. Motorn kollar att `earnings_calendar`
finns (annars tydligt "kör supabase-earnings.sql") och översätter det gamla-nyckeln-felet
(42P10) till ett handlingsbart meddelande. Full automatik via Management API valdes bort – den
hade krävt en bred, känslig Personal Access Token för något som händer sällan.

---

### 2026-07-24 · Rapportkalendern sparar en rad per (ticker, datum) så passerade rapporter blir kvar

Nyckeln i `earnings_calendar` ändrades från `(ticker)` till `(ticker, report_date)`.

**Varför:** Yahoos `v7/quote` ger bara bolagets **nästa** rapportdatum. Med `ticker` som
nyckel skrev nästa kvartals datum över det passerade vid varje nattkörning — så
"Senaste veckan"-vyn tömdes efter hand och lämnade bara Yahoos glesa USA-kalender. Passerade
datum går inte att hämta i efterhand (Yahoo har dem inte per ticker), så de måste sparas när
de fångas. Med sammansatt nyckel blir bolagets nya datum en **ny rad** och den passerade
lämnas orörd.

**Rensning:** passerade rader äldre än 35 dagar tas bort (håller senaste veckan/månaden, slänger
gammalt + Yahoos trasiga historiska datum – äldsta var från 2019). Framtida rader som inte
uppdaterats på 14 dygn tas bort = bolag som fallit ur universumet; passerade rader rör vi inte,
deras `updated_at` fryser med flit.

**Kostnad:** en företeelse att känna till – om Yahoo flyttar ett *uppskattat* framtida datum
(t.ex. 15→22 okt) får bolaget två framtida rader tills den gamla rensas efter 14 dygn. Sällsynt
och självläkande. Migreringen bevarar redan insamlade rader (in-place `alter`, ingen `drop`).

---

### 2026-07-23 · Rapportkalendern byggs av motorn, screenern visar bara Avanza-handlade bolag

Motorn bygger varje natt ett universum av bolag som går att handla via Avanza (Yahoos screener
per marknad, filtrerat på börskod) och slår upp nästa rapportdatum per ticker. Resultatet
(~1 800 bolag) skrivs till `earnings_calendar` i Supabase; appen läser en färdig tabell.
Samma börsfilter används i screener-proxyn, som dessutom slår ihop samma bolag noterat på
flera marknader.

**Varför:** Yahoos kalender-endpoint är oanvändbar som "alla bolag"-källa (se posten nedan),
och att fråga per ticker är för många anrop för att göra i webbläsaren vid varje sidvisning —
men helt rimligt en gång per dygn i motorn. Screenern hade samma grundproblem: utan
börsfilter fylldes toppen av CEDEAR:er och andra korsnoteringar (colombianska, chilenska och
argentinska listningar av amerikanska jättar), och samma bolag kunde förekomma ett dussin
gånger.

**Vad som filtreras:** bara primärbörser Avanza handlar på — Stockholm, Oslo, Köpenhamn,
Helsingfors, NYSE/Nasdaq/NYSE American/Arca, XETRA (inte Frankfurtgolvet), Paris, Amsterdam,
Bryssel, Milano, Madrid, Lissabon, London (inte IOB/Cboe UK), Zürich, Wien, Dublin, Toronto
(inte Cboe CA/CDR). A- och B-aktier behålls båda — de är olika papper med olika kurs.

**Kostnad:** ~19 screeneranrop + ~36 kursanrop per nattlig körning, och kalenderdatan är upp
till ett dygn gammal (rapportdatum sätts veckor i förväg, så det spelar ingen roll).
Screenerns "totalt antal bolag" blir en uppskattning eftersom filtret bara ser en del av
universumet — det markeras med `≈` i sidfoten. Marknadslistan bygger på vad Avanza handlade
när det skrevs; ändras utbudet måste listan uppdateras för hand.

---

### 2026-07-23 · Rapportkalendern hämtas från två källor

Yahoos kalender-API (`visualization`) ger listan över alla bolag i en period. Egna innehav
(bevakning + portfölj) hämtas dessutom var för sig via `v7/quote`, som returnerar nästa
rapportdatum per ticker, och vävs in i samma lista.

**Varför:** kalender-API:t har i praktiken ingen nordisk täckning — `region=se` ger 0 träffar,
och Ericsson saknades helt trots att bolaget rapporterar. `v7/quote` känner till samma datum
för `ERIC-B.ST`. En källa räcker alltså inte om nordiska innehav ska synas.
**Kostnad:** ett extra anrop per 50 egna tickers, och bolag man *inte* följer kan fortfarande
saknas om de ligger utanför kalenderns täckning. Det står i klartext under listan i stället
för att låtsas att listan är komplett.

**Mätt samma dag:** kalender-API:t är glesare än väntat. Ett helt år framåt gav 601 rader —
men bara **22 unika bolag**; resten är korsnoteringar av samma bolag på tyska, brittiska och
mexikanska börser. Apple saknas helt trots bekräftat datum 2026-07-30, och enskilda dagar
(24 juli, 22 juli) ger 0 träffar. Kalendern duger alltså inte som "alla bolag"-källa. Ett
riktigt bygge skulle utgå från ett eget universum (t.ex. screenerns största bolag per region)
och slå upp datum per ticker via `v7/quote` — inte gjort ännu.

Samma dag tillkom **Senaste veckan** (bakåtblickande period) med **kursreaktion** per rapport:
stängningen efter mot stängningen före, hämtad via `v7/spark` (dagskurser för många tickers i
ett anrop). Rapporttiden avgör fönstret — före öppning slår på rapportdagen, efter stängning på
dagen efter. Är tiden okänd spänner jämförelsen över hela rapportdagen, vilket också står i
UI:t så att siffran inte övertolkas.

---

### 2026-07-23 · Beslutslogg införd, specen uppdateras bara vid arkitekturändringar

Specdokumenten i `docs/` uppdateras automatiskt när en ändring rör arkitektur, hosting,
datakällor eller stänger ett öppet beslut — inte vid vanliga funktionstillägg och buggfixar.
Ingen manuell changelog över alla ändringar.

**Varför:** `spec-mall.md` §13 beskrev fortfarande Netlify femton commits efter migreringen,
vilket gör specen missvisande som beslutsunderlag. Samtidigt vore en handunderhållen changelog
en sämre kopia av `git log` som garanterat glider isär. Det som faktiskt saknas är *varför*,
inte *vad* — därav den här filen.

---

### 2026-07-13 · Rapportkalender: en rad per bolag, primärnoteringen vinner

Dubbletter (samma bolag på flera börser) slås ihop och primärnoteringen behålls.

**Varför:** Yahoos earnings-data listar varje notering separat, vilket gav samma rapport tre
gånger i kalendern. **Kostnad:** en sekundärnotering man faktiskt äger kan visas under
huvudtickerns namn.

---

### 2026-07-12 · AI-fondens omvärdering körs på servern, inte i webbläsaren

Omvärderingen flyttades till motorn (`engine/lib/aifunds.js`) med valbart intervall.

**Varför:** en fond som bara omvärderas när någon råkar ha fliken öppen är inte en fond.
Detta var första gången motorn användes till något annat än signalpipelinen — den är nu
generell infrastruktur för allt som måste hända utan att appen är öppen.
**Kostnad:** omvärderingarna dras på *din* API-nyckel, inte användarens. Därav
kostnadsspårningen per körning och KPI-kortet med totalsumman.

---

### 2026-07-11 · AI får aldrig räkna valuta själv

Appen räknar om alla belopp till SEK innan de skickas till AI:n, och normaliserar
minorvalutor (pence/cent → huvudvaluta).

**Varför:** portföljanalysen gav fel totaler när modellen gissade växelkurser, och
London-aktier blev ~100× för höga när pence tolkades som pund. Aritmetik och enheter är
appens ansvar; AI:n ska tolka, inte räkna.

---

### 2026-07-11 · Kostnadskontroll som designprincip för AI-anropen

Webbsök är opt-in, billigare modell som standard, kortare kontext, och "Analysera"-knapparna
förbereder analysen men väntar på ett explicit "Kör analys". Faktisk kostnad och tokens visas
per fråga.

**Varför:** ett oavsiktligt klick ska aldrig kunna kosta pengar utan att du sett det först.
Kostnaden ska vara synlig i stunden, inte upptäckas på fakturan.

---

### 2026-07-11 · Avanza-innehav klistras in, hämtas inte automatiskt

Portföljen importeras genom att kopiera tabellen från Avanza (Innehav → Inköpsinfo) eller
ladda upp en CSV. Tickers mappas mot Yahoo med ISIN som fallback.

**Varför:** Avanza har inget publikt konto-API. Alternativet vore att be om ditt lösenord,
vilket inte är aktuellt. **Kostnad:** manuellt steg vid varje uppdatering av innehaven.

---

### 2026-07-10 · Makrodata live från FRED och SCB, aldrig hårdkodat

BNP, inflation, kärninflation och arbetslöshet hämtas från FRED (US + Sverige) och svensk KPIF
från SCB:s PxWebApi 2.0.

**Varför:** hårdkodade makrovärden blir tyst felaktiga och är omöjliga att upptäcka i UI:t.
Hellre ett tomt fält än ett gammalt tal som ser aktuellt ut.

---

### 2026-07-09 · GDELT avaktiverad, RSS breddad istället

GDELT-adaptern byggdes men stängdes av; RSS-källorna utökades för att täcka samma bredd.

**Varför:** GDELT svarar 429 från moln-IP:n (GitHub Actions), inte från lokal körning.
Adaptern ligger kvar i `engine/sources/` och kan slås på igen om körningen flyttar.

---

### 2026-07-08 · Netlify → Cloudflare Pages

Webbhosten byttes; proxyerna portades till Pages Functions i `functions/api/` och anropen
gick från `/.netlify/functions/<namn>` till `/api/<namn>`. Se `cloudflare-migration.md`.

**Varför:** Netlifys kreditmodell stängde av produktionsdeploys när krediterna tog slut —
sajten kunde alltså gå offline av budgetskäl, inte tekniska. Cloudflares gratisnivå har ingen
sådan spärr (statiskt obegränsat, Functions 100 000 anrop/dygn).
**Kostnad:** ingen i praktiken — funktionerna använde bara standard-`fetch`, så porteringen
var mekanisk.

---

### 2026-07-08 · Två AI-vägar med olika nyckelmodeller, och en kaskad för att hålla nere kostnaden

*On-demand* (analysera en aktie) använder användarens egen Anthropic-nyckel från webbläsarens
localStorage. *Bakgrund* (motorn) använder din nyckel som secret i GitHub Actions. Motorns
nyheter triageras billigt först, och bara materiella händelser går vidare till djupanalys med
en dyrare modell.

**Varför:** on-demand-användning ska inte belasta dig, och nyckeln ska aldrig ligga på en
server vi måste skydda. Bakgrundsjobbet kan däremot inte be någon om en nyckel — det körs när
ingen är inloggad. Kaskaden finns för att en full analys av varje nyhetsflöde skulle bli
orimligt dyr.

---

### 2026-07-06 · Appen delas i två: tunn frontend + schemalagd motor

Dashboarden läser färdig data och renderar. En separat Node-motor (`engine/`) körs på schema i
GitHub Actions (dagligen 06:00 UTC), hämtar data, kör AI och skriver till Supabase.

**Varför:** daglig sammanfattning, larm och notiser måste hända *utan att appen är öppen*. Det
går inte i en ren klient-SPA. Detta är beslutet som allt annat i §13 hänger på.
**Kostnad:** två körmiljöer att hålla reda på, och trög data cachas i Supabase i stället för
att hämtas live.

---

### 2026-07-05 · Egen `rates`-funktion för centralbanksräntor

Fed, Riksbanken och ECB hämtas via en egen proxy från nyckelfria källor.

**Varför:** inget enskilt gratis-API täcker alla tre. Proxyn samlar dem och slipper API-nycklar
i klienten.

---

### 2026-06-20 · Yahoos inofficiella screener med sortering på serversidan

Screenern filtrerar hela Yahoo-universumet på sektor/industri/region med sidbladdring, och
sorterar server-side. Cookie/crumb-autentiseringen hanteras i proxyn.

**Varför:** sortering i klienten sorterar bara den laddade sidan, vilket ger fel svar på
"störst börsvärde". **Kostnad:** ett inofficiellt API till, och sorteringsfält som ibland
skiljer sig från det visade värdet (P/E-fallet) — därav efterjustering av den synliga sidan.

---

### 2026-06-17 · Supabase för auth och molnsynk, local-first i klienten

Google OAuth + tabeller med RLS. localStorage renderar UI:t direkt; molnet synkas i bakgrunden
när man är inloggad.

**Varför:** bevakningslistan ska följa med mellan enheter utan att vi driftar en egen backend.
Local-first gör att appen fungerar utloggad och känns omedelbar — molnet är en bonus, inte ett
beroende.

---

### 2026-06-16 · Svenska fonder via Avanzas inofficiella API

Fondsök, fondguide och grafer hämtas från Avanzas publika men odokumenterade endpoints.

**Varför:** det finns ingen gratis, öppen källa för svenska fonddata. **Kostnad:** kan sluta
fungera utan förvarning — men bara fondfunktionen faller då, resten av appen är oberoende.
Avanza blockerar inte hostens IP (kontrollerat).

---

### 2026-06-16 · Alla externa API-anrop går genom egna proxys

Ingen tredjeparts-API anropas direkt från webbläsaren.

**Varför:** i första hand CORS — Yahoo och Avanza tillåter inte browseranrop. I andra hand att
det blev snabbare, och att nycklar (FRED, Anthropic i motorn) kan hållas utanför klienten.

---

### 2026-06-15 · En enda `index.html`, inget byggsteg

Hela frontend är vanilla JS i en fil, med Chart.js och Supabase via CDN. Ingen bundler, inget
ramverk.

**Varför:** projektet ligger på Google Drive (G:\), där npm-installationer är opålitliga — och
en app utan byggsteg kan deployas genom att pusha en fil. **Kostnad:** filen är stor och växer.
Uppdelning i ES-moduler är medvetet uppskjuten tills UI-komplexiteten kräver det; ramverk
(React/Vite) ännu längre fram. Se `spec-mall.md` §13.
*Ersatt 2026-10-03:* filen är uppdelad i klassiska skript i `js/` (se posten överst).

---

## Beslut som ännu inte är byggda

- **Telegram som notiskanal** för prislarm och viktiga händelser (valt, inte implementerat).
  Larmen måste utvärderas server-side — i motorn eller via Supabase `pg_cron` — eftersom de
  inte kan bero på en öppen flik.
