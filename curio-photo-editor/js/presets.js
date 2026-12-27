// Looks made of the editor's own settings, so each can be changed further.
import { clean, defaults } from './settings.js'

const look = (id, name, settings) => ({ id, name, settings })
const s = (points) => ({ all: points })
export const BUILT_IN = [
  look('vivid', 'Vivid', { contrast: 18, vibrance: 38, saturation: 6, clarity: 14, blacks: -8 }),
  look('soft', 'Soft', { contrast: -18, highlights: -28, shadows: 26, clarity: -22, vibrance: 8, temperature: 6 }),
  look('crisp', 'Crisp', { contrast: 12, clarity: 32, texture: 28, dehaze: 14, sharpen: 25, highlights: -20, shadows: 14 }),
  look('golden', 'Golden hour', { temperature: 30, tint: 5, highlights: -26, shadows: 18, vibrance: 20, grading: { shadows: [20, 12, 0], highlights: [42, 28, 0] } }),
  look('cold', 'Cold morning', { temperature: -26, tint: 4, contrast: 6, saturation: -12, shadows: 14, grading: { shadows: [220, 26, 0], highlights: [200, 10, 0] } }),
  look('teal', 'Teal and orange', { contrast: 14, vibrance: 14, grading: { shadows: [195, 38, -4], highlights: [32, 32, 0] }, mixer: { aqua: [-8, 12, 0], blue: [-26, 4, -8], orange: [0, 14, 4] } }),
  look('faded', 'Faded film', { contrast: -8, saturation: -16, grain: 24, grainSize: 30, temperature: 7, curve: s([[0, 0.09], [0.28, 0.27], [0.72, 0.76], [1, 0.95]]), grading: { shadows: [170, 14, 0], highlights: [45, 16, 0] } }),
  look('chrome', 'Slide film', { contrast: 26, saturation: 12, vibrance: 10, blacks: -14, clarity: 8, grain: 12, grainSize: 15, mixer: { red: [4, 14, -6], blue: [6, 12, -14], green: [10, -8, -8] } }),
  look('night', 'Night', { exposure: -0.35, contrast: 16, temperature: -18, saturation: -8, highlights: -18, vignette: -26, grading: { shadows: [225, 34, -6], midtones: [215, 12, 0], highlights: [45, 18, 0] } }),
  look('mono', 'Black and white', { grey: true, contrast: 16, clarity: 14, mixer: { red: [0, 0, 8], orange: [0, 0, 12], blue: [0, 0, -18], aqua: [0, 0, -8] } }),
  look('noir', 'Noir', { grey: true, contrast: 46, blacks: -20, clarity: 24, grain: 34, grainSize: 30, vignette: -34, mixer: { blue: [0, 0, -36], orange: [0, 0, 10] } }),
  look('sepia', 'Sepia', { grey: true, contrast: 4, curve: s([[0, 0.05], [0.5, 0.52], [1, 0.97]]), grading: { shadows: [28, 34, 0], midtones: [34, 34, 0], highlights: [42, 22, 0] } }),
]

const between = (a, b, t) => {
  if (typeof b === 'number' && typeof a === 'number') return a + (b - a) * t
  if (Array.isArray(b) && Array.isArray(a) && a.length === b.length) return b.map((v, i) => between(a[i], v, t))
  if (b && a && typeof b === 'object' && !Array.isArray(b)) return Object.fromEntries(Object.keys(b).map((k) => [k, between(a[k], b[k], t)]))
  return b
}
// a curve is weaker by lying nearer to the straight line, a wheel by its strength alone
const curveAt = (points, t) => points.map(([x, y]) => [x, x + (y - x) * t])

/** The settings of a look at `strength`, from 0 to 100, for a picture that keeps its crop. */
export function applied({ id, settings }, strength, crop) {
  const start = defaults()
  const full = clean(settings)
  const t = strength / 100
  const out = between(start, full, t)
  for (const k of Object.keys(full.curve)) out.curve[k] = curveAt(full.curve[k], t)
  for (const k of Object.keys(full.grading)) out.grading[k][0] = full.grading[k][0]
  out.grey = full.grey && t > 0
  // a table lookup needs no fractions, and the sliders show none
  for (const [k, v] of Object.entries(out)) if (typeof v === 'number' && k !== 'exposure') out[k] = Math.round(v)
  out.exposure = Math.round(out.exposure * 20) / 20
  for (const list of [...Object.values(out.mixer), ...Object.values(out.grading)]) list.forEach((v, i) => (list[i] = Math.round(v)))
  return { ...out, crop: structuredClone(crop), look: { id, strength } }
}
