// Collegamento tra fotogrammi: ogni persona tiene lo stesso ID nel tempo, anche quando
// due persone si incrociano o una viene coperta dall'altra.
// Nessuna dipendenza dal browser: si prova con Node (tests/tracking.test.mjs).
//
// Per ogni ID il tracker sa:
//  - dove è stato visto l'ultima volta e con che VELOCITÀ si muoveva
//  - dove dovrebbe essere ADESSO (posizione prevista = ultima posizione + velocità)
//  - di che COLORE sono i vestiti (impronta lenta a cambiare)
// Un rilevamento nuovo viene abbinato all'ID con il "costo" più basso, dove
//   costo = distanza dalla posizione prevista  +  differenza di colore.
// Gli abbinamenti sono scelti tutti insieme in modo OTTIMO (algoritmo ungherese):
// la somma dei costi è la più bassa possibile. Una scelta "a coppie più vicine per prime"
// (greedy) può scambiare due persone che si incrociano, perché sceglie la prima coppia
// senza vedere che costringe l'altra a un abbinamento pessimo. Con al massimo una decina
// di persone l'ungherese costa pochissimo, quindi non c'è motivo di rinunciarci.
//
// Coordinate normalizzate 0-1.

import { colorDistance, blendPrint } from './colorprint.js'

export const DEFAULT_TRACKER_PARAMS = {
  predWeight: 1, // 0 = niente previsione (resta fermo), 1 = prosegue alla velocità stimata
  colorWeight: 1, // peso della differenza di colore nel costo (0 = ignora il colore)
  maxWait: 45, // fotogrammi in cui un ID senza rilevamenti resta "in attesa"
}

const GATE = 0.2 // distanza massima (dalla posizione prevista) per riconoscere una persona
const GATE_GROW = 0.008 // ... che cresce per ogni fotogramma di attesa
const GATE_MAX = 0.5
const VEL_SMOOTH = 0.5 // quanto pesa la velocità nuova su quella vecchia
const VEL_DECAY = 0.95 // mentre una persona è coperta, la velocità prevista si smorza un poco
const COLOR_REJECT = 0.7 // colori troppo diversi: non può essere la stessa persona
const COLOR_UNKNOWN = 0.25 // differenza "neutra" quando manca l'impronta
const COLOR_RATE = 0.05 // media mobile dell'impronta (lenta)
const OVERLAP_DIST = 0.1 // due persone più vicine di così: non aggiorno il colore (si mescolano)
const BIG = 1e6

// Algoritmo ungherese (potenziali, O(n^3)) su matrice quadrata n x n.
// Ritorna rowToCol: per ogni riga la colonna scelta, con somma dei costi minima.
export function hungarian(cost) {
  const n = cost.length
  const u = new Array(n + 1).fill(0)
  const v = new Array(n + 1).fill(0)
  const p = new Array(n + 1).fill(0)
  const way = new Array(n + 1).fill(0)
  for (let i = 1; i <= n; i++) {
    p[0] = i
    let j0 = 0
    const minv = new Array(n + 1).fill(Infinity)
    const used = new Array(n + 1).fill(false)
    do {
      used[j0] = true
      const i0 = p[j0]
      let delta = Infinity
      let j1 = 0
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j]
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0 }
        if (minv[j] < delta) { delta = minv[j]; j1 = j }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta } else minv[j] -= delta
      }
      j0 = j1
    } while (p[j0] !== 0)
    do {
      const j1 = way[j0]
      p[j0] = p[j1]
      j0 = j1
    } while (j0)
  }
  const rowToCol = new Array(n).fill(-1)
  for (let j = 1; j <= n; j++) if (p[j]) rowToCol[p[j] - 1] = j - 1
  return rowToCol
}

export function createTracker(params = {}) {
  const P = () => ({ ...DEFAULT_TRACKER_PARAMS, ...params })
  let nextId = 1
  // track: { id, x, y (ultima posizione vista), px, py (prevista per il prossimo fotogramma),
  //          vx, vy, missing, color }
  let tracks = []

  // detections: [{ cx, cy, color? }]  ->  array di ID (stesso ordine)
  function update(detections) {
    const { predWeight, colorWeight, maxWait } = P()
    const D = detections.length
    const T = tracks.length

    // Matrice dei costi quadrata (righe = rilevamenti, colonne = tracce), riempita con BIG
    const N = Math.max(D, T)
    const cost = Array.from({ length: N }, () => new Array(N).fill(BIG))
    for (let di = 0; di < D; di++) {
      const d = detections[di]
      for (let ti = 0; ti < T; ti++) {
        const t = tracks[ti]
        const dist = Math.hypot(d.cx - t.px, d.cy - t.py)
        const gate = Math.min(GATE_MAX, GATE + GATE_GROW * t.missing)
        if (dist > gate) continue
        let cd = colorDistance(d.color, t.color)
        if (cd !== null && colorWeight > 0 && cd > COLOR_REJECT) continue
        if (cd === null) cd = COLOR_UNKNOWN
        // distanza + distanza al quadrato: il quadrato rompe i pareggi quando due persone
        // si incrociano (con la sola distanza "scambiare" e "non scambiare" costano uguale)
        const dn = dist / GATE
        cost[di][ti] = dn + 2 * dn * dn + colorWeight * cd
      }
    }
    const rowToCol = N ? hungarian(cost) : []

    const ids = new Array(D).fill(null)
    const matchedTrack = new Set()
    for (let di = 0; di < D; di++) {
      const ti = rowToCol[di]
      if (ti >= 0 && ti < T && cost[di][ti] < BIG) {
        ids[di] = tracks[ti].id
        matchedTrack.add(ti)
        const t = tracks[ti]
        const d = detections[di]
        // velocità osservata dall'ultima volta che l'avevamo visto (anche dopo un'attesa)
        const steps = t.missing + 1
        const ovx = (d.cx - t.x) / steps
        const ovy = (d.cy - t.y) / steps
        t.vx = t.vx * (1 - VEL_SMOOTH) + ovx * VEL_SMOOTH
        t.vy = t.vy * (1 - VEL_SMOOTH) + ovy * VEL_SMOOTH
        t.x = d.cx; t.y = d.cy
        t.px = t.x + predWeight * t.vx
        t.py = t.y + predWeight * t.vy
        t.missing = 0
        // Colore: aggiornato piano piano, ma non quando un'altra persona è sopra/vicina
        // (i pixel si mescolerebbero)
        const crowded = detections.some((o, oi) => oi !== di && Math.hypot(o.cx - d.cx, o.cy - d.cy) < OVERLAP_DIST)
        if (d.color && !crowded) t.color = blendPrint(t.color, d.color, COLOR_RATE)
        else if (d.color && !t.color) t.color = d.color
      }
    }

    // Chi non ha rilevamenti resta in attesa: la posizione prevista continua ad avanzare
    const next = []
    tracks.forEach((t, ti) => {
      if (matchedTrack.has(ti)) { next.push(t); return }
      t.missing++
      if (t.missing > maxWait) return // dimenticato
      t.vx *= VEL_DECAY
      t.vy *= VEL_DECAY
      t.px += predWeight * t.vx
      t.py += predWeight * t.vy
      next.push(t)
    })

    // Rilevamento senza nessuno compatibile: persona nuova, ID nuovo
    for (let di = 0; di < D; di++) {
      if (ids[di] !== null) continue
      const d = detections[di]
      ids[di] = nextId++
      next.push({
        id: ids[di], x: d.cx, y: d.cy, px: d.cx, py: d.cy, vx: 0, vy: 0, missing: 0, color: d.color || null,
      })
    }
    tracks = next
    return ids
  }

  // ID senza rilevamento in questo fotogramma, con la posizione prevista
  function waiting() {
    return tracks
      .filter((t) => t.missing > 0)
      .map((t) => ({ id: t.id, x: t.px, y: t.py, lastX: t.x, lastY: t.y, missing: t.missing }))
  }

  // Posizione prevista di ogni ID noto (serve per abbinare le pose prima di aggiornare)
  function snapshot() {
    return tracks.map((t) => ({ id: t.id, x: t.px, y: t.py, missing: t.missing }))
  }

  return { update, waiting, snapshot }
}
