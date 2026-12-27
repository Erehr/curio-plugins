// Web requests through Curio's net.request, which reads sites that send no CORS headers; Goodreads' are spaced a little so a large batch doesn't arrive as one burst.
export const curio = Curio.connect()

// Curio lets a plugin have six open at once
const MAX_OPEN = 6
const GAP_MS = { 'www.goodreads.com': 120 }
const DEFAULT_GAP_MS = 0
const ACCEPT_LANGUAGE = { 'Accept-Language': 'en-US,en;q=0.9' }
// seconds: a site now and then never answers a request, and asking again soon beats waiting out Curio's minute
const TIMEOUT = { text: 20, bytes: 30 }
const RETRY = /timed out|connection failed/i

let open = 0
const waiting = []
const lastStart = new Map()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Set while a run is being stopped: requests not yet started give up. */
export const run = { stopped: false }

async function take(host) {
  while (open >= MAX_OPEN) await new Promise((r) => waiting.push(r))
  open++
  const gap = GAP_MS[host] ?? DEFAULT_GAP_MS
  for (;;) {
    if (!gap) break
    const wait = (lastStart.get(host) || 0) + gap - Date.now()
    if (wait <= 0) break
    await sleep(wait)
  }
  lastStart.set(host, Date.now())
}

function give() {
  open--
  waiting.shift()?.()
}

async function request(url, as, headers) {
  const host = new URL(url).host
  for (let attempt = 0; ; attempt++) {
    if (run.stopped) throw new Error('Stopped')
    await take(host)
    try {
      if (run.stopped) throw new Error('Stopped')
      return await curio.net.request({ url, as, timeout: TIMEOUT[as], headers: { ...ACCEPT_LANGUAGE, ...headers } })
    } catch (e) {
      if (attempt || run.stopped || !RETRY.test(e?.message || '')) throw e
    } finally {
      give()
    }
  }
}

// what Curio refuses (a parameter it doesn't know, a permission or host not granted) is no passing trouble of the site's: it is told, not taken for "not found"
const refused = (e) => e?.code === 'bad_request' || e?.code === 'not_allowed'

/** `{ status, body, json }`, or null when the site can't be reached; statuses other than 2xx come back. */
export async function getText(url, headers) {
  try {
    return await request(url, 'text', headers)
  } catch (e) {
    if (run.stopped || refused(e)) throw e
    return null
  }
}

/** The error for a site that gave nothing to go on, which isn't the same as not knowing the book. */
export const noAnswer = (r) => new Error(!r ? 'the site can\'t be reached' : r.status === 200 ? 'the answer can\'t be read' : `the site answered ${r.status}`)

export async function getJson(url) {
  const r = await getText(url)
  if (r?.status !== 200) throw noAnswer(r)
  return r.json
}

/** The answer's bytes as a Blob, or null when it isn't there. */
export async function getBytes(url) {
  try {
    const b = await request(url, 'bytes')
    return b instanceof Blob ? b : null
  } catch (e) {
    if (run.stopped || refused(e)) throw e
    return null
  }
}

export const nap = sleep
