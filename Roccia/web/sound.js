// Suono procedurale (Web Audio, nessun file), ispirato all'ambient artico di Biosphere:
//  - BASE: quando nessuno genera pietre c'e' solo un sottofondo semplice e freddo: un accordo aperto e lento
//    (re-la-re-fa) con deriva di intonazione, filtro che respira, un soffio d'aria e un sub bassissimo, tutto in un riverbero lungo.
//  - GENERAZIONE: quando nascono pietre il rombo di roccia sale, si sente un impulso grave e piccoli tocchi
//    cristallini (pentatonica minore) con eco, come i "ping" ghiacciati delle sue tracce.
// Il browser lo sblocca solo dopo un gesto (click / tasto / tocco): il primo gesto lo attiva da solo. Tasto M = muto.

export function createSound(opts = {}) {
  const cfg = { volume: 0.5, bed: 0.22, maxPingsPerSec: 2.5, ...opts };
  let ctx = null, master = null, verbIn = null, echoIn = null, rumbleGain = null, noiseBuf = null;
  let muted = false, enabled = true, lastPing = 0, lastPulse = 0, level = 0, pingN = 0;

  // scala per i tocchi: re minore pentatonica, ottave alte (Hz)
  const SCALE = [293.66, 349.23, 392.0, 440.0, 523.25, 587.33, 698.46, 880.0];
  const rnd = (a, b) => a + Math.random() * (b - a);

  function makeReverb(seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    const conv = ctx.createConvolver(); conv.buffer = buf;
    return conv;
  }

  // oscillatore lento che modula un parametro: centro +- ampiezza, periodo in secondi
  function lfo(param, amp, period) {
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = 1 / period;
    const g = ctx.createGain(); g.gain.value = amp;
    o.connect(g); g.connect(param); o.start(ctx.currentTime + Math.random() * period);
    return o;
  }

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { enabled = false; return; }
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = muted ? 0 : cfg.volume;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp); comp.connect(ctx.destination);

    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    // riverbero lungo (6 s) + eco ghiacciato (0.55 s con feedback e filtro che scurisce le ripetizioni)
    verbIn = ctx.createGain();
    const verb = makeReverb(6); const verbOut = ctx.createGain(); verbOut.gain.value = 0.9;
    verbIn.connect(verb); verb.connect(verbOut); verbOut.connect(master);
    echoIn = ctx.createGain();
    const delay = ctx.createDelay(2); delay.delayTime.value = 0.55;
    const fb = ctx.createGain(); fb.gain.value = 0.42;
    const dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 2200;
    echoIn.connect(delay); delay.connect(dlp); dlp.connect(fb); fb.connect(delay); dlp.connect(verbIn); dlp.connect(master);

    // ---- BASE: accordo aperto che cambia lentamente
    const bed = ctx.createGain(); bed.gain.value = 0; bed.gain.linearRampToValueAtTime(cfg.bed, ctx.currentTime + 6);   // entra piano
    const bedLp = ctx.createBiquadFilter(); bedLp.type = 'lowpass'; bedLp.frequency.value = 650; bedLp.Q.value = 0.6;
    lfo(bedLp.frequency, 260, 23);                                                    // il filtro "respira"
    bed.connect(bedLp); bedLp.connect(master); bedLp.connect(verbIn);
    for (const [f, a, type, per] of [[73.42, 0.34, 'sine', 17], [110.0, 0.26, 'triangle', 21], [146.83, 0.2, 'sine', 29], [174.61, 0.12, 'triangle', 37], [220.0, 0.08, 'sine', 43]]) {
      for (const det of [-5, 4]) {                                                     // due voci leggermente scordate = battimento lento
        const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det + rnd(-2, 2);
        lfo(o.detune, 6, rnd(19, 41));                                                 // deriva di intonazione
        const g = ctx.createGain(); g.gain.value = a * 0.5;
        lfo(g.gain, a * 0.35, per);                                                    // ogni nota entra ed esce da sola
        o.connect(g); g.connect(bed); o.start();
      }
    }
    const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = 36.71;   // sub bassissimo
    const sg = ctx.createGain(); sg.gain.value = 0.3; lfo(sg.gain, 0.12, 31); sub.connect(sg); sg.connect(bed); sub.start();
    // aria: soffio freddo a bassissimo volume
    const wind = ctx.createBufferSource(); wind.buffer = noiseBuf; wind.loop = true;
    const wbp = ctx.createBiquadFilter(); wbp.type = 'bandpass'; wbp.frequency.value = 900; wbp.Q.value = 0.5; lfo(wbp.frequency, 500, 27);
    const wg = ctx.createGain(); wg.gain.value = 0.05; lfo(wg.gain, 0.03, 19);
    wind.connect(wbp); wbp.connect(wg); wg.connect(bed); wg.connect(verbIn); wind.start();

    // ---- rombo di roccia (sale con la generazione): sempre grave, un "grattare" lento
    const mod = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), md = mod.getChannelData(0);
    let v = 0.6; const k = 1 - Math.exp(-2 * Math.PI * 5 / ctx.sampleRate);
    for (let i = 0; i < md.length; i++) { v += ((Math.random() * 2 - 1) * 1.6 - (v - 0.6) * 0.05) * k * 3; v = Math.max(0.15, Math.min(1, v)); md[i] = v; }
    rumbleGain = ctx.createGain(); rumbleGain.gain.value = 0; rumbleGain.connect(master); rumbleGain.connect(verbIn);
    const layer = (type, freq, q, amp) => {
      const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true; src.loopStart = Math.random();
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const lg = ctx.createGain(); lg.gain.value = 0;
      const m = ctx.createBufferSource(); m.buffer = mod; m.loop = true; m.playbackRate.value = rnd(0.5, 1.1);
      const ma = ctx.createGain(); ma.gain.value = amp; m.connect(ma); ma.connect(lg.gain);
      src.connect(f); f.connect(lg); lg.connect(rumbleGain); src.start(); m.start();
    };
    layer('lowpass', 80, 1.0, 1.5);
    layer('bandpass', 150, 0.8, 1.0);
    layer('bandpass', 450, 0.6, 0.25);
  }

  function pan(node, p) {
    if (ctx.createStereoPanner) { const s = ctx.createStereoPanner(); s.pan.value = p; node.connect(s); return s; }
    return node;
  }

  // tocco cristallino: sinusoide + armonica leggera, attacco morbido, lunga coda, mandato a eco e riverbero
  function ping(vel) {
    const t = ctx.currentTime + 0.01;
    const f = SCALE[(Math.random() * SCALE.length) | 0] * (Math.random() < 0.25 ? 0.5 : 1);
    const dur = rnd(1.8, 3.2), peak = (0.05 + 0.08 * vel) * rnd(0.7, 1);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    for (const [mul, a] of [[1, 1], [2.0, 0.22], [3.01, 0.07]]) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f * mul;
      const og = ctx.createGain(); og.gain.value = a; o.connect(og); og.connect(g); o.start(t); o.stop(t + dur + 0.05);
    }
    const out = pan(g, rnd(-0.7, 0.7));
    out.connect(master); out.connect(echoIn); out.connect(verbIn);
  }

  // impulso grave: pietra che si assesta, sordo e lungo (sinusoide che scende), morbido nel riverbero
  function pulse(vel) {
    const t = ctx.currentTime + 0.01;
    const f0 = rnd(62, 95);
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * 0.55, t + 0.5);
    const g = ctx.createGain(); const dur = rnd(0.7, 1.3);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime((0.22 + 0.25 * vel) * rnd(0.7, 1), t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); g.connect(verbIn); o.start(t); o.stop(t + dur + 0.05);
    // un velo di rumore scuro: la "roccia"
    const n = ctx.createBufferSource(); n.buffer = noiseBuf;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = rnd(200, 420);
    const ng = ctx.createGain(); ng.gain.setValueAtTime(0, t); ng.gain.linearRampToValueAtTime(0.12 * (0.4 + vel), t + 0.01); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    n.connect(lp); lp.connect(ng); ng.connect(master); ng.connect(verbIn); n.start(t, Math.random() * 1.5, 0.4);
  }

  return {
    // da chiamare in un gesto dell'utente (o a ogni gesto: e' idempotente)
    unlock() { if (!enabled) return; init(); if (ctx && ctx.state === 'suspended') ctx.resume(); },
    // n = pietre nate in questo frame, dt = secondi del frame
    feed(n, dt) {
      if (!ctx || !enabled || ctx.state !== 'running') return;
      const rate = dt > 0 ? n / dt : 0;                                   // pietre al secondo
      const target = Math.min(1, rate / 6000);                            // 6000/s ~ 5 persone che camminano
      const tc = target > level ? 0.6 : 2.0;                              // sale in ~1 s, coda lunga
      level += (target - level) * (1 - Math.exp(-dt / tc));
      rumbleGain.gain.setTargetAtTime(level * 0.9, ctx.currentTime, 0.15);
      if (n > 0) {
        const now = ctx.currentTime;
        if (now - lastPing >= 1 / cfg.maxPingsPerSec) { ping(target); lastPing = now; if (Math.random() < 0.35) setTimeout(() => ctx && ping(target * 0.6), 120 + Math.random() * 300); }
        if (now - lastPulse >= 1.2 && target > 0.05) { pulse(target); lastPulse = now; }
      }
    },
    toggleMute() { muted = !muted; if (master) master.gain.setTargetAtTime(muted ? 0 : cfg.volume, ctx.currentTime, 0.05); return muted; },
    get muted() { return muted; },
    get running() { return !!ctx && ctx.state === 'running'; },
    setVolume(v) { cfg.volume = v; if (master && !muted) master.gain.value = v; },
  };
}
