// San Marino — Roccia viva (landing page, Three.js WebGPU + TSL)
//
// Il trackpad (movimento o scorrimento a due dita) e' una DORSALE che avanza nello spazio.
// Come nell'ammasso di cristalli della reference:
//  - dalla dorsale germogliano frammenti allungati che irradiano verso l'esterno;
//  - ogni frammento cresce dalla sua base verso la punta (nascita sfalsata, animata su GPU);
//  - i frammenti grandi generano "figli" piu' piccoli lungo il proprio asse (ramificazione);
//  - NON spariscono: l'ammasso resta e si ispessisce a ogni passaggio;
//  - LIVELLI: i frammenti nuovi nascono nel piano piu' vicino, nitidi e in risalto; invecchiando
//    arretrano in profondita', si sfocano (profondita' di campo) e sfumano nella nebbia di fondo.
//    Cosi' le ultime persone che passano restano sempre le piu' leggibili.
//  - l'aspetto viene dalle tre foto di roccia: ogni frammento ne porta una (mappata sul frammento
//    stesso, quindi resta attaccata mentre cresce e arretra), con piccole variazioni di luminosita'.

import * as THREE from 'three/webgpu';
import { float, vec2, vec3, vec4, attribute, uniform, clamp, pow, mix, texture, triplanarTexture, exp, pass, step, fract,
         positionLocal, positionGeometry, normalGeometry, smoothstep, dot, mrt, output, screenUV, floor, max, min, cos, sin, Fn } from 'three/tsl';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { createSilhouetteSource } from './tracker/silhouette-source.js';
import { createOrbit } from './orbit.js';
import { createImuInput } from './imu-input.js';
import { createSound } from './sound.js';

// ------------------------------------------------------------------ parametri
const P = {
  MAX: +new URLSearchParams(location.search).get('max') || 1000000,   // frammenti totali (oltre, i piu' vecchi si ritirano). Se gli FPS calano prova ?max=400000
  perMeter: 300,         // frammenti per metro di movimento (quantita' di pietre: piu' alto = piu' pietre)
  stillRate: 0,          // fermi = non genera
  spread: 0.22,          // larghezza della dorsale (m)
  depth: 0.55,           // spessore in profondita' (m)
  length: [0.05, 0.36],  // lunghezza dei frammenti (m)
  growTime: [0.35, 1.0], // crescita (s): breve, cosi' la roccia risponde subito al movimento
  delay: [0, 0.15],      // nascita sfalsata (s)
  life: [0, 0],          // DURATA (s) [min, max]: dopo questo tempo il frammento si dissolve. [0, 0] = restano sempre (si sfocano soltanto)
  speedBoost: 1.5,       // reattivita': piu' il punto e' veloce, piu' roccia per metro (0 = proporzionale solo allo spazio)
  kidsChance: 0.55,
  texScale: 4.0,         // ripetizioni della texture per metro (grana visibile sul frammento)
  frontZ: 0.7,           // piano dei frammenti appena nati (piu' vicino alla camera)
  backDepth: 5.0,        // quanto arretrano al massimo (m)
  tauN: 25000,            // SFOCATURA PROGRESSIVA: dopo ~tauN pietre nuove generate una pietra e' sfocata a ~63% (piu' alto = si sfoca piu' lentamente)
  blur: 9,               // intensita' della sfocatura sullo sfondo
  fog: 0.2,              // quanto i frammenti vecchi sfumano nel colore dello sfondo (0..1): basso = restano ben visibili anche se sfocati
  // EFFETTO ASCII: dopo `delay` secondi dalla nascita ogni pietra diventa testo; dopo blurStart si sfoca ma resta visibile
  ascii: {
    enabled: true,
    delay: 2,            // secondi di pietra nitida prima della trasformazione
    fade: 1.6,           // durata della dissolvenza pietra -> caratteri (s)
    opacity: 0.7,        // opacita' dei caratteri (0..1)
    blurStart: 10,       // eta' (s) a cui inizia la sfocatura del testo
    blurEnd: 15,         // eta' (s) a cui la sfocatura e' al massimo (poi resta li')
    cell: 11,            // altezza della cella in pixel CSS (la larghezza e' 0.55 volte)
    blurMax: 1.3,        // sfocatura massima, in celle (raggio)
    minVisible: 0.35,    // intensita' minima del testo sfocato (0..1): non sparisce mai
    gamma: 0.5,          // curva della luminosita' -> carattere (piu' basso = piu' caratteri densi)
    lumLow: 0.3,        // luminosita' (dopo la curva) che corrisponde al carattere piu' rado
    lumHigh: 0.85,       // luminosita' che corrisponde al carattere piu' denso
    boost: 1.0,          // spinta di luminosita' del colore dei caratteri
    saturation: 2.0,     // quanto il colore dei caratteri e' piu' vivo di quello della pietra (oro/beige)
  },
  // scheletro delle persone (camera): un pennello per punto importante del corpo
  skeleton: {
    joints: { mani: 1.0, busto: 1.0 },   // guadagno per gruppo di punti (0 = spento)
    minVis: 0.5,         // visibilita' minima di un punto (0..1): sotto, il suo pennello si spegne
    total: 2.5,        // roccia totale per persona: si divide tra i punti attivi (5 pennelli != 5 volte piu' roccia)
    deadZone: 0.004,     // un punto deve spostarsi di almeno tanti metri per muovere il pennello (toglie il tremolio)
    useCenter: false,    // pennello al centro della sagoma, come prima
    centro: 1.0,         // guadagno del pennello al centro
    bones: false,        // roccia anche lungo le ossa (pennelli a meta' di braccia, gambe, tronco)
    bonesGain: 0.8,      // roccia totale delle ossa per persona (si divide tra le ossa visibili)
  },
  // vista laterale col cursore: la camera ruota attorno all'ammasso (angoli in gradi). Il disegno resta sulla vista frontale.
  view: {
    orbit: true,         // false = camera ferma in vista frontale
    sens: 1,             // sensibilita' (1 = il bordo dello schermo raggiunge l'angolo massimo)
    smooth: 6,           // reattivita' dello smorzamento (piu' alto = piu' pronto)
    maxYaw: 55,          // sinistra/destra
    maxPitch: 35,        // su/giu'
    invertY: false,      // inverte su/giu'
    pivotZ: -1.5,        // profondita' del centro attorno a cui ruota (l'ammasso va da +0.7 a circa -5)
    mouseBrushWithCam: false,   // con la webcam accesa il mouse serve solo per la vista (true = disegna anche)
  },
};
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (r) => rnd(r[0], r[1]);
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 0.7;

// ------------------------------------------------------------------ renderer / scena
const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: new URLSearchParams(location.search).has('webgl') });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.prepend(renderer.domElement);
try { await renderer.init(); } catch (e) { document.getElementById('fallback').style.display = 'grid'; throw e; }

const BG = new THREE.Color('#000000');   // sfondo nero (prima era grigio chiaro #d6d9da)
const scene = new THREE.Scene();
scene.background = BG;
const camera = new THREE.PerspectiveCamera(14, innerWidth / innerHeight, 1, 80);
const CAM_Z = 16;
camera.position.set(0, 0, CAM_Z);
scene.add(new THREE.HemisphereLight(0xf4f6f7, 0x8d877b, 1.25));
const sun = new THREE.DirectionalLight(0xfff0dc, 2.4);
sun.position.set(-3, 4.5, 8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 5, bottom: -5, near: 1, far: 30 });
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.03;
scene.add(sun);

// area visibile sul piano z=0 (dove vive il cursore)
let viewH = 0, viewW = 0;
function resizeView() {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  viewH = 2 * CAM_Z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  viewW = viewH * camera.aspect;
}
resizeView();
addEventListener('resize', resizeView);

// vista laterale: orbita attorno a (0,0,pivotZ); a cursore centrato la camera sta in (0,0,CAM_Z) come prima
const orbit = createOrbit(P.view);
function updateCamera(dt) {
  const { yaw, pitch } = P.view.orbit ? orbit.update(dt) : { yaw: 0, pitch: 0 };   // orbit false = vista frontale
  const pz = P.view.pivotZ, R = CAM_Z - pz, cp = Math.cos(pitch);
  camera.position.set(R * Math.sin(yaw) * cp, R * Math.sin(pitch), pz + R * Math.cos(yaw) * cp);
  camera.lookAt(0, 0, pz);
}

// IMU: stessa interfaccia del cursore, orbit.setTarget(x, y). ?imu=sim per provare senza Arduino.
const imu = createImuInput({
  onTarget: (x, y) => orbit.setTarget(x, y),
  onStatus: (s) => { if (typeof imuBtn !== 'undefined') imuBtn.textContent = s === 'connesso' ? 'IMU connessa' : s === 'simulazione' ? 'IMU (simulata)' : s === 'disconnesso' ? 'Connetti IMU' : s; },
});

// ------------------------------------------------------------------ texture (grana della pietra)
const loader = new THREE.TextureLoader();
const stoneTex = ['3210', '3211', '3212'].map((id) => {
  const t = loader.load(`./assets/stone${id}.jpg`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
});

// ------------------------------------------------------------------ forma: scheggia allungata, base nell'origine
// involucro convesso -> facce piane e spigoli vivi (pietra.jpg); asse lungo +X, base in x=0
function makeShard(seed) {
  let s = seed * 9301 + 49297;
  const R = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  const pts = [];
  const n = 10 + ((R() * 6) | 0);
  const w = 0.34 + R() * 0.16;
  for (let i = 0; i < n; i++) {
    const x = Math.pow(R(), 0.85) * 1.15;
    const r = w * (1 - 0.5 * (x / 1.2)) * (0.7 + 0.5 * R());      // si assottiglia verso la punta
    const a = R() * Math.PI * 2;
    pts.push(new THREE.Vector3(x, Math.sin(a) * r * 0.6, Math.cos(a) * r));
  }
  for (let k = 0; k < 4; k++) pts.push(new THREE.Vector3(-0.05 + R() * 0.04, (R() - .5) * w * 0.9, (R() - .5) * w * 1.3));   // base
  pts.push(new THREE.Vector3(1.12 + R() * 0.1, (R() - .5) * 0.12, (R() - .5) * 0.12));                                   // punta
  let g = new ConvexGeometry(pts);
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ materiale: crescita + colore per istanza
const uTime = uniform(0);
const nT = attribute('aT', 'vec3');
const nBirth = nT.x, nDur = nT.y, nDeath = nT.z;
const nColor = attribute('aColor', 'vec3');
const nO = attribute('aO', 'vec3');        // origine (base) del frammento in coordinate mondo
const age = uTime.sub(nBirth);
const g01 = clamp(age.div(nDur), 0, 1);
const grow = float(1).sub(pow(float(1).sub(g01), 3));                       // ease-out cubico: scatta e si assesta
const dead = clamp(uTime.sub(nDeath).div(2.5), 0, 1);
const life = grow.mul(float(1).sub(dead.mul(dead)));

// livelli: profondita' in funzione dell'eta' (veloce all'inizio, poi sempre piu' lenta)
// la sfocatura dipende da QUANTE pietre nuove sono nate dopo questa (non dal tempo): se nessuno si muove non cambia niente
const uTotal = uniform(0);
const nSeq = attribute('aSeq', 'float');
const newer = clamp(uTotal.sub(nSeq), 0, 1e7);
// le pietre appena nate restano NITIDE: la sfocatura parte solo dopo ~1-3 s dalla nascita (anche se ne nascono tante di nuove)
const back = float(1).sub(exp(newer.negate().div(P.tauN))).mul(smoothstep(1.0, 3.0, age));   // 0 = davanti (nitido), 1 = in fondo (sfocato)
const dBack = back.mul(P.backDepth);
const kPersp = float(CAM_Z).add(dBack).div(float(CAM_Z));                    // compensa la prospettiva: stessa posizione e dimensione apparenti
// NB: in Three.js l'instancing e' gia' applicato quando positionNode viene valutato -> positionLocal e' in spazio mondo.
// cresce dalla base (life), si ingrandisce di k e si sposta in fuori (k) e indietro (dBack): stessa posizione e dimensione apparenti
const grownPos = nO.add(positionLocal.sub(nO).mul(life).mul(kPersp))
  .add(vec3(nO.x.mul(kPersp.sub(1)), nO.y.mul(kPersp.sub(1)), dBack.negate()));

const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
mat.positionNode = grownPos;
mat.castShadowPositionNode = grownPos;
// per-istanza: aColor = (indice texture, lunghezza, seme casuale)
const nTexIdx = nColor.x, nLen = nColor.y, nSeed = nColor.z;
// coordinate della texture: spazio della geometria del frammento (stabile) x lunghezza = metri; offset casuale per frammento
const tcoord = positionGeometry.mul(nLen).mul(P.texScale).add(vec3(nSeed.mul(7.3), nSeed.mul(3.1), nSeed.mul(5.7)));
const sample = (t) => triplanarTexture(texture(t), null, null, float(1), tcoord, normalGeometry).rgb;
const tex = mix(mix(sample(stoneTex[0]), sample(stoneTex[1]), step(0.5, nTexIdx)), sample(stoneTex[2]), step(1.5, nTexIdx));
const tone = float(0.88).add(fract(nSeed.mul(13.7)).mul(0.26));                // piccola variazione di luminosita' per frammento
const fresh = float(1).sub(smoothstep(0, 3.5, age));                          // appena nato: piu' chiaro
const recent = exp(clamp(age, 0, 1e4).negate().div(9));                       // evidenza delle ultime presenze (~9 s)
const base = tex.mul(tone).mul(1.12);
const grey = vec3(dot(base, vec3(0.3, 0.59, 0.11)));
const vivid = mix(grey, base, float(1).add(recent.mul(0.45))).mul(float(1).add(recent.mul(0.22)));   // nuovi: piu' saturi e luminosi
const faded = mix(vivid, vec3(BG.r, BG.g, BG.b).mul(0.97), back.mul(P.fog));                           // vecchi: nebbia di fondo
mat.colorNode = faded.add(vec3(0.06, 0.055, 0.045).mul(fresh));
// seconda uscita del passaggio scena: (eta' in secondi, copertura 1) della pietra visibile in ogni pixel; (0,0) = nessuna pietra.
// Sui bordi l'antialiasing media entrambi i valori: eta' vera = r / g
mat.mrtNode = mrt({ age: vec4(clamp(age, 0, 60), 1, 0, 1) });

const VARIANTS = 4;
const pools = [];
const zero = new THREE.Matrix4().makeScale(0, 0, 0);
for (let v = 0; v < VARIANTS; v++) {
  const max = Math.floor(P.MAX / VARIANTS);
  const geo = makeShard(v + 3);
  const pool = {
    max, cursor: 0, n: 0, geo, dirty: false,   // n = posti occupati
    T: new Float32Array(max * 3), used: new Uint8Array(max), color: new Float32Array(max * 3),   // T = (nascita, durata, morte)
    O: new Float32Array(max * 3),
    seq: new Float32Array(max),                                                                // ordine di nascita (numero progressivo)
  };
  for (let i = 0; i < max; i++) { pool.T[i * 3] = 1e9; pool.T[i * 3 + 1] = 1; pool.T[i * 3 + 2] = 1e9; }
  pool.aT = new THREE.InstancedBufferAttribute(pool.T, 3);
  pool.aColor = new THREE.InstancedBufferAttribute(pool.color, 3);
  pool.aO = new THREE.InstancedBufferAttribute(pool.O, 3);
  pool.aSeq = new THREE.InstancedBufferAttribute(pool.seq, 1);
  geo.setAttribute('aSeq', pool.aSeq);
  geo.setAttribute('aT', pool.aT); geo.setAttribute('aColor', pool.aColor);
  geo.setAttribute('aO', pool.aO);
  pool.mesh = new THREE.InstancedMesh(geo, mat, max);
  pool.mesh.frustumCulled = false;
  pool.mesh.castShadow = pool.mesh.receiveShadow = true;
  for (let i = 0; i < max; i++) pool.mesh.setMatrixAt(i, zero);
  scene.add(pool.mesh);
  pools.push(pool);
}

let total = 0;     // frammenti generati finora

// ------------------------------------------------------------------ generazione
const sim = { time: 0, brushes: new Map() };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _d = new THREE.Vector3();
const _X = new THREE.Vector3(1, 0, 0);

function spawnShard(px, py, pz, dir, length, delay) {
  const pool = pools[(Math.random() * VARIANTS) | 0];
  if (pool.n >= pool.max) return false;        // pieno: le pietre non si ritirano mai, finche' non premi R niente di nuovo
  let i = -1;
  for (let k = 0; k < pool.max; k++) {
    const j = (pool.cursor + k) % pool.max;
    if (!pool.used[j]) { i = j; pool.cursor = (j + 1) % pool.max; break; }
  }
  if (i < 0) return false;
  _q.setFromUnitVectors(_X, dir);
  _q2.setFromAxisAngle(dir, Math.random() * Math.PI * 2);
  _q.premultiply(_q2);
  _s.set(length, length * rnd(0.75, 1.3), length * rnd(0.75, 1.3));
  _p.set(px, py, pz);
  _m.compose(_p, _q, _s);
  pool.mesh.setMatrixAt(i, _m);
  pool.O[i * 3] = px; pool.O[i * 3 + 1] = py; pool.O[i * 3 + 2] = pz;
  pool.T[i * 3] = sim.time + delay;
  pool.T[i * 3 + 1] = pick(P.growTime) * (0.55 + length * 2.2);
  pool.T[i * 3 + 2] = P.life && P.life[1] > 0 ? sim.time + delay + pick(P.life) : 1e9;   // morte programmata (durata scia)
  pool.used[i] = 1; pool.n++;
  pool.seq[i] = total;
  pool.color[i * 3] = Math.floor(Math.random() * 3); pool.color[i * 3 + 1] = length; pool.color[i * 3 + 2] = Math.random();
  pool.dirty = true;
  total++;
  return true;
}

// un germoglio sulla dorsale: direzione = perpendicolare alla traiettoria + rumore (irradia verso l'esterno)
const _t = new THREE.Vector3(), _n = new THREE.Vector3();
function sprout(x, y, z, tan, front) {
  const px = x + gauss() * P.spread * 0.5 * (front ? 0.5 : 1);
  const py = y + gauss() * P.spread * 0.5 * (front ? 0.5 : 1);
  const pz = z + P.frontZ + gauss() * P.depth * 0.5;
  // lato: perpendicolare nel piano dello schermo, a sinistra o a destra, piu' una quota in profondita'
  _n.set(-tan.y, tan.x, 0).multiplyScalar(Math.random() < 0.5 ? -1 : 1);
  _d.copy(_n).multiplyScalar(rnd(0.35, 1.0))
    .addScaledVector(tan, gauss() * 0.45)
    .add(_t.set(gauss() * 0.3, gauss() * 0.3, gauss() * 0.85));
  if (_d.lengthSq() < 1e-4) _d.set(0, 1, 0);
  _d.normalize();
  // lunghezze: molti medio-piccoli, pochi grandi; sul fronte piccoli (come l'ammasso che avanza)
  const L = (P.length[0] + (P.length[1] - P.length[0]) * Math.pow(Math.random(), 2.1)) * (front ? 0.5 : 1);
  const delay = pick(P.delay);
  const dir = _d.clone();
  spawnShard(px, py, pz, dir, L, delay);
  if (L > 0.14 && Math.random() < P.kidsChance) {          // ramificazione lungo l'asse
    const kids = 2 + ((Math.random() * 5) | 0);
    for (let k = 0; k < kids; k++) {
      const u = rnd(0.25, 0.85);
      const kd = dir.clone().add(new THREE.Vector3(gauss(), gauss(), gauss()).multiplyScalar(0.55)).normalize();
      spawnShard(px + dir.x * L * u, py + dir.y * L * u, pz + dir.z * L * u, kd, L * rnd(0.25, 0.6), delay + rnd(0.15, 0.6));
    }
  }
}

function stepBrush(b, dt) {
  if (!b.prev) { b.prev = b.pos.clone(); return; }
  const seg = b.pos.distanceTo(b.prev);
  const moved = seg < viewW * 0.8 ? seg : 0;                   // ignora i salti di ingresso
  if (moved > 1e-5) b.tan.subVectors(b.pos, b.prev).multiplyScalar(1 / moved);
  // reattivita': piu' il punto e' veloce, piu' roccia per metro (velocita' di riferimento = un quarto di schermo al secondo)
  const speed = dt > 0 ? moved / dt : 0;
  const boost = 1 + P.speedBoost * Math.min(speed / (viewW * 0.25), 3);
  b.budget += moved * P.perMeter * b.gain * boost + P.stillRate * dt;
  let guard = 0;
  while (b.budget >= 1 && guard++ < 260) {
    b.budget -= 1;
    const t = moved > 0 ? Math.random() : 1;
    // t vicino a 1 = il fronte: piccoli germogli; il resto = corpo della dorsale
    sprout(b.prev.x + (b.pos.x - b.prev.x) * t, b.prev.y + (b.pos.y - b.prev.y) * t, 0, b.tan, t > 0.8);
  }
  b.budget = Math.min(b.budget, 3);
  b.prev.copy(b.pos);
}

const sound = createSound();
let lastTotal = 0;
let sweepAt = 0;
function stepSim(dt) {
  sim.time += dt;
  // libera gli slot dei frammenti gia' dissolti (la dissolvenza dura 2.5 s) per riusarli
  if (sim.time >= sweepAt) {
    sweepAt = sim.time + 0.5;
    for (const p of pools) {
      for (let i = 0; i < p.max; i++) {
        if (p.used[i] && p.T[i * 3 + 2] + 2.5 < sim.time) { p.used[i] = 0; p.n--; p.T[i * 3] = 1e9; p.T[i * 3 + 2] = 1e9; p.dirty = true; }
      }
    }
  }
  for (const b of sim.brushes.values()) if (b.active) stepBrush(b, dt);
  for (const p of pools) if (p.dirty) {
    p.mesh.instanceMatrix.needsUpdate = true;
    p.aT.needsUpdate = p.aColor.needsUpdate = p.aO.needsUpdate = p.aSeq.needsUpdate = true;
    p.dirty = false;
  }
  uTime.value = sim.time;
  uTotal.value = total;
  sound.feed(total - lastTotal, dt); lastTotal = total;   // suono delle nuove pietre
}
function resetSim() {
  sim.time = 0; sweepAt = 0; total = 0; lastTotal = 0; sim.brushes.clear();
  for (const p of pools) { for (let i = 0; i < p.max; i++) { p.T[i * 3] = 1e9; p.T[i * 3 + 2] = 1e9; } p.used.fill(0); p.n = 0; p.cursor = 0; p.aT.needsUpdate = true; }
}

// ------------------------------------------------------------------ input: movimento + scorrimento
const ndcToWorld = (nx, ny) => new THREE.Vector3((nx - 0.5) * viewW, -(ny - 0.5) * viewH, 0);   // piano z=0 davanti alla camera
function brush(id) {
  let b = sim.brushes.get(id);
  if (!b) { b = { pos: new THREE.Vector3(), prev: null, tan: new THREE.Vector3(1, 0, 0), budget: 0, active: false, gain: 1 }; sim.brushes.set(id, b); }
  return b;
}
function setBrush(id, p, gain = 1) {
  const b = brush(id);
  if (p) { b.pos.copy(p); b.active = true; b.gain = gain; }
  else { b.active = false; b.prev = null; }
}
// pennello di un punto dello scheletro: segue il punto solo se si sposta oltre la zona morta (niente tremolio da fermo)
function setJoint(id, p, gain) {
  const b = brush(id);
  if (!b.active) { b.pos.copy(p); b.prev = null; }
  else if (b.pos.distanceTo(p) > P.skeleton.deadZone) b.pos.copy(p);
  b.active = true; b.gain = gain;
}
let last = { x: 0.5, y: 0.5 };
let interacted = false;
const touch = () => { if (!interacted) { interacted = true; document.body.classList.add('touched'); sim.brushes.delete('ghost'); } };
addEventListener('pointermove', (e) => {
  touch();
  last = { x: e.clientX / innerWidth, y: e.clientY / innerHeight };
  if (!imu.connected) orbit.setTarget(last.x * 2 - 1, last.y * 2 - 1);     // con l'IMU attivo la vista non segue piu' il cursore
  if (P.view.mouseBrushWithCam || cam.status.value !== 'running') setBrush('mouse', ndcToWorld(last.x, last.y));
  else setBrush('mouse', null);                                              // webcam accesa: il mouse non fa nascere roccia
});
document.addEventListener('pointerleave', () => setBrush('mouse', null));
// scorrimento a due dita / rotella: spinge un tratto di dorsale nella direzione dello scroll
addEventListener('wheel', (e) => {
  e.preventDefault();
  touch();
  const b = brush('wheel');
  const k = viewH / innerHeight;
  const from = ndcToWorld(last.x, last.y);
  const dx = THREE.MathUtils.clamp(e.deltaX, -120, 120) * k * 1.6, dy = THREE.MathUtils.clamp(e.deltaY, -120, 120) * k * 1.6;
  b.prev = from.clone();
  b.pos.set(from.x + dx, from.y - dy, 0);
  b.active = true; b.gain = 1.2;
  stepBrush(b, 0);
  b.active = false;
  // il cursore prosegue da dove e' arrivato lo scroll
  last = { x: last.x + dx / viewW, y: last.y + dy / viewH };
  last.x = THREE.MathUtils.clamp(last.x, 0.02, 0.98); last.y = THREE.MathUtils.clamp(last.y, 0.02, 0.98);
}, { passive: false });

// API tracking: window.rockGrowth.setTrackers([[x,y], ...]) con x,y normalizzati 0..1 (MediaPipe); un pennello per indice.
const seen = new Set();
const hudUsers = document.getElementById('hud-users'), hudCounter = document.getElementById('hud-counter');
const everSeen = new Set();
const ignored = new Set();   // persone gia' presenti quando si azzera col tasto R: non contano
let lastIds = [];
function resetCounter() {
  everSeen.clear();
  for (const id of lastIds) ignored.add(id);
  if (window.rockGrowth) window.rockGrowth.stats = { users: window.rockGrowth.stats.users, counter: 0 };
  if (hudCounter) hudCounter.textContent = 0;
}
function updateStats(list) {
  let users = 0;
  lastIds = list.map((s) => s.id);
  for (const s of list) { if (!ignored.has(s.id)) everSeen.add(s.id); if (!s.waiting) users++; }
  window.rockGrowth.stats = { users, counter: everSeen.size };
  if (hudUsers) hudUsers.textContent = users;
  if (hudCounter) hudCounter.textContent = everSeen.size;
}
window.rockGrowth = {
  stats: { users: 0, counter: 0 },
  setTrackers(pts) {
    touch(); seen.clear();
    pts.forEach(([x, y], k) => { setBrush('t' + k, ndcToWorld(x, y)); seen.add('t' + k); });
    for (const id of [...sim.brushes.keys()]) if (id.startsWith('t') && !seen.has(id)) setBrush(id, null);
  },
  advance(seconds) { for (let t = 0; t < seconds; t += 1 / 30) stepSim(1 / 30); },   // per test/anteprime
  reset: resetSim, params: P, sim, pools, camera, orbit, ndcToWorld, get total() { return total; },
};

// ------------------------------------------------------------------ frasi al centro (a turno)
P.frasi = { ogni: 20, visibile: 6, dissolvenza: 1 };   // secondi, modificabili dalla console
const FRASI = [
  'WHAT HAPPENS WHEN PEOPLE<br><span class="g">MERGE</span> WITH <span class="g">SAN MARINO</span>?',
  'EVERY<br><span class="g">PRESENCE MATTERS</span>',
  "LET'S FIND OUT WHAT<br>WE'VE <span class=\"g\">CREATED TOGETHER</span>",
  '<span class="g">TAKE THE CONTROLLER</span><br>AND TRY IT OUT',
];
const fraseEl = document.getElementById('frase');
let fraseTimer = 0, fraseIdx = 0, fraseLast = performance.now();
function mostraFrase(n) {
  if (!fraseEl) return;
  const { visibile, dissolvenza } = P.frasi;
  clearTimeout(fraseTimer);
  fraseEl.innerHTML = FRASI[((n % FRASI.length) + FRASI.length) % FRASI.length];
  fraseEl.style.transition = `opacity ${dissolvenza}s linear`;
  void fraseEl.offsetWidth;
  fraseEl.style.opacity = '1';
  fraseTimer = setTimeout(() => { fraseEl.style.opacity = '0'; }, Math.max(0, visibile - dissolvenza) * 1000);
}
window.rockGrowth.mostraFrase = mostraFrase;
setInterval(() => {
  if (performance.now() - fraseLast < P.frasi.ogni * 1000) return;   // 'ogni' letto a ogni controllo
  fraseLast = performance.now();
  mostraFrase(fraseIdx++);
}, 200);

addEventListener('keydown', (e) => { if (e.key === 'r') { resetSim(); resetCounter(); } });

// ------------------------------------------------------------------ Silhouette Tracker (webcam -> MediaPipe)
// Ogni persona inquadrata = uno SCHELETRO (33 punti di MediaPipe, specchiati, 0..1): ogni punto importante
// (mani e busto) guida un pennello con ID stabile 'p<ID>:<nome>'.
// Si attiva con il pulsante in basso a sinistra, col tasto C, oppure aprendo la pagina con ?cam=1. Tasto D = anteprima.
const camVideo = document.createElement('video');
camVideo.muted = true; camVideo.playsInline = true;
const dbg = document.createElement('canvas');
dbg.width = 224; dbg.height = 168;
Object.assign(dbg.style, { position: 'fixed', left: '16px', top: 'auto', right: 'auto', bottom: '16px', width: '224px', height: '168px', zIndex: 5,
  borderRadius: '8px', background: '#000a', display: 'none', pointerEvents: 'none', transform: 'none' });
dbg.style.position = 'fixed';
document.body.append(dbg);
const dctx = dbg.getContext('2d');
const camBtn = document.createElement('button');
camBtn.textContent = 'Attiva camera';
Object.assign(camBtn.style, { position: 'fixed', left: '16px', bottom: '16px', zIndex: 6, font: '500 13px "Helvetica Neue", Arial, sans-serif',
  padding: '9px 16px', border: '1px solid #55595a', borderRadius: '999px', background: 'rgba(20,20,20,.75)', color: '#e6e6e6', cursor: 'pointer' });
document.body.append(camBtn);

// Punti dello scheletro che guidano un pennello (numeri = landmark di MediaPipe). g = gruppo del guadagno in P.skeleton.joints
const JOINTS = [
  { n: 'mano15', g: 'mani', pts: [15] },         // polsi
  { n: 'mano16', g: 'mani', pts: [16] },
  { n: 'busto', g: 'busto', pts: [11, 12, 23, 24] }, // centro del busto: punto medio tra spalle e anche
];
// "ossa" (coppie di punti): solo il contorno del busto (spalle e anche). Testa, braccia e gambe non vengono lette.
const BONES = [[11, 12], [12, 24], [24, 23], [23, 11]];
// linee disegnate nell'anteprima: solo il contorno del busto (le mani sono punti)
const DRAW_BONES = BONES;
const idColor = (id) => `hsl(${(id * 67) % 360} 90% 65%)`;
// media dei punti (se uno non e' abbastanza visibile -> null)
function skPoint(sk, idx, minVis) {
  let x = 0, y = 0;
  for (const i of idx) { const q = sk[i]; if (!q || q.v < minVis) return null; x += q.x; y += q.y; }
  return { x: x / idx.length, y: y / idx.length };
}

let camSeen = new Set();
function onSilhouettes(list) {
  touch();
  updateStats(list);
  camSeen.clear();
  const K = P.skeleton;
  for (const s of list) {
    const pid = 'p' + s.id;
    // bersagli di questa persona: { id, pos, w } (w = peso del punto); poi la roccia si divide tra i punti attivi
    const targets = [], known = [];
    if (K.useCenter) known.push(pid + ':centro');
    for (const j of JOINTS) known.push(pid + ':' + j.n);
    const sk = s.skeleton;
    if (!s.waiting && sk) {                                    // coperta da un'altra persona: non spinge
      for (const j of JOINTS) {
        const w = K.joints[j.g] || 0, q = skPoint(sk, j.pts, K.minVis);
        if (q && w > 0) targets.push({ id: pid + ':' + j.n, pos: ndcToWorld(q.x, q.y), w, bone: false });
      }
      if (K.bones) {
        for (const [a, b] of BONES) {
          const q = skPoint(sk, [a, b], K.minVis), id = pid + ':o' + a + '-' + b;
          known.push(id);
          if (q) targets.push({ id, pos: ndcToWorld(q.x, q.y), w: 1, bone: true });
        }
      }
    }
    const nJ = targets.filter((t) => !t.bone).length, nB = targets.length - nJ;
    for (const t of targets) {
      const gain = t.bone ? K.total * K.bonesGain / nB : K.total * t.w / nJ;
      setJoint(t.id, t.pos, gain);
    }
    if (K.useCenter) {
      const id = pid + ':centro';
      if (!s.waiting) setBrush(id, ndcToWorld(s.centroid.x, s.centroid.y), K.centro); else setBrush(id, null);
    }
    const on = new Set(targets.map((t) => t.id));
    for (const id of known) { camSeen.add(id); if (!on.has(id) && !id.endsWith(':centro')) setBrush(id, null); }
  }
  // pulizia: persone sparite (e vecchi pennelli 'p...' senza ':')
  for (const id of [...sim.brushes.keys()]) if (id.startsWith('p') && !camSeen.has(id)) sim.brushes.delete(id);
  drawPreview(list);
}
// anteprima: scheletro (linee tra i punti connessi + cerchietti sui punti-pennello), colore per ID; tratteggiato se in attesa
function drawPreview(list) {
  const W = dbg.width, H = dbg.height;
  dctx.clearRect(0, 0, W, H);
  dctx.fillStyle = 'rgba(0,0,0,.45)'; dctx.fillRect(0, 0, W, H);
  const K = P.skeleton;
  for (const s of list) {
    const sk = s.skeleton, col = idColor(s.id);
    dctx.strokeStyle = col; dctx.fillStyle = col; dctx.lineWidth = 2;
    dctx.globalAlpha = s.waiting ? 0.45 : 1;
    dctx.setLineDash(s.waiting ? [4, 4] : []);
    if (sk) {
      dctx.beginPath();
      for (const [a, b] of DRAW_BONES) {
        if (!sk[a] || !sk[b] || sk[a].v < K.minVis || sk[b].v < K.minVis) continue;
        dctx.moveTo(sk[a].x * W, sk[a].y * H); dctx.lineTo(sk[b].x * W, sk[b].y * H);
      }
      dctx.stroke();
      for (const j of JOINTS) {
        if (!(K.joints[j.g] > 0)) continue;
        const q = skPoint(sk, j.pts, K.minVis);
        if (!q) continue;
        dctx.beginPath(); dctx.arc(q.x * W, q.y * H, 4, 0, 7); dctx.fill();
      }
    }
    dctx.setLineDash([]); dctx.globalAlpha = 1;
    dctx.fillStyle = '#fff'; dctx.font = '11px sans-serif';
    dctx.fillText('#' + s.id + (s.waiting ? ' (attesa)' : ''), s.bbox.x * W + 3, Math.max(11, s.bbox.y * H - 3));
  }
}
const cam = createSilhouetteSource(onSilhouettes);
cam.params.showVideo = false;
async function startCam() {
  camBtn.textContent = 'Caricamento…'; camBtn.disabled = true;
  await cam.start(camVideo);
  if (cam.status.value === 'running') { camBtn.style.display = 'none'; dbg.style.display = 'block'; }
  else { camBtn.disabled = false; camBtn.textContent = cam.errorMessage.value || 'Riprova camera'; }
}
camBtn.addEventListener('click', startCam);

// ---- IMU (Arduino Nano + MPU6050) al posto del cursore per ruotare la scena
const imuBtn = document.createElement('button');
imuBtn.textContent = 'Connetti IMU';
Object.assign(imuBtn.style, { position: 'fixed', left: '150px', bottom: '16px', zIndex: 6, font: '500 13px "Helvetica Neue", Arial, sans-serif',
  padding: '9px 16px', border: '1px solid #55595a', borderRadius: '999px', background: 'rgba(20,20,20,.75)', color: '#e6e6e6', cursor: 'pointer' });
document.body.append(imuBtn);
imuBtn.addEventListener('click', async () => { if (!imu.connected) await imu.connect(); });

// ---- suono: si attiva al primo click/tasto (regola dei browser); il pulsante o il tasto M lo silenziano
const soundBtn = document.createElement('button');
soundBtn.textContent = 'Suono: on';
Object.assign(soundBtn.style, { position: 'fixed', left: '290px', bottom: '16px', zIndex: 6, font: '500 13px "Helvetica Neue", Arial, sans-serif',
  padding: '9px 16px', border: '1px solid #55595a', borderRadius: '999px', background: 'rgba(20,20,20,.75)', color: '#e6e6e6', cursor: 'pointer' });
document.body.append(soundBtn);
soundBtn.addEventListener('click', () => { sound.unlock(); soundBtn.textContent = sound.toggleMute() ? 'Suono: off' : 'Suono: on'; });
for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, () => sound.unlock(), { passive: true });
window.rockGrowth.sound = sound;

addEventListener('keydown', (e) => {
  if (e.key === 'c') startCam();
  if (e.key === '0') orbit.reset();
  if (e.key === 'z') { imu.rezero(); orbit.reset(); }   // riazzera la posizione del sensore
  if (e.key === 'd') dbg.style.display = dbg.style.display === 'none' ? 'block' : 'none';
  if (e.key === 'm') { sound.unlock(); soundBtn.textContent = sound.toggleMute() ? 'Suono: off' : 'Suono: on'; }
  if (e.key === 'i') imuBtn.style.display = imuBtn.style.display === 'none' ? '' : 'none';   // nascondi/mostra il pulsante IMU
  if (e.key === 's') soundBtn.style.display = soundBtn.style.display === 'none' ? '' : 'none';   // nascondi/mostra il pulsante Suono
});
window.silhouetteCam = cam;
const qs = new URLSearchParams(location.search);
if (qs.get('imu') === 'sim') imu.simulate(true);
if (qs.get('cam') === '1') startCam();

// ?sim=skeleton: due persone finte con scheletro a 33 punti, senza webcam. Alimenta la STESSA onSilhouettes dei dati reali.
// A cammina avanti e indietro muovendo braccia e gambe; B resta ferma e alza e abbassa una mano (e ogni tanto "si siede": piedi non visibili).
function fakePose(cx, cy, S, arm, leg, handUp, feetVis) {
  const X = 0.75;                                        // proporzione del fotogramma 4:3
  const P33 = Array.from({ length: 33 }, () => ({ x: 0, y: 0, v: 1 }));
  const put = (i, rx, ry, v = 1) => { P33[i] = { x: cx + rx * S * X, y: cy + ry * S, v }; };
  const limb = (sx, sy, a1, a2, l1, l2) => {                // angolo dalla verticale (0 = giu', pi = su)
    const ex = sx + Math.sin(a1) * l1, ey = sy + Math.cos(a1) * l1;
    return [ex, ey, ex + Math.sin(a1 + a2) * l2, ey + Math.cos(a1 + a2) * l2];
  };
  put(0, 0, -0.42);
  [[1, -.012, -.425], [2, -.025, -.425], [3, -.038, -.42], [4, .012, -.425], [5, .025, -.425], [6, .038, -.42],
   [7, -.055, -.405], [8, .055, -.405], [9, -.012, -.38], [10, .012, -.38]].forEach(([i, x, y]) => put(i, x, y));
  put(11, -0.1, -0.3); put(12, 0.1, -0.3); put(23, -0.07, 0); put(24, 0.07, 0);
  const aL = limb(-0.1, -0.3, arm[0], 0.25, 0.17, 0.16), aR = limb(0.1, -0.3, handUp ? Math.PI * handUp : arm[1], 0.25, 0.17, 0.16);
  put(13, aL[0], aL[1]); put(15, aL[2], aL[3]); put(14, aR[0], aR[1]); put(16, aR[2], aR[3]);
  put(17, aL[2] - .01, aL[3] + .02); put(19, aL[2], aL[3] + .03); put(18, aR[2] + .01, aR[3] + (handUp ? -.02 : .02)); put(20, aR[2], aR[3] + (handUp ? -.03 : .03));
  put(21, aL[2] + .01, aL[3] + .02); put(22, aR[2] - .01, aR[3] + .02);
  const lL = limb(-0.07, 0, leg[0], -0.2, 0.25, 0.23), lR = limb(0.07, 0, leg[1], -0.2, 0.25, 0.23);
  put(25, lL[0], lL[1]); put(27, lL[2], lL[3], feetVis); put(26, lR[0], lR[1]); put(28, lR[2], lR[3], feetVis);
  put(29, lL[2], lL[3] + .02, feetVis); put(31, lL[2] + .03, lL[3] + .03, feetVis);
  put(30, lR[2], lR[3] + .02, feetVis); put(32, lR[2] + .03, lR[3] + .03, feetVis);
  return P33;
}
function fakeSilhouette(id, sk, waiting) {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
  for (const q of sk) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
  const c = skPoint(sk, [11, 12, 23, 24], 0);
  return { id, waiting, skeleton: sk, centroid: c, bbox: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
}
if (qs.get('sim') === 'skeleton') {
  camBtn.style.display = 'none'; dbg.style.display = 'block';
  const t0 = performance.now();
  setInterval(() => {
    const t = (performance.now() - t0) / 1000;
    const ph = t * 4.2;
    const a = fakePose(0.5 + 0.3 * Math.sin(t * 0.35), 0.5 + 0.02 * Math.abs(Math.sin(ph)), 0.7,
      [0.45 * Math.sin(ph), -0.45 * Math.sin(ph)], [-0.4 * Math.sin(ph), 0.4 * Math.sin(ph)], 0, 1);
    const up = 0.5 + 0.5 * Math.sin(t * 1.3);               // 0 = mano giu', 1 = mano su
    const bVis = (t % 16) > 11 ? 0.15 : 1;                  // ogni tanto i piedi spariscono
    const b = fakePose(0.78 + 0.02 * Math.sin(t * 0.5), 0.5, 0.7, [0.05, 0], [0.04, -0.04], 0.15 + 0.8 * up, bVis);
    onSilhouettes([fakeSilhouette(1, a, false), fakeSilhouette(2, b, (t % 30) > 26)]);
  }, 33);
}

// ------------------------------------------------------------------ intro: un cursore "fantasma" disegna il primo tratto
const ghost = brush('ghost');
const ghostAt = (t) => new THREE.Vector3((-0.36 + 0.72 * t) * viewW, (0.06 + 0.1 * Math.sin(t * 5.2) - 0.1 * t) * viewH, 0);
let ghostT = 0;

// ------------------------------------------------------------------ post: profondita' di campo (a fuoco = piano dei nuovi)
const pipeline = new THREE.RenderPipeline(renderer);
const scenePass = pass(scene, camera);
scenePass.setMRT(mrt({ output, age: vec4(0) }));
const uFocus = uniform(CAM_Z - P.frontZ);
const uRange = uniform(P.backDepth * 0.8);
const uBlur = uniform(P.blur);
const dofNode = dof(scenePass.getTextureNode(), scenePass.getViewZNode(), uFocus, uRange, uBlur);

// ------------------------------------------------------------------ post: effetto ASCII
// atlante dei caratteri: riga di sopra = nitidi, riga di sotto = morbidi (per il testo sfocato).
// i caratteri sono ordinati dal piu' rado al piu' denso misurando quanti pixel coprono (come nella reference)
const GW = 20, GH = 36;
function makeAtlas() {
  const cand = '.:_*/[<7J32 0NDB'.replace(' ', '').split('');
  const font = '700 25px ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", "Courier New", monospace';
  const draw = (ctx, ch, x, y, a) => { ctx.globalAlpha = a; ctx.fillText(ch, x + GW / 2, y + GH / 2 + 1); };
  const probe = document.createElement('canvas'); probe.width = GW; probe.height = GH;
  const pc = probe.getContext('2d', { willReadFrequently: true });
  pc.font = font; pc.textAlign = 'center'; pc.textBaseline = 'middle'; pc.fillStyle = '#fff';
  const dens = (ch) => { pc.clearRect(0, 0, GW, GH); draw(pc, ch, 0, 0, 1); const d = pc.getImageData(0, 0, GW, GH).data; let t = 0; for (let i = 3; i < d.length; i += 4) t += d[i]; return t; };
  const ramp = cand.map((ch) => ({ ch, d: dens(ch) })).sort((a, b) => a.d - b.d).map((o) => o.ch);
  const n = ramp.length;
  const c = document.createElement('canvas'); c.width = GW * n; c.height = GH * 2;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
  ramp.forEach((ch, i) => {
    draw(ctx, ch, i * GW, 0, 1);                                                     // riga nitida
    ctx.globalCompositeOperation = 'lighter';                                         // riga morbida: il carattere ripetuto in un piccolo alone
    for (let dx = -4; dx <= 4; dx += 2) for (let dy = -4; dy <= 4; dy += 2) draw(ctx, ch, i * GW + dx, GH + dy, 0.2);
    ctx.globalCompositeOperation = 'source-over';
  });
  ctx.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter; t.colorSpace = THREE.NoColorSpace;
  return { tex: t, n, ramp: ramp.join('') };
}
const atlas = makeAtlas();
const A = P.ascii;
const uA = {
  delay: uniform(A.delay), fade: uniform(A.fade), opacity: uniform(A.opacity), bStart: uniform(A.blurStart), bEnd: uniform(A.blurEnd),
  blurMax: uniform(A.blurMax), minVis: uniform(A.minVisible), gamma: uniform(A.gamma), lo: uniform(A.lumLow), hi: uniform(A.lumHigh), boost: uniform(A.boost), sat: uniform(A.saturation),
  cellPx: uniform(new THREE.Vector2(6, 11)), res: uniform(new THREE.Vector2(innerWidth, innerHeight)),
};
const ageTex = scenePass.getTextureNode('age');
const dofTex = dofNode.getTextureNode();
const atlasTex = texture(atlas.tex);
const NTAPS = +new URLSearchParams(location.search).get('taps') || 6;   // prelievi per la sfocatura (?taps=9 = piu' morbido, piu' pesante)

// curva ancora piu' dolce agli estremi (niente scatti all'inizio e alla fine)
const soft5 = (x) => x.mul(x).mul(x).mul(x.mul(x.mul(6).sub(15)).add(10));

// dati della cella che contiene il punto q (in pixel): glifo, colore, quanto e' gia' ASCII (t) e quanto e' sfocato (b)
const cellData = (q) => {
  const g = q.div(uA.cellPx);
  const cell = floor(g);
  const f = g.sub(cell);
  const cuv = cell.add(0.5).mul(uA.cellPx).div(uA.res).clamp(0, 1);
  const col = dofTex.sample(cuv).rgb;
  const ag = ageTex.sample(cuv);
  const a = ag.r.div(max(ag.g, 0.05));
  const has = step(0.1, ag.g);
  const t = has.mul(soft5(smoothstep(uA.delay, uA.delay.add(uA.fade), a)));
  const b = has.mul(soft5(smoothstep(uA.bStart, uA.bEnd, a)));
  const lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  const l = clamp(pow(max(lum, 1e-4), uA.gamma).sub(uA.lo).div(uA.hi.sub(uA.lo)), 0, 1);
  const lf = l.mul(atlas.n - 1);
  const i0 = floor(lf), fr = lf.sub(i0), i1 = min(i0.add(1), atlas.n - 1);   // due caratteri vicini, mescolati: niente scatti quando cambia la luminosita'
  const fx = f.x.mul(0.9).add(0.05);
  const fy = float(1).sub(f.y).mul(0.9).add(0.05);   // la cella parte dal basso, il canvas dall'alto
  const uv0 = vec2(i0.add(fx).div(atlas.n), fy), uv1 = vec2(i1.add(fx).div(atlas.n), fy);
  const row = (uv, r0) => vec2(uv.x, uv.y.mul(0.5).add(r0));
  const sharp = mix(atlasTex.sample(row(uv0, 0.5)).r, atlasTex.sample(row(uv1, 0.5)).r, fr);
  const soft = mix(atlasTex.sample(row(uv0, 0)).r, atlasTex.sample(row(uv1, 0)).r, fr);
  const chroma = clamp(mix(vec3(1), col.div(max(lum, 0.02)), uA.sat), 0, 2.6);   // tinta della pietra, resa piu' viva (oro/beige)
  const tint = chroma.mul(l.mul(0.8).add(0.25)).mul(uA.boost);
  return { t, b, l, sharp, soft, tint, has };
};

// solo t di una cella (serve per nascondere l'alone della pietra sfocata attorno al testo)
const tOnly = (q) => {
  const cuv = floor(q.div(uA.cellPx)).add(0.5).mul(uA.cellPx).div(uA.res).clamp(0, 1);
  const ag = ageTex.sample(cuv);
  return step(0.1, ag.g).mul(smoothstep(uA.delay, uA.delay.add(uA.fade), ag.r.div(max(ag.g, 0.05))));
};

const asciiOut = Fn(() => {
  const p = screenUV.mul(uA.res);
  const own = cellData(p);
  const radius = own.b.mul(uA.blurMax).mul(uA.cellPx.y);                  // raggio di sfocatura in pixel
  let acc = vec3(0);
  for (let k = 0; k < NTAPS; k++) {
    const r = radius.mul(Math.sqrt((k + 0.5) / NTAPS));
    const ang = k * 2.39996;
    const q = p.add(vec2(Math.cos(ang), Math.sin(ang)).mul(r));
    const c = cellData(q);
    const cov = mix(c.sharp, c.soft, own.b.mul(0.7));                    // piu' sfocato = carattere piu' morbido
    acc = acc.add(c.tint.mul(cov).mul(c.t));
  }
  acc = acc.div(NTAPS).mul(uA.opacity).mul(float(1).add(own.b.mul(0.5)));  // il blur diluisce: lo ricompensiamo
  // soglia minima: il testo sfocato resta sempre una nuvola visibile
  const floorCol = own.tint.mul(own.t).mul(uA.opacity).mul(uA.minVis).mul(own.b).mul(0.3);
  const asciiRgb = max(acc, floorCol);
  const pa = ageTex.sample(screenUV);                                       // eta' del pixel: le pietre nuove restano NITIDE (niente sfocatura di profondita' sul bordo)
  const pAge = pa.r.div(max(pa.g, 0.05));
  const freshAt = (uv) => { const q = ageTex.sample(uv); return step(0.1, q.g).mul(float(1).sub(smoothstep(1.0, 3.0, q.r.div(max(q.g, 0.05))))); };
  const px = vec2(1).div(uA.res), rr = uA.cellPx.y.mul(0.9);                // intorno: niente alone sfocato attorno alle pietre nuove
  let near = freshAt(screenUV);
  for (let k = 0; k < 8; k++) near = max(near, freshAt(screenUV.add(vec2(Math.cos(k * 0.785398), Math.sin(k * 0.785398)).mul(rr).mul(px))));
  const fresh = near;
  const stone = mix(dofNode.rgb, scenePass.getTextureNode().sample(screenUV).rgb, fresh);
  const cw = uA.cellPx.mul(1.5);
  const tNear = max(max(tOnly(p.add(vec2(cw.x, 0))), tOnly(p.sub(vec2(cw.x, 0)))), max(tOnly(p.add(vec2(0, cw.y))), tOnly(p.sub(vec2(0, cw.y)))));
  const hide = max(own.t, tNear.mul(step(own.has, 0.5)));                  // nelle celle vuote vicino al testo niente alone di pietra
  const res = vec4(stone.mul(float(1).sub(hide)).add(asciiRgb), 1);
  return res;
});
const asciiNode = asciiOut();
let asciiOn = null;
function syncPipeline() {
  const want = !!P.ascii.enabled;
  if (want === asciiOn) return;
  asciiOn = want;
  pipeline.outputNode = want ? asciiNode : dofNode;
  pipeline.needsUpdate = true;
}
function syncAscii() {
  const a = P.ascii, dpr = renderer.getPixelRatio();
  uA.delay.value = a.delay; uA.fade.value = Math.max(1e-3, a.fade); uA.opacity.value = a.opacity;
  uA.bStart.value = a.blurStart; uA.bEnd.value = Math.max(a.blurStart + 1e-3, a.blurEnd);
  uA.blurMax.value = a.blurMax; uA.minVis.value = a.minVisible; uA.gamma.value = a.gamma;
  uA.lo.value = a.lumLow; uA.hi.value = a.lumHigh; uA.boost.value = a.boost; uA.sat.value = a.saturation;
  uA.cellPx.value.set(Math.max(4, a.cell) * dpr * 0.55, Math.max(4, a.cell) * dpr);
  renderer.getDrawingBufferSize(uA.res.value);
  syncPipeline();
}

// misura delle prestazioni: tempo medio (ms) di un fotogramma, aspettando che la GPU finisca. window.rockGrowth.bench(30)
window.rockGrowth.bench = async (n = 30) => {
  syncAscii();
  for (let i = 0; i < 3; i++) pipeline.render();
  const wait = async () => { const d = renderer.backend.device; if (d) await d.queue.onSubmittedWorkDone(); else renderer.backend.gl?.finish(); };
  await wait();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) pipeline.render();
  await wait();
  return (performance.now() - t0) / n;
};

// ------------------------------------------------------------------ loop
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  if (!interacted && ghostT < 1) {
    ghostT = Math.min(1, ghostT + dt / 5.5);
    if (ghostT > 0.04) setBrush('ghost', ghostAt(ghostT * ghostT * (3 - 2 * ghostT)), 0.9);
    else ghost.active = false;
  } else if (!interacted) ghost.active = false;
  stepSim(dt);
  updateCamera(dt);
  uBlur.value = P.blur; uRange.value = P.backDepth * 0.8;
  syncAscii();
  pipeline.render();
});
