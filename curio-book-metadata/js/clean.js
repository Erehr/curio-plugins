// Cleaning a book's chapters: the publisher's styling goes, what it meant stays as a few fixed classes and plain tags (a port of the user's epubclean.py).
import { NS, findName, ln, relPath, zipPath } from './epub.js'

export const DEFAULT_CSS = 'p { margin: 0; }\nh1, h2, h3, h4, h5, h6 { margin: 1em 0; }\nh1 { font-size: 1.25em; }\nh2 { font-size: 1.2em; }\nh3 { font-size: 1.15em; }\nh4 { font-size: 1.1em; }\nh5 { font-size: 1.05em; }\nh6 { font-size: 1em; }\nblockquote { margin: 0 1em; }\nimg { max-width: 100%; height: auto; }\npre { white-space: pre-wrap; }\n'

const LAYOUT_CSS = {
  center: 'text-align: center; text-indent: 0;',
  right: 'text-align: right; text-indent: 0;',
  left: 'text-align: left;',
  noindent: 'text-indent: 0;',
  indent: 'text-indent: 1.5em;',
  italic: 'font-style: italic;',
  upright: 'font-style: normal;',
  bold: 'font-weight: bold;',
  sc: 'font-variant: small-caps;',
  upper: 'text-transform: uppercase;',
  large: 'font-size: 1.25em;',
  small: 'font-size: 0.85em;',
  inset: 'margin-left: 2em;',
  'space-before': 'margin-top: 1em;',
  'space-after': 'margin-bottom: 1em;',
  pagebreak: 'page-break-before: always; break-before: page;',
}
// for books that separate unindented paragraphs with a gap: beats the user's plain `p` rule, loses to the classes above
const SPACED_CSS = 'body p { margin: 0.5em 0; }\n'
const FAKE_INDENT = 1.5

const set = (s) => new Set(s.split(' '))
const KEEP_ATTRS = set('href src srcset alt title lang dir id colspan rowspan scope headers start reversed cite datetime content charset rel media-type aria-label aria-labelledby aria-describedby aria-hidden role')
const WRAPPERS = set('div span font center a')
const BLOCK = set('address article aside blockquote body caption dd div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table tbody td tfoot th thead tr ul')
const HEADINGS = set('h1 h2 h3 h4 h5 h6')
const COLLAPSING = set('body div section article main header footer aside blockquote center')
const VOID = set('img br hr wbr input col area image')
const SUBSTANTIVE = set('img br hr svg image video audio table input object iframe math')
const NO_COLLAPSE = set('pre code textarea')
const MERGEABLE = set('i b em strong u s sup sub')
export const FONT_EXT = /\.(?:ttf|otf|woff2?|ttc|eot|dfont)$/i
const ITALIC_TAGS = set('i em cite var dfn address')
const BOLD_TAGS = set('b strong th h1 h2 h3 h4 h5 h6')
const BORDER_STYLES = set('none hidden dotted dashed solid double groove ridge inset outset')
const BOLD_VALUES = set('bold bolder 600 700 800 900')
const NORMAL_WEIGHTS = set('normal lighter 100 200 300 400 500')
const PAGE_BREAKS = set('always left right page recto verso')
const ALIGN = { left: 'left', start: 'left', right: 'right', end: 'right', center: 'center', justify: 'justify' }
// ASCII only: \s would also eat the &nbsp; of spacer paragraphs
const WS = ' \t\n\r\f\v'
const WS_RUN = /[ \t\n\r\f\v]+/g
const BLANK = WS + '            　'
const LEN_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))(em|rem|ex|ch|px|pt|pc|in|cm|mm|%)?$/
// percent lengths assume a line roughly 30em wide
const UNIT_EM = { em: 1, rem: 1, ex: 0.5, ch: 0.5, px: 1 / 16, pt: 1 / 12, pc: 1, in: 6, cm: 6 / 2.54, mm: 0.6 / 2.54, '%': 0.3 }
const SIZE_KEYWORDS = { 'xx-small': 0.6, 'x-small': 0.75, small: 0.89, medium: 1, large: 1.2, 'x-large': 1.5, 'xx-large': 2, 'xxx-large': 3 }
const IMPORT_RE = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)/g
const COMPOUND_RE = /^(\*|[a-zA-Z][\w-]*)?((?:[.#][\w-]+)*)$/
const ROOT = { italic: false, bold: false, under: false, strike: false, caps: false, upper: false, align: 'justify', indent: 0, size: 1, tier: null }

const strip = (s, chars) => {
  let a = 0
  let b = s.length
  while (a < b && chars.includes(s[a])) a++
  while (b > a && chars.includes(s[b - 1])) b--
  return s.slice(a, b)
}
const lstrip = (s, chars) => {
  let a = 0
  while (a < s.length && chars.includes(s[a])) a++
  return s.slice(a)
}
const rstrip = (s, chars) => {
  let b = s.length
  while (b > 0 && chars.includes(s[b - 1])) b--
  return s.slice(0, b)
}
const isEl = (n) => n?.nodeType === 1
const isText = (n) => n?.nodeType === 3 || n?.nodeType === 4
const elKids = (el) => [...el.children]
const hasAttrs = (el) => [...el.attributes].some((a) => a.name !== 'xmlns' && !a.name.startsWith('xmlns:'))

/** el and its descendant elements, depth first, never entering svg or math. */
function walk(el, out = []) {
  out.push(el)
  for (const c of el.children) if (ln(c) !== 'svg' && ln(c) !== 'math') walk(c, out)
  return out
}

function layoutCss(used, spaced) {
  return (spaced ? SPACED_CSS : '') + Object.keys(LAYOUT_CSS).filter((c) => used.has(c)).map((c) => `.${c} { ${LAYOUT_CSS[c]} }\n`).join('')
}

// ---------------------------------------------------------------- the book's own CSS, as much of the cascade as tells what the publisher meant

function lengthEm(val) {
  const m = LEN_RE.exec(val || '')
  if (!m) return null
  const n = parseFloat(m[1])
  if (!m[2]) return n === 0 ? 0 : null
  return n * UNIT_EM[m[2]]
}

function fontSize(val, parent) {
  if (!val) return parent
  if (val in SIZE_KEYWORDS) return SIZE_KEYWORDS[val]
  if (val === 'smaller') return parent / 1.2
  if (val === 'larger') return parent * 1.2
  const m = LEN_RE.exec(val)
  if (!m || !m[2]) return parent
  const n = parseFloat(m[1])
  if (m[2] === 'em') return parent * n
  if (m[2] === 'ex' || m[2] === 'ch') return (parent * n) / 2
  if (m[2] === '%') return (parent * n) / 100
  return n * UNIT_EM[m[2]]
}

const four = (p) => (p.length === 1 ? [p[0], p[0], p[0], p[0]] : p.length === 2 ? [p[0], p[1], p[0], p[1]] : p.length === 3 ? [p[0], p[1], p[2], p[1]] : p.slice(0, 4))

function border(side, val) {
  let style = 'none'
  let width = 'medium'
  for (const tok of val.split(/\s+/)) {
    if (BORDER_STYLES.has(tok)) style = tok
    else if (['thin', 'medium', 'thick'].includes(tok) || LEN_RE.test(tok)) width = tok
  }
  return [[`border-${side}-style`, style], [`border-${side}-width`, width]]
}

function expand(prop, val) {
  const sides = ['top', 'right', 'bottom', 'left']
  if (prop === 'margin') {
    const v = four(val.split(/\s+/))
    return sides.map((s, i) => [`margin-${s}`, v[i]])
  }
  if (prop === 'border') return [...border('top', val), ...border('bottom', val)]
  if (prop === 'border-top' || prop === 'border-bottom') return border(prop.slice(7), val)
  if (prop === 'border-style' || prop === 'border-width') {
    const kind = prop.slice(7)
    const v = four(val.split(/\s+/))
    return [[`border-top-${kind}`, v[0]], [`border-bottom-${kind}`, v[2]]]
  }
  if (prop === 'text-decoration-line') return [['text-decoration', val]]
  if (prop === 'font-variant-caps') return [['font-variant', val]]
  if (prop === 'break-before') return [['page-break-before', val]]
  if (prop === 'font') {
    const toks = val.split(/\s+/)
    const out = [
      ['font-style', toks.some((t) => t === 'italic' || t === 'oblique') ? 'italic' : 'normal'],
      ['font-weight', toks.some((t) => BOLD_VALUES.has(t)) ? 'bold' : 'normal'],
      ['font-variant', toks.includes('small-caps') ? 'small-caps' : 'normal'],
    ]
    for (const tok of toks) {
      const size = tok.split('/')[0]
      if (size in SIZE_KEYWORDS || (LEN_RE.test(size) && !/\d$/.test(size))) {
        out.push(['font-size', size])
        break
      }
    }
    return out
  }
  return [[prop, val]]
}

function parseDecls(text) {
  const out = new Map()
  for (const part of String(text || '').split(';')) {
    const i = part.indexOf(':')
    if (i < 0) continue
    const prop = part.slice(0, i).trim().toLowerCase()
    let val = part.slice(i + 1).trim().toLowerCase()
    if (!prop || !val) continue
    const important = val.endsWith('!important')
    if (important) val = val.slice(0, -10).trim()
    for (const [p, v] of expand(prop, val)) {
      if (out.get(p)?.[1] && !important) continue
      out.set(p, [v, important])
    }
  }
  return out
}

/** Right-to-left compounds of { tag, classes, id, comb } (comb: the combinator to the left), or null for selectors this doesn't read. */
function parseSelector(sel) {
  const comps = []
  let comb = ' '
  for (const part of sel.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/).filter(Boolean)) {
    if (part === '>') {
      comb = '>'
      continue
    }
    const m = COMPOUND_RE.exec(part)
    if (!m) return null
    const ids = [...m[2].matchAll(/#([\w-]+)/g)].map((x) => x[1])
    comps.push({ tag: (m[1] || '*').toLowerCase(), classes: [...m[2].matchAll(/\.([\w-]+)/g)].map((x) => x[1]), id: ids[0] || null, comb })
    comb = ' '
  }
  comps.reverse()
  return comps.length ? comps : null
}

function* cssBlocks(text) {
  let i = 0
  const n = text.length
  while (i < n) {
    const j = text.indexOf('{', i)
    if (j < 0) return
    let depth = 1
    let k = j + 1
    while (k < n && depth) {
      if (text[k] === '{') depth++
      else if (text[k] === '}') depth--
      k++
    }
    // drops @charset and @import statements before the block
    yield [text.slice(i, j).split(';').pop().trim(), text.slice(j + 1, k - 1)]
    i = k
  }
}

/** Plain style rules as { spec, comps, decls }; @-blocks are skipped. */
export function parseCss(text) {
  const clean = String(text || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--|-->/g, '')
  const rules = []
  for (const [prelude, body] of cssBlocks(clean)) {
    if (!prelude || prelude.startsWith('@')) continue
    const decls = parseDecls(body)
    if (!decls.size) continue
    for (const sel of prelude.split(',')) {
      const comps = parseSelector(sel)
      if (!comps) continue
      const spec = [comps.filter((c) => c.id).length, comps.reduce((n, c) => n + c.classes.length, 0), comps.filter((c) => c.tag !== '*').length]
      rules.push({ spec, comps, decls })
    }
  }
  return rules
}

const classesOf = (el) => new Set((el.getAttribute('class') || '').split(/\s+/).filter(Boolean))

function compoundOk(c, el) {
  if (c.tag !== '*' && ln(el) !== c.tag) return false
  if (c.classes.length) {
    const have = classesOf(el)
    if (!c.classes.every((x) => have.has(x))) return false
  }
  return !c.id || el.getAttribute('id') === c.id
}

function matches(comps, idx, el) {
  if (!compoundOk(comps[idx], el)) return false
  if (idx === comps.length - 1) return true
  let p = el.parentElement
  if (comps[idx].comb === '>') return !!p && matches(comps, idx + 1, p)
  for (; p; p = p.parentElement) if (matches(comps, idx + 1, p)) return true
  return false
}

const cmpSpec = (a, b) => a.spec[0] - b.spec[0] || a.spec[1] - b.spec[1] || a.spec[2] - b.spec[2] || a.order - b.order

/** Resolves the declared (not inherited) style of an element. */
class Styler {
  constructor(rules) {
    this.index = new Map()
    rules.forEach((r, order) => {
      const c = r.comps[0]
      const key = c.classes.length ? `c:${[...c.classes].sort()[0]}` : c.id ? `i:${c.id}` : c.tag !== '*' ? `t:${c.tag}` : '*'
      if (!this.index.has(key)) this.index.set(key, [])
      this.index.get(key).push({ ...r, order })
    })
  }
  declared(el) {
    const tag = ln(el)
    let cands = [...(this.index.get(`t:${tag}`) || []), ...(this.index.get('*') || [])]
    for (const cls of classesOf(el)) cands = cands.concat(this.index.get(`c:${cls}`) || [])
    const id = el.getAttribute('id')
    if (id) cands = cands.concat(this.index.get(`i:${id}`) || [])
    const hits = cands.filter((r) => matches(r.comps, 0, el)).sort(cmpSpec)
    const out = new Map()
    const align = (el.getAttribute('align') || '').toLowerCase()
    if (align in ALIGN && (['p', 'div', 'td', 'th'].includes(tag) || HEADINGS.has(tag))) out.set('text-align', align)
    const layers = [...hits.map((r) => r.decls), parseDecls(el.getAttribute('style'))]
    for (const important of [false, true]) for (const d of layers) for (const [p, [v, imp]] of d) if (imp === important) out.set(p, v)
    return out
  }
}

const flag = (val, on, off, dflt) => (on.has(val) ? true : off.has(val) ? false : dflt)
const ON_ITALIC = set('italic oblique')
const OFF_ITALIC = set('normal')
const ON_CAPS = set('small-caps all-small-caps')
const OFF_CAPS = set('normal none')
const ON_UPPER = set('uppercase')
const OFF_UPPER = set('none lowercase capitalize')

function computed(decls, tag, parent) {
  const deco = decls.get('text-decoration')
  let under
  let strike
  if (deco && !['inherit', 'initial', 'unset'].includes(deco)) {
    under = deco.includes('underline')
    strike = deco.includes('line-through')
  } else {
    under = tag === 'u' || tag === 'ins' || parent.under
    strike = tag === 's' || tag === 'strike' || tag === 'del' || parent.strike
  }
  const indent = lengthEm(decls.get('text-indent'))
  return {
    italic: flag(decls.get('font-style'), ON_ITALIC, OFF_ITALIC, ITALIC_TAGS.has(tag) || parent.italic),
    bold: flag(decls.get('font-weight'), BOLD_VALUES, NORMAL_WEIGHTS, BOLD_TAGS.has(tag) || parent.bold),
    under,
    strike,
    caps: flag(decls.get('font-variant'), ON_CAPS, OFF_CAPS, parent.caps),
    upper: flag(decls.get('text-transform'), ON_UPPER, OFF_UPPER, parent.upper),
    align: ALIGN[decls.get('text-align')] || (tag === 'center' ? 'center' : parent.align),
    indent: indent == null ? parent.indent : indent,
    size: fontSize(decls.get('font-size'), parent.size),
    tier: parent.tier,
  }
}

/** Element → [declared, computed] for the document, skipping head, svg and math. */
function computeStyles(root, styler) {
  const styles = new Map()
  const stack = [[root, ROOT]]
  while (stack.length) {
    const [el, parent] = stack.pop()
    const decls = styler.declared(el)
    const comp = computed(decls, ln(el), parent)
    styles.set(el, [decls, comp])
    for (const c of el.children) if (!['head', 'svg', 'math'].includes(ln(c))) stack.push([c, comp])
  }
  return styles
}

const margin = (decls, side) => lengthEm(decls.get(`margin-${side}`)) || 0
const borderVisible = (decls, side) => !['none', 'hidden'].includes(decls.get(`border-${side}-style`) || 'none') && lengthEm(decls.get(`border-${side}-width`) || 'medium') !== 0

function leadBlank(el) {
  const text = el.textContent
  return text.slice(0, text.length - lstrip(text, BLANK).length)
}

const paragraphs = (doc) => [...doc.getElementsByTagNameNS('*', 'p')].filter((p) => ln(p) === 'p')

/** Paragraphs indented with runs of non-breaking spaces, when that is the book's habit; a handful could be deliberate, such as verse. */
function fakeIndents(docs) {
  let count = 0
  const found = new Set()
  for (const doc of docs) {
    for (const p of paragraphs(doc)) {
      if (!strip(p.textContent, BLANK)) continue
      count++
      if ([...leadBlank(p)].filter((c) => !WS.includes(c)).length >= 2) found.add(p)
    }
  }
  return found.size >= 10 && found.size >= count * 0.02 ? found : new Set()
}

/** Strips leading blanks through nested inline elements; true once text is reached. */
function trimLead(el) {
  for (const n of [...el.childNodes]) {
    if (isText(n)) {
      n.data = lstrip(n.data, BLANK)
      if (n.data) return true
    } else if (isEl(n) && (SUBSTANTIVE.has(ln(n)) || trimLead(n))) return true
  }
  return false
}

function mostCommon(counter, dflt) {
  let best = dflt
  let max = -1
  for (const [k, v] of counter) if (v > max) [best, max] = [k, v]
  return best
}

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d

/** The book's dominant body-paragraph style; only deviations from it become hints. */
function paragraphBaseline(allStyles, faked) {
  const keys = ['align', 'indent', 'mt', 'mb', 'ml', 'size']
  const seen = Object.fromEntries(keys.map((k) => [k, new Map()]))
  const count = (k, v, w) => seen[k].set(v, (seen[k].get(v) || 0) + w)
  for (const styles of allStyles) {
    for (const [el, [decls, comp]] of styles) {
      if (ln(el) !== 'p') continue
      // weighted by text so titles and separators can't outvote body text
      const weight = el.textContent.trim().length
      if (!weight) continue
      const indent = faked.has(el) ? Math.max(comp.indent, FAKE_INDENT) : comp.indent
      count('align', comp.align, weight)
      count('indent', round(indent, 2), weight)
      count('mt', round(margin(decls, 'top'), 2), weight)
      count('mb', round(margin(decls, 'bottom'), 2), weight)
      count('ml', round(margin(decls, 'left'), 2), weight)
      count('size', round(comp.size, 3), weight)
    }
  }
  const d = { align: 'justify', indent: 0, mt: 0, mb: 0, ml: 0, size: 1 }
  return Object.fromEntries(keys.map((k) => [k, mostCommon(seen[k], d[k])]))
}

const isSpaced = (base) => base.indent < 0.1 && Math.max(base.mt, base.mb) >= 0.2
const sizeTier = (ratio) => (ratio >= 1.2 ? 'large' : ratio <= 0.88 ? 'small' : null)

/** No text and no media; `chars` null also counts &nbsp; and other Unicode spaces as blank. */
function isEmpty(el, chars = WS) {
  const blank = chars || BLANK
  if (strip(el.textContent, blank)) return false
  for (const d of el.getElementsByTagName('*')) if (SUBSTANTIVE.has(ln(d))) return false
  return true
}

/** The size tier shared by all of an inline-only block's text, as for a title set on a span. */
function textTier(el, styles, base) {
  const tiers = new Set()
  const visit = (node, size) => {
    for (const n of node.childNodes) {
      if (isText(n)) {
        if (strip(n.data, BLANK)) tiers.add(sizeTier(size / base.size))
      } else if (isEl(n)) {
        if (BLOCK.has(ln(n)) || !styles.has(n)) return false
        if (!visit(n, styles.get(n)[1].size)) return false
      }
    }
    return true
  }
  if (!visit(el, styles.get(el)[1].size) || tiers.size !== 1) return null
  return [...tiers][0]
}

/** A margin here can't show: it meets the document's edge or collapses into a heading's. */
function quietSide(el, before) {
  let sib = before ? el.previousElementSibling : el.nextElementSibling
  while (sib && isEmpty(sib)) sib = before ? sib.previousElementSibling : sib.nextElementSibling
  if (!sib) {
    const parent = el.parentElement
    if (!parent || !COLLAPSING.has(ln(parent))) return false
    return ln(parent) === 'body' || quietSide(parent, before)
  }
  return HEADINGS.has(ln(sib))
}

function fontHints(comp, pexp, tag, classes, wraps) {
  const inline = wraps != null
  if (comp.bold && !pexp.bold && !BOLD_TAGS.has(tag)) (inline ? wraps : classes).push(inline ? 'b' : 'bold')
  if (comp.italic && !pexp.italic && !ITALIC_TAGS.has(tag)) (inline ? wraps : classes).push(inline ? 'i' : 'italic')
  else if (!comp.italic && (pexp.italic || ITALIC_TAGS.has(tag))) classes.push('upright')
  if (inline) {
    if (comp.under && !pexp.under && tag !== 'u' && tag !== 'ins') wraps.push('u')
    if (comp.strike && !pexp.strike && !['s', 'strike', 'del'].includes(tag)) wraps.push('s')
  }
  if (comp.caps && !pexp.caps) classes.push('sc')
  if (comp.upper && !pexp.upper) classes.push('upper')
}

function blankHint(el, decls, base, tag) {
  if (borderVisible(decls, 'top') || borderVisible(decls, 'bottom')) return [[], [], 'hr']
  if (PAGE_BREAKS.has(decls.get('page-break-before'))) return [['pagebreak'], [], null]
  let gap = margin(decls, 'top') + margin(decls, 'bottom') + (lengthEm(decls.get('height')) || 0)
  if (tag === 'p') gap -= base.mt + base.mb
  if (gap >= 0.5 || el.textContent.includes(' ')) return [[], [], 'spacer']
  return [[], [], null]
}

/** [classes, inline wrapper tags, conversion] expressing what el adds over its parent. */
function hint(el, decls, comp, pexp, base, styles, faked) {
  const tag = ln(el)
  const classes = []
  const wraps = []
  if (tag === 'html' || tag === 'body' || VOID.has(tag)) return [classes, wraps, null]
  if (BLOCK.has(tag) || tag === 'center') {
    if ((tag === 'p' || tag === 'div') && isEmpty(el, null)) return blankHint(el, decls, base, tag)
    if (PAGE_BREAKS.has(decls.get('page-break-before'))) classes.push('pagebreak')
    // the injected stylesheet owns everything of a heading but its alignment
    if (HEADINGS.has(tag)) {
      if ((comp.align === 'center' || comp.align === 'right') && comp.align !== pexp.align) classes.push(comp.align)
      return [classes, wraps, null]
    }
    if (faked.has(el)) comp = { ...comp, indent: Math.max(comp.indent, base.indent, FAKE_INDENT) }
    const align = comp.align
    if (align !== pexp.align) {
      if (align === 'center' || align === 'right') classes.push(align)
      else if (align === 'left' && (base.align === 'justify' || pexp.align === 'center' || pexp.align === 'right')) classes.push('left')
    }
    fontHints(comp, pexp, tag, classes, null)
    const tier = sizeTier(comp.size / base.size) || textTier(el, styles, base)
    if (tier && tier !== pexp.tier) classes.push(tier)
    if (tag === 'p' && align !== 'center' && align !== 'right') {
      if (base.indent >= 0.3 && comp.indent < 0.1) classes.push('noindent')
      else if (base.indent < 0.1 && comp.indent >= 0.3) classes.push('indent')
    }
    if (tag === 'p' || tag === 'div') {
      const [bt, bb, bl] = tag === 'p' ? [base.mt, base.mb, base.ml] : [0, 0, 0]
      if (margin(decls, 'top') - bt >= 0.75 && !quietSide(el, true)) classes.push('space-before')
      if (margin(decls, 'bottom') - bb >= 0.75 && !quietSide(el, false)) classes.push('space-after')
      if (margin(decls, 'left') - bl >= 1.2) classes.push('inset')
    }
    return [classes, wraps, null]
  }
  if (!strip(el.textContent, BLANK) && !el.children.length) return [classes, wraps, null]
  fontHints(comp, pexp, tag, classes, wraps)
  const va = decls.get('vertical-align')
  if (va === 'super' && tag !== 'sup') wraps.push('sup')
  else if (va === 'sub' && tag !== 'sub') wraps.push('sub')
  return [classes, wraps, null]
}

/** [element, classes, wraps, conversion] in document order. */
function layoutHints(root, styles, base, faked) {
  const hints = []
  const stack = [[root, ROOT]]
  while (stack.length) {
    let [el, pexp] = stack.pop()
    const [decls, comp] = styles.get(el)
    const tag = ln(el)
    const link = tag === 'a' && el.getAttribute('href')
    // readers style links themselves
    if (link) pexp = { ...pexp, under: true }
    const [classes, wraps, convert] = hint(el, decls, comp, pexp, base, styles, faked)
    if (classes.length || wraps.length || convert) hints.push([el, classes, wraps, convert])
    let exp
    if (tag === 'html' || tag === 'body' || HEADINGS.has(tag)) {
      // their own declarations never reach the output, only tag defaults
      exp = computed(new Map(), tag, pexp)
      exp = { ...exp, align: classes.find((c) => c in ALIGN) || exp.align }
    } else exp = { ...comp, tier: classes.find((c) => c === 'large' || c === 'small') || pexp.tier }
    if (link) exp = { ...exp, under: true }
    for (const c of [...el.children].reverse()) if (styles.has(c)) stack.push([c, exp])
  }
  return hints
}

// ---------------------------------------------------------------- cleaning a chapter

function stripAttrs(el, keepIds) {
  for (const a of [...el.attributes]) {
    const name = a.name
    if (name === 'xmlns' || name.startsWith('xmlns:')) continue
    if (a.namespaceURI === NS.epub || name.startsWith('epub:')) continue
    if (name === 'xml:lang') continue
    const local = a.localName.split(':').pop()
    if (local === 'id') {
      if (!keepIds.has(a.value)) el.removeAttributeNode(a)
      continue
    }
    if (!KEEP_ATTRS.has(local)) el.removeAttributeNode(a)
  }
}

const unwrap = (el) => el.replaceWith(...el.childNodes)

function rename(el, tag) {
  const doc = el.ownerDocument
  const n = el.namespaceURI ? doc.createElementNS(el.namespaceURI, el.prefix ? `${el.prefix}:${tag}` : tag) : doc.createElement(tag)
  for (const a of [...el.attributes]) n.setAttributeNode(el.removeAttributeNode(a))
  n.append(...el.childNodes)
  el.replaceWith(n)
  return n
}

function newEl(near, tag) {
  return near.namespaceURI ? near.ownerDocument.createElementNS(near.namespaceURI, tag) : near.ownerDocument.createElement(tag)
}

/** el's content moved into nested new elements, outermost first. */
function wrapContent(el, tags) {
  const moved = [...el.childNodes]
  let inner = el
  for (const t of tags) {
    const w = newEl(el, t)
    inner.appendChild(w)
    inner = w
  }
  inner.append(...moved)
}

const hasId = (el) => !!el.getAttribute('id') || !!el.querySelector('[id]')

function applyHints(body, hints) {
  for (const [el0, classes, wraps, convert] of hints) {
    let el = el0
    if (!el.isConnected) continue
    if (convert === 'hr') {
      if (!el.querySelector('[id]')) {
        el = rename(el, 'hr')
        el.replaceChildren()
      }
      continue
    }
    if (convert === 'spacer') {
      el = rename(el, 'p')
      for (const n of [...el.childNodes]) {
        if (isEl(n) && hasId(n)) for (const t of [...n.childNodes].filter(isText)) t.remove()
        else n.remove()
      }
      el.prepend(el.ownerDocument.createTextNode(' '))
      continue
    }
    if (classes.length) el.setAttribute('class', classes.join(' '))
    if (wraps.length) wrapContent(el, wraps)
  }
  for (const el of walk(body)) if (ln(el) === 'center') rename(el, 'div')
}

/** Generic wrappers that carry no meaning any more go. */
function flatten(body) {
  for (let changed = true; changed; ) {
    changed = false
    for (const el of walk(body)) {
      if (el === body || !el.isConnected || hasAttrs(el)) continue
      const tag = ln(el)
      if (tag === 'p' && isEmpty(el) && ![...el.getElementsByTagName('*')].some(hasAttrs)) {
        // renders nothing; &nbsp; spacers are not empty
        unwrap(el)
        changed = true
        continue
      }
      if (!WRAPPERS.has(tag)) continue
      changed = true
      if (isEmpty(el) || tag === 'span' || tag === 'font' || tag === 'a') unwrap(el)
      else if (elKids(el).some((c) => BLOCK.has(ln(c)) || SUBSTANTIVE.has(ln(c)))) unwrap(el)
      else if (el.parentElement !== body) unwrap(el)
      else rename(el, 'p')
    }
  }
}

const sameTag = (a, b) => ln(a) === ln(b) && a.namespaceURI === b.namespaceURI

/** <i>a</i> <i>b</i> joined, and <i> directly in <i> dropped. */
function mergeInline(body) {
  for (const el of walk(body)) {
    const p = el.parentElement
    // an exponent's own exponent stays
    const raised = /^su[bp]$/.test(ln(el)) && p?.childNodes.length > 1
    if (p && el.isConnected && MERGEABLE.has(ln(el)) && !raised && sameTag(el, p) && !hasAttrs(el) && !hasAttrs(p)) unwrap(el)
  }
  for (const parent of walk(body)) {
    if (!parent.isConnected) continue
    for (let el = parent.firstElementChild?.nextElementSibling; el; ) {
      const prev = el.previousElementSibling
      const gap = []
      let ok = MERGEABLE.has(ln(el)) && sameTag(el, prev) && !hasAttrs(el) && !hasAttrs(prev)
      for (let n = prev.nextSibling; ok && n !== el; n = n.nextSibling) {
        if (isText(n) && !strip(n.data, WS)) gap.push(n)
        else ok = false
      }
      if (!ok) {
        el = el.nextElementSibling
        continue
      }
      const next = el.nextElementSibling
      prev.append(...gap, ...el.childNodes)
      el.remove()
      el = next
    }
  }
}

function collapseWs(body) {
  body.normalize()
  for (const el of walk(body)) {
    if (NO_COLLAPSE.has(ln(el))) continue
    for (const n of el.childNodes) if (isText(n)) n.data = n.data.replace(WS_RUN, ' ')
  }
  for (const el of walk(body)) {
    if (!BLOCK.has(ln(el))) continue
    const first = el.firstChild
    if (isText(first)) first.data = lstrip(first.data, WS)
    const last = el.lastChild
    if (isText(last)) last.data = rstrip(last.data, WS)
    const tail = el.nextSibling
    if (isText(tail) && !strip(tail.data, WS)) tail.data = '\n'
  }
}

function cleanDoc(doc, keepIds, cssHref, hints, faked) {
  const root = doc.documentElement
  const head = [...root.children].find((c) => ln(c) === 'head')
  const body = [...root.children].find((c) => ln(c) === 'body')
  if (!body) return
  for (const el of [...root.getElementsByTagName('*')]) {
    const name = ln(el)
    if ((name === 'style' && !el.closest('svg')) || (name === 'link' && /stylesheet/i.test(el.getAttribute('rel') || '')) || (name === 'meta' && /^(generator|author)$/i.test(el.getAttribute('name') || ''))) el.remove()
  }
  stripAttrs(root, keepIds)
  for (const el of walk(body)) stripAttrs(el, keepIds)
  for (const p of faked) if (p.ownerDocument === doc) trimLead(p)
  if (hints) applyHints(body, hints)
  flatten(body)
  mergeInline(body)
  collapseWs(body)
  if (head) {
    const link = newEl(head, 'link')
    link.setAttribute('rel', 'stylesheet')
    link.setAttribute('type', 'text/css')
    link.setAttribute('href', cssHref)
    head.appendChild(link)
  }
}

// ---------------------------------------------------------------- the whole book

const XML_DECL = '<?xml version="1.0" encoding="utf-8"?>\n'
const enc = new TextEncoder()
const dec = new TextDecoder('utf-8')
export const textOf = (bytes) => dec.decode(bytes)
export const bytesOf = (text) => enc.encode(text)

const XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos'])
const entityRefs = new Map()

/** HTML's named entities, which XML doesn't know without a DTD, as numeric references. */
function numericEntities(text) {
  return text.replace(/&([a-zA-Z][a-zA-Z0-9]*);/g, (m, name) => {
    if (XML_ENTITIES.has(name)) return m
    if (!entityRefs.has(name)) {
      const ch = new DOMParser().parseFromString(`<!doctype html><body>${m}`, 'text/html').body.textContent
      entityRefs.set(name, ch && ch !== m ? [...ch].map((c) => `&#x${c.codePointAt(0).toString(16)};`).join('') : m)
    }
    return entityRefs.get(name)
  })
}

const parseXhtml = (text) => {
  const doc = new DOMParser().parseFromString(text, 'application/xhtml+xml')
  return doc.getElementsByTagNameNS('*', 'parsererror').length ? null : doc
}

/** A chapter as a DOM: XML when it is well-formed (after its named entities are made numeric), else read as HTML so it can still be cleaned. */
export function parseChapter(text) {
  return parseXhtml(text) || parseXhtml(numericEntities(text)) || new DOMParser().parseFromString(text, 'text/html')
}

const XML_NS = 'http://www.w3.org/XML/1998/namespace'

/** A chapter read as HTML carries `epub:type` and `xml:lang` as plain names; as namespaced attributes the serializer declares their prefixes. */
function namespaceAttributes(doc) {
  for (const el of doc.getElementsByTagName('*')) {
    for (const a of [...el.attributes]) {
      if (a.namespaceURI) continue
      if (a.name === 'xmlns' || a.name.startsWith('xmlns:')) el.removeAttribute(a.name)
      else if (a.name.startsWith('epub:')) {
        el.removeAttribute(a.name)
        el.setAttributeNS(NS.epub, a.name, a.value)
      } else if (a.name === 'xml:lang') {
        el.removeAttribute(a.name)
        el.setAttributeNS(XML_NS, 'xml:lang', a.value)
      }
    }
  }
}

const prolog = (epub3) => `${XML_DECL}<!DOCTYPE html${epub3 ? '' : ' PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd"'}>\n`

/** A chapter as XHTML text, or null when it would not be well-formed XML. */
export function serializeChapter(doc, epub3) {
  const root = doc.documentElement
  if (doc.contentType === 'text/html') namespaceAttributes(doc)
  const text = `${prolog(epub3)}${new XMLSerializer().serializeToString(root)}\n`
  const check = new DOMParser().parseFromString(text, 'application/xhtml+xml')
  return check.getElementsByTagNameNS('*', 'parsererror').length ? null : text
}

/** Every fragment id anything in the book points at, so ids that links, the table of contents or notes need survive. */
export function referencedIds(files) {
  const ids = new Set()
  for (const [name, data] of files) {
    if (!/\.(?:x?html?|ncx|opf|xml)$/i.test(name)) continue
    const text = textOf(data)
    for (const m of text.matchAll(/\b(?:aria-labelledby|aria-describedby|headers)\s*=\s*["']([^"']+)["']/g)) for (const id of m[1].split(/\s+/)) ids.add(id)
    for (const m of text.matchAll(/(?:href|src)\s*=\s*["'][^"']*#([^"']+)["']/g)) {
      try {
        ids.add(decodeURIComponent(m[1]))
      } catch {
        ids.add(m[1])
      }
    }
  }
  return ids
}

function rulesOf(path, doc, files, cache) {
  const parse = (text, base) => [...[...text.matchAll(IMPORT_RE)].flatMap((m) => sheet(zipPath(base, m[1]))), ...parseCss(text)]
  const sheet = (href) => {
    const css = findName(files, href)
    if (!css) return []
    if (!cache.has(css)) {
      // sheets can import each other
      cache.set(css, [])
      cache.set(css, parse(textOf(files.get(css)).replace(/^﻿/, ''), css))
    }
    return cache.get(css)
  }
  const rules = []
  for (const el of doc.getElementsByTagName('*')) {
    const name = ln(el)
    if (name === 'link' && /stylesheet/i.test(el.getAttribute('rel') || '')) rules.push(...sheet(zipPath(path, el.getAttribute('href') || '')))
    else if (name === 'style') rules.push(...parse(el.textContent, path))
  }
  return rules
}

/**
 * Cleans `docs` (archive path → parsed chapter) in place and answers the stylesheet that replaces the book's own.
 * With `preserve`, what the book's CSS meant is carried over in the fixed classes; `cssPath` is where the new sheet goes.
 */
export async function cleanChapters(docs, files, cssPath, preserve, yieldNow) {
  const keepIds = referencedIds(files)
  const faked = fakeIndents(docs.values())
  let hints = null
  let base = null
  if (preserve) {
    const cache = new Map()
    const styles = new Map()
    for (const [path, doc] of docs) {
      styles.set(path, computeStyles(doc.documentElement, new Styler(rulesOf(path, doc, files, cache))))
      await yieldNow()
    }
    base = paragraphBaseline(styles.values(), faked)
    hints = new Map([...docs].map(([path, doc]) => [path, layoutHints(doc.documentElement, styles.get(path), base, faked)]))
  }
  const used = new Set()
  for (const [path, doc] of docs) {
    const docHints = hints?.get(path) || null
    for (const h of docHints || []) for (const c of h[1]) used.add(c)
    cleanDoc(doc, keepIds, relPath(path, cssPath), docHints, faked)
    await yieldNow()
  }
  return layoutCss(used, !!base && isSpaced(base)) + DEFAULT_CSS
}

/** Whether a chapter is a book jacket Calibre added. */
export function isCalibreJacket(text) {
  const low = text.toLowerCase()
  return /calibre[-_:]?(?:book_)?jacket|cbj_banner|cbj_title/.test(low) || (low.includes('name="calibre:content"') && low.includes('jacket'))
}

/** Rules whose selectors name no tag, class or id any chapter uses go, as do those selectors in a list; at-rules stay. */
export function pruneCss(cssText, used) {
  const clean = cssText.replace(/^﻿/, '').replace(/\/\*[\s\S]*?\*\//g, '')
  let kept = [...clean.matchAll(/@(?:charset|import|namespace)\b(?:"[^"]*"|'[^']*'|[^"';{])*;/gi)].map((m) => `${m[0]}\n`).join('')
  let removed = 0
  for (const [prelude, body] of cssBlocks(clean)) {
    if (!prelude) continue
    if (prelude.startsWith('@')) {
      kept += `${prelude} {${body}}\n`
      continue
    }
    const active = []
    for (const sel of prelude.split(',').map((s) => s.trim()).filter(Boolean)) {
      const comps = parseSelector(sel)
      const keep = !comps || comps.every((c) => (c.tag === '*' || used.tags.has(c.tag)) && c.classes.every((x) => used.classes.has(x)) && (!c.id || used.ids.has(c.id)))
      if (keep) active.push(sel)
      else removed++
    }
    if (active.length) kept += `${active.join(', ')} {${body}}\n`
  }
  return { text: kept, removed }
}

/** The tags, classes and ids a chapter uses, added to `used`. */
export function collectUsed(doc, used) {
  for (const el of doc.getElementsByTagName('*')) {
    used.tags.add(ln(el))
    for (const c of classesOf(el)) used.classes.add(c)
    const id = el.getAttribute('id')
    if (id) used.ids.add(id)
  }
}

/** A JPEG without its comments and XMP, Photoshop and Ducky blocks; EXIF (which holds the orientation), ICC and Adobe blocks stay. */
export function stripJpeg(data) {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null
  const out = [data.subarray(0, 2)]
  let i = 2
  while (i + 1 < data.length) {
    if (data[i] !== 0xff) return null
    while (i < data.length && data[i] === 0xff) i++
    if (i >= data.length) return null
    const marker = data[i++]
    if (marker === 0xd9) {
      out.push(Uint8Array.of(0xff, 0xd9))
      break
    }
    if (marker === 0xda) {
      out.push(Uint8Array.of(0xff, 0xda), data.subarray(i))
      break
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      out.push(Uint8Array.of(0xff, marker))
      continue
    }
    if (i + 2 > data.length) return null
    const len = (data[i] << 8) | data[i + 1]
    if (len < 2 || i + len > data.length) return null
    const seg = data.subarray(i, i + len)
    const isExif = marker === 0xe1 && len > 8 && seg[2] === 0x45 && seg[3] === 0x78 && seg[4] === 0x69 && seg[5] === 0x66
    const drop = (marker === 0xe1 && !isExif) || marker === 0xec || marker === 0xed || marker === 0xfe
    if (!drop) out.push(Uint8Array.of(0xff, marker), seg)
    i += len
  }
  return join(out, data.length)
}

/** A PNG without its text and time chunks; colour, gamma, density and animation chunks stay. */
export function stripPng(data) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (data.length < 8 || sig.some((b, i) => data[i] !== b)) return null
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const out = [data.subarray(0, 8)]
  let i = 8
  while (i + 12 <= data.length) {
    const len = view.getUint32(i)
    if (i + 12 + len > data.length) return null
    const type = String.fromCharCode(data[i + 4], data[i + 5], data[i + 6], data[i + 7])
    if (!['tEXt', 'zTXt', 'iTXt', 'tIME'].includes(type)) out.push(data.subarray(i, i + 12 + len))
    i += 12 + len
    if (type === 'IEND') break
  }
  return join(out, data.length)
}

function join(parts, oldLength) {
  const size = parts.reduce((n, p) => n + p.length, 0)
  if (size >= oldLength) return null
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

// ---------------------------------------------------------------- EPUB 3 navigation

const escText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escAttr = (s) => escText(s).replace(/"/g, '&quot;')

/** The table of contents from an EPUB 2 NCX, its links made relative to `navPath`. */
export function ncxPoints(ncxText, ncxPath, navPath) {
  const doc = new DOMParser().parseFromString(ncxText, 'application/xml')
  if (doc.getElementsByTagNameNS('*', 'parsererror').length) return []
  const map = [...doc.getElementsByTagNameNS('*', 'navMap')][0]
  const read = (el) =>
    [...el.children].filter((c) => ln(c) === 'navpoint').map((p) => {
      const label = [...p.children].find((c) => ln(c) === 'navlabel')?.textContent.trim() || ''
      const src = [...p.children].find((c) => ln(c) === 'content')?.getAttribute('src') || ''
      const [file, frag] = src.split('#')
      const target = src ? relPath(navPath, zipPath(ncxPath, file)) + (frag ? `#${frag}` : '') : ''
      return { label, src: target, path: src ? zipPath(ncxPath, file) : '', children: read(p) }
    })
  return map ? read(map) : []
}

function navList(points, pad) {
  if (!points.length) return ''
  let out = `${pad}<ol>\n`
  for (const p of points) {
    const label = escText(p.label || 'Chapter')
    out += p.src ? `${pad}  <li><a href="${escAttr(p.src)}">${label}</a>` : `${pad}  <li><span>${label}</span>`
    out += p.children.length ? `\n${navList(p.children, pad + '    ')}${pad}  </li>\n` : '</li>\n'
  }
  return out + `${pad}</ol>\n`
}

export function navDocument(title, points, coverHref, bodyHref) {
  let out = `${prolog(true)}<html xmlns="${NS.xhtml}" xmlns:epub="${NS.epub}">\n<head><meta charset="utf-8"/><title>${escText(title || 'Contents')}</title></head>\n<body>\n  <nav epub:type="toc" id="toc">\n    <h1>Contents</h1>\n`
  out += navList(points, '    ')
  out += '  </nav>\n'
  if (coverHref || bodyHref) {
    out += '  <nav epub:type="landmarks" id="landmarks" hidden="">\n    <ol>\n'
    if (coverHref) out += `      <li><a epub:type="cover" href="${escAttr(coverHref)}">Cover</a></li>\n`
    if (bodyHref) out += `      <li><a epub:type="bodymatter" href="${escAttr(bodyHref)}">Start</a></li>\n`
    out += '    </ol>\n  </nav>\n'
  }
  return `${out}</body>\n</html>\n`
}

/** A cover page that shows `href` scaled to the screen, as Calibre makes them. */
export function coverDocument(href, width, height, title, epub3) {
  return `${prolog(epub3)}<html xmlns="${NS.xhtml}"${epub3 ? ` xmlns:epub="${NS.epub}"` : ''}>\n<head>\n  <title>${escText(title || 'Cover')}</title>\n  <meta name="viewport" content="width=${width}, height=${height}"/>\n  <style type="text/css">\n    @page { padding: 0; margin: 0; }\n    html, body { margin: 0; padding: 0; width: 100%; height: 100%; text-align: center; }\n    svg { width: 100%; height: 100%; display: block; }\n  </style>\n</head>\n<body${epub3 ? ' epub:type="cover"' : ''}>\n  <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="100%" height="100%" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet">\n    <image width="${width}" height="${height}" xlink:href="${escAttr(href)}"/>\n  </svg>\n</body>\n</html>\n`
}

/** Whether a chapter is only a cover picture: little text, and the book's cover or, on a page named so, any picture. */
export function isCoverPage(text, path, coverPath) {
  const bare = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<head[^>]*>[\s\S]*?<\/head>/gi, '').replace(/<[^>]+>/g, '')
  if (bare.trim().length > 120) return false
  const shown = [...text.matchAll(/<(?:\w+:)?(?:img|image)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)/gi)].map((m) => zipPath(path, m[1]).toLowerCase())
  return shown.includes(coverPath?.toLowerCase()) || (shown.length > 0 && path.split('/').pop().toLowerCase().includes('cover'))
}

