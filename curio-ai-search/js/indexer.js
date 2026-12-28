// Goes through the library and keeps a vector of every item's thumbnail and of every text that items have.
import { nameOf, said, textsOf } from './texts.js'

const PICTURED = ['image', 'video', 'document', 'archive', 'model', 'audio']
const SAVE_MS = 20_000
// one picture may be at fault, this many in a row mean that the model is
const FAILURES = 3
const REST_MS = 1000
const PAGE = 1000
// for more changed items than this the whole library is read
const FEW = 2000

// What a vector was made from. Version 0 is an item's first thumbnail and is left out, as indexes from before versions counted have it.
const stampOf = (i) => `${i.modified}:${i.size}${i.thumbnailVersion ? `:${i.thumbnailVersion}` : ''}`

export class Indexer {
  /** `tell` hears of every change: `{ done, total, texts, running, error }`, where `texts` says that the counts are of texts. */
  constructor(curio, embedder, vectors, texts, detail, tell) {
    const { card, texts: { atOnce } } = embedder.model
    Object.assign(this, { curio, embedder, vectors, texts, detail, tell, items: new Map(), tags: new Set(), current: 0, skipped: new Map(), left: [], unread: [], wording: new Set(), refused: new Set(), taken: new Map(), atOnce: card ? detail.atOnce : 1, textsAtOnce: card ? atOnce : 1, restUntil: 0, wanted: false, running: false, work: Promise.resolve() })
  }

  /** Reads which items there are and what is left to do. With `ids`, only those are read again. */
  async look(ids) {
    if (ids && (ids.length > FEW || await this.#tagGone())) ids = null
    if (!ids) this.tags.clear()
    const found = new Map()
    for (let at = 0; at < (ids?.length ?? 1); at += PAGE) await this.#read(ids ? `id IN (${ids.slice(at, at + PAGE).map((id) => `"${id}"`).join(', ')})` : '', found)
    if (!ids) this.items = found
    else for (const id of ids) found.has(id) ? this.items.set(id, found.get(id)) : this.items.delete(id)
    const { items } = this
    const foldersOf = await this.#folders()
    for (const i of items.values()) i.texts = said([...i.own, ...foldersOf(i)])
    const pictured = [...items.values()].filter((i) => i.pictured)
    this.vectors.keep((id) => items.get(id)?.pictured)
    const old = pictured.filter((i) => !this.vectors.has(i.id, i.stamp))
    this.current = pictured.length - old.length
    // those without any vector first, as one of an earlier version still finds its item
    this.left = old.filter((i) => i.ok && this.taken.get(i.id) !== i.stamp && this.skipped.get(i.id) !== i.stamp).sort((a, b) => this.vectors.stamps.has(a.id) - this.vectors.stamps.has(b.id))
    this.wording = new Set([...items.values()].flatMap((i) => i.texts))
    this.texts.keep((t) => this.wording.has(t))
    // those of like length together, as the model takes all at once for as long as the longest
    this.unread = [...this.wording].filter((t) => !this.texts.has(t, '') && !this.refused.has(t)).sort((a, b) => a.length - b.length)
    this.#report()
  }

  /** Has the pictures of `ids`, or of all without any, tried again that had no thumbnail before: the first one doesn't change an item's version. */
  retry(ids) {
    if (!ids.length) this.skipped.clear()
    for (const id of ids) this.skipped.delete(id)
  }

  /** Whether a tag that items had is no longer in the library under that name. */
  async #tagGone() {
    const there = new Set((await this.curio.tag.list()).map((t) => t.name))
    return [...this.tags].some((t) => !there.has(t))
  }

  /** Adds the items that `query` finds to `found`. */
  async #read(query, found) {
    for (let offset = 0, before = 0; ; offset += PAGE) {
      const { items, total } = await this.curio.item.query({ query, sort: 'imported', offset, limit: PAGE })
      // with some deleted meanwhile, others moved to a page already read
      if (total < before) {
        before = 0
        offset = -PAGE
        continue
      }
      before = total
      for (const i of items) {
        for (const t of i.tags) this.tags.add(t)
        found.set(i.id, { id: i.id, name: i.name, pictured: PICTURED.includes(i.kind), stamp: stampOf(i), ok: i.status === 'Available', own: textsOf(i), folders: i.folders.map((f) => f.id), path: i.path })
      }
      if (offset + items.length >= total || !items.length) return
    }
  }

  /** What tells the names of the folders that an item is in, with those above them: the library's, and on the disk those of a location. */
  async #folders() {
    const folders = new Map((await this.curio.folder.list()).map((f) => [f.id, f]))
    const slashed = (path) => path.replaceAll('\\', '/')
    const places = (await this.curio.location.list()).map((l) => `${slashed(l.path).replace(/\/$/, '')}/`)
    const named = new Map()
    const up = (id) => {
      const f = folders.get(id)
      if (f && !named.has(id)) named.set(id, [nameOf(f.name), ...up(f.parentId)])
      return named.get(id) ?? []
    }
    return (item) => {
      const path = slashed(item.path ?? '')
      const place = places.find((p) => path.startsWith(p))
      return [...item.folders.flatMap(up), ...(place ? path.slice(place.length).split('/').slice(0, -1).map((d) => nameOf(d)) : [])]
    }
  }

  start() {
    this.wanted = !this.embedder.hung
    if (this.wanted && !this.running) this.work = this.#run()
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

  /** What `make` gives for `list`, null for each that the model can't take. */
  async #embed(list, make) {
    if (list.length > 1) {
      try {
        return await make(list)
      } catch (e) {
        // one of them may be at fault, so each is tried alone
        if (this.embedder.hung) throw e
      }
    }
    const out = []
    for (const x of list) {
      try {
        out.push(...(await make([x])))
        this.failures = 0
      } catch (e) {
        if (this.embedder.hung || ++this.failures === FAILURES) throw e
        out.push(null)
      }
    }
    return out
  }

  async #nextTexts() {
    const texts = this.unread.splice(0, this.textsAtOnce)
    const made = await this.#embed(texts, (list) => this.embedder.texts(list))
    texts.forEach((t, i) => {
      if (!made[i]) this.refused.add(t)
      else if (this.wording.has(t)) this.texts.put(t, '', [made[i]])
    })
  }

  async #nextPictures(open) {
    while (open.length < 2 && this.left.length) open.push(this.#take())
    const { items, blobs } = open[0]
    const pictures = await blobs
    const shown = items.filter((_, i) => pictures[i])
    const made = shown.length ? await this.#embed(pictures.filter(Boolean), (list) => this.embedder.images(list, this.detail)) : []
    const vectors = new Map(shown.map((item, i) => [item.id, made[i]]))
    for (const { id, stamp } of items) {
      this.taken.delete(id)
      // changed or gone meanwhile
      if (this.items.get(id)?.stamp !== stamp) continue
      if (vectors.get(id)) {
        this.vectors.put(id, stamp, [vectors.get(id)])
        this.current++
      } else this.skipped.set(id, stamp)
    }
    open.shift()
  }

  async save() {
    await this.vectors.save()
    await this.texts.save()
  }

  async #run() {
    this.running = true
    this.failures = 0
    let error = null
    let saved = Date.now()
    const open = []
    try {
      while (this.wanted && (this.unread.length || open.length || this.left.length)) {
        const rest = this.restUntil - Date.now()
        if (rest > 0) {
          await new Promise((r) => setTimeout(r, rest))
          continue
        }
        // texts first, as all of them take about as long as a few hundred pictures
        if (this.unread.length) await this.#nextTexts()
        else await this.#nextPictures(open)
        this.#report()
        if (Date.now() - saved > SAVE_MS) {
          await this.save()
          saved = Date.now()
        }
      }
    } catch (e) {
      error = e
    }
    this.left.unshift(...open.flatMap((g) => g.items).filter((i) => this.items.get(i.id)?.stamp === i.stamp))
    this.taken.clear()
    await this.save().catch((e) => (error ??= e))
    // found while the last ones were saved
    if (this.wanted && !error && (this.unread.length || this.left.length)) return this.#run()
    this.running = false
    this.#report(error)
  }

  /** `error` is what ended the work, told once. */
  #report(error = null) {
    const texts = this.unread.length > 0
    const [done, total] = texts ? [this.texts.size, this.wording.size - this.refused.size] : [this.current, this.current + this.left.length + this.taken.size]
    this.tell({ done, total, texts, running: this.running && this.wanted, error })
  }
}
