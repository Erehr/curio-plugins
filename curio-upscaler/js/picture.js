// A picture's file as pixels, upright.
import { ENCODERS } from './encoders.js'
import { chunks, riff, writeMetadata } from './metadata.js'
import { withTags } from './tiff.js'

export const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', bmp: 'image/bmp' }
/** The longest side a file of each type can have. */
export const LONGEST_SIDE = { jpg: 65500, webp: 16383, avif: 65535, png: 65535 }

export function isAnimated(b, type) {
  if (type === 'png') return [...chunks(b)].some((c) => c.type === 'acTL')
  if (type === 'webp') return [...riff(b)].some((c) => c.type === 'ANIM')
  if (type === 'avif') return String.fromCharCode(...b.subarray(8, 12)) === 'avis'
  if (type !== 'gif') return false
  // a second picture comes with a second control block
  let n = 0
  for (let i = 13; i + 3 < b.length && n < 2; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 4) n++
  return n > 1
}

/** How much of a picture is see-through: `none`, `barely` for a few softened pixels, as at the corners of a screenshot, or `well`. */
export function seeThrough({ data }) {
  let any = false
  let n = 0
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] === 255) continue
    any = true
    if (data[i] < 250) n++
  }
  return !any ? 'none' : n > data.length / 4 / 1000 ? 'well' : 'barely'
}

/** Puts white behind see-through pixels. */
export function onWhite({ data }) {
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255
    for (let k = 0; k < 3; k++) data[i + k] = data[i + k] * a + 255 * (1 - a)
    data[i + 3] = 255
  }
}

const bitmapOf = (b, type) => createImageBitmap(new Blob([b], { type: MIME[type] })).catch(() => {
  throw new Error('The picture could not be read')
})

// every web view turns a JPG by its EXIF orientation, not all do so with a WebP or PNG, so a tiny one is tried
const turning = new Map()
export async function turnsItself(type) {
  if (type !== 'webp' && type !== 'png') return true
  if (!turning.has(type)) turning.set(type, (async () => {
    const tiny = await ENCODERS[type === 'png' ? 'oxipng' : 'webp'](new ImageData(new Uint8ClampedArray(8).fill(255), 2, 1), { quality: 80 })
    const sideways = withTags(null, [{ tag: 0x0112, type: 3, bytes: Uint8Array.of(6, 0) }])
    const { width } = await bitmapOf(writeMetadata(tiny, type, { exif: sideways }, { width: 2, height: 1 }).bytes, type)
    return width === 1
  })())
  return turning.get(type)
}
/** What draws a picture of `w` by `h` upright, by its EXIF orientation. */
export const TURNS = { 2: (w) => [-1, 0, 0, 1, w, 0], 3: (w, h) => [-1, 0, 0, -1, w, h], 4: (w, h) => [1, 0, 0, -1, 0, h], 5: () => [0, 1, 1, 0, 0, 0], 6: (w, h) => [0, 1, -1, 0, h, 0], 7: (w, h) => [0, -1, -1, 0, h, w], 8: (w) => [0, -1, 1, 0, 0, w] }

/** The pixels of a file, no longer than `side`, drawn with `turn` when the web view doesn't turn them. */
export async function pixels(b, type, side, turn) {
  let bitmap = await bitmapOf(b, type)
  const scale = side ? Math.min(1, side / Math.max(bitmap.width, bitmap.height)) : 1
  if (scale < 1) {
    const small = await createImageBitmap(bitmap, { resizeWidth: Math.max(1, Math.round(bitmap.width * scale)), resizeHeight: Math.max(1, Math.round(bitmap.height * scale)), resizeQuality: 'high' })
    bitmap.close()
    bitmap = small
  }
  const { width: w, height: h } = bitmap
  const canvas = turn >= 5 ? new OffscreenCanvas(h, w) : new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (turn) ctx.setTransform(...TURNS[turn](w, h))
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return { image: ctx.getImageData(0, 0, canvas.width, canvas.height), scaled: scale < 1 }
}
