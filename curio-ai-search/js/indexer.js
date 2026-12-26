// Goes through the library and keeps a vector of every item's thumbnail.

const KINDS = ['image', 'video', 'document', 'archive', 'model', 'audio']
const SAVE_MS = 20_000
// one picture may be at fault, this many in a row mean that the model is
const FAILURES = 3
const REST_MS = 1000

export class Indexer {
  /** `tell` hears of every change: `{ done, total, running, error }`. */
  constructor(curio, embedder, vectors, detail, tell) {
    Object.assign(this, { curio, embedder, vectors, detail, tell, items: new Map(), skipped: new Set(), left: [], taken: new Map(), atOnce: embedder.model.card ? detail.atOnce : 1, restUntil: 0, wanted: false, running: false, error: null, work: Promise.resolve() })
  }

  /** Reads which items there are and what is left to do. */
  async look() {
    const items = new Map()
    const query = `kind IN (${KINDS.join(', ')})`
    for (let offset = 0; ; offset += 1000) {
      const page = await this.curio.item.query({ query, sort: 'imported', offset, limit: 1000 })
      for (const i of page.items) items.set(i.id, { id: i.id, name: i.name, kind: i.kind, stamp: `${i.modified}:${i.size}`, ok: i.status === 'Available' })
      if (offset + page.items.length >= page.total || !page.items.length) break
    }
    this.items = items
    for (const id of [...this.vectors.stamps.keys()]) if (!items.has(id)) this.vectors.remove(id)
    this.left = [...items.values()].filter((i) => i.ok && this.taken.get(i.id) !== i.stamp && !this.vectors.has(i.id, i.stamp) && !this.skipped.has(`${i.id}:${i.stamp}`))
    this.#report()
  }

  start() {
    this.wanted = true
    if (!this.running) this.work = this.#run()
  }

  /** Resolves once the items under way are kept and saved. */
  stop() {
    this.wanted = false
    return this.work
  }

  /** Leaves the model to a search for a moment. */
  rest() {
    this.restUntil = Date.now() + REST_MS
  }

  /** The next few items, whose thumbnails are read while the model works on those before. */
  #take() {
    const items = this.left.splice(0, this.atOnce)
    for (const i of items) this.taken.set(i.id, i.stamp)
    return { items, blobs: Promise.all(items.map((i) => this.curio.item.thumbnail({ id: i.id }).catch(() => null))) }
  }

  /** A vector for each picture, null for one the model can't take. */
  async #embed(blobs) {
    if (blobs.length > 1) {
      try {
        return await this.embedder.images(blobs, this.detail)
      } catch {
        // one of them may be at fault, so each is tried alone
      }
    }
    const out = []
    for (const b of blobs) {
      try {
        out.push(...(await this.embedder.images([b], this.detail)))
        this.failures = 0
      } catch (e) {
        if (++this.failures === FAILURES) throw e
        out.push(null)
      }
    }
    return out
  }

  async #run() {
    this.running = true
    this.error = null
    this.failures = 0
    let saved = Date.now()
    const open = []
    try {
      while (this.wanted && (open.length || this.left.length)) {
        const rest = this.restUntil - Date.now()
        if (rest > 0) {
          await new Promise((r) => setTimeout(r, rest))
          continue
        }
        while (open.length < 2 && this.left.length) open.push(this.#take())
        const { items, blobs } = open[0]
        const pictures = await blobs
        const shown = items.filter((_, i) => pictures[i])
        const made = shown.length ? await this.#embed(pictures.filter(Boolean)) : []
        const vectors = new Map(shown.map((item, i) => [item.id, made[i]]))
        for (const { id, stamp } of items) {
          this.taken.delete(id)
          // changed or gone meanwhile
          if (this.items.get(id)?.stamp !== stamp) continue
          if (vectors.get(id)) this.vectors.put(id, stamp, [vectors.get(id)])
          else this.skipped.add(`${id}:${stamp}`)
        }
        open.shift()
        this.#report()
        if (Date.now() - saved > SAVE_MS) {
          await this.vectors.save()
          saved = Date.now()
        }
      }
    } catch (e) {
      this.error = e
    }
    this.left.unshift(...open.flatMap((g) => g.items).filter((i) => this.items.get(i.id)?.stamp === i.stamp))
    this.taken.clear()
    await this.vectors.save().catch((e) => (this.error ??= e))
    this.running = false
    this.#report()
  }

  #report() {
    this.tell({ done: this.vectors.size, total: this.items.size - this.skipped.size, running: this.running && this.wanted, error: this.error })
  }
}
