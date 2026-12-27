// Author names, the rename template and what a file name says about its book.
const AUTHOR_SUFFIXES = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv', 'v', 'phd', 'ph.d.', 'md', 'm.d.'])
const AUTHOR_PREFIXES = new Set(['van', 'von', 'de', 'del', 'della', 'di', 'da', 'la', 'le', 'du', 'st', 'st.', 'mc', 'mac'])

const collapse = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

/** "Taylor, Dennis E." as "Dennis E. Taylor", and "Miller, Walter M., Jr." or "Walter M. Miller, Jr." as "Walter M. Miller Jr.". */
export function normalizeAuthor(name) {
  const parts = collapse(name).split(/\s*,\s*/).filter(Boolean)
  const suffix = parts.length > 1 && AUTHOR_SUFFIXES.has(parts[parts.length - 1].toLowerCase()) ? parts.pop() : ''
  return [...parts.slice(1), parts[0], suffix].filter(Boolean).join(' ')
}

/** The names in a list such as "Ann Lee, Walter M. Miller, Jr.", where "Jr." belongs to the name before it. */
export function splitAuthors(text, separator = ',') {
  const out = []
  for (const s of text.split(separator).map((x) => x.trim()).filter(Boolean)) out.push(out.length && AUTHOR_SUFFIXES.has(s.toLowerCase()) ? `${out.pop()} ${s}` : s)
  return out
}

export function authorSortOne(name) {
  const s = collapse(name)
  if (!s || s.includes(',')) return s
  const tokens = s.split(' ')
  if (tokens.length === 1) return s
  let suffix = ''
  if (tokens.length > 2 && AUTHOR_SUFFIXES.has(tokens[tokens.length - 1].toLowerCase())) {
    suffix = ' ' + tokens.pop()
  }
  let lastIdx = tokens.length - 1
  while (lastIdx > 1 && AUTHOR_PREFIXES.has(tokens[lastIdx - 1].toLowerCase())) lastIdx--
  const first = tokens.slice(0, lastIdx).join(' ')
  const last = tokens.slice(lastIdx).join(' ') + suffix
  return first ? `${last}, ${first}` : last
}

export function authorSort(authors) {
  const list = Array.isArray(authors) ? authors : String(authors || '').split(',').map((s) => s.trim())
  return list.map(authorSortOne).filter(Boolean).join(' & ')
}

export function formatSeriesIndex(val) {
  if (val == null || val === '') return ''
  const n = Number(val)
  if (!Number.isFinite(n)) return String(val).trim()
  if (Number.isInteger(n)) return String(n)
  return String(Number(n.toFixed(4)))
}

function applySpec(raw, fmt) {
  if (!fmt) return raw
  const m = /^(.)?([<>^])?(\d+)(?:\.(\d+))?([sdgf])$/.exec(fmt)
  if (!m) return raw
  const fill = m[1] || ' '
  const align = m[2] || '>'
  const width = parseInt(m[3], 10)
  const prec = m[4] ? parseInt(m[4], 10) : null
  const kind = m[5]
  if (kind === 's') {
    if (fill === '0' && align === '>' && raw.includes('.')) {
      const [whole, frac] = raw.split('.', 2)
      return `${whole.padStart(width, '0')}.${frac}`
    }
    if (raw.length >= width) return raw
    if (align === '<') return raw.padEnd(width, fill)
    if (align === '^') {
      const pad = width - raw.length
      return fill.repeat(Math.floor(pad / 2)) + raw + fill.repeat(Math.ceil(pad / 2))
    }
    return raw.padStart(width, fill)
  }
  const num = Number(raw)
  if (!Number.isFinite(num)) return raw
  const s = kind === 'd' ? String(Math.trunc(num)) : kind === 'f' ? num.toFixed(prec ?? 2) : formatSeriesIndex(num)
  return s.padStart(width, fill)
}

/** A file name from a Calibre-style template such as `{author_sort} - {series:|[|}{series_index:0>2s| |] - }{title}`. */
export function formatTemplate(template, meta) {
  if (!template || !meta) return ''
  const authors = (Array.isArray(meta.authors) ? meta.authors : []).map(normalizeAuthor).filter(Boolean)
  const series = String(meta.series || '').trim()
  const sIdx = series ? formatSeriesIndex(meta.series_index) : ''
  const pub = String(meta.published || '').trim()
  const year = /^\d{4}/.test(pub) ? pub.slice(0, 4) : ''
  const ids = meta.identifiers || {}
  const values = {
    title: String(meta.title || '').trim(),
    author: authors.join(', '),
    authors: authors.join(', '),
    author_sort: String(meta.author_sort || '').trim() || authorSort(authors),
    series,
    series_index: sIdx,
    year,
    published: pub,
    publisher: String(meta.publisher || '').trim(),
    isbn: ids.isbn || '',
    asin: ids.amazon || '',
    amazon: ids.amazon || '',
    goodreads: ids.goodreads || '',
  }
  let out = String(template).replace(/\{([^{}]+)\}/g, (_, body) => {
    let field = body
    let fmt = ''
    let prefix = ''
    let suffix = ''
    if (body.includes(':')) {
      const idx = body.indexOf(':')
      field = body.slice(0, idx)
      const parts = body.slice(idx + 1).split('|')
      fmt = (parts[0] || '').trim()
      prefix = parts[1] || ''
      suffix = parts[2] || ''
    }
    const val = values[field.trim()] || ''
    if (!val) return ''
    return `${prefix}${applySpec(val, fmt)}${suffix}`
  })
  if (series && !sIdx && out.includes('[') && !out.includes(']')) {
    out = out.replace(`[${series}`, `[${series}] - `)
  }
  return out.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').replace(/^[ .\-_]+|[ .\-_]+$/g, '')
}

const TAG_SUFFIX = /\s*[([](?:epub|mobi|azw3|pdf|retail|v\d+(?:\.\d+)?)[)\]]\s*$/i
const FILE_PATTERNS = [
  [/^(.+?)\s+-\s+\[(.+?)\s+#?(\d+(?:\.\d+)?)\]\s+-\s+(.+)$/, (m) => ({ author: m[1], series: m[2], index: m[3], title: m[4] })],
  [/^(.+?)\s+-\s+\[(.+?)\]\s+-\s+(.+)$/, (m) => ({ author: m[1], series: m[2], title: m[3] })],
  [/^(.+?)\s+-\s+(.+?)\s+#?(\d+(?:\.\d+)?)\s+-\s+(.+)$/, (m) => ({ author: m[1], series: m[2], index: m[3], title: m[4] })],
  [/^([^-]+?)\s+-\s+(.+)$/, (m) => ({ author: m[1], title: m[2] })],
]

/** Author, series and title from names such as "Author - [Series 01] - Title (epub).epub". */
export function parseFilename(filename) {
  const base = String(filename || '').split(/[\\/]/).pop()
  let cleaned = base.replace(/\.[^.]+$/, '').trim()
  for (let i = 0; i < 2; i++) {
    const next = cleaned.replace(TAG_SUFFIX, '').trim()
    if (next === cleaned) break
    cleaned = next
  }
  for (const [re, pick] of FILE_PATTERNS) {
    const m = re.exec(cleaned)
    if (!m) continue
    const p = pick(m)
    const index = p.index != null ? Number(p.index) : null
    return { author: normalizeAuthor(p.author), series: (p.series || '').trim(), series_index: Number.isFinite(index) ? index : null, title: p.title.trim() }
  }
  return { author: '', series: '', series_index: null, title: cleaned }
}
