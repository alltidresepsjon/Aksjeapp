# 03 · Mobilstyring og grensesnitt – leveranse

Grafikk, ikoner, fonter og knappekomponenter er uendret. Endringene gjelder plassering, synlighet, rulling, styring og informasjon.

## Hva fantes fra før, og hva er endret

| Område | Fantes fra før | Endret eller nytt nå |
|---|---|---|
| Toppfelt | Meny, penger, Heat, klokke, fart 1×/2×/3×, Overview | Målet står inne i høyre gruppe. Fartsknappene er samlet bak den aktive farten ved ≤999 px. Bydelsnavnet skjules ved ≤999 px. |
| Portrettrad | Rad med personer og biler (`#strip`) | Raden er maks 300 px på lave skjermer, og tom plass i raden blokkerer ikke kartet. Statusbrikke (IDLE/BUSY osv.) erstatter emoji. Pil for mer innhold. |
| Handlinger | Kontekstpanel (`#ctx`) | Maks fire primærknapper inkludert More, med samme komponenter. |
| Bygningskort | Kort med mange knapper | Ledig bygg: Go here, Buy, Extort og More. Eget bygg: Go inside / guard, Manage og Locate. Kortet viser åpningstider. Målpanelet skjules mens kortet er åpent på smale skjermer. |
| Bevegelser | Trykk, dra, knip | Nye terskler: trykk, dobbelttrykk innen 280 ms (sentrerer), hold i 450 ms (detaljer, én gang), 10 px slingringsmonn. |
| Grupper | Flervalg | Grupper lagres per kampanje (med ID-er). Henting hopper over arresterte og ikke tilgjengelige medlemmer. |
| Taktisk pause | Pause | **Nytt:** ordrer gitt under manuell pause legges i en plan med nummererte, stiplede linjer på kartet. Planen kan angres, fjernes enkeltvis og tømmes. Den sjekkes mot saldoen og kjøres én gang ved Play eller fartsvalg. Den lagres med kampanjen. |
| Bykart | Stort kart og minikart | **Nytt:** seks lag (Territory, Economy, Supply, Crew, Heat, Missions) med forklaring. Trykk viser et sammendrag med «Show on map». Dobbelttrykk på minikartet åpner bykartet. Synligheten er den samme som før. |
| Zoom | Zoom | Navn på nivået vises kort: Empire, Tactical eller Street. |
| Varsler | Logg hos rådgiveren | Varslene er delt i Critical og Important. Like varsler samles. Hvert problem varsles én gang til det er løst. Automatisk pause er valgfri per kategori og av som standard. |
| Overview | Crew, Businesses, Herald, Goals | Fanene er The Family, Businesses, Garage, The Books, Intelligence og Goals. Valgt fane, filter og rulleposisjon huskes. |
| Byliv | Forbipasserende og biler | Menyvalget «City life: Full/Calm» viser en tredjedel av folkene. Det følger «redusert bevegelse» som standard. Ingen forbipasserende ved Empire-zoom. |

Historie, økonomi, priser, tidsfrister, vanskelighetsgrad, kamp og opplåsing er ikke endret.

## Test på under fem minutter (mobil liggende, eller 844×390 i nettleseren)

1. Trykk «Continue your campaign».
2. Trykk Nico i portrettraden og så en gate. Han skal gå dit, og bare én ordre skal sendes.
3. Sveip portrettraden helt til siste bil. Utvalget skal ikke endres.
4. Hold på et portrett. Detaljene skal åpnes én gang.
5. Dobbelttrykk på et portrett. Kameraet skal sentrere på personen.
6. Trykk pauseknappen og gi tre ordrer, for eksempel to bevegelser og et kjøp. Planen vises til venstre med tall på kartet. Trykk Undo, og deretter Play. Ordrene skal utføres og farten gå tilbake til den du hadde.
7. Dobbelttrykk på minikartet. Bla gjennom de seks lagene og trykk et sted. Velg «Show on map».
8. Åpne Overview og bla gjennom fanene. Åpne en bedrift, trykk Locate og gå tilbake. Samme fane og filter skal være valgt.
9. Velg flere personer med Box. Åpne menyen og prøv «City life: Calm».

## Ledig kartareal (målt som unionen av alt som dekker eller blokkerer kartet)

| Skjerm | Før, ingen valgt | Før, én valgt | Etter, ingen valgt | Etter, én valgt |
|---|---|---|---|---|
| 568×320 | 52,4 % | 52,1 % | 63,4 % | 63,4 % |
| 667×375 | – | – | 69,9 % | 70,1 % |
| **844×390** | **61,6 %** | **61,6 %** | **75,9 %** | **75,7 %** |
| 932×430 | – | – | 79,6 % | 79,5 % |
| 1024×768 | – | – | 86,9 % | 87,0 % |
| 1366×768 | – | – | 89,3 % | 89,2 % |

Kravet om minst 75 % ved 844×390 og større er oppfylt. Under 844 px har trykkflater og lesbarhet fått forrang.

Målingene etter endringen ble gjort før de siste rettingene av piler, kortet og minikartplasseringen. Disse rettingene flytter elementer, men gjør dem ikke større.

## Testresultater

### Gjennomført, automatisert i Chromium med berøringshendelser

| Test | Resultat |
|---|---|
| 01 Ny kampanje og Continue, gammel lagring | Bestått ved alle seks skjermstørrelser |
| 02 Opplæring: første portrett og Extort kan trykkes, ingenting blokkerer | Bestått ved alle seks |
| 03 Nico til en gate, nøyaktig én ordre | Bestått ved 568, 844 og 1366 |
| 04 Sveip, hold, dobbelttrykk | Bestått ved 568, 844 og 1366 |
| 05 Gruppe: lagre, laste og hente, der én er arrestert | Bestått ved 568, 844 og 1366 |
| 06 Dra og knip uten feilordre | Bestått ved 568, 844 og 1366 |
| 07 Pause ved 2×: plan, 30 s frosset klokke og saldo, angre, lagre og laste, utføre én gang, tilbake til 2× | Bestått ved 568, 844 og 1366 |
| 08 For lite penger: planen avvises før den utføres | Bestått ved 568, 844 og 1366 |
| 09 Minikart: kamerahopp uten at noen flytter seg, seks lag | Bestått ved 568, 844 og 1366 |
| 10 Varsler: ett varsel per tomt lager, nytt først etter påfyll, pause holder | Bestått ved 568, 844 og 1366 |
| 11 The Family / Overview: faner, finn en bedrift og gå tilbake | Bestått ved 568, 844 og 1366 |
| 12 Vedvarende by: fire kasser i bilen, lagre og laste, registrert én gang | Bestått |
| 13 Opptatt skjerm: $1 234 567, 15 personer, fire biler, mål og varsel uten overlapp | Bestått ved alle seks |
| 15 Visuell regresjon: kortknapper og menyknapper piksel for piksel | Bestått etter tilbakeføring |
| `npm test` (82), `npm run typecheck`, `npm run build` | Bestått |

Ved test 15 endret menyknappen høyde fra 41 til 36 px, og Overview ble vist som ikon ved ≤999 px. Begge deler er tilbakeført.

Bevisste endringer:
- Statusbrikken på portrettene erstatter emoji.
- Fartsknappene er samlet bak den aktive farten.
- Minikartet foldes inn på korte skjermer.

### Feilet

Ingen av akseptansetestene feiler nå. Feil som ble funnet og rettet underveis:
- Pila havnet under kortet.
- Kortet overlappet målpanelet ved 667 og 568.
- Minikartet overlappet portrettraden med 8 px ved 1024 og 1366.
- Overview mistet rulleposisjonen.
- Dobbelttrykk på minikartet åpnet ikke kartet.

### Ikke testet

- **14 Flerspiller i nettleser:** Etter koden skal planlegging, automatisk pause og lokal pause være slått av i nettspill (`!isNet`), og kartlagene bruker samme synlighet som før.
- Fysisk telefon, utskjæring på en ekte enhet, bytte mellom stående og liggende, og bakgrunn og retur.
- Å gå videre et kapittel med lagrede grupper. Gruppene lagres med ID-er, og eiendeler på tvers av kapitler dekkes av de vanlige testene.

## Ytelse

Maskinvare: skycontainer med 4 kjerner, uten skjermkort (WebGL i programvare). Måling ved 844×390 med 15 personer.

| | Vanlig zoom | Helt utzoomet |
|---|---|---|
| Ny versjon | 26,2 bilder/s (Full), 27,8 (Calm), median 33 ms, p95 50 ms | ca. 18 bilder/s, median 50 ms, p95 67 ms |
| Gammel versjon (da9e82e) | 28,4 / 24,6 bilder/s | 19,6 / 21 bilder/s |

Forskjellen ligger innenfor støyen. Tallene sier lite om en telefon med skjermkort, så 60 og 30 bilder/s må kontrolleres på ekte maskinvare.

## Begrensninger

- Bylivet har ikke fått ny grafikk eller nye typer figurer. Spesifikasjonen forbød ny grafikk. Leveranser og bilruter var allerede synlige.
- Dobbelttrykk måtte testes med syntetiske hendelser, fordi containeren er for treg til ekte trykk innen 280 ms.

## Kjøre testene selv

```
npm run build && npm start          # server på :8787
node scripts/ui-tests/accept.mjs 844 390
node scripts/ui-tests/m1.mjs 844 390   # m1, m2, m3, m4, m12, cards, fps, shots
```

Testlagringene ligger i `docs/testlagring/`: `ui8.json` har 8 personer og 4 biler, og `ui15.json` har 15 personer. Før- og etterbilder ligger i `docs/bilder/mobilstyring/`.
