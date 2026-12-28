// The settings of a picture: what there is, where each starts, and what the graphics card gets from them.
import { flat, labOf } from './color.js'
import { points, table } from './curve.js'

/** The colors of the mixer, by the hue each is shown in. */
export const COLORS = [['red', 'Red', 5], ['orange', 'Orange', 30], ['yellow', 'Yellow', 55], ['green', 'Green', 125], ['aqua', 'Aqua', 180], ['blue', 'Blue', 220], ['purple', 'Purple', 272], ['magenta', 'Magenta', 320]]
/** Where the shader has the hue of each of them, in OKLCH and radians. */
export const BANDS = [0.506, 1.012, 1.885, 2.478, 3.403, 4.538, 5.236, 5.847]
export const WHEELS = [['shadows', 'Shadows'], ['midtones', 'Midtones'], ['highlights', 'Highlights'], ['all', 'Everywhere']]
export const CHANNELS = [['all', 'All'], ['red', 'Red'], ['green', 'Green'], ['blue', 'Blue']]

const slider = (key, name, more) => ({ key, name, min: -100, max: 100, step: 1, start: 0, ...more })
const amount = (key, name, more) => slider(key, name, { min: 0, ...more })
/** The sliders of each section, in the order they are shown. One with `of` refines the slider it names. */
export const SLIDERS = {
  light: [slider('exposure', 'Exposure', { min: -4, max: 4, step: 0.05 }), slider('contrast', 'Contrast'), slider('highlights', 'Highlights'), slider('midtones', 'Midtones'), slider('shadows', 'Shadows'), slider('whites', 'Whites'), slider('blacks', 'Blacks')],
  color: [slider('temperature', 'Temperature'), slider('tint', 'Tint'), slider('vibrance', 'Vibrance'), slider('saturation', 'Saturation')],
  mixer: [['red', 'Red'], ['green', 'Green'], ['blue', 'Blue']].flatMap(([k, name]) => [slider(`${k}Hue`, `${name}, hue`), slider(`${k}Saturation`, `${name}, saturation`)]),
  grading: [amount('gradingBlend', 'Blending', { start: 50 }), slider('gradingBalance', 'Balance')],
  detail: [slider('texture', 'Texture'), slider('clarity', 'Clarity'), slider('dehaze', 'Dehaze'), amount('sharpen', 'Sharpening'), slider('sharpenRadius', 'Radius', { of: 'sharpen', min: 0.5, max: 3, step: 0.1, start: 0.7 }), amount('sharpenMask', 'Edges only', { of: 'sharpen' }), amount('noise', 'Noise reduction'), amount('noiseDetail', 'Keep detail', { of: 'noise', start: 50 }), amount('colorNoise', 'Color noise reduction'), amount('fringes', 'Color fringes')],
  effects: [
    slider('vignette', 'Vignette'), amount('vignetteSize', 'Size', { of: 'vignette', start: 50 }), slider('vignetteRound', 'Roundness', { of: 'vignette' }), amount('vignetteFeather', 'Feather', { of: 'vignette', start: 50 }), amount('vignetteKeep', 'Keep highlights', { of: 'vignette' }),
    amount('grain', 'Grain'), amount('grainSize', 'Size', { of: 'grain', start: 25 }), amount('grainRough', 'Roughness', { of: 'grain', start: 50 }), amount('grainColor', 'Color', { of: 'grain' }),
    amount('glow', 'Glow'), amount('glowSize', 'Size', { of: 'glow', start: 50 }), amount('glowFrom', 'Bright areas only', { of: 'glow', start: 60 }),
    amount('fade', 'Fade'),
    amount('leak', 'Light leak'), slider('leakPlace', 'Position', { of: 'leak', min: 0, max: 360, start: 20 }), slider('leakHue', 'Color', { of: 'leak', min: 0, max: 360, start: 20 }),
    amount('gradient', 'Gradient map'),
    amount('accent', 'Color accent'), slider('accentRange', 'Range', { of: 'accent', min: 5, max: 100, start: 35 }),
  ],
}
/** What glows, and how. */
export const GLOWS = [['soft', 'Soft'], ['halo', 'Red halo'], ['mist', 'Mist']]
/** Colors for the dark, middle and light parts of a picture. */
export const GRADIENTS = [['sepia', 'Sepia', ['#1f140c', '#9a7450', '#f6e7cf']], ['cyanotype', 'Cyanotype', ['#071a33', '#3f7ba6', '#eef5f7']], ['selenium', 'Selenium', ['#17121a', '#7d727c', '#f3eef0']], ['evening', 'Evening', ['#1d1a3a', '#b0566e', '#ffd9a0']], ['petrol', 'Petrol', ['#06222b', '#5f8583', '#f4d3a6']], ['moss', 'Moss', ['#10190f', '#6d7d4b', '#efe9cf']], ['violet', 'Violet', ['#160c2c', '#7f5aa8', '#fbe0ee']], ['fire', 'Fire', ['#120406', '#c2411c', '#ffe58a']]]
export const POINTS_MOST = 4
export const MASKS_MOST = 8

/** The kinds of mask by their shape. `whole` has none: it only is where the picture has a color or lightness. */
export const MASK_KINDS = ['linear', 'radial', 'whole']
/** What a mask changes where it is. */
export const MASK_SLIDERS = [slider('exposure', 'Exposure', { min: -4, max: 4, step: 0.05 }), slider('contrast', 'Contrast'), slider('highlights', 'Highlights'), slider('shadows', 'Shadows'), slider('temperature', 'Temperature'), slider('tint', 'Tint'), slider('saturation', 'Saturation'), slider('texture', 'Texture'), slider('clarity', 'Clarity'), slider('dehaze', 'Dehaze')]
/** Where it is: `from` and `to` are lightness, `near` how far from its color it reaches. */
export const MASK_PLACE = [amount('amount', 'Amount', { start: 100 }), amount('feather', 'Feather', { start: 60 }), amount('from', 'Lightness from'), amount('to', 'Lightness to', { start: 100 }), amount('near', 'Range', { min: 5, start: 35 })]
/** A new mask. Places are parts of the source, `x`, `y` to `x2`, `y2` for a line and the middle of an ellipse, whose radii are parts of the longer side. */
export const newMask = (kind, more) => ({ kind, off: false, invert: false, x: 0.5, y: 0.5, x2: 0.5, y2: 0.8, rx: 0.2, ry: 0.2, turn: 0, color: null, ...Object.fromEntries([...MASK_PLACE, ...MASK_SLIDERS].map((s) => [s.key, s.start])), ...more })

const straight = () => [[0, 0], [1, 1]]
/** The whole picture, upright: `x`, `y`, `w` and `h` are parts of its turned frame, `angle` is in degrees. */
export const WHOLE = { x: 0, y: 0, w: 1, h: 1, angle: 0, vertical: 0, horizontal: 0, bend: 0, turns: 0, mirrored: false, ratio: 'free' }

export function defaults() {
  const out = { grey: false, greyMix: COLORS.map(() => 0), curve: Object.fromEntries(CHANNELS.map(([k]) => [k, straight()])), mixer: Object.fromEntries(COLORS.map(([k]) => [k, [0, 0, 0]])), points: [], grading: Object.fromEntries(WHEELS.map(([k]) => [k, [0, 0, 0]])), glowKind: 'soft', gradientColors: [...GRADIENTS[0][2]], gradientKeep: true, accentColor: [0.6, 0.18, 25], masks: [], crop: { ...WHOLE }, look: null }
  for (const list of Object.values(SLIDERS)) for (const s of list) out[s.key] = s.start
  return out
}
const START = JSON.stringify(defaults())
export const copy = (s) => structuredClone(s)
export const same = (a, b) => (a && b && typeof a === 'object' && typeof b === 'object' ? Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => same(a[k], b[k])) : a === b)
/** Whether nothing was changed, apart from which look is chosen. */
export const untouched = (s) => same({ ...s, look: null }, JSON.parse(START))

/** The sections, each with its name. */
export const SECTIONS = [['light', 'Light'], ['color', 'Color'], ['curve', 'Curve'], ['mixer', 'Color mixer'], ['grading', 'Color grading'], ['detail', 'Detail'], ['effects', 'Effects'], ['masks', 'Masks'], ['crop', 'Crop']]
/** What belongs to each section, to reset it or to tell whether it was changed. */
export const PARTS = { ...Object.fromEntries(Object.entries(SLIDERS).map(([k, list]) => [k, list.map((s) => s.key)])), curve: ['curve'], masks: ['masks'], crop: ['crop'] }
PARTS.color.push('grey')
PARTS.mixer.push('mixer', 'greyMix', 'points')
PARTS.grading.push('grading')
PARTS.effects.push('glowKind', 'gradientColors', 'gradientKeep', 'accentColor')
export const changedIn = (s, part) => {
  const start = JSON.parse(START)
  return PARTS[part].some((k) => !same(s[k], start[k]))
}
export function resetPart(s, part) {
  const start = defaults()
  for (const k of PARTS[part]) s[k] = start[k]
}
/** Only what belongs to these sections. */
export const partsOf = (s, parts) => copy(Object.fromEntries(parts.flatMap((p) => PARTS[p]).map((k) => [k, s[k]])))

const number = (v, was, min = -Infinity, max = Infinity) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : was)
const sliders = (list, from) => Object.fromEntries(list.map((s) => [s.key, number(from?.[s.key], s.start, s.min, s.max)]))
/** A color as `[lightness, chroma, hue]` in OKLCH, with the hue in degrees, or `was`. */
const color = (from, was) => (Array.isArray(from) && from.length === 3 && from.every(Number.isFinite) ? from.slice() : was)
const maskOf = (from) => ({ ...newMask(from.kind), ...sliders([...MASK_PLACE, ...MASK_SLIDERS], from), off: from.off === true, invert: from.invert === true, color: color(from.color, null), ...Object.fromEntries(['x', 'y', 'x2', 'y2'].map((k) => [k, number(from[k], 0.5, -2, 3)])), rx: number(from.rx, 0.2, 0.002, 4), ry: number(from.ry, 0.2, 0.002, 4), turn: number(from.turn, 0, -360, 360) })

/** Settings from elsewhere, such as an earlier version, with anything unknown left out and anything missing added. */
export function clean(from) {
  const out = defaults()
  for (const list of Object.values(SLIDERS)) Object.assign(out, sliders(list, from))
  out.grey = from?.grey === true
  for (const [k] of CHANNELS) if (Array.isArray(from?.curve?.[k])) out.curve[k] = points(from.curve[k])
  for (const [k] of COLORS) out.mixer[k] = out.mixer[k].map((was, i) => number(from?.mixer?.[k]?.[i], was, -100, 100))
  // black and white went by the lightness of the colors at first
  out.greyMix = COLORS.map(([k], i) => number(from?.greyMix ? from.greyMix[i] : out.grey ? out.mixer[k][2] : 0, 0, -100, 100))
  if (Array.isArray(from?.points)) out.points = from.points.filter((p) => color(p?.color)).slice(0, POINTS_MOST).map((p) => ({ color: p.color.slice(), shift: [0, 1, 2].map((i) => number(p.shift?.[i], 0, -100, 100)), range: number(p.range, 35, 5, 100) }))
  for (const [k] of WHEELS) out.grading[k] = out.grading[k].map((was, i) => number(from?.grading?.[k]?.[i], was, i > 1 ? -100 : 0, i ? 100 : 360))
  if (GLOWS.some(([k]) => k === from?.glowKind)) out.glowKind = from.glowKind
  if (from?.gradientColors?.length === 3 && from.gradientColors.every((c) => /^#[0-9a-f]{6}$/i.test(c))) out.gradientColors = [...from.gradientColors]
  out.gradientKeep = from?.gradientKeep !== false
  out.accentColor = color(from?.accentColor, out.accentColor)
  if (Array.isArray(from?.masks)) out.masks = from.masks.filter((m) => MASK_KINDS.includes(m?.kind)).slice(0, MASKS_MOST).map(maskOf)
  const c = from?.crop ?? {}
  Object.assign(out.crop, { x: number(c.x, 0, 0, 1), y: number(c.y, 0, 0, 1), w: number(c.w, 1, 0.01, 1), h: number(c.h, 1, 0.01, 1), angle: number(c.angle, 0, -45, 45), vertical: number(c.vertical, 0, -100, 100), horizontal: number(c.horizontal, 0, -100, 100), bend: number(c.bend, 0, -100, 100), turns: number(c.turns, 0, 0, 3) | 0, mirrored: c.mirrored === true, ratio: typeof c.ratio === 'string' ? c.ratio : 'free' })
  if (typeof from?.look?.id === 'string') {
    const before = clean({ ...from.look.before, look: null })
    out.look = { id: from.look.id, strength: number(from.look.strength, 100, 0, 100), before: Object.fromEntries(Object.keys(from.look.before ?? {}).filter((k) => k in before && k !== 'look').map((k) => [k, before[k]])) }
  }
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

/** Contrast, midtones, whites, blacks and the curve in one, from 0 to 1 and as the screen shows them. */
function toneOf({ contrast, midtones, whites, blacks, curve }) {
  const [c, w, b] = [contrast / 100, whites / 100, blacks / 100]
  const middle = 2 ** (-midtones / 100)
  const pivot = 0.46
  const drawn = table(curve.all)
  return (x) => {
    let v = x + w * 0.2 * x ** 3 + b * 0.15 * (1 - x) ** 4
    v = Math.min(1, Math.max(0, v))
    if (midtones) v **= middle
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
  const key = JSON.stringify([s.contrast, s.midtones, s.whites, s.blacks, s.curve])
  if (last?.key === key) return last
  const all = toneOf(s)
  const [r, g, b] = ['red', 'green', 'blue'].map((k) => table(s.curve[k]))
  const data = new Float32Array(ENTRIES * 4)
  for (let i = 0; i < ENTRIES; i++) data.set([all(i / (ENTRIES - 1)), ...[r, g, b].map((f) => f(i / (ENTRIES - 1)))], i * 4)
  const start = JSON.stringify(straight())
  const drawn = (k) => JSON.stringify(s.curve[k]) !== start
  return (last = { key, data, toned: !!(s.contrast || s.midtones || s.whites || s.blacks) || drawn('all'), channels: ['red', 'green', 'blue'].some(drawn) })
}

/** What takes the channels in linear light when the primary colors are moved. Each row adds up to 1, so greys stay. */
function primaries(s) {
  const columns = ['red', 'green', 'blue'].map((k, i) => {
    const [hue, more] = [s[`${k}Hue`] / 100, s[`${k}Saturation`] / 100]
    // the next color round the wheel comes in for a positive hue, the one before it for a negative
    const c = [0, 0, 0]
    c[i] = 1
    c[(i + 1) % 3] += 0.32 * Math.max(hue, 0)
    c[(i + 2) % 3] += 0.32 * Math.max(-hue, 0)
    const grey = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    return c.map((v) => grey + (v - grey) * (1 + (more < 0 ? 0.9 : 0.45) * more))
  })
  const rows = [0, 1, 2].map((r) => columns.map((c) => c[r]))
  const even = rows.map((row) => row.map((v) => v / row.reduce((a, b) => a + b)))
  return Float32Array.from([0, 1, 2].flatMap((c) => even.map((row) => row[c])))
}

const wheelOf = ([hue, strength, light]) => {
  const turn = ((hue + 25) * Math.PI) / 180
  return [(Math.cos(turn) * strength) / 100, (Math.sin(turn) * strength) / 100, light / 100]
}

/** The masks, by what each value of all of them is called in the shader. */
function masksFor(s, longest, only) {
  const list = s.masks.filter((m) => !m.off)
  const red = s.masks[only]
  const all = (count, of) => Float32Array.from(Array.from({ length: MASKS_MOST }, (_, i) => (list[i] ? of(list[i]) : Array(count).fill(0))).flat())
  return {
    masks: list.length, overlay: red ? list.indexOf(red) : -1,
    maskKind: Int32Array.from({ length: MASKS_MOST }, (_, i) => (list[i] ? MASK_KINDS.indexOf(list[i].kind) : 0)),
    maskLine: all(4, (m) => [m.x, m.y, m.x2, m.y2]),
    maskRound: all(4, (m) => [m.rx * longest, m.ry * longest, (m.turn * Math.PI) / 180, m.feather / 100]),
    maskRange: all(4, (m) => [m.from / 100, m.to / 100, m.amount / 100, m.invert ? 1 : 0]),
    maskColor: all(4, (m) => (m.color ? [...flat(m.color), m.near / 100] : [0, 0, 0, 0])),
    maskBalance: all(3, (m) => balance(m).map(Math.log2)),
    maskLight: all(4, (m) => [m.exposure, m.contrast / 100, m.highlights / 100, m.shadows / 100]),
    maskDetail: all(4, (m) => [m.saturation / 100, m.texture / 100, m.clarity / 100, m.dehaze / 100]),
  }
}

/** What the shader takes. `longest` is the longer side of the whole picture, so that what has a size looks the same in every picture, and `only` which mask to show in red. */
export function forShader(s, longest, only) {
  const c = curvesOf(s)
  const mix = (i) => Float32Array.from(COLORS, ([k], j) => (s.grey ? (i === 2 ? s.greyMix[j] * 1.5 : 0) : s.mixer[k][i]) / 100)
  const mixes = [0, 1, 2].map(mix)
  const four = (of) => Float32Array.from(Array.from({ length: POINTS_MOST }, (_, i) => (s.points[i] ? of(s.points[i]) : [0, 0, 0, 0])).flat())
  const [round, feather] = [s.vignetteRound / 100, s.vignetteFeather / 50]
  return {
    curveData: c,
    values: {
      balance: balance(s), gain: 2 ** s.exposure, highlights: s.highlights / 100, shadows: s.shadows / 100, toned: c.toned, channels: c.channels,
      calibrated: ['red', 'green', 'blue'].some((k) => s[`${k}Hue`] || s[`${k}Saturation`]), primaries: primaries(s),
      clarity: s.clarity / 100, textured: s.texture / 100, textureReach: Math.max(1, longest * 0.0011), dehaze: s.dehaze / 100, sharpen: s.sharpen / 100, sharpenReach: s.sharpenRadius, sharpenMask: s.sharpenMask / 100,
      quietLight: s.noise / 100, quietDetail: s.noiseDetail / 100, quietColor: s.colorNoise / 100, fringes: s.fringes / 100,
      vibrance: s.vibrance / 100, saturation: s.saturation / 100, grey: s.grey, mixed: mixes.some((list) => list.some(Boolean)), mixHue: mixes[0], mixSaturation: mixes[1], mixLight: mixes[2],
      points: s.points.length, pointAt: four((p) => [...flat(p.color), p.range / 100]), pointShift: four((p) => [...p.shift.map((v) => v / 100), 0]),
      graded: WHEELS.some(([k]) => s.grading[k][1] || s.grading[k][2]), wheels: Float32Array.from(WHEELS.flatMap(([k]) => wheelOf(s.grading[k]))), gradeBalance: s.gradingBalance / 100, gradeBlend: 0.3 + (1.4 * s.gradingBlend) / 100,
      gradient: s.gradient / 100, gradientColors: Float32Array.from(s.gradientColors.flatMap(labOf)), gradientKeep: s.gradientKeep, accent: s.accent / 100, accentAt: [...flat(s.accentColor), s.accentRange / 100],
      vignette: s.vignette / 100, vignetteReach: (s.vignetteSize / 100) * 0.9 - 0.1, vignetteWidth: Math.max(0.02, 0.9 * feather), vignetteRound: round, vignetteKeep: s.vignetteKeep / 100,
      grain: s.grain / 100, grainSize: (longest / 3000) * (0.7 + s.grainSize / 25), grainRough: s.grainRough / 100, grainColor: s.grainColor / 100,
      glow: s.glow / 100, glowKind: GLOWS.findIndex(([k]) => k === s.glowKind), fade: s.fade / 100, leak: s.leak / 100, leakPlace: (s.leakPlace * Math.PI) / 180, leakColor: flat([0.68, 0.2, s.leakHue + 25]),
      bend: s.crop.bend / 100, ...masksFor(s, longest, only),
    },
  }
}
/** What a glow is made from: the picture without what comes after it. */
export const beforeGlow = (s) => ({ ...s, glow: 0, grain: 0, vignette: 0, fade: 0, leak: 0, sharpen: 0, texture: 0, noise: 0, colorNoise: 0, look: null })
/** The picture as the mixer finds it. */
export const beforeMixer = (s) => ({ ...beforeGlow(s), grey: false, points: [], ...Object.fromEntries(['mixer', 'grading', 'gradient', 'accent', 'vibrance', 'saturation'].map((k) => [k, JSON.parse(START)[k]])) })

const times = (a, b) => [0, 1, 2].map((r) => [0, 1, 2].map((c) => a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c]))
const inverted = ([[a, b, c], [d, e, f], [g, h, i]]) => {
  const by = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)
  return [[e * i - f * h, c * h - b * i, b * f - c * e], [f * g - d * i, a * i - c * g, c * d - a * f], [d * h - e * g, b * g - a * h, a * e - b * d]].map((row) => row.map((v) => v / by))
}
const place = (m, x, y) => {
  const [u, v, w] = m.map((row) => row[0] * x + row[1] * y + row[2])
  return w === 1 ? [u, v] : [u / w, v / w]
}
/** How much further from the middle a place lies once lines are bent, for its distance in halves of the diagonal. As in the shader. */
export const bending = (bend, w, h) => {
  const k = bend * 0.35
  const end = 1 + k * (k < 0 ? Math.min(w, h) ** 2 / (w * w + h * h) : 1)
  return (far) => (1 + k * far * far) / end
}

/** The size of a cropped picture, and what takes a place in it to one in the source and back, for a source of `w` by `h`. */
export function geometry({ x, y, w: cw, h: ch, angle, vertical = 0, horizontal = 0, bend = 0, turns, mirrored }, w, h) {
  const [fw, fh] = turns % 2 ? [h, w] : [w, h]
  const size = [Math.max(1, Math.round(cw * fw)), Math.max(1, Math.round(ch * fh))]
  // a crop of whole pixels starts at one, so an unturned one keeps every pixel as it was
  const start = [Math.round(x * fw), Math.round(y * fh)]
  const a = (-angle * Math.PI) / 180
  const [cos, sin] = [Math.cos(a), Math.sin(a)]
  let m = [[1, 0, start[0] - fw / 2], [0, 1, start[1] - fh / 2], [0, 0, 1]]
  m = times([[cos, -sin, 0], [sin, cos, 0], [0, 0, 1]], m)
  if (vertical || horizontal) m = times([[1, 0, 0], [0, 1, 0], [(horizontal / 100) * (0.7 / fw), (vertical / 100) * (0.7 / fh), 1]], m)
  if (mirrored) m = times([[-1, 0, 0], [0, 1, 0], [0, 0, 1]], m)
  for (let i = 0; i < turns; i++) m = times([[0, 1, 0], [-1, 0, 0], [0, 0, 1]], m)
  m = times([[1, 0, w / 2], [0, 1, h / 2], [0, 0, 1]], m)
  const back = inverted(m)
  const more = bend ? bending(bend / 100, w, h) : null
  const half = Math.hypot(w, h) / 2
  const into = (px, py) => {
    const at = place(m, px, py)
    if (!more) return at
    const [dx, dy] = [at[0] - w / 2, at[1] - h / 2]
    const by = more(Math.hypot(dx, dy) / half)
    return [w / 2 + dx * by, h / 2 + dy * by]
  }
  const outOf = (sx, sy) => {
    if (!more) return place(back, sx, sy)
    const [dx, dy] = [sx - w / 2, sy - h / 2]
    const far = Math.hypot(dx, dy) / half
    let was = far
    for (let i = 0; i < 12; i++) was = far / more(was)
    const by = far ? was / far : 1
    return place(back, w / 2 + dx * by, h / 2 + dy * by)
  }
  return { size, frame: [fw, fh], into, outOf, matrix: Float32Array.from([0, 1, 2].flatMap((c) => m.map((row) => row[c]))) }
}
