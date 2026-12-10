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
guida una dorsale con ID stabile. Attivalo col pulsante «Attiva camera», col tasto `C` o con `?cam=1` (Chrome/Edge).
Tasto `D` = mostra/nascondi l'anteprima delle sagome. Il mouse continua a funzionare in parallelo.
