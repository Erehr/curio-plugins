// The encoders, each loaded when first used. `encode(image, options)` takes pixels as ImageData and answers the file's bytes.

const at = (path) => new URL(`../lib/${path}`, import.meta.url).href
const once = (load) => {
  let it = null
  return () => (it ??= load().catch((e) => {
    it = null
    throw e
  }))
}
const emscripten = (script, wasm) => once(async () => (await import(at(script))).default({ noInitialRun: true, locateFile: () => at(wasm) }))
const bindgen = (script, wasm) => once(async () => {
  const m = await import(at(script))
  await m.default(at(wasm))
  return m
})

const jpegli = once(() => import(at('jpegli/index.js')))
const mozjpeg = emscripten('mozjpeg/mozjpeg_enc.js', 'mozjpeg/mozjpeg_enc.wasm')
const webp = emscripten('webp/webp_enc_simd.js', 'webp/webp_enc_simd.wasm')
const avif = emscripten('avif/avif_enc.js', 'avif/avif_enc.wasm')
const oxipng = bindgen('oxipng/squoosh_oxipng.js', 'oxipng/squoosh_oxipng_bg.wasm')
const imagequant = bindgen('imagequant/libimagequant_wasm.js', 'imagequant/libimagequant_wasm_bg.wasm')

// the runtimes answer a window into their own memory, which the next call writes over
const own = (bytes) => {
  if (!bytes) throw new Error('The encoder gave no file')
  return new Uint8Array(bytes)
}

/** JPEGLI's distance for a quality from 1 to 100, as its own program works it out. */
const distance = (q) => (q >= 100 ? 0.01 : q >= 30 ? 0.1 + (100 - q) * 0.09 : (53 / 3000) * q * q - (23 / 20) * q + 25)

const WEBP = { quality: 75, target_size: 0, target_PSNR: 0, method: 4, sns_strength: 50, filter_strength: 60, filter_sharpness: 0, filter_type: 1, partitions: 0, segments: 4, pass: 1, show_compressed: 0, preprocessing: 0, autofilter: 0, partition_limit: 0, alpha_compression: 1, alpha_filtering: 1, alpha_quality: 100, lossless: 0, exact: 0, image_hint: 0, emulate_jpeg_size: 0, thread_level: 0, low_memory: 0, near_lossless: 100, use_delta_palette: 0, use_sharp_yuv: 0 }
const MOZJPEG = { quality: 75, baseline: false, arithmetic: false, progressive: true, optimize_coding: true, smoothing: 0, color_space: 3, quant_table: 3, trellis_multipass: false, trellis_opt_zero: false, trellis_opt_table: false, trellis_loops: 1, auto_subsample: false, chroma_subsample: 2, separate_chroma_quality: false, chroma_quality: 75 }
const AVIF = { quality: 50, qualityAlpha: -1, denoiseLevel: 0, tileColsLog2: 0, tileRowsLog2: 0, speed: 8, subsample: 1, chromaDeltaQ: false, sharpness: 0, tune: 0, enableSharpYUV: false, bitDepth: 8, lossless: false }

const PNG_EFFORT = 2

/** A PNG file made smaller without a change to its pixels. */
export const optimizePng = async (bytes) => own((await oxipng()).optimise(bytes, PNG_EFFORT, false, false))

export const ENCODERS = {
  jpegli: async (image, { quality, chroma }) => own(await (await jpegli()).encode(image, { distance: distance(quality), chromaSubsampling: chroma })),
  mozjpeg: async ({ data, width, height }, { quality, chroma }) => own((await mozjpeg()).encode(data, width, height, { ...MOZJPEG, quality, chroma_subsample: chroma === '444' ? 1 : 2 })),
  oxipng: async ({ data, width, height }) => own((await oxipng()).optimise_raw(data, width, height, PNG_EFFORT, false, false)),
  async imagequant({ data, width, height }, { colors }) {
    const m = await imagequant()
    const quantizer = new m.ImageQuantizer()
    quantizer.setMaxColors(colors)
    quantizer.setSpeed(4)
    const result = quantizer.quantizeImage(data, width, height)
    result.setDithering(1)
    const png = m.encode_palette_to_png(result.getPaletteIndices(data, width, height), result.getPalette(), width, height)
    result.free()
    quantizer.free()
    return optimizePng(png)
  },
  webp: async ({ data, width, height }, { quality }) => own((await webp()).encode(data, width, height, { ...WEBP, quality })),
  webpLossless: async ({ data, width, height }) => own((await webp()).encode(data, width, height, { ...WEBP, lossless: 1 })),
  avif: async ({ data, width, height }, { quality }) => own((await avif()).encode(new Uint8Array(data.buffer), width, height, { ...AVIF, quality })),
  avifLossless: async ({ data, width, height }) => own((await avif()).encode(new Uint8Array(data.buffer), width, height, { ...AVIF, quality: 100, subsample: 3, lossless: true })),
}
