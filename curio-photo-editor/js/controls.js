// The controls of the right panel. Each has `show()`, which reads the settings again.
import { css, flat, linear, shown, toLab } from './color.js'
import { table } from './curve.js'
import { heights, look as paint, outline } from './histogram.js'
import { icon } from './icons.js'
import { make } from './stage.js'

const digits = (step) => (String(step).split('.')[1] || '').length
/** A middle click, as it clears a filter in Curio. Its press would start scrolling. */
const middle = (el, reset) => {
  el.addEventListener('mousedown', (e) => e.button === 1 && e.preventDefault())
  el.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return
    e.preventDefault()
    reset(e)
  })
}

/** A slider with its name and a number that can be typed. `change(value, done)` hears each step, with `done` at the end of a drag. */
export function slider(parent, { name, min, max, step, start = 0, track }, read, change) {
  const row = make('div', 'slider', parent)
  const label = make('span', 'label', row, { textContent: name })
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
  middle(row, () => {
    number.blur()
    change(start, true)
    show()
  })
  return { row, label, range, show }
}

/** A slider with what refines it under it, folded away until the slider is used or its arrow is clicked. `fill(box)` adds what is folded and answers the controls. */
export function family(parent, main, read, change, fill) {
  const box = make('div', 'family', parent)
  const it = slider(box, main, read, change)
  const arrow = make('button', 'icon-btn mini', null, { type: 'button', innerHTML: icon('more', 14), ariaLabel: `More for ${main.name}` })
  it.label.before(arrow)
  it.row.classList.add('folds')
  const inside = make('div', 'extras', box)
  const parts = fill(inside)
  let wanted = null
  let used = null
  const show = () => {
    const now = read() !== (main.start ?? 0)
    // using it opens it and resetting it folds it, whatever was chosen before
    if (used !== null && now !== used) wanted = null
    used = now
    const open = wanted ?? now
    inside.hidden = !open
    arrow.setAttribute('aria-expanded', open)
    it.show()
    if (open) for (const p of parts) p.show()
  }
  arrow.addEventListener('click', () => {
    wanted = inside.hidden
    show()
  })
  return { ...it, show }
}

/** One of several, each a button. */
export function segments(parent, list, read, choose) {
  const seg = make('div', 'seg wide', parent, { role: 'group' })
  const all = list.map(([k, name]) => {
    const b = make('button', 'seg-btn', seg, { type: 'button', textContent: name })
    b.addEventListener('click', () => choose(k))
    return [k, b]
  })
  return { el: seg, show: () => all.forEach(([k, b]) => {
    b.classList.toggle('active', k === read())
    b.setAttribute('aria-pressed', k === read())
  }) }
}

/** A list to choose from, with its name above. */
export function choice(parent, name, list, read, choose) {
  const el = make('label', 'setting', parent)
  if (name) make('span', '', el, { textContent: name })
  const select = make('select', 'select', el)
  for (const [k, text] of list) select.add(new Option(text, k))
  select.addEventListener('change', () => choose(select.value))
  return { el, select, show: () => (select.value = read()) }
}

export function check(parent, name, read, choose) {
  const row = make('label', 'tool-check', parent)
  const box = make('input', '', row, { type: 'checkbox' })
  make('span', '', row, { textContent: name })
  box.addEventListener('change', () => choose(box.checked))
  return { el: row, box, show: () => (box.checked = read()) }
}

const NEAR = 0.035
const BYTE = 255
/** A curve with points: a click adds one, dragging moves it, a middle click, Delete or dragging it far out removes it. `look()` answers `{ points, color, others, histogram }`. */
export function curve(parent, look, change) {
  const box = make('div', 'curve', parent, { tabIndex: 0, ariaLabel: 'Curve' })
  const canvas = make('canvas', '', box)
  const row = make('div', 'point-row', parent)
  const [input, output] = ['Input', 'Output'].map((name, i) => {
    const el = make('label', '', row)
    make('span', '', el, { textContent: name })
    const number = make('input', '', el, { type: 'number', min: 0, max: BYTE, step: 1 })
    number.addEventListener('change', () => {
      const v = Number(number.value) / BYTE
      if (number.value !== '' && Number.isFinite(v) && list[chosen]) moveTo(chosen, i ? list[chosen][0] : v, i ? v : list[chosen][1], true)
      number.blur()
    })
    number.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') number.blur()
      if (!e.ctrlKey && !e.metaKey) e.stopPropagation()
    })
    return number
  })
  const away = make('button', 'icon-btn', row, { type: 'button', innerHTML: icon('remove'), title: 'Remove point', ariaLabel: 'Remove point' })
  away.addEventListener('click', () => remove(chosen))
  let held = -1
  let chosen = -1
  let list = []
  const at = (e) => {
    const r = box.getBoundingClientRect()
    return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height]
  }
  const inner = (i) => i > 0 && i < list.length - 1
  function moveTo(i, x, y, done) {
    const [low, high] = [i ? list[i - 1][0] + 0.01 : 0, i < list.length - 1 ? list[i + 1][0] - 0.01 : 1]
    list[i] = [Math.min(high, Math.max(low, x)), Math.min(1, Math.max(0, y))]
    change(list, done)
    show()
  }
  function remove(i) {
    if (!inner(i)) return
    list.splice(i, 1)
    chosen = -1
    change(list, true)
    show()
  }
  function add([x, y]) {
    if (list.length >= 16 || list.some((q) => Math.abs(q[0] - x) <= 0.02)) return -1
    const next = list.findIndex((q) => q[0] > x)
    const i = next < 0 ? list.length : next
    list.splice(i, 0, [x, y])
    return i
  }
  const show = () => {
    const { points, color, others, histogram } = look()
    if (held < 0) list = points.map((p) => p.slice())
    if (chosen >= list.length) chosen = -1
    row.classList.toggle('none', chosen < 0)
    for (const [i, number] of [input, output].entries()) {
      number.disabled = chosen < 0
      if (document.activeElement !== number) number.value = chosen < 0 ? '' : Math.round(list[chosen][i] * BYTE)
    }
    away.disabled = !inner(chosen)
    const side = Math.round(box.clientWidth * devicePixelRatio)
    if (!side) return
    Object.assign(canvas, { width: side, height: side })
    const ctx = canvas.getContext('2d')
    const style = getComputedStyle(box)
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
    ctx.strokeStyle = style.getPropertyValue('--border-strong')
    ctx.lineWidth = 1
    ctx.beginPath()
    for (const t of [0.25, 0.5, 0.75]) {
      const p = Math.round(t * side) + 0.5
      ctx.moveTo(p, 0); ctx.lineTo(p, side)
      ctx.moveTo(0, p); ctx.lineTo(side, p)
    }
    ctx.moveTo(0, side); ctx.lineTo(side, 0)
    ctx.stroke()
    const line = (points, stroke, width) => {
      const f = table(points)
      ctx.strokeStyle = stroke
      ctx.lineWidth = width * devicePixelRatio
      ctx.beginPath()
      for (let x = 0; x <= side; x += 2) ctx.lineTo(x, (1 - f(x / side)) * side)
      ctx.stroke()
    }
    ctx.globalAlpha = 0.4
    for (const o of others) line(o.points, o.color, 1)
    ctx.globalAlpha = 1
    const main = color || style.getPropertyValue('--text')
    line(list, main, 1.6)
    for (const [i, [x, y]] of list.entries()) {
      ctx.beginPath()
      ctx.arc(x * side, (1 - y) * side, (i === chosen ? 5 : 4) * devicePixelRatio, 0, 7)
      ctx.fillStyle = i === chosen ? style.getPropertyValue('--surface-2') : main
      ctx.fill()
      ctx.lineWidth = 2 * devicePixelRatio
      if (i === chosen) ctx.stroke()
    }
  }
  const nearest = ([x, y]) => list.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < NEAR)
  const outside = (y) => inner(held) && (y < -0.12 || y > 1.12)
  box.addEventListener('pointerdown', (e) => {
    if (e.button) return
    const p = at(e)
    held = nearest(p)
    if (held < 0) held = add(p)
    chosen = held
    box.setPointerCapture(e.pointerId)
    change(list, false)
    show()
  })
  box.addEventListener('pointermove', (e) => {
    if (held < 0) return
    const [x, y] = at(e)
    moveTo(held, x, y, false)
    if (outside(y)) change(list.filter((_, i) => i !== held), false)
  })
  const up = (e) => {
    if (held < 0) return
    if (outside(at(e)[1])) {
      list.splice(held, 1)
      chosen = -1
    }
    held = -1
    change(list, true)
    show()
  }
  box.addEventListener('pointerup', up)
  box.addEventListener('pointercancel', up)
  middle(box, (e) => remove(nearest(at(e))))
  box.addEventListener('keydown', (e) => {
    if (chosen < 0 || e.ctrlKey || e.metaKey) return
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]
    if (by) moveTo(chosen, list[chosen][0] + by[0] / BYTE, list[chosen][1] + by[1] / BYTE, true)
    else if (e.key === 'Delete' || e.key === 'Backspace') remove(chosen)
    else return
    e.preventDefault()
    e.stopPropagation()
  })
  new ResizeObserver(show).observe(box)
  window.addEventListener('curio-theme', show)
  /** Bends the curve at `x` by `up`, from where it was when this began. For dragging in the picture. */
  let from = null
  const pull = (x, up, done) => {
    from ??= look().points.map((p) => p.slice())
    list = from.map((p) => p.slice())
    chosen = list.findIndex((p) => Math.abs(p[0] - x) < 0.04)
    if (chosen < 0) chosen = add([x, table(from)(x)])
    if (chosen >= 0) moveTo(chosen, list[chosen][0], list[chosen][1] + up, done)
    if (done) from = null
  }
  return { show, pull, forget: () => (chosen = -1) }
}

/** The hue a direction on the wheel stands for in OKLCH. As in `wheelOf` in settings.js. */
const HUE_TURN = 25
/** A color wheel: further out is stronger. `read()` answers `[hue, strength]`. */
export function wheel(parent, name, read, change) {
  const box = make('div', 'wheel', parent, { tabIndex: 0, ariaLabel: name })
  box.setAttribute('role', 'application')
  const canvas = make('canvas', '', box)
  const arm = make('b', '', box)
  const dot = make('i', '', box)
  const paintWheel = () => {
    const side = Math.round(box.clientWidth * devicePixelRatio)
    if (!side) return
    Object.assign(canvas, { width: side, height: side })
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = getComputedStyle(box).backgroundColor
    ctx.fillRect(0, 0, 1, 1)
    const middle = toLab(linear([...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)))
    const rim = middle[0] < 0.5 ? 0.7 : 0.72
    const image = ctx.createImageData(side, side)
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const [u, v] = [(x + 0.5) / side - 0.5, 0.5 - (y + 0.5) / side]
      const t = Math.min(1, Math.hypot(u, v) * 2) ** 1.25
      const edge = flat([rim, 0.155, (Math.atan2(v, u) * 180) / Math.PI + HUE_TURN])
      image.data.set([...shown(middle.map((m, i) => m + (edge[i] - m) * t)), 255], (y * side + x) * 4)
    }
    ctx.putImageData(image, 0, 0)
  }
  let held = null
  const show = () => {
    const [hue, strength] = read()
    const a = (hue * Math.PI) / 180
    dot.style.left = `${50 + Math.cos(a) * strength * 0.5}%`
    dot.style.top = `${50 - Math.sin(a) * strength * 0.5}%`
    dot.style.background = strength ? css([0.7, 0.03 + 0.0013 * strength, hue + HUE_TURN]) : ''
    arm.style.width = `${strength / 2}%`
    arm.style.transform = `rotate(${-hue}deg)`
  }
  const set = (hue, strength, done) => {
    change([Math.round(hue + 360) % 360, Math.round(Math.min(100, Math.max(0, strength)))], done)
    show()
  }
  const move = (e, done) => {
    const r = box.getBoundingClientRect()
    const [x, y] = [(e.clientX - r.left) / r.width - 0.5, 0.5 - (e.clientY - r.top) / r.height]
    const [hue, strength] = [(Math.atan2(y, x) * 180) / Math.PI, Math.hypot(x, y) * 200]
    set(e.shiftKey && held[1] ? held[0] : hue, (e.ctrlKey || e.metaKey) && held[1] ? held[1] : strength, done)
  }
  box.addEventListener('pointerdown', (e) => {
    if (e.button) return
    held = read().slice()
    box.setPointerCapture(e.pointerId)
    move(e, false)
  })
  box.addEventListener('pointermove', (e) => held && move(e, false))
  const up = (e) => {
    if (!held) return
    move(e, true)
    held = null
  }
  box.addEventListener('pointerup', up)
  box.addEventListener('pointercancel', up)
  middle(box, () => set(0, 0, true))
  box.addEventListener('keydown', (e) => {
    const by = { ArrowLeft: [5, 0], ArrowRight: [-5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key]
    if (!by || e.ctrlKey || e.metaKey) return
    const [hue, strength] = read()
    set(hue + by[0], strength + by[1], true)
    e.preventDefault()
    e.stopPropagation()
  })
  new ResizeObserver(paintWheel).observe(box)
  window.addEventListener('curio-theme', paintWheel)
  return { show }
}
