// Which photos share a pin: only those whose pins would lie on each other at the map's zoom.

/** How far a pin's tail reaches below its picture. */
export const TAIL = 6
/** The zoom groups are made for goes in steps of this, so pins don't regroup with every small move. */
const STEP = 0.25
const KEPT = 12
// joined pins stand in their middle, where they can come to lie on others
const PASSES = 8
// the world's width at zoom 0, as MapLibre has it
const WORLD = 512

const acrossOf = (lon) => (lon + 180) / 360
const downOf = (lat) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2
const latOf = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI

export class Groups {
  /** `photos` are `[{ lat, lon }]`, the first in a group standing for it. Closer than `closest` nothing parts. */
  constructor(photos, size, closest) {
    this.singles = photos.map((p, at) => ({ x: acrossOf(p.lon), y: downOf(p.lat), lon: p.lon, lat: p.lat, at, photos: [at] }))
    Object.assign(this, { size, closest, made: new Map() })
  }

  /** The groups at a zoom, each with its place, its first photo as `at` and all of them as `photos`. */
  at(zoom) {
    const step = Math.min(this.closest, Math.round(zoom / STEP) * STEP)
    let groups = this.made.get(step)
    if (!groups) {
      groups = joined(this.singles, step, this.size)
      if (this.made.size >= KEPT) this.made.delete(this.made.keys().next().value)
      this.made.set(step, groups)
    }
    return groups
  }

  /** The zoom past `zoom` at which a group parts, or null when it never does. */
  parting(group, zoom) {
    const some = group.photos.map((at) => this.singles[at])
    const across = spread(some.map((p) => p.x))
    const down = spread(some.map((p) => p.y))
    // up to there one pin covers all of them
    const covered = Math.log2(Math.min(this.size / across, (this.size + TAIL) / down) / WORLD)
    for (let step = Math.ceil(Math.max(zoom + STEP / 2, covered) / STEP) * STEP; step <= this.closest; step += STEP) if (joined(some, step, this.size).length > 1) return step
    return null
  }
}

function spread(list) {
  let [least, most] = [Infinity, -Infinity]
  for (const v of list) [least, most] = [Math.min(least, v), Math.max(most, v)]
  return most - least
}

function joined(groups, zoom, size) {
  const world = WORLD * 2 ** zoom
  for (let pass = 0; pass < PASSES; pass++) {
    const fewer = joinedOnce(groups, size / world, (size + TAIL) / world)
    if (fewer.length === groups.length) break
    groups = fewer
  }
  return groups
}

const ROW = 2 ** 25
/** Each group takes in those after it whose pins, `w` by `h`, would lie on its own. */
function joinedOnce(groups, w, h) {
  const cells = new Map()
  groups.forEach((g, i) => {
    const cell = Math.floor(g.x / w) * ROW + Math.floor(g.y / h)
    const there = cells.get(cell)
    if (there) there.push(i)
    else cells.set(cell, [i])
  })
  const taken = new Uint8Array(groups.length)
  const out = []
  groups.forEach((g, i) => {
    if (taken[i]) return
    taken[i] = 1
    const all = [g]
    const cell = Math.floor(g.x / w) * ROW + Math.floor(g.y / h)
    for (const near of [-ROW - 1, -ROW, -ROW + 1, -1, 0, 1, ROW - 1, ROW, ROW + 1]) {
      for (const j of cells.get(cell + near) ?? []) {
        if (taken[j] || Math.abs(groups[j].x - g.x) >= w || Math.abs(groups[j].y - g.y) >= h) continue
        taken[j] = 1
        all.push(groups[j])
      }
    }
    out.push(all.length > 1 ? join(all) : g)
  })
  return out
}

function join(all) {
  let [x, y, count] = [0, 0, 0]
  for (const g of all) {
    x += g.x * g.photos.length
    y += g.y * g.photos.length
    count += g.photos.length
  }
  x /= count
  y /= count
  return { x, y, lon: x * 360 - 180, lat: latOf(y), at: all[0].at, photos: all.flatMap((g) => g.photos) }
}
