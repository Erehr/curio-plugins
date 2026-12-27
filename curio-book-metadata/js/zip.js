// Zip archives read and written with the browser's own deflate (CompressionStream), so no library ships with the plugin.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(bytes) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const utf8 = new TextDecoder('utf-8', { fatal: true })
// deflate gains next to nothing on these
const PACKED = /\.(?:jpe?g|png|gif|webp|avif|woff2?|mp3|m4a|mp4)$/i
const encodeUtf8 = (s) => new TextEncoder().encode(s)

async function transform(bytes, stream, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader()
  const parts = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) {
      await reader.cancel().catch(() => {})
      throw new Error('A file in the book is larger than its listing says')
    }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** The entries of a zip archive from its central directory, in archive order; directories are left out. */
export function listZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new Error('Not a zip archive')
  const count = view.getUint16(end + 10, true)
  const dirOffset = view.getUint32(end + 16, true)
  if (count === 0xffff || dirOffset === 0xffffffff) throw new Error('Zip64 archives are not supported')
  const entries = []
  let p = dirOffset
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) throw new Error('The zip directory is damaged')
    const flags = view.getUint16(p + 8, true)
    const method = view.getUint16(p + 10, true)
    const crc = view.getUint32(p + 16, true)
    const csize = view.getUint32(p + 20, true)
    const usize = view.getUint32(p + 24, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const offset = view.getUint32(p + 42, true)
    let name
    try {
      name = utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen))
    } catch {
      throw new Error('The names of the files in the book can\'t be read, so its file was left as it is')
    }
    if (csize === 0xffffffff || usize === 0xffffffff || offset === 0xffffffff) throw new Error('Zip64 archives are not supported')
    if (!name.endsWith('/')) entries.push({ name, method, crc, csize, usize, offset, encrypted: !!(flags & 1) })
    p += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

/** One entry's bytes, held against the size and checksum the archive lists: a damaged file packed again would pass for a sound one. */
export async function readEntry(bytes, entry) {
  if (entry.encrypted) throw new Error(`${entry.name} is encrypted`)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const at = entry.offset
  if (at + 30 > bytes.length || view.getUint32(at, true) !== 0x04034b50) throw new Error(`${entry.name}: damaged zip entry`)
  const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true)
  const data = bytes.subarray(start, start + entry.csize)
  if (data.length < entry.csize) throw new Error(`${entry.name}: the archive is cut short`)
  if (entry.method !== 0 && entry.method !== 8) throw new Error(`${entry.name}: unsupported compression`)
  const out = entry.method ? await transform(data, new DecompressionStream('deflate-raw'), entry.usize).catch(() => null) : data
  if (out?.length !== entry.usize || crc32(out) !== entry.crc) throw new Error(`${entry.name} in the book is damaged, so its file was left as it is`)
  return out
}

/**
 * Every file of an archive by name, in archive order.
 * `maxEntry` and `maxTotal` refuse an archive whose files would inflate past them, so a crafted book can't fill memory.
 */
export async function unzip(bytes, { maxEntry = 64 << 20, maxTotal = 1 << 30 } = {}) {
  const entries = listZip(bytes)
  let total = 0
  for (const e of entries) {
    if (e.usize > maxEntry) throw new Error(`${e.name} is too large (${Math.round(e.usize / 1048576)} MB)`)
    total += e.usize
  }
  if (total > maxTotal) throw new Error('The book is too large to rewrite')
  const files = new Map()
  for (const e of entries) {
    if (!files.has(e.name)) files.set(e.name, await readEntry(bytes, e))
  }
  return files
}

function dosTime(d) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

/** A zip archive of `[name, bytes, { store }]` in the order given, as a Blob; stored entries stay uncompressed, as an EPUB's mimetype must. */
export async function zip(entries) {
  const { time, date } = dosTime(new Date())
  const chunks = []
  const central = []
  let offset = 0
  for (const [name, bytes, opts] of entries) {
    const nameBytes = encodeUtf8(name)
    const crc = crc32(bytes)
    let method = 0
    let data = bytes
    if (!opts?.store && !PACKED.test(name) && bytes.length > 64) {
      const packed = await transform(bytes, new CompressionStream('deflate-raw'), Infinity)
      if (packed.length < bytes.length) {
        method = 8
        data = packed
      }
    }
    if (offset > 0xfffffff0 || data.length > 0xfffffff0) throw new Error('The book is too large for a zip archive')
    const head = new Uint8Array(30 + nameBytes.length)
    const h = new DataView(head.buffer)
    h.setUint32(0, 0x04034b50, true)
    h.setUint16(4, 20, true)
    h.setUint16(6, 0x0800, true)
    h.setUint16(8, method, true)
    h.setUint16(10, time, true)
    h.setUint16(12, date, true)
    h.setUint32(14, crc, true)
    h.setUint32(18, data.length, true)
    h.setUint32(22, bytes.length, true)
    h.setUint16(26, nameBytes.length, true)
    head.set(nameBytes, 30)
    const dir = new Uint8Array(46 + nameBytes.length)
    const d = new DataView(dir.buffer)
    d.setUint32(0, 0x02014b50, true)
    d.setUint16(4, 20, true)
    d.setUint16(6, 20, true)
    d.setUint16(8, 0x0800, true)
    d.setUint16(10, method, true)
    d.setUint16(12, time, true)
    d.setUint16(14, date, true)
    d.setUint32(16, crc, true)
    d.setUint32(20, data.length, true)
    d.setUint32(24, bytes.length, true)
    d.setUint16(28, nameBytes.length, true)
    d.setUint32(42, offset, true)
    dir.set(nameBytes, 46)
    chunks.push(head, data)
    central.push(dir)
    offset += head.length + data.length
  }
  const dirSize = central.reduce((n, c) => n + c.length, 0)
  const end = new Uint8Array(22)
  const e = new DataView(end.buffer)
  e.setUint32(0, 0x06054b50, true)
  e.setUint16(8, central.length, true)
  e.setUint16(10, central.length, true)
  e.setUint32(12, dirSize, true)
  e.setUint32(16, offset, true)
  return new Blob([...chunks, ...central, end], { type: 'application/epub+zip' })
}
