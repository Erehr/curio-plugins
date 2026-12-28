// Generation settings kept in pictures and videos: PNG text chunks, EXIF comments, the text tags ComfyUI writes into WebP and those of a video, as `[key, value]` pairs, the first of a key winning.
import { analyze, displayName, loraTags } from './comfy.js'

const SETTING_KEY = /(?:^|,\s*)[A-Za-z][\w \-/()]*:\s/g
const NUMBERED_LORA = /^Lora_(\d+) (Model name|Strength model)$/i
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/

const num = (s) => (typeof s === 'string' && NUMBER.test(s.trim()) ? Number(s.trim()) : null)

// a seed's digits, quoted before parsing: ComfyUI's go past what a number holds exactly
const SEED = /(?<!\\)("(?:seed|noise_seed)"\s*:\s*)(-?\d{16,})(?=\s*[,}\]])/g

/** JSON, with seeds and any other integer past what a number holds exactly kept as their digits. */
export function parseJson(text) {
  return JSON.parse(String(text).replace(SEED, '$1"$2"'), (k, v, context) => (typeof v === 'number' && !Number.isSafeInteger(v) && Number.isInteger(v) && /^-?\d+$/.test(context?.source ?? '') ? context.source : v))
}

// Python writes numbers JSON doesn't have, as ComfyUI does for a node that always runs again: "is_changed": [NaN]
const NOT_JSON = /"[^"\\]*(?:\\.[^"\\]*)*"?|-?\b(?:NaN|Infinity)\b/g

function tryParseJson(text) {
  const s = String(text).trim()
  if (!s) return null
  const c = s[0]
  if (c !== '{' && c !== '[' && c !== '"' && c !== '-' && (c < '0' || c > '9') && s !== 'true' && s !== 'false' && s !== 'null') return null
  const read = (json) => {
    try {
      return { value: parseJson(json) }
    } catch {
      return null
    }
  }
  return read(s) ?? read(s.replace(NOT_JSON, (m) => (m[0] === '"' ? m : 'null')))
}

/** An API-format graph: node ids mapping to `{class_type, inputs}`; null for anything else. */
function asComfyGraph(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const nodes = Object.values(v)
  return nodes.length && nodes.some((n) => n && typeof n.class_type === 'string') ? v : null
}

/** A key only generation settings fill: text without one is no generation's. */
const isSetting = (k) => ['negative_prompt', 'steps', 'sampler', 'seed', 'cfg', 'model', 'model_hash'].includes(k)

/** What a picture's text chunks say: `chunks` by keyword, as `item.pngText` answers them or as ComfyUI writes them into EXIF tags. */
export function fromTextChunks(chunks, parsed = null) {
  const out = []
  const cache = parsed ? { ...parsed } : {}
  const parsedOf = (k) => (k in cache ? cache[k] : (cache[k] = k in chunks ? tryParseJson(chunks[k]) : null))
  const graph = 'prompt' in chunks ? asComfyGraph(parsedOf('prompt')?.value) : null
  const workflow = 'workflow' in chunks && !!parsedOf('workflow')
  const p = chunks.parameters
  const pParsed = p !== undefined ? parsedOf('parameters') : null
  const pGraph = pParsed ? asComfyGraph(pParsed.value) : null
  // settings a save node wrote as A1111 text are what the file says of itself; the graph is walked only for a file saved without them
  let written = p !== undefined && !pParsed ? parseA1111(p) : null
  if (written && !written.some(([k]) => isSetting(k))) written = null
  if (written) {
    // ComfyUI's save nodes rarely name the software; A1111's own text names its version
    if (graph || workflow) {
      written = written.filter(([k, x]) => !(k === 'software' && x === 'Stable Diffusion WebUI'))
      written.push(['software', 'ComfyUI'])
    }
    out.push(...written)
  } else if (graph) {
    out.push(...parseComfy(graph))
  }
  if (p !== undefined && !out.length) {
    // some tools put the whole graph where A1111 puts its text
    if (pGraph) out.push(...parseComfy(pGraph))
    else out.push(...(pParsed ? parseParameters(pParsed.value) : parseA1111(p)))
  }
  if (!out.length && 'invokeai_metadata' in chunks) out.push(...parseInvoke(parsedOf('invokeai_metadata')?.value))
  // a workflow tells only the software: ComfyUI takes the graph from the file itself, and stored it costs tens of KB an item
  if (workflow && !out.some(([k]) => k === 'software')) out.push(['software', 'ComfyUI'])
  if ('Comment' in chunks) {
    const comment = parsedOf('Comment')
    if (comment) out.push(...(isFooocus(comment.value) ? parseFooocus(comment.value) : parseNovelai(comment.value, chunks.Software)))
  }
  // image editors name themselves here too
  if (out.length && chunks.Software) out.push(['software', chunks.Software])
  return out
}

// tags `item.exif` answers whose text is no ASCII tag's: the comments, read as comments below
const NOT_ASCII = new Set(['UserComment', 'XPComment', 'XPTitle', 'XPAuthor', 'XPKeywords', 'XPSubject'])

/** The generation settings in a picture's EXIF, `tags` as `item.exif` answers them: graphs ComfyUI keeps in text tags, and A1111 text in a comment or description. */
export function fromExif(tags) {
  const out = []
  // ComfyUI saves WebP with its graphs as "prompt:{...}" and "workflow:{...}" in text tags, Make and Model among them
  const chunks = {}
  const parsed = {}
  const taken = new Set()
  for (const [tag, text] of Object.entries(tags)) {
    if (NOT_ASCII.has(tag)) continue
    const at = text.indexOf(':')
    if (at < 0) continue
    // WAS Node Suite writes "Prompt:" and "Workflow:"
    const key = text.slice(0, at).toLowerCase()
    const body = text.slice(at + 1).trimStart()
    if (key && /^[a-z0-9_]+$/.test(key) && (body.startsWith('{') || body.startsWith('['))) {
      const res = tryParseJson(body)
      if (res) {
        chunks[key] = body
        parsed[key] = res
        taken.add(tag)
      }
    }
  }
  if (Object.keys(chunks).length) out.push(...fromTextChunks(chunks, parsed))
  // Fooocus puts its comment beside the main tags, where 0x9286 has no name
  const comments = [tags.UserComment, tags['0x9286'], tags.XPComment]
  if (!taken.has('ImageDescription')) comments.push(tags.ImageDescription?.replace(/^"|"$/g, '').trim())
  for (const c of comments.filter((c) => typeof c === 'string')) {
    const found = fromComment(c)
    if (found.length) {
      out.push(...found)
      break
    }
  }
  return out
}

/** The generation settings in a video's `texts`, by name in lower case. */
export function fromVideo(texts) {
  const { comment, ...chunks } = texts
  const parsed = {}
  if (chunks.prompt) {
    parsed.prompt = tryParseJson(chunks.prompt)
    // Video Helper Suite wrote the graph as text within text
    if (typeof parsed.prompt?.value === 'string') parsed.prompt = tryParseJson(parsed.prompt.value)
  }
  const out = fromTextChunks(chunks, parsed)
  if (out.length || !comment) return out
  // before that it put both into the comment
  const both = tryParseJson(comment)?.value
  return both?.prompt && both.workflow ? fromVideo({ prompt: JSON.stringify(both.prompt), workflow: JSON.stringify(both.workflow) }) : fromComment(comment)
}

/** Generation text kept in a comment. Those also hold camera and encoder notes ("CREATOR: gd-jpeg ..."), so A1111 text counts only with a negative prompt or a real setting. */
function fromComment(text) {
  text = text.replace(/^\u0000+|\u0000+$/g, '').trim()
  if (!text) return []
  const parsed = tryParseJson(text)
  const g = parsed ? asComfyGraph(parsed.value) : null
  if (g) return parseComfy(g)
  if (parsed) return parseParameters(parsed.value)
  const out = parseA1111(text)
  return out.some(([k]) => isSetting(k)) ? out : []
}

/** A1111's settings line: `Key: value, ...` where a value may be a quoted string or JSON, both of which can hold commas. */
function parseSettings(line) {
  const c = Array.from(line)
  const n = c.length
  const text = (a, b) => c.slice(Math.min(a, n), Math.min(b, n)).join('')
  const out = []
  let i = 0
  while (i < n) {
    while (i < n && (c[i] === ' ' || c[i] === ',')) i++
    let colon = -1
    for (let j = i; j < n; j++) {
      if (c[j] === ':') {
        colon = j
        break
      }
    }
    if (colon < 0) break
    const key = text(i, colon).trim()
    i = colon + 1
    while (i < n && c[i] === ' ') i++
    let value
    if (i < n && c[i] === '"') {
      let j = i + 1
      while (j < n && c[j] !== '"') j += c[j] === '\\' ? 2 : 1
      try {
        value = JSON.parse(text(i, j + 1))
      } catch {
        value = text(i + 1, j)
      }
      i = j + 1
    } else if (i < n && (c[i] === '{' || c[i] === '[')) {
      let depth = 0
      let j = i
      let inString = false
      while (j < n) {
        const ch = c[j]
        if (inString) {
          if (ch === '\\') j++
          else if (ch === '"') inString = false
        } else if (ch === '"') inString = true
        else if (ch === '{' || ch === '[') depth++
        else if (ch === '}' || ch === ']') {
          depth--
          if (depth === 0) break
        }
        j++
      }
      // a name can begin with a bracket too: "Model: [SDXL] Dream"
      if (j < n && (j + 1 === n || c[j + 1] === ',')) {
        value = text(i, j + 1)
        i = j + 1
      }
    }
    if (value === undefined) {
      const comma = c.indexOf(',', i)
      const end = comma < 0 ? n : comma
      value = text(i, end).trim()
      i = end
    }
    if (key) out.push([key, value])
  }
  return out
}

const isSettingsLine = (line) => line.trimStart().startsWith('Steps: ') || (line.match(SETTING_KEY) || []).length >= 3

/** AUTOMATIC1111 / Forge / SD.Next "parameters" text: the prompt, "Negative prompt:" and a closing settings line. */
export function parseA1111(text) {
  const out = []
  const lines = String(text).replaceAll('\r', '').split('\n')
  const last = lines.findLastIndex((l) => l.trim())
  // the Dynamic Prompts extension once wrote its templates below the settings
  const settingsAt = last >= 0 && isSettingsLine(lines[last]) ? last : lines.findLastIndex((l, i) => l.startsWith('Steps: ') && /^(Negative )?Template: /.test(lines[i + 1] ?? ''))
  const body = lines.slice(0, settingsAt < 0 ? lines.length : settingsAt)
  const negAt = body.findIndex((l) => l.trimStart().slice(0, 16).toLowerCase() === 'negative prompt:')
  let prompt = body.slice(0, negAt < 0 ? body.length : negAt).join('\n').trim()
  let negative = negAt < 0 ? '' : body.slice(negAt).join('\n').trimStart().slice(16).trim()
  const settings = settingsAt < 0 ? [] : parseSettings(lines[settingsAt])
  const map = new Map(settings.map(([k, v]) => [k.toLowerCase(), v]))
  const get = (keys) => {
    for (const k of keys) if (map.has(k)) return map.get(k) || null
    return null
  }
  // Fooocus mixes the texts of its styles into the prompts and keeps what was typed among the settings
  if (map.get('raw prompt')) {
    prompt = map.get('raw prompt')
    negative = map.get('raw negative prompt') ?? ''
  }
  if (prompt) out.push(['prompt', prompt])
  if (negative) out.push(['negative_prompt', negative])
  const number = (keys) => num(get(keys))
  const version = get(['version'])
  const model = get(['model'])
  for (const [key, v] of [
    ['steps', number(['steps'])],
    ['sampler', get(['sampler'])],
    ['scheduler', get(['schedule type', 'scheduler'])],
    ['cfg', number(['cfg scale', 'cfg'])],
    ['seed', get(['seed'])],
    ['denoise', number(['denoising strength', 'denoise'])],
    ['clip_skip', number(['clip skip'])],
    ['model', model && displayName(model)],
    ['model_hash', get(['model hash'])],
    ['vae', vaeName(get(['vae']))],
    // A1111 and its forks give a tag like v1.10.1, other programs their name: "ComfyUI", "Fooocus v2.5.5"
    ['software', version && (/^[A-Z]/.test(version) ? version : `Stable Diffusion WebUI ${version}`)],
  ]) {
    if (v !== null && v !== undefined) out.push([key, v])
  }
  // the universal save node lists "Lora_N Model name" and "Lora_N Strength model"; LoRAs written in the prompt follow
  const numbered = []
  for (const [k, v] of settings) {
    const m = NUMBERED_LORA.exec(k)
    if (!m) continue
    const n = Number(m[1])
    let e = numbered.find((x) => x[0] === n)
    if (!e) numbered.push((e = [n, '', 1]))
    if (m[2].toLowerCase() === 'model name') e[1] = v
    else e[2] = num(v) ?? 1
  }
  numbered.sort((a, b) => a[0] - b[0])
  // Fooocus: "name: 0.5, other: 1"
  for (const part of (get(['lora weights']) ?? '').split(', ')) {
    const at = part.lastIndexOf(': ')
    if (at > 0) numbered.push([0, part.slice(0, at), num(part.slice(at + 2)) ?? 1])
  }
  const seen = new Set()
  const loras = []
  const strengths = []
  for (const [raw, strength] of [...numbered.map((e) => [e[1], e[2]]), ...loraTags(prompt).map(([n, s]) => [n, s])]) {
    const name = displayName(raw)
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase())
      loras.push(name)
      strengths.push(strength)
    }
  }
  if (loras.length) out.push(['lora', loras], ['lora_strength', strengths])
  if (settings.length && !out.some(([k]) => k === 'software')) out.push(['software', 'Stable Diffusion WebUI'])
  return out
}

// graphs store floats like 1.4000000000000004
const rounded = (v) => Math.round(v * 1e6) / 1e6

/** ComfyUI's API-format prompt graph. */
export function parseComfy(graph) {
  const out = []
  const g = analyze(graph)
  if (!g) return out
  if (g.positive) out.push(['prompt', g.positive])
  if (g.negative) out.push(['negative_prompt', g.negative])
  for (const [key, v] of g.params) {
    let value
    if (key === 'seed') value = typeof v === 'string' ? v : JSON.stringify(v)
    else if (typeof v === 'number') value = rounded(v)
    else if (typeof v === 'string') value = num(v) !== null && key !== 'sampler' && key !== 'scheduler' ? num(v) : v
    else continue
    // the Efficient and Easy Use loaders count layers from the end: -2
    if (key === 'clip_skip') value = Math.abs(value)
    // guidance and shift have no field of their own
    if (['seed', 'steps', 'cfg', 'sampler', 'scheduler', 'denoise', 'clip_skip'].includes(key)) out.push([key, value])
  }
  if (g.model) out.push(['model', displayName(g.model)])
  if (g.vae) out.push(['vae', displayName(g.vae)])
  if (g.loras.length) out.push(['lora', g.loras.map(([n]) => displayName(n))], ['lora_strength', g.loras.map(([, s]) => rounded(s))])
  if (out.length) out.push(['software', 'ComfyUI'])
  return out
}

/** The pairs that have a value, with their LoRAs as `[name, strength]` and what made them; nothing where all are missing. */
function pairsOf(pairs, loras, software) {
  const out = pairs.filter(([, v]) => v !== null && v !== undefined && v !== '')
  if (loras.length) out.push(['lora', loras.map(([n]) => displayName(n))], ['lora_strength', loras.map(([, s]) => rounded(s))])
  if (out.length) out.push(['software', software])
  return out
}
const number = (v) => (typeof v === 'number' ? rounded(v) : num(v))
const seedOf = (v) => (v === undefined || v === null ? null : String(v))
/** The VAE's name, `null` where a program names its way of saying the model's own. */
const vaeName = (v) => (!v || ['Automatic', 'None', 'Default (model)'].includes(v) ? null : displayName(v))

/** The settings programs keep as JSON where A1111 puts its text. */
const parseParameters = (v) => (isFooocus(v) ? parseFooocus(v) : parseSwarm(v))

/** SwarmUI's parameters, where a number may be text and a list `a,b`. */
function parseSwarm(v) {
  const p = v?.sui_image_params
  if (!p || typeof p !== 'object') return []
  const list = (x) => (Array.isArray(x) ? x : typeof x === 'string' ? x.split(',') : []).map((y) => String(y).trim()).filter(Boolean)
  const weights = list(p.loraweights)
  const loras = list(p.loras).map((name, i) => [name, num(weights[i]) ?? 1])
  // layers are counted from the end: -2
  const clip = number(p.clipstopatlayer)
  return pairsOf([['prompt', p.prompt], ['negative_prompt', p.negativeprompt], ['steps', number(p.steps)], ['cfg', number(p.cfgscale)], ['seed', seedOf(p.seed)], ['sampler', p.sampler], ['scheduler', p.scheduler], ['denoise', number(p.initimagecreativity)], ['clip_skip', clip && Math.abs(clip)], ['model', p.model && displayName(p.model)], ['vae', vaeName(p.vae)]], loras, 'SwarmUI')
}

/** InvokeAI's metadata. Its scheduler is what others call the sampler, and it counts the CLIP layers left out, one less than others. */
function parseInvoke(v) {
  if (!v || typeof v !== 'object') return []
  // named otherwise before version 4
  const nameOf = (m) => m?.name ?? m?.model_name
  const loras = (Array.isArray(v.loras) ? v.loras : []).map((l) => [nameOf(l.model ?? l.lora), number(l.weight) ?? 1]).filter(([n]) => n)
  return pairsOf([['prompt', v.positive_prompt], ['negative_prompt', v.negative_prompt], ['steps', number(v.steps)], ['cfg', number(v.cfg_scale)], ['seed', seedOf(v.seed)], ['sampler', v.scheduler], ['denoise', number(v.strength)], ['clip_skip', v.clip_skip ? v.clip_skip + 1 : null], ['model', nameOf(v.model) && displayName(nameOf(v.model))], ['vae', nameOf(v.vae) && displayName(nameOf(v.vae))]], loras, 'InvokeAI')
}

const isFooocus = (v) => [v?.version, v?.software].some((x) => typeof x === 'string' && /^(Ruined)?Fooocus/.test(x))

/** Fooocus and its forks RuinedFooocus and Fooocus-MRE, each with its own names for the settings. */
function parseFooocus(v) {
  let loras
  if (v.software === 'RuinedFooocus') {
    // [hash, "0.5 - name"]
    loras = (Array.isArray(v.loras) ? v.loras : []).map((l) => /^(\S+) - (.+)$/s.exec(l?.[1])).filter(Boolean).map(([, weight, name]) => [name, num(weight) ?? 1])
  } else if (v.software) {
    loras = [1, 2, 3, 4, 5].map((n) => [v[`l${n}`], number(v[`w${n}`]) ?? 1])
  } else {
    // [name, weight, hash]
    loras = (Array.isArray(v.loras) ? v.loras : []).map((l) => [l?.[0], number(l?.[1]) ?? 1])
  }
  loras = loras.filter(([n]) => typeof n === 'string' && n && n !== 'None')
  const model = v.base_model ?? v.base_model_name
  const clip = number(v.clip_skip ?? v.base_clip_skip)
  return pairsOf([['prompt', v.prompt ?? v.Prompt], ['negative_prompt', v.negative_prompt ?? v.Negative], ['steps', number(v.steps)], ['cfg', number(v.guidance_scale ?? v.cfg)], ['seed', seedOf(v.seed)], ['sampler', v.sampler ?? v.sampler_name], ['scheduler', v.scheduler], ['denoise', number(v.denoise)], ['clip_skip', clip && Math.abs(clip)], ['model', model && displayName(model)], ['model_hash', v.base_model_hash], ['vae', vaeName(v.vae)]], loras, v.software ?? v.version)
}

function parseNovelai(v, software) {
  const out = []
  if (!v || typeof v !== 'object') return out
  if (v.prompt && typeof v.prompt === 'string') out.push(['prompt', v.prompt])
  if (v.uc && typeof v.uc === 'string') out.push(['negative_prompt', v.uc])
  if (typeof v.steps === 'number') out.push(['steps', v.steps])
  if (typeof v.scale === 'number') out.push(['cfg', v.scale])
  if (typeof v.seed === 'number' || (typeof v.seed === 'string' && /^-?\d+$/.test(v.seed))) out.push(['seed', String(v.seed)])
  if (typeof v.sampler === 'string') out.push(['sampler', v.sampler])
  if (out.length) out.push(['software', software || 'NovelAI'])
  return out
}
