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
import { float, vec3, attribute, uniform, clamp, pow, mix, texture, triplanarTexture, exp, pass, step, fract,
         positionLocal, positionGeometry, normalGeometry, smoothstep, dot } from 'three/tsl';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { createSilhouetteSource } from './tracker/silhouette-source.js';

// ------------------------------------------------------------------ parametri
const P = {
  MAX: 24000,            // frammenti totali (oltre, i piu' vecchi si ritirano)
  perMeter: 150,         // frammenti per metro di movimento
  stillRate: 0,          // fermi = non genera
  spread: 0.22,          // larghezza della dorsale (m)
  depth: 0.55,           // spessore in profondita' (m)
  length: [0.05, 0.36],  // lunghezza dei frammenti (m)
  growTime: [0.7, 2.0],  // crescita (s)
  delay: [0, 0.35],      // nascita sfalsata (s)
  kidsChance: 0.55,
  texScale: 4.0,         // ripetizioni della texture per metro (grana visibile sul frammento)
  frontZ: 0.7,           // piano dei frammenti appena nati (piu' vicino alla camera)
  backDepth: 5.0,        // quanto arretrano al massimo (m)
  tau: 30,               // tempo caratteristico di arretramento (s): ~metà in 20 s, quasi tutto in 90 s
  blur: 9,               // intensita' della sfocatura sullo sfondo
  fog: 0.5,              // quanto i frammenti vecchi sfumano nel colore dello sfondo (0..1)
};
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (r) => rnd(r[0], r[1]);
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 0.7;

// ------------------------------------------------------------------ renderer / scena
const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.prepend(renderer.domElement);
try { await renderer.init(); } catch (e) { document.getElementById('fallback').style.display = 'grid'; throw e; }

const BG = new THREE.Color('#d6d9da');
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
const back = float(1).sub(exp(clamp(age, 0, 1e4).negate().div(P.tau)));      // 0 = davanti, 1 = in fondo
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

const VARIANTS = 4;
const pools = [];
const zero = new THREE.Matrix4().makeScale(0, 0, 0);
for (let v = 0; v < VARIANTS; v++) {
  const max = Math.floor(P.MAX / VARIANTS);
  const geo = makeShard(v + 3);
  const pool = {
    max, cursor: 0, geo, dirty: false,
    T: new Float32Array(max * 3), used: new Uint8Array(max), color: new Float32Array(max * 3),   // T = (nascita, durata, morte)
    O: new Float32Array(max * 3),
  };
  for (let i = 0; i < max; i++) { pool.T[i * 3] = 1e9; pool.T[i * 3 + 1] = 1; pool.T[i * 3 + 2] = 1e9; }
  pool.aT = new THREE.InstancedBufferAttribute(pool.T, 3);
  pool.aColor = new THREE.InstancedBufferAttribute(pool.color, 3);
  pool.aO = new THREE.InstancedBufferAttribute(pool.O, 3);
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
  let i = -1;
  for (let k = 0; k < pool.max; k++) {
    const j = (pool.cursor + k) % pool.max;
    if (!pool.used[j]) { i = j; pool.cursor = (j + 1) % pool.max; break; }
  }
  if (i < 0) {                                  // pieno: il piu' vecchio inizia a ritirarsi (nessuno scatto)
    const j = pool.cursor; pool.cursor = (j + 1) % pool.max;
    pool.T[j * 3 + 2] = sim.time; pool.used[j] = 0; pool.dirty = true;
    return false;
  }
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
  pool.T[i * 3 + 2] = 1e9;
  pool.used[i] = 1;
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
  b.budget += moved * P.perMeter * b.gain + P.stillRate * dt;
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

function stepSim(dt) {
  sim.time += dt;
  for (const b of sim.brushes.values()) if (b.active) stepBrush(b, dt);
  for (const p of pools) if (p.dirty) {
    p.mesh.instanceMatrix.needsUpdate = true;
    p.aT.needsUpdate = p.aColor.needsUpdate = p.aO.needsUpdate = true;
    p.dirty = false;
  }
  uTime.value = sim.time;
}
function resetSim() {
  sim.time = 0; total = 0; sim.brushes.clear();
  for (const p of pools) { for (let i = 0; i < p.max; i++) { p.T[i * 3] = 1e9; p.T[i * 3 + 2] = 1e9; } p.used.fill(0); p.cursor = 0; p.aT.needsUpdate = true; }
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
let last = { x: 0.5, y: 0.5 };
let interacted = false;
const touch = () => { if (!interacted) { interacted = true; document.body.classList.add('touched'); sim.brushes.delete('ghost'); } };
addEventListener('pointermove', (e) => {
  touch();
  last = { x: e.clientX / innerWidth, y: e.clientY / innerHeight };
  setBrush('mouse', ndcToWorld(last.x, last.y));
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
window.rockGrowth = {
  setTrackers(pts) {
    touch(); seen.clear();
    pts.forEach(([x, y], k) => { setBrush('t' + k, ndcToWorld(x, y)); seen.add('t' + k); });
    for (const id of [...sim.brushes.keys()]) if (id.startsWith('t') && !seen.has(id)) setBrush(id, null);
  },
  advance(seconds) { for (let t = 0; t < seconds; t += 1 / 30) stepSim(1 / 30); },   // per test/anteprime
  reset: resetSim, params: P, sim, pools, camera, get total() { return total; },
};
addEventListener('keydown', (e) => { if (e.key === 'r') resetSim(); });

// ------------------------------------------------------------------ Silhouette Tracker (webcam -> MediaPipe)
// Ogni persona inquadrata = una dorsale: il suo centro (specchiato, 0..1) guida un pennello con ID stabile.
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
  padding: '9px 16px', border: '1px solid #2b2f30', borderRadius: '999px', background: 'rgba(255,255,255,.7)', color: '#2b2f30', cursor: 'pointer' });
document.body.append(camBtn);

let camSeen = new Set();
function onSilhouettes(list) {
  touch();
  camSeen.clear();
  for (const s of list) {
    if (s.waiting) continue;                                   // coperta da un'altra persona: non spinge
    const id = 'p' + s.id;
    setBrush(id, ndcToWorld(s.centroid.x, s.centroid.y), 1);
    camSeen.add(id);
  }
  for (const id of [...sim.brushes.keys()]) if (id.startsWith('p') && !camSeen.has(id)) setBrush(id, null);
  // anteprima: sagome e rettangoli
  dctx.clearRect(0, 0, dbg.width, dbg.height);
  dctx.fillStyle = 'rgba(0,0,0,.45)'; dctx.fillRect(0, 0, dbg.width, dbg.height);
  for (const s of list) {
    dctx.strokeStyle = s.waiting ? '#ff9' : '#7df';
    dctx.strokeRect(s.bbox.x * dbg.width, s.bbox.y * dbg.height, s.bbox.w * dbg.width, s.bbox.h * dbg.height);
    dctx.fillStyle = '#fff'; dctx.fillText('#' + s.id, s.bbox.x * dbg.width + 3, s.bbox.y * dbg.height + 11);
    dctx.beginPath(); dctx.arc(s.centroid.x * dbg.width, s.centroid.y * dbg.height, 3, 0, 7); dctx.fill();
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
addEventListener('keydown', (e) => {
  if (e.key === 'c') startCam();
  if (e.key === 'd') dbg.style.display = dbg.style.display === 'none' ? 'block' : 'none';
});
window.silhouetteCam = cam;
if (new URLSearchParams(location.search).get('cam') === '1') startCam();

// ------------------------------------------------------------------ intro: un cursore "fantasma" disegna il primo tratto
const ghost = brush('ghost');
const ghostAt = (t) => new THREE.Vector3((-0.36 + 0.72 * t) * viewW, (0.06 + 0.1 * Math.sin(t * 5.2) - 0.1 * t) * viewH, 0);
let ghostT = 0;

// ------------------------------------------------------------------ post: profondita' di campo (a fuoco = piano dei nuovi)
const pipeline = new THREE.RenderPipeline(renderer);
const scenePass = pass(scene, camera);
const uFocus = uniform(CAM_Z - P.frontZ);
const uRange = uniform(P.backDepth * 0.8);
const uBlur = uniform(P.blur);
pipeline.outputNode = dof(scenePass.getTextureNode(), scenePass.getViewZNode(), uFocus, uRange, uBlur);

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
  // parallasse leggero: la camera segue appena il cursore e deriva piano
  const px = (last.x - 0.5), py = (last.y - 0.5);
  camera.position.x += (px * 1.4 + Math.sin(sim.time * 0.15) * 0.25 - camera.position.x) * Math.min(1, dt * 2);
  camera.position.y += (-py * 0.9 + Math.cos(sim.time * 0.12) * 0.15 - camera.position.y) * Math.min(1, dt * 2);
  camera.lookAt(0, 0, 0);
  uBlur.value = P.blur; uRange.value = P.backDepth * 0.8;
  pipeline.render();
});
