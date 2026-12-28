// A picture enlarged tile by tile: on the graphics card, or on the processor with several tiles side by side.
import { startWorker } from './start-worker.js'

const PROCESSOR_WORKERS = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 2))
/** Of a large model, each of which takes a gigabyte or more. */
const HEAVY_WORKERS = Math.min(2, PROCESSOR_WORKERS)
/** How far the colors beside see-through pixels are spread into them. */
const SPREAD = 24
/** Two, so the graphics card has the next tile ready. */
const AT_ONCE = 2
/** Tiles of a whole picture asked for ahead of the one that is laid. */
const AHEAD = 16

let device = null
/** Models the graphics card couldn't run. */
const tooMuch = new Set()
/** `half`, `full` or `processor`. */
async function best() {
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null)
  if (!adapter || adapter.info?.isFallbackAdapter) return 'processor'
  return adapter.features.has('shader-f16') && typeof Float16Array !== 'undefined' ? 'half' : 'full'
}

let changed = null
/** Whether the processor runs `model`. */
export const isSlow = async (model) => tooMuch.has(model.key) || (await (device ??= best())) === 'processor'
/** Has `f` called when the processor takes over from the graphics card. */
export const onSlow = (f) => (changed = f)

const queue = []
const workers = new Set()
const page = { busy: 0 }
let inPage = null
let ids = 0

/** Ends a worker, which gives back its memory. What it still had goes to another, or fails with `error`. */
function end(worker, error) {
  workers.delete(worker)
  worker.it.terminate()
  for (const { reject } of worker.waiting.values()) reject(error)
}

function start() {
  const worker = { busy: 0, waiting: new Map(), it: startWorker(new URL('./tile-worker.js', import.meta.url)), started: false }
  worker.it.onmessage = ({ data: { id, out, error } }) => {
    worker.started = true
    const { resolve, reject } = worker.waiting.get(id)
    worker.waiting.delete(id)
    if (error) reject(new Error(error))
    else resolve(out)
  }
  worker.it.onerror = (e) => end(worker, new Error(e.message || 'The worker stopped'))
  workers.add(worker)
  return worker
}

async function work(worker, task, on) {
  const sent = { ...task, device: on, model: { ...task.model, url: task.model.url(on) } }
  if (worker === page) return (await inPage)[task.pixels ? 'tile' : 'step'](sent)
  return new Promise((resolve, reject) => {
    const id = ++ids
    worker.waiting.set(id, { resolve, reject })
    worker.it.postMessage({ id, task: sent })
  })
}

/** Has a tile tried once more where that can help. Without an error `e` its worker was only ended. */
function failed(e, one, worker, on) {
  if (e) {
    // workers don't start everywhere
    if (worker !== page && !worker.started) inPage ??= import('./engine.js')
    else if (on === 'processor') return one.reject(e)
    else {
      console.warn('The graphics card can\'t run this model, the processor does:', e.message)
      tooMuch.add(one.task.model.key)
      changed?.()
      // the graphics card may be lost to it for good
      if (worker !== page) end(worker)
    }
  }
  queue.unshift(one)
}

let sending = false
async function next() {
  if (sending) return
  sending = true
  try {
    while (queue.length) {
      const usual = await (device ??= best())
      if (!queue.length) break
      const { model } = queue[0].task
      const on = tooMuch.has(model.key) ? 'processor' : usual
      let worker = page
      if (!inPage) {
        const most = on !== 'processor' ? 1 : model.heavy ? HEAVY_WORKERS : PROCESSOR_WORKERS
        for (const w of [...workers].slice(most)) if (!w.busy) end(w)
        worker = [...workers].slice(0, most).sort((a, b) => a.busy - b.busy)[0]
        if (!worker || (worker.busy && workers.size < most)) worker = start()
      }
      if (worker.busy >= (on === 'processor' ? 1 : AT_ONCE)) return
      const one = queue.shift()
      if (one.signal?.aborted) continue
      worker.busy++
      work(worker, one.task, on).then(one.resolve, (e) => failed(e, one, worker, on)).finally(() => {
        worker.busy--
        next()
      })
    }
  } finally {
    sending = false
  }
}

function run(task, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => {
      const i = queue.indexOf(one)
      if (i >= 0) queue.splice(i, 1)
      reject(new DOMException('Stopped', 'AbortError'))
    }
    const one = { task, signal, reject, resolve: (out) => {
      // it would keep every tile of a picture until the last one is done
      signal?.removeEventListener('abort', stop)
      resolve(out)
    } }
    queue.push(one)
    signal?.addEventListener('abort', stop)
    next()
  })
}

/** How many times `model` enlarges, found by running it. */
export const stepOf = (model) => run({ model })

/** Gives see-through pixels the color of those beside them, so that what lies under them doesn't darken the edges. */
function spreadColors({ data, width, height }) {
  const known = new Uint8Array(width * height)
  let edge = []
  for (let i = 0; i < known.length; i++) known[i] = data[i * 4 + 3] > 0 ? 1 : 0
  const beside = (i) => {
    const x = i % width
    return [x ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width < known.length ? i + width : -1].filter((k) => k >= 0)
  }
  for (let i = 0; i < known.length; i++) if (!known[i] && beside(i).some((k) => known[k])) edge.push(i)
  for (let round = 0; round < SPREAD && edge.length; round++) {
    for (const i of edge) {
      const from = beside(i).filter((k) => known[k] === 1)
      for (let c = 0; c < 3; c++) data[i * 4 + c] = from.reduce((n, k) => n + data[k * 4 + c], 0) / from.length
    }
    const later = new Set()
    for (const i of edge) known[i] = 1
    for (const i of edge) for (const k of beside(i)) if (!known[k]) later.add(k)
    edge = [...later]
  }
}

const spread = new WeakSet()

const mirrored = (i, n) => {
  if (n === 1) return 0
  const k = Math.abs(i) % (2 * n - 2)
  return k < n ? k : 2 * n - 2 - k
}

/** A picture on its way to `scale` times its size with `model`. `image` is ImageData, `alpha` whether it is see-through somewhere, in which case its hidden colors are written over. */
export class Enlarged {
  constructor(image, { model, scale, alpha }) {
    if (alpha && !spread.has(image)) {
      spreadColors(image)
      spread.add(image)
    }
    const core = model.tile - 2 * model.margin
    Object.assign(this, { image, model, scale, alpha, core, width: image.width * scale, height: image.height * scale, across: Math.ceil(image.width / core), down: Math.ceil(image.height / core), shown: new Map() })
  }

  /** The place of tile `n` in the original. */
  place(n) {
    const x = (n % this.across) * this.core
    const y = Math.floor(n / this.across) * this.core
    return { x, y, w: Math.min(this.core, this.image.width - x), h: Math.min(this.core, this.image.height - y) }
  }

  /** The same with what the tile shares with those around it, `left` and `top` of it before the place. */
  piece(n) {
    const { x, y, w, h } = this.place(n)
    const over = this.model.overlap
    const [left, top] = [Math.min(over, x), Math.min(over, y)]
    const [right, bottom] = [Math.min(over, this.image.width - x - w), Math.min(over, this.image.height - y - h)]
    return { x: x - left, y: y - top, w: w + left + right, h: h + top + bottom, left, top, right }
  }

  /** How tile `n` is laid over those before it, with which it shares `across` columns and `down` rows: `share(x, y)` of a pixel is its own. Where four tiles meet it also makes way for the next one, or their shares wouldn't add up to 1. */
  #blend(n) {
    const { w, h } = this.place(n)
    const { w: width, left, top, right } = this.piece(n)
    const { scale, model: { overlap } } = this
    const across = left && (left + Math.min(overlap, w)) * scale
    const down = top && (top + Math.min(overlap, h)) * scale
    const next = right && (overlap + right) * scale
    const ramp = (i, shared) => Math.min(1, (i + 0.5) / shared)
    const share = (x, y) => {
      const own = ramp(x, across)
      const row = ramp(y, down)
      const kept = ramp(width * scale - 1 - x, next)
      return (own * row * kept) / (1 - row + row * kept)
    }
    return { across, down, share }
  }

  get count() {
    return this.across * this.down
  }

  #task(n) {
    const { x, y } = this.place(n)
    const { w, h, left, top } = this.piece(n)
    const { data, width, height } = this.image
    const { tile, margin } = this.model
    const pixels = new Uint8Array(tile * tile * 4)
    const from = new Uint32Array(data.buffer, data.byteOffset, width * height)
    const to = new Uint32Array(pixels.buffer)
    const columns = Array.from({ length: tile }, (_, i) => mirrored(x - margin + i, width))
    for (let j = 0; j < tile; j++) {
      const row = mirrored(y - margin + j, height) * width
      for (let i = 0; i < tile; i++) to[j * tile + i] = from[row + columns[i]]
    }
    let alpha = false
    if (this.alpha) for (let i = 3; i < pixels.length && !alpha; i += 4) alpha = pixels[i] < 255
    return { model: this.model, scale: this.scale, pixels, w, h, left, top, alpha }
  }

  /** The pixels of tile `n`, enlarged. */
  tile(n, signal) {
    return run(this.#task(n), signal)
  }

  /** Enlarges tile `n` to be drawn, over those before it. */
  async show(n, signal) {
    const [w, h] = [this.piece(n).w * this.scale, this.piece(n).h * this.scale]
    const pixels = await this.tile(n, signal)
    const { across, down, share } = this.#blend(n)
    // see-through tiles are drawn as they are, since laying them over each other would thicken them
    const blended = !this.alpha && (across || down)
    const drawn = blended ? pixels.slice() : pixels
    if (blended) for (let y = 0; y < h; y++) for (let x = 0; x < (y < down ? w : across); x++) drawn[(y * w + x) * 4 + 3] = 255 * share(x, y)
    this.shown.set(n, { bitmap: await createImageBitmap(new ImageData(drawn, w, h)), pixels: blended ? pixels : null })
  }

  /** The whole picture as pixels. `progress` gets how much of it is done, from 0 to 1. */
  async all(progress, signal) {
    const out = new Uint8ClampedArray(this.width * this.height * 4)
    const mine = new AbortController()
    const stop = AbortSignal.any([mine.signal, ...(signal ? [signal] : [])])
    const tiles = []
    try {
      // in order, as each may be blended into those before it
      for (let n = 0; n < this.count; n++) {
        while (tiles.length < Math.min(this.count, n + AHEAD)) {
          const tile = this.#drawn(tiles.length) ?? this.tile(tiles.length, stop)
          // the first to fail ends the loop
          Promise.resolve(tile).catch(() => {})
          tiles.push(tile)
        }
        this.#lay(out, await tiles[n], n)
        tiles[n] = null
        progress((n + 1) / this.count)
      }
    } finally {
      mine.abort()
    }
    return out
  }

  #lay(out, tile, n) {
    const { x, y } = this.piece(n)
    const [w, h] = [this.piece(n).w * this.scale, this.piece(n).h * this.scale]
    const { across, down, share } = this.#blend(n)
    for (let j = 0; j < h; j++) {
      const from = j * w * 4
      const to = ((y * this.scale + j) * this.width + x * this.scale) * 4
      const mixed = j < down ? w : across
      for (let i = 0; i < mixed; i++) {
        const own = share(i, j)
        for (let k = i * 4; k < i * 4 + 4; k++) out[to + k] += (tile[from + k] - out[to + k]) * own
      }
      out.set(tile.subarray(from + mixed * 4, from + w * 4), to + mixed * 4)
    }
  }

  /** The pixels of a tile already drawn, which a canvas gives back exactly where nothing is see-through. */
  #drawn(n) {
    const { bitmap, pixels } = this.shown.get(n) ?? {}
    if (!bitmap || this.alpha) return null
    if (pixels) return pixels
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true })
    ctx.drawImage(bitmap, 0, 0)
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
  }

  close() {
    for (const { bitmap } of this.shown.values()) bitmap.close()
    this.shown.clear()
  }
}
