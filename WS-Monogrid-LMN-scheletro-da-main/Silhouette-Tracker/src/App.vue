<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { Pane } from 'tweakpane'
import { useSilhouettes } from './composables/useSilhouettes.js'
import { drawSilhouettes } from './draw.js'

const { silhouettes, params, stats, status, errorMessage, start, setNumPoses, setConfidence, changeModel } = useSilhouettes()

const videoEl = ref(null)
const canvasEl = ref(null)
const paneEl = ref(null)
let pane = null
let ctx = null

// Ridisegna ogni volta che arrivano nuove sagome o cambia un parametro
function redraw() {
  if (ctx) drawSilhouettes(ctx, silhouettes.value, params)
}
watch(silhouettes, redraw)
watch(() => params.opacity, redraw)
watch(() => params.showBoxes, redraw)

onMounted(() => {
  ctx = canvasEl.value.getContext('2d')
  pane = new Pane({ container: paneEl.value, title: 'Impostazioni' })
  pane.addBinding(stats, 'fps', { label: 'FPS', readonly: true, interval: 500 })
  pane.addBinding(stats, 'debug', { label: 'Diagnosi', readonly: true, interval: 500 })
  pane.addBinding(params, 'numPoses', { label: 'Max persone', min: 1, max: 10, step: 1 })
    .on('change', (e) => setNumPoses(e.value))
  pane.addBinding(params, 'model', {
    label: 'Modello',
    options: { 'leggero (veloce)': 'lite', medio: 'full', 'preciso (lento)': 'heavy' },
  }).on('change', (e) => changeModel(e.value))
  pane.addBinding(params, 'confidence', { label: 'Sicurezza persona', min: 0.2, max: 0.95, step: 0.05 })
    .on('change', (e) => setConfidence(e.value))
  pane.addBinding(params, 'dupIou', { label: 'Unisci doppioni', min: 0.2, max: 1, step: 0.05 })
  pane.addBinding(params, 'minLandmarks', { label: 'Punti corpo min', min: 4, max: 25, step: 1 })
  pane.addBinding(params, 'opacity', { label: 'Trasparenza', min: 0, max: 1, step: 0.05 })
  pane.addBinding(params, 'threshold', { label: 'Soglia maschera', min: 0, max: 1, step: 0.05 })
  pane.addBinding(params, 'hold', { label: 'Tieni (frame)', min: 0, max: 30, step: 1 })
  const tr = pane.addFolder({ title: 'Persone che si incrociano' })
  tr.addBinding(params, 'predWeight', { label: 'Previsione moto', min: 0, max: 1.5, step: 0.05 })
  tr.addBinding(params, 'colorWeight', { label: 'Peso colore', min: 0, max: 3, step: 0.1 })
  tr.addBinding(params, 'memory', { label: 'Memoria pixel', min: 0, max: 1, step: 0.05 })
  tr.addBinding(params, 'maxWait', { label: 'Attesa max (frame)', min: 0, max: 150, step: 1 })
  pane.addBinding(params, 'showVideo', { label: 'Mostra video' })
  pane.addBinding(params, 'showBoxes', { label: 'Mostra rettangoli' })
})
onBeforeUnmount(() => pane && pane.dispose())
</script>

<template>
  <main class="wrap">
    <h1>Silhouette Tracker</h1>
    <div class="stage">
      <!-- Il video è specchiato con CSS; il canvas è disegnato già specchiato -->
      <video ref="videoEl" class="video" :class="{ hidden: !params.showVideo }" playsinline muted></video>
      <canvas ref="canvasEl" class="overlay" width="640" height="480"></canvas>
      <div v-if="status !== 'running'" class="msg">
        <button :disabled="status === 'loading'" @click="start(videoEl)">
          {{ status === 'loading' ? 'Caricamento...' : 'Avvia webcam' }}
        </button>
        <p v-if="errorMessage" class="error">{{ errorMessage }}</p>
      </div>
    </div>
    <div ref="paneEl" class="pane"></div>
  </main>
</template>

<style scoped>
.wrap { max-width: 900px; margin: 0 auto; padding: 16px; position: relative; }
h1 { font-size: 20px; margin: 0 0 12px; }
.stage { position: relative; width: 640px; max-width: 100%; aspect-ratio: 4 / 3; background: #000; border-radius: 8px; overflow: hidden; }
.video, .overlay { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.video { transform: scaleX(-1); }
.video.hidden { visibility: hidden; }
.msg { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 16px; text-align: center; }
button { font-size: 16px; padding: 10px 20px; border-radius: 6px; border: 0; background: #3b82f6; color: #fff; cursor: pointer; }
button:disabled { opacity: 0.6; cursor: wait; }
.error { color: #ff8080; margin: 0; max-width: 460px; }
.pane { position: absolute; top: 16px; right: 16px; width: 250px; }
@media (max-width: 960px) { .pane { position: static; margin-top: 12px; } }
</style>
