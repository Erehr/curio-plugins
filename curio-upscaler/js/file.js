// The enlarged pixels as a file, with the metadata of the original. Runs in a worker, or in the page where a worker can't start.
import { ENCODERS } from './encoders.js'
import { readMetadata, writeMetadata } from './metadata.js'
import { MIME, onWhite } from './picture.js'

const ENCODER = { jpg: 'jpegli', webp: 'webp', avif: 'avif' }

/** The browser's own encoder, which takes pictures too large for the others and is far quicker with a PNG. */
async function byBrowser({ data, width, height }, type, quality) {
  const canvas = new OffscreenCanvas(width, height)
  canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0)
  const blob = await canvas.convertToBlob({ type: MIME[type], quality: quality / 100 })
  if (blob.type !== MIME[type]) throw new Error('The picture is too large for this format')
  return new Uint8Array(await blob.arrayBuffer())
}

/** `image` is `{ data, width, height }`, `original` the bytes it was made from, or nothing to leave its metadata out. Answers `{ bytes, left }` with what had no room in `left`. */
export async function fileOf({ image, type, quality, alpha, original, from }) {
  if (type === 'jpg' && alpha) onWhite(image)
  const bytes = type === 'png' ? await byBrowser(image, type, 100) : await ENCODERS[ENCODER[type]](image, { quality, chroma: quality >= 90 ? '444' : '420' }).catch((e) => {
    if (type === 'avif') throw e
    return byBrowser(image, type, quality)
  })
  if (!original) return { bytes, left: [] }
  return writeMetadata(bytes, type, await readMetadata(original, from), { width: image.width, height: image.height, alpha: alpha && type !== 'jpg', turned: true })
}
