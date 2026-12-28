// The panel under Adjust: the histogram, then a tab for each kind of setting.
import { css, linear, polar, toLab } from './color.js'
import { check, choice, curve, family, segments, slider, wheel } from './controls.js'
import { Histogram } from './histogram.js'
import { icon } from './icons.js'
import { GREY_FILTERS } from './presets.js'
import { BANDS, beforeMixer, changedIn, CHANNELS, COLORS, copy, GLOWS, GRADIENTS, neutral, POINTS_MOST, resetPart, same, SLIDERS, WHEELS } from './settings.js'
import { make } from './stage.js'

const TABS = [['light', 'Light'], ['color', 'Color'], ['curve', 'Curve'], ['mixer', 'Color mixer'], ['grading', 'Color grading'], ['detail', 'Detail'], ['effects', 'Effects']]
const hues = [0, 30, 60, 100, 145, 200, 250, 300, 360].map((h) => css([0.68, 0.16, h + 25]))
export const TRACKS = {
  temperature: 'linear-gradient(to right, #4a7fd6, var(--surface-3), #d9a53c)',
  tint: 'linear-gradient(to right, #4c9c55, var(--surface-3), #b957a8)',
  saturation: 'linear-gradient(to right, #888, #c0564e, #c9a43e, #58a45c, #4b86c9)',
  redHue: 'linear-gradient(to right, #c04a8f, #c8503f, #cf8a35)', redSaturation: 'linear-gradient(to right, #888, #cf4030)',
  greenHue: 'linear-gradient(to right, #a5a83a, #57a552, #3fa794)', greenSaturation: 'linear-gradient(to right, #888, #35a637)',
  blueHue: 'linear-gradient(to right, #3f98b8, #4a72cf, #7f5ad0)', blueSaturation: 'linear-gradient(to right, #888, #2f5fe0)',
  leakHue: `linear-gradient(to right, ${hues})`,
}
const QUALITIES = [[0, 'Hue'], [1, 'Saturation'], [2, 'Lightness']]
const CURVES = [['straight', 'Straight', [[0, 0], [1, 1]]], ['soft', 'Soft contrast', [[0, 0], [0.25, 0.22], [0.75, 0.79], [1, 1]]], ['strong', 'Strong contrast', [[0, 0], [0.22, 0.14], [0.5, 0.5], [0.78, 0.87], [1, 1]]], ['matte', 'Matte', [[0, 0.09], [0.25, 0.24], [0.75, 0.78], [1, 0.96]]], ['film', 'Film', [[0, 0.03], [0.2, 0.13], [0.5, 0.52], [0.8, 0.88], [1, 0.97]]], ['bright', 'Brighter', [[0, 0], [0.45, 0.56], [1, 1]]], ['dark', 'Darker', [[0, 0], [0.55, 0.44], [1, 1]]], ['negative', 'Negative', [[0, 1], [1, 0]]]]
const CURVE_COLORS = { red: '#d8574c', green: '#4fae62', blue: '#5b8def' }
const FOUR = (list) => list.map((v) => Number(v.toFixed(4)))

export class Adjust {
  /** `editor` is what app.js shares: the picture, its settings and how they are changed. */
  constructor(page, editor) {
    this.editor = editor
    this.tab = 'light'
    this.tabs = {}
    this.sheets = {}
    this.#head(page)
    for (const [k, name] of TABS) this.#sheet(page, k, name)
    this.#sliders('light')
    this.#color()
    this.#curve()
    this.#mixer()
    this.#grading()
    this.#sliders('detail')
    this.#effects()
  }

  #head(page) {
    const { editor } = this
    const fixed = make('div', 'fixed', page)
    const head = make('div', 'head', fixed)
    make('span', '', head, { textContent: 'Histogram' })
    const mode = editor.button(head, 'icon-btn mini', 'presets', 'Show luminance', () => {
      editor.options.histogram = editor.options.histogram === 'luma' ? 'rgb' : 'luma'
      this.histogramMode()
      editor.saveOptions()
    })
    this.histogram = new Histogram(fixed, editor.options.histogram)
    this.histogramMode = () => {
      const luma = editor.options.histogram === 'luma'
      const title = luma ? 'Show RGB' : 'Show luminance'
      Object.assign(mode, { innerHTML: icon(luma ? 'contrast' : 'presets', 14), title, ariaLabel: title })
      this.histogram.setMode(editor.options.histogram)
    }
    this.tabRow = make('div', 'tabs', fixed, { role: 'tablist' })
  }

  #sheet(page, k, name) {
    const { editor } = this
    this.tabs[k] = make('button', '', this.tabRow, { type: 'button', role: 'tab', title: name, ariaLabel: name, innerHTML: icon(k, 20) })
    this.tabs[k].addEventListener('click', () => this.turn(k))
    const el = make('div', 'page-of', page, { hidden: true })
    const head = make('div', 'head', el)
    const title = make('span', '', head, { textContent: name })
    const tools = make('div', 'tools', head)
    const eye = editor.button(head, 'icon-btn', 'original', 'Hold to see without this section', () => {})
    editor.holding(eye, () => {
      const without = copy(editor.settings)
      resetPart(without, k)
      return without
    })
    const reset = editor.button(head, 'icon-btn', 'reset', 'Reset', () => editor.change((s) => resetPart(s, k)))
    this.sheets[k] = { el, title, tools, eye, reset, parts: [] }
  }

  turn(to) {
    this.tab = to
    this.editor.picking(null)
    this.editor.aim(null)
    for (const k of Object.keys(this.tabs)) {
      this.sheets[k].el.hidden = k !== to
      this.tabs[k].setAttribute('aria-selected', k === to)
    }
    this.show()
  }

  show() {
    const { parts, reset, eye } = this.sheets[this.tab]
    for (const p of parts) p.show()
    reset.disabled = eye.disabled = !changedIn(this.editor.settings, this.tab)
  }

  /** Marks the tabs in which something was changed. */
  mark() {
    for (const [k, b] of Object.entries(this.tabs)) b.classList.toggle('changed', changedIn(this.editor.settings, k))
  }

  #slider(parent, s) {
    const { editor } = this
    return slider(parent, { ...s, track: TRACKS[s.key] }, () => editor.settings[s.key], (v, done) => editor.change((all) => (all[s.key] = v), done))
  }

  /** A slider with those that refine it folded away under it, and what `more` adds before them. */
  #family(parent, list, main, more) {
    const { editor } = this
    const folded = list.filter((s) => s.of === main.key)
    if (!folded.length && !more) return this.#slider(parent, main)
    return family(parent, { ...main, track: TRACKS[main.key] }, () => editor.settings[main.key], (v, done) => editor.change((all) => (all[main.key] = v), done), (box) => [...(more?.(box) ?? []), ...folded.map((s) => this.#slider(box, s))])
  }

  #sliders(k, more = {}) {
    const { el, parts } = this.sheets[k]
    for (const s of SLIDERS[k]) if (!s.of) parts.push(this.#family(el, SLIDERS[k], s, more[s.key]))
    if (k === 'light') this.editor.button(this.sheets.light.tools, 'btn small', 'auto', 'Auto', () => this.#auto())
    if (k === 'detail') {
      const edges = el.querySelector('[aria-label="Edges only"]')
      const row = edges.closest('.slider')
      row.querySelector('.label').title = 'Hold Alt to see what is sharpened'
      const show = (on) => this.editor.stage.edges !== on && ((this.editor.stage.edges = on), this.editor.stage.draw())
      for (const kind of ['pointermove', 'pointerdown']) edges.addEventListener(kind, (e) => show(e.altKey && e.buttons === 1))
      edges.addEventListener('input', () => row.matches(':active') || show(false))
      for (const kind of ['pointerup', 'pointercancel', 'change', 'blur']) edges.addEventListener(kind, () => show(false))
    }
  }

  /** Sets light from how it is spread in the picture: an even middle, and white and black near the ends. */
  #auto() {
    const { editor } = this
    if (!editor.open) return
    const c = editor.engine.histogram(editor.untreated())
    const at = (part) => {
      let sum = 0
      for (let i = 0; i < 256; i++) if ((sum += c.luma[i]) >= c.total * part) return i / 255
      return 1
    }
    const [low, dark, middle, bright, high] = [at(0.005), at(0.15), at(0.5), at(0.85), at(0.995)]
    const keepIn = (v, a, b) => Math.round(Math.min(b, Math.max(a, v)))
    const exposure = Math.min(1.5, Math.max(-1, Math.log2((0.45 / Math.max(middle, 0.05)) ** 2.2) * 0.4))
    editor.change((s) => Object.assign(s, {
      exposure: Math.round(exposure * 20) / 20,
      whites: keepIn(((0.97 - high) / 0.2) * 100, -20, 60),
      blacks: keepIn(((0.02 - low) / 0.15) * 100, -60, 20),
      highlights: keepIn((0.72 - bright) * 130, -50, 0),
      shadows: keepIn((0.2 - dark) * 160, 0, 40),
      contrast: keepIn((0.5 - (bright - dark)) * 60, 0, 25),
    }))
  }

  #color() {
    const { editor } = this
    const { el, tools, parts } = this.sheets.color
    editor.button(tools, 'btn small', 'auto', 'Auto', () => {
      if (!editor.open) return
      const [temperature, tint] = neutral(editor.engine.greyest()).map((v) => Math.max(-60, Math.min(60, v)))
      editor.change((s) => Object.assign(s, { temperature, tint }))
    })
    const row = make('div', 'buttons', el)
    const pick = editor.button(row, 'btn', 'picker', 'Pick a grey', () => editor.picking(editor.picks === 'grey' ? null : (place) => {
      const [temperature, tint] = neutral(editor.engine.colorAt(place))
      editor.change((s) => Object.assign(s, { temperature, tint }))
    }, 'grey'))
    const grey = editor.button(row, 'btn', null, 'Black and white', () => editor.change((s) => (s.grey = !s.grey)))
    parts.push({ show: () => {
      pick.classList.toggle('primary', editor.picks === 'grey')
      grey.classList.toggle('primary', editor.settings.grey)
    } })
    this.#sliders('color')
  }

  #curve() {
    const { editor } = this
    const { el, tools, parts } = this.sheets.curve
    let channel = 'all'
    const aim = this.#aimButton(tools, 'curve', 'Drag in the picture to bend the curve there', () => {
      let x = 0
      return {
        start: (source) => {
          const s = beforeMixer(editor.settings)
          s.curve = { ...s.curve, [channel]: [[0, 0], [1, 1]] }
          const rgb = editor.engine.toneAt(s, source)
          x = (channel === 'all' ? 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2] : rgb[['red', 'green', 'blue'].indexOf(channel)]) / 255
          this.last = 0
          drawn.pull(x, 0, false)
        },
        move: (_source, _at, [, dy]) => drawn.pull(x, (this.last = -dy / 320), false),
        end: () => drawn.pull(x, this.last, true),
      }
    })
    parts.push(aim)
    parts.push(segments(el, CHANNELS, () => channel, (k) => {
      channel = k
      drawn.forget()
      this.show()
    }))
    const rounded = (points) => points.map((p) => p.map((v) => Math.round(v * 1e3) / 1e3))
    const look = () => ({
      points: editor.settings.curve[channel], color: CURVE_COLORS[channel], histogram: editor.histogram,
      others: Object.keys(CURVE_COLORS).filter((k) => k !== channel && !same(editor.settings.curve[k], CURVES[0][2])).map((k) => ({ points: editor.settings.curve[k], color: CURVE_COLORS[k] })),
    })
    const drawn = curve(el, look, (points, done) => editor.change((s) => (s.curve[channel] = rounded(points)), done))
    parts.push(drawn)
    const shape = choice(el, 'Shape', [...CURVES.map(([k, name]) => [k, name]), ['own', 'Custom']], () => CURVES.find(([, , points]) => same(points, editor.settings.curve[channel]))?.[0] ?? 'own', (k) => {
      drawn.forget()
      editor.change((s) => (s.curve[channel] = copy(CURVES.find(([id]) => id === k)[2])))
    })
    // only what was drawn by hand is custom
    shape.select.options[CURVES.length].hidden = true
    parts.push(shape)
  }

  /** A button that lets something be changed by dragging in the picture. */
  #aimButton(parent, name, title, tool) {
    const { editor } = this
    const b = editor.button(parent, 'icon-btn', 'aim', title, () => editor.aim(editor.aims === name ? null : tool(), name))
    return { show: () => b.setAttribute('aria-pressed', editor.aims === name) }
  }

  #mixer() {
    const { editor } = this
    const { el, title, tools, parts } = this.sheets.mixer
    let quality = 0
    parts.push(this.#aimButton(tools, 'mixer', 'Drag in the picture to change the color there', () => {
      let [from, shares, last] = [null, null, 0]
      const apply = (up, done) => editor.change((s) => COLORS.forEach(([k], i) => {
        const v = Math.round(Math.max(-100, Math.min(100, from[i] + up * shares[i])))
        if (s.grey) s.greyMix[i] = v
        else s.mixer[k][quality] = v
      }), done)
      return {
        start: (source) => {
          const [, chroma, hue] = polar(toLab(linear(editor.engine.toneAt(beforeMixer(editor.settings), source))))
          if (chroma < 0.02) {
            editor.tell('There is hardly any color here')
            return false
          }
          // as the shader shares a hue between the two colors around it
          const [h, turn] = [(hue * Math.PI) / 180, 2 * Math.PI]
          const i = BANDS.findIndex((b, j) => (h - b + turn) % turn <= (BANDS[(j + 1) % 8] - b + turn) % turn)
          const t = ((h - BANDS[i] + turn) % turn) / ((BANDS[(i + 1) % 8] - BANDS[i] + turn) % turn)
          const s = 0.5 - 0.5 * Math.cos(t * Math.PI)
          shares = COLORS.map((_, j) => (j === i ? 1 - s : j === (i + 1) % 8 ? s : 0) / Math.max(s, 1 - s))
          from = COLORS.map(([k], j) => (editor.settings.grey ? editor.settings.greyMix[j] : editor.settings.mixer[k][quality]))
          last = 0
        },
        move: (_source, _at, [, dy]) => apply((last = -dy / 2), false),
        end: () => apply(last, true),
      }
    }))
    const which = segments(el, QUALITIES, () => quality, (k) => {
      quality = k
      this.show()
    })
    const filter = choice(el, 'Filter', [...GREY_FILTERS.map(([k, name]) => [k, name]), ['own', 'Custom']], () => GREY_FILTERS.find(([, , mix]) => same(mix, editor.settings.greyMix))?.[0] ?? 'own', (k) => editor.change((s) => (s.greyMix = [...GREY_FILTERS.find(([id]) => id === k)[2]])))
    filter.select.options[GREY_FILTERS.length].hidden = true
    parts.push({ show: () => {
      const { grey } = editor.settings
      title.textContent = grey ? 'Black and white mix' : 'Color mixer'
      which.el.hidden = grey
      filter.el.hidden = !grey
      which.show()
      filter.show()
    } })
    for (const [i, [k, name, hue]] of COLORS.entries()) {
      const row = slider(el, { name, min: -100, max: 100, step: 1 }, () => (editor.settings.grey ? editor.settings.greyMix[i] : editor.settings.mixer[k][quality]), (v, done) => editor.change((s) => (s.grey ? (s.greyMix[i] = v) : (s.mixer[k][quality] = v)), done))
      parts.push({ show: () => {
        const c = (h, s, l) => `hsl(${h} ${s}% ${l}%)`
        const track = [[c(hue - 35, 60, 50), c(hue, 60, 50), c(hue + 35, 60, 50)], [c(hue, 5, 50), c(hue, 45, 50), c(hue, 85, 50)], [c(hue, 55, 18), c(hue, 55, 48), c(hue, 55, 80)]][editor.settings.grey ? 2 : quality]
        row.range.style.setProperty('--track', `linear-gradient(to right, ${track})`)
        row.show()
      } })
    }
    this.#points(el, parts)
    this.#part(el, 'Primary colors')
    for (const s of SLIDERS.mixer) parts.push(this.#slider(el, s))
  }

  #part(el, name) {
    const head = make('div', 'head part', el)
    make('span', '', head, { textContent: name })
    return head
  }

  /** Colors picked in the picture, each changed wherever it is. */
  #points(el, parts) {
    const { editor } = this
    let chosen = 0
    const head = this.#part(el, 'Point color')
    const add = editor.button(head, 'icon-btn', 'picker', 'Pick a color in the picture', () => editor.picking(editor.picks === 'point' ? null : (place) => {
      const color = FOUR(polar(toLab(linear(editor.engine.toneAt(beforeMixer(editor.settings), place)))))
      editor.change((s) => (chosen = s.points.push({ color, shift: [0, 0, 0], range: 35 }) - 1))
    }, 'point'))
    const row = make('div', 'swatches', el)
    const box = make('div', 'point', el)
    const now = () => editor.settings.points[chosen]
    const inside = [['Hue', 0], ['Saturation', 1], ['Lightness', 2]].map(([name, i]) => slider(box, { name, min: -100, max: 100, step: 1 }, () => now().shift[i], (v, done) => editor.change((s) => (s.points[chosen].shift[i] = v), done)))
    inside.push(slider(box, { name: 'Range', min: 5, max: 100, step: 1, start: 35 }, () => now().range, (v, done) => editor.change((s) => (s.points[chosen].range = v), done)))
    parts.push({ show: () => {
      const { points } = editor.settings
      chosen = Math.max(0, Math.min(chosen, points.length - 1))
      add.disabled = !editor.open || points.length >= POINTS_MOST
      add.setAttribute('aria-pressed', editor.picks === 'point')
      row.hidden = box.hidden = !points.length
      row.replaceChildren()
      points.forEach((p, i) => {
        const b = make('button', 'swatch', row, { type: 'button', ariaLabel: `Color ${i + 1}` })
        b.style.background = css(p.color)
        b.setAttribute('aria-pressed', i === chosen)
        b.addEventListener('click', () => {
          chosen = i
          this.show()
        })
      })
      if (!points.length) return
      editor.button(row, 'icon-btn mini', 'remove', 'Remove color', () => editor.change((s) => s.points.splice(chosen, 1)))
      const [l, c, h] = now().color
      const tracks = [[-60, -30, 0, 30, 60].map((d) => css([l, c, h + d])), [0, 1, 2].map((m) => css([l, c * m, h])), [-0.25, 0, 0.25].map((d) => css([l + d, c, h]))]
      inside.forEach((it, i) => {
        if (tracks[i]) it.range.style.setProperty('--track', `linear-gradient(to right, ${tracks[i]})`)
        it.show()
      })
    } })
  }

  #grading() {
    const { editor } = this
    const { el, parts } = this.sheets.grading
    const box = make('div', 'wheels', el)
    for (const [k, name] of WHEELS) {
      const one = make('div', '', box)
      const head = make('div', 'wheel-name', one)
      make('span', '', head, { textContent: name })
      const value = make('span', 'value', head)
      parts.push(wheel(one, name, () => editor.settings.grading[k], ([hue, strength], done) => editor.change((s) => (s.grading[k] = [hue, strength, s.grading[k][2]]), done)))
      parts.push(slider(one, { name: 'Lightness', min: -100, max: 100, step: 1, track: 'linear-gradient(to right, #1c1c1c, #808080, #f2f2f2)' }, () => editor.settings.grading[k][2], (v, done) => editor.change((s) => (s.grading[k][2] = v), done)))
      parts.push({ show: () => {
        const [hue, strength] = editor.settings.grading[k]
        value.textContent = strength ? `${hue}° ${strength}%` : ''
      } })
    }
    for (const s of SLIDERS.grading) parts.push(this.#slider(el, s))
  }

  #effects() {
    const { editor } = this
    const swatch = (parent, title, click) => {
      const b = make('button', 'swatch', parent, { type: 'button', title, ariaLabel: title })
      b.addEventListener('click', click)
      return b
    }
    this.#sliders('effects', {
      glow: (box) => [segments(box, GLOWS, () => editor.settings.glowKind, (k) => editor.change((s) => {
        s.glowKind = k
        s.glow ||= 50
      }))],
      gradient: (box) => {
        const use = (s, colors) => {
          s.gradientColors = [...colors]
          s.gradient ||= 100
        }
        const ready = make('div', 'gradients', box)
        const all = GRADIENTS.map(([, name, colors]) => {
          const b = swatch(ready, name, () => editor.change((s) => use(s, colors)))
          b.style.background = `linear-gradient(to right in oklab, ${colors})`
          return [b, colors]
        })
        const row = make('div', 'swatch-row', box)
        make('span', 'label', row, { textContent: 'Dark, middle and light' })
        const own = ['Dark parts', 'Middle', 'Light parts'].map((name, i) => swatch(row, name, async () => {
          const { color } = await editor.curio.ui.pickColor({ title: name, value: editor.settings.gradientColors[i] }).catch(() => ({}))
          if (color) editor.change((s) => use(s, s.gradientColors.map((c, j) => (j === i ? color.toLowerCase() : c))))
        }))
        return [{ show: () => {
          const { gradientColors } = editor.settings
          for (const [b, colors] of all) b.setAttribute('aria-pressed', same(colors, gradientColors))
          own.forEach((b, i) => (b.style.background = gradientColors[i]))
        } }, check(box, 'Keep lightness', () => editor.settings.gradientKeep, (v) => editor.change((s) => (s.gradientKeep = v)))]
      },
      accent: (box) => {
        const row = make('div', 'swatch-row', box)
        make('span', 'label', row, { textContent: 'Color that stays' })
        const b = swatch(row, 'Pick a color in the picture', () => editor.picking(editor.picks === 'accent' ? null : (place) => {
          const color = FOUR(polar(toLab(linear(editor.engine.toneAt(beforeMixer(editor.settings), place)))))
          editor.change((s) => Object.assign(s, { accentColor: color, accent: s.accent || 100 }))
        }, 'accent'))
        return [{ show: () => {
          b.style.background = css(editor.settings.accentColor)
          b.innerHTML = icon('picker', 14)
          b.classList.toggle('light', editor.settings.accentColor[0] > 0.65)
          b.setAttribute('aria-pressed', editor.picks === 'accent')
        } }]
      },
    })
  }
}
