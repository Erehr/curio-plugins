// Runs a model on one tile. Used in a worker, or in the page where a worker can't start.
import * as ort from '../lib/onnxruntime/ort.webgpu.min.mjs'

ort.env.wasm.wasmPaths = new URL('../lib/onnxruntime/', import.meta.url).href
// threads need a page isolated from others, so tiles are spread over workers instead
ort.env.wasm.numThreads = 1

let open = null
/** A session runs one tile at a time. */
let turn = Promise.resolve()

async function session({ key, url, sizes }, device) {
  const id = `${key}/${device}`
  if (open?.id === id) return open.session
  const old = open
  open = null
  await old?.session.release()
  const made = await ort.InferenceSession.create(url, { executionProviders: [device === 'processor' ? 'wasm' : 'webgpu'], freeDimensionOverrides: sizes })
  open = { id, session: made }
  return made
}

/** Runs the model on the `channels` of a tile's RGBA pixels. */
async function run(model, device, pixels, channels) {
  const s = await session(model, device)
  const { tile } = model
  const n = tile * tile
  const { type } = s.inputMetadata[0]
  const input = new (type === 'float16' ? Float16Array : Float32Array)(3 * n)
  for (let c = 0; c < 3; c++) for (let i = 0, k = channels[c]; i < n; i++, k += 4) input[c * n + i] = pixels[k] / 255
  const tensor = new ort.Tensor(type, input, [1, 3, tile, tile])
  const out = (await s.run({ [s.inputNames[0]]: tensor }))[s.outputNames[0]]
  const data = await out.getData()
  const { dims } = out
  out.dispose()
  tensor.dispose()
  return { data, dims, side: dims.at(-1) }
}

/** How many times larger the model makes a picture, 0 when it makes something else. */
export async function step({ model, device }) {
  const mine = turn.then(() => run(model, device, new Uint8Array(model.tile * model.tile * 4), [0, 1, 2]))
  turn = mine.catch(() => {})
  const { dims, side } = await mine
  return dims.length === 4 && dims[1] === 3 && dims[2] === side ? side / model.tile : 0
}

/** Smaller by the whole number `by`, for models that enlarge more than twice as much as is asked for. */
function shrunk({ data, side }, by) {
  const to = side / by
  const out = new Float32Array(3 * to * to)
  for (let c = 0, k = 0; c < 3; c++) for (let y = 0; y < to; y++) for (let x = 0; x < to; x++) {
    let sum = 0
    for (let j = 0; j < by; j++) for (let i = 0; i < by; i++) sum += data[(c * side + y * by + j) * side + x * by + i]
    out[k++] = sum / by ** 2
  }
  return { data: out, side: to }
}

/** For each of `n` pixels of the result the two enlarged ones that make it up, from `first` on, and how much the first of them counts. `ratio` enlarged ones, up to 2, come to one of the result. */
function parts(n, first, ratio) {
  const out = { a: new Uint32Array(n), b: new Uint32Array(n), share: new Float32Array(n) }
  for (let i = 0; i < n; i++) {
    const from = i * ratio
    const a = Math.floor(from + 1e-6)
    const inA = Math.min(a + 1, from + ratio) - from
    out.a[i] = first + a
    out.b[i] = first + a + (inA < ratio - 1e-6 ? 1 : 0)
    out.share[i] = inA / ratio
  }
  return out
}

/** Writes channel `from` of what the model gave into channel `to` of `out`. */
function put(out, to, { data, side }, from, across, down) {
  const first = from * side * side
  let k = to
  for (let y = 0; y < down.a.length; y++) {
    const [top, low, share] = [first + down.a[y] * side, first + down.b[y] * side, down.share[y]]
    for (let x = 0; x < across.a.length; x++, k += 4) {
      const [a, b, s] = [across.a[x], across.b[x], across.share[x]]
      out[k] = (s === 1 && share === 1 ? data[top + a] : (data[top + a] * s + data[top + b] * (1 - s)) * share + (data[low + a] * s + data[low + b] * (1 - s)) * (1 - share)) * 255
    }
  }
}

/**
 * Enlarges `w` by `h` pixels of a tile to `scale` times their size. They begin `left` and `top` before the end of its margin.
 * `device` is `half`, `full` or `processor`, `alpha` whether some of the tile is see-through.
 */
export async function tile({ model, device, pixels, w, h, left, top, scale, alpha }) {
  // the next tile is on the graphics card while this one becomes pixels
  const mine = turn.then(async () => [await run(model, device, pixels, [0, 1, 2]), alpha ? await run(model, device, pixels, [3, 3, 3]) : null])
  turn = mine.catch(() => {})
  const fitting = (made) => {
    const ratio = made && made.side / model.tile / scale
    return ratio > 2 ? shrunk(made, Math.floor(ratio)) : made
  }
  const [colors, clear] = (await mine).map(fitting)
  const step = colors.side / model.tile
  const across = parts(w * scale, (model.margin - left) * step, step / scale)
  const down = parts(h * scale, (model.margin - top) * step, step / scale)
  const out = new Uint8ClampedArray(w * h * scale ** 2 * 4)
  for (let c = 0; c < 3; c++) put(out, c, colors, c, across, down)
  if (alpha) put(out, 3, clear, 0, across, down)
  for (let i = 3; i < out.length; i += 4) {
    if (!alpha || out[i] > 250) out[i] = 255
    else if (out[i] < 5) out[i] = 0
  }
  return out
}
