// Disegno su canvas: sagome colorate, rettangoli e testo. Coordinate specchiate come il video.

// Colore diverso per ID (angolo di tinta a passi "aurei")
export function colorFor(id) {
  const hue = (id * 137.5) % 360
  return { h: hue, rgb: hslToRgb(hue / 360, 0.85, 0.55), css: `hsl(${hue} 85% 55%)` }
}

function hslToRgb(h, s, l) {
  const f = (n) => {
    const k = (n + h * 12) % 12
    const a = s * Math.min(l, 1 - l)
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [f(0), f(8), f(4)]
}

// Canvas fuori schermo con la dimensione della maschera, riusato per ogni persona
const off = document.createElement('canvas')
const offCtx = off.getContext('2d')

export function drawSilhouettes(ctx, list, params) {
  const W = ctx.canvas.width
  const H = ctx.canvas.height
  ctx.clearRect(0, 0, W, H)

  for (const s of list) {
    if (!s.mask) continue // persona coperta da tempo: resta solo il rettangolo tratteggiato
    const { width, height, data } = s.mask
    if (off.width !== width || off.height !== height) {
      off.width = width
      off.height = height
    }
    const alpha = Math.round(params.opacity * 255 * (s.waiting ? s.fade * 0.6 : 1)) // coperta = sbiadita
    const img = offCtx.createImageData(width, height)
    const [r, g, b] = colorFor(s.id).rgb
    const px = img.data
    for (let i = 0; i < data.length; i++) {
      if (data[i]) {
        const j = i * 4
        px[j] = r; px[j + 1] = g; px[j + 2] = b; px[j + 3] = alpha
      }
    }
    offCtx.putImageData(img, 0, 0)
    // La maschera non è specchiata: la ribaltiamo qui per farla combaciare col video
    ctx.save()
    ctx.translate(W, 0)
    ctx.scale(-1, 1)
    ctx.drawImage(off, 0, 0, W, H)
    ctx.restore()
  }

  ctx.font = '12px ui-monospace, monospace'
  ctx.textBaseline = 'top'
  for (const s of list) {
    const col = colorFor(s.id).css
    const bx = s.bbox.x * W, by = s.bbox.y * H
    if (params.showBoxes || s.waiting) {
      ctx.strokeStyle = col
      ctx.lineWidth = 2
      ctx.setLineDash(s.waiting ? [6, 5] : []) // tratteggiato = persona coperta, posizione prevista
      ctx.strokeRect(bx, by, s.bbox.w * W, s.bbox.h * H)
      ctx.setLineDash([])
    }
    const cx = s.centroid.x * W, cy = s.centroid.y * H
    ctx.fillStyle = col
    ctx.beginPath()
    ctx.arc(cx, cy, 4, 0, Math.PI * 2)
    ctx.fill()
    const label = s.waiting
      ? `ID ${s.id}  coperto (${s.missing})`
      : `ID ${s.id}  centro ${cx.toFixed(0)},${cy.toFixed(0)}  box ${(s.bbox.w * W).toFixed(0)}x${(s.bbox.h * H).toFixed(0)}`
    const tw = ctx.measureText(label).width
    ctx.fillStyle = 'rgba(0,0,0,0.6)'
    ctx.fillRect(bx, by - 18 < 0 ? by : by - 18, tw + 8, 16)
    ctx.fillStyle = col
    ctx.fillText(label, bx + 4, by - 18 < 0 ? by + 2 : by - 16)
  }
}
