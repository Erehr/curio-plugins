// Looks made of the editor's own settings, so each can be changed further. A look only sets what it names, so light and masks made before it stay.
import { table } from './curve.js'
import { clean, COLORS, copy, same, SLIDERS } from './settings.js'

const look = (id, name, settings) => ({ id, name, settings })
const s = (...points) => ({ all: points })
const mix = (values) => Object.fromEntries(COLORS.map(([k]) => [k, values[k] ?? [0, 0, 0]]))
/** Lightness of red, orange, yellow, green, aqua, blue, purple and magenta in black and white. */
const FILTERS = { none: [0, 0, 0, 0, 0, 0, 0, 0], portrait: [18, 26, 14, 0, -8, -14, 0, 8], red: [42, 30, 14, -26, -62, -78, -30, 18], orange: [24, 30, 20, -8, -36, -50, -22, 0], yellow: [8, 18, 26, 12, -18, -32, -20, -8], green: [-24, -4, 18, 40, 8, -22, -26, -26], blue: [-40, -32, -18, -6, 26, 48, 30, 6] }
/** The colored filters that black and white film was used with. */
export const GREY_FILTERS = [['none', 'None'], ['portrait', 'Portrait'], ['yellow', 'Yellow'], ['orange', 'Orange'], ['red', 'Red'], ['green', 'Green'], ['blue', 'Blue']].map(([k, name]) => [k, name, FILTERS[k]])

export const BUILT_IN = [
  ['Color', [
    look('vivid', 'Vivid', { contrast: 18, vibrance: 38, saturation: 6, clarity: 14, blacks: -8 }),
    look('soft', 'Soft', { contrast: -18, highlights: -28, shadows: 26, clarity: -22, vibrance: 8, temperature: 6 }),
    look('crisp', 'Crisp', { contrast: 12, clarity: 32, texture: 28, dehaze: 14, sharpen: 25, highlights: -20, shadows: 14 }),
    look('airy', 'Bright and airy', { exposure: 0.45, contrast: -14, highlights: -14, shadows: 34, whites: 14, vibrance: 14, saturation: -6, temperature: 5, clarity: -8 }),
    look('golden', 'Golden hour', { temperature: 30, tint: 5, highlights: -26, shadows: 18, vibrance: 20, grading: { shadows: [20, 12, 0], highlights: [42, 28, 0] } }),
    look('cold', 'Cold morning', { temperature: -26, tint: 4, contrast: 6, saturation: -12, shadows: 14, grading: { shadows: [220, 26, 0], highlights: [200, 10, 0] } }),
    look('teal', 'Teal and orange', { contrast: 14, vibrance: 14, grading: { shadows: [195, 38, -4], highlights: [32, 32, 0] }, mixer: mix({ aqua: [-8, 12, 0], blue: [-26, 4, -8], orange: [0, 14, 4] }) }),
    look('autumn', 'Autumn', { temperature: 12, contrast: 10, vibrance: 10, mixer: mix({ yellow: [-34, 14, -4], green: [-62, -12, -8], orange: [-10, 18, 0] }), grading: { shadows: [30, 14, -2], highlights: [48, 14, 0] } }),
    look('forest', 'Deep forest', { contrast: 12, highlights: -22, saturation: -8, mixer: mix({ yellow: [22, -22, -8], green: [18, -26, -20], aqua: [0, -10, -10] }), grading: { shadows: [165, 22, -3], highlights: [60, 10, 0] } }),
    look('pastel', 'Pastel', { contrast: -26, exposure: 0.2, shadows: 24, saturation: -18, vibrance: 14, fade: 26, grading: { shadows: [260, 12, 4], highlights: [340, 10, 0] } }),
    look('night', 'Night', { exposure: -0.35, contrast: 16, temperature: -18, saturation: -8, highlights: -18, vignette: -26, grading: { shadows: [225, 34, -6], midtones: [215, 12, 0], highlights: [45, 18, 0] } }),
  ]],
  ['Film', [
    look('faded', 'Faded film', { contrast: -4, saturation: -16, temperature: 7, fade: 55, grain: 24, grainSize: 30, grading: { shadows: [170, 14, 0], highlights: [45, 16, 0] } }),
    look('chrome', 'Slide film', { contrast: 26, saturation: 12, vibrance: 10, blacks: -14, clarity: 8, grain: 12, grainSize: 15, mixer: mix({ red: [4, 14, -6], blue: [6, 12, -14], green: [10, -8, -8] }) }),
    look('negative', 'Warm negative', { contrast: -6, highlights: -24, shadows: 20, temperature: 9, saturation: -6, vibrance: 10, fade: 18, grain: 18, grainSize: 24, grainColor: 30, mixer: mix({ orange: [-4, 4, 8], green: [-16, -18, 0], blue: [-14, -12, 6] }), grading: { shadows: [150, 8, 0], highlights: [48, 16, 0] } }),
    look('cool-negative', 'Cool negative', { contrast: 6, temperature: -10, tint: -6, saturation: -10, fade: 22, grain: 22, grainSize: 26, grainColor: 30, mixer: mix({ green: [16, -14, 0], blue: [-10, 6, -4] }), grading: { shadows: [185, 20, 0], highlights: [70, 10, 0] } }),
    look('cinema', 'Cinema', { contrast: 10, highlights: -30, saturation: -8, temperature: -5, fade: 14, grain: 16, grainSize: 28, glow: 34, glowKind: 'halo', glowSize: 55, glowFrom: 62, grading: { shadows: [192, 32, -3], midtones: [200, 6, 0], highlights: [36, 26, 0] } }),
    look('instant', 'Instant photo', { contrast: -10, temperature: 14, tint: -5, saturation: -8, fade: 48, vignette: -22, vignetteFeather: 70, grading: { shadows: [200, 16, 4], highlights: [50, 28, 0] } }),
    look('cross', 'Cross-processed', { contrast: 24, saturation: 10, curve: { red: [[0, 0], [0.25, 0.18], [0.75, 0.84], [1, 1]], green: [[0, 0.02], [0.3, 0.29], [0.7, 0.77], [1, 0.99]], blue: [[0, 0.13], [0.5, 0.48], [1, 0.87]] } }),
    look('leaking', 'Light leak', { contrast: -4, temperature: 6, fade: 24, grain: 22, grainSize: 30, leak: 78, leakPlace: 22, leakHue: 18 }),
  ]],
  ['Black and white', [
    look('mono', 'Black and white', { grey: true, contrast: 14, clarity: 14, greyMix: [6, 9, 4, 0, -6, -14, 0, 0] }),
    look('mono-portrait', 'Portrait', { grey: true, contrast: 6, clarity: -8, highlights: -14, shadows: 10, greyMix: FILTERS.portrait }),
    look('mono-sky', 'Dark sky', { grey: true, contrast: 20, clarity: 22, dehaze: 8, greyMix: FILTERS.red }),
    look('noir', 'Noir', { grey: true, contrast: 46, blacks: -20, clarity: 24, grain: 34, grainSize: 30, vignette: -34, greyMix: [0, 8, 0, 0, -20, -28, 0, 0] }),
    look('mono-matte', 'Matte', { grey: true, contrast: -6, shadows: 12, fade: 62, grain: 18, grainSize: 26, greyMix: [4, 8, 4, 0, -4, -10, 0, 0] }),
    look('mono-press', 'Pushed film', { grey: true, contrast: 34, whites: 14, texture: 14, grain: 62, grainSize: 46, grainRough: 78, greyMix: FILTERS.yellow }),
  ]],
  ['Toned', [
    look('sepia', 'Sepia', { grey: true, contrast: 6, fade: 22, gradient: 100, gradientColors: ['#1f140c', '#9a7450', '#f6e7cf'], gradientKeep: true }),
    look('cyanotype', 'Cyanotype', { grey: true, contrast: 16, gradient: 100, gradientColors: ['#071a33', '#3f7ba6', '#eef5f7'], gradientKeep: true }),
    look('selenium', 'Selenium', { grey: true, contrast: 18, clarity: 10, gradient: 100, gradientColors: ['#17121a', '#7d727c', '#f3eef0'], gradientKeep: true }),
    look('evening', 'Evening', { gradient: 62, gradientColors: ['#1d1a3a', '#b0566e', '#ffd9a0'], gradientKeep: true }),
    look('petrol', 'Petrol', { gradient: 60, gradientColors: ['#06222b', '#5f8583', '#f4d3a6'], gradientKeep: true }),
    look('duotone', 'Duotone', { gradient: 100, gradientColors: ['#160c2c', '#7f5aa8', '#fbe0ee'], gradientKeep: false, contrast: 12 }),
  ]],
  ['Mood', [
    look('dreamy', 'Dreamy', { contrast: -8, clarity: -20, highlights: -12, vibrance: 8, glow: 58, glowKind: 'soft', glowSize: 70, glowFrom: 38 }),
    look('misty', 'Misty', { contrast: -10, saturation: -14, dehaze: -18, temperature: -6, glow: 52, glowKind: 'mist', glowSize: 72 }),
    look('sunlit', 'Sunlit', { temperature: 16, highlights: -14, shadows: 12, vibrance: 10, glow: 44, glowKind: 'soft', glowSize: 85, glowFrom: 52, grading: { highlights: [44, 26, 0] } }),
    look('moody', 'Moody', { exposure: -0.25, contrast: 14, highlights: -34, saturation: -20, clarity: 12, vignette: -30, vignetteFeather: 80, vignetteKeep: 40, grading: { shadows: [205, 18, -4], highlights: [40, 10, -2] } }),
  ]],
]

const PARENTS = Object.fromEntries(Object.values(SLIDERS).flat().filter((x) => x.of).map((x) => [x.key, x.of]))
const FRACTIONS = Object.fromEntries(Object.values(SLIDERS).flat().map((x) => [x.key, x.step]))
const between = (a, b, t) => a + (b - a) * t
const whole = (v, step = 1) => Number((Math.round(v / step) * step).toFixed(2))

/** A curve between two others, through the places both have a point at. */
function curveBetween(a, b, t) {
  if (t === 1) return copy(b)
  const [from, to] = [table(a), table(b)]
  const places = [...new Set([...a, ...b].map(([x]) => x))].sort((x, y) => x - y).filter((x, i, all) => !i || x - all[i - 1] > 0.02 || x === 1)
  return places.slice(0, 16).map((x) => [x, whole(between(from(x), to(x), t), 0.001)].map((v) => Number(v.toFixed(3))))
}
const wheelBetween = ([h1, s1, l1], [h2, s2, l2], t) => {
  const at = (h, r) => [Math.cos((h * Math.PI) / 180) * r, Math.sin((h * Math.PI) / 180) * r]
  const [x, y] = at(h1, s1).map((v, i) => between(v, at(h2, s2)[i], t))
  const strength = whole(Math.hypot(x, y))
  return [strength ? whole((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 : h2, strength, whole(between(l1, l2, t))]
}

const known = clean({})
/** What a look sets. */
const named = ({ settings }) => {
  const keys = Object.keys(settings).filter((k) => k in known && k !== 'look' && k !== 'crop')
  // on its way to black and white a picture loses its colors bit by bit
  return settings.grey ? [...new Set([...keys, 'grey', 'greyMix', 'saturation', 'mixer'])] : keys
}

/** What a look makes of the settings it names, `before` it was chosen, at `strength` from 0 to 100. */
function made(l, strength, before) {
  const t = strength / 100
  const full = clean({ ...before, ...l.settings })
  const out = {}
  for (const k of named(l)) {
    const [a, b] = [before[k], full[k]]
    if (k === 'curve') out.curve = Object.fromEntries(Object.keys(b).map((c) => [c, curveBetween(a[c], b[c], t)]))
    else if (k === 'grading') out.grading = Object.fromEntries(Object.keys(b).map((w) => [w, wheelBetween(a[w], b[w], t)]))
    else if (k === 'mixer') out.mixer = Object.fromEntries(Object.keys(b).map((c) => [c, b[c].map((v, i) => whole(between(a[c][i], v, t)))]))
    else if (k === 'greyMix') out.greyMix = b.map((v, i) => whole(between(a[i], v, t)))
    else if (k === 'points') out.points = t ? b.map((p) => ({ ...p, shift: p.shift.map((v) => whole(v * t)) })) : copy(a)
    else if (k === 'masks') out.masks = t ? b.map((m) => ({ ...m, amount: whole(m.amount * t) })) : copy(a)
    // what refines something that was off has nothing to come from
    else if (typeof b === 'number' && !(PARENTS[k] && !before[PARENTS[k]] && t)) out[k] = whole(between(a, b, t), FRACTIONS[k])
    else out[k] = copy(t ? b : a)
  }
  if (full.grey && !before.grey && t < 1) {
    out.grey = false
    out.saturation = whole(between(before.saturation, -100, t))
    for (const [i, [k]] of COLORS.entries()) out.mixer[k][2] = whole(between(before.mixer[k][2], Math.max(-100, Math.min(100, full.greyMix[i] * 1.5)), t))
  }
  return out
}

/** The settings without the look in them. What was changed by hand since stays. */
export function without(now, find) {
  const l = now.look && find(now.look.id)
  if (!l) return { ...copy(now), look: null }
  const before = { ...clean({}), ...now.look.before }
  const was = made(l, now.look.strength, before)
  return { ...copy(now), ...copy(Object.fromEntries(Object.keys(was).filter((k) => same(now[k], was[k])).map((k) => [k, before[k]]))), look: null }
}

/** Whether the look is there as it was chosen. */
export function isOn(now, find) {
  const l = now.look && find(now.look.id)
  if (!l) return false
  const was = made(l, now.look.strength, { ...clean({}), ...now.look.before })
  return Object.keys(was).every((k) => same(now[k], was[k]))
}

/** The settings with a look in place of the one there was. */
export function applied(l, strength, now, find) {
  const base = without(now, find)
  const before = Object.fromEntries(named(l).map((k) => [k, base[k]]))
  return { ...base, ...made(l, strength, base), look: { id: l.id, strength, before } }
}
