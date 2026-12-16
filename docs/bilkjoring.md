# 04 · Bilkjøring, trafikk og parkering – endringslogg

## Hvorfor svingene var stive

Bilene brukte samme `step()` som fotgjengerne. De gikk i rette streker mellom rutepunkter, og retningen ble valgt fra den dominerende aksen. Resultatet:

- **Retning:** bilen snudde på stedet ved hvert hjørne, og rendereren svingte bildet etter at bilen allerede hadde passert.
- **Fart:** en kunstig minstefart (0,6) og 55 % fart nær hvert punkt ga bremsing på rette strekninger.
- **Kø:** biler som ventet mer enn 2,5 s, kjørte rett gjennom en stillestående bil.
- **Bevegelse:** posisjonen ble bare oppdatert ti ganger i sekundet uten interpolering, så bilen hakket.

## Hva som er endret

**Kjørebane** (`shared/src/sim/drive.ts`, `map/pathfind.ts`)
- `findRoad` finner rute i høyre kjørefelt. Svinger skjer bare i kryss, og bilen snur aldri på stedet. Uten lovlig vei returneres ingenting, aldri en gangsti.
- Ruten blir en sammenhengende bane av rette linjer og sirkelbuer.
- Høyresving har en radius på 0,8–0,88. Venstresving har en større radius som regnes ut per modell, og slutter litt innenfor feltet. Da holder hele omrisset seg på veien. Dette er testet for alle åtte svingene med både Roadster og lastebil.
- Små vinkler, som feltskifte og innkjøring mot fortauskanten, blir lange, slake buer. Der bremser ikke bilen.

**Kjøredynamikk** (`driving.ts`)
- Bilen følger banen med bakakselen som referansepunkt.
- Akselerasjon og bremsing er satt per modell fra tabellen i spesifikasjonen.
- Farten er den laveste av disse grensene: toppfart, sving (√(sidegrep·r)), stopp, stopplinje og bilen foran. Bilen bremser langs kurven og ikke bak den, og stopper på nøyaktig null.
- Faktorene for skade (0,7) og last (0,9) er beholdt.

**Kø, kryss og parkerte biler**
- Biler i kø holder en luke på 15 % av billengden, med Gipps-lignende tidsluke. Bak en parkert bil holdes 1,2 ruter, så bilen kan svinge ut.
- Kryss reserveres i kvartruter, og den som har ventet lengst slipper først.
- Stopplinjen ligger én rute før krysset, slik at høyresvingende biler får plass.
- En parkert bil er alltid fast. Bilen kjører forbi i motsatt felt når det er klart, også gjennom et kryss. Ellers finner den en annen vei med ny parkeringsplass, eller stopper kort.
- En bil gir aldri opp inne i et kryss.

**Parkering og reiseordre**
- Hver bil reserverer sin egen plass ved fortauskanten nær døren, innenfor åpne bydeler.
- Når folk i en bil får en ordre mot en bygning lenger enn tre ruter unna, kjører bilen hele veien. De går ut på fortauet og utfører ordren én gang (`v.trip`).

**Lagring:** Banen bygges opp igjen fra lagret utgangspunkt (`drv.o`). Lagring og innlasting midt i en sving gir nøyaktig samme utfall (test 10).

**Visning** (`client`)
- `LocalSession.lerpCar` glatter posisjon og retning mellom simuleringstikkene.
- Rendereren velger nærmeste av de åtte eksisterende bilvinklene ut fra bilens faktiske retning, med 3° hysterese. Skygge, frontlys og eksos følger samme retning.
- Sivile biler bruker samme banegeometri og viker for gjengens biler.
- **Locate** følger nå bilen med kameraet til du drar i kartet.

**Feilsøkingslag:** Sett `localStorage['bg-debug-drive'] = '1'` (eller `?drive` i dev-bygg) og last siden på nytt. Laget viser:
- midtlinje og hjulspor
- kollisjonsomriss og bremsepunkt
- reservert plass
- fart og grunnen til at bilen venter

Se `bilkjoring/feilsokingslag.png`.

## Vinkler

Alle fem modellene bruker fortsatt de åtte eksisterende visningene. Ingen ny grafikk er laget eller endret.

Med kontinuerlig retning og hysterese går bilen gjennom visningene i rekkefølge i svingene (forfra, skrått, fra siden, bakfra). Den hopper ikke lenger rett fra én akse til en annen. Ved vanlig fart vises hver mellomvinkel i omtrent 0,2 s.

16 vinkler ville gitt en mykere sving, men vurderes som ikke nødvendig nå. Jeg har ikke laget noe kontaktark, fordi ingen nye vinkler er laget.

## Test på under to minutter

1. Fortsett en kampanje. Velg Nico og to til i en bil, og trykk på en butikk to kvartaler unna (Extort).
2. Bilen venter til alle er om bord, ruller rolig ut og tar svingen i én bue. Ved butikken legger den seg inn til fortauskanten, og gjengen går den siste biten.
3. Velg bilen og trykk **Locate**: kameraet følger bilen. Dra i kartet for å slippe.
4. Send en bil inn bak en parkert bil. Den venter litt og kjører så forbi, eller tar en annen vei.

## Testresultater

Automatiserte tester ligger i `packages/shared/test/driving.test.ts`: 12 tester, alle bestått. Hele testsettet har 94 av 94 tester bestått, og typesjekken er grønn.

| Test | Resultat | Merknad |
|---|---|---|
| 01 Rett gate | Bestått (automatisk) | Bilen akselererer fra 0, bremser ikke på rett strekning og stopper på nøyaktig 0 uten å krype videre. |
| 02 Alle innkjøringer i kryss | Bestått (automatisk) | Fire retninger × høyre/venstre × Roadster/lastebil. Hele omrisset er på veien, uten rykk. |
| 03 To raske svinger | Delvis | Referanseturen har to svinger etter hverandre og går uten sideskrens. Det finnes ingen egen test. |
| 04 Ny ordre bak bilen | Bestått (automatisk) | Testet på rett gate: bilen snur ikke på stedet og kjører rundt kvartalet. Ny ordre midt i en sving venter til svingen er ferdig (`pend`), men det er ikke testet automatisk. |
| 05 Kø med fem biler | Bestått (automatisk) | Første bil står i 5 s. Ingen biler overlapper, minste avstand er over 1,5, og rekkefølgen holdes. |
| 06 Fire samtidige ankomster | Bestått (automatisk) | Med venstresving mot møtende trafikk. Blokkert utkjøring er ikke testet automatisk. |
| 07 Parkert bil i veien | Bestått (automatisk) | Bilen kjører forbi gjennom krysset og kommer frem. |
| 08 Full fortauskant | Bestått (automatisk) | To biler til samme butikk får ulike plasser. |
| 09 Av- og påstigning | Bestått (automatisk) | Hele turen går på én ordre. Avbrutt ordre underveis er ikke testet. |
| 10 Fire kasser med lagring | Bestått (automatisk) | Lagring og innlasting midt i en sving gir likt utfall med fire kasser. Levering etter lagring dekkes av `city.test`. |
| 11 Distrikter | Bestått (automatisk) | Låst bydel gir «No road goes there.», og bilen står stille. |
| 12 Determinisme | Bestått (automatisk) | Samme ordre gir samme utfall. Simuleringen går i faste tikk uansett bildefrekvens. 2×/3× er ikke prøvd i nettleser. |
| 13 Visuell kontroll | Delvis | Bildeserie av Touring Sedan om dagen (`bilkjoring/for-etter.png`). Natt og de fire andre modellene er ikke filmet. |
| 14 Reisetider | Målt, se tabellen under | |
| 15 Belastning | Målt, se tabellen under | |

### Reisetider (test 14)

Målt med `bench/drive.ts`, simulert fri vei:

| Tur | Før | Etter | Endring |
|---|---|---|---|
| Sedan, kort bytur | 4,2 s | 5,2 s | +24 % |
| Lastebil, lang levering | 14,7 s | 16,0 s | +9 % |
| Roadster, kort tur | 2,3 s | 2,4 s | +4 % |

- **Sedan, kort bytur:** Avviket på 24 % kommer fra akselerasjonen i spesifikasjonen (0–90 % på 1,6 s). De gamle bilene var på toppfart med en gang. Sidegrepet er økt for å holde svingene raske. Toppfart og frister er ikke endret.
- **Trafikkturen** har tre lastebiler parkert i målfeltet. Før kom bilen aldri frem. Nå gir den opp etter ventetiden og stopper (36,7 s). En tidligere versjon fant en annen plass på 18,7 s. Denne vanskelige forbikjøringen bør forbedres.

### Belastning (test 15)

Målt med `scripts/drive-tests/fps.mjs` i headless Chromium med programvaregrafikk på en Xeon på 2,3 GHz med 4 kjerner, ved 844 × 390, med 4 gjengbiler og 10 sivile biler:

| Zoom | Før | Etter |
|---|---|---|
| Vanlig | 30,7 bilder/s, median 33 ms, p95 50 ms | 28,1 bilder/s, median 33 ms, p95 50 ms |
| Helt ute | 17,9 bilder/s | 17,5 bilder/s |

Forskjellen er innenfor måleusikkerheten. Det er ikke testet på en fysisk telefon.

## Kontroller på telefon

- Glir bilene jevnt gjennom svingene ved 1× og 3×, og hopper ikke ved overgangen mellom vinklene?
- Stopper bilene uten rykk ved fortauskanten?
- Følger kameraet med **Locate**, og slipper det når du drar i kartet?
- Bildefrekvensen med mange biler og helt utzoomet kart.
