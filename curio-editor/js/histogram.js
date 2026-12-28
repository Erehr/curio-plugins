// The histogram, drawn as in Curio's Inspector: thirds, and numbers that follow the pointer.
import { make } from './stage.js'

const BINS = 256
const HIGH = 84
const USED = 66
// the ends are often far higher than the rest, which would leave that flat
const ENDS = 6
const CLIP_WARN = 0.005
const DARK = { red: 'rgba(239,68,68,0.58)', green: 'rgba(34,197,94,0.58)', blue: 'rgba(59,130,246,0.58)', luma: ['rgba(203,213,225,0.72)', 'rgba(203,213,225,0.2)'], blend: 'screen' }
const LIGHT = { red: 'rgba(220,38,38,0.48)', green: 'rgba(22,163,74,0.48)', blue: 'rgba(37,99,235,0.48)', luma: ['rgba(51,65,85,0.68)', 'rgba(51,65,85,0.2)'], blend: 'multiply' }
const CHANNELS = ['red', 'green', 'blue']

const number = (v, digits) => v.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })
const percent = (v, digits = 0) => v.toLocaleString(undefined, { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits })
const peakOf = (counts) => Math.max(...counts.subarray(ENDS, BINS - ENDS)) || Math.max(...counts)

/** The height of each step from 0 to 1, red, green and blue by the highest of the three. */
export function heights(counts) {
  const peak = Math.max(...CHANNELS.map((k) => peakOf(counts[k])), 1)
  const scaled = (list, by) => Float32Array.from(list, (v) => Math.min(1, v / by))
  return { ...Object.fromEntries(CHANNELS.map((k) => [k, scaled(counts[k], peak)])), luma: scaled(counts.luma, Math.max(1, peakOf(counts.luma))) }
}
const smooth = (list, i) => (list[Math.max(0, i - 1)] + list[i] * 2 + list[Math.min(BINS - 1, i + 1)]) / 4
/** The outline of one channel in a box of `w` by `h`. */
export function outline(list, w, h, used = 1) {
  let d = `M0 ${h}`
  for (let i = 0; i < BINS; i++) d += `L${((i / (BINS - 1)) * w).toFixed(1)} ${(h - smooth(list, i) * h * used).toFixed(1)}`
  return `${d}L${w} ${h}Z`
}

/** The colors for the theme in use, which is light when its text is dark. */
export function look(el) {
  const ctx = new OffscreenCanvas(1, 1).getContext('2d')
  ctx.fillStyle = getComputedStyle(el).color
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return r + g + b < 384 ? LIGHT : DARK
}

export class Histogram {
  /** `mode` is `rgb` or `luma`. */
  constructor(parent, mode) {
    this.mode = mode
    const box = (this.box = make('div', 'histogram', parent))
    const zones = make('div', 'zones', box)
    for (const text of ['Shadows', 'Midtones', 'Highlights']) make('span', '', zones, { textContent: text })
    box.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 255 ${HIGH}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="luma" x1="0" y1="0" x2="0" y2="1"><stop offset="0"/><stop offset="1"/></linearGradient></defs><path class="thirds" d="M85 0V${HIGH}M170 0V${HIGH}"/>${[...CHANNELS, 'luma'].map((k) => `<path data-k="${k}"/>`).join('')}<path class="place"/></svg>`)
    this.paths = Object.fromEntries([...box.querySelectorAll('[data-k]')].map((p) => [p.dataset.k, p]))
    this.place = box.querySelector('.place')
    const numbers = make('div', 'numbers', parent)
    this.numbers = [0, 1, 2, 3].map(() => {
      const row = make('div', '', numbers)
      return [make('span', '', row), make('span', 'value', row)]
    })
    box.addEventListener('pointermove', (e) => {
      const r = box.getBoundingClientRect()
      this.at = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (BINS - 1)
      this.#tell()
    })
    box.addEventListener('pointerleave', () => {
      this.at = null
      this.#tell()
    })
    this.at = null
    this.recolor()
    window.addEventListener('curio-theme', () => this.recolor())
  }

  recolor() {
    const c = look(this.box)
    for (const k of CHANNELS) this.paths[k].style.cssText = `fill: ${c[k]}; mix-blend-mode: ${c.blend}`
    this.paths.luma.style.fill = 'url(#luma)'
    this.box.querySelectorAll('stop').forEach((stop, i) => (stop.style.stopColor = c.luma[i]))
  }

  setMode(mode) {
    this.mode = mode
    this.show(this.counts)
  }

  /** Shows `{ red, green, blue, luma, total }`, how often each step comes up, or nothing. */
  show(counts) {
    this.counts = counts
    this.goal = counts && heights(counts)
    this.waiting ??= requestAnimationFrame(() => this.#step())
    this.#tell()
  }

  /** Moves towards the new heights a little with each frame. */
  #step() {
    this.waiting = null
    let moving = false
    const at = this.goal && this.now && !matchMedia('(prefers-reduced-motion: reduce)').matches ? this.now : null
    if (at) for (const k in at) for (let i = 0; i < BINS; i++) {
      const away = this.goal[k][i] - at[k][i]
      const near = Math.abs(away) < 0.005
      at[k][i] = near ? this.goal[k][i] : at[k][i] + away * 0.34
      moving ||= !near
    }
    else this.now = this.goal && Object.fromEntries(Object.entries(this.goal).map(([k, list]) => [k, list.slice()]))
    for (const [k, path] of Object.entries(this.paths)) path.setAttribute('d', this.now && (k === 'luma') === (this.mode === 'luma') ? outline(this.now[k], BINS - 1, HIGH, USED / HIGH) : '')
    if (moving) this.waiting = requestAnimationFrame(() => this.#step())
  }

  #tell() {
    const c = this.counts
    this.place.setAttribute('d', c && this.at !== null ? `M${this.at} 0V${HIGH}` : '')
    let list = ['Mean', 'Median', 'Shadow clip', 'Highlight clip'].map((k) => [k, '-'])
    if (c && this.at !== null) {
      const i = Math.round(this.at)
      const high = (k) => percent(this.goal[k][i])
      list = [['Tone', `${i} / 255`], ['Luma', high('luma')]]
      if (this.mode === 'luma') list.push(['Pixels', percent(c.luma[i] / c.total, 2)], ['Cumulative', percent(c.luma.subarray(0, i + 1).reduce((a, b) => a + b, 0) / c.total, 1)])
      else list.push(['R / G', `${high('red')} / ${high('green')}`], ['Blue', high('blue')])
    } else if (c) {
      let [sum, so, median] = [0, 0, -1]
      for (let i = 0; i < BINS; i++) {
        sum += i * c.luma[i]
        so += c.luma[i]
        if (median < 0 && so >= c.total / 2) median = i
      }
      const [low, high] = [0, BINS - 1].map((i) => Math.max(...[...CHANNELS, 'luma'].map((k) => c[k][i])) / c.total)
      list = [['Mean', number(sum / c.total, 1)], ['Median', String(Math.max(median, 0))], ['Shadow clip', percent(low, 1), low >= CLIP_WARN], ['Highlight clip', percent(high, 1), high >= CLIP_WARN]]
    }
    list.forEach(([name, value, warn], i) => {
      const [k, v] = this.numbers[i]
      k.textContent = name
      v.textContent = value
      v.classList.toggle('warn', !!warn)
    })
  }
}
