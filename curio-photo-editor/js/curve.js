// A curve through points that never turns back between them (monotone cubic, after Fritsch and Carlson).
/** Points in order, inside the square, with one at each end. */
export function points(list) {
  const kept = list.filter((p) => Array.isArray(p) && p.every(Number.isFinite)).map((p) => p.slice(0, 2).map((v) => Math.min(1, Math.max(0, v)))).sort((a, b) => a[0] - b[0]).filter((p, i, all) => !i || p[0] - all[i - 1][0] > 0.004)
  return kept.length > 1 ? kept.slice(0, 16) : [[0, 0], [1, 1]]
}

/** The height of the curve at any place from 0 to 1. */
export function table(list) {
  const p = points(list)
  const n = p.length
  const slope = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0]))
  const m = p.map((_, i) => (i === 0 ? slope[0] : i === n - 1 ? slope[n - 2] : slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2))
  for (let i = 0; i < n - 1; i++) {
    if (!slope[i]) {
      m[i] = m[i + 1] = 0
      continue
    }
    const [a, b] = [m[i] / slope[i], m[i + 1] / slope[i]]
    const far = a * a + b * b
    if (far > 9) [m[i], m[i + 1]] = [(3 * a * slope[i]) / Math.sqrt(far), (3 * b * slope[i]) / Math.sqrt(far)]
  }
  return (x) => {
    if (x <= p[0][0]) return p[0][1]
    if (x >= p[n - 1][0]) return p[n - 1][1]
    let i = 0
    while (x > p[i + 1][0]) i++
    const w = p[i + 1][0] - p[i][0]
    const t = (x - p[i][0]) / w
    return (1 + 2 * t) * (1 - t) ** 2 * p[i][1] + t * (1 - t) ** 2 * w * m[i] + t * t * (3 - 2 * t) * p[i + 1][1] + t * t * (t - 1) * w * m[i + 1]
  }
}
