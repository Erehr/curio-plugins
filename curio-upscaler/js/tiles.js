// A picture enlarged tile by tile: on the graphics card, or on the processor with several tiles side by side.
const PROCESSOR_WORKERS = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 2))
/** Of a large model, each of which takes a gigabyte or more. */
const HEAVY_WORKERS = Math.min(2, PROCESSOR_WORKERS)
/** How far the colors beside see-through pixels are spread into them. */
const SPREAD = 24
/** Two, so the graphics card has the next tile ready. */
const AT_ONCE = 2

let device = null
/** Models the graphics card couldn't run. */
const tooMuch = new Set()
/** `half`, `full` or `processor`. */
async function best() {
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null)
  if (!adapter || adapter.info?.isFallbackAdapter) return 'processor'
  return adapter.features.has('shader-f16') && typeof Float16Array !== 'undefined' ? 'half' : 'full'
}

/** Whether the graphics card runs models in half precision. */
export const onCard = async () => (await (device ??= best())) === 'half'

const queue = []
const workers = []
const page = { busy: 0 }
let inPage = null
let ids = 0

function start() {
  const worker = { busy: 0, waiting: new Map(), it: new Worker(new URL('./tile-worker.js', import.meta.url), { type: 'module' }), started: false }
  worker.it.onmessage = ({ data: { id, out, error } }) => {
    worker.started = true
    const { resolve, reject } = worker.waiting.get(id)
    worker.waiting.delete(id)
    if (error) reject(new Error(error))
    else resolve(out)
  }
  worker.it.onerror = (e) => {
    workers.splice(workers.indexOf(worker), 1)
    worker.it.terminate()
    for (const { reject } of worker.waiting.values()) reject(Object.assign(new Error(e.message || 'The worker stopped'), { unstarted: !worker.started }))
  }
  workers.push(worker)
  return worker
}

async function work(worker, task, on) {
  const sent = { ...task, device: on, model: { ...task.model, url: task.model.url(on) } }
  try {
    if (inPage) return await (await inPage)[task.pixels ? 'tile' : 'step'](sent)
    return await new Promise((resolve, reject) => {
      const id = ++ids
      worker.waiting.set(id, { resolve, reject })
      worker.it.postMessage({ id, task: sent })
    })
  } catch (e) {
    if (e.unstarted) {
      // a page on another device has no origin, so its workers don't start
      inPage ??= import('./engine.js')
    } else if (on !== 'processor') {
      if (task.model.cardOnly) throw new Error('The graphics card can\'t run this model')
      console.warn('The graphics card can\'t run this model, the processor does:', e.message)
      tooMuch.add(task.model.key)
      on = 'processor'
    } else throw e
    return work(worker, task, on)
  }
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
      let worker
      if (inPage) worker = page
      else {
        const most = on !== 'processor' ? 1 : model.heavy ? HEAVY_WORKERS : PROCESSOR_WORKERS
        worker = workers.slice(0, most).sort((a, b) => a.busy - b.busy)[0]
        if (!worker || (worker.busy && workers.length < most)) worker = start()
      }
      if (worker.busy >= (on === 'processor' ? 1 : AT_ONCE)) return
      const { task, resolve, reject, signal } = queue.shift()
      if (signal?.aborted) continue
      worker.busy++
      work(worker, task, on).then(resolve, reject).finally(() => {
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
    const one = { task, resolve, reject, signal }
    queue.push(one)
    signal?.addEventListener('abort', () => {
      const i = queue.indexOf(one)
      if (i >= 0) queue.splice(i, 1)
      reject(new DOMException('Stopped', 'AbortError'))
    })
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

  /** The same with what the tile shares with those around it, `left` and `top` of it before the place. See-through pictures aren't blended, as that would thin them out. */
  piece(n) {
    const { x, y, w, h } = this.place(n)
    const over = this.alpha ? 0 : this.model.overlap
    const [left, top] = [Math.min(over, x), Math.min(over, y)]
    const [right, bottom] = [Math.min(over, this.image.width - x - w), Math.min(over, this.image.height - y - h)]
    return { x: x - left, y: y - top, w: w + left + right, h: h + top + bottom, left, top }
  }

  /** How much of each column or row of a tile covers the tile before it. */
  #ramp(n, before) {
    const over = 2 * this.model.overlap * this.scale
    return Float32Array.from({ length: n * this.scale }, (_, i) => (before && i < over ? (i + 0.5) / over : 1))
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
    const { w, h, left, top } = this.piece(n)
    const pixels = await this.tile(n, signal)
    const blended = left || top
    const drawn = blended ? pixels.slice() : pixels
    if (blended) {
      const [across, down] = [this.#ramp(w, left), this.#ramp(h, top)]
      for (let y = 0, k = 3; y < down.length; y++) for (let x = 0; x < across.length; x++, k += 4) if (down[y] * across[x] < 1) drawn[k] = 255 * down[y] * across[x]
    }
    this.shown.set(n, { bitmap: await createImageBitmap(new ImageData(drawn, w * this.scale, h * this.scale)), pixels: blended ? pixels : null })
  }

  /** The whole picture as pixels. `progress` gets how much of it is done, from 0 to 1. */
  async all(progress, signal) {
    const out = new Uint8ClampedArray(this.width * this.height * 4)
    const mine = new AbortController()
    const stop = AbortSignal.any([mine.signal, ...(signal ? [signal] : [])])
    const tiles = Array.from({ length: this.count }, (_, n) => {
      const tile = this.#drawn(n) ?? this.tile(n, stop)
      // the first to fail ends the loop below
      Promise.resolve(tile).catch(() => {})
      return tile
    })
    try {
      // in order, as each may be blended into those before it
      for (let n = 0; n < tiles.length; n++) {
        this.#lay(out, await tiles[n], n)
        tiles[n] = null
        progress((n + 1) / tiles.length)
      }
    } finally {
      mine.abort()
    }
    return out
  }

  #lay(out, tile, n) {
    const { x, y, w, h, left, top } = this.piece(n)
    const row = w * this.scale * 4
    const [across, down] = [this.#ramp(w, left), this.#ramp(h, top)]
    const blended = left ? 2 * this.model.overlap * this.scale : 0
    for (let j = 0; j < h * this.scale; j++) {
      const to = ((y * this.scale + j) * this.width + x * this.scale) * 4
      const mixed = down[j] < 1 ? w * this.scale : blended
      for (let i = 0; i < mixed; i++) {
        const share = down[j] * across[i]
        for (let c = 0; c < 3; c++) out[to + i * 4 + c] += (tile[j * row + i * 4 + c] - out[to + i * 4 + c]) * share
        out[to + i * 4 + 3] = 255
      }
      out.set(tile.subarray(j * row + mixed * 4, (j + 1) * row), to + mixed * 4)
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
