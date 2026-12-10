// Orbita della camera guidata da un input 2D (oggi il cursore, domani un sensore IMU).
// Chi legge l'input chiama solo setTarget(x, y); il resto (smorzamento, limiti) sta qui.
//   x, y: posizione normalizzata -1..1 dal centro (x a destra, y IN BASSO come sullo schermo)
//   params: oggetto "vivo" con sens, smooth, maxYaw, maxPitch (gradi), invertY: si legge a ogni update
// update(dt) restituisce { yaw, pitch } in radianti (yaw > 0 = camera a destra, pitch > 0 = camera in alto).

const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function createOrbit(params) {
  let tx = 0, ty = 0;          // bersaglio (-1..1)
  let yaw = 0, pitch = 0;      // angoli attuali (rad)

  return {
    setTarget(x, y) { tx = clamp(x, -1, 1); ty = clamp(y, -1, 1); },
    update(dt) {
      const p = params;
      const k = clamp(p.sens ?? 1, 0, 5);
      const wantYaw = clamp(tx * k, -1, 1) * (p.maxYaw ?? 55) * DEG;
      const wantPitch = clamp(-ty * k * (p.invertY ? -1 : 1), -1, 1) * (p.maxPitch ?? 35) * DEG;
      // smorzamento esponenziale: stesso risultato a 10 o a 120 FPS
      const a = 1 - Math.exp(-Math.max(0, p.smooth ?? 6) * dt);
      yaw += (wantYaw - yaw) * a;
      pitch += (wantPitch - pitch) * a;
      return { yaw, pitch };
    },
    reset() { tx = ty = yaw = pitch = 0; },
  };
}
