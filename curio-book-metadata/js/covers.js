// Cover pictures: their size, a perceptual hash to compare them, a small preview and the JPEG written into a book.
import { getBytes } from './net.js'
import { checkAsin, dhashSimilarity } from './matching.js'

const MIN_BYTES = 1500
const MIN_SIDE = 100
const PREVIEW_SIDE = 260
const MAX_PIXELS = 100e6

/** Width, height, 64-bit dHash and a preview object URL of a picture, decoded once; null when it isn't one. */
export async function describeImage(blob) {
  if (!blob || blob.size < MIN_BYTES) return null
  let bitmap
  try {
    bitmap = await createImageBitmap(blob)
  } catch {
    return null
  }
  try {
    const { width, height } = bitmap
    if (width < MIN_SIDE || height < MIN_SIDE || width * height > MAX_PIXELS) return null
    return { width, height, dhash: await dhash(bitmap), preview: await previewUrl(bitmap) }
  } finally {
    bitmap.close()
  }
}

async function dhash(bitmap) {
  const small = await createImageBitmap(bitmap, { resizeWidth: 9, resizeHeight: 8, resizeQuality: 'high' })
  const c = new OffscreenCanvas(9, 8)
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(small, 0, 0)
  small.close()
  const px = g.getImageData(0, 0, 9, 8).data
  const luma = (x, y) => {
    const i = (y * 9 + x) * 4
    return 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]
  }
  let bits = 0n
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (luma(x, y) > luma(x + 1, y) ? 1n : 0n)
  return bits
}

/**
 * A picture's size inside `maxW` × `maxH`; a smaller one grows to fill the box only with `upscale`.
 * Without `keepAspect` a resized picture takes the box's size exactly, so covers come out alike in shape.
 */
export function fitCover(w, h, maxW, maxH, upscale = false, keepAspect = true) {
  if (!keepAspect) return upscale || w > maxW || h > maxH ? [maxW, maxH] : [w, h]
  const s = upscale ? Math.min(maxW / w, maxH / h) : Math.min(1, maxW / w, maxH / h)
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))]
}

async function jpeg(bitmap, w, h, quality) {
  const scaled = w === bitmap.width && h === bitmap.height ? bitmap : await createImageBitmap(bitmap, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' })
  const c = new OffscreenCanvas(w, h)
  const g = c.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, w, h)
  g.drawImage(scaled, 0, 0)
  if (scaled !== bitmap) scaled.close()
  return c.convertToBlob({ type: 'image/jpeg', quality })
}

async function previewUrl(bitmap) {
  const [w, h] = fitCover(bitmap.width, bitmap.height, PREVIEW_SIDE, PREVIEW_SIDE)
  return URL.createObjectURL(await jpeg(bitmap, w, h, 0.82))
}

/** A cover as JPEG sized by `fitCover`, white under any transparency. */
export async function scaledJpeg(blob, maxW, maxH, quality = 0.92, upscale = false, keepAspect = true) {
  const bitmap = await createImageBitmap(blob)
  try {
    const [w, h] = fitCover(bitmap.width, bitmap.height, maxW, maxH, upscale, keepAspect)
    return { blob: await jpeg(bitmap, w, h, quality), width: w, height: h }
  } finally {
    bitmap.close()
  }
}

/** A remote picture's bytes, or null when it is missing, not a picture or too small to be a cover. */
export async function fetchCover(url) {
  if (!url) return null
  const blob = await getBytes(url)
  if (!blob || blob.size < MIN_BYTES || !/^image\/|octet-stream/.test(blob.type || 'image/')) return null
  return blob
}

const KINDLE = (asin) => `https://ec2.images-amazon.com/images/P/${asin}.01.MAIN._SCRM_.jpg`
const RANK_BONUS = new Set(['kindle_hires', 'goodreads', 'goodreads_kindle'])

/**
 * Covers the candidates offer, checked by downloading them: duplicates (nearly the same hash) keep the larger, best first.
 * Each comes with its preview, its size and how alike it is to the book's own cover.
 */
export async function resolveCovers(candidates, ownHash, includeKindle, maxCovers) {
  const urls = []
  const seen = new Set()
  const add = (source, label, url) => {
    const u = String(url || '').trim()
    if (u && !seen.has(u)) {
      seen.add(u)
      urls.push({ source, label, url: u })
    }
  }
  if (includeKindle) {
    for (const c of candidates) {
      const asin = checkAsin(c.identifiers?.amazon)
      if (asin) add('kindle_hires', `Kindle (${asin})`, KINDLE(asin))
    }
  }
  for (const c of candidates) {
    for (const l of c.cover_candidates || []) add(l.source, l.label, l.url)
    add(c.source, c.source_label, c.cover_url)
  }
  const found = await Promise.all(urls.slice(0, 6).map(async (t) => {
    const blob = await fetchCover(t.url)
    const d = blob && (await describeImage(blob))
    return d ? { ...t, ...d } : null
  }))
  const kept = []
  for (const c of found.filter(Boolean)) {
    const cover = { source: c.source, label: c.label, url: c.url, width: c.width, height: c.height, pixels: c.width * c.height, similarity: ownHash != null ? dhashSimilarity(ownHash, c.dhash) : null, preview: c.preview, dhash: c.dhash }
    const dup = kept.findIndex((k) => dhashSimilarity(k.dhash, c.dhash) >= 1 - 2 / 64)
    if (dup < 0) kept.push(cover)
    else if (cover.pixels > kept[dup].pixels) {
      URL.revokeObjectURL(kept[dup].preview)
      kept[dup] = cover
    } else URL.revokeObjectURL(cover.preview)
  }
  const rank = (c) => Math.min(c.pixels, 1600 * 2560) + (RANK_BONUS.has(c.source) ? 150000 : 0) - (c.height / c.width < 1.15 ? 2500000 : 0)
  kept.sort((a, b) => rank(b) - rank(a))
  for (const c of kept.slice(maxCovers)) URL.revokeObjectURL(c.preview)
  return kept.slice(0, maxCovers)
}
