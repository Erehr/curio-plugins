// Takes an asset's own words apart into the texts that get a vector each. One vector for a list of tags or a whole note says next to nothing of any single part.

// what of a note is taken, and how much of it at once where it has no sentences
const NOTE = 5000
const PART = 300

const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' })
const tidy = (s) => s.replace(/[_\s]+/g, ' ').trim()
// two letters, or one of a script in which one can be a word, or a tag such as `3D`
const hasWord = (s) => /\p{L}{2}|[^\P{L}\p{Script=Latin}]|^\d\p{L}$/u.test(s)
// `3D`, but not `1234`, `DSC04417` or a piece of a hash
const isWord = (w) => !/\d/.test(w) || /[^\P{L}\p{Script=Latin}]/u.test(w) || (w.length <= 3 && /\p{L}/u.test(w))
// `beach12`, one of a series
const NUMBERED = /^(\p{L}{3,})\d{1,3}$/u

/** The words of a file's or folder's name, without which camera and download names come down to a few that many assets share. */
export const nameOf = (name, ext) => (ext && name.toLowerCase().endsWith(`.${ext}`) ? name.slice(0, -ext.length - 1) : name).split(/[\s_+.,()[\]-]+/).map((w) => w.replace(NUMBERED, '$1')).filter(isWord).join(' ')

function partsOf(note) {
  const text = note.slice(0, NOTE).replace(/<[^>]*>|https?:\/\/\S+/g, ' ')
  return [...sentences.segment(text)].flatMap(({ segment }) => tidy(segment).match(new RegExp(`.{1,${PART}}(?=\\s|$)|.{1,${PART}}`, 'gsu')) || [])
}

/** The site of a web address and the parts of its path that are several words. Single ones, as in `/photos/12345`, are mostly the site's own. */
function linkOf(url) {
  try {
    const { hostname, pathname } = new URL(url)
    const site = hostname.split('.').slice(0, -1).findLast((p) => p.length > 3) ?? ''
    return [site, ...decodeURIComponent(pathname).split('/').map((p) => nameOf(p.replace(/\.\w{2,5}$/, ''))).filter((p) => p.includes(' '))]
  } catch {
    return []
  }
}

/** The texts among `list` that say something, each once. */
export const said = (list) => [...new Set(list.map((t) => t.trim()).filter(hasWord))]

/** The texts of `item` itself, without those of its folders. */
export const textsOf = (item) => said([nameOf(item.name, item.ext), ...item.tags.map(tidy), ...partsOf(item.annotation), ...linkOf(item.url)])
