// The thumbnail page: Curio hands it books and PDFs, a few at a time; it draws the cover or first page as a Blob. Comics' covers, their first page, Curio makes itself.
import { RangeFile } from './rangefile.js'

const curio = Curio.connect()
const FILE_LIMIT = 512 * 1024 * 1024
// a file that never opens (a PDF the engine waits on forever) answers with no picture, rather than holding the page until Curio gives up on it
const COVER_LIMIT_MS = 20000
function inTime(run) {
  const signal = { cancelled: false }
  let timer
  return Promise.race([
    run(signal),
    new Promise((_, no) => {
      timer = setTimeout(() => {
        signal.cancelled = true
        no(new Error('took too long'))
      }, COVER_LIMIT_MS)
    }),
  ]).finally(() => clearTimeout(timer))
}

async function bookCover(fileUrl, ext, size, signal) {
  const name = `book.${ext}`
  let file
  if (ext === 'fb2') {
    const r = await fetch(fileUrl)
    if (!r.ok) return null
    file = new File([await r.blob()], name)
  } else {
    file = await RangeFile.open(fileUrl, name)
    if (file.size > FILE_LIMIT) return null
  }
  if (signal.cancelled) return null
  if (ext === 'pdf') {
    const { makePDF } = await import('../vendor/foliate-js/pdf.js')
    const book = await makePDF(file, { metadataOnly: true })
    try {
      if (signal.cancelled) return null
      return (await book.getPageThumbnail?.(0, size)) ?? null
    } finally {
      book.destroy?.()
    }
  }
  if (['mobi', 'azw3', 'azw', 'prc'].includes(ext)) {
    const [{ isMOBI, readMobiMetadata }, fflate] = await Promise.all([import('../vendor/foliate-js/mobi.js'), import('../vendor/foliate-js/vendor/fflate.js')])
    if (await isMOBI(file)) {
      if (signal.cancelled) return null
      const { getCover } = await readMobiMetadata(file, { unzlib: fflate.unzlibSync })
      if (signal.cancelled) return null
      return (await getCover?.()) ?? null
    }
  }
  const { makeBook } = await import('../vendor/foliate-js/view.js')
  const book = await makeBook(file)
  try {
    if (signal.cancelled) return null
    return (await book.getCover?.()) ?? null
  } finally {
    book.destroy?.()
  }
}

curio.on('plugin.thumbnail', async ({ data }) => {
  let picture = null
  try {
    const ext = String(data.ext || '').toLowerCase()
    picture = await inTime((signal) => bookCover(data.fileUrl, ext, data.size || 512, signal))
  } catch (e) {
    curio.plugin.log({ level: 'warn', message: `no cover for ${data.item}: ${e?.message || e}` }).catch(() => {})
  }
  curio.thumbnailDone(data.request, picture)
})
