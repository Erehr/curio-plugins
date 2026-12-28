// Runs a model: pictures and text in, vectors out. Nothing here knows of the library or the page.
import * as T from '../lib/transformers.min.js'
import { readFile } from './files.js'

T.env.backends.onnx.wasm.wasmPaths = new URL('../lib/', import.meta.url).href
// pages aren't cross-origin isolated, which threads need
T.env.backends.onnx.wasm.numThreads = 1
// a model is read from the files kept on this computer and never from the network, whatever the library asks for
const known = new Map()
T.env.useBrowserCache = T.env.useWasmCache = false
T.env.fetch = async (url) => {
  // it looks for some files under `main`, whichever revision it was given
  const [, repo, file] = /^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/[^/]+\/(.+)$/.exec(String(url)) || []
  const blob = known.has(repo) ? await readFile(known.get(repo), file) : null
  return blob ? new Response(blob, { headers: { 'content-length': String(blob.size) } }) : new Response(null, { status: 404 })
}

const IDLE_MS = 5 * 60_000
// A run on the graphics card takes seconds even on a slow one, so one of two minutes doesn't end.
// It is timed in steps, as the clock goes on while the computer sleeps.
const STEP_MS = 5000
const HANG_STEPS = 24

/** What `work` gives; `hung` is called when it doesn't end, and gives the error. */
function ending(work, hung) {
  let timer
  const hang = new Promise((_, reject) => {
    let steps = 0
    timer = setInterval(() => ++steps === HANG_STEPS && reject(hung()), STEP_MS)
  })
  return Promise.race([work, hang]).finally(() => clearInterval(timer))
}

/** `v` scaled to length 1. */
function unit(v) {
  const len = Math.hypot(...v)
  // numbers too large for half precision come out as no number at all
  if (!(len > 0 && len < Infinity)) throw new Error('The model gave no usable result')
  return v.map((x) => x / len)
}

/** A vector for each row of what the model gave: its first `dim` numbers, scaled to length 1 again. */
function shorten({ data, dims: [rows, width] }, count, dim) {
  if (rows !== count) throw new Error(`The model gave ${rows} results for ${count}`)
  return Array.from({ length: rows }, (_, i) => unit(Float32Array.from(data.subarray(i * width, i * width + dim))))
}

const sum = (vectors) => vectors[0].map((_, i) => vectors.reduce((n, v) => n + v[i], 0))

// what each kind of model needs: `load(model, options)` answers `{ images(pictures, detail), searches(list), texts(list), dispose() }`, the first two with a row for each and `texts` with such rows for each way of reading them
const KINDS = {
  async embeddinggemma(model, options) {
    const config = await T.AutoConfig.from_pretrained(model.repo, options)
    config.audio_config = null
    const processor = await T.AutoProcessor.from_pretrained(model.repo, options)
    const net = await T.AutoModel.from_pretrained(model.repo, { ...options, config, dtype: model.dtype })
    const run = async (inputs) => (await net(inputs)).sentence_embedding
    return {
      async images(pictures, detail) {
        processor.image_processor.max_soft_tokens = detail.tokens
        // pictures in one flat list would make a single vector together
        return run(await processor(null, pictures.map((p) => [p])))
      },
      searches: async (list) => run(await processor(list.map((s) => `task: search result | query: ${s}`))),
      // as a document, which the model is made for, and by themselves, which tells words of other languages apart better
      texts: async (list) => [await run(await processor(list.map((t) => `title: none | text: ${t}`))), await run(await processor(list))],
      dispose: () => net.dispose(),
    }
  },
}

export class Embedder {
  constructor(model) {
    this.model = model
    known.set(model.repo, model)
    this.busy = Promise.resolve()
    this.net = null
    this.timer = null
    this.held = false
    this.average = null
    // the error of a run that didn't end, after which the runtime takes no other
    this.hung = null
  }

  /** Whether the model stays loaded, as loading takes seconds; let go, it is unloaded after a while without use. */
  hold(on) {
    if (on === this.held) return
    this.held = on
    // what goes wrong here is told by the search that needs the model
    if (on) this.#turn(() => {}).catch(() => {})
    else this.#idle()
  }

  #idle() {
    clearTimeout(this.timer)
    if (!this.held && this.net) this.timer = setTimeout(() => this.unload(), IDLE_MS)
  }

  async images(blobs, detail) {
    const pictures = await Promise.all(blobs.map((b) => T.RawImage.fromBlob(b)))
    return this.#turn(async (net) => shorten(await net.images(pictures, detail), pictures.length, this.model.dim))
  }

  texts(list) {
    return this.#turn(async (net) => {
      const ways = (await net.texts(list)).map((rows) => shorten(rows, list.length, this.model.dim))
      return list.map((_, i) => unit(sum(ways.map((w) => w[i]))))
    })
  }

  /** What to compare pictures and texts with for a search, see `texts` in models.js. */
  search(words) {
    return this.#turn(async (net) => {
      const { plain, bias } = this.model.texts
      const vectorsOf = async (list) => shorten(await net.searches(list), list.length, this.model.dim)
      this.average ??= sum(await vectorsOf(plain)).map((x) => x / plain.length)
      const [pictures] = await vectorsOf([words])
      return { pictures, texts: pictures.map((x, i) => x - bias * this.average[i]) }
    })
  }

  /** Frees the graphics card's memory; the next use loads the model again. */
  async unload() {
    clearTimeout(this.timer)
    // this would hang too
    if (this.hung) return
    const net = this.net
    this.net = null
    await net?.then((n) => n.dispose()).catch(() => {})
  }

  // one at a time: the runtime takes no second run while one is under way
  #turn(work) {
    const mine = this.busy.then(async () => {
      if (this.hung) throw this.hung
      clearTimeout(this.timer)
      try {
        this.net ??= this.#load()
        const net = await this.net
        return await (this.model.card ? ending(work(net), () => (this.hung = new Error('The graphics card stopped answering. Restart Curio to go on.'))) : work(net))
      } catch (e) {
        // a failed load or a lost graphics card starts anew next time
        await this.unload()
        throw e
      } finally {
        this.#idle()
      }
    })
    this.busy = mine.catch(() => {})
    return mine
  }

  #load() {
    return KINDS[this.model.kind](this.model, { revision: this.model.revision, device: this.model.card ? 'webgpu' : 'wasm' })
  }
}
