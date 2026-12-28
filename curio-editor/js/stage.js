// The picture in view: wheel, pinch or dragging with the right button zooms, dragging moves, as in Curio's viewer. The original can be compared behind a line, beside, or while a key is held.
import { geometry, WHOLE } from './settings.js'
import { icon } from './icons.js'

export const make = (tag, cls, parent, more) => {
  const it = Object.assign(document.createElement(tag), { className: cls, ...more })
  parent?.append(it)
  return it
}
const ARROWS = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 8-4 4 4 4"/><path d="m17 8 4 4-4 4"/><path d="M3 12h18"/></svg>'
// as in Curio's viewer: this much wheel or this many pixels of a right-button drag upwards doubles the size
const WHEEL_DOUBLING = 500
const DRAG_DOUBLING = 160
const MARGIN = 28

export class Stage {
  constructor(root) {
    this.root = root
    root.classList.add('empty')
    // one for each side
    this.backs = [0, 1].map(() => make('div', 'back', root, { hidden: true }))
    this.canvas = make('canvas', '', root)
    this.divider = make('div', 'divider', root, { hidden: true })
    make('span', '', this.divider, { innerHTML: ARROWS })
    this.over = make('div', '', root)
    this.note = make('div', 'note', root)
    make('div', 'nothing', root, { innerHTML: `${icon('photo', 40)}<span>Drag a picture here from Curio</span>` })
    this.mode = 'edited'
    this.at = 0.5
    this.fitted = true
    this.settings = null
    this.before = null
    /** While set, the whole frame is shown with the part to keep marked on it. */
    this.cropping = false
    this.holding = false
    this.clipping = false
    /** Settings shown in place of the picture's own for a moment, such as a preset under the pointer. */
    this.instead = null
    /** Which mask is shown in red, and whether what gets sharpened is shown. */
    this.only = null
    this.edges = false
    /** Called with a place in the source when a color is being picked. */
    this.pick = null
    /** What dragging in the picture does in place of moving it: `start(source, at)`, `move(source, at, by)` and `end()`, with `at` in the result and `by` in pixels of the screen since the start. `start` can refuse with false. */
    this.drag = null
    this.onDraw = () => {}
    new ResizeObserver(() => (this.fitted ? this.fit() : this.draw())).observe(root)
    root.addEventListener('wheel', (e) => {
      e.preventDefault()
      this.zoomAt(...this.#inPane(e), 2 ** (-e.deltaY / WHEEL_DOUBLING))
    }, { passive: false })
    root.addEventListener('dblclick', (e) => {
      if (this.pick || this.cropping) return
      if (this.fitted) this.zoomAt(...this.#inPane(e), 1 / this.scale / devicePixelRatio)
      else this.fit()
    })
    this.#pointers()
  }

  get split() {
    return this.mode === 'side' && !this.cropping
  }

  get room() {
    return { w: this.root.clientWidth / (this.split ? 2 : 1), h: this.root.clientHeight }
  }

  /** The settings the view is drawn with. */
  get shown() {
    return this.cropping ? { ...this.settings, vignette: 0, leak: 0, crop: { ...this.settings.crop, x: 0, y: 0, w: 1, h: 1 } } : this.settings
  }

  #inPane({ clientX, clientY }) {
    const box = this.root.getBoundingClientRect()
    const x = clientX - box.left
    return [this.split && x > this.room.w ? x - this.room.w : x, clientY - box.top]
  }

  /** The place in the result under the pointer, in its pixels. */
  placeAt(e) {
    const [x, y] = this.#inPane(e)
    return [(x - this.x) / this.scale, (y - this.y) / this.scale]
  }

  sourceAt(place) {
    return geometry(this.shown.crop, ...this.source).into(...place)
  }

  /** Where a place of the source is in the view, in the edited picture. */
  viewOf([x, y]) {
    const at = geometry(this.shown.crop, ...this.source).outOf(x, y)
    return [this.x + at[0] * this.scale + (this.split ? this.room.w : 0), this.y + at[1] * this.scale]
  }

  /** Shows other settings for a moment, or with nothing the picture's own again. */
  peek(settings) {
    if (this.instead === settings) return
    this.instead = settings
    this.draw()
  }

  #pointers() {
    const down = new Map()
    let zooming = null
    let pulling = false
    let dragging = null
    this.root.addEventListener('contextmenu', (e) => e.preventDefault())
    this.root.addEventListener('pointerdown', (e) => {
      if (!this.size) return
      if (e.button === 2 && !down.size) {
        this.root.setPointerCapture(e.pointerId)
        zooming = { id: e.pointerId, at: this.#inPane(e), y: e.clientY }
      }
      if (e.button || zooming) return
      const place = this.placeAt(e)
      const inside = place.every((v, i) => v >= 0 && v < this.size[i])
      if (this.pick) {
        if (inside) this.pick(this.sourceAt(place))
        return
      }
      if (this.drag && inside && !down.size && !this.divider.contains(e.target)) {
        if (this.drag.start(this.sourceAt(place), place) === false) return
        this.root.setPointerCapture(e.pointerId)
        dragging = { id: e.pointerId, x: e.clientX, y: e.clientY, tool: this.drag }
        return
      }
      this.root.setPointerCapture(e.pointerId)
      down.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY })
      pulling = this.divider.contains(e.target)
      this.root.classList.toggle('dragging', !pulling)
    })
    this.root.addEventListener('pointermove', (e) => {
      if (zooming?.id === e.pointerId) {
        this.zoomAt(...zooming.at, 2 ** ((zooming.y - e.clientY) / DRAG_DOUBLING))
        zooming.y = e.clientY
        return
      }
      if (dragging?.id === e.pointerId) {
        const place = this.placeAt(e)
        dragging.tool.move(this.sourceAt(place), place, [e.clientX - dragging.x, e.clientY - dragging.y], e)
        return
      }
      const was = down.get(e.pointerId)
      if (!was) return
      const other = [...down].find(([id]) => id !== e.pointerId)?.[1]
      const away = (p) => Math.hypot(p.clientX - other.clientX, p.clientY - other.clientY)
      if (pulling) {
        const box = this.root.getBoundingClientRect()
        this.at = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width))
      } else if (other) {
        // the middle between the fingers moves half as far as one of them
        this.x += (e.clientX - was.clientX) / 2
        this.y += (e.clientY - was.clientY) / 2
        this.zoomAt(...this.#inPane({ clientX: (e.clientX + other.clientX) / 2, clientY: (e.clientY + other.clientY) / 2 }), away(e) / Math.max(1, away(was)))
      } else {
        this.fitted = false
        this.x += e.clientX - was.clientX
        this.y += e.clientY - was.clientY
      }
      down.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY })
      this.draw()
    })
    const up = (e) => {
      down.delete(e.pointerId)
      if (zooming?.id === e.pointerId) zooming = null
      if (dragging?.id === e.pointerId) {
        dragging.tool.end()
        dragging = null
      }
      this.root.classList.remove('dragging')
    }
    this.root.addEventListener('pointerup', up)
    this.root.addEventListener('pointercancel', up)
  }

  /** Shows a picture the engine has loaded. */
  open(engine, { alpha }) {
    this.engine = engine
    this.source = [engine.picture.width, engine.picture.height]
    this.alpha = alpha
    this.root.classList.remove('empty')
    this.fitted = true
  }

  close() {
    this.size = null
    this.root.classList.add('empty')
  }

  /** `before` are the settings of the original, with the same crop. */
  set(settings, before) {
    this.settings = settings
    this.before = before
    this.#sized()
  }

  #sized() {
    const size = geometry(this.shown.crop, ...this.source).size
    const other = !this.size || size.some((v, i) => v !== this.size[i])
    this.size = size
    if (other && this.fitted) this.fit()
    else this.draw()
  }

  setMode(mode) {
    this.mode = mode
    if (this.size) this.fitted ? this.fit() : this.draw()
  }

  setCropping(on) {
    if (this.cropping === on) return
    this.cropping = on
    this.fitted = true
    if (this.settings) {
      this.size = null
      this.#sized()
    }
  }

  say(text) {
    this.note.replaceChildren()
    if (text) make('span', '', this.note, { textContent: text })
  }

  fit() {
    if (!this.size) return
    const { w, h } = this.room
    const margin = this.cropping ? 2 * MARGIN : 0
    this.fitted = true
    this.scale = Math.min((w - margin) / this.size[0], (h - margin) / this.size[1], 1 / devicePixelRatio)
    this.x = (w - this.size[0] * this.scale) / 2
    this.y = (h - this.size[1] * this.scale) / 2
    this.draw()
  }

  /** Each pixel of the picture on one of the screen's. */
  full() {
    this.zoomAt(this.room.w / 2, this.room.h / 2, 1 / this.scale / devicePixelRatio)
  }

  zoomAt(x, y, by) {
    if (!this.size) return
    const scale = Math.min(16, Math.max(0.01, this.scale * by))
    this.x = x - ((x - this.x) * scale) / this.scale
    this.y = y - ((y - this.y) * scale) / this.scale
    this.scale = scale
    this.fitted = false
    this.draw()
  }

  /** Draws with the next frame, once however often it is asked. */
  draw() {
    this.waiting ??= requestAnimationFrame(() => {
      this.waiting = null
      this.drawNow()
    })
  }

  drawNow() {
    if (!this.size || !this.engine?.picture) return
    const dpr = devicePixelRatio
    const [cw, ch] = [this.root.clientWidth, this.root.clientHeight].map((n) => Math.max(1, Math.round(n * dpr)))
    if (this.canvas.width !== cw || this.canvas.height !== ch) Object.assign(this.canvas, { width: cw, height: ch })
    const place = { x: Math.round(this.x * dpr), y: Math.round(this.y * dpr), zoom: this.scale * dpr }
    const edited = { settings: this.instead ?? this.shown, ...place, clipping: this.clipping, edges: this.edges, only: this.instead ? null : this.only }
    const before = { settings: this.before, ...place }
    const sliding = this.mode === 'slider' && !this.cropping && !this.holding
    this.divider.hidden = !sliding
    if (this.holding && !this.cropping) this.engine.show(this.split ? [{ ...before, box: [0, 0, cw >> 1, ch] }, { ...before, x: place.x + (cw >> 1), box: [cw >> 1, 0, cw - (cw >> 1), ch] }] : [{ ...before, box: [0, 0, cw, ch] }])
    else if (sliding) {
      const cut = Math.round(this.at * cw)
      this.divider.style.left = `${this.at * 100}%`
      this.engine.show([{ ...before, box: [0, 0, cut, ch] }, { ...edited, box: [cut, 0, cw - cut, ch] }])
    } else if (this.split) {
      const half = cw >> 1
      this.engine.show([{ ...before, box: [0, 0, half, ch] }, { ...edited, x: place.x + half, box: [half, 0, cw - half, ch] }])
    } else this.engine.show([{ ...edited, box: [0, 0, cw, ch] }])
    const [width, height] = this.size.map((n) => n * this.scale)
    this.backs.forEach((back, i) => {
      back.hidden = !this.alpha || (!!i && !this.split)
      // each ends where the other side begins
      Object.assign(back.style, { left: `${this.x + i * this.room.w}px`, top: `${this.y}px`, width: `${width}px`, height: `${height}px`, clipPath: this.split ? `inset(0 ${Math.max(0, this.x + width - this.room.w)}px 0 ${Math.max(0, -this.x)}px)` : '' })
    })
    this.onDraw()
  }
}

export const RATIOS = [['free', 'Free'], ['original', 'Original'], ['1:1', '1:1'], ['5:4', '5:4'], ['4:3', '4:3'], ['3:2', '3:2'], ['16:9', '16:9'], ['2:1', '2:1'], ['21:9', '21:9']]
const lines = (places) => places.map((p) => `M${p} 0V100M0 ${p}H100`).join('')
/** Lines drawn over the part to keep. */
export const GUIDES = [['none', 'None', ''], ['thirds', 'Thirds', lines([100 / 3, 200 / 3])], ['golden', 'Golden ratio', lines([38.2, 61.8])], ['grid', 'Grid', lines([12.5, 25, 37.5, 50, 62.5, 75, 87.5])], ['diagonals', 'Diagonals', 'M0 0L100 100M100 0L0 100'], ['center', 'Center', lines([50])]]

/** Marks the part to keep on the picture. `change(crop, done)` hears each move, with `done` at its end. */
export class Cropper {
  constructor(stage, change) {
    this.stage = stage
    this.box = make('div', 'cropper', stage.over, { hidden: true })
    this.box.innerHTML = '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path/></svg>'
    this.guide = this.box.querySelector('path')
    for (const y of [-1, 0, 1]) for (const x of [-1, 0, 1]) if (x || y) {
      const grip = make('i', '', this.box)
      Object.assign(grip.dataset, { x, y })
    }
    let from = null
    this.box.addEventListener('pointerdown', (e) => {
      if (e.button) return
      e.stopPropagation()
      this.box.setPointerCapture(e.pointerId)
      const grip = e.target.closest('i')
      from = { x: e.clientX, y: e.clientY, crop: { ...stage.settings.crop }, gx: Number(grip?.dataset.x ?? 0), gy: Number(grip?.dataset.y ?? 0), move: !grip }
    })
    this.box.addEventListener('pointermove', (e) => {
      if (!from) return
      const { size, scale } = stage
      change(this.#moved(from, (e.clientX - from.x) / scale / size[0], (e.clientY - from.y) / scale / size[1]), false)
    })
    const up = () => {
      if (!from) return
      from = null
      change({ ...stage.settings.crop }, true)
    }
    this.box.addEventListener('pointerup', up)
    this.box.addEventListener('pointercancel', up)
  }

  #moved({ crop, gx, gy, move }, dx, dy) {
    const { size, source } = this.stage
    const inside = (c) => fitsInside(c, ...source)
    let next = { ...crop }
    if (move) {
      // along one side at a time, so it slides along an edge
      for (const [k, d] of [['x', dx], ['y', dy]]) next = nearest(next, { ...next, [k]: crop[k] + d }, inside)
      return next
    }
    const wanted = ratioOf(crop, ...source)
    let [w, h] = [Math.max(0.02, crop.w + gx * dx), Math.max(0.02, crop.h + gy * dy)]
    if (wanted) {
      const part = (wanted * size[1]) / size[0]
      if (!gx) w = h * part
      else if (!gy) h = w / part
      else if (w / part > h) h = w / part
      else w = h * part
    }
    const x = gx < 0 ? crop.x + crop.w - w : gx > 0 ? crop.x : crop.x + (crop.w - w) / 2
    const y = gy < 0 ? crop.y + crop.h - h : gy > 0 ? crop.y : crop.y + (crop.h - h) / 2
    return nearest(crop, { ...crop, x, y, w, h }, inside)
  }

  draw() {
    const { stage } = this
    this.box.hidden = !stage.cropping || !stage.size
    if (this.box.hidden) return
    const { x, y, w, h } = stage.settings.crop
    const [pw, ph] = stage.size.map((n) => n * stage.scale)
    Object.assign(this.box.style, { left: `${stage.x + x * pw}px`, top: `${stage.y + y * ph}px`, width: `${w * pw}px`, height: `${h * ph}px` })
  }
}

/** As far from `a` towards `b` as `ok` allows. */
export function nearest(a, b, ok) {
  if (ok(b)) return b
  if (!ok(a)) return a
  let [lo, hi] = [0, 1]
  const between = (t) => ({ ...b, ...Object.fromEntries(['x', 'y', 'w', 'h'].map((k) => [k, a[k] + (b[k] - a[k]) * t])) })
  for (let i = 0; i < 14; i++) {
    const t = (lo + hi) / 2
    if (ok(between(t))) lo = t
    else hi = t
  }
  return between(lo)
}

/** Whether every corner of a crop lies in the frame and in the picture, which leaves the corners of the frame empty when it is turned a little. */
export function fitsInside(crop, w, h) {
  const { into, frame } = geometry({ ...crop, x: 0, y: 0, w: 1, h: 1 }, w, h)
  const slack = 0.5
  return [[0, 0], [1, 0], [0, 1], [1, 1]].every(([i, j]) => {
    const [px, py] = [(crop.x + i * crop.w) * frame[0], (crop.y + j * crop.h) * frame[1]]
    if (px < -slack || py < -slack || px > frame[0] + slack || py > frame[1] + slack) return false
    const [u, v] = into(px, py)
    return u >= -slack && v >= -slack && u <= w + slack && v <= h + slack
  })
}

/** Width to height of the crop's fixed ratio in pixels, or nothing when it is free. */
export function ratioOf({ ratio, turns }, w, h) {
  if (ratio === 'free') return null
  if (ratio === 'original') return turns % 2 ? h / w : w / h
  const [a, b] = ratio.split(':').map(Number)
  return a / b
}

/** The largest crop of the wanted ratio around the middle of `crop` that lies in the picture. */
export function largest(crop, w, h) {
  const [fw, fh] = crop.turns % 2 ? [h, w] : [w, h]
  const ratio = ratioOf(crop, w, h) ?? (crop.w * fw) / (crop.h * fh)
  const [cx, cy] = [crop.x + crop.w / 2, crop.y + crop.h / 2]
  const full = ratio > fw / fh ? { w: 1, h: fw / ratio / fh } : { w: (fh * ratio) / fw, h: 1 }
  const at = (t, x, y) => ({ ...crop, x: x - (full.w * t) / 2, y: y - (full.h * t) / 2, w: full.w * t, h: full.h * t })
  let best = null
  for (const [x, y] of [[cx, cy], [0.5, 0.5]]) {
    let [lo, hi] = [0, 1.5]
    for (let i = 0; i < 20; i++) {
      const t = (lo + hi) / 2
      if (fitsInside(at(t, x, y), w, h)) lo = t
      else hi = t
    }
    const found = at(Math.min(lo, 1), x, y)
    // the middle of the picture only when the crop's own leaves much less
    if (!best || found.w > best.w * 1.35) best = found
  }
  for (const k of ['x', 'y', 'w', 'h']) best[k] = Math.min(1, Math.max(0, Math.abs(best[k] - Math.round(best[k])) < 1e-4 ? Math.round(best[k]) : best[k]))
  return best
}
export { WHOLE }
