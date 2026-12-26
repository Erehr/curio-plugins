// Makes a JPG smaller without a change to its picture, as jpegtran does: its coefficients are read, never the pixels, and written again in progressive order with Huffman tables made for them.
import { join } from './metadata.js'

/** Thrown for a JPG this can't write again exactly: damaged, or of a rare kind such as 12 bits or arithmetic coding. */
export class CannotRepack extends Error {}
const refuse = (why) => {
  throw new CannotRepack(why)
}

// ---------------------------------------------------------------- reading

/** Finds a code's symbol by the next 16 bits: the symbol in the low byte, the code's length above it, 0 for no code. */
function readTable(counts, symbols) {
  const table = new Uint16Array(65536)
  let code = 0
  let k = 0
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < counts[len - 1]; i++) {
      const from = code++ << (16 - len)
      if (from >= 65536) refuse('bad table')
      table.fill((len << 8) | symbols[k++], from, from + (1 << (16 - len)))
    }
    code <<= 1
  }
  return table
}

class Bits {
  constructor(b, at) {
    this.b = b
    this.at = at
    this.hold = 0
    this.count = 0
    /** Bits given beyond the end of the data. */
    this.made = 0
  }

  #fill() {
    while (this.count <= 16) {
      let x = this.at < this.b.length ? this.b[this.at] : 0xff
      if (x === 0xff && this.b[this.at + 1] !== 0) {
        x = 0
        this.made += 8
      } else this.at += x === 0xff ? 2 : 1
      this.hold = ((this.hold << 8) | x) & 0xffffffff
      this.count += 8
    }
  }

  symbol(table) {
    if (this.count < 16) this.#fill()
    const found = table[(this.hold >>> (this.count - 16)) & 0xffff]
    if (!found) refuse('bad code')
    this.count -= found >> 8
    return found & 255
  }

  take(n) {
    if (!n) return 0
    if (this.count < n) this.#fill()
    this.count -= n
    return (this.hold >>> this.count) & ((1 << n) - 1)
  }

  /** A number of `n` bits as JPG writes signed ones. */
  signed(n) {
    const v = this.take(n)
    return n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v
  }

  /** Ends a stretch of coded data, where at most the padding of its last byte may be left. */
  end() {
    if (this.count < this.made) refuse('data missing')
    this.hold = this.count = this.made = 0
  }
}

/** Calls `visit(component, index of the block in it)` for each block of a scan, and `restart` between its intervals. */
function eachBlock(frame, parts, interval, visit, restart) {
  let left = interval
  const next = () => {
    if (!interval) return
    if (!left) {
      restart()
      left = interval
    }
    left--
  }
  if (parts.length === 1) {
    const [c] = parts
    for (let y = 0; y < c.high; y++) for (let x = 0; x < c.wide; x++) {
      next()
      visit(c, y * c.stride + x)
    }
    return
  }
  for (let my = 0; my < frame.mcusHigh; my++) for (let mx = 0; mx < frame.mcusWide; mx++) {
    next()
    for (const c of parts) for (let v = 0; v < c.v; v++) for (let h = 0; h < c.h; h++) visit(c, (my * c.v + v) * c.stride + mx * c.h + h)
  }
}

function readFrame(b, at) {
  if (b[at] !== 8) refuse('not 8 bits')
  const height = (b[at + 1] << 8) | b[at + 2]
  const width = (b[at + 3] << 8) | b[at + 4]
  if (!width || !height) refuse('no size')
  const parts = Array.from({ length: b[at + 5] }, (_, i) => ({ i, id: b[at + 6 + i * 3], h: b[at + 7 + i * 3] >> 4, v: b[at + 7 + i * 3] & 15, before: 0 }))
  if (!parts.length || parts.some((c) => !c.h || !c.v)) refuse('bad frame')
  const hMax = Math.max(...parts.map((c) => c.h))
  const vMax = Math.max(...parts.map((c) => c.v))
  const mcusWide = Math.ceil(width / 8 / hMax)
  const mcusHigh = Math.ceil(height / 8 / vMax)
  for (const c of parts) {
    c.wide = Math.ceil(Math.ceil((width * c.h) / hMax) / 8)
    c.high = Math.ceil(Math.ceil((height * c.v) / vMax) / 8)
    c.stride = mcusWide * c.h
    c.rows = mcusHigh * c.v
    c.data = new Int16Array(c.stride * c.rows * 64)
  }
  return { parts, width, height, mcusWide, mcusHigh }
}

function readScan(bits, frame, parts, { from, to, high, low, interval, progressive }) {
  let run = 0
  const one = 1 << low
  const dcFirst = (c, d, at) => {
    c.before += bits.signed(bits.symbol(c.dc))
    d[at] = c.before << low
  }
  const refined = (d, i) => {
    if (bits.take(1) && !(d[i] & one)) d[i] += d[i] > 0 ? one : -one
  }
  const read = !progressive
    ? (c, d, at) => {
        dcFirst(c, d, at)
        for (let k = 1; k < 64; k++) {
          const rs = bits.symbol(c.ac)
          const s = rs & 15
          if (!s && rs !== 0xf0) break
          k += rs >> 4
          if (k > 63) refuse('too many numbers')
          if (s) d[at + k] = bits.signed(s)
        }
      }
    : !from
      ? high ? (c, d, at) => bits.take(1) && (d[at] |= one) : dcFirst
      : !high
        ? (c, d, at) => {
            if (run) return run--
            for (let k = from; k <= to; k++) {
              const rs = bits.symbol(c.ac)
              const r = rs >> 4
              const s = rs & 15
              if (!s && r < 15) {
                run = (1 << r) - 1 + bits.take(r)
                break
              }
              k += r
              if (k > 63) refuse('too many numbers')
              if (s) d[at + k] = bits.signed(s) * one
            }
          }
        : (c, d, at) => {
            let k = from
            if (!run) for (; k <= to; k++) {
              const rs = bits.symbol(c.ac)
              let r = rs >> 4
              const s = rs & 15
              if (!s && r < 15) {
                run = (1 << r) + bits.take(r)
                break
              }
              const value = s ? (bits.take(1) ? one : -one) : 0
              for (; k <= to; k++) {
                if (d[at + k]) refined(d, at + k)
                else if (--r < 0) break
              }
              if (value && k <= to) d[at + k] = value
            }
            if (!run) return
            for (; k <= to; k++) if (d[at + k]) refined(d, at + k)
            run--
          }
  for (const c of parts) c.before = 0
  eachBlock(frame, parts, interval, (c, block) => read(c, c.data, block * 64), () => {
    bits.end()
    if (bits.b[bits.at] !== 0xff || (bits.b[bits.at + 1] & 0xf8) !== 0xd0) refuse('no restart mark')
    bits.at += 2
    run = 0
    for (const c of parts) c.before = 0
  })
  bits.end()
}

/** The parts of a JPG: `kept`, its segments as they are, `frame` with the coefficients in the order the file has them, and the bytes `after` its end. */
function read(b) {
  const kept = []
  const tables = { dc: [], ac: [] }
  let frame = null
  let progressive = false
  let interval = 0
  let scans = 0
  let i = 2
  for (;;) {
    if (i + 2 > b.length) refuse('no end')
    if (b[i] !== 0xff) refuse('no mark')
    const marker = b[i + 1]
    if (marker === 0xff) {
      i++
      continue
    }
    if (marker === 0xd9) break
    const end = i + 2 + ((b[i + 2] << 8) | b[i + 3])
    if (end > b.length) refuse('no end')
    const at = i + 4
    if (marker === 0xc4) {
      for (let k = at; k < end;) {
        const counts = b.subarray(k + 1, k + 17)
        const n = counts.reduce((a, x) => a + x, 0)
        tables[b[k] >> 4 ? 'ac' : 'dc'][b[k] & 15] = readTable(counts, b.subarray(k + 17, k + 17 + n))
        k += 17 + n
      }
    } else if (marker === 0xdd) interval = (b[at] << 8) | b[at + 1]
    else if (marker === 0xda) {
      if (!frame) refuse('no frame')
      const parts = Array.from({ length: b[at] }, (_, k) => {
        const c = frame.parts.find((p) => p.id === b[at + 1 + k * 2])
        if (!c) refuse('no such part')
        const which = b[at + 2 + k * 2]
        return Object.assign(c, { dc: tables.dc[which >> 4], ac: tables.ac[which & 15] })
      })
      const k = at + 1 + parts.length * 2
      const scan = { from: b[k], to: b[k + 1], high: b[k + 2] >> 4, low: b[k + 2] & 15, interval, progressive }
      const [dc, ac] = progressive ? [!scan.from && !scan.high, !!scan.from] : [true, true]
      if (parts.some((c) => (dc && !c.dc) || (ac && !c.ac)) || (progressive && (scan.to > 63 || (scan.from && parts.length > 1)))) refuse('bad scan')
      const bits = new Bits(b, end)
      readScan(bits, frame, parts, scan)
      scans++
      i = bits.at
      continue
    } else if (marker >= 0xc0 && marker <= 0xcf) {
      if (marker > 0xc2 || frame) refuse('not supported')
      progressive = marker === 0xc2
      frame = readFrame(b, at)
      kept.push({ marker: 0xc2, data: b.subarray(at, end) })
    } else {
      // a quantization table put in later would apply to what follows it only
      if (marker === 0xdb && scans) refuse('late table')
      kept.push({ marker, data: b.subarray(at, end) })
    }
    i = end
  }
  if (!scans) refuse('no picture')
  // what fills up the edges is never shown, and the order it is written in here has no room for all of it
  for (const c of frame.parts) for (let y = 0; y < c.rows; y++) for (let x = y < c.high ? c.wide : 0; x < c.stride; x++) {
    const block = (y * c.stride + x) * 64
    c.data.fill(0, block + (interleaved(frame) ? 1 : 0), block + 64)
  }
  return { kept, frame, after: b.subarray(i + 2) }
}

// ---------------------------------------------------------------- writing

/** Whether the first numbers of all parts go into one scan, which holds ten blocks at a time. */
const interleaved = ({ parts }) => parts.length > 1 && parts.length <= 4 && parts.reduce((n, c) => n + c.h * c.v, 0) <= 10

/** The scans, coarse ones first, as jpegtran orders them. */
function scansOf(frame) {
  const { parts } = frame
  const dc = (high, low) => (interleaved(frame) ? [parts] : parts.map((c) => [c])).map((of) => ({ of, from: 0, to: 0, high, low }))
  const ac = (c, from, to, high, low) => ({ of: [c], from, to, high, low })
  if (parts.length === 3) {
    const [y, b, r] = parts
    return [...dc(0, 1), ac(y, 1, 5, 0, 2), ac(r, 1, 63, 0, 1), ac(b, 1, 63, 0, 1), ac(y, 6, 63, 0, 2), ac(y, 1, 63, 2, 1), ...dc(1, 0), ac(r, 1, 63, 1, 0), ac(b, 1, 63, 1, 0), ac(y, 1, 63, 1, 0)]
  }
  return [...dc(0, 1), ...parts.map((c) => ac(c, 1, 5, 0, 2)), ...parts.map((c) => ac(c, 6, 63, 0, 2)), ...parts.map((c) => ac(c, 1, 63, 2, 1)), ...dc(1, 0), ...parts.map((c) => ac(c, 1, 63, 1, 0))]
}

/** What a scan says, held until its Huffman tables are known. An entry has the bits in its low 16, how many above them, then the symbol before them plus one, and the table in bit 30. */
class Tokens {
  constructor() {
    this.list = new Int32Array(1 << 16)
    this.n = 0
  }

  add(table, symbol, count, bits) {
    if (this.n === this.list.length) {
      const more = new Int32Array(this.n * 2)
      more.set(this.list)
      this.list = more
    }
    this.list[this.n++] = (table << 30) | ((symbol + 1) << 21) | (count << 16) | bits
  }
}

const lengthOf = (v) => 32 - Math.clz32(v)
const LONGEST_RUN = 0x7fff
const MOST_WAITING = 937

function scanTokens(frame, { of, from, to, high, low }) {
  const out = new Tokens()
  if (!from) {
    const before = of.map(() => 0)
    eachBlock(frame, of, 0, high
      ? (c, block) => out.add(0, -1, 1, (c.data[block * 64] >> low) & 1)
      : (c, block) => {
          const k = of.indexOf(c)
          const v = c.data[block * 64] >> low
          const d = v - before[k]
          before[k] = v
          const n = lengthOf(Math.abs(d))
          out.add(k ? 1 : 0, n, n, (d < 0 ? d - 1 : d) & ((1 << n) - 1))
        })
    return out
  }

  let run = 0
  // bits that sharpen numbers already sent, which go out after the symbol they belong to
  const waiting = new Uint8Array(1100)
  let held = 0
  const flush = (start, end) => {
    for (let i = start; i < end;) {
      let bits = 0
      let n = 0
      for (; n < 16 && i < end; n++) bits = (bits << 1) | waiting[i++]
      out.add(0, -1, n, bits)
    }
  }
  const endRun = () => {
    if (!run) return
    const n = lengthOf(run) - 1
    out.add(0, n << 4, n, run & ((1 << n) - 1))
    run = 0
    flush(0, held)
    held = 0
  }

  eachBlock(frame, of, 0, high
    ? (c, block) => {
        const d = c.data
        const at = block * 64
        let last = 0
        for (let k = to; k >= from && !last; k--) if (Math.abs(d[at + k]) >> low === 1) last = k
        let zeros = 0
        // where this block's own waiting bits begin
        let own = held
        for (let k = from; k <= to; k++) {
          const v = Math.abs(d[at + k]) >> low
          if (!v) {
            zeros++
            continue
          }
          while (zeros > 15 && k <= last) {
            const mine = waiting.slice(own, held)
            held = own
            endRun()
            out.add(0, 0xf0, 0, 0)
            zeros -= 16
            waiting.set(mine)
            flush(0, mine.length)
            own = held = 0
          }
          if (v > 1) {
            waiting[held++] = v & 1
            continue
          }
          const mine = waiting.slice(own, held)
          held = own
          endRun()
          out.add(0, (zeros << 4) | 1, 1, d[at + k] < 0 ? 0 : 1)
          waiting.set(mine)
          flush(0, mine.length)
          own = held = 0
          zeros = 0
        }
        if (!zeros && held === own) return
        run++
        if (run === LONGEST_RUN || held > MOST_WAITING) endRun()
      }
    : (c, block) => {
        const d = c.data
        const at = block * 64
        let zeros = 0
        for (let k = from; k <= to; k++) {
          const v = Math.abs(d[at + k]) >> low
          if (!v) {
            zeros++
            continue
          }
          endRun()
          for (; zeros > 15; zeros -= 16) out.add(0, 0xf0, 0, 0)
          const n = lengthOf(v)
          out.add(0, (zeros << 4) | n, n, d[at + k] < 0 ? ~v & ((1 << n) - 1) : v)
          zeros = 0
        }
        if (zeros && ++run === LONGEST_RUN) endRun()
      })
  endRun()
  return out
}

/** The best Huffman table for how often each symbol comes, by the method of the JPG standard (K.2). */
function bestTable(often) {
  const freq = new Float64Array(257)
  freq.set(often)
  // keeps the code of ones only free, as the standard wants
  freq[256] = 1
  const size = new Uint8Array(257)
  const others = new Int16Array(257).fill(-1)
  for (;;) {
    let a = -1
    let b = -1
    for (let i = 0; i < 257; i++) if (freq[i] && (a < 0 || freq[i] <= freq[a])) a = i
    for (let i = 0; i < 257; i++) if (freq[i] && i !== a && (b < 0 || freq[i] <= freq[b])) b = i
    if (b < 0) break
    freq[a] += freq[b]
    freq[b] = 0
    for (size[a]++; others[a] >= 0; size[a]++) a = others[a]
    others[a] = b
    for (size[b]++; others[b] >= 0; size[b]++) b = others[b]
  }
  const counts = new Uint16Array(258)
  for (const s of size) if (s) counts[s]++
  for (let i = 257; i > 16; i--) while (counts[i]) {
    let j = i - 2
    while (!counts[j]) j--
    counts[i] -= 2
    counts[i - 1]++
    counts[j + 1] += 2
    counts[j]--
  }
  let longest = 16
  while (longest && !counts[longest]) longest--
  counts[longest]--
  const symbols = [...Array(256).keys()].filter((s) => size[s]).sort((x, y) => size[x] - size[y] || x - y)
  const codes = new Uint32Array(256)
  let code = 0
  let k = 0
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < counts[len]; i++) codes[symbols[k++]] = (len << 16) | code++
    code <<= 1
  }
  return { counts: Uint8Array.from(counts.subarray(1, 17)), symbols: Uint8Array.from(symbols), codes }
}

function coded({ list, n }, tables) {
  let out = new Uint8Array(n * 2 + 64)
  let at = 0
  let hold = 0
  let count = 0
  const put = (bits, len) => {
    hold = (hold << len) | bits
    count += len
    while (count >= 8) {
      count -= 8
      const x = (hold >>> count) & 255
      out[at++] = x
      if (x === 255) out[at++] = 0
    }
    hold &= (1 << count) - 1
  }
  for (let i = 0; i < n; i++) {
    if (at + 16 > out.length) {
      const more = new Uint8Array(out.length * 2)
      more.set(out)
      out = more
    }
    const t = list[i]
    const symbol = ((t >> 21) & 511) - 1
    if (symbol >= 0) {
      const code = tables[t >> 30].codes[symbol]
      put(code & 0xffff, code >> 16)
    }
    const len = (t >> 16) & 31
    if (len) put(t & 0xffff, len)
  }
  if (count) put((1 << (8 - count)) - 1, 8 - count)
  return out.subarray(0, at)
}

const marked = (marker, ...data) => {
  const body = join(...data)
  return join(Uint8Array.of(0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255), body)
}

function writeScan(frame, scan) {
  const tokens = scanTokens(frame, scan)
  const often = [new Uint32Array(256), new Uint32Array(256)]
  for (let i = 0; i < tokens.n; i++) {
    const symbol = ((tokens.list[i] >> 21) & 511) - 1
    if (symbol >= 0) often[tokens.list[i] >> 30][symbol]++
  }
  const tables = often.map((o) => (o.some(Boolean) ? bestTable(o) : null))
  const kind = scan.from ? 16 : 0
  const parts = scan.of.flatMap((c, k) => [c.id, scan.from ? 0 : (k ? 1 : 0) << 4])
  return [
    ...tables.flatMap((t, k) => (t ? [marked(0xc4, Uint8Array.of(kind | k), t.counts, t.symbols)] : [])),
    marked(0xda, Uint8Array.of(scan.of.length, ...parts, scan.from, scan.to, (scan.high << 4) | scan.low)),
    coded(tokens, tables),
  ]
}

// ---------------------------------------------------------------- pictures behind the first

const MPF = 'MPF\0'
/** Phones put more pictures behind the end of a JPG, such as its bright parts for HDR, and list where they begin. Moves that list along with them. */
function movePictures(b, was, now) {
  let i = 2
  while (b[i] === 0xff && b[i + 1] !== 0xda) {
    const marker = b[i + 1]
    const at = i + 4
    const end = i + 2 + ((b[i + 2] << 8) | b[i + 3])
    i = end
    if (marker !== 0xe2 || String.fromCharCode(...b.subarray(at, at + 4)) !== MPF) continue
    const v = new DataView(b.buffer, b.byteOffset + at + 4, end - at - 4)
    const le = v.getUint16(0) === 0x4949
    const ifd = v.getUint32(4, le)
    for (let n = 0; n < v.getUint16(ifd, le); n++) {
      const e = ifd + 2 + n * 12
      if (v.getUint16(e, le) !== 0xb002) continue
      const list = v.getUint32(e + 8, le)
      for (let k = 0; k < v.getUint32(e + 4, le) / 16; k++) {
        const size = list + k * 16 + 4
        if (!k) v.setUint32(size, now, le)
        else if (v.getUint32(size + 4, le)) v.setUint32(size + 4, v.getUint32(size + 4, le) + now - was, le)
      }
    }
  }
}

// ---------------------------------------------------------------- the whole

function same(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** The JPG `b` with the same picture in fewer bytes. `keeps(marker, data)` says which of its segments stay, and `all` whether what follows its end does. */
export function repackJpeg(b, { keeps = () => true, all = true } = {}) {
  const { kept, frame, after } = read(b)
  const stays = kept.filter((s) => s.marker < 0xe0 || keeps(s.marker, s.data))
  const picture = join(Uint8Array.of(0xff, 0xd8), ...stays.map((s) => marked(s.marker, s.data)), ...scansOf(frame).flatMap((s) => writeScan(frame, s)), Uint8Array.of(0xff, 0xd9))
  // read again, so that no mistake here can cost a picture
  const again = read(picture).frame
  if (!frame.parts.every((c, i) => same(c.data, again.parts[i].data))) refuse('not the same')
  const { width, height } = frame
  if (!all || !after.length) return { bytes: picture, width, height }
  const out = join(picture, after)
  movePictures(out, b.length - after.length, picture.length)
  return { bytes: out, width, height }
}
