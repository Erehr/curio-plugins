// Hidden downloader runner for Civitai images, posts, users and models/LoRAs using Curio's scoped download.expand and download.fetch APIs.
import { buildModelPackage, imageNsfwLevel, imageTags, isMatureOrigin, mapImageFields, mediaExtFromUrl, originalMediaUrl, parseCivitaiUrl, previewThumbUrl, selectModelFile, unnamedVersions } from './civitai.js'
import { createClient } from './civitaiClient.js'
import { fromExif, fromTextChunks } from './pictures.js'

const curio = Curio.connect()
const client = createClient(curio)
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

/** How to ask Civitai for `data`'s download: `open` as anyone, `own` with the person's API key and browser cookies. */
function access(data, cfg) {
  const onWait = () => curio.download.progress({ id: data.id, text: "Waiting for Civitai's request limit" }).catch(() => {})
  const apiKey = String(cfg?.apiKey || '').trim()
  return { open: { onWait }, own: apiKey || data.hasCookies ? { onWait, apiKey, cookiesOf: data.hasCookies ? data.id : null } : null }
}

async function apiJson(url, data, cfg) {
  const { open, own } = access(data, cfg)
  return (await client.getJson(url, own || open)).json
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

  const { open, own } = access(data, cfg)
  let item = await client.image(parsed.origin, parsed.id, open)
  // what Civitai keeps from the public it may still show this person
  if (!item && own) item = (await client.list(parsed.origin, `imageId=${parsed.id}&withMeta=true&withTags=true`, { ...own, most: 1, stopped: () => cancelledIds.has(id) })).images[0]
  if (cancelledIds.has(id)) return
  if (!item) throw new Error('Civitai image not found (may require an API key or browser cookies for gated content)')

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

  const apiFields = mapImageFields(item, await client.versionNames(parsed.origin, unnamedVersions(item), open))
  if (cancelledIds.has(id)) return

  const filename = `civitai_${parsed.id}${ext}`

  const res = await curio.download.fetch({
    id,
    url: mediaUrl,
    filename,
    headers: authHeaders(cfg),
    useCookies,
    name: title,
    sourceUrl: `${parsed.origin}/images/${parsed.id}`,
    tags: cfg.saveTags === false ? [] : imageTags(item),
    // set by hand, as the files of images made on Civitai name "ai" as their artist
    fields: item.username ? { artist: item.username } : undefined,
  })
  if (cancelledIds.has(id)) return

  const itemId = res?.ids?.[0]
  if (itemId && Object.keys(apiFields).length) {
    // Let an embedded ComfyUI/A1111 workflow or caller-supplied fields win; fill only indexed fields the item lacks.
    const embedded = new Map()
    // what some files say in place of a sampler
    const known = (v) => v !== 'Undefined'
    if (ext === '.png') {
      const { chunks } = await curio.call('item.pngText', { id: itemId }).catch(() => ({ chunks: {} }))
      for (const [k, v] of fromTextChunks(chunks || {})) if (known(v)) embedded.set(k, v)
    }
    const { tags } = await curio.call('item.exif', { id: itemId }).catch(() => ({ tags: {} }))
    for (const [k, v] of fromExif(tags || {})) if (known(v)) embedded.set(k, v)

    const [defs, existing] = await Promise.all([
      curio.field.list().catch(() => null),
      curio.item.get({ id: itemId }).catch(() => null),
    ])
    const indexedKeys = Array.isArray(defs) ? new Set(defs.filter((f) => f && f.indexed !== false).map((f) => f.key)) : null
    const given = data.place?.fields || {}
    const existingKeys = new Set(Object.keys(existing?.fields || {}).filter((k) => known(existing.fields[k])))
    // the file of an image made on Civitai names only the LoRAs its prompt mentions, not those chosen there
    const ownLoras = embedded.get('lora')?.length || 0
    const moreLoras = !('lora' in given) && !('lora_strength' in given) && (apiFields.lora?.length > ownLoras || (apiFields.software === 'Civitai' && apiFields.lora?.length === ownLoras))

    const fill = {}
    for (const [k, v] of Object.entries(apiFields)) {
      if (indexedKeys && !indexedKeys.has(k)) continue
      if (k === 'lora_strength' && indexedKeys && !indexedKeys.has('lora')) continue
      if (k === 'lora' || k === 'lora_strength') {
        if (moreLoras) fill[k] = v
        continue
      }
      if (embedded.has(k) || existingKeys.has(k)) continue
      if (k === 'software' && v === 'Civitai' && embedded.size > 0) continue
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

// what one download can be expanded into
const POST_MOST = 500
const USER_MOST = 5000

/** Replaces the download of a post or user with one for each of its images and videos. */
async function downloadAll(data, parsed, cfg) {
  const { id } = data
  const ofUser = parsed.kind === 'user'
  const what = ofUser ? 'profile' : 'post'
  await curio.download.progress({ id, ...(ofUser ? { title: `Civitai ${parsed.media} by ${parsed.user}` } : {}), text: ofUser ? 'Fetching profile' : 'Fetching post images' })
  if (cancelledIds.has(id)) return

  const { open, own } = access(data, cfg)
  const query = ofUser ? parsed.query : `postId=${parsed.id}`
  const options = {
    most: ofUser ? USER_MOST : POST_MOST,
    stopped: () => cancelledIds.has(id),
    onPage: (n) => curio.download.progress({ id, text: `${n.toLocaleString()} found` }).catch(() => {}),
  }
  let { images: all, more } = await client.list(parsed.origin, query, { ...options, ...open })
  if (!all.length && own) ({ images: all, more } = await client.list(parsed.origin, query, { ...options, ...own }))
  if (cancelledIds.has(id)) return

  const sfw = !isMatureOrigin(parsed.origin) ? all.filter((x) => imageNsfwLevel(x) <= 2) : all
  const items = sfw.length ? sfw : all
  if (!items.length) throw new Error(ofUser ? `Civitai shows no ${parsed.media} by ${parsed.user} for this address` : 'Civitai post has no downloadable images')

  const left = all.length - items.length
  if (left) {
    const said = left === 1 ? `1 mature image of this ${what} was left out. Use its civitai.red address to download it.` : `${left.toLocaleString()} mature images of this ${what} were left out. Use its civitai.red address to download them.`
    curio.ui.notify({ text: said }).catch(() => {})
  }
  if (ofUser && more) curio.ui.notify({ text: `Only the newest ${USER_MOST.toLocaleString()} ${parsed.media} by ${parsed.user} were added.` }).catch(() => {})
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
  client.expect(items.map((x) => Number(x.id)))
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
    version = await apiJson(`${parsed.origin}/api/v1/model-versions/${parsed.versionId}`, data, cfg)
    if (version?.modelId) {
      model = await apiJson(`${parsed.origin}/api/v1/models/${version.modelId}`, data, cfg).catch(() => null)
    }
  } else {
    model = await apiJson(`${parsed.origin}/api/v1/models/${parsed.modelId}`, data, cfg)
    const versions = Array.isArray(model?.modelVersions) ? model.modelVersions : []
    version = parsed.versionId ? versions.find((v) => Number(v.id) === parsed.versionId) : versions[0]
    // a version the model no longer lists is asked for by itself, never replaced by another
    if (parsed.versionId && !version) version = await apiJson(`${parsed.origin}/api/v1/model-versions/${parsed.versionId}`, data, cfg)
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
    // Civitai names its .com address on every domain, where cookies of civitai.red don't go along
    url: file.downloadUrl.replace('https://civitai.com', parsed.origin),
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
    if (!parsed) throw new Error('Unsupported Civitai address. Of a user, only the profile, Images and Videos pages can be downloaded.')
    if (parsed.kind === 'model' || parsed.kind === 'modelVersion') {
      await downloadModel(data, parsed, cfg)
    } else if (parsed.kind === 'post' || parsed.kind === 'user') {
      await downloadAll(data, parsed, cfg)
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
