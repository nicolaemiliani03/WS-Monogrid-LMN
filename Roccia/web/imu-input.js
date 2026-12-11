// Input IMU (Arduino Nano + MPU6050) per ruotare la vista al posto del cursore.
// Codice ricavato dal Playbook UNIRSM 2026 (serial.js: Web Serial + parseLine; imu.js: roll/pitch relativi allo zero).
//
// Il firmware del Nano invia ~33 righe al secondo a 115200 baud, es.:
//   enc:12,btn:0,clk:3,dist:34.2,pir:0,roll:1.2,pitch:-3.4,yaw:12.0
// Qui servono solo roll e pitch (gradi). La posizione in cui si trova il sensore alla prima lettura
// diventa lo "zero" (vista frontale). Tasto Z = riazzera, 0 = azzera anche la vista.
//
// Uso (vedi main.js):
//   const imu = createImuInput({ onTarget: (x, y) => orbit.setTarget(x, y) });
//   imu.connect();           // da un click: apre il selettore porta (solo Chrome / Edge)
//   imu.simulate(true);      // dati finti, per provare senza Arduino

export function parseLine(line) {
  const out = {};
  for (const part of line.split(',')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const n = parseFloat(part.slice(i + 1));
    if (k && Number.isFinite(n)) out[k] = n;
  }
  return out;
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function createImuInput({
  onTarget,                 // (x, y) in -1..1, x a destra, y IN BASSO (come il cursore)
  onStatus = () => {},      // ('connesso' | 'simulazione' | 'disconnesso' | testo errore)
  rangeRoll = 30,           // gradi di inclinazione laterale che corrispondono a x = +-1
  rangePitch = 25,          // gradi di inclinazione avanti/indietro che corrispondono a y = +-1
  invertX = false,
  invertY = false,
} = {}) {
  const cfg = { rangeRoll, rangePitch, invertX, invertY };
  let port = null, reader = null, timer = null;
  let zero = null, last = null, lastSeen = 0;

  function ingest(v) {
    if (!('roll' in v)) return;
    const a = { roll: v.roll, pitch: v.pitch ?? 0 };
    const now = performance.now();
    if (!zero || now - lastSeen > 1500) zero = { ...a };        // al primo dato la posa attuale e' lo zero
    lastSeen = now;
    last = a;
    const dr = a.roll - zero.roll, dp = a.pitch - zero.pitch;
    // roll > 0 = inclinata a destra -> camera a destra; pitch > 0 = muso in su -> camera in alto (y negativo)
    const x = clamp(dr / cfg.rangeRoll, -1, 1) * (cfg.invertX ? -1 : 1);
    const y = clamp(-dp / cfg.rangePitch, -1, 1) * (cfg.invertY ? -1 : 1);
    onTarget(x, y);
  }

  async function connect(baudRate = 115200) {
    if (!('serial' in navigator)) { onStatus('Web Serial non supportata: usa Chrome o Edge'); return false; }
    try {
      simulate(false);
      port = await navigator.serial.requestPort();
      await port.open({ baudRate });
    } catch (e) { onStatus(e.message || 'connessione annullata'); port = null; return false; }
    onStatus('connesso');
    readLoop();
    return true;
  }

  async function readLoop() {
    const decoder = new TextDecoderStream();
    const piped = port.readable.pipeTo(decoder.writable).catch(() => {});
    reader = decoder.readable.getReader();
    let buf = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line && !line.startsWith('#')) ingest(parseLine(line));
        }
        if (buf.length > 4096) buf = '';
      }
    } catch (_) { /* porta chiusa */ }
    finally { try { reader.releaseLock(); } catch (_) {} }
    await piped;
    port = null; reader = null;
    onStatus('disconnesso');
  }

  async function disconnect() {
    try { await reader?.cancel(); } catch (_) {}
    try { await port?.close(); } catch (_) {}
  }

  // dati finti con lo stesso formato del firmware
  function simulate(on) {
    clearInterval(timer); timer = null;
    if (!on) return;
    const t0 = performance.now();
    zero = null;
    timer = setInterval(() => {
      const t = (performance.now() - t0) / 1000;
      ingest({ roll: 25 * Math.sin(t * 0.7), pitch: 18 * Math.sin(t * 0.45 + 1) });
    }, 33);
    onStatus('simulazione');
  }

  return {
    cfg,
    connect, disconnect, simulate,
    rezero() { zero = last ? { ...last } : null; },
    get connected() { return !!port || !!timer; },
  };
}
