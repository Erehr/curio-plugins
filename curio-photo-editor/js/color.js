// Colors in OKLab and OKLCH, as the shader counts them.
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const decode = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const encode = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)

/** From linear light. */
export function toLab(c) {
  const m = [[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]].map((row) => Math.cbrt(dot(row, c)))
  return [[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]].map((row) => dot(row, m))
}
export function fromLab([l, a, b]) {
  const m = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3)
  return [[4.0767416621, -3.3077115913, 0.2309699292], [-1.2684380046, 2.6097574011, -0.3413193965], [-0.0041960863, -0.7034186147, 1.7076147010]].map((row) => dot(row, m))
}
export const labOf = (hex) => toLab([1, 3, 5].map((i) => decode(parseInt(hex.slice(i, i + 2), 16) / 255)))
/** Red, green and blue from 0 to 255, as the screen shows them. */
export const shown = (lab) => fromLab(lab).map((v) => Math.round(encode(Math.min(1, Math.max(0, v))) * 255))

const radians = (degrees) => (degrees * Math.PI) / 180
export const polar = ([l, a, b]) => [l, Math.hypot(a, b), ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360]
export const flat = ([l, c, h]) => [l, c * Math.cos(radians(h)), c * Math.sin(radians(h))]
export const css = (lch) => `rgb(${shown(flat(lch)).join(' ')})`
export const linear = (rgb) => rgb.map((v) => decode(v / 255))
