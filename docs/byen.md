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
- **Målpanel** oppe til venstre: kan felles sammen. Trykk på et mål for å finne det.
- **Minikart** nede til venstre: felles sammen på telefon som standard. «Map» åpner hele bykartet.
- **Portrettstripe:** trykk for å velge, dobbelttrykk for å sentrere.
- **Handlingslinje** med «More», og et kompakt bygningskort.
- **Overview** har fanene Crew, Businesses (med filtre), Herald og Goals.
- **Snur du telefonen til stående**, pauses spillet, og du får beskjed om å snu den tilbake.

## Kommandoer

- `npm test`: 50 tester, blant annet overgangen Foundry → Mercer, lagring, flytting av v1-lagring, forskudd og mål.
- `npm run autoplay -- --city easy normal hard --tries 3`: hele kampanjen i én by. Et tap går tilbake til sjekkpunktet.
- `npm run autoplay -- --each normal`: hvert kapittel for seg på det gamle, separate kartet.
