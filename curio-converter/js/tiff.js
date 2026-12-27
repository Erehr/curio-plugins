// EXIF blocks: reading and adding tags without moving what is there, as the offsets in camera notes would no longer fit.

const SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 }
const EXIF_IFD = 0x8769
const ORIENTATION = 0x0112
// big-endian, as the tools that write prompts read the comment that way whatever the block says
const EMPTY = Uint8Array.of(0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0)

/** `block` as numbers read in its byte order, null when it is no EXIF block. */
function open(block) {
  if (!block || block.length < 14) return null
  const le = block[0] === 0x49 && block[1] === 0x49
  if (!le && !(block[0] === 0x4d && block[1] === 0x4d)) return null
  const v = new DataView(block.buffer, block.byteOffset, block.byteLength)
  return v.getUint16(2, le) === 42 ? { v, le, len: block.length } : null
}

/** The entries of the directory at `at` as `{ tag, type, count, at }`, and where the next one is. */
function directory({ v, le, len }, at) {
  const entries = []
  if (at < 8 || at + 2 > len) return { entries, next: 0 }
  const n = v.getUint16(at, le)
  const end = at + 2 + n * 12
  if (end > len) return { entries, next: 0 }
  for (let i = 0; i < n; i++) {
    const e = at + 2 + i * 12
    entries.push({ tag: v.getUint16(e, le), type: v.getUint16(e + 2, le), count: v.getUint32(e + 4, le), at: e })
  }
  // some programs leave out where the next one is
  return { entries, next: end + 4 > len ? 0 : v.getUint32(end, le) }
}

export const orientationOf = (block) => {
  const t = open(block)
  const e = t && directory(t, t.v.getUint32(4, t.le)).entries.find((x) => x.tag === ORIENTATION)
  return e ? t.v.getUint16(e.at + 8, t.le) : 1
}

/** `block` with the picture marked as upright and `width` by `height`, and without the small preview, which would still show the old one. */
export function upright(block, width, height) {
  const t = open(block)
  if (!t) return block
  const out = block.slice()
  const v = new DataView(out.buffer)
  const first = v.getUint32(4, t.le)
  const { entries, next } = directory(t, first)
  const link = entries.find((x) => x.tag === EXIF_IFD)
  const inner = link ? directory(t, v.getUint32(link.at + 8, t.le)).entries : []
  const now = { [ORIENTATION]: 1, 0x0100: width, 0x0101: height, 0xa002: width, 0xa003: height }
  for (const e of [...entries, ...inner]) if (e.tag in now) v[e.type === 3 ? 'setUint16' : 'setUint32'](e.at + 8, now[e.tag], t.le)
  if (!next) return out
  v.setUint32(first + 2 + entries.length * 12, 0, t.le)
  const thumb = directory(t, next).entries
  const start = thumb.find((x) => x.tag === 0x0201)
  const size = thumb.find((x) => x.tag === 0x0202)
  // mostly the last thing in the block, so it can be cut off
  const from = start && size ? v.getUint32(start.at + 8, t.le) : 0
  return from > next && from + v.getUint32(size.at + 8, t.le) >= out.length - 1 ? out.slice(0, from) : out
}

/** `block`, or a new one, with text tags added: `tags` in the main directory, `inner` in the EXIF one, each `{ tag, type, bytes }`. Tags that are there already stay as they are. */
export function withTags(block, tags, inner = []) {
  const base = open(block) ? block : EMPTY
  const t = open(base)
  const parts = [base]
  let size = base.length
  const push = (bytes) => {
    if (size % 2) {
      parts.push(new Uint8Array(1))
      size++
    }
    const at = size
    parts.push(bytes)
    size += bytes.length
    return at
  }
  const write = (old, next, added) => {
    const rows = old.map((e) => ({ tag: e.tag, raw: base.slice(e.at, e.at + 12) }))
    for (const a of added) {
      if (rows.some((r) => r.tag === a.tag)) continue
      const raw = new Uint8Array(12)
      const v = new DataView(raw.buffer)
      v.setUint16(0, a.tag, t.le)
      v.setUint16(2, a.type, t.le)
      v.setUint32(4, a.bytes.length / SIZES[a.type], t.le)
      if (a.bytes.length <= 4) raw.set(a.bytes, 8)
      else v.setUint32(8, push(a.bytes), t.le)
      rows.push({ tag: a.tag, raw })
    }
    rows.sort((a, b) => a.tag - b.tag)
    const out = new Uint8Array(2 + rows.length * 12 + 4)
    const v = new DataView(out.buffer)
    v.setUint16(0, rows.length, t.le)
    rows.forEach((r, i) => out.set(r.raw, 2 + i * 12))
    v.setUint32(2 + rows.length * 12, next, t.le)
    return push(out)
  }
  const main = directory(t, t.v.getUint32(4, t.le))
  let old = main.entries
  const added = [...tags]
  if (inner.length) {
    const link = old.find((e) => e.tag === EXIF_IFD)
    const at = write(link ? directory(t, t.v.getUint32(link.at + 8, t.le)).entries : [], 0, inner)
    old = old.filter((e) => e !== link)
    const bytes = new Uint8Array(4)
    new DataView(bytes.buffer).setUint32(0, at, t.le)
    added.push({ tag: EXIF_IFD, type: 4, bytes })
  }
  const at = write(old, main.next, added)
  const out = new Uint8Array(size)
  let i = 0
  for (const p of parts) {
    out.set(p, i)
    i += p.length
  }
  new DataView(out.buffer).setUint32(4, at, t.le)
  return out
}
