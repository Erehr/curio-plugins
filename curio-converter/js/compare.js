// The original and the converted picture: the converted one alone, side by side, with a line to pull between them, or what differs. Wheel, pinch or dragging with the right button zooms, dragging moves, both pictures together.

const make = (tag, cls, parent) => parent.appendChild(Object.assign(document.createElement(tag), { className: cls }))
const ARROWS = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 8-4 4 4 4"/><path d="m17 8 4 4-4 4"/><path d="M3 12h18"/></svg>'
const CHECK_SIDE = 256
// as in Curio's viewer: this much wheel or this many pixels of a right-button drag upwards doubles the size
const WHEEL_DOUBLING = 500
const DRAG_DOUBLING = 160

/** Whether a loaded picture is noticeably see-through. A few softened pixels at an edge don't count. */
function isSeeThrough(img) {
  const scale = Math.min(1, CHECK_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(img.naturalWidth * scale)), Math.max(1, Math.round(img.naturalHeight * scale)))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  try {
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    let n = 0
    for (let i = 3; i < data.length; i += 4) if (data[i] < 250) n++
    return n > data.length / 4 / 1000
  } catch {
    return false
  }
}

export class Compare {
  constructor(root) {
    this.stage = make('div', 'stage single', root)
    const both = make('div', 'both', this.stage)
    const [before, after] = ['before', 'after'].map((cls) => {
      const pane = make('div', `pane ${cls}`, both)
      const back = make('div', 'back', pane)
      const img = make('img', '', pane)
      img.alt = ''
      return { pane, back, img }
    })
    Object.assign(this, { before, after })
    // on another device the page has no origin, and may only look into pictures asked for like this
    before.img.crossOrigin = 'anonymous'
    this.canvas = make('canvas', '', after.pane)
    this.bar = make('div', 'bar', this.stage)
    make('span', '', this.bar).innerHTML = ARROWS
    this.note = make('div', 'note', this.stage)
    this.mode = 'slider'
    this.at = 0.5
    this.size = null
    this.fitted = true
    this.shown = 0
    /** How many pixels of the second picture come to one of the first, across. */
    this.factor = 1
    /** Draws the second picture instead of an image: `(context, { x, y, scale })`, in the screen's pixels. */
    this.paint = null
    /** Called after the picture was moved or zoomed. */
    this.onDraw = () => {}
    new ResizeObserver(() => (this.fitted ? this.fit() : this.draw())).observe(this.stage)
    this.stage.addEventListener('wheel', (e) => {
      e.preventDefault()
      this.zoomAt(...this.#inPane(e), 2 ** (-e.deltaY / WHEEL_DOUBLING))
    }, { passive: false })
    this.stage.addEventListener('dblclick', (e) => (this.fitted ? this.zoomAt(...this.#inPane(e), this.factor / this.scale / devicePixelRatio) : this.fit()))
    this.#pointers()
  }

  get split() {
    return this.mode === 'side' && !this.stage.classList.contains('single')
  }

  /** The size of what one picture is shown in. */
  get room() {
    return { w: this.stage.clientWidth / (this.split ? 2 : 1), h: this.stage.clientHeight }
  }

  #inPane({ clientX, clientY }) {
    const box = this.stage.getBoundingClientRect()
    const x = clientX - box.left
    return [this.split && x > this.room.w ? x - this.room.w : x, clientY - box.top]
  }

  #pointers() {
    const down = new Map()
    let zooming = null
    this.stage.addEventListener('contextmenu', (e) => e.preventDefault())
    this.stage.addEventListener('pointerdown', (e) => {
      if (e.button === 2 && !down.size) {
        this.stage.setPointerCapture(e.pointerId)
        zooming = { id: e.pointerId, at: this.#inPane(e), y: e.clientY }
      }
      if (e.button || zooming) return
      this.stage.setPointerCapture(e.pointerId)
      down.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY })
      this.pulling = this.bar.contains(e.target)
      this.stage.classList.toggle('dragging', !this.pulling)
    })
    this.stage.addEventListener('pointermove', (e) => {
      if (zooming?.id === e.pointerId) {
        this.zoomAt(...zooming.at, 2 ** ((zooming.y - e.clientY) / DRAG_DOUBLING))
        zooming.y = e.clientY
        return
      }
      const was = down.get(e.pointerId)
      if (!was) return
      const other = [...down].find(([id]) => id !== e.pointerId)?.[1]
      const away = (p) => Math.hypot(p.clientX - other.clientX, p.clientY - other.clientY)
      if (this.pulling) {
        const box = this.stage.getBoundingClientRect()
        this.at = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width))
      } else if (other) this.zoomAt(...this.#inPane({ clientX: (e.clientX + other.clientX) / 2, clientY: (e.clientY + other.clientY) / 2 }), away(e) / Math.max(1, away(was)))
      else {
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
      this.stage.classList.remove('dragging')
    }
    this.stage.addEventListener('pointerup', up)
    this.stage.addEventListener('pointercancel', up)
  }

  /** `preview`, `side`, `slider` or `difference`. */
  setMode(mode) {
    this.mode = mode
    this.stage.dataset.mode = mode
    this.#relay()
  }

  /** Shows the original at `url`, and nothing beside it until `showAfter`. */
  async showBefore(url) {
    const mine = ++this.shown
    const next = Object.assign(new Image(), { crossOrigin: 'anonymous' })
    next.src = url
    await next.decode().catch(() => {})
    if (mine !== this.shown) return
    this.before.img.src = url
    this.size = { w: next.naturalWidth || 1, h: next.naturalHeight || 1 }
    this.stage.classList.toggle('see-through', !!next.naturalWidth && isSeeThrough(next))
    this.stage.classList.add('single')
    this.fit()
  }

  async showAfter(url) {
    const mine = this.shown
    const next = new Image()
    next.src = url
    await next.decode()
    if (mine !== this.shown) return
    this.after.img.src = url
    const alone = this.stage.classList.contains('single')
    this.stage.classList.remove('single')
    if (alone) this.#relay()
    else this.draw()
  }

  /** Shows what `paint` draws, which it does again after each `draw`. */
  showPainted(paint) {
    this.paint = paint
    this.stage.classList.remove('single')
    this.#relay()
  }

  clearAfter() {
    this.paint = null
    this.stage.classList.add('single')
    this.#relay()
  }

  // the room for a picture changes between side by side and the rest
  #relay() {
    if (this.fitted) this.fit()
    else this.draw()
  }

  say(text) {
    this.note.replaceChildren()
    if (text) make('span', '', this.note).textContent = text
  }

  fit() {
    if (!this.size) return
    const { w, h } = this.room
    this.fitted = true
    this.scale = Math.min(w / this.size.w, h / this.size.h, this.factor / devicePixelRatio)
    this.x = (w - this.size.w * this.scale) / 2
    this.y = (h - this.size.h * this.scale) / 2
    this.draw()
  }

  /** Each pixel of the larger picture on one of the screen's. */
  full() {
    this.zoomAt(this.room.w / 2, this.room.h / 2, this.factor / this.scale / devicePixelRatio)
  }

  zoomAt(x, y, by) {
    if (!this.size) return
    const scale = Math.min(16, Math.max(0.02, this.scale * by))
    this.x = x - ((x - this.x) * scale) / this.scale
    this.y = y - ((y - this.y) * scale) / this.scale
    this.scale = scale
    this.fitted = false
    this.draw()
  }

  draw() {
    if (!this.size) return
    const { w, h } = this.size
    for (const { back, img } of [this.before, this.after]) {
      Object.assign(img.style, { width: `${w}px`, height: `${h}px`, transform: `translate(${this.x}px, ${this.y}px) scale(${this.scale})` })
      Object.assign(back.style, { left: `${this.x}px`, top: `${this.y}px`, width: `${w * this.scale}px`, height: `${h * this.scale}px` })
    }
    this.canvas.hidden = !this.paint
    this.after.img.hidden = !!this.paint
    if (this.paint) {
      const [cw, ch] = [this.room.w, this.room.h].map((n) => Math.max(1, Math.round(n * devicePixelRatio)))
      if (this.canvas.width !== cw || this.canvas.height !== ch) Object.assign(this.canvas, { width: cw, height: ch })
      const ctx = this.canvas.getContext('2d')
      ctx.clearRect(0, 0, cw, ch)
      this.paint(ctx, { x: this.x * devicePixelRatio, y: this.y * devicePixelRatio, scale: this.scale * devicePixelRatio })
    }
    const cut = this.mode === 'slider' && !this.stage.classList.contains('single')
    this.before.pane.style.clipPath = cut ? `inset(0 ${(1 - this.at) * 100}% 0 0)` : ''
    this.after.pane.style.clipPath = cut ? `inset(0 0 0 ${this.at * 100}%)` : ''
    this.bar.style.left = `${this.at * 100}%`
    this.onDraw()
  }
}
