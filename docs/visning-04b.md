# 04b · Fullskjerm, synlig høyde, bilvisning og parkering

Testendringene fra dokumentet «Blood Debt 04b» er overført til kildekoden. Den eksporterte testversjonen ble ikke kopiert inn. Logikken er skrevet om til lesbare funksjoner i de eksisterende modulene. Grafikk, knappestil og bilbilder er uendret. Ingen av de 25 originale bilbildene er byttet ut, og ingen nye vinkler er laget.

## Hva er endret

### Fullskjerm og synlig høyde (`packages/client/src/ui/display.ts`)

- **Full screen-knapper**
  - Tittelskjermen har knappen øverst til venstre. På smale eller lave skjermer ligger den nederst i knappekolonnen.
  - Pausemenyen har knappen foran «How to play».
  - Toppfeltet har hurtigknappen ⛶ ved siden av ☰. Den vises bare når skjermen er minst 740 px bred og de tre gruppene i toppfeltet får plass uten å overlappe.
- **Forespørselen** går til `document.documentElement` direkte fra trykket. WebKit-varianten brukes som reserve.
- **Teksten på knappen** følger nettleserens faktiske tilstand (`fullscreenchange`), også når spilleren går ut med Escape eller en gest. `aria-pressed` settes, og hurtigknappen bytter mellom ⛶ og ↙.
- **Når fullskjerm ikke går**, vises en kort forklaring:
  - Forhåndsvisning eller innebygd visning: åpne spillet direkte i nettleseren.
  - iPhone eller iPad: Safari → Share → Add to Home Screen → Open as Web App, med en advarsel om at lagringene kan være separate.
  - Allerede startet fra Hjem-skjermen: sier at spillet allerede kjører som app.
- **Inne i Claude-appens visning** (eller en annen ramme som ikke tillater fullskjerm) vises forklaringen med en gang. Spilleren får knappen «Open in a new tab», som åpner spillet alene i en fane der fullskjerm virker. En forespørsel som verken lykkes eller feiler, gir forklaringen etter 1,2 sekunder. Testet med `scripts/display-tests/embedded.mjs`.
- **Synlig høyde**
  - Spillet tilpasses `visualViewport` (størrelse og forskyvning) gjennom CSS-variablene `--bd-w/--bd-h/--bd-x/--bd-y`. Dette gjelder bare ved vanlig zoom. Reserven er `100dvh`.
  - Når størrelsen endres, får lerretet, kameraet og minikartet beskjed via et `resize`-hendelse.
  - Måles på nytt ved:
    - endret saldo eller oppdrag (MutationObserver, høyst to ganger i sekundet)
    - rotasjon og `pageshow`
    - ferdig lastede fonter
    - verktøylinjer som kommer og går
- **Lyttere:** `installDisplay()` installeres én gang i `main.ts` og returnerer en funksjon som fjerner alle lytterne. Knappene bruker én delegert klikklytter, så det oppstår ingen doble lyttere når skjermer bygges på nytt.
- **Manifest:** `game.webmanifest` er lagt til, og `index.html` lenker til det. Romkoden i adressen beholdes som før, siden manifestet bare brukes ved start fra Hjem-skjermen.
- **Opplæringsboblen** legger seg under toppfeltet (`#hud`) og over portrettraden (`#bottom`).
- **Pausemenyen** kan rulles på korte skjermer. Under 360 px høyde er luften strammet inn.

### Bilvisning (`packages/client/src/render/WorldRenderer.ts`)

- **`carView`** velger nærmeste av de åtte bildene etter vinkelen på skjermen. Den bruker kartets egen projeksjon (32·(dx−dy), 16·(dx+dy)) og ikke vinkelen i kartet. Diagonalene er klemt sammen i projeksjonen. Vinklene sammenlignes med riktig omslag over en hel runde. Forrige bilde beholdes til et annet er minst 0,055 rad nærmere.
- **`viewHeading`** justerer den viste retningen litt mot banen bilens midtpunkt faktisk følger:
  - Justeringen er 78 % av avviket, høyst ±0,43 rad.
  - Under 0,007 ruter forflytning holdes retningen.
  - Ved sprang over én rute nullstilles historikken.
  - Avvik over 1,35 rad (rygging) bruker karosseriets retning alene.
  - Det gjelder både gjengens biler og sivil trafikk.
- **Skygge og frontlys** følger den viste retningen.
- **Gyngingen er fjernet.** Hjulene står der bilen står.
- **Kollisjonsomrisset** er uendret: bare bildet påvirkes.

### Kurvefart (`packages/shared/src/sim/drive.ts`)

- `curveSpeed(spec, r) = min(sqrt(aSide·r), 2,35·r)` gjelder både gjengens biler og sivil trafikk.
- Bremsing før sving og toppfart på rett strekning er uendret.
- Venstresvingens radius er justert litt, fordi roadsteren ellers strøk fortauskanten med 0,02 rute i én tikk ved lavere fart.

### Parkering ved samme mål (`packages/shared/src/sim/driving.ts`)

Feilen ble gjenskapt ved Police Precinct på Kettle St (bygg 327, frø 123). Tre sedaner kjørte dit fra Tenements (330), Gino's Garage (334) og Abe & Co. Tailors (338). Den tredje bilen fant ingen ledig plass i gata. Den kjørte derfor mot døra der en annen bil sto, og ble stående skrått midt i en forbikjøring i det uendelige.

| Endring | Hva den gjør |
|---|---|
| **Plass i nabogata** (`spotNearby`) | Når gata ved døra er full, prøver bilen gatene rundt bygget (høyst 8 ruter unna, ti gatestrekk). Resten går gjengen. |
| **Ingen plass rett bak en parkert bil** | En plass der bilen må forbi en parkert bil og svinge inn igjen uten rom til å stå rett, velges ikke. Det samme gjelder en plass bak en bil som står rett rundt hjørnet. |
| **Rett innsving etter et hjørne** | En plass ved fortauskanten like etter et hjørne velges bare når ingen bedre finnes (straffekost), så bilen rekker å stå parallelt. |
| **Plass i kjørefeltet nær kryss** | En plass i selve feltet like etter et kryss får straffekost, så neste bil kommer seg ut av krysset. |
| **Forbikjøring** | Bilen kjører forbi også når ruten svinger av senere. Den legger seg ikke inn igjen bak neste parkerte bil, men regner den med i raden. |
| **Ingen evig venting** | En bil som har stått over 30 sekunder bak en parkert bil, gir opp og sier fra: «cannot get through, the road is blocked.» |

## Testresultater

### Automatiske tester

`npm test`: 95 av 95 består. Ny test 16 sender tre sedaner til bygg 327. `npm run typecheck` er uten feil, og `npm run build` er i orden.

### Parkering (`packages/shared/bench/park.ts`, frø 123)

- **Én bil om gangen:** fra Gino's Garage (83,5; 56,5) til alle 72 dører som kan nås. Hver modell kjøres for seg.
- **Tre sedaner samtidig:** fra 330, 334 og 338 mot hvert av de 69 andre målene, 180 simulerte sekunder per mål.
  - «Fra dørpunkt» starter bilene i feltet foran døra.
  - «Fra parkeringsplass» starter bilene der spillet selv parkerer dem.

| Test | Før 04b | Etter 04b |
|---|---|---|
| Én bil, fire modeller, 72 mål: fremme | 288/288 | 288/288 |
| Én bil: skjevt parkert (> 5°) | 33 | **0** |
| Én bil: medianreisetid roadster / sedan / lastebil / panserbil | 6,8 / 7,8 / 10,6 / 9,3 s | 8,1 / 8,8 / 10,9 / 9,9 s |
| Tre sedaner fra dørpunkt: fremme | 160/207 | **185/207** |
| Tre sedaner fra dørpunkt: stoppet før målet med beskjed | 31 | 22 |
| Tre sedaner fra dørpunkt: venter fortsatt etter 180 s | 16 | **0** |
| Tre sedaner fra dørpunkt: skjevt parkert | 31 | 9 |
| Tre sedaner fra dørpunkt: tikker med karosseriet utenfor veien | 14 217 | 212 |
| Tre sedaner fra parkeringsplass: fremme | 151/207 | **175/207** |
| Tre sedaner fra parkeringsplass: venter fortsatt etter 180 s | 19 | **0** |
| Tre sedaner fra parkeringsplass: skjevt parkert | 33 | 16 |
| Tre sedaner, samtidig: overlapp mellom biler | 0 | 0 |
| Bygg 327 alene | 2 fremme, 1 venter for alltid | 3 fremme |

- **Kjøringer:** dokumentets testversjon fikk 151/198 fremme, 30 avbrutt og 17 ventende. Mine tall er ikke direkte sammenlignbare. Bydelene og målutvalget er tellet fra kildeprosjektet, som har 69 mål og ikke 66.
- **Stoppet før målet:** alle bilene som ikke kom frem, sto i ro med en melding til spilleren. Ingen ble kreditert for bygget de ikke nådde. Gjengen går resten av veien.
- **Reisetid:** økningen kommer av kurvefarttaket fra dokumentet (2,35·r). Det bremser de trange høyresvingene. Toppfart og frister er ikke endret. Turene i kampanjen varer sekunder, mens fristene er i timer og dager i spillet.

### Fullskjerm og skjermstørrelser (`scripts/display-tests/display.mjs`)

41 av 41 kontroller består i headless Chromium med berøring, ved 568 × 280, 667 × 300, 844 × 390 og 932 × 430:

- Full screen-knappen finnes og kan nås, og alle knapper på tittelskjermen kan nås.
- Pausemenyen får plass eller kan rulles.
- Gruppene i toppfeltet overlapper ikke, og hurtigknappen skjules under 740 px.
- Lerretet fyller visningen.
- Fullskjerm slår seg på fra trykket, og teksten bytter tilbake når spilleren går ut utenfra.
- En avvist forespørsel gir forklaringen.
- Fra Hjem-skjermen sier spillet at det allerede er app.
- iPhone-teksten om Safari → Share → Add to Home Screen vises.
- Simulerte verktøylinjer (synlig høyde 330 av 390): spillet, lerretet og bunnraden krymper med, og midten av skjermen treffer fortsatt riktig rute.
- Stående → liggende: spillet pauser i stående og fortsetter i liggende, og lerretet passer.

![Skjermer](visning-04b/skjermer.png)

### Bilvisning

- **Samme tur før og etter:** se `docs/visning-04b/sving-for-etter.png`. Det er faktiske skjermbilder fra spillet ved 844 × 390, med kameraet etter bilen og én simuleringstikk (0,1 s) mellom hvert bilde.
- **Første sving:** bildet bytter til sidevisning et bilde tidligere enn før og følger banen.
- **Andre sving:** bildet bytter et bilde tidligere og uten å hoppe sideveis.

![Sving før og etter](visning-04b/sving-for-etter.png)

### Ytelse

Ytelsen er målt med `scripts/drive-tests/fps.mjs` ved 844 × 390, med headless programvaregrafikk på en Xeon: 33,2 bilder/s, median 33 ms, p95 50 ms (før: 28,1 bilder/s).

## Ikke testet

- **Ekte telefon:** ingen tester er kjørt på en fysisk telefon. Alt er simulert i Chromium. Safari med synlige verktøylinjer, rotasjon på en ekte iPhone, «Legg til på Hjem-skjermen» og en avvist forespørsel i Safari er bare simulert ved å overstyre nettleserens API-er.
- **Video:** ingen video er laget. Opptaket er en nummerert bildeserie.

### Bør kontrolleres på telefon

1. Full screen fra tittelskjermen og pausemenyen på Android Chrome.
2. iPhone i Safari: at forklaringen vises, og at Hjem-skjerm-appen starter i liggende modus uten adresselinje.
3. Vri telefonen mens verktøylinjene vises. Bunnraden skal aldri havne under nettleserens verktøylinje.
4. Kjør gjennom en trang sving og se at bildet ikke hopper.
