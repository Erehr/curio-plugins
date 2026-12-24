// Civitai's public API for the downloader: requests that wait out its limit, and the details of queued images looked up many at a time.

const TIMEOUT_S = 45
// Civitai takes at most 100 IDs in one lookup and lists at most 200 images a page.
const MAX_IDS = 100
const PAGE = 200
// Curio refuses text answers over 2 MB, and one ComfyUI workflow can weigh as much as fifty plain prompts.
const TARGET_CHARS = 1.2 * 1024 * 1024
const TOO_LARGE = /over 2 MB|2 MB limit/i
const MAX_WAITS = 8
// Details fetched ahead for downloads that were cancelled since are never asked for.
const MOST_KEPT = 400
const LEVELS = 'browsingLevel=31'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function createClient(curio) {
  let blockedUntil = 0
  let perItem = TARGET_CHARS / 50
  let ahead = []
  const details = new Map()
  const versions = new Map()

  /** GETs JSON. `cookiesOf` is the download whose browser cookies go along, and `onWait` is told when Civitai's request limit holds it back. */
  async function getJson(url, { apiKey = '', cookiesOf = null, onWait = null } = {}) {
    const headers = { Accept: 'application/json' }
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`
    let failures = 0
    let waits = 0
    for (;;) {
      if (blockedUntil > Date.now()) onWait?.()
      while (blockedUntil > Date.now()) await sleep(blockedUntil - Date.now())
      let r
      try {
        r = cookiesOf
          ? await curio.download.request({ id: cookiesOf, url, headers, useCookies: true })
          : await curio.net.request({ url, as: 'text', timeout: TIMEOUT_S, headers })
      } catch (e) {
        if (cookiesOf || e?.code === 'bad_request' || e?.code === 'not_allowed' || TOO_LARGE.test(e?.message || '') || ++failures > 2) throw e
        await sleep(1500 * failures)
        continue
      }
      if (r.status === 429 && ++waits <= MAX_WAITS) {
        // Civitai counts requests per fixed minute and says when the next one starts; asking sooner is only refused again.
        const told = Number(r.json?.rateLimit?.retryAfterSeconds)
        const secs = Number.isFinite(told) && told >= 0 ? told + 1 : Math.min(60, 5 * 2 ** waits)
        blockedUntil = Math.max(blockedUntil, Date.now() + secs * 1000)
        continue
      }
      if (r.status >= 500 && ++failures <= 2) {
        await sleep(1500 * failures)
        continue
      }
      if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`Civitai returned HTTP ${r.status}`), { status: r.status })
      if (!r.json) throw new Error('Civitai returned an unexpected response')
      return r
    }
  }

  /** Details of up to 100 images as a Map by ID, without those Civitai doesn't return. */
  async function fetchDetails(origin, ids, options, withMeta = true) {
    let r
    try {
      r = await getJson(`${origin}/api/v1/images?ids=${ids.join(',')}&limit=${MAX_IDS}&withMeta=${withMeta}&withTags=true&${LEVELS}`, options)
    } catch (e) {
      if (!withMeta || !TOO_LARGE.test(e?.message || '')) throw e
      if (ids.length === 1) return fetchDetails(origin, ids, options, false)
      perItem = Math.max(perItem, (TARGET_CHARS * 2) / ids.length)
      const half = Math.ceil(ids.length / 2)
      const first = await fetchDetails(origin, ids.slice(0, half), options)
      return new Map([...first, ...(await fetchDetails(origin, ids.slice(half), options))])
    }
    const found = new Map((Array.isArray(r.json.items) ? r.json.items : []).filter((x) => x?.id && x?.url).map((x) => [Number(x.id), x]))
    if (found.size && withMeta) perItem = (perItem + r.body.length / found.size) / 2
    return found
  }

  /** The queued images closest to `id`, for one lookup to answer their downloads too. */
  function neighbours(id) {
    const at = ahead.indexOf(id)
    if (at < 0) return []
    const near = [...ahead.slice(at + 1), ...ahead.slice(0, at).reverse()].filter((x) => !details.has(x))
    return near.slice(0, Math.max(0, Math.min(MAX_IDS, Math.floor(TARGET_CHARS / perItem)) - 1))
  }

  return {
    getJson,

    /** Names images whose downloads follow soon, in their order. */
    expect(ids) {
      const known = new Set(ahead)
      ahead = [...ahead, ...ids.filter((x) => !known.has(x))]
    },

    /** One image with its author, tags and generation data, or null when Civitai doesn't return it. */
    async image(origin, id, options) {
      if (!details.has(id)) {
        const batch = [id, ...neighbours(id)]
        const found = fetchDetails(origin, batch, options)
        for (const x of batch) details.set(x, found)
        // the others of a failed batch each look themselves up again
        found.catch(() => {
          for (const x of batch) if (details.get(x) === found) details.delete(x)
        })
        for (const old of [...details.keys()].slice(0, Math.max(0, details.size - MOST_KEPT))) details.delete(old)
      }
      ahead = ahead.filter((x) => x !== id)
      const found = await details.get(id)
      details.delete(id)
      return found.get(id) || null
    },

    /** Every image `query` matches, up to `most`, without generation data. */
    async list(origin, query, { most, stopped, onPage, ...options }) {
      const all = new Map()
      const cursors = new Set()
      let cursor = null
      do {
        const { json } = await getJson(`${origin}/api/v1/images?${query}&${LEVELS}&limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, options)
        for (const x of Array.isArray(json.items) ? json.items : []) if (x?.id && x?.url) all.set(Number(x.id), x)
        onPage?.(all.size)
        // a page may be empty with more behind it, so only a missing or repeated cursor ends the list
        const next = json.metadata?.nextCursor
        cursor = next && !cursors.has(next) ? next : null
        cursors.add(next)
      } while (cursor && all.size < most && !stopped())
      return { images: [...all.values()].slice(0, most), more: !!cursor || all.size > most }
    },

    /** Names of model versions as a Map by ID: null for one Civitai no longer has, and none for one that couldn't be asked. */
    async versionNames(origin, ids, options) {
      const names = new Map()
      for (const id of new Set(ids)) {
        if (!versions.has(id)) {
          const name = getJson(`${origin}/api/v1/model-versions/${id}`, options).then(
            ({ json }) => (json.model?.name ? { model: json.model.name, version: json.name || '' } : null),
            (e) => {
              if (e?.status === 404) return null
              versions.delete(id)
              return undefined
            },
          )
          versions.set(id, name)
        }
        const name = await versions.get(id)
        if (name !== undefined) names.set(id, name)
      }
      return names
    },
  }
}
