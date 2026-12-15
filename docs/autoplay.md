# Automatisk spiller

`npm run autoplay` spiller kampanjen på easy, normal og hard. Botten bruker bare vanlige spillerkommandoer (`Command` → `World.command()`), akkurat som en ekte spiller, og skriver ut hvor den står fast.

```
npm run autoplay                     hele kampanjen, alle nivåer (2 forsøk per kapittel)
npm run autoplay -- normal --tries 3 bare normal, 3 forsøk
npm run autoplay -- --each --tries 4 hvert kapittel for seg, med et mannskap som passer kapitlet
npm run autoplay -- hard --trace     én linje per spilltime med mannskapet (--fine: oftere, og hvem som dreper hvem)
```

En hel kjøring tar noen sekunder. For hvert tap viser rapporten målene, hvor pengene kom fra og gikk til, og hvilke ordre spillet avviste.

## Hva botten gjør

- Utpresser butikker nær hovedkvarteret i grupper, og tar dem over om natta hvis gruppa er stor nok.
- Forsvarer egne bygg når rivaler står ved døra, og leier vakter til racketene.
- Holder Nico inne i hovedkvarteret, og sender sårede hjem for å lege seg.
- Har egne rutiner for hvert mål: kjøpe bil, kidnappe og avhøre, åpne racket med bestyrer, kjøre sprit med lastebil, ta bygg, drepe et mål, betale kausjon eller bestikke dommeren, og sprenge safer.
- Sparer penger når et mål krever en sum.

Botten er en rimelig, ikke en god spiller. At den taper, betyr ikke alltid at kapitlet er for vanskelig, men det viser hvor det er tyngst.

## Funn etter balansering (desember 2026)

`MAX_DAYS=12 npx tsx scripts/autoplay.ts <easy|normal|hard> --each --tries 4` (botten gir opp etter 12 spilldager):

| | c1 | c2 | c3 | c4 | c5 | c6 | c7 |
|---|---|---|---|---|---|---|---|
| easy | 4/4 | 4/4 | 4/4 | 3/4 | 3/4 | 4/4 | 4/4 |
| normal | 4/4 | 3/4 | 4/4 | 2/4 | 4/4 | 3/4 | 3/4 |
| hard | 4/4 | 4/4 | 4/4 | 2/4 | 0/4 | 4/4 | 0/4 |

Endringer som ga dette:
- Rivaler ansetter én mann omtrent hver halvannen spilltime, og grensen teller alle soldatene, ikke bare de ledige.
- En familie som har mistet alle lagrene sine, ansetter tre ganger saktere og holder færre folk.
- Et hovedkvarter under beleiring kan ikke ta inn nye rekrutter; de kommer fra bykanten.
- Folk innendørs har 50 % dekning i stedet for 60 %.
- Kapittel 3: svakere Kessler, mindre bølge, og krigskassen måles som inntekt ($2 500) i stedet for saldo.
- Kapittel 5: Doyle har $500 og maks 7 mann, 3 i Hallen, og det ene lageret ligger ikke lenger vegg i vegg med Hallen.
- Kapittel 7: Kessler har $900, maks 9 mann, 3 Tommy-gunnere i Manor, Victor 200 HP og en bølge på 4.

Botten brenner nå lagrene med eskorte før den stormer, og stormer et hovedkvarter først når den har klart flere folk enn det er inne.
Kapittel 5 og 7 på vanskelig er fortsatt ikke vunnet av botten.

## Funn (desember 2026)

Hvert kapittel for seg, 4 forsøk:

| | c1 | c2 | c3 | c4 | c5 | c6 | c7 |
|---|---|---|---|---|---|---|---|
| easy | 4/4 | 3/4 | 0/4 | 2/4 | 0/4 | 4/4 | 0/4 |
| normal | 4/4 | 4/4 | 0/4 | 1/4 | 0/4 | 2/4 | 0/4 |
| hard | 4/4 | 2/4 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |

1. **Kapittel 2 kunne låse seg (rettet).** Døde Petey under kidnappingen, kunne kapitlet aldri fullføres, og spillet sa ikke fra. Nå taper du kapitlet med en forklaring. Folkene dine skyter heller aldri et kidnappingsmål i hjel: de kan bare svekke ham til 15 %.
2. **Kapittel 3 (Rum Row) er veggen.** Kessler sender stadig nye folk, og mannskapet på 5 er borte etter 1–3 dager. Målet «earn $2,500 more than you started with» regnes som penger i hånden minus startbeløpet. Alt du bruker på racketer, bestyrere og sprit trekkes fra, så du må faktisk sitte med rundt $4 000.
3. **Spillehuler (gambling) tjener mye mer enn speakeasy.** I ett forsøk ga spillehulene $12 780 og speakeasyen $2 079. Spillehula trenger ingen varer, så speakeasyen og spritkjøringen lønner seg lite.
4. **Kapittel 5 og 7 vinnes aldri.** Å ta et hovedkvarter (Doyle Hall, Kessler Manor) koster hele mannskapet.
5. **Vanskelighetsgraden merkes først fra kapittel 4.** Kapittel 1 og 2 går omtrent likt på alle nivåer.
