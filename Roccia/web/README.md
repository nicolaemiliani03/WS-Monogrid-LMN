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
- Pennelli con id `p<ID>:<nome>`: **mani** (polsi), **piedi** (caviglie), **busto** (centro tra spalle e anche). Testa, braccia e gambe non vengono lette. Se un punto e' poco visibile (`minVis`) il suo pennello si spegne.
- Piu' veloce si muove il punto, piu' roccia nasce; un punto fermo non ne genera (zona morta `deadZone` contro il tremolio).
- Parametri in `window.rockGrowth.params.skeleton`: `joints` (guadagno per gruppo: `mani`, `piedi`, `busto`; 0 = spento), `minVis` (0.5), `total` (roccia totale per persona, divisa tra i punti attivi), `deadZone`, `useCenter` (pennello al centro come prima, default `false`).
- **Lungo le ossa**: `bones: true` aggiunge 4 pennelli a meta' dei lati del busto (spalle, fianchi); `bonesGain` regola quanta roccia. Default `false`: costa un po' di FPS.
- Tasto `D`: l'anteprima mostra solo il contorno del busto e i punti di mani e piedi (colore per ID, tratteggiato se la persona e' in attesa).
- **Prova senza webcam**: `?sim=skeleton` = due persone finte (una cammina e muove braccia e gambe, l'altra alza e abbassa una mano) che usano la stessa funzione dei dati reali.

- **Durata della scia**: `window.rockGrowth.params.life` = `[min, max]` secondi (default `[8, 14]`); dopo questo tempo il frammento si dissolve e libera il posto. `0` = non svanisce mai. `tau` regola quanto in fretta arretra.
- **Reattivita**: `speedBoost` (piu veloce e il punto, piu roccia per metro), `growTime` e `delay` brevi (la roccia risponde subito), `skeleton.total` (roccia per persona) e `skeleton.deadZone` (piu piccola = reagisce ai movimenti piu piccoli).

- **Pietre possibili**: `MAX` = 100000 (se gli FPS calano apri la pagina con `?max=60000`). Oltre il massimo le piu vecchie fanno posto alle nuove.
- **Sfocatura progressiva**: una pietra si sfoca man mano che ne nascono di nuove dopo di lei (non col tempo): se nessuno si muove, non cambia niente. `tauN` (default 25000, proporzionale alla quantita di pietre: `perMeter` = 300 e `skeleton.total` = 2.5) = dopo circa tante pietre nuove e sfocata al 63%. Le pietre non svaniscono (`life: [0, 0]`) e restano visibili (`fog` 0.2).
