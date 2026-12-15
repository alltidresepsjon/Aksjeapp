# Grafikk

All grafikk lages i kode. Det gjør det lett å endre farger og stil, og det betyr at spillet ikke bruker noe lånt materiale.

- **Hus** (`render/tex/buildings.ts`): et isometrisk volum med teglstein eller panel, vinduer, butikkfront med markise og skilt (med byggets eget navn), takdetaljer (piper, vanntårn, kirkespir, kuppel) og et eget lag med opplyste vinduer for natta. Brente hus får en sotet variant.
- **Folk** (`render/tex/sprites.ts`): fire bilder per utseende (står, går ×2, sikter). Fargen viser familien, politiet har uniform og sivile har egne farger.
- **Biler**: fire retninger og fire modeller (roadster, sedan, lastebil, panserbil) pluss drosje.
- **Lys**: gatelys og frontlykter tegnes med additiv blanding og blir sterkere når det mørkner.

## Bytte inn egne bilder (videre arbeid)

Konvensjonene står i `packages/client/public/assets/graphics/README.md`. Den enkleste måten å koble inn egne filer på er i `WorldRenderer.ensureBuildings` og `personTex`: last en PNG med `Assets.load` og bruk den i stedet for den genererte teksturen.

## Lage bilder direkte med OpenAI (`npm run art:gen`)

Claude kan lage bildene selv med OpenAI sitt bilde-API, uten å gå via ChatGPT:

```
npm run art:gen -- --list                                  # alle filnavn som har en prompt
npm run art:gen -- building-bank-6-1 building-church-6-1   # lag disse
npm run art:gen -- building-bank-6-1 --n 3 --quality medium
```

- Skriptet tar stilbeskrivelsen og promptene fra `docs/grafikk-prompter.md`, og legger ved riktig vinkelmal fra `docs/maler/`: lav, middels eller høy etter antall etasjer i prompten.
- Bildene havner i `art-gen/`, som ikke ligger i git. Sjekk vinkelen med `ART_INBOX=art-gen npm run art:check`. Flytt de gode bildene til `art-inbox/` og kjør `npm run art`.
- Nyere modeller tegner på hvit bakgrunn, og `npm run art` fjerner den.
- Nøkkelen ligger som nettverkshemmelighet på skymiljøet for api.openai.com og legges på av proxyen. Lokalt setter du `OPENAI_API_KEY`.
- Pris: omtrent 0,02–0,19 dollar per bilde, avhengig av kvalitet.

### Vinkelen rettes automatisk

Bildemodellene tegner ofte «ekte» isometri. Der stiger bakkekantene omtrent 0,6 (30°), mens spillet bruker 2:1, altså 0,5 (26,6°). `npm run art` måler stigningen på husets bakkekanter og retter bildet før det legges inn:
- Står bildet skjevt, slik at den ene kanten er brattere enn den andre, skjæres det rett først.
- Deretter klemmes bildet sammen loddrett med faktoren 0,5 delt på den målte stigningen.

Utskriften viser det slik: `angle 0.63 → 0.50`. Bilder som allerede har 2:1, og bilder uten tydelig bakkeflate, blir ikke endret.

## Figurer med riktig våpen

Gangsterne og politiet har tre slags figurark (`node scripts/generate-armed.mjs <navn>` lager dem fra det gamle arket):

- `person-<x>.png` og `person-<x>-back.png`: fire positurer med tomme hender (står, to gåsteg, knyttnever opp).
- `person-<x>-aim.png` og `person-<x>-aim-back.png`: fem positurer der personen sikter med revolver, to pistoler, hagle, maskinpistol og rifle, i den rekkefølgen.

Spillet viser tomme hender når figuren går, og sikte-positur med det våpenet personen faktisk har når han skyter. Med bare knyttnever vises positur 4. Importen finner de fem figurene ut fra beina, så våpen som krysser over til nabofiguren ikke gjør noe. De gamle arkene med våpen ligger i `art-gen/armed-old/`.
