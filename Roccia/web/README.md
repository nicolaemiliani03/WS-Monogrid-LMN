# Roccia viva — Three.js WebGPU

    cd Roccia/web && npm install && python3 -m http.server 8123
    # apri http://localhost:8123  (WebGPU se disponibile, altrimenti fallback WebGL2)

- **muovi il trackpad/mouse sulla roccia** = generi roccia lungo il percorso (piu' veloce = piu' roccia);
  ripassare nello stesso punto accumula strati; da fermi la crescita rallenta.
- R = reset · tasto destro + trascina = ruota la camera
- Tracking: `window.rockGrowth.setTrackers([[x,y],...])` con coordinate normalizzate 0..1 (come MediaPipe);
  ogni indice e' una persona/landmark con il suo pennello.
- Parametri live: `window.rockGrowth.params` (perMeter, brushRadius, life, size, ...)
- Forme: schegge angolari (involucri convessi) ispirate a `pietra.jpg`; texture dalle foto in `assets/`.
