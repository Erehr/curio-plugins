// Civitai URL parsing, image generation metadata mapping into curio.ai-generated fields, model file selection and ComfyUI-Lora-Manager metadata generation.

const TYPES = {
  lora: 'LoRA',
  locon: 'LoCon',
  lycoris: 'LoCon',
  dora: 'DoRA',
  checkpoint: 'Checkpoint',
  textualinversion: 'Embedding',
  embedding: 'Embedding',
  vae: 'VAE',
  controlnet: 'ControlNet',
  upscaler: 'Upscaler',
  hypernetwork: 'Hypernetwork',
  poses: 'Poses',
  wildcards: 'Wildcards',
}

const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const finite = (v) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v.trim()))) return Number(v.trim())
  return null
}
const intVal = (v) => {
  const n = finite(v)
  return n != null ? Math.round(n) : null
}

const unescapeHtml = (s) => s.replaceAll('&nbsp;', ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&apos;', "'").replaceAll('&amp;', '&')

export function plainText(html) {
  if (typeof html !== 'string' || !html.trim()) return null
  let out = ''
  let inTag = false
  for (const c of unescapeHtml(html)) {
    if (c === '<') {
      inTag = true
      out += ' '
    } else if (c === '>' && inTag) inTag = false
    else if (!inTag) out += c
  }
  const clean = unescapeHtml(out).split(/\s+/).filter(Boolean).join(' ')
  return clean || null
}

export function typeName(t) {
  const s = text(t)
  return s ? TYPES[s.toLowerCase()] || s : null
}

/** Parses a Civitai image, post, user, model or direct model-version download URL. A user's address may name the `images` or `videos` page and carry its period and base model filters. */
export function parseCivitaiUrl(raw) {
  try {
    const u = new URL(raw)
    const host = u.hostname.toLowerCase()
    const origin = u.origin
    const mImg = u.pathname.match(/^\/images\/(\d+)/i)
    if (mImg) return { kind: 'image', origin, host, id: Number(mImg[1]) }
    const mPost = u.pathname.match(/^\/posts\/(\d+)/i)
    if (mPost) return { kind: 'post', origin, host, id: Number(mPost[1]) }
    const mUser = u.pathname.match(/^\/user\/([^/]+)(?:\/(images|videos))?\/?$/i)
    if (mUser) {
      const query = new URLSearchParams({ username: decodeURIComponent(mUser[1]), sort: 'Newest' })
      if (mUser[2]) query.set('type', mUser[2].toLowerCase() === 'videos' ? 'video' : 'image')
      for (const k of ['period', 'baseModels']) if (u.searchParams.has(k)) query.set(k, u.searchParams.getAll(k).join(','))
      return { kind: 'user', origin, host, user: decodeURIComponent(mUser[1]), media: mUser[2]?.toLowerCase() || 'images and videos', query: String(query) }
    }
    const mModel = u.pathname.match(/^\/models\/(\d+)/i)
    if (mModel) {
      const vid = u.searchParams.get('modelVersionId')
      return { kind: 'model', origin, host, modelId: Number(mModel[1]), versionId: vid && /^\d+$/.test(vid) ? Number(vid) : null }
    }
    const mDl = u.pathname.match(/^\/api\/download\/models\/(\d+)/i)
    if (mDl) return { kind: 'modelVersion', origin, host, versionId: Number(mDl[1]) }
    return null
  } catch {
    return null
  }
}

/** Requests the full-resolution image/video from Civitai's image CDN when given a resized variant URL. */
export function originalMediaUrl(url) {
  if (typeof url !== 'string' || !url) return ''
  if (/\/width=\d+[^/]*/i.test(url)) return url.replace(/\/width=\d+[^/]*/i, '/original=true')
  return url
}

/** Requests a small preview variant from Civitai's image CDN for the Downloads window thumbnail. */
export function previewThumbUrl(url) {
  if (typeof url !== 'string' || !url) return undefined
  if (/\/original=true[^/]*/i.test(url)) return url.replace(/\/original=true[^/]*/i, '/width=320')
  if (/\/width=\d+[^/]*/i.test(url)) return url.replace(/\/width=\d+[^/]*/i, '/width=320')
  return url
}

export function mediaExtFromUrl(url, fallback = '.png') {
  try {
    const seg = new URL(url).pathname.split('/').pop() || ''
    const m = seg.match(/(\.[a-z0-9]{2,5})$/i)
    if (m) return m[1].toLowerCase()
  } catch {
    /* ignore */
  }
  return fallback
}

function parsePromptLoras(prompt) {
  const out = []
  if (typeof prompt !== 'string') return out
  const re = /<lora:([^:>]+):([+-]?\d*\.?\d+)/gi
  let m
  while ((m = re.exec(prompt))) {
    const name = m[1].trim()
    const w = Number(m[2])
    if (name && Number.isFinite(w)) out.push({ name, strength: w })
  }
  return out
}

const KINDS = { checkpoint: 'model', model: 'model', diffusionmodel: 'model', unet: 'model', vae: 'vae', lora: 'lora', locon: 'lora', dora: 'lora', lycoris: 'lora' }

const nameOf = (r) => text(r.modelName) || text(r.name)

/** An image's generation data, which Civitai nests one level deeper on some lookups. */
function metaOf(item) {
  const m = item?.meta
  if (!m || typeof m !== 'object') return {}
  if ('meta' in m) return m.meta && typeof m.meta === 'object' ? m.meta : {}
  return m
}

/** The models, VAEs and LoRAs an image was made with. `resources` and `civitaiResources` can hold the same ones under different names, so each kind comes from one list: Civitai's, unless it is the shorter. `resources` is often only what the prompt mentions. */
function resourcesOf(meta) {
  const out = { model: [], vae: [], lora: [] }
  for (const list of [meta.resources, meta.civitaiResources]) {
    if (!Array.isArray(list)) continue
    const own = { model: [], vae: [], lora: [] }
    for (const r of list) {
      const kind = r && typeof r === 'object' ? KINDS[String(r.modelType || r.type || '').toLowerCase()] : null
      if (kind && (nameOf(r) || r.modelVersionId)) own[kind].push(r)
    }
    for (const kind of Object.keys(out)) if (own[kind].length >= out[kind].length) out[kind] = own[kind]
  }
  if (text(meta.Model ?? meta.model)) out.model = out.model.filter(nameOf)
  if (text(meta.vae ?? meta.VAE)) out.vae = out.vae.filter(nameOf)
  return out
}

/** Model versions an image names by ID alone, as those made on Civitai do. */
export function unnamedVersions(item) {
  return Object.values(resourcesOf(metaOf(item))).flat().filter((r) => !nameOf(r)).map((r) => Number(r.modelVersionId))
}

/** Tags for an image: Civitai's own, its base model and `civitai`. */
export function imageTags(item) {
  const tags = (Array.isArray(item?.tags) ? item.tags : []).map((t) => text(t?.name))
  return [...new Set([...tags, text(item?.baseModel), 'civitai'].filter(Boolean))]
}

/** Maps an image from Civitai's API to this plugin's fields. `names` holds the model versions looked up for it, by ID. */
export function mapImageFields(item, names = new Map()) {
  const meta = metaOf(item)
  const fields = {}

  const prompt = text(meta.prompt ?? meta.Prompt)
  if (prompt) fields.prompt = prompt
  const neg = text(meta.negativePrompt ?? meta['Negative prompt'] ?? meta.negative_prompt)
  if (neg) fields.negative_prompt = neg

  const steps = intVal(meta.steps ?? meta.Steps)
  if (steps != null && steps > 0) fields.steps = steps
  const cfg = finite(meta.cfgScale ?? meta['CFG scale'] ?? meta.cfg)
  if (cfg != null) fields.cfg = cfg
  const sampler = text(meta.sampler ?? meta.Sampler)
  if (sampler) fields.sampler = sampler
  const scheduler = text(meta['Schedule type'] ?? meta.scheduler ?? meta.scheduleType)
  if (scheduler) fields.scheduler = scheduler
  if (meta.seed != null && String(meta.seed).trim() !== '') fields.seed = String(meta.seed).trim()
  else if (meta.Seed != null && String(meta.Seed).trim() !== '') fields.seed = String(meta.Seed).trim()
  const denoise = finite(meta.denoise ?? meta['Denoising strength'] ?? meta.denoisingStrength)
  if (denoise != null) fields.denoise = denoise
  const clipSkip = intVal(meta.clipSkip ?? meta['Clip skip'])
  if (clipSkip != null && clipSkip > 0) fields.clip_skip = clipSkip

  let modelName = text(meta.Model ?? meta.model)
  let modelHash = text(meta['Model hash'] ?? meta.modelHash ?? meta.hashes?.model)
  let vaeName = text(meta.vae ?? meta.VAE)
  const used = resourcesOf(meta)
  // a kind with a name that couldn't be looked up is left out whole, as half a list would pass for all of it
  const named = (kind) => {
    if (used[kind].some((r) => !nameOf(r) && !names.has(Number(r.modelVersionId)))) return []
    return used[kind].map((r) => {
      const v = nameOf(r) ? { model: nameOf(r), version: text(r.modelName) ? text(r.modelVersionName) : null } : names.get(Number(r.modelVersionId))
      return v ? { ...r, model: v.model, version: v.version } : null
    }).filter(Boolean)
  }

  const [checkpoint] = named('model')
  if (checkpoint && !modelName) modelName = checkpoint.version && checkpoint.version !== checkpoint.model ? `${checkpoint.model} (${checkpoint.version})` : checkpoint.model
  if (checkpoint && !modelHash) modelHash = text(checkpoint.hash)
  if (!vaeName) vaeName = named('vae')[0]?.model || null

  const loras = []
  const seenLora = new Set()
  const addLora = (name, strength) => {
    if (seenLora.has(name.toLowerCase())) return
    seenLora.add(name.toLowerCase())
    loras.push({ name, strength })
  }
  for (const r of named('lora')) addLora(r.model, finite(r.strength ?? r.weight) ?? 1)
  if (!used.lora.length && prompt) for (const l of parsePromptLoras(prompt)) addLora(l.name, l.strength)

  if (modelName) fields.model = modelName
  if (modelHash) fields.model_hash = modelHash
  if (vaeName) fields.vae = vaeName
  if (loras.length) {
    fields.lora = loras.map((l) => l.name)
    fields.lora_strength = loras.map((l) => l.strength)
  }

  // Fill `software` whenever generation parameters exist so Curio's "AI-generated" filter matches on-site images too.
  const explicitSw = text(meta.software ?? meta.Software ?? meta.Version)
  if (explicitSw) fields.software = explicitSw
  else if (meta.comfy) fields.software = 'ComfyUI'
  else if (Object.keys(fields).length > 0) fields.software = 'Civitai'

  return fields
}

const NSFW_NAMES = { none: 1, soft: 2, mature: 4, x: 8, xxx: 16 }

/** Normalizes a Civitai image's NSFW level into the standard bitmask scale (1=PG, 2=PG-13, 4=R, 8=X, 16=XXX, 32=Blocked). */
export function imageNsfwLevel(img) {
  if (!img || typeof img !== 'object') return 1
  for (const level of [img.nsfwLevel, img.browsingLevel]) if (typeof level === 'number' && Number.isFinite(level) && level > 0) return level
  if (typeof img.nsfw === 'string') return NSFW_NAMES[img.nsfw.trim().toLowerCase()] ?? 1
  if (img.nsfw === true) return 8
  return 1
}

/** True when the URL came from Civitai's mature `.red` domain rather than the SFW `.com`/`.green` front door. */
export function isMatureOrigin(originOrHost) {
  const s = String(originOrHost || '').toLowerCase()
  return s.includes('civitai.red')
}

const isVideoPreview = (i) => i?.type === 'video' || /\.(mp4|webm|mov)(?:[?#]|$)/i.test(String(i?.url || ''))

/** Picks the preview image matching the pasted domain's browsing level (`.com`/`.green` prefer PG/PG-13 <= 2; `.red` allows mature up to 16). */
export function pickPreviewImage(images, origin) {
  const list = Array.isArray(images) ? images.filter((i) => i?.url) : []
  if (!list.length) return null
  const nonBlocked = list.filter((i) => imageNsfwLevel(i) < 32)
  const pool = nonBlocked.length ? nonBlocked : list
  const maxLevel = isMatureOrigin(origin) ? 16 : 2
  const allowed = pool.filter((i) => imageNsfwLevel(i) <= maxLevel)
  if (allowed.length) {
    return allowed.find((i) => !isVideoPreview(i)) || allowed[0]
  }
  // If every image exceeds the SFW threshold, pick the mildest available preview rather than showing nothing.
  const byMildest = [...pool].sort((a, b) => imageNsfwLevel(a) - imageNsfwLevel(b))
  const mildestLevel = imageNsfwLevel(byMildest[0])
  const mildest = byMildest.filter((i) => imageNsfwLevel(i) === mildestLevel)
  return mildest.find((i) => !isVideoPreview(i)) || mildest[0]
}

const PRECISION_PATTERNS = {
  fp32: /(^|[^a-z0-9])fp32($|[^a-z0-9])/i,
  bf32: /(^|[^a-z0-9])bf32($|[^a-z0-9])/i,
  fp16: /(^|[^a-z0-9])fp16($|[^a-z0-9])/i,
  bf16: /(^|[^a-z0-9])bf16($|[^a-z0-9])/i,
  fp8: /(^|[^a-z0-9])fp8(?:_?e[45]m[23](?:fn)?)?($|[^a-z0-9])/i,
  int8: /(^|[^a-z0-9])(int8|q8(?:_[0-9a-z]+)?)($|[^a-z0-9])/i,
  nf4: /(^|[^a-z0-9])nf4($|[^a-z0-9])/i,
  int4: /(^|[^a-z0-9])(int4|q4(?:_[0-9a-z]+)?)($|[^a-z0-9])/i,
}

function matchesPrecision(fpMeta, fileName, preferFp) {
  if (!preferFp) return 0
  if (fpMeta === preferFp || (preferFp === 'fp8' && fpMeta.startsWith('fp8'))) return 38
  const pat = PRECISION_PATTERNS[preferFp]
  if (pat && (pat.test(fpMeta) || pat.test(fileName))) return 32
  return 0
}

/** Chooses the best downloadable model file according to user format/precision preferences. */
export function selectModelFile(files, cfg = {}) {
  const list = Array.isArray(files) ? files.filter((f) => f && f.downloadUrl) : []
  if (!list.length) return null
  const preferFormat = String(cfg.modelFormat || 'SafeTensor').toLowerCase()
  const rawFp = String(cfg.modelPrecision || '').toLowerCase()
  const preferFp = rawFp === 'any' ? '' : rawFp
  const score = (f) => {
    let s = 0
    const type = String(f.type || '').toLowerCase()
    const fmt = String(f.metadata?.format || '').toLowerCase()
    const fp = String(f.metadata?.fp || '').toLowerCase()
    const name = String(f.name || '').toLowerCase()
    if (type === 'model' || type === 'pruned model') s += 40
    if (f.primary) s += 20
    if (preferFormat === 'safetensor') {
      if (fmt === 'safetensor' || name.endsWith('.safetensors') || name.endsWith('.sft')) s += 30
    } else if (preferFormat === 'gguf') {
      if (fmt === 'gguf' || name.endsWith('.gguf')) s += 45
    } else if (preferFormat === 'pickletensor') {
      if (fmt === 'pickletensor' || name.endsWith('.ckpt') || name.endsWith('.pt') || name.endsWith('.pth')) s += 45
    }
    s += matchesPrecision(fp, name, preferFp)
    if (name.endsWith('.zip') || name.endsWith('.yaml')) s -= 50
    return s
  }
  return [...list].sort((a, b) => score(b) - score(a))[0]
}

/** Builds ComfyUI-Lora-Manager-compatible `.metadata.json` plus immediate Curio model fields. */
export function buildModelPackage(model, version, file, origin) {
  const fileName = String(file.name || `${model?.name || version?.name || 'model'}.safetensors`)
  const stem = fileName.includes('.') ? fileName.slice(0, fileName.lastIndexOf('.')) : fileName
  const modelId = model?.id ?? version?.modelId
  const versionId = version?.id
  const sourceUrl = modelId && versionId ? `${origin}/models/${modelId}?modelVersionId=${versionId}` : modelId ? `${origin}/models/${modelId}` : null

  const previewItem = pickPreviewImage(version?.images, origin)
  const previewUrl = previewItem ? originalMediaUrl(previewItem.url) : null
  const previewThumb = previewItem ? previewThumbUrl(previewItem.url) : undefined
  const previewExt = previewUrl ? mediaExtFromUrl(previewUrl, previewItem?.type === 'video' ? '.mp4' : '.webp') : '.webp'

  const trainedWords = Array.isArray(version?.trainedWords) ? version.trainedWords.map(text).filter(Boolean) : []
  const mType = typeName(model?.type)
  const baseModel = text(version?.baseModel)
  const versionName = text(version?.name)
  const creator = text(model?.creator?.username)
  const title = model?.name ? (versionName && versionName !== model.name ? `${model.name} (${versionName})` : model.name) : versionName || stem

  const fields = {}
  if (mType) fields.model_type = mType
  if (baseModel) fields.base_model = baseModel
  if (versionName) fields.model_version = versionName
  if (creator) fields.creator = creator
  if (trainedWords.length) fields.trigger_words = trainedWords

  const sha256 = String(file.hashes?.SHA256 || '').toLowerCase()
  const metadataJson = {
    file_name: stem,
    model_name: model?.name || versionName || stem,
    file_path: fileName,
    size: file.sizeKB ? Math.round(file.sizeKB * 1024) : 0,
    sha256,
    base_model: baseModel || '',
    sub_type: model?.type || '',
    modelDescription: model?.description || '',
    preview_url: previewUrl || '',
    preview_nsfw_level: previewItem?.nsfwLevel ?? 0,
    notes: '',
    from_civitai: true,
    civitai: {
      ...version,
      model: { name: model?.name || '', type: model?.type || '', nsfw: !!model?.nsfw, poi: !!model?.poi },
      ...(model?.creator ? { creator: model.creator } : {}),
    },
  }

  const annotation = plainText(version?.description) || plainText(model?.description)
  const tags = Array.isArray(model?.tags) ? model.tags.map(text).filter(Boolean).slice(0, 20) : []

  return { fileName, stem, title, sourceUrl, previewUrl, previewThumb, previewExt, fields, metadataJson, annotation, tags }
}
