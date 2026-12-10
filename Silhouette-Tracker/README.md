# Silhouette Tracker

Tracking in tempo reale delle sagome delle persone con la webcam, usando MediaPipe (Pose Landmarker con maschere di segmentazione). Ogni persona ha una sagoma, un ID stabile, un centro e un rettangolo, pronti per generare l'interazione.

## Come avviarlo

```bash
cd Silhouette-Tracker
npm install
npm run dev
```

Poi apri http://localhost:5173 in **Chrome o Edge** e premi «Avvia webcam» (serve consentire la webcam).

## Cosa fa

- Fino a 10 persone, con modello leggero / medio / preciso (menu nel pannello).
- ID stabili anche quando le persone si incrociano: previsione del movimento e colore dei vestiti.
- Separa le sagome quando le persone sono vicine e scarta oggetti scambiati per persone.
- Pannello Tweakpane con tutti i parametri regolabili.

## Dati per l'interazione

`useSilhouettes()` (in `src/composables/useSilhouettes.js`) espone `silhouettes`: un array di `{ id, centroid, bbox, mask }`, con coordinate normalizzate 0-1 già specchiate.

## Test

```bash
node tests/tracking.test.mjs
```
