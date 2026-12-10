# San Marino — Roccia viva (landing page)

    cd Roccia/web && npm install && python3 -m http.server 8123
    # apri http://localhost:8123  (WebGPU se disponibile, altrimenti fallback WebGL2)

- **Muovi o scorri col trackpad**: il cursore e' una dorsale da cui germogliano frammenti di roccia che
  irradiano verso l'esterno, come l'ammasso di cristalli della reference. Restano e si accumulano.
- **Livelli**: i frammenti nuovi nascono nel piano piu' vicino (nitidi, saturi, luminosi); invecchiando arretrano,
  si sfocano (profondita' di campo) e sfumano nella nebbia di fondo. Cosi' le ultime persone restano le piu' leggibili.
  Parametri: `backDepth`, `tau` (tempo di arretramento), `blur`, `fog`.
- **Texture**: ogni frammento porta una delle tre foto di roccia in `assets/` (`stone3210/3211/3212.jpg`), mappata sul frammento stesso. Parametro: `texScale`.
- Nessun testo in pagina. Un cursore "fantasma" disegna il primo tratto finche' non tocchi nulla. R = reset.
- Tracking: `window.rockGrowth.setTrackers([[x,y],...])` (coordinate 0..1 come MediaPipe), un pennello per persona.
- Parametri live: `window.rockGrowth.params` (perMeter, spread, depth, length, texScale, ...)

## Camera (Silhouette Tracker)
Il tracker di persone (branch `silhouette-tracker`) è integrato in `tracker/` come JavaScript puro. Ogni persona inquadrata
ha uno SCHELETRO (33 punti di MediaPipe) e ogni punto importante guida una dorsale con ID stabile. Attivalo col pulsante «Attiva camera», col tasto `C` o con `?cam=1` (Chrome/Edge).
Tasto `D` = mostra/nascondi l'anteprima delle sagome. Il mouse continua a funzionare in parallelo.

### Scheletro e pennelli
- Il tracker restituisce, per ogni persona, `skeleton`: 33 punti `{x, y, v}` (x gia' specchiata, y 0..1, v = visibilita'). Le persone coperte (`waiting`) hanno lo scheletro spostato alla posizione prevista, ma non spingono.
- Pennelli con id `p<ID>:<nome>`: **mani** (polsi) e **busto** (centro tra spalle e anche). Testa, braccia, gambe e piedi non vengono letti. Se un punto e' poco visibile (`minVis`) il suo pennello si spegne.
- Piu' veloce si muove il punto, piu' roccia nasce; un punto fermo non ne genera (zona morta `deadZone` contro il tremolio).
- Parametri in `window.rockGrowth.params.skeleton`: `joints` (guadagno per gruppo: `mani`, `busto`; 0 = spento), `minVis` (0.5), `total` (roccia totale per persona, divisa tra i punti attivi), `deadZone`, `useCenter` (pennello al centro come prima, default `false`).
- **Lungo le ossa**: `bones: true` aggiunge 4 pennelli a meta' dei lati del busto (spalle, fianchi); `bonesGain` regola quanta roccia. Default `false`: costa un po' di FPS.
- Tasto `D`: l'anteprima mostra solo il contorno del busto e i punti delle mani (colore per ID, tratteggiato se la persona e' in attesa).
- **Prova senza webcam**: `?sim=skeleton` = due persone finte (una cammina e muove braccia e gambe, l'altra alza e abbassa una mano) che usano la stessa funzione dei dati reali.

- **Durata della scia**: `window.rockGrowth.params.life` = `[min, max]` secondi (default `[8, 14]`); dopo questo tempo il frammento si dissolve e libera il posto. `0` = non svanisce mai. `tau` regola quanto in fretta arretra.
- **Reattivita**: `speedBoost` (piu veloce e il punto, piu roccia per metro), `growTime` e `delay` brevi (la roccia risponde subito), `skeleton.total` (roccia per persona) e `skeleton.deadZone` (piu piccola = reagisce ai movimenti piu piccoli).

- **Pietre possibili**: `MAX` = 100000 (se gli FPS calano apri la pagina con `?max=60000`). Oltre il massimo le piu vecchie fanno posto alle nuove.
- **Sfocatura progressiva**: una pietra si sfoca man mano che ne nascono di nuove dopo di lei (non col tempo): se nessuno si muove, non cambia niente. `tauN` (default 25000, proporzionale alla quantita di pietre: `perMeter` = 300 e `skeleton.total` = 2.5) = dopo circa tante pietre nuove e sfocata al 63%. Le pietre non svaniscono (`life: [0, 0]`) e restano visibili (`fog` 0.2).

## Vista laterale col cursore
La camera ruota attorno all'ammasso seguendo il cursore: cursore al centro = vista frontale di sempre, ai bordi vedi la roccia di lato
(fino a `maxYaw` gradi a sinistra/destra e `maxPitch` su/giu'). Tasto `0` = torna alla vista frontale.
Il disegno resta sulla vista frontale di partenza: i pennelli (mouse, mani, busto) non cambiano mentre la camera gira, quindi la roccia nasce dove nasceva prima.
Con la webcam accesa il mouse serve solo per la vista e non fa nascere roccia (`mouseBrushWithCam: true` per riattivarlo).

La lettura dell'input e' separata: `orbit.js` riceve solo `setTarget(x, y)` (-1..1 dal centro) e restituisce gli angoli smorzati, cosi' un sensore IMU potra' sostituire il cursore chiamando `window.rockGrowth.orbit.setTarget(...)`.

Parametri live in `window.rockGrowth.params.view`: `orbit` (true; `false` = camera ferma), `sens` (1), `smooth` (6, piu' alto = piu' reattivo), `maxYaw` (55), `maxPitch` (35), `invertY` (false), `pivotZ` (-1.5 = profondita' attorno a cui gira), `mouseBrushWithCam` (false).

## Effetto ASCII
Ogni pietra resta nitida e con la sua texture per i primi 2 secondi. Poi si trasforma in testo ASCII (dissolvenza di 0.7 s): ogni cella dello schermo diventa un carattere scelto dalla luminosita' della pietra (toni scuri = caratteri radi `. : _ * /`, toni chiari = caratteri densi `J 3 2 0 N D B`), con il colore della pietra (oro/beige) al 70% di opacita' su fondo nero. Dopo 10 s il testo inizia a sfocarsi, a 15 s la sfocatura e' al massimo e poi resta li': il testo non sparisce mai, diventa una nuvola morbida di caratteri.

Come funziona: il passaggio della scena scrive due immagini, il colore e l'eta' della pietra visibile in ogni pixel (seconda uscita `age`, MRT). Un passaggio finale dopo la sfocatura di profondita' legge colore ed eta' al centro di ogni cella, sceglie il carattere da un atlante creato con un canvas 2D (caratteri ordinati dal piu' rado al piu' denso misurando quanti pixel coprono) e, per la sfocatura, media alcuni prelievi spostati (con una versione morbida del carattere). Funziona sia con WebGPU sia col fallback WebGL2 (`?webgl=1` forza il fallback per provarlo).

Parametri live in `window.rockGrowth.params.ascii` (cambiano subito, senza ricaricare):
`enabled` (true; con `false` la scena torna com'era), `delay` (2 s), `fade` (0.7 s), `opacity` (0.7), `blurStart` (10 s), `blurEnd` (15 s), `blurMax` (1.3 = raggio massimo della sfocatura, in celle), `minVisible` (0.35 = intensita' minima del testo sfocato), `cell` (11 = altezza cella in pixel), `gamma`, `lumLow`, `lumHigh` (curva luminosita' -> carattere), `boost`, `saturation` (colore dei caratteri).

Prestazioni: `?taps=N` (default 6) = prelievi per la sfocatura; piu' basso = piu' leggero. `await window.rockGrowth.bench(40)` misura i millisecondi medi per fotogramma. Su un Mac con GPU Apple, a 2048x1536 pixel e ~22000 pietre, misurato: 0.6 ms senza ASCII, 2.4 ms con 5 prelievi, 3.9 ms con 9 prelievi (il default 6 sta in mezzo, circa 2 ms in piu'). Se rallenta: celle piu' grandi (`cell`) o meno prelievi.
