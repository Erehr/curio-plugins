// The models to choose from: those that come with the plugin, and those people put in its folder.
import { inputsOf } from './onnx.js'

const local = (precision, file) => new URL(`../lib/models/${file}${precision === 'half' ? '_fp16' : ''}.onnx`, import.meta.url).href

// A tile's size is fixed, since the runtime mixes up its buffers when it isn't. Around it `margin` pixels are only there for the model to see.
// With 24 these agree to within 1 of 255 on what two tiles share, so they fit together without blending.
const BUILT_IN = { step: 4, tile: 256, margin: 24, overlap: 0, sizes: { height: 256, width: 256 } }
const FILES = { photo: '4xLocalSRPhoto_PULSE-64x8', photoBest: '4xLocalSRPhoto_PULSE-96x12', illustration: '4xLocalSRIllustration_PULSE-64x8', anime: '4xLocalSRAnime_PULSE-64x8' }
// the processor needs minutes for a tile; it looks further around a pixel than the others, so the borders are blended
const STRONG = { step: 4, tile: 256, margin: 32, overlap: 8, sizes: { height: 256, width: 256 }, cardOnly: true, url: () => new URL('../lib/models/RealESRGAN_x4plus_fp16.onnx', import.meta.url).href }

/** Where people put models of their own, in the plugin's folder on this computer. */
export const FOLDER = 'models'
const LARGEST_TILE = 256
const SMALLEST_TILE = 32
const TYPES = [1, 10]
const STEPS = [2, 3, 4, 8]

/** The models in the folder, as `{ key, name, size }`. */
export async function ownModels(curio) {
  const files = (await curio.plugin.data.list()).filter((f) => f.name.startsWith(`${FOLDER}/`) && /\.onnx$/i.test(f.name))
  return files.map((f) => ({ key: `own:${f.name.slice(FOLDER.length + 1)}`, name: f.name.slice(FOLDER.length + 1).replace(/\.onnx$/i, ''), size: f.size }))
}

let last = null
/** The model of `key`, ready to run: `url(device)` is where its file is, `step` how many times it enlarges. An own model is run once by `probe` to learn that. */
export async function modelOf(curio, key, probe) {
  if (key === 'photoStrong') return { ...STRONG, key }
  if (!key.startsWith('own:')) return { ...BUILT_IN, key, url: (device) => local(device, FILES[key]) }
  if (last?.key === key) return last.model
  const { url } = await curio.plugin.data.fileUrl({ name: `${FOLDER}/${key.slice(4)}` })
  const bytes = await fetch(url).then((r) => r.arrayBuffer())
  const [input, ...more] = inputsOf(new Uint8Array(bytes))
  if (more.length || input?.dims.length !== 4 || !TYPES.includes(input.type) || (typeof input.dims[1] === 'number' && input.dims[1] !== 3)) throw new Error('This model takes something other than a picture')
  const [, , height, width] = input.dims
  const tile = typeof height === 'number' ? height : typeof width === 'number' ? width : LARGEST_TILE
  if (tile < SMALLEST_TILE || (typeof width === 'number' && width !== tile)) throw new Error('This model takes pictures of a size that can\'t be used')
  const sizes = Object.fromEntries([[input.dims[0], 1], [height, tile], [width, tile]].filter(([name]) => typeof name === 'string'))
  // others may judge a pixel by the whole tile, so the borders are blended
  const blob = URL.createObjectURL(new Blob([bytes]))
  const model = { key, tile, margin: Math.ceil(tile / 8), overlap: Math.floor(tile / 32), sizes, heavy: bytes.byteLength > 10e6, url: () => blob }
  try {
    model.step = await probe(model)
    if (!STEPS.includes(model.step)) throw new Error(model.step === 1 ? 'This model changes pictures without enlarging them' : 'This model enlarges by a factor that can\'t be used')
  } catch (e) {
    URL.revokeObjectURL(blob)
    throw e
  }
  if (last) URL.revokeObjectURL(last.blob)
  last = { key, model, blob }
  return model
}
