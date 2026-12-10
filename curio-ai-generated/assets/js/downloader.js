// Hidden downloader runner for Civitai images, posts and models/LoRAs using Curio's scoped download.request, download.expand and download.fetch APIs.
import { buildModelPackage, imageNsfwLevel, isMatureOrigin, mapImageFields, mediaExtFromUrl, originalMediaUrl, parseCivitaiUrl, previewThumbUrl, selectModelFile } from './civitai.js'
import { fromExif, fromTextChunks } from './pictures.js'

const curio = Curio.connect()
const cancelledIds = new Set()

curio.on('plugin.downloadCancel', ({ data }) => {
  if (data?.id) cancelledIds.add(data.id)
})

function authHeaders(cfg) {
  const key = String(cfg?.apiKey || '').trim()
  const headers = { Accept: 'application/json' }
  if (key) headers.Authorization = `Bearer ${key}`
  return headers
}

async function apiJson(id, url, cfg, useCookies) {
  const res = await curio.download.request({ id, url, headers: authHeaders(cfg), useCookies })
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Civitai returned HTTP ${res.status}`)
  }
  if (res.json != null) return res.json
  try {
    return JSON.parse(res.body)
  } catch {
    throw new Error('Civitai returned an unexpected response')
  }
}

async function fetchGenerationData(id, origin, imageId, cfg, useCookies) {
  const input = encodeURIComponent(JSON.stringify({ json: { id: imageId } }))
  const url = `${origin}/api/trpc/image.getGenerationData?input=${input}`
  try {
    const res = await curio.download.request({ id, url, headers: authHeaders(cfg), useCookies })
    if (res.status >= 200 && res.status < 300) {
      const parsed = res.json ?? JSON.parse(res.body)
      return parsed?.result?.data?.json || null
    }
  } catch {
    /* optional enrichment: /api/v1/images meta still applies */
  }
  return null
}

function formatSizeKB(kb) {
  const n = Number(kb)
  if (!Number.isFinite(n) || n <= 0) return ''
  const bytes = n * 1024
  const K = 1024
  if (bytes >= K * K * K) return `${(bytes / (K * K * K)).toFixed(2)} GiB`
  if (bytes >= K * K) return `${(bytes / (K * K)).toFixed(1)} MiB`
  return `${Math.round(n)} KiB`
}

async function downloadImage(data, parsed, cfg) {
  const { id } = data
  const useCookies = !!data.hasCookies
  await curio.download.progress({ id, text: 'Fetching image metadata' })
  if (cancelledIds.has(id)) return

  const list = await apiJson(id, `${parsed.origin}/api/v1/images?imageId=${parsed.id}&withMeta=true&browsingLevel=31&nsfw=X`, cfg, useCookies)
  const item = Array.isArray(list?.items) ? list.items.find((x) => Number(x.id) === parsed.id) || list.items[0] : null
  if (!item?.url) throw new Error('Civitai image not found (may require an API key or browser cookies for gated content)')

  const thumb = previewThumbUrl(item.url)
  const title = item.username ? `Civitai #${parsed.id} by ${item.username}` : `Civitai #${parsed.id}`
  const mediaUrl = originalMediaUrl(item.url)
  const ext = mediaExtFromUrl(mediaUrl, item.type === 'video' ? '.mp4' : '.png')
  if (data.probe) {
    const infoParts = []
    if (item.width && item.height) infoParts.push(`${item.width}×${item.height}`)
    infoParts.push(ext.replace(/^\./, '').toUpperCase())
    await curio.download.progress({ id, title, thumbnail: thumb, text: infoParts.join(' · ') }).catch(() => {})
    await curio.download.finish({ id, ready: true })
    return
  }

  await curio.download.progress({ id, title, thumbnail: thumb, text: 'Reading generation settings' }).catch(() => {})
  if (cancelledIds.has(id)) return

  const genData = await fetchGenerationData(id, parsed.origin, parsed.id, cfg, useCookies)
  if (cancelledIds.has(id)) return

  const apiFields = mapImageFields(item, genData)
  const filename = `civitai_${parsed.id}${ext}`

  const res = await curio.download.fetch({
    id,
    url: mediaUrl,
    filename,
    headers: authHeaders(cfg),
    useCookies,
    name: title,
    sourceUrl: `${parsed.origin}/images/${parsed.id}`,
  })
  if (cancelledIds.has(id)) return

  const itemId = res?.ids?.[0]
  if (itemId && Object.keys(apiFields).length) {
    // Let an embedded ComfyUI/A1111 workflow or caller-supplied fields win; fill only indexed fields the item lacks.
    const embeddedKeys = new Set()
    if (ext === '.png') {
      const { chunks } = await curio.call('item.pngText', { id: itemId }).catch(() => ({ chunks: {} }))
      for (const [k] of fromTextChunks(chunks || {})) embeddedKeys.add(k)
    }
    const { tags } = await curio.call('item.exif', { id: itemId }).catch(() => ({ tags: {} }))
    for (const [k] of fromExif(tags || {})) embeddedKeys.add(k)

    const [defs, existing] = await Promise.all([
      curio.field.list().catch(() => null),
      curio.item.get({ id: itemId }).catch(() => null),
    ])
    const indexedKeys = Array.isArray(defs) ? new Set(defs.filter((f) => f && f.indexed !== false).map((f) => f.key)) : null
    const existingKeys = new Set(Object.keys(existing?.fields || {}))

    const fill = {}
    for (const [k, v] of Object.entries(apiFields)) {
      if (indexedKeys && !indexedKeys.has(k)) continue
      if (k === 'lora_strength' && indexedKeys && !indexedKeys.has('lora')) continue
      if (embeddedKeys.has(k) || existingKeys.has(k)) continue
      if (k === 'lora_strength' && (embeddedKeys.has('lora') || existingKeys.has('lora'))) continue
      if (k === 'software' && v === 'Civitai' && embeddedKeys.size > 0) continue
      fill[k] = v
    }
    if (Object.keys(fill).length) {
      const ok = await curio.item.update({ id: itemId, fields: fill }).then(() => true, () => false)
      // If one field fails (e.g. switched off or validation), still keep the rest.
      if (!ok) {
        for (const [k, v] of Object.entries(fill)) {
          await curio.item.update({ id: itemId, fields: { [k]: v } }).catch(() => {})
        }
      }
    }
  }
  await curio.download.finish({ id })
}

// what one download can be expanded into, and the pages of 100 that make it
const POST_MOST = 500

async function postImages(id, parsed, cfg, useCookies) {
  const all = new Map()
  let cursor = null
  do {
    const url = `${parsed.origin}/api/v1/images?postId=${parsed.id}&browsingLevel=31&nsfw=X&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    const list = await apiJson(id, url, cfg, useCookies)
    const before = all.size
    for (const x of Array.isArray(list?.items) ? list.items : []) if (x?.id && x?.url) all.set(x.id, x)
    cursor = all.size > before ? list?.metadata?.nextCursor ?? null : null
  } while (cursor && all.size < POST_MOST && !cancelledIds.has(id))
  return [...all.values()].slice(0, POST_MOST)
}

async function downloadPost(data, parsed, cfg) {
  const { id } = data
  const useCookies = !!data.hasCookies
  await curio.download.progress({ id, text: 'Fetching post images' })
  if (cancelledIds.has(id)) return

  const all = await postImages(id, parsed, cfg, useCookies)
  if (cancelledIds.has(id)) return
  const sfw = !isMatureOrigin(parsed.origin) ? all.filter((x) => imageNsfwLevel(x) <= 2) : all
  const items = sfw.length ? sfw : all
  if (!items.length) throw new Error('Civitai post has no downloadable images')

  const left = all.length - items.length
  if (left) {
    const said = left === 1 ? '1 mature image of this post was left out. Use its civitai.red address to download it.' : `${left} mature images of this post were left out. Use its civitai.red address to download them.`
    curio.ui.notify({ text: said }).catch(() => {})
  }
  if (items.length === 1) {
    return downloadImage(data, { kind: 'image', origin: parsed.origin, host: parsed.host, id: Number(items[0].id) }, cfg)
  }

  const entries = items.map((item) => {
    const dims = item.width && item.height ? `${item.width}×${item.height}` : undefined
    return {
      url: `${parsed.origin}/images/${item.id}`,
      title: item.username ? `Civitai #${item.id} by ${item.username}` : `Civitai #${item.id}`,
      thumbnail: previewThumbUrl(item.url),
      statusText: dims,
    }
  })
  await curio.download.expand({ id, entries, ready: !!data.probe })
}

async function downloadModel(data, parsed, cfg) {
  const { id } = data
  const useCookies = !!data.hasCookies
  await curio.download.progress({ id, text: 'Fetching model metadata' })
  if (cancelledIds.has(id)) return

  let model = null
  let version = null
  if (parsed.kind === 'modelVersion') {
    version = await apiJson(id, `${parsed.origin}/api/v1/model-versions/${parsed.versionId}`, cfg, useCookies)
    if (version?.modelId) {
      model = await apiJson(id, `${parsed.origin}/api/v1/models/${version.modelId}`, cfg, useCookies).catch(() => null)
    }
  } else {
    model = await apiJson(id, `${parsed.origin}/api/v1/models/${parsed.modelId}`, cfg, useCookies)
    const versions = Array.isArray(model?.modelVersions) ? model.modelVersions : []
    version = parsed.versionId ? versions.find((v) => Number(v.id) === parsed.versionId) || versions[0] : versions[0]
  }
  if (!version) throw new Error('Civitai model version not found')

  const file = selectModelFile(version.files, cfg)
  if (!file?.downloadUrl) throw new Error('No downloadable model file found for this version')

  const pkg = buildModelPackage(model, version, file, parsed.origin)
  const fileBytes = file.sizeKB ? Math.round(file.sizeKB * 1024) : null
  if (data.probe) {
    const infoParts = [pkg.fields.model_type, pkg.fields.base_model, formatSizeKB(file.sizeKB)].filter(Boolean)
    const prog = { id, title: pkg.title, thumbnail: pkg.previewThumb, text: infoParts.join(' · ') || pkg.fileName }
    if (fileBytes) prog.total = fileBytes
    await curio.download.progress(prog).catch(() => {})
    await curio.download.finish({ id, ready: true })
    return
  }
  await curio.download.progress({ id, title: pkg.title, thumbnail: pkg.previewThumb, text: `Downloading ${pkg.fileName}` }).catch(() => {})
  if (cancelledIds.has(id)) return

  const companions = []
  if (cfg.savePreview !== false && pkg.previewUrl) {
    companions.push({ role: 'preview', suffix: `.preview${pkg.previewExt}`, cover: true, url: pkg.previewUrl })
  }
  if (cfg.saveMetadata !== false) {
    companions.push({ role: 'metadata', suffix: '.metadata.json', cover: false, text: JSON.stringify(pkg.metadataJson, null, 2) })
  }

  await curio.download.fetch({
    id,
    url: file.downloadUrl,
    filename: pkg.fileName,
    headers: authHeaders(cfg),
    useCookies,
    name: pkg.title,
    sourceUrl: pkg.sourceUrl || data.url,
    annotation: pkg.annotation || undefined,
    fields: pkg.fields,
    companions,
  })
  if (cancelledIds.has(id)) return
  await curio.download.finish({ id })
}

curio.on('plugin.download', async ({ data }) => {
  const { id, url } = data || {}
  if (!id || !url) return
  cancelledIds.delete(id)
  try {
    const settings = (await curio.plugin.settings.get().catch(() => ({}))) || {}
    const cfg = settings.civitai || {}
    const parsed = parseCivitaiUrl(url)
    if (!parsed) throw new Error('Unsupported Civitai address')
    if (parsed.kind === 'model' || parsed.kind === 'modelVersion') {
      await downloadModel(data, parsed, cfg)
    } else if (parsed.kind === 'post') {
      await downloadPost(data, parsed, cfg)
    } else {
      await downloadImage(data, parsed, cfg)
    }
  } catch (e) {
    if (!cancelledIds.has(id)) {
      await curio.download.finish({ id, error: e?.message || String(e) }).catch(() => {})
    }
  } finally {
    cancelledIds.delete(id)
  }
})
