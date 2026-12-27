// The settings of a picture: what there is, where each starts, and what the graphics card gets from them.
import { points, table } from './curve.js'

/** The colors of the mixer, by the hue each is shown in. */
export const COLORS = [['red', 'Red', 5], ['orange', 'Orange', 30], ['yellow', 'Yellow', 55], ['green', 'Green', 125], ['aqua', 'Aqua', 180], ['blue', 'Blue', 220], ['purple', 'Purple', 272], ['magenta', 'Magenta', 320]]
export const WHEELS = [['shadows', 'Shadows'], ['midtones', 'Midtones'], ['highlights', 'Highlights']]
export const CHANNELS = [['all', 'All'], ['red', 'Red'], ['green', 'Green'], ['blue', 'Blue']]

const slider = (key, name, more) => ({ key, name, min: -100, max: 100, step: 1, start: 0, ...more })
const amount = (key, name) => slider(key, name, { min: 0 })
/** The sliders of each section, in the order they are shown. */
export const SLIDERS = {
  light: [slider('exposure', 'Exposure', { min: -4, max: 4, step: 0.05 }), slider('contrast', 'Contrast'), slider('highlights', 'Highlights'), slider('shadows', 'Shadows'), slider('whites', 'Whites'), slider('blacks', 'Blacks')],
  color: [slider('temperature', 'Temperature'), slider('tint', 'Tint'), slider('vibrance', 'Vibrance'), slider('saturation', 'Saturation')],
  detail: [slider('texture', 'Texture'), slider('clarity', 'Clarity'), slider('dehaze', 'Dehaze'), amount('sharpen', 'Sharpening'), amount('noise', 'Noise'), amount('colorNoise', 'Color noise')],
  effects: [slider('vignette', 'Vignette'), slider('vignetteSize', 'Vignette size', { min: 0, start: 50 }), amount('grain', 'Grain'), slider('grainSize', 'Grain size', { min: 0, start: 25 })],
}

const straight = () => [[0, 0], [1, 1]]
/** The whole picture, upright: `x`, `y`, `w` and `h` are parts of its turned frame, `angle` is in degrees. */
export const WHOLE = { x: 0, y: 0, w: 1, h: 1, angle: 0, turns: 0, mirrored: false, ratio: 'free' }

export function defaults() {
  const out = { grey: false, curve: Object.fromEntries(CHANNELS.map(([k]) => [k, straight()])), mixer: Object.fromEntries(COLORS.map(([k]) => [k, [0, 0, 0]])), grading: Object.fromEntries(WHEELS.map(([k]) => [k, [0, 0, 0]])), gradingBalance: 0, crop: { ...WHOLE }, look: null }
  for (const list of Object.values(SLIDERS)) for (const s of list) out[s.key] = s.start
  return out
}
const START = JSON.stringify(defaults())
export const copy = (s) => structuredClone(s)
export const same = (a, b) => (a && b && typeof a === 'object' && typeof b === 'object' ? Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => same(a[k], b[k])) : a === b)
/** Whether nothing was changed, apart from which look is chosen. */
export const untouched = (s) => same({ ...s, look: null }, JSON.parse(START))

/** What belongs to each section, to reset it or to tell whether it was changed. */
export const PARTS = { ...Object.fromEntries(Object.entries(SLIDERS).map(([k, list]) => [k, list.map((s) => s.key)])), curve: ['curve'], mixer: ['mixer'], grading: ['grading', 'gradingBalance'], crop: ['crop'] }
PARTS.color.push('grey')
export const changedIn = (s, part) => {
  const start = JSON.parse(START)
  return PARTS[part].some((k) => !same(s[k], start[k]))
}
export function resetPart(s, part) {
  const start = defaults()
  for (const k of PARTS[part]) s[k] = start[k]
}

/** Settings from elsewhere, such as an earlier version, with anything unknown left out and anything missing added. */
export function clean(from) {
  const out = defaults()
  const number = (v, was, min = -Infinity, max = Infinity) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : was)
  for (const list of Object.values(SLIDERS)) for (const s of list) out[s.key] = number(from?.[s.key], s.start, s.min, s.max)
  out.grey = from?.grey === true
  out.gradingBalance = number(from?.gradingBalance, 0, -100, 100)
  for (const [k] of CHANNELS) if (Array.isArray(from?.curve?.[k])) out.curve[k] = points(from.curve[k])
  for (const [k] of COLORS) out.mixer[k] = out.mixer[k].map((was, i) => number(from?.mixer?.[k]?.[i], was, -100, 100))
  for (const [k] of WHEELS) out.grading[k] = out.grading[k].map((was, i) => number(from?.grading?.[k]?.[i], was, i ? -100 : 0, i ? 100 : 360))
  const c = from?.crop ?? {}
  Object.assign(out.crop, { x: number(c.x, 0, 0, 1), y: number(c.y, 0, 0, 1), w: number(c.w, 1, 0.01, 1), h: number(c.h, 1, 0.01, 1), angle: number(c.angle, 0, -45, 45), turns: number(c.turns, 0, 0, 3) | 0, mirrored: c.mirrored === true, ratio: typeof c.ratio === 'string' ? c.ratio : 'free' })
  if (typeof from?.look?.id === 'string') out.look = { id: from.look.id, strength: number(from.look.strength, 100, 0, 100) }
  return out
}

// in stops: gentle around the middle, with enough at the ends for the light of a bulb
const warm = (t) => 0.45 * t + 0.45 * t ** 3
const pink = (m) => 0.35 * m + 0.25 * m ** 3
const inverse = (f, wanted) => {
  let [lo, hi] = [-1, 1]
  for (let i = 0; i < 12; i++) {
    const v = (lo + hi) / 2
    if (f(v) < wanted) lo = v
    else hi = v
  }
  return (lo + hi) / 2
}
/** The balance that makes a color picked in the picture grey, as `[temperature, tint]`. `light` are its channels in linear light. */
export function neutral(light) {
  const [r, g, b] = light.map((v) => Math.log2(Math.max(v, 1e-4)))
  return [inverse(warm, (b - r) / 2), inverse(pink, g - (r + b) / 2)].map((v) => Math.round(v * 100))
}

function balance({ temperature, tint }) {
  const [t, m] = [warm(temperature / 100), pink(tint / 100)]
  const [r, g, b] = [2 ** t, 2 ** -m, 2 ** -t]
  // as light as before
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return [r / y, g / y, b / y]
}

/** Contrast, whites, blacks and the curve in one, from 0 to 1 and as the screen shows them. */
function toneOf({ contrast, whites, blacks, curve }) {
  const [c, w, b] = [contrast / 100, whites / 100, blacks / 100]
  const pivot = 0.46
  const drawn = table(curve.all)
  return (x) => {
    let v = x + w * 0.2 * x ** 3 + b * 0.15 * (1 - x) ** 4
    v = Math.min(1, Math.max(0, v))
    if (c > 0) {
      const power = 1 + 0.85 * c
      v = v < pivot ? pivot * (v / pivot) ** power : 1 - (1 - pivot) * ((1 - v) / (1 - pivot)) ** power
    } else if (c < 0) v += 0.5 * c * (v - pivot) * 4 * v * (1 - v)
    return drawn(v)
  }
}

const ENTRIES = 1024
/** The curves as numbers for a texture, or what was made before when nothing they come from changed. */
let last = null
function curvesOf(s) {
  const key = JSON.stringify([s.contrast, s.whites, s.blacks, s.curve])
  if (last?.key === key) return last
  const all = toneOf(s)
  const [r, g, b] = ['red', 'green', 'blue'].map((k) => table(s.curve[k]))
  const data = new Float32Array(ENTRIES * 4)
  for (let i = 0; i < ENTRIES; i++) data.set([all(i / (ENTRIES - 1)), ...[r, g, b].map((f) => f(i / (ENTRIES - 1)))], i * 4)
  const start = JSON.stringify(straight())
  const drawn = (k) => JSON.stringify(s.curve[k]) !== start
  return (last = { key, data, toned: !!(s.contrast || s.whites || s.blacks) || drawn('all'), channels: ['red', 'green', 'blue'].some(drawn) })
}

/** What the shader takes. `longest` is the longer side of the whole picture, so that what has a size looks the same in every picture. */
export function forShader(s, longest) {
  const c = curvesOf(s)
  const mix = (i) => Float32Array.from(COLORS, ([k]) => s.mixer[k][i] / 100)
  const wheels = Float32Array.from(WHEELS.flatMap(([k]) => {
    const [hue, strength, light] = s.grading[k]
    const turn = ((hue + 25) * Math.PI) / 180
    return [Math.cos(turn) * strength / 100, Math.sin(turn) * strength / 100, light / 100]
  }))
  return {
    curveData: c,
    values: {
      balance: balance(s), gain: 2 ** s.exposure, highlights: s.highlights / 100, shadows: s.shadows / 100, toned: c.toned, channels: c.channels,
      clarity: s.clarity / 100, textured: s.texture / 100, textureReach: Math.max(1, longest * 0.0011), dehaze: s.dehaze / 100, sharpen: s.sharpen / 100, quietLight: s.noise / 100, quietColor: s.colorNoise / 100,
      vibrance: s.vibrance / 100, saturation: s.saturation / 100, grey: s.grey, mixed: COLORS.some(([k]) => s.mixer[k].some(Boolean)), mixHue: mix(0), mixSaturation: mix(1), mixLight: mix(2),
      graded: WHEELS.some(([k]) => s.grading[k][1] || s.grading[k][2]), wheels, gradeBalance: s.gradingBalance / 100,
      vignette: s.vignette / 100, vignetteReach: (s.vignetteSize / 100) * 0.9 - 0.1, grain: s.grain / 100, grainSize: (longest / 3000) * (0.7 + s.grainSize / 25),
    },
  }
}

/** The size of a cropped picture, and what takes a place in it to one in the source, for a source of `w` by `h`. */
export function geometry({ x, y, w: cw, h: ch, angle, turns, mirrored }, w, h) {
  const [fw, fh] = turns % 2 ? [h, w] : [w, h]
  const size = [Math.max(1, Math.round(cw * fw)), Math.max(1, Math.round(ch * fh))]
  // a crop of whole pixels starts at one, so an unturned one keeps every pixel as it was
  const start = [Math.round(x * fw), Math.round(y * fh)]
  const a = (-angle * Math.PI) / 180
  const [cos, sin] = [Math.cos(a), Math.sin(a)]
  const into = (px, py) => {
    const [dx, dy] = [px + start[0] - fw / 2, py + start[1] - fh / 2]
    let [u, v] = [cos * dx - sin * dy, sin * dx + cos * dy]
    if (mirrored) u = -u
    for (let i = 0; i < turns; i++) [u, v] = [v, -u]
    return [u + w / 2, v + h / 2]
  }
  const [o, right, down] = [into(0, 0), into(1, 0), into(0, 1)]
  return { size, frame: [fw, fh], into, matrix: Float32Array.of(right[0] - o[0], right[1] - o[1], 0, down[0] - o[0], down[1] - o[1], 0, o[0], o[1], 1) }
}
