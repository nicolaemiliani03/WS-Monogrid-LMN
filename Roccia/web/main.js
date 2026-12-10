// Roccia viva — crescita procedurale di frammenti rocciosi (Three.js WebGPU + TSL)
//
// Sistema ripreso dalla reference (ammasso che si espande):
//  1. FRONTI di crescita: semi sulla superficie, il cui raggio avanza nel tempo;
//     gli elementi nascono soprattutto lungo il bordo del fronte (e piu' di rado dentro).
//  2. NASCITA SFALSATA: ogni frammento ha il suo istante di nascita e cresce con ease-out,
//     emergendo dalla superficie lungo la normale.
//  3. GRAPPOLI MULTI-SCALA: un frammento grande puo' generare "figli" piu' piccoli intorno.
//  4. RINNOVO CONTINUO: i frammenti vivono 60-100 s e poi si ritirano; nuovi semi nascono
//     altrove, quindi la roccia non e' mai identica a se stessa.
// Tutta l'animazione di crescita avviene sulla GPU (vertex stage, TSL): la CPU
// scrive solo matrice/nascita di un'istanza nuova quando nasce.

import * as THREE from 'three/webgpu';
import { Fn, float, vec3, attribute, uniform, clamp, pow, mix, texture, triplanarTexture,
         positionLocal, positionWorld, normalWorld, smoothstep, max } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// ------------------------------------------------------------------ parametri
const P = {
  MAX: 9000,            // istanze massime
  baseRate: 26,         // frammenti/secondo generati dai fronti autonomi
  attractorRate: 110,   // frammenti/secondo vicino a puntatore / persone
  seeds: 3,             // fronti autonomi contemporanei
  seedSpeed: [0.045, 0.08],  // m/s
  seedLife: [28, 48],       // s
  band: 0.11,           // spessore del bordo del fronte (m)
  attractorRadius: 0.26,
  growTime: [1.6, 4.0], // durata crescita di un frammento (s)
  life: [60, 100],      // vita di un frammento (s)
  shrink: 4.0,          // durata ritiro (s)
  size: [0.02, 0.15],   // dimensioni (m)
  clusterChance: 0.45,
};
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (r) => rnd(r[0], r[1]);

// ------------------------------------------------------------------ renderer / scena
const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);
await renderer.init();
const backend = renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL2 (fallback)';

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.1, 50);
camera.position.set(3.6, 1.7, 4.2);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.5;

scene.add(new THREE.HemisphereLight(0xf2f4f5, 0x8a8478, 1.1));
const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
sun.position.set(3, 5, 2.5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -2, right: 2, top: 2.5, bottom: -2, near: 0.5, far: 14 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
scene.add(sun);

// ------------------------------------------------------------------ texture pietra
const loader = new THREE.TextureLoader();
const stoneTex = loader.load('./assets/stone3210.jpg');
stoneTex.wrapS = stoneTex.wrapT = THREE.RepeatWrapping;
stoneTex.colorSpace = THREE.SRGBColorSpace;
stoneTex.anisotropy = 8;

// ------------------------------------------------------------------ roccia base (GLB da Blender)
const gltf = await new GLTFLoader().loadAsync('./assets/rock.glb');
let rockMesh;
gltf.scene.updateMatrixWorld(true);
gltf.scene.traverse((o) => { if (o.isMesh && !rockMesh) rockMesh = o; });
// riposiziona: base a y=0 centrata
const box = new THREE.Box3().setFromObject(rockMesh);
const center = box.getCenter(new THREE.Vector3());
const offset = new THREE.Vector3(-center.x, -box.min.y, -center.z);
rockMesh.removeFromParent();
rockMesh.matrixAutoUpdate = true;
const rockGeo = rockMesh.geometry.clone();
rockGeo.applyMatrix4(rockMesh.matrixWorld);
rockGeo.translate(offset.x, offset.y, offset.z);
rockGeo.computeVertexNormals();

const triScale = float(0.9);
const rockMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
rockMat.colorNode = triplanarTexture(texture(stoneTex), null, null, triScale, positionWorld, normalWorld).mul(0.78);
const rock = new THREE.Mesh(rockGeo, rockMat);
rock.castShadow = rock.receiveShadow = true;
scene.add(rock);
rockGeo.computeBoundingBox();
const rbox = rockGeo.boundingBox;
controls.target.set(0, (rbox.max.y) * 0.5, 0);
camera.position.set(3.6, rbox.max.y * 0.55 + 0.4, 4.2);

// ------------------------------------------------------------------ campionamento superficie
function buildSurfaceSamples(geo, count) {
  const pos = geo.attributes.position, idx = geo.index;
  const triCount = (idx ? idx.count : pos.count) / 3;
  const get = (i) => idx ? idx.getX(i) : i;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const cum = new Float32Array(triCount);
  let total = 0;
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (let t = 0; t < triCount; t++) {
    a.fromBufferAttribute(pos, get(t * 3)); b.fromBufferAttribute(pos, get(t * 3 + 1)); c.fromBufferAttribute(pos, get(t * 3 + 2));
    e1.subVectors(b, a); e2.subVectors(c, a);
    total += e1.cross(e2).length() * 0.5;
    cum[t] = total;
  }
  const P3 = new Float32Array(count * 3), N3 = new Float32Array(count * 3);
  const n = new THREE.Vector3();
  for (let s = 0; s < count; s++) {
    const r = Math.random() * total;
    let lo = 0, hi = triCount - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m; }
    const i0 = get(lo * 3), i1 = get(lo * 3 + 1), i2 = get(lo * 3 + 2);
    a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const w = 1 - u - v;
    P3[s * 3] = a.x * w + b.x * u + c.x * v;
    P3[s * 3 + 1] = a.y * w + b.y * u + c.y * v;
    P3[s * 3 + 2] = a.z * w + b.z * u + c.z * v;
    e1.subVectors(b, a); e2.subVectors(c, a); n.crossVectors(e1, e2).normalize();
    N3[s * 3] = n.x; N3[s * 3 + 1] = n.y; N3[s * 3 + 2] = n.z;
  }
  return { P3, N3, count, area: total };
}
const surf = buildSurfaceSamples(rockGeo, 90000);

// ------------------------------------------------------------------ geometria frammento
// icosaedro deformato, base piatta, sfaccettato: pietra scheggiata, niente punte da cristallo
function makeChunkGeometry() {
  let g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position, v = new THREE.Vector3();
  const h = (x, y, z) => { const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - Math.floor(s); };
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const d = v.clone().normalize();
    const r = 0.72 + 0.4 * h(Math.round(d.x * 3), Math.round(d.y * 3), Math.round(d.z * 3));
    v.copy(d).multiplyScalar(r);
    v.x *= 1.15; v.z *= 0.95;
    if (v.y < -0.35) v.y = -0.35;            // base piatta, poggia sulla roccia
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g = g.toNonIndexed();
  g.deleteAttribute('uv');
  g.computeVertexNormals();                  // normali per faccia = sfaccettato
  return g;
}
const chunkGeo = makeChunkGeometry();
const aBirthArr = new Float32Array(P.MAX).fill(1e9);
const aDurArr = new Float32Array(P.MAX).fill(2);
const aDeathArr = new Float32Array(P.MAX).fill(-1e9);
const aTintArr = new Float32Array(P.MAX);
const aBirth = new THREE.InstancedBufferAttribute(aBirthArr, 1);
const aDur = new THREE.InstancedBufferAttribute(aDurArr, 1);
const aDeath = new THREE.InstancedBufferAttribute(aDeathArr, 1);
const aTint = new THREE.InstancedBufferAttribute(aTintArr, 1);
chunkGeo.setAttribute('aBirth', aBirth);
chunkGeo.setAttribute('aDur', aDur);
chunkGeo.setAttribute('aDeath', aDeath);
chunkGeo.setAttribute('aTint', aTint);

// ------------------------------------------------------------------ materiale con crescita su GPU
const uTime = uniform(0);
const nBirth = attribute('aBirth', 'float');
const nDur = attribute('aDur', 'float');
const nDeath = attribute('aDeath', 'float');
const nTint = attribute('aTint', 'float');

const age = uTime.sub(nBirth);
const g01 = clamp(age.div(nDur), 0, 1);
const grow = float(1).sub(pow(float(1).sub(g01), 3));                  // ease-out cubico
const dead = clamp(uTime.sub(nDeath).div(P.shrink), 0, 1);
const life = grow.mul(float(1).sub(dead.mul(dead)));
const sizeNode = life;

const chunkMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
const grownPos = positionLocal.mul(sizeNode).add(vec3(0, float(-0.45).mul(float(1).sub(grow)), 0));
chunkMat.positionNode = grownPos;
chunkMat.castShadowPositionNode = grownPos;
// colore: stessa pietra della roccia + variazione per istanza + chiarore sul materiale appena nato
const fresh = float(1).sub(smoothstep(0, 5, age));
const tex = triplanarTexture(texture(stoneTex), null, null, triScale, positionWorld, normalWorld);
chunkMat.colorNode = tex.mul(mix(float(0.70), float(1.05), nTint)).add(vec3(0.10, 0.075, 0.04).mul(fresh));

const chunks = new THREE.InstancedMesh(chunkGeo, chunkMat, P.MAX);
chunks.frustumCulled = false;
chunks.castShadow = chunks.receiveShadow = true;
// tutte le istanze partono a scala zero (nascita nel futuro)
const zero = new THREE.Matrix4().makeScale(0, 0, 0);
for (let i = 0; i < P.MAX; i++) chunks.setMatrixAt(i, zero);
scene.add(chunks);

// ------------------------------------------------------------------ sistema di crescita
const sim = {
  time: 0, cursor: 0, budget: 0, alive: 0, seeds: [], attractors: [],
};
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _up = new THREE.Vector3(), _s = new THREE.Vector3();
const _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0);

function newSeed() {
  let i; do { i = (Math.random() * surf.count) | 0; } while (surf.P3[i * 3 + 1] < 0.25);
  return {
    p: new THREE.Vector3(surf.P3[i * 3], surf.P3[i * 3 + 1], surf.P3[i * 3 + 2]),
    t0: sim.time, life: pick(P.seedLife), speed: pick(P.seedSpeed), strength: rnd(0.7, 1),
  };
}
function resetSim() {
  sim.time = 0; sim.cursor = 0; sim.budget = 0;
  aBirthArr.fill(1e9); aDeathArr.fill(-1e9);
  sim.seeds = Array.from({ length: P.seeds }, newSeed);
  aBirth.needsUpdate = aDeath.needsUpdate = true;
}
const hash3 = (x, y, z) => { const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - Math.floor(s); };

function freeSlot() {
  for (let k = 0; k < P.MAX; k++) {
    const i = (sim.cursor + k) % P.MAX;
    if (sim.time > aDeathArr[i] + P.shrink) { sim.cursor = (i + 1) % P.MAX; return i; }
  }
  return -1;
}
function spawnChunk(px, py, pz, nx, ny, nz, size, tiltMax) {
  const i = freeSlot();
  if (i < 0) return false;
  _n.set(nx, ny, nz);
  // inclina leggermente rispetto alla normale
  _t1.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).cross(_n).normalize();
  _up.copy(_n).applyAxisAngle(_t1, Math.random() * tiltMax).normalize();
  _q.setFromUnitVectors(_Y, _up);
  _q2.setFromAxisAngle(_up, Math.random() * Math.PI * 2);
  _q.premultiply(_q2);
  _s.set(size * rnd(0.8, 1.3), size * rnd(0.6, 1.1), size * rnd(0.8, 1.3));
  _p.set(px, py, pz).addScaledVector(_n, -size * 0.18);   // leggermente affondato
  _m.compose(_p, _q, _s);
  chunks.setMatrixAt(i, _m);
  aBirthArr[i] = sim.time;
  aDurArr[i] = pick(P.growTime) * (0.6 + size * 5);
  aDeathArr[i] = sim.time + pick(P.life);
  aTintArr[i] = Math.random();
  return true;
}
function spawnCluster(i) {
  const px = surf.P3[i * 3], py = surf.P3[i * 3 + 1], pz = surf.P3[i * 3 + 2];
  const nx = surf.N3[i * 3], ny = surf.N3[i * 3 + 1], nz = surf.N3[i * 3 + 2];
  const u = Math.random();
  const size = P.size[0] + (P.size[1] - P.size[0]) * Math.pow(u, 2.6);   // molti piccoli, pochi grandi
  if (!spawnChunk(px, py, pz, nx, ny, nz, size, 0.5)) return 0;
  let n = 1;
  if (size > 0.06 && Math.random() < P.clusterChance * 2 || Math.random() < P.clusterChance * 0.4) {
    _n.set(nx, ny, nz);
    _t1.set(0, 1, 0).cross(_n); if (_t1.lengthSq() < 1e-4) _t1.set(1, 0, 0);
    _t1.normalize(); _t2.crossVectors(_n, _t1);
    const kids = 2 + ((Math.random() * 5) | 0);
    for (let k = 0; k < kids; k++) {
      const a = Math.random() * Math.PI * 2, r = size * rnd(0.6, 1.5);
      const kx = px + (_t1.x * Math.cos(a) + _t2.x * Math.sin(a)) * r;
      const ky = py + (_t1.y * Math.cos(a) + _t2.y * Math.sin(a)) * r;
      const kz = pz + (_t1.z * Math.cos(a) + _t2.z * Math.sin(a)) * r;
      if (ky > 0.1 && spawnChunk(kx, ky, kz, nx, ny, nz, size * rnd(0.3, 0.65), 0.95)) n++;
    }
  }
  return n;
}

// peso di spawn di un punto: fronti autonomi + attrattori (puntatore, persone)
function weightAt(x, y, z) {
  let w = 0;
  const wob = (hash3(Math.round(x * 14), Math.round(y * 14), Math.round(z * 14)) - 0.5) * 0.10;  // bordo organico
  for (const s of sim.seeds) {
    const a = sim.time - s.t0;
    const R = s.speed * a;
    const d = Math.hypot(x - s.p.x, y - s.p.y, z - s.p.z) + wob;
    const fade = Math.max(0, 1 - Math.pow(a / s.life, 3));
    let v = 0;
    if (d < R) { const e = (R - d) / P.band; v = 0.05 + 0.95 * Math.exp(-e * e); }
    else { const e = (d - R) / (P.band * 0.35); v = Math.exp(-e * e); }
    w = Math.max(w, v * fade * s.strength);
  }
  for (const at of sim.attractors) {
    const d = Math.hypot(x - at.x, y - at.y, z - at.z) + wob * 0.5;
    const e = d / P.attractorRadius;
    w = Math.max(w, Math.exp(-e * e * 2) * at.strength);
  }
  return w;
}

function stepSim(dt) {
  sim.time += dt;
  // ricicla i semi esauriti
  for (let k = 0; k < sim.seeds.length; k++) if (sim.time - sim.seeds[k].t0 > sim.seeds[k].life) sim.seeds[k] = newSeed();
  const rate = P.baseRate + (sim.attractors.length ? P.attractorRate : 0);
  sim.budget = Math.min(sim.budget + rate * dt, 400);
  let tries = 2500, changed = false;
  while (sim.budget > 0 && tries-- > 0) {
    const i = (Math.random() * surf.count) | 0;
    if (surf.P3[i * 3 + 1] < 0.12) continue;           // niente frammenti "sospesi" sulla base
    const w = weightAt(surf.P3[i * 3], surf.P3[i * 3 + 1], surf.P3[i * 3 + 2]);
    if (Math.random() < w) { sim.budget -= Math.max(1, spawnCluster(i)); changed = true; }
  }
  if (changed) {
    chunks.instanceMatrix.needsUpdate = true;
    aBirth.needsUpdate = aDur.needsUpdate = aDeath.needsUpdate = aTint.needsUpdate = true;
  }
  uTime.value = sim.time;
}

// ------------------------------------------------------------------ puntatore / persone come attrattori
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const pointerAttractor = { x: 0, y: 0, z: 0, strength: 1 };
function hitRock(nx, ny) {
  ndc.set(nx * 2 - 1, -(ny * 2 - 1));
  ray.setFromCamera(ndc, camera);
  const h = ray.intersectObject(rock, false)[0];
  return h ? h.point : null;
}
let pointerOn = false;
addEventListener('pointermove', (e) => {
  const hit = hitRock(e.clientX / innerWidth, e.clientY / innerHeight);
  pointerOn = !!hit;
  if (hit) Object.assign(pointerAttractor, { x: hit.x, y: hit.y, z: hit.z });
  refreshAttractors();
});
let trackerAttractors = [];
function refreshAttractors() {
  sim.attractors = [...(pointerOn ? [pointerAttractor] : []), ...trackerAttractors];
}
// API per il tracking: window.rockGrowth.setTrackers([[x,y], ...]) con x,y normalizzati 0..1 (come MediaPipe)
window.rockGrowth = {
  setTrackers(pts) {
    trackerAttractors = [];
    for (const [x, y] of pts) { const h = hitRock(x, y); if (h) trackerAttractors.push({ x: h.x, y: h.y, z: h.z, strength: 1 }); }
    refreshAttractors();
  },
  advance(seconds) { for (let t = 0; t < seconds; t += 1 / 30) stepSim(1 / 30); },   // per anteprime/test
  reset: resetSim, params: P, sim,
};
addEventListener('keydown', (e) => {
  if (e.key === 'r') resetSim();
  if (e.key === ' ') controls.autoRotate = !controls.autoRotate;
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ------------------------------------------------------------------ loop
resetSim();
const hud = document.getElementById('hud');
const clock = new THREE.Clock();
let acc = 0, frames = 0, fps = 0;
const qs = new URLSearchParams(location.search);
if (qs.has('ff')) window.rockGrowth.advance(parseFloat(qs.get('ff')));
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  stepSim(dt);
  controls.update();
  renderer.render(scene, camera);
  acc += dt; frames++;
  if (acc > 0.5) { fps = Math.round(frames / acc); acc = 0; frames = 0; }
  let alive = 0; for (let i = 0; i < P.MAX; i++) if (sim.time < aDeathArr[i] && aBirthArr[i] < sim.time) alive++;
  hud.textContent = `${backend} · ${fps} fps · t=${sim.time.toFixed(0)}s · frammenti ${alive}/${P.MAX}\nmuovi il mouse sulla roccia = presenza · R reset · spazio = rotazione`;
});
