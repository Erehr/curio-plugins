// The vectors of a library's pictures or texts, kept in files of `SHARD` vectors each in the plugin's cache, one byte a number.
// Pictures go by the item's id. Texts go by themselves, so what many items share is there once and a changed text is a new one.
// A file: the length of its JSON (u32), the JSON padded with spaces to 4 bytes, a scale (f32) per vector, the numbers.

const SHARD = 2048

function pack(shard, dim) {
  const rows = shard.rows
  const bytes = new TextEncoder().encode(JSON.stringify(rows.map((r) => [r.id, r.stamp, r.piece])))
  const pad = (4 - (bytes.length % 4)) % 4
  const out = new Uint8Array(4 + bytes.length + pad + rows.length * (4 + dim))
  const view = new DataView(out.buffer)
  view.setUint32(0, bytes.length + pad, true)
  out.set(bytes, 4)
  out.fill(32, 4 + bytes.length, 4 + bytes.length + pad)
  const at = 4 + bytes.length + pad
  rows.forEach((r, i) => {
    view.setFloat32(at + i * 4, r.scale, true)
    out.set(new Uint8Array(r.numbers.buffer, r.numbers.byteOffset, dim), at + rows.length * 4 + i * dim)
  })
  return out
}

function unpack(buffer, dim) {
  const view = new DataView(buffer)
  const length = view.getUint32(0, true)
  const list = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)))
  const at = 4 + length
  if (buffer.byteLength !== at + list.length * (4 + dim)) throw new Error('cut short')
  return list.map(([id, stamp, piece], i) => ({ id, stamp, piece, scale: view.getFloat32(at + i * 4, true), numbers: new Int8Array(buffer, at + list.length * 4 + i * dim, dim) }))
}

const asData = (bytes) => new Promise((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(r.result)
  r.onerror = () => reject(r.error)
  r.readAsDataURL(new Blob([bytes], { type: 'application/octet-stream' }))
})

export class Vectors {
  constructor(curio, key, dim) {
    Object.assign(this, { curio, key, dim, shards: [], stamps: new Map(), saving: Promise.resolve() })
  }

  async load() {
    const files = (await this.curio.plugin.cache.list()).filter((f) => f.name.startsWith(`${this.key}.`))
    this.shards = await Promise.all(files.map(async ({ name }) => {
      // one that can't be read now may be whole, so this fails and nothing is written
      const bytes = await (await this.curio.plugin.cache.get({ name })).arrayBuffer()
      try {
        return { name, rows: unpack(bytes, this.dim), changed: false }
      } catch {
        // what a damaged file held is made again
        return { name, rows: [], changed: true }
      }
    }))
    this.stamps = new Map(this.shards.flatMap((s) => s.rows.map((r) => [r.id, r.stamp])))
  }

  get size() {
    return this.stamps.size
  }

  /** Whether the item's vectors are of its file as it is now. */
  has(id, stamp) {
    return this.stamps.get(id) === stamp
  }

  /** Keeps `vectors`, one for each piece of the item, in place of those before. */
  put(id, stamp, vectors) {
    this.remove(id)
    vectors.forEach((v, piece) => {
      let shard = this.shards.find((s) => s.rows.length < SHARD)
      if (!shard) this.shards.push((shard = { name: `${this.key}.${crypto.randomUUID().slice(0, 8)}`, rows: [], changed: true }))
      const scale = v.reduce((m, x) => Math.max(m, Math.abs(x)), 0) / 127 || 1
      shard.rows.push({ id, stamp, piece, scale, numbers: Int8Array.from(v, (x) => Math.round(x / scale)) })
      shard.changed = true
    })
    this.stamps.set(id, stamp)
  }

  remove(id) {
    if (this.stamps.has(id)) this.keep((x) => x !== id)
  }

  /** Drops the vectors of all but the ids that `wanted` is true for. */
  keep(wanted) {
    for (const s of this.shards) {
      const kept = s.rows.filter((r) => wanted(r.id))
      if (kept.length === s.rows.length) continue
      Object.assign(s, { rows: kept, changed: true })
    }
    for (const id of this.stamps.keys()) if (!wanted(id)) this.stamps.delete(id)
  }

  /** Writes the files that changed. */
  save() {
    const work = this.saving.then(async () => {
      for (const s of this.shards.filter((x) => x.changed)) {
        s.changed = false
        try {
          await this.curio.plugin.cache.set({ name: s.name, data: s.rows.length ? await asData(pack(s, this.dim)) : null })
        } catch (e) {
          s.changed = true
          throw e
        }
      }
      this.shards = this.shards.filter((s) => s.rows.length || s.changed)
    })
    this.saving = work.catch(() => {})
    return work
  }

  async clear() {
    await this.saving
    for (const s of this.shards) await this.curio.plugin.cache.set({ name: s.name, data: null })
    this.shards = []
    this.stamps = new Map()
  }

  /** The item's first vector, for finding what is like it. */
  of(id) {
    const row = this.shards.flatMap((s) => s.rows).find((r) => r.id === id && !r.piece)
    return row && Float32Array.from(row.numbers, (x) => x * row.scale)
  }

  /** How near each is to `vector`, by its best piece: `id -> { id, score, piece }`. */
  scores(vector) {
    const best = new Map()
    for (const s of this.shards) {
      for (const r of s.rows) {
        let sum = 0
        for (let i = 0; i < this.dim; i++) sum += vector[i] * r.numbers[i]
        const score = sum * r.scale
        const known = best.get(r.id)
        if (!known || known.score < score) best.set(r.id, { id: r.id, score, piece: r.piece })
      }
    }
    return best
  }

  /** The `limit` items nearest to `vector`, best first. */
  nearest(vector, limit) {
    return [...this.scores(vector).values()].sort((a, b) => b.score - a.score).slice(0, limit)
  }
}
