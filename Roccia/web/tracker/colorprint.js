// Impronta di colore dei vestiti. Nessuna dipendenza dal browser (si può provare con Node).
//
// L'impronta ha due parti: busto e gambe. Ogni parte è un istogramma di 12 caselle:
//  - 8 caselle di tinta (colori veri, pesate: i pixel più colorati contano di più)
//  - 4 caselle di luminosità per i pixel grigi/neri/bianchi (senza una tinta chiara)
// Così "maglia rossa + pantaloni neri" è diversa da "maglia blu + pantaloni chiari".

export const HUE_BINS = 8
export const GRAY_BINS = 4
export const BINS = HUE_BINS + GRAY_BINS

// Aggiunge un pixel RGB (0-255) a un istogramma
export function addPixel(hist, r, g, b) {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const v = max
  const s = max === 0 ? 0 : (max - min) / max
  if (s < 0.22 || v < 0.18) {
    // Grigio / nero / bianco: conta la luminosità
    const k = Math.min(GRAY_BINS - 1, Math.floor(v * GRAY_BINS))
    hist[HUE_BINS + k] += 1
    return
  }
  let h
  const d = max - min
  if (max === r) h = ((g - b) / d + 6) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  // h in [0,6) -> posizione fra 0 e HUE_BINS, divisa fra due caselle vicine (più stabile)
  const pos = (h / 6) * HUE_BINS
  const i0 = Math.floor(pos) % HUE_BINS
  const i1 = (i0 + 1) % HUE_BINS
  const f = pos - Math.floor(pos)
  const w = 0.5 + s // più saturo = più peso
  hist[i0] += w * (1 - f)
  hist[i1] += w * f
}

function normalize(hist) {
  let sum = 0
  for (let i = 0; i < hist.length; i++) sum += hist[i]
  if (sum <= 0) return null
  const out = new Float32Array(hist.length)
  for (let i = 0; i < hist.length; i++) out[i] = hist[i] / sum
  return out
}

// Costruisce un'impronta da liste di pixel [[r,g,b],...]. Utile anche per i test.
export function makePrint(torsoPixels, legsPixels) {
  const region = (px) => {
    if (!px || px.length < MIN_SAMPLES) return null
    const h = new Float32Array(BINS)
    for (const p of px) addPixel(h, p[0], p[1], p[2])
    return normalize(h)
  }
  const torso = region(torsoPixels)
  const legs = region(legsPixels)
  return torso || legs ? { torso, legs } : null
}

const MIN_SAMPLES = 6

// Differenza fra due impronte: 0 = uguali, 1 = completamente diverse.
// Ritorna null se non c'è nessuna parte in comune da confrontare.
export function colorDistance(a, b) {
  if (!a || !b) return null
  let sum = 0
  let n = 0
  let wsum = 0
  for (const [key, weight] of [['torso', 1.2], ['legs', 1]]) {
    const x = a[key], y = b[key]
    if (!x || !y) continue
    let l1 = 0
    for (let i = 0; i < x.length; i++) l1 += Math.abs(x[i] - y[i])
    sum += weight * 0.5 * l1
    wsum += weight
    n++
  }
  return n ? sum / wsum : null
}

// Media mobile lenta: a = quanto pesa l'impronta nuova (es. 0.05)
export function blendPrint(old, fresh, a) {
  if (!old) return fresh
  if (!fresh) return old
  const mix = (x, y) => {
    if (!x) return y
    if (!y) return x
    const o = new Float32Array(x.length)
    for (let i = 0; i < x.length; i++) o[i] = x[i] * (1 - a) + y[i] * a
    return o
  }
  return { torso: mix(old.torso, fresh.torso), legs: mix(old.legs, fresh.legs) }
}

// Landmark usati: spalle 11,12 - fianchi 23,24 - ginocchia 25,26 - caviglie 27,28
const vis = (l, t = 0.4) => l && (l.visibility === undefined || l.visibility > t)

// Calcola l'impronta dai pixel di una persona.
//   rgba: dati del fotogramma ridotto (Uint8ClampedArray RGBA, larghezza w, altezza h)
//   landmarks: punti dello scheletro, coordinate 0-1 NON specchiate
//   isFg(px, py): true se quel pixel è "persona" (evita di leggere lo sfondo); opzionale
export function extractColorPrint(rgba, w, h, landmarks, isFg) {
  const torso = []
  const legs = []
  const take = (list, nx, ny) => {
    const px = Math.round(nx * w - 0.5)
    const py = Math.round(ny * h - 0.5)
    if (px < 0 || py < 0 || px >= w || py >= h) return
    if (isFg && !isFg(px, py)) return
    const i = (py * w + px) * 4
    list.push([rgba[i], rgba[i + 1], rgba[i + 2]])
  }

  // Busto: griglia dentro il quadrilatero spalle-fianchi (funziona anche di schiena e di lato).
  const sL = landmarks[11], sR = landmarks[12]
  let hL = landmarks[23], hR = landmarks[24]
  if (vis(sL) && vis(sR)) {
    if (!(vis(hL) && vis(hR))) {
      // fianchi non visibili: stimiamo un busto lungo circa 1,3 volte la larghezza spalle
      const dx = sR.x - sL.x, dy = sR.y - sL.y
      const len = 1.3
      hL = { x: sL.x - dy * len, y: sL.y + dx * len }
      hR = { x: sR.x - dy * len, y: sR.y + dx * len }
      // il vettore "giù" deve avere y positiva
      if (hL.y < sL.y) {
        hL = { x: sL.x + dy * len, y: sL.y - dx * len }
        hR = { x: sR.x + dy * len, y: sR.y - dx * len }
      }
    }
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 5; j++) {
        const u = 0.2 + (i * 0.6) / 4 // lungo le spalle
        const v = 0.15 + (j * 0.7) / 4 // dalle spalle ai fianchi
        const topX = sL.x + (sR.x - sL.x) * u, topY = sL.y + (sR.y - sL.y) * u
        const botX = hL.x + (hR.x - hL.x) * u, botY = hL.y + (hR.y - hL.y) * u
        take(torso, topX + (botX - topX) * v, topY + (botY - topY) * v)
      }
    }
  }

  // Gambe: punti lungo anca-ginocchio e ginocchio-caviglia
  for (const [a, b, c] of [[23, 25, 27], [24, 26, 28]]) {
    const A = landmarks[a], B = landmarks[b], C = landmarks[c]
    if (vis(A) && vis(B)) {
      for (const t of [0.2, 0.4, 0.6, 0.8]) take(legs, A.x + (B.x - A.x) * t, A.y + (B.y - A.y) * t)
      if (vis(C)) for (const t of [0.2, 0.4, 0.6, 0.8]) take(legs, B.x + (C.x - B.x) * t, B.y + (C.y - B.y) * t)
    }
  }
  return makePrint(torso, legs)
}
