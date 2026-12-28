// The panel under Crop: which part is kept, how it is turned, and the perspective.
import { choice, slider } from './controls.js'
import { changedIn, WHOLE } from './settings.js'
import { Cropper, fitsInside, GUIDES, largest, make, nearest, RATIOS, ratioOf } from './stage.js'

const rounded = (v, steps) => Math.round(v * steps) / steps
const tidy = (c) => ({ ...c, ...Object.fromEntries(['x', 'y', 'w', 'h'].map((k) => [k, rounded(c[k], 1e5)])) })
const cropped = (edit) => (s) => {
  const next = { ...s.crop }
  edit(next)
  s.crop = tidy(next)
}
const turnedAround = (ratio) => ratio.split(':').reverse().join(':')
const shared = (a, b) => (b ? shared(b, a % b) : a)

export class Crop {
  constructor(sheet, editor) {
    this.editor = editor
    const { stage } = editor
    const page = make('div', 'page-of', sheet)
    const head = make('div', 'head', page)
    make('span', '', head, { textContent: 'Crop' })
    this.reset = editor.button(head, 'icon-btn', 'reset', 'Reset', () => editor.change((s) => (s.crop = { ...WHOLE })))
    this.cropper = new Cropper(stage, (crop, done) => editor.change((s) => (s.crop = tidy(crop)), done))
    this.parts = []

    const setRatio = (ratio) => editor.change(cropped((c) => {
      c.ratio = ratio
      if (ratioOf(c, editor.open.width, editor.open.height)) Object.assign(c, largest(c, editor.open.width, editor.open.height))
    }))
    /** The ratio as the list has it, which has each one lying down. */
    const listed = () => {
      const { ratio } = editor.settings.crop
      return [ratio, ratio.includes(':') && turnedAround(ratio)].find((r) => RATIOS.some(([k]) => k === r)) ?? 'own'
    }
    const ratio = make('div', 'setting', page)
    make('span', '', ratio, { textContent: 'Ratio' })
    const row = make('div', 'ratio-row', ratio)
    const list = choice(row, '', [...RATIOS, ['own', 'Custom']], listed, (k) => {
      if (k === 'own') {
        const [w, h] = this.#size()
        const by = shared(w, h)
        own = true
        setRatio(`${w / by}:${h / by}`)
      } else {
        own = false
        setRatio(k)
      }
    })
    let own = false
    list.select.setAttribute('aria-label', 'Ratio')
    editor.button(row, 'icon-btn', 'swap', 'Swap width and height', () => editor.change(cropped((c) => {
      const { width, height } = editor.open
      const [fw, fh] = c.turns % 2 ? [height, width] : [width, height]
      if (c.ratio === 'original') c.ratio = `${fw / shared(fw, fh)}:${fh / shared(fw, fh)}`
      if (c.ratio.includes(':')) c.ratio = turnedAround(c.ratio)
      const [w, h] = [(c.h * fh) / fw, (c.w * fw) / fh]
      Object.assign(c, largest({ ...c, x: c.x + (c.w - w) / 2, y: c.y + (c.h - h) / 2, w, h }, width, height))
    })))
    const numbers = make('div', 'ratio-own', ratio)
    const sides = ['Width', 'Height'].map((name, i) => {
      if (i) make('span', '', numbers, { textContent: ':' })
      const n = make('input', '', numbers, { type: 'number', min: 1, step: 'any', ariaLabel: name })
      n.addEventListener('change', () => {
        const [a, b] = sides.map((x) => Number(x.value))
        if (a > 0 && b > 0 && a / b < 100 && b / a < 100) setRatio(`${a}:${b}`)
        this.show()
      })
      n.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') n.blur()
        if (!e.ctrlKey && !e.metaKey) e.stopPropagation()
      })
      return n
    })
    this.parts.push(list, { show: () => {
      const { ratio } = editor.settings.crop
      const custom = ratio.includes(':') && (own || listed() === 'own')
      if (custom) list.select.value = 'own'
      numbers.hidden = !custom
      if (custom) ratio.split(':').forEach((v, i) => document.activeElement !== sides[i] && (sides[i].value = v))
    } })

    this.parts.push(this.#bent(page, 'angle', { name: 'Straighten', min: -45, max: 45, step: 0.1 }))
    const level = editor.button(page, 'btn', 'level', 'Straighten along a line', () => editor.aim(editor.aims === 'level' ? null : this.#line(), 'level'))
    this.parts.push({ show: () => level.classList.toggle('primary', editor.aims === 'level') })

    const turned = (by) => editor.change(cropped((c) => {
      // the part kept turns with the picture, which is turned before it is flipped
      const { x, y, w, h } = c
      Object.assign(c, by > 0 ? { x: 1 - y - h, y: x } : { x: y, y: 1 - x - w }, { w: h, h: w, turns: (c.turns + (c.mirrored ? -by : by) + 4) % 4 })
      // what leaned forward leans to a side then
      Object.assign(c, by > 0 ? { vertical: c.horizontal, horizontal: -c.vertical } : { vertical: -c.horizontal, horizontal: c.vertical })
      if (c.ratio.includes(':')) c.ratio = turnedAround(c.ratio)
    }))
    const turns = make('div', 'buttons four', page)
    editor.button(turns, 'btn', 'turnLeft', null, () => turned(-1)).title = 'Turn left'
    editor.button(turns, 'btn', 'turnRight', null, () => turned(1)).title = 'Turn right'
    editor.button(turns, 'btn', 'mirror', null, () => editor.change(cropped((c) => Object.assign(c, { x: 1 - c.x - c.w, angle: -c.angle, horizontal: -c.horizontal, mirrored: !c.mirrored })))).title = 'Flip horizontally'
    editor.button(turns, 'btn', 'flip', null, () => editor.change(cropped((c) => Object.assign(c, { y: 1 - c.y - c.h, angle: -c.angle, vertical: -c.vertical, mirrored: !c.mirrored, turns: (c.turns + 2) % 4 })))).title = 'Flip vertically'
    for (const b of turns.children) b.ariaLabel = b.title

    const part = make('div', 'head part', page)
    make('span', '', part, { textContent: 'Perspective' })
    this.parts.push(this.#bent(page, 'vertical', { name: 'Vertical', min: -100, max: 100, step: 1 }), this.#bent(page, 'horizontal', { name: 'Horizontal', min: -100, max: 100, step: 1 }))
    this.parts.push(slider(page, { name: 'Lens distortion', min: -100, max: 100, step: 1 }, () => editor.settings.crop.bend, (v, done) => editor.change((s) => (s.crop = { ...s.crop, bend: v }), done)))

    const guide = choice(page, 'Guide lines', GUIDES, () => editor.options.guide, (k) => {
      editor.options.guide = k
      this.guide()
      editor.saveOptions()
    })
    this.parts.push(guide)
    this.size = make('span', 'faint', page)
    this.guide()
  }

  guide() {
    this.cropper.guide.setAttribute('d', GUIDES.find(([k]) => k === this.editor.options.guide)[2])
  }

  #size() {
    return this.editor.engine.sizeOf(this.editor.settings)
  }

  /** A slider that turns or leans the picture, which takes away from its corners. */
  #bent(page, key, look) {
    const { editor } = this
    let before = null
    return slider(page, look, () => editor.settings.crop[key], (v, done) => {
      // from the crop as it was before the drag, so that going back gives back what was cut off
      before ??= { ...editor.settings.crop }
      this.#reshape(before, { [key]: v }, done)
      if (done) before = null
    })
  }

  #reshape(from, more, done) {
    const { editor } = this
    const { width, height } = editor.open
    const inside = (c) => fitsInside(c, width, height)
    const middle = { x: from.x + from.w / 2, y: from.y + from.h / 2 }
    const centered = Math.hypot(middle.x - 0.5, middle.y - 0.5) < 0.001
    editor.change(cropped((c) => {
      Object.assign(c, from, more)
      // a part chosen elsewhere in the picture stays there and gets smaller
      const smaller = inside(c) ? c : nearest({ ...c, ...middle, w: 0, h: 0 }, c, inside)
      const leaned = from.angle || from.vertical || from.horizontal
      if (smaller.w < 0.01 || (centered && leaned && !inside({ ...from, w: from.w * 1.01, h: from.h * 1.01 }))) Object.assign(c, largest({ ...c, x: 0.5 - c.w / 2, y: 0.5 - c.h / 2 }, width, height))
      else Object.assign(c, smaller)
    }), done)
  }

  /** Straightens by a line drawn over what should be level or upright. */
  #line() {
    const { editor } = this
    const { stage } = editor
    let [from, to, line] = [null, null, null]
    return {
      start: (_source, at) => {
        from = to = at
        line = make('div', 'level-line', stage.over)
      },
      move: (_source, at) => {
        to = at
        const [x, y] = [stage.x + from[0] * stage.scale, stage.y + from[1] * stage.scale]
        const [dx, dy] = [(to[0] - from[0]) * stage.scale, (to[1] - from[1]) * stage.scale]
        Object.assign(line.style, { left: `${x}px`, top: `${y}px`, width: `${Math.hypot(dx, dy)}px`, transform: `rotate(${Math.atan2(dy, dx)}rad)` })
      },
      end: () => {
        line.remove()
        const [dx, dy] = [to[0] - from[0], to[1] - from[1]]
        editor.aim(null)
        if (Math.hypot(dx, dy) * stage.scale < 12) return
        const lean = (Math.atan2(dy, dx) * 180) / Math.PI
        const off = lean - Math.round(lean / 90) * 90
        const angle = Math.max(-45, Math.min(45, rounded(editor.settings.crop.angle - off, 10)))
        this.#reshape({ ...editor.settings.crop }, { angle }, true)
      },
    }
  }

  show() {
    const { editor } = this
    for (const p of this.parts) p.show()
    this.reset.disabled = !changedIn(editor.settings, 'crop')
    this.size.textContent = editor.open ? this.#size().join(' × ') : ''
  }
}
