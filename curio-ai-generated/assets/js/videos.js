// The texts ComfyUI and others keep in a video, read from an MP4's or WebM's own structure: everything else in the file is jumped over.
import { range } from './models.js'

const NAMES = ['prompt', 'workflow', 'parameters', 'comment']
// a workflow is up to a few hundred KB
const MAX_TEXT = 16 * 1024 * 1024
const WINDOW = 64 * 1024
// real files have a few dozen parts before their video data; a damaged one could name millions
const MAX_PARTS = 4096

const utf8 = (bytes) => new TextDecoder().decode(bytes).replace(/\0+$/, '')

/** A file read in parts; the last part is kept, as most reads follow each other. */
class Source {
  constructor(url, size) {
    this.url = url
    this.size = size
    this.at = 0
    this.kept = new Uint8Array(0)
    this.parts = 0
  }

  /** `length` bytes from `at`, fewer at the end of the file. */
  async bytes(at, length) {
    const end = Math.min(at + length, this.size)
    if (at >= end) return new Uint8Array(0)
    if (at < this.at || end > this.at + this.kept.length) {
      this.kept = await range(this.url, at, Math.min(Math.max(end, at + WINDOW), this.size))
      this.at = at
    }
    return this.kept.subarray(at - this.at, end - this.at)
  }

  async view(at, length) {
    const b = await this.bytes(at, length)
    return new DataView(b.buffer, b.byteOffset, b.byteLength)
  }

  async text({ start, end }) {
    return end - start > MAX_TEXT ? '' : utf8(await this.bytes(start, end - start))
  }

  /** Whether another part may be read. */
  more() {
    return ++this.parts <= MAX_PARTS
  }
}

// ------------------------------------------------------------------ MP4 and MOV

/** The boxes from `start` to `end`: `{ type, start, end }` of what each holds. */
async function* boxes(file, { start, end }) {
  let at = start
  while (at + 8 <= end && file.more()) {
    const v = await file.view(at, 16)
    if (v.byteLength < 8) return
    let size = v.getUint32(0)
    let head = 8
    if (size === 1) {
      if (v.byteLength < 16) return
      size = Number(v.getBigUint64(8))
      head = 16
    } else if (size === 0) size = end - at
    if (size < head || at + size > end) return
    yield { type: v.getUint32(4), start: at + head, end: at + size }
    at += size
  }
}

const code = (s) => [...s].reduce((n, c) => n * 256 + c.charCodeAt(0), 0)

async function box(file, within, type) {
  for await (const b of boxes(file, within)) if (b.type === code(type)) return b
  return null
}

/** The texts of a `meta` box, whose entries are numbered after the names in `keys`, or named by a code as iTunes does. */
async function metaTexts(file, meta) {
  const out = {}
  // QuickTime leaves out the version MP4 has in front
  const v = await file.view(meta.start, 8)
  const inside = { start: meta.start + (v.byteLength === 8 && v.getUint32(4) === code('hdlr') ? 0 : 4), end: meta.end }
  const names = []
  const keys = await box(file, inside, 'keys')
  if (keys) {
    let at = keys.start + 8
    while (at + 8 <= keys.end && file.more()) {
      const size = (await file.view(at, 4)).getUint32(0)
      if (size < 8 || at + size > keys.end) break
      names.push(await file.text({ start: at + 8, end: at + size }))
      at += size
    }
  }
  const list = await box(file, inside, 'ilst')
  if (!list) return out
  for await (const entry of boxes(file, list)) {
    const name = entry.type === code('\u00a9cmt') ? 'comment' : names[entry.type - 1]?.toLowerCase()
    if (!NAMES.includes(name) || name in out) continue
    const data = await box(file, entry, 'data')
    // its type and language come first
    if (data) out[name] = await file.text({ start: data.start + 8, end: data.end })
  }
  return out
}

async function mp4Texts(file) {
  const moov = await box(file, { start: 0, end: file.size }, 'moov')
  if (!moov) return {}
  const out = {}
  for (const place of [moov, await box(file, moov, 'udta')]) {
    const meta = place && (await box(file, place, 'meta'))
    if (meta) for (const [k, v] of Object.entries(await metaTexts(file, meta))) out[k] ??= v
  }
  return out
}

// ------------------------------------------------------------------ WebM and MKV

const EBML = 0x1a45dfa3
const SEGMENT = 0x18538067
const SEEK_HEAD = 0x114d9b74
const SEEK_ID = 0x53ab
const SEEK_POSITION = 0x53ac
const CLUSTER = 0x1f43b675
const TAGS = 0x1254c367
const TAG_NAME = 0x45a3
const TAG_STRING = 0x4487

/** The element at `at`: its id and what it holds; `null` where there is none. One of unknown length, as recorders write them, goes on to `end`. */
async function element(file, at, end) {
  const b = await file.bytes(at, 12)
  // the zeros in front of the first bit tell how many bytes a number takes
  const idLength = Math.clz32(b[0] ?? 0) - 23
  const sizeAt = idLength
  const sizeLength = Math.clz32(b[sizeAt] ?? 0) - 23
  if (idLength > 4 || sizeLength > 8 || sizeAt + sizeLength > b.length) return null
  let id = 0
  for (let i = 0; i < idLength; i++) id = id * 256 + b[i]
  let size = b[sizeAt] & (0xff >> sizeLength)
  let unknown = size === 0xff >> sizeLength
  for (let i = 1; i < sizeLength; i++) {
    unknown &&= b[sizeAt + i] === 0xff
    size = size * 256 + b[sizeAt + i]
  }
  const start = at + sizeAt + sizeLength
  if (unknown) size = end - start
  return start + size > end ? null : { id, start, end: start + size }
}

async function* elements(file, { start, end }) {
  let at = start
  while (at < end && file.more()) {
    const e = await element(file, at, end)
    if (!e) return
    yield e
    at = e.end
  }
}

/** The texts of a `Tags` element: tags, each with names and values. */
async function tagTexts(file, tags) {
  const out = {}
  for await (const tag of elements(file, tags)) {
    for await (const simple of elements(file, tag)) {
      let name = null
      let value = null
      for await (const e of elements(file, simple)) {
        if (e.id === TAG_NAME) name = (await file.text(e)).toLowerCase()
        else if (e.id === TAG_STRING) value = e
      }
      if (value && NAMES.includes(name) && !(name in out)) out[name] = await file.text(value)
    }
  }
  return out
}

async function webmTexts(file) {
  let segment = null
  for await (const e of elements(file, { start: 0, end: file.size })) {
    if (e.id === SEGMENT) {
      segment = e
      break
    }
  }
  if (!segment) return {}
  let tagsAt = null
  for await (const e of elements(file, segment)) {
    if (e.id === TAGS) return tagTexts(file, e)
    // the video data begins: tags behind it are found by the list in front
    if (e.id === CLUSTER) break
    if (e.id !== SEEK_HEAD) continue
    for await (const seek of elements(file, e)) {
      let id = null
      let position = null
      for await (const x of elements(file, seek)) {
        const n = (await file.bytes(x.start, Math.min(x.end - x.start, 8))).reduce((v, b) => v * 256 + b, 0)
        if (x.id === SEEK_ID) id = n
        else if (x.id === SEEK_POSITION) position = n
      }
      if (id === TAGS && position !== null) tagsAt = segment.start + position
    }
  }
  const tags = tagsAt === null ? null : await element(file, tagsAt, segment.end)
  return tags?.id === TAGS ? tagTexts(file, tags) : {}
}

/** The generation texts in the video at `url`, by name in lower case; none for a file of another kind. */
export async function videoTexts(url, size) {
  const file = new Source(url, size)
  const v = await file.view(0, 8)
  if (v.byteLength < 8) return {}
  return v.getUint32(0) === EBML ? webmTexts(file) : mp4Texts(file)
}
