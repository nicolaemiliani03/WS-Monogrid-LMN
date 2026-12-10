// Roccia viva — la roccia nasce dove ti muovi (Three.js WebGPU + TSL)
//
// Input: il trackpad/mouse (poi i landmark MediaPipe) e' un "pennello" che scorre sulla roccia.
//  - muoversi = generare: piu' ti muovi veloce, piu' roccia nasce lungo il percorso;
//  - i frammenti non appaiono tutti insieme: nascono sfalsati dietro il pennello e crescono
//    emergendo dalla superficie (animazione di crescita calcolata sulla GPU);
//  - ripassare nello stesso punto accumula strati: la roccia si espande verso l'esterno;
//  - fermi = si ferma. Dopo qualche decina di secondi i frammenti si ritirano e la roccia
//    torna pulita, pronta per la prossima persona.
// Forma: lastre/schegge angolari a facce piane (come la pietra di riferimento), pietra
// porosa e granulosa dalle foto.

import * as THREE from 'three/webgpu';
import { float, vec3, attribute, uniform, clamp, pow, mix, texture, triplanarTexture,
         positionLocal, positionWorld, normalWorld, smoothstep, dot } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';

// ------------------------------------------------------------------ parametri
const P = {
  MAX: 9000,              // istanze totali (divise fra le varianti di forma)
  perMeter: 520,          // frammenti generati per metro di movimento
  stillRate: 14,          // frammenti/s anche da fermi (il pennello "respira")
  brushRadius: 0.13,      // raggio del pennello sulla roccia (m)
  delay: [0.0, 1.1],      // nascita sfalsata dietro al pennello (s)
  growTime: [1.2, 3.2],   // durata di crescita di un frammento (s)
  life: [35, 70],         // vita (s)
  shrink: 4.0,            // ritiro (s)
  size: [0.022, 0.13],    // dimensioni (m)
  clusterChance: 0.4,
  layerStep: 0.035,       // spessore di ogni strato accumulato (m)
  maxLayers: 4,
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
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.enableZoom = false;
controls.autoRotate = false;
controls.mouseButtons = { LEFT: null, MIDDLE: null, RIGHT: THREE.MOUSE.ROTATE };   // il movimento libero e' il pennello

scene.add(new THREE.HemisphereLight(0xf2f4f5, 0x8a8478, 1.15));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.3);
sun.position.set(3, 5, 2.5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -2, right: 2, top: 2.5, bottom: -2, near: 0.5, far: 14 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
scene.add(sun);
// alone caldo che segue il pennello: segnala la "presenza"
const halo = new THREE.PointLight(0xffd9a0, 0, 1.4, 2);
scene.add(halo);

// ------------------------------------------------------------------ texture pietra
const stoneTex = new THREE.TextureLoader().load('./assets/stone3210.jpg');
stoneTex.wrapS = stoneTex.wrapT = THREE.RepeatWrapping;
stoneTex.colorSpace = THREE.SRGBColorSpace;
stoneTex.anisotropy = 8;

// ------------------------------------------------------------------ roccia base (GLB da Blender)
const gltf = await new GLTFLoader().loadAsync('./assets/rock.glb');
let rockMesh;
gltf.scene.updateMatrixWorld(true);
gltf.scene.traverse((o) => { if (o.isMesh && !rockMesh) rockMesh = o; });
const box = new THREE.Box3().setFromObject(rockMesh);
const center = box.getCenter(new THREE.Vector3());
const rockGeo = rockMesh.geometry.clone();
rockGeo.applyMatrix4(rockMesh.matrixWorld);
rockGeo.translate(-center.x, -box.min.y, -center.z);
rockGeo.computeVertexNormals();

const triScale = float(0.9);
const rockMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
rockMat.colorNode = triplanarTexture(texture(stoneTex), null, null, triScale, positionWorld, normalWorld).mul(0.78);
const rock = new THREE.Mesh(rockGeo, rockMat);
rock.castShadow = rock.receiveShadow = true;
scene.add(rock);
rockGeo.computeBoundingBox();
const topY = rockGeo.boundingBox.max.y;
controls.target.set(0, topY * 0.5, 0);
camera.position.set(3.4, topY * 0.55 + 0.35, 4.0);

// ------------------------------------------------------------------ campioni di superficie + griglia spaziale
function buildSurfaceSamples(geo, count) {
  const pos = geo.attributes.position, idx = geo.index;
  const triCount = (idx ? idx.count : pos.count) / 3;
  const get = (i) => idx ? idx.getX(i) : i;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();
  const cum = new Float32Array(triCount);
  let total = 0;
  for (let t = 0; t < triCount; t++) {
    a.fromBufferAttribute(pos, get(t * 3)); b.fromBufferAttribute(pos, get(t * 3 + 1)); c.fromBufferAttribute(pos, get(t * 3 + 2));
    total += e1.subVectors(b, a).cross(e2.subVectors(c, a)).length() * 0.5;
    cum[t] = total;
  }
  const P3 = new Float32Array(count * 3), N3 = new Float32Array(count * 3);
  for (let s = 0; s < count; s++) {
    const r = Math.random() * total;
    let lo = 0, hi = triCount - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < r) lo = m + 1; else hi = m; }
    a.fromBufferAttribute(pos, get(lo * 3)); b.fromBufferAttribute(pos, get(lo * 3 + 1)); c.fromBufferAttribute(pos, get(lo * 3 + 2));
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const w = 1 - u - v;
    P3[s * 3] = a.x * w + b.x * u + c.x * v; P3[s * 3 + 1] = a.y * w + b.y * u + c.y * v; P3[s * 3 + 2] = a.z * w + b.z * u + c.z * v;
    n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a)).normalize();
    N3[s * 3] = n.x; N3[s * 3 + 1] = n.y; N3[s * 3 + 2] = n.z;
  }
  return { P3, N3, count };
}
const surf = buildSurfaceSamples(rockGeo, 90000);
const CELL = 0.1;
const ck = (x, y, z) => (Math.floor(x / CELL) + 64) + (Math.floor(y / CELL) + 64) * 128 + (Math.floor(z / CELL) + 64) * 16384;
const grid = new Map();
for (let i = 0; i < surf.count; i++) {
  const k = ck(surf.P3[i * 3], surf.P3[i * 3 + 1], surf.P3[i * 3 + 2]);
  (grid.get(k) ?? grid.set(k, []).get(k)).push(i);
}
// campione casuale vicino a un punto, con peso gaussiano (restituisce -1 se fuori)
function sampleNear(x, y, z, R) {
  const cells = [];
  const r = Math.ceil(R / CELL);
  const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL), cz = Math.floor(z / CELL);
  for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) for (let dz = -r; dz <= r; dz++) {
    const l = grid.get((cx + dx + 64) + (cy + dy + 64) * 128 + (cz + dz + 64) * 16384);
    if (l) cells.push(l);
  }
  if (!cells.length) return -1;
  for (let t = 0; t < 14; t++) {
    const l = cells[(Math.random() * cells.length) | 0];
    const i = l[(Math.random() * l.length) | 0];
    const d = Math.hypot(surf.P3[i * 3] - x, surf.P3[i * 3 + 1] - y, surf.P3[i * 3 + 2] - z);
    const e = d / R;
    if (e < 1.6 && Math.random() < Math.exp(-e * e * 2)) return i;
  }
  return -1;
}
// strati accumulati per cella: ripassare = piu' spessore
const layerGrid = new Map();
const LC = 0.07;
const lk = (x, y, z) => Math.floor(x / LC) + ',' + Math.floor(y / LC) + ',' + Math.floor(z / LC);

// ------------------------------------------------------------------ forme: schegge angolari a facce piane
// involucro convesso di punti casuali in una lastra: facce piane, spigoli vivi (come pietra.jpg)
function makeShard(seed) {
  let s = seed * 9301 + 49297;
  const R = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  const pts = [];
  const nPts = 9 + ((R() * 5) | 0);
  const flat = 0.35 + R() * 0.35;          // spessore relativo della lastra
  for (let i = 0; i < nPts; i++) {
    const a = R() * Math.PI * 2, r = 0.55 + R() * 0.55;
    pts.push(new THREE.Vector3(Math.cos(a) * r * (1.1 + R() * 0.4), (R() - 0.35) * flat * 1.6, Math.sin(a) * r * (0.8 + R() * 0.3)));
  }
  for (let k = 0; k < 4; k++) pts.push(new THREE.Vector3((R() - .5) * 0.9, -0.28, (R() - .5) * 0.9));   // base ampia e piatta
  let g = new ConvexGeometry(pts);
  g = g.toNonIndexed ? g.toNonIndexed() : g;
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}
const VARIANTS = 4;
const pools = [];
const zero = new THREE.Matrix4().makeScale(0, 0, 0);

// ------------------------------------------------------------------ materiale: crescita su GPU
const uTime = uniform(0);
const nBirth = attribute('aBirth', 'float');
const nDur = attribute('aDur', 'float');
const nDeath = attribute('aDeath', 'float');
const nTint = attribute('aTint', 'float');
const age = uTime.sub(nBirth);
const g01 = clamp(age.div(nDur), 0, 1);
const grow = float(1).sub(pow(float(1).sub(g01), 3));                   // ease-out cubico
const dead = clamp(uTime.sub(nDeath).div(P.shrink), 0, 1);
const life = grow.mul(float(1).sub(dead.mul(dead)));
const grownPos = positionLocal.mul(life).add(vec3(0, float(-0.5).mul(float(1).sub(grow)), 0));   // emerge dal basso

const chunkMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.93, metalness: 0 });
chunkMat.positionNode = grownPos;
chunkMat.castShadowPositionNode = grownPos;
const fresh = float(1).sub(smoothstep(0, 4, age));
const tex = triplanarTexture(texture(stoneTex), null, null, float(1.6), positionWorld, normalWorld).rgb;
const lum = dot(tex, vec3(0.3, 0.59, 0.11));
// tint -> da pietra beige porosa (foto) a scheggia grigia compatta (pietra.jpg)
const slate = vec3(lum).mul(vec3(0.78, 0.82, 0.86)).mul(0.72);
const stone = tex.mul(0.95);
chunkMat.colorNode = mix(stone, slate, smoothstep(0.35, 0.8, nTint)).mul(mix(float(0.85), float(1.1), nTint.mul(7.31).fract()))
  .add(vec3(0.11, 0.08, 0.045).mul(fresh));

for (let v = 0; v < VARIANTS; v++) {
  const max = Math.floor(P.MAX / VARIANTS);
  const geo = makeShard(v + 1);
  const pool = {
    max, cursor: 0, geo,
    birth: new Float32Array(max).fill(1e9), dur: new Float32Array(max).fill(2),
    death: new Float32Array(max).fill(-1e9), tint: new Float32Array(max),
  };
  pool.aBirth = new THREE.InstancedBufferAttribute(pool.birth, 1);
  pool.aDur = new THREE.InstancedBufferAttribute(pool.dur, 1);
  pool.aDeath = new THREE.InstancedBufferAttribute(pool.death, 1);
  pool.aTint = new THREE.InstancedBufferAttribute(pool.tint, 1);
  geo.setAttribute('aBirth', pool.aBirth); geo.setAttribute('aDur', pool.aDur);
  geo.setAttribute('aDeath', pool.aDeath); geo.setAttribute('aTint', pool.aTint);
  pool.mesh = new THREE.InstancedMesh(geo, chunkMat, max);
  pool.mesh.frustumCulled = false;
  pool.mesh.castShadow = pool.mesh.receiveShadow = true;
  for (let i = 0; i < max; i++) pool.mesh.setMatrixAt(i, zero);
  scene.add(pool.mesh);
  pools.push(pool);
}

// ------------------------------------------------------------------ generazione
const sim = { time: 0, brushes: new Map() };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _up = new THREE.Vector3(), _s = new THREE.Vector3();
const _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0);

function spawnChunk(px, py, pz, nx, ny, nz, size, tiltMax, delay) {
  const pool = pools[(Math.random() * VARIANTS) | 0];
  let i = -1;
  for (let k = 0; k < pool.max; k++) {
    const j = (pool.cursor + k) % pool.max;
    if (sim.time > pool.death[j] + P.shrink) { i = j; pool.cursor = (j + 1) % pool.max; break; }
  }
  if (i < 0) return false;
  _n.set(nx, ny, nz);
  _t1.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).cross(_n).normalize();
  _up.copy(_n).applyAxisAngle(_t1, Math.random() * tiltMax).normalize();
  _q.setFromUnitVectors(_Y, _up);
  _q2.setFromAxisAngle(_up, Math.random() * Math.PI * 2);
  _q.premultiply(_q2);
  _s.set(size * rnd(0.9, 1.5), size * rnd(0.45, 0.9), size * rnd(0.8, 1.3));
  _p.set(px, py, pz).addScaledVector(_n, -size * 0.12);
  _m.compose(_p, _q, _s);
  pool.mesh.setMatrixAt(i, _m);
  pool.birth[i] = sim.time + delay;
  pool.dur[i] = pick(P.growTime) * (0.6 + size * 5);
  pool.death[i] = sim.time + delay + pick(P.life);
  pool.tint[i] = Math.random();
  pool.dirty = true;
  return true;
}
function spawnAt(i, falloff) {
  const px = surf.P3[i * 3], py = surf.P3[i * 3 + 1], pz = surf.P3[i * 3 + 2];
  const nx = surf.N3[i * 3], ny = surf.N3[i * 3 + 1], nz = surf.N3[i * 3 + 2];
  if (py < 0.1) return;
  // strati: ogni passaggio nello stesso punto sposta il frammento piu' in fuori
  const key = lk(px, py, pz);
  const layer = Math.min(layerGrid.get(key) ?? 0, P.maxLayers * 6);
  layerGrid.set(key, layer + 1);
  const lift = Math.floor(layer / 6) * P.layerStep;
  const u = Math.random();
  const size = (P.size[0] + (P.size[1] - P.size[0]) * Math.pow(u, 2.4)) * (0.55 + 0.45 * falloff);   // piu' grandi al centro del pennello
  const delay = pick(P.delay);
  const ox = px + nx * lift, oy = py + ny * lift, oz = pz + nz * lift;
  spawnChunk(ox, oy, oz, nx, ny, nz, size, 0.3 + layer * 0.03, delay);
  if (size > 0.05 && Math.random() < P.clusterChance * 1.6) {
    _n.set(nx, ny, nz);
    _t1.set(0, 1, 0).cross(_n); if (_t1.lengthSq() < 1e-4) _t1.set(1, 0, 0);
    _t1.normalize(); _t2.crossVectors(_n, _t1);
    const kids = 2 + ((Math.random() * 4) | 0);
    for (let k = 0; k < kids; k++) {
      const a = Math.random() * Math.PI * 2, r = size * rnd(0.7, 1.6);
      const kx = ox + (_t1.x * Math.cos(a) + _t2.x * Math.sin(a)) * r;
      const ky = oy + (_t1.y * Math.cos(a) + _t2.y * Math.sin(a)) * r;
      const kz = oz + (_t1.z * Math.cos(a) + _t2.z * Math.sin(a)) * r;
      if (ky > 0.1) spawnChunk(kx, ky, kz, nx, ny, nz, size * rnd(0.3, 0.6), 0.9, delay + rnd(0.1, 0.6));
    }
  }
}

// un pennello = una persona (o il mouse). Posizione corrente + precedente sulla roccia.
function stepBrush(b, dt) {
  const seg = b.prev ? b.pos.distanceTo(b.prev) : 0;
  const moved = seg < 0.7 ? seg : 0;                           // ignora i salti (rientro sulla roccia)
  b.budget += moved * P.perMeter + P.stillRate * dt;
  let guard = 0;
  while (b.budget >= 1 && guard++ < 160) {
    b.budget -= 1;
    const t = b.prev && moved > 0 ? Math.random() : 1;
    const x = b.prev ? b.prev.x + (b.pos.x - b.prev.x) * t : b.pos.x;
    const y = b.prev ? b.prev.y + (b.pos.y - b.prev.y) * t : b.pos.y;
    const z = b.prev ? b.prev.z + (b.pos.z - b.prev.z) * t : b.pos.z;
    const i = sampleNear(x, y, z, P.brushRadius);
    if (i < 0) continue;
    const d = Math.hypot(surf.P3[i * 3] - x, surf.P3[i * 3 + 1] - y, surf.P3[i * 3 + 2] - z) / P.brushRadius;
    spawnAt(i, Math.exp(-d * d * 2));
  }
  b.budget = Math.min(b.budget, 4);
  (b.prev ??= new THREE.Vector3()).copy(b.pos);
}

function stepSim(dt) {
  sim.time += dt;
  for (const b of sim.brushes.values()) if (b.active) stepBrush(b, dt);
  for (const p of pools) if (p.dirty) {
    p.mesh.instanceMatrix.needsUpdate = true;
    p.aBirth.needsUpdate = p.aDur.needsUpdate = p.aDeath.needsUpdate = p.aTint.needsUpdate = true;
    p.dirty = false;
  }
  uTime.value = sim.time;
}
function resetSim() {
  sim.time = 0; sim.brushes.clear(); layerGrid.clear();
  for (const p of pools) {
    p.birth.fill(1e9); p.death.fill(-1e9); p.cursor = 0;
    p.aBirth.needsUpdate = p.aDeath.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ input: mouse/trackpad e (poi) tracker
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function hitRock(nx, ny) {
  ndc.set(nx * 2 - 1, -(ny * 2 - 1));
  ray.setFromCamera(ndc, camera);
  return ray.intersectObject(rock, false)[0] ?? null;
}
function brush(id) {
  let b = sim.brushes.get(id);
  if (!b) { b = { pos: new THREE.Vector3(), prev: null, budget: 0, active: false, normal: new THREE.Vector3(0, 1, 0) }; sim.brushes.set(id, b); }
  return b;
}
function setBrush(id, hit) {
  const b = brush(id);
  if (hit) {
    b.pos.copy(hit.point); b.normal.copy(hit.face.normal);
    b.active = true;
  } else { b.active = false; b.prev = null; }     // uscito dalla roccia: il prossimo ingresso non crea una scia di salto
}
addEventListener('pointermove', (e) => setBrush('mouse', hitRock(e.clientX / innerWidth, e.clientY / innerHeight)));
document.addEventListener('pointerleave', () => setBrush('mouse', null));

// API tracking: window.rockGrowth.setTrackers([[x,y], ...]) con x,y normalizzati 0..1 (MediaPipe).
// Ogni indice e' una persona/landmark con il proprio pennello.
const seen = new Set();
window.rockGrowth = {
  setTrackers(pts) {
    seen.clear();
    pts.forEach(([x, y], k) => { setBrush('t' + k, hitRock(x, y)); seen.add('t' + k); });
    for (const id of sim.brushes.keys()) if (id.startsWith('t') && !seen.has(id)) setBrush(id, null);
  },
  advance(seconds) { for (let t = 0; t < seconds; t += 1 / 30) stepSim(1 / 30); },   // per test
  reset: resetSim, params: P, sim,
};
addEventListener('keydown', (e) => { if (e.key === 'r') resetSim(); });
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ------------------------------------------------------------------ loop
const hud = document.getElementById('hud');
const clock = new THREE.Clock();
let acc = 0, frames = 0, fps = 0, haloI = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  stepSim(dt);
  controls.update();
  // alone sul pennello principale
  const mb = sim.brushes.get('mouse');
  const on = mb?.active ? 1 : 0;
  haloI += (on * 2.2 - haloI) * Math.min(1, dt * 8);
  halo.intensity = haloI;
  if (mb) halo.position.copy(mb.pos).addScaledVector(mb.normal, 0.18);
  renderer.render(scene, camera);
  acc += dt; frames++;
  if (acc > 0.5) {
    fps = Math.round(frames / acc); acc = 0; frames = 0;
    let alive = 0;
    for (const p of pools) for (let i = 0; i < p.max; i++) if (sim.time < p.death[i] && p.birth[i] < sim.time) alive++;
    hud.textContent = `${backend} · ${fps} fps · frammenti ${alive}/${P.MAX}\nmuovi il trackpad sulla roccia per generare · R reset · tasto destro = ruota`;
  }
});
