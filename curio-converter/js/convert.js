// One picture from its file to the file it becomes. Runs in a worker, or in the page where a worker can't start.
import { ENCODERS, optimizePng } from './encoders.js'
import { CannotRepack, repackJpeg } from './jpeg.js'
import { barePng, readMetadata, typeOf, writeMetadata } from './metadata.js'
import { isAnimated, LONGEST_SIDE, MIME, onWhite, pixels, seeThrough, TURNS, turnsItself } from './picture.js'
import { withTags } from './tiff.js'

const LOSSLESS = { png: 'oxipng', webp: 'webpLossless', avif: 'avifLossless' }
/** A file of the same type has to be at least this much smaller. */
const WORTH_IT = 0.97

/** The colors of see-through pixels as the file has them, which a canvas rounds. Nothing where the graphics card can't take the picture. */
async function exactPixels(b, type, { width, height }) {
  const gl = new OffscreenCanvas(1, 1).getContext('webgl2')
  if (!gl || Math.max(width, height) > gl.getParameter(gl.MAX_TEXTURE_SIZE)) return null
  const bitmap = await createImageBitmap(new Blob([b], { type: MIME[type] }), { premultiplyAlpha: 'none' })
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
  bitmap.close()
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer())
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, gl.getParameter(gl.TEXTURE_BINDING_2D), 0)
  const data = new Uint8Array(width * height * 4)
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data)
  const failed = gl.getError()
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return failed ? null : new ImageData(new Uint8ClampedArray(data.buffer), width, height)
}

/** What a JPG keeps without its metadata: how its colors are meant. */
const COLOR_SEGMENTS = { 0xe0: 'JFIF', 0xe2: 'ICC_PROFILE', 0xee: 'Adobe' }
const isColor = (marker, data) => marker in COLOR_SEGMENTS && String.fromCharCode(...data.subarray(0, COLOR_SEGMENTS[marker].length)) === COLOR_SEGMENTS[marker]

/** The same picture in a smaller file of its own type, with its pixels, color profile and bits as they are. */
async function smaller(bytes, type, keep) {
  const { orientation } = await readMetadata(bytes, type)
  let size
  let out
  if (type === 'png') {
    const head = new DataView(bytes.buffer, bytes.byteOffset)
    size = { width: head.getUint32(16), height: head.getUint32(20) }
    out = await optimizePng(keep ? bytes : barePng(bytes))
  } else {
    ({ bytes: out, ...size } = repackJpeg(bytes, keep ? {} : { keeps: isColor, all: false }))
  }
  // how the picture is turned isn't metadata to leave out
  if (!keep && orientation in TURNS) out = writeMetadata(out, type, { exif: withTags(null, [{ tag: 0x0112, type: 3, bytes: Uint8Array.of(orientation, 0) }]) }, size).bytes
  if (out.length > bytes.length * WORTH_IT) return { skipped: 'small' }
  return { bytes: out, type, ...(orientation >= 5 ? { width: size.height, height: size.width } : size), left: [] }
}

/**
 * Converts the file `bytes`. `options`: `format` (`same` or a type), `lossless` (every pixel stays as it is, `settings` and `side` aside), `settings` by type (`encoder` and what it takes), `side` (longest side, 0 to keep the size), `metadata` (whether it is kept) and `transparent` (`white` puts such a picture on white for a JPG, `keep` leaves it as it is).
 * Answers `{ bytes, type, width, height, left }` with what had no room in `left`, or `{ skipped }` with the reason. `turned` that the web view shows the original on its side.
 */
export async function convert(bytes, options) {
  const from = typeOf(bytes)
  if (!from) return { skipped: 'type' }
  const type = options.format === 'same' ? from : options.format
  const settings = options.settings[type]
  if (!settings) return { skipped: 'format' }
  if (isAnimated(bytes, from)) return { skipped: 'animated' }
  const same = type === from

  const lossless = options.lossless && type in LOSSLESS
  const side = lossless ? 0 : options.side

  if (same && type === 'jpg' && options.lossless) {
    try {
      return await smaller(bytes, type, options.metadata)
    } catch (e) {
      if (e instanceof CannotRepack) return { skipped: 'damaged' }
      throw e
    }
  }
  if (same && type === 'png' && (lossless || settings.encoder === 'oxipng')) {
    const head = new DataView(bytes.buffer, bytes.byteOffset)
    if (!side || Math.max(head.getUint32(16), head.getUint32(20)) <= side) return smaller(bytes, type, options.metadata)
  }

  const meta = await readMetadata(bytes, from)
  const turn = meta.orientation in TURNS && !(await turnsItself(from)) ? meta.orientation : 0
  let { image, scaled } = await pixels(bytes, from, side, turn)
  const { width, height } = image
  if (Math.max(width, height) > LONGEST_SIDE[type]) return { skipped: 'large' }
  const clear = from === 'jpg' ? 'none' : seeThrough(image)
  if (type === 'jpg' && clear !== 'none') {
    if (clear === 'well' && options.transparent === 'keep') return { skipped: 'seeThrough' }
    onWhite(image)
  }
  if (lossless && clear !== 'none' && !turn) image = (await exactPixels(bytes, from, image).catch(() => null)) ?? image
  let out = await ENCODERS[lossless ? LOSSLESS[type] : settings.encoder ?? type](image, settings)
  let left = []
  if (options.metadata) ({ bytes: out, left } = writeMetadata(out, type, meta, { width, height, alpha: clear !== 'none', turned: true }))
  if (same && !scaled && out.length > bytes.length * WORTH_IT) return { skipped: 'small' }
  return { bytes: out, type, width, height, left, turned: !!turn }
}
