# Én Port Halloran (Oppdrag 01)

Kampanjen spilles i én sammenhengende by. De sju kapitlene er bydeler i samme koordinatsystem, og alt du eier, ansetter og kjøper, blir med videre.

## Bydeler

| Kapittel | Bydel | Indeks |
|---|---|---|
| 1 | Foundry Street | 0 |
| 2 | Mercer Street | 1 |
| 3 | Canal Docks | 2 |
| 4 | Larkin Avenue | 3 |
| 5 | Orchard Street | 4 |
| 6 | Bank District | 5 |
| 7 | Kessler Heights | 6 |

- Byen bygges av `cityLayout()` i `packages/shared/src/data/city.ts`: et rutenett på 15×11 kvartaler, omtrent 122×90 ruter.
- En bydel er låst til kapitlet starter. `s.open` er en bitmaske over åpne bydeler.
- Låste bydeler er utenfor veisøket (`PathFinder.setOpen`), gir ingen inntekt, og rivalene handler ikke der. Klienten toner dem ned og viser «Opens in chapter N».
- Orchard Street og Larkin Avenue grenser ikke direkte til hverandre. Veien går gjennom Mercer Street.

## Varige merkelapper

- Bygninger får bydelen foran merkelappen: `mercer.ezio`, `orchard.dhq`. Grupper (`groups`) brukes når et mål gjelder flere bygninger.
- Personer (Petey, Mick, Dot, Victor) beholder sin egen merkelapp. Det finnes bare én av hver.
- Testen «points every goal of every chapter at something that is really there» sjekker at alle mål i alle kapitler peker på noe som finnes.

## Kapittelflyt (`packages/shared/src/cityCampaign.ts`)

1. `activateChapter`: åpner bydelen, henter inn kapitlets folk og bygninger én gang, setter mål og manus. Klokka fortsetter. Manusets tider regnes fra kapittelstart (`scheduleAt`). Rivalsoldater fra tidligere kapitler utover halve kapitlets tak sendes hjem.
2. `settleChapter`: betaler belønningen (minus forskudd), deler ut erfaring og skriver rapporten. Skjer bare én gang per kapittel.
3. `toSafehouse` / `toBriefing`: fasene `report → safehouse → briefing → mission`.
4. Forskudd fra onkel Tommaso (`advance`): én gang per kapittel, når du har under $250, eller mindre enn en bil koster og et mål krever bil. Det trekkes fra neste belønning.

**Dager** telles fra byklokka: `campaignDays(w) = camp.dayOffset + s.day`. Seks kapitler avsluttet samme dag gir fortsatt dag 1, og etter midnatt blir det dag 2. Hall of Fame bruker det samme tallet. En flyttet v1-lagring får `dayOffset`, så de gamle dagene beholdes.

**Regnskap:** `dailyBooks()` gir `{ places, gross, wages, net }` per dag. Kapittelrapporten, Businesses-fanen og netto i toppstripa bruker samme funksjon og samme format: «2 properties · $110 gross · $24 wages · $86 net a day». Places teller alle steder som tjener penger, også hovedkvarteret. Wages er lønn til aktive folk pluss bestyrere. Tallene er beregnet, ikke faktiske, og merkes «estimated».

**Kapittel 3** har målet «War chest: +$2,500 cash». Det teller vekst i saldo siden kapittelstart, minus forskudd fra onkel Tommaso. Kjøp, lønn og bøter trekker altså ned.

Rivalene utvider seg bare i kapitlets bydel (`World.focusDistrict()`). De slutter å ta ledige butikker når de eier taket sitt + 3 der, men kan fortsatt angripe deg der.

## Lagring

| Nøkkel | Innhold |
|---|---|
| `bg-city-v2` | Siste lagring: `{ v: 2, when, world, cam }` |
| `bg-city-cp-v2` | Sjekkpunkt ved kapittelstart. «Try again» går hit. |
| `bg-campaign-v1` | Gammel lagring. Leses bare, endres aldri. `migrateV1` flytter den inn i byen. |

- Lagring skjer hvert 30. sekund, når appen går i bakgrunnen og når siden lukkes.
- Er lagringsplassen full, beholdes forrige gode lagring, og spilleren får beskjed.
- Lagringen er 240–310 kB i kapittel 1–7.

## Grensesnitt (mobil liggende først)

- **Toppstripe:** penger og netto per dag, dag og klokke, bydelen kameraet står over, heat, rykte, fart og Overview.
- **Målpanel** oppe til venstre: kan felles sammen. Trykk på et mål for å finne det. Under leksjonene vises bare ett aktivt mål med kort tittel («Control 4 businesses 0/4») og «+N». Trykk på overskriften for å se alle. Hele teksten står i Goals.
- **Leksjonen i bygningskortet:** Er et bygningskort åpent, står leksjonens instruks øverst i kortet («Lesson 2 of 7: Press Extort…»), og boblen skjules. Den kommer tilbake når kortet lukkes.
- **Minikart** nede til venstre: felles sammen på telefon som standard. «Map» åpner hele bykartet.
- **Portrettstripe:** trykk for å velge, dobbelttrykk for å sentrere. Den ligger mellom minikartet og handlingslinja og kan rulles sidelengs. Skygger i kantene viser at det er mer. Testet med 8 folk og 4 biler ved 568×320, 667×375 og 844×390: alle nås, er minst 44 px og dekkes ikke av andre knapper.
- **Handlingslinje** med «More», og et kompakt bygningskort.
- **Overview** har fanene Crew, Businesses (med filtre), Herald og Goals.
- **Snur du telefonen til stående**, pauses spillet, og du får beskjed om å snu den tilbake.

## Kommandoer

- `npm test`: 55 tester, blant annet overgangen Foundry → Mercer, lagring, flytting av v1-lagring, forskudd og mål.
- `npm run autoplay -- --city easy normal hard --tries 3`: hele kampanjen i én by. Et tap går tilbake til sjekkpunktet.
- `npm run autoplay -- --each normal`: hvert kapittel for seg på det gamle, separate kartet.
- `--seed N` velger startverdi, standard 7. `FLOW=1` skriver pengestrømmen også for vunne kapitler.

## Test 02: transport fra Canal Docks

Testen «drives crates from Canal Docks…» i `city.test.ts` og en tilsvarende kjøring i nettleseren:

- En lastebil med 14 kasser kjører fra Pier 9 i Canal Docks til en speakeasy i Foundry.
- Spillet lagres og lastes inn mens bilen kjører. Etterpå er det samme bil, samme last og samme rute.
- Bilen kjører bare på åpne gater (0 punkter utenfor).
- Leveransen bokføres én gang: 14 levert, målet 10/10. Seks sekunder senere er tallet fortsatt 14.

## Automatisk spiller etter Test 02

Med målet «vekst i saldo» brukte den automatiske spilleren for mye på racketer i kapittel 3. Den sparer nå til krigskassa (startsaldo + forskudd + $2,500) før den starter flere racketer, men ansetter fortsatt opp til 6 folk.

| Lett, by | Startverdi 7 | 9 | 10 |
|---|---|---|---|
| Før Test 02 | 7/7 | 7/7 | 7/7 |
| Etter Test 02, før retting | 6/7 | 4/7 | 4/7 |
| Nå | 6/7 | 6/7 | 6/7 |

Kapittel 7 (drepe Victor Kessler) feiler også i den gamle versjonen med startverdi 8, så det er en svakhet i den automatiske spilleren og ikke i spillet. Normal stopper på kapittel 5 som før. Vanskelig kapittel 2 vinnes bare 1 av 3 ganger, også i den gamle versjonen.

## Test 03: hovedmeny, bygningskort og portrettstripe

- **Hovedmeny:** `Blood_Debt_Menu.css` fra testrapporten ligger nederst i `style.css`. På lave, liggende skjermer står logoen til venstre og knappene til høyre. Rekkefølge, grafikk og handlinger er uendret. Testet ved 568×320, 667×375, 844×390 og 932×430, med og uten lagret kampanje, og med 47 px simulert skjermutskjæring: alle 4 eller 5 menyvalg er synlige uten rulling.
- **Bygningskort:**
  - Gatenavnet i parentes fjernes fra tittelen når adressen allerede står under («Five-Cent Grocer (Canal St)» blir «Five-Cent Grocer»).
  - Tittelen holdes på én linje på lave skjermer.
  - Ved 568×320 er kortet tettere, og under en leksjon skjules adresselinjen.
  - Alle 508 bygningskort i kapittel 7 er sjekket ved tre skjermstørrelser: ingen knapperad klippes.
- **Portrettstripe:** En svak pil (›) ytterst til høyre vises når flere folk eller biler er utenfor skjermen. Den skjules når siste bil er synlig. Trykk på pila ruller videre.
- **Meldingen fra onkel Tommaso** skjules på telefon når et bygningskort er åpent, og på de smaleste skjermene når spillet er pauset. Ellers ble den klemt eller dekket. Meldingen står fortsatt i loggen hans.

## Kjøpte butikker

En butikk du kjøper (`b.how === 'buy'`), gir varige fordeler så lenge du eier den. Konstantene står øverst i `sim/world.ts`:

| Fordel | Verdi |
|---|---|
| Inntekt | +25 % (`BOUGHT_INCOME`), også for racketen bak fronten |
| Rykte hver morgen | +0,5 per kjøpte butikk, høyst +4 om dagen (`BOUGHT_REP`) |
| Lojal eier | Rivaler bruker 1/0,6 så lang tid på Extort eller Muscle in (`BOUGHT_RESIST`) |

Tar en rival butikken, forsvinner fordelene, fordi `how` da blir `takeover` eller `extort`. Kjøpsknappen viser «no heat · +rep · +25% $». Bygningskortet viser «bought: loyal owner», og inntekten per dag i kortet, i Businesses og i rapporten tar med tillegget. «How to play» forklarer forskjellen på de tre måtene å ta en butikk på.

## Slutthendelser (andre utviklingsrunde, del A)

Før: `tick` kjørte skriptet (`runScript`) før målene (`checkObjectives`). Et mål som både utløste en skripthendelse og ga seier, satte bare `obj:<id>`. Etter seieren stoppet `tick` tidlig, så hendelsen kjørte aldri (c4.o1 «MICK DOYLE FOUND DEAD», c6.o2 bankranet, c7.o1 Victor). Testene i `test/endings.test.ts` feilet med denne koden.

Nå:
- `checkObjectives` går gjennom målene til ingenting endrer seg mer, så et mål som låses opp av et annet i samme runde, sees med en gang (c5: hallen og safen).
- Tap kommer foran seier: et mislykket påkrevd mål eller tomt mannskap uten penger gir tap selv om siste mål ble nådd samtidig.
- Nye mål kjører sine skripthendelser før seieren, nøyaktig én gang (`fired`). Tidsstyrte hendelser kjører som før, til sin tid.
- Avslutter målet kapitlet, trykkes nyheten og lagres i `camp.endNews`. En bølge med nye fiender settes ikke ut på det stoppede kartet, men registreres som utgått i `camp.endSkipped`. `settleChapter` flytter begge inn i rapporten (`headlines`, `skipped`), som lagres i `lastReport`, så de vises også etter innlasting.
- Én nyhet per utfall: nyheter har `topic` (`kill:mick`, `rob:bank.bank`, `finished:D`). Kapittelets egen overskrift erstatter spillets første melding om det samme.
- Penger, premier og styrkeforhold i neste kapittel er ikke endret.

## Én beslutning fra Canal Docks til Larkin Avenue (andre utviklingsrunde, del B)

Kampanjeregler er versjonert i `camp.rules`. Nye kampanjer får versjon 2. Kampanjer uten `rules` (alle eldre lagringer) beholder de opprinnelige målene i kapittel 3 og 4. Kapitteldata for versjon 2 ligger i `ChapterDef.v2`, og `chapterRules()` velger riktig sett.

**Utviklerbryter:** `npx tsx scripts/autoplay.ts --city easy --rules 1` spiller gammel versjon fra samme startverdi. I nettleseren gir `?rules=1` i adressen gammel versjon for et nytt spill. Det finnes ingen innstilling i hovedmenyen.

**Tilstand:** `camp.deal` (`DealState`, se `sim/deal.ts`) holder kunde, hentested, krediterte kasser, kvittering, salgstimer per bar, kilder og Micks utfall. Den følger med i lagring og kapittelsjekkpunkt. Ny start av kapittel 3 gir en tom bestilling. Ny start av kapittel 4 beholder avtalen fra kapittel 3.

**Kapittel 3:**
- Påkrevde mål, i rekkefølge: en fungerende speakeasy med leder, bestillingen (kunde og hentested), 4 kasser til kunden, 4 salgstimer på rad med full lagerdekning.
- Destilleri og +$2 500 er valgfrie. Lastebilgaven og premien på $500 er uendret.
- Lossing går gjennom `creditUnload()` både manuelt og med fast rute. `delivered` teller alt, `credited` bare kundens kasser.
- Kunden låses ved første krediterte kasse. Kvitteringen skrives én gang. Blue Heron betaler $180 én gang, Dock Club gir en kilde til kapittel 4.
- Salgstimer registreres i `onHour` før lageret trekkes (20–03). Avbrudd, stengt bar eller tomt lager bryter rekken, midnatt gjør det ikke.

**Kapittel 4:**
- Ett påkrevd mål: Mick drept, eller Mick reist.
- Kilder: Dock Club-dørvakten (fra kapittel 3), Ezio i Mercer Street og nattportieren på Larkin Hotel. Spør med «Ask about the receipt» på bygningskortet. Gjentatt spørsmål gir ingenting.
- Ved 2/2 kan Mick slippes («Let Mick leave town», med bekreftelse). Han fjernes fra kartet uten dødsfall, XP eller nekrolog. Avisen, rapporten og første avsnitt i kapittel 5 følger utfallet.

**Grensesnitt:**
- I nye kampanjer viser målpanelet bare det aktive målet. Trykk på overskriften for å se alle.
- Bestillingen og kildene åpnes fra målet («Order slips» / «The receipt»). Spillet står på pause mens panelet er åpent og går tilbake til forrige fart etterpå.
- Testet ved 568×320, 667×375, 844×390 og 932×430 med 8 folk og 4 biler.

**Tester:** `test/deal.test.ts` (18 tester) dekker regnestykkene i oppdraget: 14 + 1 kasser, 2 + lagring + 2, feil sted, bytte av bar, rute, $290,16 og $322,40, salgstimer, pengemangel og de fire kombinasjonene gjennom starten av kapittel 5.

**Automatisk spiller (lett, startverdi 7/9/10):** Versjon 1 klarte 7/7, 4/7 og 4/7 kapitler, versjon 2 klarte 6/7, 7/7 og 6/7. Med versjon 2 ble kapittel 3 vunnet på dag 3–5 mot dag 6–10, fordi saldomålet ikke lenger er påkrevd. Spilleren tar alltid veien om å drepe Mick, så «Let Mick leave town» er bare prøvd i tester og i nettleseren.
