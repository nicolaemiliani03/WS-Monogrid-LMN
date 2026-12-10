// Silhouette Tracker (da branch silhouette-tracker) portato in JavaScript puro, senza Vue:
// webcam -> MediaPipe Pose Landmarker -> sagome con ID stabile { id, centroid, bbox, mask, skeleton }.
// createSilhouetteSource(onFrame) chiama onFrame(lista) a ogni fotogramma elaborato.
// Coordinate normalizzate 0-1, gia' specchiate. waiting:true = persona coperta (posizione prevista).
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import { createTracker } from './tracking.js'
import { extractColorPrint } from './colorprint.js'

// Deve coincidere con la versione installata in package.json
const MP_VERSION = '1.3.0'
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`
const MODEL_BASE = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker'
const modelUrl = (name) => `${MODEL_BASE}/pose_landmarker_${name}/float16/latest/pose_landmarker_${name}.task`

// Parametri regolabili dal pannello Tweakpane
const params = ({
  numPoses: 4,
  opacity: 0.5,
  threshold: 0.5,
  showVideo: true,
  showBoxes: true,
  model: 'full', // lite (veloce) | full | heavy (più preciso, più lento)
  confidence: 0.5, // sicurezza minima di MediaPipe per accettare una persona (più alta = meno falsi)
  dupIou: 0.5, // sovrapposizione oltre cui due scheletri sono la stessa persona (1 = mai unire)
  minLandmarks: 12, // punti del corpo visibili (su 33) per considerarlo una persona vera
  hold: 10, // fotogrammi in cui si tiene l'ultima sagoma (sbiadita) dopo che MediaPipe la perde
  // Tracker (persone che si incrociano)
  predWeight: 1, // peso della velocità/previsione: 0 = ignora il movimento, 1 = lo segue tutto
  colorWeight: 1, // peso del colore dei vestiti nel riconoscere chi è chi (0 = ignora)
  memory: 0.5, // forza della memoria dei pixel: quanto un pixel resta alla stessa persona
  maxWait: 45, // fotogrammi in cui una persona coperta resta "in attesa" prima di essere dimenticata
})
const stats = { fps: 0, debug: 'in attesa' }
const silhouettes = { value: [] }
let listener = null   // chiamata a ogni fotogramma con la lista di sagome
const status = { value: 'idle' } // idle | loading | running | error
const errorMessage = { value: '' }

let landmarker = null
let video = null
let stream = null
let rafId = 0
let lastVideoTime = -1
let tracker = createTracker(params)
const held = new Map() // id -> { item, age }
let frames = 0
let fpsStart = 0

async function createLandmarker() {
  const fileset = await FilesetResolver.forVisionTasks(WASM_URL)
  const make = (delegate) =>
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelUrl(params.model), delegate },
      runningMode: 'VIDEO',
      numPoses: params.numPoses,
      // Soglie più basse: con persone che si sovrappongono tengono agganciata anche quella
      // parzialmente coperta (di default sono 0.5)
      minPoseDetectionConfidence: params.confidence,
      minPosePresenceConfidence: params.confidence,
      minTrackingConfidence: params.confidence,
      outputSegmentationMasks: true,
    })
  // Con la GPU le maschere di segmentazione arrivavano vuote (tutti zeri) su questo
  // computer: usiamo la CPU. Per riprovare la GPU apri la pagina con ?gpu=1
  if (new URLSearchParams(location.search).get('gpu') === '1') {
    try {
      return await make('GPU')
    } catch (e) {
      console.warn('GPU non disponibile, uso la CPU', e)
    }
  }
  return await make('CPU')
}

// Legge la maschera in float; se è tutta a zero prova la lettura a 8 bit (0-255 -> 0-1).
// Ritorna anche max float e max 8 bit per la diagnosi.
function readMask(m) {
  const f = m.getAsFloat32Array()
  let fMax = 0
  for (let i = 0; i < f.length; i++) if (f[i] > fMax) fMax = f[i]
  if (fMax > 0) return { values: f, fMax, uMax: -1 }
  const u = m.getAsUint8Array()
  let uMax = 0
  for (let i = 0; i < u.length; i++) if (u[i] > uMax) uMax = u[i]
  const v = new Float32Array(u.length)
  for (let i = 0; i < u.length; i++) v[i] = u[i] / 255
  return { values: v, fMax, uMax }
}

// Griglia ridotta su cui separiamo le persone (più leggera da calcolare)
const GW = 160
const GH = 120

// Memoria dei pixel: a chi apparteneva ogni pixel nel fotogramma precedente (0 = a nessuno).
// Il bonus massimo (a memory = 1) è MEM_PX pixel di griglia di "distanza regalata".
let owner = new Uint16Array(GW * GH)
const MEM_PX = 12

// Fotogramma video ridotto (stessa griglia della maschera) per leggere i colori dei vestiti
const frameCanvas = document.createElement('canvas')
frameCanvas.width = GW
frameCanvas.height = GH
const frameCtx = frameCanvas.getContext('2d', { willReadFrequently: true })
function grabFrame() {
  try {
    frameCtx.drawImage(video, 0, 0, GW, GH)
    return frameCtx.getImageData(0, 0, GW, GH).data
  } catch (e) {
    return null
  }
}

// Posizione di una persona = centro del busto (spalle e anche), specchiata come le sagome.
// Se spalle/anche non si vedono, media di tutti i punti visibili.
function poseCenter(lm) {
  const vis = (l) => l && (l.visibility === undefined || l.visibility > 0.3)
  let pts = [11, 12, 23, 24].map((i) => lm[i]).filter(vis)
  if (pts.length < 2) pts = lm.filter(vis)
  if (!pts.length) pts = lm
  let sx = 0, sy = 0
  for (const l of pts) { sx += l.x; sy += l.y }
  return { cx: 1 - sx / pts.length, cy: sy / pts.length }
}

// Punti dello scheletro di una persona (in pixel della griglia): i landmark più i
// punti a metà e a 1/4, 3/4 di ogni "osso", così anche braccia e gambe pesano.
function skeletonPoints(landmarks) {
  const pts = []
  const ok = (l) => l && (l.visibility === undefined || l.visibility > 0.3)
  for (const l of landmarks) if (ok(l)) pts.push([l.x * GW, l.y * GH])
  const conns = PoseLandmarker.POSE_CONNECTIONS || []
  for (const { start, end } of conns) {
    const a = landmarks[start], b = landmarks[end]
    if (!ok(a) || !ok(b)) continue
    for (const t of [0.25, 0.5, 0.75]) {
      pts.push([(a.x + (b.x - a.x) * t) * GW, (a.y + (b.y - a.y) * t) * GH])
    }
  }
  return pts
}

// Separa le persone. La maschera di MediaPipe è "persona contro sfondo" e quando due
// persone sono vicine le contiene entrambe. Due passi:
//  1) pose -> ID: il tracker riconosce chi è chi (posizione prevista + colore)
//  2) pixel -> ID: ogni pixel di sagoma va alla persona con costo minore, dove
//     costo = distanza dallo scheletro - bonus se nel fotogramma prima era già di quella persona.
// Il bonus fa sì che quando A passa davanti a B i pixel non saltino all'altra persona.
// Ritorna una sagoma per persona, con il suo ID.
// Una figura è una persona vera solo se ha abbastanza punti del corpo ben visibili e il
// busto (spalle e anche) è visibile. Scarta gli oggetti scambiati per persone.
function isHuman(lm) {
  const vis = (l) => (l && l.visibility !== undefined ? l.visibility : 1)
  let n = 0
  for (const l of lm) if (vis(l) > 0.5) n++
  if (n < params.minLandmarks) return false
  const torso = [11, 12, 23, 24].reduce((a, i) => a + vis(lm[i]), 0) / 4
  return torso > 0.5
}

// Rettangolo e punteggio di uno scheletro (solo punti visibili)
function poseBox(lm) {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0, v = 0, n = 0
  for (const l of lm) {
    const vis = l.visibility !== undefined ? l.visibility : 1
    v += vis; n++
    if (vis < 0.5) continue
    if (l.x < x0) x0 = l.x
    if (l.x > x1) x1 = l.x
    if (l.y < y0) y0 = l.y
    if (l.y > y1) y1 = l.y
  }
  return { x0, y0, x1, y1, score: n ? v / n : 0 }
}

// MediaPipe a volte dà due scheletri sulla stessa persona. Se due rettangoli si
// sovrappongono quasi del tutto (IoU alto) sono la stessa persona: teniamo il più sicuro.
function removeDuplicates(poses) {
  if (poses.length < 2 || params.dupIou >= 1) return poses
  const boxes = poses.map(poseBox)
  const order = poses.map((_, i) => i).sort((a, b) => boxes[b].score - boxes[a].score)
  const kept = []
  for (const i of order) {
    const a = boxes[i]
    const areaA = Math.max(0, a.x1 - a.x0) * Math.max(0, a.y1 - a.y0)
    const dup = kept.some((j) => {
      const b = boxes[j]
      const areaB = Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0)
      const iw = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
      const ih = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
      if (iw <= 0 || ih <= 0) return false
      const inter = iw * ih
      return inter / (areaA + areaB - inter || 1) > params.dupIou
    })
    if (!dup) kept.push(i)
  }
  return kept.sort((a, b) => a - b).map((i) => poses[i])
}

function analyzePoses(result, masks, frame) {
  const poses = removeDuplicates(result.landmarks.filter(isHuman))

  // Maschera unita (massimo tra le maschere) campionata sulla griglia ridotta
  let fg = null
  let t = 0
  if (masks.length) {
    fg = new Float32Array(GW * GH)
    for (const m of masks) {
      const v = readMask(m).values
      const w = m.width, h = m.height
      for (let gy = 0; gy < GH; gy++) {
        const row = Math.floor(((gy + 0.5) * h) / GH) * w
        for (let gx = 0; gx < GW; gx++) {
          const val = v[row + Math.floor(((gx + 0.5) * w) / GW)]
          if (val > fg[gy * GW + gx]) fg[gy * GW + gx] = val
        }
      }
    }
    let peak = 0
    for (let i = 0; i < fg.length; i++) if (fg[i] > peak) peak = fg[i]
    if (peak < 1e-6) fg = null
    else t = params.threshold * peak // soglia relativa al massimo
  }

  // 1) Pose -> ID (anche senza maschera, il tracker deve invecchiare gli ID in attesa)
  const isFg = fg ? (px, py) => fg[py * GW + px] > t : null
  const dets = poses.map((lm) => {
    const c = poseCenter(lm)
    return { ...c, color: frame ? extractColorPrint(frame, GW, GH, lm, isFg) : null }
  })
  const ids = tracker.update(dets)
  if (!fg || !poses.length) { owner = new Uint16Array(GW * GH); return [] }

  // 2) Pixel -> ID, con memoria
  const skel = poses.map(skeletonPoints)
  // Distanza massima di un pixel dallo scheletro (proporzionale alla grandezza della persona):
  // i pixel più lontani (oggetti, sfondo scambiato per persona) non vengono assegnati.
  const caps = skel.map((pts) => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
    for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
    return 0.45 * Math.max(x1 - x0, y1 - y0) + 6
  })
  const bonus = params.memory * MEM_PX
  const nextOwner = new Uint16Array(GW * GH)
  const out = poses.map(() => ({
    data: new Uint8Array(GW * GH), sx: 0, sy: 0, n: 0, minX: GW, minY: GH, maxX: -1, maxY: -1,
  }))
  for (let gy = 0; gy < GH; gy++) {
    for (let gx = 0; gx < GW; gx++) {
      const idx = gy * GW + gx
      if (fg[idx] <= t) continue
      const prev = owner[idx]
      let best = -1, bestC = Infinity
      for (let p = 0; p < skel.length; p++) {
        const pts = skel[p]
        let d2 = Infinity
        for (let k = 0; k < pts.length; k++) {
          const dx = pts[k][0] - gx, dy = pts[k][1] - gy
          const d = dx * dx + dy * dy
          if (d < d2) d2 = d
        }
        const dist = Math.sqrt(d2)
        if (dist > caps[p]) continue
        const c = dist - (prev && prev === ids[p] ? bonus : 0)
        if (c < bestC) { bestC = c; best = p }
      }
      if (best < 0) continue
      const o = out[best]
      o.data[idx] = 1
      nextOwner[idx] = ids[best]
      o.sx += gx; o.sy += gy; o.n++
      if (gx < o.minX) o.minX = gx
      if (gx > o.maxX) o.maxX = gx
      if (gy < o.minY) o.minY = gy
      if (gy > o.maxY) o.maxY = gy
    }
  }
  owner = nextOwner

  // Sagome (scartiamo quelle troppo piccole: rumore). Coordinate specchiate: x -> 1 - x
  const found = []
  out.forEach((o, i) => {
    if (o.n < 20) return
    found.push({
      id: ids[i],
      center: { x: dets[i].cx, y: dets[i].cy },
      // scheletro: 33 punti del corpo, x gia' specchiata (1 - x), y 0..1, v = visibilita'
      skeleton: poses[i].map((l) => ({ x: 1 - l.x, y: l.y, v: l.visibility !== undefined ? l.visibility : 1 })),
      mask: { width: GW, height: GH, data: o.data },
      centroid: { x: 1 - o.sx / o.n / GW, y: o.sy / o.n / GH },
      bbox: {
        x: 1 - (o.maxX + 1) / GW, y: o.minY / GH,
        w: (o.maxX + 1 - o.minX) / GW, h: (o.maxY + 1 - o.minY) / GH,
      },
    })
  })
  return found
}

// Lista finale: sagome visibili + persone coperte (in attesa) con l'ultima sagoma sbiadita
function buildList(found) {
  for (const h of held.values()) h.age++
  for (const f of found) held.set(f.id, { item: f, age: 0 })
  const known = new Set(tracker.snapshot().map((s) => s.id))
  const waiting = new Map(tracker.waiting().map((w) => [w.id, w]))
  const list = []
  for (const [id, h] of held) {
    if (!known.has(id)) { held.delete(id); continue } // dimenticato dal tracker
    if (h.age === 0) { list.push(h.item); continue }
    // Nessuna sagoma in questo fotogramma: niente sagoma nuova, solo l'ultima sbiadita
    // (per params.hold fotogrammi) e il rettangolo spostato alla posizione prevista.
    const w = waiting.get(id)
    const dx = w ? w.x - h.item.center.x : 0
    const dy = w ? w.y - h.item.center.y : 0
    const fade = Math.max(0, 1 - h.age / (params.hold + 1))
    list.push({
      ...h.item,
      waiting: true,
      missing: w ? w.missing : h.age,
      fade,
      mask: fade > 0 ? h.item.mask : null,
      bbox: { ...h.item.bbox, x: h.item.bbox.x + dx, y: h.item.bbox.y + dy },
      centroid: { x: h.item.centroid.x + dx, y: h.item.centroid.y + dy },
      skeleton: h.item.skeleton.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })),   // stesso spostamento
    })
  }
  return list
}

function loop() {
  rafId = requestAnimationFrame(loop)
  if (!landmarker) return // modello in ricarica
  if (!video || video.readyState < 2 || video.currentTime === lastVideoTime) return
  lastVideoTime = video.currentTime

  landmarker.detectForVideo(video, performance.now(), (result) => {
    const masks = result.segmentationMasks || []
    stats.debug = `pose ${result.landmarks.length} | maschere ${masks.length}`
    const found = analyzePoses(result, masks, grabFrame())
    for (const m of masks) m.close() // libera la memoria delle maschere
    silhouettes.value = buildList(found)
    if (listener) listener(silhouettes.value)
    const nWait = silhouettes.value.filter((s) => s.waiting).length
    stats.debug += ` | sagome ${found.length}` + (nWait ? ` | in attesa ${nWait}` : '')
  })

  // FPS aggiornati una volta al secondo
  frames++
  const now = performance.now()
  if (now - fpsStart >= 1000) {
    stats.fps = Math.round((frames * 1000) / (now - fpsStart))
    frames = 0
    fpsStart = now
  }
}

async function start(videoEl) {
  if (status.value === 'loading' || status.value === 'running') return
  video = videoEl
  errorMessage.value = ''
  status.value = 'loading'
  try {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480 },
        audio: false,
      })
    } catch (e) {
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
      const missing = e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')
      throw new Error(
        denied
          ? 'Permesso webcam negato. Consenti l’uso della webcam nelle impostazioni del browser e riprova.'
          : missing
            ? 'Nessuna webcam trovata. Collegane una e riprova.'
            : 'Non riesco ad aprire la webcam: ' + (e && e.message ? e.message : e),
      )
    }
    video.srcObject = stream
    await video.play()
    if (!landmarker) landmarker = await createLandmarker()
    tracker = createTracker(params)
    held.clear()
    owner = new Uint16Array(GW * GH)
    lastVideoTime = -1
    frames = 0
    fpsStart = performance.now()
    status.value = 'running'
    loop()
  } catch (e) {
    console.warn(e.message || e)
    stop()
    errorMessage.value = e.message || String(e)
    status.value = 'error'
  }
}

function stop() {
  cancelAnimationFrame(rafId)
  if (stream) stream.getTracks().forEach((t) => t.stop())
  stream = null
  silhouettes.value = []
  if (listener) listener([])
  if (status.value !== 'error') status.value = 'idle'
}

// Cambia modello mentre gira: ricrea il rilevatore
async function changeModel(name) {
  params.model = name
  if (!landmarker) return
  const old = landmarker
  landmarker = null
  old.close()
  held.clear()
  owner = new Uint16Array(GW * GH)
  stats.debug = 'carico modello ' + name + '...'
  try {
    landmarker = await createLandmarker()
  } catch (e) {
    console.warn(e)
    errorMessage.value = 'Non riesco a caricare il modello ' + name
    status.value = 'error'
  }
}

// Cambia la sicurezza minima di MediaPipe mentre gira
function setConfidence(c) {
  params.confidence = c
  if (landmarker) {
    landmarker.setOptions({ minPoseDetectionConfidence: c, minPosePresenceConfidence: c, minTrackingConfidence: c })
  }
}

// Cambia il numero massimo di persone mentre il tracker gira
function setNumPoses(n) {
  params.numPoses = n
  if (landmarker) landmarker.setOptions({ numPoses: n })
}

export function createSilhouetteSource(onFrame) {
  listener = onFrame
  return { silhouettes, params, stats, status, errorMessage, start, stop, setNumPoses, setConfidence, changeModel }
}
