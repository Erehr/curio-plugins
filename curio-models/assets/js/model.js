// What the pages work out about a model without three.js.

// formats made by CAD programs and slicers, where Z points up as on a print bed
const Z_UP = new Set(['stl', '3mf', 'ply'])

/** The axis the file stands on: `up` when chosen, else Z for the formats of CAD programs and slicers, Y for the rest. */
export const upAxis = (ext, up = 'auto') => (up === 'y' || up === 'z' ? up : Z_UP.has(ext.toLowerCase()) ? 'z' : 'y')

/** What a zip's entries unpack to, from its central directory; 0 when there is none to read. */
export function unzippedSize(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 65535); at--) {
    if (v.getUint32(at, true) !== 0x06054b50) continue
    let entry = v.getUint32(at + 16, true)
    const count = v.getUint16(at + 10, true)
    let total = 0
    for (let i = 0; i < count && entry + 46 <= bytes.length; i++) {
      if (v.getUint32(entry, true) !== 0x02014b50) break
      total += v.getUint32(entry + 24, true)
      entry += 46 + v.getUint16(entry + 28, true) + v.getUint16(entry + 30, true) + v.getUint16(entry + 32, true)
    }
    return total
  }
  return 0
}

/** The camera's direction from the model's centre in its first view: from above, the front and the left. */
export const HOME = [-1.5, 2, 3]

/** How far from the centre the eye sits for a sphere of `radius` to fill a square view of `fov` degrees. */
export const fitDistance = (radius, fov) => radius / Math.sin((fov * Math.PI) / 360)

/**
 * The square a model's drawing is cut to: around its opaque pixels in an `size` x `size` picture's `alpha`, with `margin` of the picture's size on each side; null when nothing was drawn.
 */
export function squareAround(alpha, size, margin) {
  let [x0, y0, x1, y1] = [size, size, -1, -1]
  for (let y = 0; y < size; y++) {
    const row = y * size
    for (let x = 0; x < size; x++) {
      if (alpha[row + x] > 8) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  if (x1 < 0) return null
  const side = Math.max(x1 - x0 + 1, y1 - y0 + 1) / (1 - 2 * margin)
  return { x: (x0 + x1 + 1) / 2 - side / 2, y: (y0 + y1 + 1) / 2 - side / 2, side }
}

/** A round length near `v`: 1, 2 or 5 times a power of ten. */
export function niceStep(v) {
  if (!(v > 0) || !Number.isFinite(v)) return 1
  const p = 10 ** Math.floor(Math.log10(v))
  const f = v / p
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p
}

/** The floor grid for a model `size` across: its cell and its side, a round number of cells about twice the model. */
export function gridFor(size) {
  const cell = niceStep(size / 8)
  const cells = Math.max(4, 2 * Math.ceil((size * 1.25) / cell))
  return { cell, side: cell * cells, cells }
}

/**
 * The area, volume and distinct corners (`points`) of triangles given as `positions` (x, y, z per corner) and `index` (three corners a triangle, or null for corners in order), and whether they close a solid: every edge shared by two triangles running opposite ways, corners within a millionth of the model's size counted as one, since a seam's two sides seldom land on exactly the same number.
 * The volume is told only of a closed solid, as the sum of the tetrahedra from the origin.
 */
export function solidOf(positions, index) {
  const n = index ? index.length : Math.floor(positions.length / 3)
  if (n < 3 || positions.length < 9) return { area: 0, volume: null, closed: false, points: 0 }
  let lo0 = Infinity, lo1 = Infinity, lo2 = Infinity
  let hi0 = -Infinity, hi1 = -Infinity, hi2 = -Infinity
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2]
    if (x < lo0) lo0 = x
    if (x > hi0) hi0 = x
    if (y < lo1) lo1 = y
    if (y > hi1) hi1 = y
    if (z < lo2) lo2 = z
    if (z > hi2) hi2 = z
  }
  const step = Math.max(Math.hypot(hi0 - lo0, hi1 - lo1, hi2 - lo2) * 1e-6, Number.MIN_VALUE)
  if (!Number.isFinite(step) || step <= 0) return { area: 0, volume: null, closed: false, points: 0 }
  const invStep = 1 / step
  // typed open-addressing vertex welding table avoids string-keyed Map heap blowups
  let vTabCap = 64
  let vTable = new Uint32Array(vTabCap)
  let vTabMask = vTabCap - 1
  let vCap = 32
  let vx = new Int32Array(vCap)
  let vy = new Int32Array(vCap)
  let vz = new Int32Array(vCap)
  let vCount = 0
  const hash3 = (a, b, c) => {
    let h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d)
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
    return (h ^ (h >>> 15)) >>> 0
  }
  const growVerts = () => {
    vCap <<= 1
    const nx = new Int32Array(vCap), ny = new Int32Array(vCap), nz = new Int32Array(vCap)
    nx.set(vx); ny.set(vy); nz.set(vz)
    vx = nx; vy = ny; vz = nz
  }
  const growVTable = () => {
    const old = vTable
    vTabCap <<= 1
    vTabMask = vTabCap - 1
    vTable = new Uint32Array(vTabCap)
    for (let k = 0; k < old.length; k++) {
      const v = old[k]
      if (!v) continue
      const id = v - 1
      let s = hash3(vx[id], vy[id], vz[id]) & vTabMask
      while (vTable[s]) s = (s + 1) & vTabMask
      vTable[s] = v
    }
  }
  const remap = index ? new Int32Array(Math.floor(positions.length / 3)).fill(-1) : null
  const weld = (i) => {
    if (remap) {
      const cached = remap[i]
      if (cached >= 0) return cached
    }
    const o = i * 3
    const qx = Math.round((positions[o] - lo0) * invStep) | 0
    const qy = Math.round((positions[o + 1] - lo1) * invStep) | 0
    const qz = Math.round((positions[o + 2] - lo2) * invStep) | 0
    let s = hash3(qx, qy, qz) & vTabMask
    while (true) {
      const v = vTable[s]
      if (!v) {
        if (vCount >= vCap) growVerts()
        const id = vCount++
        vx[id] = qx; vy[id] = qy; vz[id] = qz
        vTable[s] = id + 1
        if (vCount * 10 >= vTabCap * 7) growVTable()
        if (remap) remap[i] = id
        return id
      }
      const id = v - 1
      if (vx[id] === qx && vy[id] === qy && vz[id] === qz) {
        if (remap) remap[i] = id
        return id
      }
      s = (s + 1) & vTabMask
    }
  }
  // typed open-addressing half-edge table for manifold/closed verification
  let eCap = 64
  let eMask = eCap - 1
  let eA = new Uint32Array(eCap)
  let eB = new Uint32Array(eCap)
  let eC = new Uint8Array(eCap)
  let eCount = 0
  let closed = true
  const hash2 = (p, q) => {
    let h = Math.imul(p ^ 0x9e3779b1, 0x85ebca6b) ^ Math.imul(q ^ 0xc2b2ae35, 0x27d4eb2f)
    h = Math.imul(h ^ (h >>> 15), 0x7feb352d)
    return (h ^ (h >>> 13)) >>> 0
  }
  const growEdges = () => {
    const oa = eA, ob = eB, oc = eC
    eCap <<= 1
    eMask = eCap - 1
    eA = new Uint32Array(eCap)
    eB = new Uint32Array(eCap)
    eC = new Uint8Array(eCap)
    for (let k = 0; k < oc.length; k++) {
      if (!oc[k]) continue
      let s = hash2(oa[k], ob[k]) & eMask
      while (eC[s]) s = (s + 1) & eMask
      eA[s] = oa[k]; eB[s] = ob[k]; eC[s] = oc[k]
    }
  }
  const addEdge = (p, q) => {
    let s = hash2(p, q) & eMask
    while (eC[s]) {
      if (eA[s] === p && eB[s] === q) {
        closed = false
        return
      }
      s = (s + 1) & eMask
    }
    eA[s] = p; eB[s] = q; eC[s] = 1
    eCount++
    if (eCount * 10 >= eCap * 6) growEdges()
  }
  const hasEdge = (p, q) => {
    let s = hash2(p, q) & eMask
    while (eC[s]) {
      if (eA[s] === p && eB[s] === q) return eC[s] === 1
      s = (s + 1) & eMask
    }
    return false
  }
  let area = 0
  let volume = 0
  for (let t = 0; t + 2 < n; t += 3) {
    const c0 = index ? index[t] : t
    const c1 = index ? index[t + 1] : t + 1
    const c2 = index ? index[t + 2] : t + 2
    const o0 = c0 * 3, o1 = c1 * 3, o2 = c2 * 3
    const ax = positions[o0], ay = positions[o0 + 1], az = positions[o0 + 2]
    const bx = positions[o1], by = positions[o1 + 1], bz = positions[o1 + 2]
    const dx = positions[o2], dy = positions[o2 + 1], dz = positions[o2 + 2]
    const ux = bx - ax, uy = by - ay, uz = bz - az
    const vx0 = dx - ax, vy0 = dy - ay, vz0 = dz - az
    const cx = uy * vz0 - uz * vy0
    const cy = uz * vx0 - ux * vz0
    const cz = ux * vy0 - uy * vx0
    area += Math.hypot(cx, cy, cz) * 0.5
    volume += (ax * (by * dz - bz * dy) - ay * (bx * dz - bz * dx) + az * (bx * dy - by * dx)) / 6
    const w0 = weld(c0)
    const w1 = weld(c1)
    const w2 = weld(c2)
    // a triangle folded to a line or a point, as at a sphere's poles, has no edges to share
    if (!closed || w0 === w1 || w1 === w2 || w0 === w2) continue
    addEdge(w0, w1)
    if (closed) addEdge(w1, w2)
    if (closed) addEdge(w2, w0)
  }
  if (eCount === 0) closed = false
  if (closed) {
    for (let s = 0; s < eCap; s++) {
      if (eC[s] && !hasEdge(eB[s], eA[s])) {
        closed = false
        break
      }
    }
  }
  return { area, volume: closed ? Math.abs(volume) : null, closed, points: vCount }
}

/** A number to three significant figures, as the system writes numbers. */
export function figure(v) {
  if (!Number.isFinite(v)) return ''
  return Number(v.toPrecision(3)).toLocaleString(undefined, { maximumFractionDigits: 6 })
}
