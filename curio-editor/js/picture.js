// A picture's file as pixels, upright.
import { brands, chunks, riff } from './metadata.js'

export const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', bmp: 'image/bmp' }
/** The longest side a file of each type can have. */
export const LONGEST_SIDE = { jpg: 65500, webp: 16383, avif: 65535, png: 65535 }

/** Whether a GIF has more than one picture. */
function moves(b) {
  const colors = (x) => (x & 0x80 ? 6 << (x & 7) : 0)
  let n = 0
  for (let i = 13 + colors(b[10]); (b[i] === 0x21 || b[i] === 0x2c) && n < 2; i++) {
    if (b[i] === 0x2c) n++
    i += b[i] === 0x2c ? 11 + colors(b[i + 9]) : 2
    while (b[i]) i += b[i] + 1
  }
  return n > 1
}

export function isAnimated(b, type) {
  if (type === 'png') return [...chunks(b)].some((c) => c.type === 'acTL')
  if (type === 'webp') return [...riff(b)].some((c) => c.type === 'ANIM')
  if (type === 'avif') return brands(b).includes('avis')
  return type === 'gif' && moves(b)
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

// every web view turns a JPG by its EXIF orientation, not all do so with a WebP or PNG, so one of 2 by 1 pixels that lies on its side is tried
const SIDEWAYS = {
  png: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAAAAADRSSBWAAAAGmVYSWZNTQAqAAAACAABARIAAwAAAAEABgAAAAAAANZnS2kAAAALSURBVHjaY2BgAAAAAwABKwlNhAAAAABJRU5ErkJggg==',
  webp: 'UklGRk4AAABXRUJQVlA4WAoAAAAIAAAAAQAAAAAAVlA4TA4AAAAvAQAAAAcQEf0PRET/A0VYSUYaAAAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAA=',
}
const turning = {}
export async function turnsItself(type) {
  if (!(type in SIDEWAYS)) return true
  return (turning[type] ??= (await bitmapOf(Uint8Array.from(atob(SIDEWAYS[type]), (c) => c.charCodeAt(0)), type)).width === 1)
}
/** What draws a picture of `w` by `h` upright, by its EXIF orientation. */
export const TURNS = { 2: (w) => [-1, 0, 0, 1, w, 0], 3: (w, h) => [-1, 0, 0, -1, w, h], 4: (w, h) => [1, 0, 0, -1, 0, h], 5: () => [0, 1, 1, 0, 0, 0], 6: (w, h) => [0, 1, -1, 0, h, 0], 7: (w, h) => [0, -1, -1, 0, h, w], 8: (w) => [0, -1, 1, 0, 0, w] }

/** What draws on a canvas of `w` by `h`. One too large for the web view stays empty and doesn't say so. */
export function canvasOf(w, h) {
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
  ctx?.fillRect(0, 0, 1, 1)
  if (!ctx?.getImageData(0, 0, 1, 1).data[3]) throw new Error('The picture is too large')
  ctx.clearRect(0, 0, 1, 1)
  return ctx
}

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
  const ctx = turn >= 5 ? canvasOf(h, w) : canvasOf(w, h)
  if (turn) ctx.setTransform(...TURNS[turn](w, h))
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return { image: ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height), scaled: scale < 1 }
}
