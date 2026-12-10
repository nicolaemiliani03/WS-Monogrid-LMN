# Roccia viva — Three.js WebGPU

    cd Roccia/web && npm install && python3 -m http.server 8123
    # apri http://localhost:8123  (Chrome/Edge/Safari con WebGPU; altrimenti fallback WebGL2)

- mouse sulla roccia = presenza di una persona (la crescita accelera sotto il cursore)
- R = reset · spazio = rotazione camera · `?ff=40` = anteprima dopo 40 s di crescita
- Tracking: `window.rockGrowth.setTrackers([[x,y],...])` con coordinate normalizzate 0..1 (come MediaPipe)
- Parametri live: `window.rockGrowth.params` (baseRate, seedSpeed, size, life, ...)
