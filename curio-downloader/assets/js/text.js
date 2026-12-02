// Self-contained locale loader for the Downloader plugin: reads locales/en.json and the active language from document.documentElement.lang, updating on curio-language.
const BASE = new URL('../../locales/', import.meta.url)
const PLURAL_ORDER = ['zero', 'one', 'two', 'few', 'many', 'other']

let lang = document.documentElement.lang || 'en'
let en = {}
let own = {}
let rules = new Intl.PluralRules('en')

async function loadFile(code) {
  try {
    const r = await fetch(new URL(`${code}.json`, BASE))
    return r.ok ? await r.json() : null
  } catch {
    return null
  }
}

async function load(code) {
  lang = code || 'en'
  const base = lang.includes('-') ? lang.split('-')[0] : null
  own = lang === 'en' ? {} : (await loadFile(lang)) || (base ? await loadFile(base) : null) || {}
  try {
    rules = new Intl.PluralRules(lang)
  } catch {
    rules = new Intl.PluralRules('en')
  }
}

export const ready = (async () => {
  en = (await loadFile('en')) || {}
  await load(document.documentElement.lang || 'en')
})()

window.addEventListener('curio-language', (e) => {
  const next = e.detail?.language || document.documentElement.lang || 'en'
  if (next !== lang) load(next)
})

function lookup(obj, key) {
  let cur = obj
  for (const part of key.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined
    cur = cur[part]
  }
  return typeof cur === 'string' ? cur : undefined
}

function pickForm(msg, plural) {
  if (plural == null || !msg.includes('|')) return msg
  const forms = msg.split('|').map((s) => s.trim())
  if (forms.length === 1) return forms[0]
  if (forms.length === 2) return plural === 1 ? forms[0] : forms[1]
  const cats = PLURAL_ORDER.filter((c) => rules.resolvedOptions().pluralCategories.includes(c))
  const idx = cats.indexOf(rules.select(plural))
  return forms[idx >= 0 && idx < forms.length ? idx : forms.length - 1]
}

/** The text of `key` with its named values; `plural` picks a count's form. */
export function t(key, named, plural) {
  const raw = lookup(own, key) ?? lookup(en, key)
  if (raw == null) return key
  const form = pickForm(raw, plural)
  return named ? form.replace(/\{(\w+)\}/g, (_, k) => (named[k] != null ? String(named[k]) : `{${k}}`)) : form
}
