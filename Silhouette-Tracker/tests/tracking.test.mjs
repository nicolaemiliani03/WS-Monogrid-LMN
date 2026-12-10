// Test senza webcam: node tests/tracking.test.mjs
import { createTracker, hungarian } from '../src/tracking.js'
import { makePrint, extractColorPrint, colorDistance } from '../src/colorprint.js'

let failed = 0
function check(name, ok, info = '') {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : '  -> ' + info}`)
  if (!ok) failed++
}

// Numeri casuali ripetibili
function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)
}

// Impronte di colore (maglia, pantaloni)
function prints(rand) {
  const mk = (torso, legs) => {
    const jit = (c) => c.map((v) => Math.max(0, Math.min(255, v + (rand() - 0.5) * 30)))
    const t = Array.from({ length: 25 }, () => jit(torso))
    const l = Array.from({ length: 16 }, () => jit(legs))
    return makePrint(t, l)
  }
  return {
    rosso: () => mk([200, 30, 30], [30, 30, 40]),
    blu: () => mk([30, 60, 200], [200, 200, 190]),
    verde: () => mk([30, 170, 60], [60, 40, 20]),
    giallo: () => mk([230, 210, 40], [40, 60, 150]),
  }
}

// Simula una scena. people: [{ name, pos(f)->[x,y], visible(f), color }]
// Ritorna gli ID visti per ogni persona.
function simulate(people, frames, { seed = 1, noise = 0.004, params = {} } = {}) {
  const rand = rng(seed)
  const tr = createTracker(params)
  const seen = Object.fromEntries(people.map((p) => [p.name, new Set()]))
  const log = []
  for (let f = 0; f < frames; f++) {
    const dets = []
    for (const p of people) {
      if (!p.visible(f)) continue
      const [x, y] = p.pos(f)
      dets.push({ who: p.name, cx: x + (rand() - 0.5) * 2 * noise, cy: y + (rand() - 0.5) * 2 * noise, color: p.color() })
    }
    // l'ordine in cui MediaPipe elenca le persone è casuale
    for (let i = dets.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [dets[i], dets[j]] = [dets[j], dets[i]]
    }
    const ids = tr.update(dets)
    dets.forEach((d, i) => { seen[d.who].add(ids[i]); log.push([f, d.who, ids[i]]) })
  }
  return { seen, log, tr }
}

function stable(name, res, names) {
  const sets = names.map((n) => [...res.seen[n]])
  const single = sets.every((s) => s.length === 1)
  const distinct = new Set(sets.map((s) => s[0])).size === names.length
  check(name, single && distinct, JSON.stringify(Object.fromEntries(names.map((n, i) => [n, sets[i]]))))
}

const lin = (x0, y0, x1, y1, f0, f1) => (f) => {
  const t = Math.max(0, Math.min(1, (f - f0) / (f1 - f0)))
  return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]
}

// --- 0) Ungherese: uguale alla forza bruta su matrici casuali ---
{
  const rand = rng(7)
  let allOk = true
  const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])))
  for (let k = 0; k < 200; k++) {
    const n = 2 + Math.floor(rand() * 5)
    const m = Array.from({ length: n }, () => Array.from({ length: n }, () => Math.floor(rand() * 20)))
    const r = hungarian(m)
    const sum = (a) => a.reduce((s, c, i) => s + m[i][c], 0)
    const best = Math.min(...perms([...Array(n).keys()]).map(sum))
    if (sum(r) !== best) allOk = false
  }
  check('ungherese = forza bruta (200 matrici)', allOk)
}

// --- 1) Due persone si incrociano, sempre visibili ---
for (const seed of [1, 2, 3, 4, 5]) {
  const c = prints(rng(seed))
  const res = simulate([
    { name: 'A', pos: lin(0.1, 0.5, 0.9, 0.52, 0, 60), visible: () => true, color: c.rosso },
    { name: 'B', pos: lin(0.9, 0.5, 0.1, 0.48, 0, 60), visible: () => true, color: c.blu },
  ], 60, { seed })
  stable(`incrocio a vista, 2 persone (seme ${seed})`, res, ['A', 'B'])
}

// --- 2) A passa davanti a B: B coperto 10, 20, 30 fotogrammi ---
for (const hidden of [10, 20, 30]) {
  for (const seed of [1, 2, 3]) {
    const c = prints(rng(seed))
    const f0 = 20, f1 = f0 + hidden
    const res = simulate([
      // A attraversa tutta la scena; B cammina piano nello stesso verso opposto
      { name: 'A', pos: lin(0.05, 0.5, 0.95, 0.5, 0, 80), visible: () => true, color: c.rosso },
      { name: 'B', pos: lin(0.7, 0.5, 0.3, 0.5, 0, 80), visible: (f) => f < f0 || f >= f1, color: c.blu },
    ], 80, { seed })
    stable(`coperto ${hidden} frame, A davanti a B (seme ${seed})`, res, ['A', 'B'])
  }
}

// --- 3) Tre persone: due si incrociano, una coperta 25 fotogrammi, terza passa ---
for (const seed of [1, 2, 3, 4]) {
  const c = prints(rng(seed))
  const res = simulate([
    { name: 'A', pos: lin(0.1, 0.5, 0.9, 0.5, 0, 90), visible: () => true, color: c.rosso },
    { name: 'B', pos: lin(0.9, 0.52, 0.2, 0.5, 0, 90), visible: (f) => f < 30 || f >= 55, color: c.blu },
    { name: 'C', pos: lin(0.5, 0.15, 0.55, 0.9, 0, 90), visible: () => true, color: c.verde },
  ], 90, { seed })
  stable(`3 persone, B coperto 25 frame (seme ${seed})`, res, ['A', 'B', 'C'])
}

// --- 4) Colori uguali: solo la velocità deve tenere gli ID (incrocio a vista).
// Le due persone si sfiorano a ~0,06 di distanza. Se i centri coincidessero al millimetro
// (distanza < rumore) e i colori fossero uguali, nessun metodo potrebbe distinguerle. ---
for (const seed of [1, 2, 3]) {
  const c = prints(rng(seed))
  const res = simulate([
    { name: 'A', pos: lin(0.1, 0.44, 0.9, 0.47, 0, 50), visible: () => true, color: c.rosso },
    { name: 'B', pos: lin(0.9, 0.56, 0.1, 0.53, 0, 50), visible: () => true, color: c.rosso },
  ], 50, { seed, params: { colorWeight: 0 } })
  stable(`colori uguali, solo previsione (seme ${seed})`, res, ['A', 'B'])
}

// --- 5) Persona che esce davvero e ne entra una nuova ---
{
  const c = prints(rng(1))
  // A esce a destra al frame 30. Dopo 10 fotogrammi entra N (colore diverso) dallo stesso lato.
  const res = simulate([
    { name: 'A', pos: lin(0.3, 0.5, 0.95, 0.5, 0, 30), visible: (f) => f < 30, color: c.rosso },
    { name: 'B', pos: () => [0.2, 0.7], visible: () => true, color: c.verde },
    { name: 'N', pos: lin(0.95, 0.5, 0.8, 0.5, 40, 60), visible: (f) => f >= 40, color: c.giallo },
  ], 70)
  const a = [...res.seen.A], n = [...res.seen.N]
  check('uscita vera + nuova persona (colore diverso): ID nuovo', n.length === 1 && n[0] !== a[0] && !res.seen.B.has(n[0]), JSON.stringify({ a, n }))
}
{
  // Stesso colore, ma rientra dopo l'attesa massima: l'ID vecchio è dimenticato
  const c = prints(rng(2))
  const res = simulate([
    { name: 'A', pos: lin(0.3, 0.5, 0.9, 0.5, 0, 20), visible: (f) => f < 20, color: c.rosso },
    { name: 'A2', pos: () => [0.9, 0.5], visible: (f) => f >= 20 + 60, color: c.rosso },
  ], 100, { params: { maxWait: 45 } })
  const a = [...res.seen.A], a2 = [...res.seen.A2]
  check('rientro dopo l\'attesa massima (60 > 45): ID nuovo', a2.length === 1 && a2[0] !== a[0], JSON.stringify({ a, a2 }))
}
{
  // Rientro entro l'attesa massima: stesso ID
  const c = prints(rng(3))
  const res = simulate([
    { name: 'A', pos: lin(0.3, 0.5, 0.9, 0.5, 0, 20), visible: (f) => f < 20 || f >= 20 + 30, color: c.rosso },
    { name: 'B', pos: () => [0.2, 0.8], visible: () => true, color: c.blu },
  ], 80, { params: { maxWait: 45 } })
  check('rientro entro l\'attesa (30 <= 45): stesso ID', res.seen.A.size === 1, JSON.stringify([...res.seen.A]))
}

// --- 6) La persona coperta compare in waiting() e poi scompare ---
{
  const c = prints(rng(1))
  const tr = createTracker({ maxWait: 5 })
  tr.update([{ cx: 0.2, cy: 0.5, color: c.rosso() }])
  tr.update([{ cx: 0.25, cy: 0.5, color: c.rosso() }])
  tr.update([])
  const w = tr.waiting()
  check('waiting(): ID in attesa con posizione prevista avanti', w.length === 1 && w[0].x > 0.25, JSON.stringify(w))
  for (let i = 0; i < 6; i++) tr.update([])
  check('waiting(): dimenticato dopo maxWait', tr.waiting().length === 0)
}

// --- 7) Impronta di colore da un'immagine finta ---
{
  const w = 40, h = 30
  const img = new Uint8ClampedArray(w * h * 4).fill(255)
  const paint = (x0, y0, x1, y1, [r, g, b]) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; img[i] = r; img[i + 1] = g; img[i + 2] = b }
  }
  paint(10, 5, 20, 15, [200, 30, 30]) // busto rosso
  paint(10, 15, 20, 28, [20, 20, 20]) // gambe nere
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }))
  const set = (i, x, y) => { lm[i] = { x: x / w, y: y / h, visibility: 1 } }
  set(11, 11, 6); set(12, 19, 6); set(23, 12, 15); set(24, 18, 15)
  set(25, 12, 21); set(26, 18, 21); set(27, 12, 27); set(28, 18, 27)
  const p = extractColorPrint(img, w, h, lm)
  const same = makePrint(Array(25).fill([200, 30, 30]), Array(16).fill([20, 20, 20]))
  const other = makePrint(Array(25).fill([30, 60, 200]), Array(16).fill([230, 230, 230]))
  check('impronta da immagine: vicina a "rosso+nero", lontana da "blu+bianco"',
    p && colorDistance(p, same) < 0.2 && colorDistance(p, other) > 0.7,
    JSON.stringify([colorDistance(p, same), colorDistance(p, other)]))
}

console.log(failed ? `\n${failed} test FALLITI` : '\nTutti i test sono passati')
process.exit(failed ? 1 : 0)
