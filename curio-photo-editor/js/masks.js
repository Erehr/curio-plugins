// Masks: places in the picture with settings of their own. The panel lists them, and their shapes are moved on the picture.
import { css, polar, toLab } from './color.js'
import { check, slider } from './controls.js'
import { icon } from './icons.js'
import { MASK_PLACE, MASK_SLIDERS, MASKS_MOST, newMask } from './settings.js'
import { make } from './stage.js'

const SVG = 'http://www.w3.org/2000/svg'
const NEW = [['linear', 'Linear', () => newMask('linear', { x: 0.5, y: 0.12, x2: 0.5, y2: 0.5 })], ['radial', 'Radial', () => newMask('radial')], ['color', 'Color', () => newMask('whole')], ['lightness', 'Lightness', () => newMask('whole', { from: 60 })]]
const NAMES = { linear: 'Linear gradient', radial: 'Radial gradient', color: 'Color', lightness: 'Lightness' }
const typeOf = (m) => (m.kind !== 'whole' ? m.kind : m.color ? 'color' : 'lightness')
const PLACE = Object.fromEntries(MASK_PLACE.map((s) => [s.key, s]))
const plain = newMask('whole')
const idle = (m) => MASK_SLIDERS.every((s) => m[s.key] === plain[s.key])

export class Masks {
  /** `read()` answers the masks and `change(edit, done)` changes them. `colorAt(place)` is the picture's color there in linear light, `picking(use)` lets one be picked, or with nothing stops that. */
  constructor(page, stage, { read, change, colorAt, picking, tracks }) {
    Object.assign(this, { stage, read, change, colorAt, picking })
    this.chosen = -1
    this.active = false
    /** Whether the mask is always shown in red, not only while it is placed or does nothing yet. */
    this.shows = false
    this.placing = false
    this.buttons = make('div', 'adds', page)
    for (const [k, name, of] of NEW) {
      const b = make('button', 'btn', this.buttons, { type: 'button', innerHTML: icon(`mask-${k}`), title: NAMES[k] })
      b.append(name)
      b.addEventListener('click', () => this.add(of(), k))
    }
    this.list = make('div', 'mask-list', page)
    this.one = make('div', 'mask-one', page)
    this.parts = []
    const get = (k) => () => this.mask?.[k] ?? plain[k]
    const put = (k) => (v, done) => this.edit((m) => (m[k] = v), done)
    const place = (parent, k) => slider(parent, PLACE[k], get(k), put(k))
    this.parts.push(place(this.one, 'amount'))
    const feather = place(this.one, 'feather')
    this.parts.push({ show: () => {
      feather.row.hidden = this.mask?.kind !== 'radial'
      feather.show()
    } })
    const checks = make('div', 'checks', this.one)
    this.parts.push(check(checks, 'Invert', get('invert'), (v) => this.edit((m) => (m.invert = v), true)))
    this.parts.push(check(checks, 'Show mask', () => this.shows, (v) => {
      this.shows = v
      this.draw()
    }))
    const part = (name) => make('span', '', make('div', 'head part', this.one), { textContent: name })
    part('Limit to')
    const limits = make('div', 'limits', this.one)
    this.parts.push(place(limits, 'from'), place(limits, 'to'))
    const colorRow = make('div', 'swatch-row', limits)
    make('span', 'label', colorRow, { textContent: 'Color' })
    const swatch = make('button', 'swatch', colorRow, { type: 'button' })
    swatch.addEventListener('click', () => this.#pickColor())
    const none = make('button', 'icon-btn mini', colorRow, { type: 'button', innerHTML: icon('close', 14), title: 'Any color', ariaLabel: 'Any color' })
    none.addEventListener('click', () => this.edit((m) => (m.color = null), true))
    const near = place(limits, 'near')
    this.parts.push({ show: () => {
      const { color } = this.mask ?? {}
      swatch.classList.toggle('none', !color)
      swatch.style.background = color ? css(color) : ''
      swatch.innerHTML = color ? '' : icon('picker', 14)
      Object.assign(swatch, { title: color ? 'Pick another color' : 'Pick a color in the picture', ariaLabel: 'Pick a color in the picture' })
      none.hidden = near.row.hidden = !color
      near.show()
    } })
    part('Changes')
    const settings = make('div', 'mask-settings', this.one)
    for (const s of MASK_SLIDERS) this.parts.push(slider(settings, { ...s, track: tracks[s.key] }, get(s.key), put(s.key)))
    this.svg = document.createElementNS(SVG, 'svg')
    this.svg.setAttribute('class', 'shapes')
    stage.over.append(this.svg)
  }

  get mask() {
    return this.read()[this.chosen] ?? null
  }

  edit(how, done) {
    const i = this.chosen
    if (this.mask) this.change((list) => how(list[i]), done)
  }

  add(mask, type) {
    if (this.read().length >= MASKS_MOST) return
    this.change((list) => list.push(mask), true)
    this.choose(this.read().length - 1)
    // the next drag in the picture draws it where it belongs
    this.placing = mask.kind !== 'whole'
    this.#drawable()
    if (type === 'color') this.#pickColor()
  }

  choose(i) {
    this.chosen = i
    this.placing = false
    this.#drawable()
    this.picking(null)
    this.show()
    this.draw()
  }

  #pickColor() {
    this.picking((place) => this.edit((m) => (m.color = polar(toLab(this.colorAt(place))).map((v) => Number(v.toFixed(4)))), true))
  }

  /** Turned to or away from. */
  turn(on) {
    this.active = on
    this.placing = false
    this.#drawable()
    this.draw()
  }

  #drawable() {
    const { stage } = this
    if (!this.active || !this.placing) {
      if (stage.drag?.masks) stage.drag = null
      stage.root.classList.toggle('drawing', false)
      return
    }
    let from = null
    stage.root.classList.toggle('drawing', true)
    stage.drag = {
      masks: true,
      start: ([x, y]) => {
        from = [x / stage.source[0], y / stage.source[1]]
        this.moving = true
      },
      move: ([x, y], _at, _by, e) => {
        const [w, h] = stage.source
        const longest = Math.max(w, h)
        const to = [x / w, y / h]
        this.edit((m) => {
          if (m.kind === 'linear') Object.assign(m, { x: from[0], y: from[1], x2: to[0], y2: to[1] })
          else {
            const [rx, ry] = [Math.abs(to[0] - from[0]) * w, Math.abs(to[1] - from[1]) * h].map((r) => Math.max(0.01, r / longest))
            Object.assign(m, { x: from[0], y: from[1], rx: e.shiftKey ? Math.max(rx, ry) : rx, ry: e.shiftKey ? Math.max(rx, ry) : ry, turn: 0 })
          }
        }, false)
      },
      end: () => {
        this.moving = false
        this.placing = false
        this.#drawable()
        this.edit(() => {}, true)
      },
    }
  }

  show() {
    const masks = this.read()
    if (this.chosen >= masks.length) this.chosen = masks.length - 1
    for (const b of this.buttons.children) b.disabled = !this.stage.size || masks.length >= MASKS_MOST
    this.list.replaceChildren()
    const count = {}
    for (const [i, m] of masks.entries()) {
      const type = typeOf(m)
      count[type] = (count[type] ?? 0) + 1
      const many = masks.filter((x) => typeOf(x) === type).length > 1
      const row = make('div', 'mask-row', this.list, { role: 'button', tabIndex: 0, innerHTML: icon(`mask-${type}`, 17) })
      row.classList.toggle('on', i === this.chosen)
      row.classList.toggle('off', m.off)
      make('span', '', row, { textContent: many ? `${NAMES[type]} ${count[type]}` : NAMES[type] })
      const choose = () => this.choose(i)
      row.addEventListener('click', choose)
      row.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), choose()))
      const act = (name, title, how) => make('button', 'icon-btn', row, { type: 'button', innerHTML: icon(name, 16), title, ariaLabel: title }).addEventListener('click', (e) => {
        e.stopPropagation()
        how()
      })
      act('copy', 'Duplicate', () => {
        if (masks.length >= MASKS_MOST) return
        this.change((list) => list.splice(i + 1, 0, { ...structuredClone(list[i]), x: list[i].x + 0.04, x2: list[i].x2 + 0.04 }), true)
        this.choose(i + 1)
      })
      act(m.off ? 'hidden' : 'original', m.off ? 'Turn on' : 'Turn off', () => this.change((list) => (list[i].off = !list[i].off), true))
      act('remove', 'Remove', () => this.remove(i))
    }
    this.one.hidden = !this.mask
    if (this.mask) for (const p of this.parts) p.show()
  }

  remove(i = this.chosen) {
    if (!this.read()[i]) return
    this.change((list) => list.splice(i, 1), true)
    this.choose(Math.min(i, this.read().length - 1))
  }

  /** Draws the shapes over the picture and tells the stage which mask to show. */
  draw() {
    const { stage, mask } = this
    const on = this.active && !!stage.size && !stage.holding
    const only = on && mask && (this.shows || this.moving || idle(mask)) ? this.chosen : null
    if (stage.only !== only) {
      stage.only = only
      stage.draw()
    }
    this.svg.replaceChildren()
    if (!on) return
    // the shapes belong to the edited side
    this.svg.style.clipPath = stage.split ? 'inset(0 0 0 50%)' : ''
    const [w, h] = stage.source
    const longest = Math.max(w, h)
    const at = (x, y) => stage.viewOf([x, y])
    const el = (tag, cls, more) => {
      const it = document.createElementNS(SVG, tag)
      it.setAttribute('class', cls)
      for (const [k, v] of Object.entries(more)) it.setAttribute(k, v)
      this.svg.append(it)
      return it
    }
    const path = (points, cls, closed) => el('path', cls, { d: `M${points.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join('L')}${closed ? 'Z' : ''}` })
    const grip = (place, cls, move) => {
      const [cx, cy] = at(...place)
      const it = el('circle', `grip ${cls}`, { cx, cy, r: 6 })
      it.addEventListener('pointerdown', (e) => {
        if (e.button) return
        e.stopPropagation()
        const [from, was] = [stage.sourceAt(stage.placeAt(e)), structuredClone(mask)]
        this.moving = true
        const go = (e) => {
          const to = stage.sourceAt(stage.placeAt(e))
          this.edit((m) => move(m, was, to, [to[0] - from[0], to[1] - from[1]], e), false)
        }
        const up = () => {
          for (const [k, f] of [['pointermove', go], ['pointerup', up], ['pointercancel', up]]) window.removeEventListener(k, f)
          this.moving = false
          this.edit(() => {}, true)
          this.draw()
        }
        for (const [k, f] of [['pointermove', go], ['pointerup', up], ['pointercancel', up]]) window.addEventListener(k, f)
      })
    }
    for (const [i, m] of this.read().entries()) {
      if (i === this.chosen || m.kind === 'whole') continue
      const [cx, cy] = at(m.x * w, m.y * h)
      el('circle', 'pin', { cx, cy, r: 6 }).addEventListener('pointerdown', (e) => {
        e.stopPropagation()
        this.choose(i)
      })
    }
    if (!mask || mask.kind === 'whole') return
    const middle = (m, was, _to, [dx, dy]) => Object.assign(m, { x: was.x + dx / w, y: was.y + dy / h, x2: was.x2 + dx / w, y2: was.y2 + dy / h })
    const [x, y] = [mask.x * w, mask.y * h]
    if (mask.kind === 'linear') {
      const [x2, y2] = [mask.x2 * w, mask.y2 * h]
      const [dx, dy] = [x2 - x, y2 - y]
      const far = longest / Math.max(Math.hypot(dx, dy), 1)
      const across = (px, py) => [at(px - dy * far, py + dx * far), at(px + dy * far, py - dx * far)]
      path(across(x, y), 'line')
      path(across((x + x2) / 2, (y + y2) / 2), 'line faint')
      path(across(x2, y2), 'line dashed')
      const end = (a, b) => (m, was, [tx, ty], _by, e) => {
        const from = [was[`x${b}`] * w, was[`y${b}`] * h]
        // straight up, down or sideways with Shift
        if (e.shiftKey) Math.abs(tx - from[0]) > Math.abs(ty - from[1]) ? (ty = from[1]) : (tx = from[0])
        Object.assign(m, { [`x${a}`]: tx / w, [`y${a}`]: ty / h })
      }
      grip([(x + x2) / 2, (y + y2) / 2], 'middle', middle)
      grip([x, y], '', end('', '2'))
      grip([x2, y2], '', end('2', ''))
      return
    }
    const turn = (mask.turn * Math.PI) / 180
    const round = (by) => Array.from({ length: 64 }, (_, i) => {
      const a = (i / 32) * Math.PI
      const [u, v] = [Math.cos(a) * mask.rx * longest * by, Math.sin(a) * mask.ry * longest * by]
      return at(x + Math.cos(turn) * u - Math.sin(turn) * v, y + Math.sin(turn) * u + Math.cos(turn) * v)
    })
    path(round(1), 'line', true)
    if (mask.feather > 2 && mask.feather < 98) path(round(1 - mask.feather / 100), 'line dashed', true)
    grip([x, y], 'middle', middle)
    grip([x + Math.cos(turn) * mask.rx * longest, y + Math.sin(turn) * mask.rx * longest], '', (m, was, [tx, ty], _by, e) => {
      const r = Math.max(0.005, Math.hypot(tx - x, ty - y) / longest)
      const angle = (Math.atan2(ty - y, tx - x) * 180) / Math.PI
      Object.assign(m, { rx: r, turn: Number((e.shiftKey ? Math.round(angle / 15) * 15 : angle).toFixed(1)) })
    })
    grip([x - Math.sin(turn) * mask.ry * longest, y + Math.cos(turn) * mask.ry * longest], '', (m, was, [tx, ty], _by, e) => {
      const r = Math.max(0.005, Math.abs(-Math.sin(turn) * (tx - x) + Math.cos(turn) * (ty - y)) / longest)
      Object.assign(m, e.shiftKey ? { rx: r, ry: r } : { ry: r })
    })
  }
}
