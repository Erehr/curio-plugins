// What a picture's file says besides its pixels, carried from one file to another: EXIF, XMP and the texts PNG files keep, where image generators write their prompts.
import { orientationOf, upright, withTags } from './tiff.js'

const text = new TextDecoder()
const latin1 = new TextDecoder('latin1')
const bytesOf = (s) => new TextEncoder().encode(s)
const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n))
const starts = (b, at, s) => ascii(b, at, s.length) === s
const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength)

export function join(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}
function u32(...numbers) {
  const out = new Uint8Array(numbers.length * 4)
  numbers.forEach((n, i) => view(out).setUint32(i * 4, n))
  return out
}
const u16 = (...numbers) => Uint8Array.from(numbers.flatMap((n) => [(n >> 8) & 255, n & 255]))

/** The brands an AVIF gives itself, `avis` for an animated one. */
export const brands = (b) => ascii(b, 8, Math.min(64, view(b).getUint32(0) - 8))
/** The type a file really is, whatever its name says. */
export function typeOf(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg'
  if (b[0] === 0x89 && starts(b, 1, 'PNG')) return 'png'
  if (starts(b, 0, 'RIFF') && starts(b, 8, 'WEBP')) return 'webp'
  if (starts(b, 4, 'ftyp') && /avi[fs]/.test(brands(b))) return 'avif'
  if (starts(b, 0, 'GIF8')) return 'gif'
  if (starts(b, 0, 'BM')) return 'bmp'
  return null
}

const XMP_JPEG = 'http://ns.adobe.com/xap/1.0/\0'
const XMP_PNG = 'XML:com.adobe.xmp'

// ---------------------------------------------------------------- JPG

function* segments(b) {
  let i = 2
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1]
    if (marker === 0xff) {
      i++
      continue
    }
    if (marker === 0xda || marker === 0xd9) return
    const len = view(b).getUint16(i + 2)
    yield { marker, start: i, end: i + 2 + len, data: b.subarray(i + 4, i + 2 + len) }
    i += 2 + len
  }
}

function readJpeg(b) {
  const out = {}
  for (const { marker, data } of segments(b)) {
    if (marker !== 0xe1) continue
    if (starts(data, 0, 'Exif\0\0')) out.exif ??= data.slice(6)
    else if (starts(data, 0, XMP_JPEG)) out.xmp ??= data.slice(XMP_JPEG.length)
  }
  return out
}

const LONGEST_SEGMENT = 65533
const segment = (data) => join(Uint8Array.of(0xff, 0xe1), u16(data.length + 2), data)

function writeJpeg(b, { exif, xmp }, left) {
  const add = []
  if (exif) add.push(segment(join(bytesOf('Exif\0\0'), exif)))
  if (xmp && xmp.length + XMP_JPEG.length > LONGEST_SEGMENT) left.push('XMP')
  else if (xmp) add.push(segment(join(bytesOf(XMP_JPEG), xmp)))
  const [first] = segments(b)
  const at = first?.marker === 0xe0 ? first.end : 2
  return join(b.subarray(0, at), ...add, b.subarray(at))
}

/** What a JPG keeps without its metadata: how its colors are meant. */
const COLORS = { 0xe0: 'JFIF', 0xe2: 'ICC_PROFILE', 0xee: 'Adobe' }
function bareJpeg(b) {
  const parts = [...segments(b)]
  const from = parts.at(-1)?.end ?? 2
  // phones put a video or more pictures behind the end
  let end = from
  while (end < b.length && (b[end] !== 0xff || b[end + 1] !== 0xd9)) end++
  const kept = parts.filter(({ marker, data }) => marker < 0xe0 || (marker in COLORS && starts(data, 0, COLORS[marker])))
  return join(b.subarray(0, 2), ...kept.map((s) => b.subarray(s.start, s.end)), b.subarray(from, end + 2))
}

// ---------------------------------------------------------------- PNG

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})
function crc(b) {
  let c = -1
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}
function chunk(type, data) {
  const body = join(bytesOf(type), data)
  return join(u32(data.length), body, u32(crc(body)))
}
export function* chunks(b) {
  let i = 8
  while (i + 12 <= b.length) {
    const len = view(b).getUint32(i)
    if (i + 12 + len > b.length) return
    yield { type: ascii(b, i + 4, 4), data: b.subarray(i + 8, i + 8 + len), raw: b.subarray(i, i + 12 + len) }
    i += 12 + len
  }
}
const inflate = async (b) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())

const TEXT_CHUNKS = ['tEXt', 'zTXt', 'iTXt']

async function readText(type, data) {
  const end = data.indexOf(0)
  const key = latin1.decode(data.subarray(0, end))
  const rest = data.subarray(end + 1)
  if (type === 'tEXt') return [key, latin1.decode(rest)]
  if (type === 'zTXt') return [key, latin1.decode(await inflate(rest.subarray(1)))]
  const lang = rest.indexOf(0, 2)
  const body = rest.subarray(rest.indexOf(0, lang + 1) + 1)
  return [key, text.decode(rest[0] ? await inflate(body) : body)]
}

async function readPng(b) {
  const out = { texts: {}, chunks: [] }
  for (const c of chunks(b)) {
    if (c.type === 'eXIf') out.exif = c.data.slice()
    else if (TEXT_CHUNKS.includes(c.type)) {
      const [key, value] = await readText(c.type, c.data).catch(() => [])
      if (key === XMP_PNG) out.xmp = bytesOf(value)
      else if (key) out.texts[key] ??= value
      if (key !== XMP_PNG) out.chunks.push(c.raw.slice())
    }
  }
  return out
}

function writePng(b, { exif, xmp, chunks: kept = [] }) {
  const add = [...kept]
  if (exif) add.push(chunk('eXIf', exif))
  if (xmp) add.push(chunk('iTXt', join(bytesOf(XMP_PNG), new Uint8Array(5), xmp)))
  // right after the header, where readers that stop at the pixels find them
  const at = 8 + 25
  return join(b.subarray(0, at), ...add, b.subarray(at))
}

const barePng = (b) => join(b.subarray(0, 8), ...[...chunks(b)].filter((c) => !['eXIf', 'tIME', ...TEXT_CHUNKS].includes(c.type)).map((c) => c.raw))

// ---------------------------------------------------------------- WebP

export function* riff(b) {
  let i = 12
  while (i + 8 <= b.length) {
    const len = view(b).getUint32(i + 4, true)
    yield { type: ascii(b, i, 4), data: b.subarray(i + 8, i + 8 + len) }
    i += 8 + len + (len % 2)
  }
}
function part(type, data) {
  const size = new Uint8Array(4)
  view(size).setUint32(0, data.length, true)
  return join(bytesOf(type), size, data, new Uint8Array(data.length % 2))
}

function readWebp(b) {
  const out = {}
  for (const { type, data } of riff(b)) {
    if (type === 'EXIF') out.exif = starts(data, 0, 'Exif\0\0') ? data.slice(6) : data.slice()
    else if (type === 'XMP ') out.xmp = data.slice()
  }
  return out
}

function bareWebp(b) {
  const parts = [...riff(b)].filter((p) => p.type !== 'EXIF' && p.type !== 'XMP ')
  return part('RIFF', join(bytesOf('WEBP'), ...parts.map(({ type, data }) => part(type, type === 'VP8X' ? join(Uint8Array.of(data[0] & ~0x0c), data.subarray(1)) : data))))
}

function writeWebp(b, { exif, xmp }, { width, height }) {
  const parts = [...riff(b)]
  const head = new Uint8Array(10)
  const old = parts.find((p) => p.type === 'VP8X')
  if (old) head.set(old.data)
  else {
    // a see-through lossy picture has this part already, a lossless one says so itself
    head[0] = (parts.find((p) => p.type === 'VP8L')?.data[4] ?? 0) & 0x10
    for (const [at, n] of [[4, width - 1], [7, height - 1]]) for (let k = 0; k < 3; k++) head[at + k] = (n >> (8 * k)) & 255
  }
  if (exif) head[0] |= 0x08
  if (xmp) head[0] |= 0x04
  const body = join(bytesOf('WEBP'), part('VP8X', head), ...parts.filter((p) => p !== old).map((p) => part(p.type, p.data)), exif ? part('EXIF', exif) : new Uint8Array(), xmp ? part('XMP ', xmp) : new Uint8Array())
  return part('RIFF', body)
}

// ---------------------------------------------------------------- AVIF

function boxes(b, from = 0, to = b.length) {
  const out = []
  let i = from
  while (i + 8 <= to) {
    let size = view(b).getUint32(i)
    let head = 8
    if (size === 1) {
      size = Number(view(b).getBigUint64(i + 8))
      head = 16
    }
    if (!size) size = to - i
    if (size < head || i + size > to) break
    out.push({ type: ascii(b, i + 4, 4), at: i, size, body: i + head, end: i + size })
    i += size
  }
  return out
}
const box = (type, ...data) => {
  const body = join(...data)
  return join(u32(body.length + 8), bytesOf(type), body)
}

/** Where the items of an AVIF are: `iloc` as `{ id, method, ref, extents: [[offset, length]] }`. */
function locations(b, at) {
  const v = view(b)
  const version = b[at.body]
  let i = at.body + 4
  const [offsetSize, lengthSize, baseSize, indexSize] = [b[i] >> 4, b[i] & 15, b[i + 1] >> 4, version ? b[i + 1] & 15 : 0]
  i += 2
  const read = (size) => {
    const n = size === 8 ? Number(v.getBigUint64(i)) : size === 4 ? v.getUint32(i) : size === 2 ? v.getUint16(i) : 0
    i += size
    return n
  }
  const wide = version < 2 ? 2 : 4
  return Array.from({ length: read(wide) }, () => {
    const id = read(wide)
    const method = version ? read(2) & 15 : 0
    const ref = read(2)
    const base = read(baseSize)
    return { id, method, ref, extents: Array.from({ length: read(2) }, () => (read(indexSize), [base + read(offsetSize), read(lengthSize)])) }
  })
}

function metaOf(b) {
  const meta = boxes(b).find((x) => x.type === 'meta')
  if (!meta) return null
  const inside = boxes(b, meta.body + 4, meta.end)
  const find = (type) => inside.find((x) => x.type === type)
  if (!find('iloc') || !find('iinf') || !find('pitm')) return null
  const items = boxes(b, find('iinf').body + (b[find('iinf').body] ? 8 : 6), find('iinf').end).map((x) => {
    const wide = b[x.body] === 3
    const id = wide ? view(b).getUint32(x.body + 4) : view(b).getUint16(x.body + 4)
    return { id, type: ascii(b, x.body + (wide ? 10 : 8), 4), rest: latin1.decode(b.subarray(x.body + (wide ? 14 : 12), x.end)) }
  })
  return { meta, inside, find, items, places: locations(b, find('iloc')) }
}

function readAvif(b) {
  const m = metaOf(b)
  const out = {}
  for (const item of m?.items || []) {
    const place = m.places.find((p) => p.id === item.id)
    if (!place || place.method) continue
    const data = () => join(...place.extents.map(([at, n]) => b.subarray(at, at + n)))
    if (item.type === 'Exif') {
      const d = data()
      out.exif = d.slice(4 + view(d).getUint32(0))
    } else if (item.type === 'mime' && item.rest.includes('application/rdf+xml')) out.xmp = data()
  }
  return out
}

function writeAvif(b, { exif, xmp }) {
  const m = metaOf(b)
  if (!m || b[m.find('iloc').body] > 1 || b[m.find('pitm').body]) throw new Error('unknown AVIF layout')
  const primary = view(b).getUint16(m.find('pitm').body + 4)
  let id = Math.max(...m.items.map((x) => x.id))
  const added = []
  if (exif) added.push({ id: ++id, data: join(u32(0), exif), entry: ['Exif', '\0'] })
  if (xmp) added.push({ id: ++id, data: xmp, entry: ['mime', '\0application/rdf+xml\0'] })
  const iinf = m.find('iinf')
  const listed = b[iinf.body] ? 8 : 6
  const count = m.items.length + added.length
  const newInfo = box('iinf', b.subarray(iinf.body, iinf.body + 4), listed === 8 ? u32(count) : u16(count), b.subarray(iinf.body + listed, iinf.end), ...added.map((a) => box('infe', u32(0x02000000), u16(a.id, 0), bytesOf(a.entry[0] + a.entry[1]))))
  const iref = m.find('iref')
  const refs = added.map((a) => box('cdsc', u16(a.id, 1, primary)))
  const newRefs = box('iref', iref ? b.subarray(iref.body, iref.end) : u32(0), ...refs)
  const locate = (shift, end) => {
    let at = end + 8
    const rows = m.places.map((p) => ({ ...p, extents: p.extents.map(([o, n]) => [!p.method && o >= m.meta.end ? o + shift : o, n]) }))
    for (const a of added) {
      rows.push({ id: a.id, method: 0, ref: 0, extents: [[at, a.data.length]] })
      at += a.data.length
    }
    return box('iloc', u32(0x01000000), Uint8Array.of(0x44, 0), u16(rows.length), ...rows.map((p) => join(u16(p.id, p.method, p.ref, p.extents.length), ...p.extents.map((e) => u32(...e)))))
  }
  const build = (shift, end) => box('meta', b.subarray(m.meta.body, m.meta.body + 4), ...m.inside.filter((x) => x !== iref).map((x) => (x === iinf ? newInfo : x === m.find('iloc') ? locate(shift, end) : b.subarray(x.at, x.end))), newRefs)
  const shift = build(0, 0).length - m.meta.size
  const meta = build(shift, b.length + shift)
  // a last box may leave out its size, which only works for the last one
  const rest = b.slice(m.meta.end)
  for (const x of boxes(rest)) if (!view(rest).getUint32(x.at)) view(rest).setUint32(x.at, x.size)
  return join(b.subarray(0, m.meta.at), meta, rest, box('mdat', ...added.map((a) => a.data)))
}

// ---------------------------------------------------------------- all

const READ = { jpg: readJpeg, png: readPng, webp: readWebp, avif: readAvif }

/** What the file `b` of `type` says besides its pixels. What can't be read is left out. */
export async function readMetadata(b, type) {
  let meta = null
  try {
    meta = await READ[type]?.(b)
  } catch {}
  return { ...meta, orientation: orientationOf(meta?.exif) }
}

const BARE = { jpg: bareJpeg, png: barePng, webp: bareWebp }
/** The file `b` of `type` without what it says besides its pixels, which stay as they are, and so does how it is turned. Null for an AVIF. */
export async function bare(b, type) {
  const out = BARE[type]?.(b)
  const { orientation } = await readMetadata(b, type)
  // without this header a WebP has no room for it
  if (!out || orientation < 2 || orientation > 8 || (type === 'webp' && !starts(out, 12, 'VP8X'))) return out ?? null
  return writeMetadata(out, type, { exif: withTags(null, [{ tag: 0x0112, type: 3, bytes: Uint8Array.of(0, orientation) }]) }, {}).bytes
}

// JSON of a node graph, in characters every reader of EXIF text takes
const plain = (s) => bytesOf(`${s.replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\0`)
const isAscii = (s) => /^[\x00-\x7f]*$/.test(s)
function comment(s) {
  if (isAscii(s)) return bytesOf(`ASCII\0\0\0${s}`)
  const wide = new Uint8Array(s.length * 2)
  for (let i = 0; i < s.length; i++) view(wide).setUint16(i * 2, s.charCodeAt(i))
  return join(bytesOf('UNICODE\0'), wide)
}

/** The texts of a PNG as EXIF, where the tools that wrote them look in other types of file: AUTOMATIC1111 in the comment, ComfyUI in the camera's name. */
function textsAsExif(exif, texts, most, left) {
  const { parameters, prompt, workflow, Comment, Description, Software } = texts
  const main = []
  if (Description) main.push({ tag: 0x010e, type: 2, bytes: bytesOf(`${Description}\0`) })
  if (Software) main.push({ tag: 0x0131, type: 2, bytes: bytesOf(`${Software}\0`) })
  const said = parameters || Comment
  const inner = said ? [{ tag: 0x9286, type: 7, bytes: comment(said) }] : []
  const graphs = []
  if (prompt) graphs.push(['prompt', { tag: 0x0110, type: 2, bytes: plain(`prompt:${prompt}`) }])
  if (workflow) graphs.push(['workflow', { tag: 0x010f, type: 2, bytes: plain(`workflow:${workflow}`) }])
  if (!main.length && !inner.length && !graphs.length) return exif
  // the workflow goes first when there is no room for all
  for (let n = graphs.length; n >= 0; n--) {
    const out = withTags(exif, [...main, ...graphs.slice(0, n).map((g) => g[1])], inner)
    if (out.length <= most) {
      left.push(...graphs.slice(n).map((g) => g[0]))
      return out
    }
  }
  left.push('prompt')
  return exif
}

/** The file `b` of `type` with `meta` of the original added. `turned` says that its pixels are upright already. Answers the names of what had no room as `left`. */
export function writeMetadata(b, type, meta, { width, height, turned }) {
  const left = []
  // Curio, as other programs, reads no larger EXIF in an AVIF than a JPG can hold
  const most = type === 'jpg' || type === 'avif' ? LONGEST_SEGMENT - 8 : Infinity
  let { exif, xmp } = meta
  if (exif && turned) exif = upright(exif, width, height)
  if (xmp && turned) xmp = bytesOf(text.decode(xmp).replace(/(tiff:Orientation(?:=["']|>))[2-8]/g, '$11'))
  if (exif && exif.length > most) {
    exif = undefined
    left.push('EXIF')
  }
  if (type !== 'png' && meta.texts) exif = textsAsExif(exif, meta.texts, most, left)
  const all = { ...meta, exif, xmp }
  if (!exif && !xmp && (type !== 'png' || !meta.chunks?.length)) return { bytes: b, left }
  const write = { jpg: writeJpeg, png: writePng, webp: writeWebp, avif: writeAvif }[type]
  return { bytes: type === 'webp' ? write(b, all, { width, height }) : write(b, all, left), left }
}
