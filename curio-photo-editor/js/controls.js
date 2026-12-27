// The controls of the right panel. Each has `show()`, which reads the settings again.
import { table } from './curve.js'
import { heights, look as paint, outline } from './histogram.js'
import { make } from './stage.js'

const digits = (step) => (String(step).split('.')[1] || '').length
const dbl = (el, reset) => el.addEventListener('dblclick', (e) => {
  e.preventDefault()
  reset()
})

/** A slider with its name and a number that can be typed. `change(value, done)` hears each step, with `done` at the end of a drag. */
export function slider(parent, { name, min, max, step, start = 0, track }, read, change) {
  const row = make('div', 'slider', parent)
  const label = make('span', 'label', row, { textContent: name, title: 'Double-click to reset' })
  const number = make('input', '', row, { type: 'number', min, max, step, ariaLabel: `${name}, number` })
  const range = make('input', '', row, { type: 'range', min, max, step, ariaLabel: name })
  if (track) range.style.setProperty('--track', track)
  const part = (v) => `${((v - min) / (max - min)) * 100}%`
  const show = () => {
    const v = read()
    range.value = v
    if (document.activeElement !== number) number.value = Number(v).toFixed(digits(step))
    range.style.setProperty('--from', part(Math.min(v, start)))
    range.style.setProperty('--to', part(Math.max(v, start)))
  }
  range.addEventListener('input', () => {
    change(Number(range.value), false)
    show()
  })
  range.addEventListener('change', () => change(Number(range.value), true))
  number.addEventListener('change', () => {
    const v = Number(number.value)
    if (number.value !== '' && Number.isFinite(v)) change(Math.min(max, Math.max(min, v)), true)
    number.blur()
    show()
  })
  number.addEventListener('keydown', (e) => {
    // what was typed is saved too
    const saves = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's'
    if (saves || e.key === 'Enter') number.blur()
    if (!saves) e.stopPropagation()
  })
  const reset = () => {
    change(start, true)
    show()
  }
  dbl(label, reset)
  dbl(range, reset)
  return { show }
}

const NEAR = 0.035
/** A curve with points: a click adds one, dragging moves it, a double click or dragging it far out removes it. `look()` answers `{ points, color, histogram }`. */
export function curve(parent, look, change) {
  const box = make('div', 'curve', parent, { tabIndex: 0, ariaLabel: 'Curve' })
  const canvas = make('canvas', '', box)
  let held = -1
  let list = []
  const at = (e) => {
    const r = box.getBoundingClientRect()
    return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height]
  }
  const show = () => {
    const { points, color, histogram } = look()
    if (held < 0) list = points.map((p) => p.slice())
    const side = Math.round(box.clientWidth * devicePixelRatio)
    if (!side) return
    Object.assign(canvas, { width: side, height: side })
    const ctx = canvas.getContext('2d')
    const css = getComputedStyle(box)
    if (histogram) {
      const [colors, high] = [paint(box), heights(histogram)]
      ctx.save()
      ctx.globalAlpha = 0.45
      ctx.globalCompositeOperation = colors.blend
      for (const k of ['red', 'green', 'blue']) {
        ctx.fillStyle = colors[k]
        ctx.fill(new Path2D(outline(high[k], side, side, 0.94)))
      }
      ctx.restore()
    }
    ctx.strokeStyle = css.getPropertyValue('--border')
    ctx.lineWidth = 1
    ctx.beginPath()
    for (const t of [0.25, 0.5, 0.75]) {
      const p = Math.round(t * side) + 0.5
      ctx.moveTo(p, 0); ctx.lineTo(p, side)
      ctx.moveTo(0, p); ctx.lineTo(side, p)
    }
    ctx.moveTo(0, side); ctx.lineTo(side, 0)
    ctx.stroke()
    const f = table(list)
    ctx.strokeStyle = ctx.fillStyle = color || css.getPropertyValue('--text')
    ctx.lineWidth = 1.6 * devicePixelRatio
    ctx.beginPath()
    for (let x = 0; x <= side; x += 2) ctx.lineTo(x, (1 - f(x / side)) * side)
    ctx.stroke()
    for (const [x, y] of list) {
      ctx.beginPath()
      ctx.arc(x * side, (1 - y) * side, 4 * devicePixelRatio, 0, 7)
      ctx.fill()
    }
  }
  const nearest = ([x, y]) => list.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < NEAR)
  box.addEventListener('pointerdown', (e) => {
    if (e.button) return
    const p = at(e)
    held = nearest(p)
    if (held < 0 && list.length < 16 && list.every((q) => Math.abs(q[0] - p[0]) > 0.02)) {
      held = list.findIndex((q) => q[0] > p[0])
      if (held < 0) held = list.length
      list.splice(held, 0, p)
    }
    box.setPointerCapture(e.pointerId)
    change(list, false)
    show()
  })
  box.addEventListener('pointermove', (e) => {
    if (held < 0) return
    const [x, y] = at(e)
    const [low, high] = [held ? list[held - 1][0] + 0.01 : 0, held < list.length - 1 ? list[held + 1][0] - 0.01 : 1]
    const out = held > 0 && held < list.length - 1 && (y < -0.12 || y > 1.12)
    list[held] = [Math.min(high, Math.max(low, x)), Math.min(1, Math.max(0, y))]
    change(out ? list.filter((_, i) => i !== held) : list, false)
    show()
  })
  const up = (e) => {
    if (held < 0) return
    const y = at(e)[1]
    if (held > 0 && held < list.length - 1 && (y < -0.12 || y > 1.12)) list.splice(held, 1)
    held = -1
    change(list, true)
    show()
  }
  box.addEventListener('pointerup', up)
  box.addEventListener('pointercancel', up)
  dbl(box, () => {
    const [x, y] = [box.lastX, box.lastY]
    const i = nearest([x, y])
    if (i > 0 && i < list.length - 1) list.splice(i, 1)
    change(list, true)
    show()
  })
  box.addEventListener('pointermove', (e) => ([box.lastX, box.lastY] = at(e)))
  new ResizeObserver(show).observe(box)
  window.addEventListener('curio-theme', show)
  return { show }
}

/** A color wheel: further out is stronger. `read()` answers `[hue, strength]`. */
export function wheel(parent, name, read, change) {
  const box = make('div', 'wheel', parent, { ariaLabel: name, title: 'Double-click to reset' })
  const dot = make('i', '', box)
  let held = false
  const show = () => {
    const [hue, strength] = read()
    const a = (hue * Math.PI) / 180
    dot.style.left = `${50 + Math.cos(a) * strength * 0.5}%`
    dot.style.top = `${50 - Math.sin(a) * strength * 0.5}%`
  }
  const move = (e, done) => {
    const r = box.getBoundingClientRect()
    const [x, y] = [(e.clientX - r.left) / r.width - 0.5, 0.5 - (e.clientY - r.top) / r.height]
    change([Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360), Math.round(Math.min(1, Math.hypot(x, y) * 2) * 100)], done)
    show()
  }
  box.addEventListener('pointerdown', (e) => {
    if (e.button) return
    held = true
    box.setPointerCapture(e.pointerId)
    move(e, false)
  })
  box.addEventListener('pointermove', (e) => held && move(e, false))
  const up = (e) => {
    if (!held) return
    held = false
    move(e, true)
  }
  box.addEventListener('pointerup', up)
  box.addEventListener('pointercancel', up)
  dbl(box, () => {
    change([0, 0], true)
    show()
  })
  return { show }
}
