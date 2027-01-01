// Hidden downloader runner for yt-dlp and gallery-dl using Curio's process.run and download.* APIs.
import { ready, t } from './text.js'

const curio = Curio.connect()
const active = new Map()
const waiters = new Map()
const LOG_LIMIT = 8192
// a day, the longest Curio lets a program run: a large download at a limited speed takes hours
const RUN_SECONDS = 86400
// the tools' own Windows builds write to a pipe in the system's code page, whatever Python's variables say
const YTDLP_TEXT = ['--no-color', '--encoding', 'utf-8']
const GALLERY_TEXT = ['-o', 'output.stdout.encoding=utf-8', '-o', 'output.stderr.encoding=utf-8']
const CHROMIUM_BROWSERS = new Set(['chrome', 'edge', 'vivaldi', 'brave', 'opera'])
// other names of these sites, which one of the tools or both don't know
const OTHER_NAMES = { 'instagr.am': 'www.instagram.com', 'vxtwitter.com': 'x.com', 'fxtwitter.com': 'x.com', 'fixupx.com': 'x.com', 'fixvx.com': 'x.com' }
const AUDIO_CODECS = { opus: '[acodec^=opus]', aac: "[acodec~='^(mp4a|aac)']" }
const MIXED_VIDEO_HOSTS = /(?:^|\.)(?:reddit\.com|redd\.it|twitter\.com|x\.com|instagram\.com|bsky\.app|tumblr\.com)$/i

curio.on('job.output', ({ data }) => {
  waiters.get(data?.job)?.onOutput?.(data)
})

curio.on('job.finished', ({ data }) => {
  waiters.get(data?.id)?.onFinished?.(data)
})

curio.on('plugin.downloadCancel', ({ data }) => {
  const entry = active.get(data?.id)
  if (!entry) return
  entry.cancelled = true
  if (entry.job) curio.job.cancel({ job: entry.job }).catch(() => {})
})

const ANSI_RE = new RegExp('\\x1b\\[[0-9;?]*[ -/]*[@-~]', 'g')
function stripAnsi(s) {
  return String(s || '').replace(ANSI_RE, '')
}

function appendLog(buf, line) {
  const clean = stripAnsi(line)
  const next = buf ? `${buf}\n${clean}` : clean
  return next.length > LOG_LIMIT ? next.slice(next.length - LOG_LIMIT) : next
}

function parseExtraArgs(raw) {
  const out = []
  const s = String(raw || '').trim()
  if (!s) return out
  let cur = null
  let quote = null
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quote) {
      if (ch === quote) quote = null
      else if (ch === '\\' && quote === '"' && s[i + 1] === '"') cur += s[++i]
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      cur ??= ''
    } else if (/\s/.test(ch)) {
      if (cur !== null) out.push(cur)
      cur = null
    } else {
      cur = (cur ?? '') + ch
    }
  }
  if (cur !== null) out.push(cur)
  return out
}

function resolvePath(folder, raw) {
  const cleaned = String(raw || '').trim().replace(/^"(.*)"$/, '$1')
  if (!cleaned) return ''
  if (/^(?:[a-zA-Z]:[\\/]|\\\\|\/)/.test(cleaned)) return cleaned
  const sep = folder.includes('\\') ? '\\' : '/'
  const rel = cleaned.replace(/^\.[\\/]/, '').replace(/[\\/]+/g, sep)
  return `${folder.replace(/[\\/]+$/, '')}${sep}${rel}`
}

function waitForJob(job, onLine) {
  return new Promise((resolve) => {
    let settled = false
    const done = (info) => {
      if (settled) return
      settled = true
      waiters.delete(job)
      resolve(info)
    }
    waiters.set(job, {
      onOutput: (out) => {
        for (const line of out.lines || []) onLine(out.pipe, line)
      },
      onFinished: done,
    })
    curio.job.get({ job }).then((info) => {
      if (info && info.state !== 'running') done(info)
    }).catch(() => {})
  })
}

async function findTool(name) {
  const list = await curio.tool.list().catch(() => [])
  return (list || []).find((t) => t.name === name && t.found && t.path) ?? null
}

const findToolPath = async (name) => (await findTool(name))?.path ?? null

/** What every run of yt-dlp starts with. The plugin's own copy comes with QuickJS, which yt-dlp uses for YouTube only when told to. */
async function ytDlpArgs() {
  return (await findTool('yt-dlp'))?.own ? [...YTDLP_TEXT, '--js-runtimes', 'quickjs'] : YTDLP_TEXT
}

function hostOf(raw) {
  try {
    return new URL(raw).hostname.toLowerCase()
  } catch {
    return ''
  }
}

function isRedditPost(raw) {
  try {
    const u = new URL(raw)
    return u.hostname === 'redd.it' || (/(?:^|\.)reddit\.com$/i.test(u.hostname) && /\/(?:comments|s)\//i.test(u.pathname))
  } catch {
    return false
  }
}

function parseNumber(s) {
  if (s == null || s === '') return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : null
}

function cookieBrowserOf(cfg) {
  const v = String(cfg?.cookiesBrowser || '').trim()
  return !v || v === 'extension' ? '' : v
}

/** yt-dlp's settings when it stands in for gallery-dl, with the cookies chosen for galleries. */
function galleryYtDlp(settings) {
  return { ...settings?.ytdlp, cookiesBrowser: settings?.gallerydl?.cookiesBrowser }
}

function rateLimitOf(cfg) {
  const v = String(cfg?.limitRate || '').trim()
  return !v || v === 'unlimited' ? '' : v
}

function browserLabel(b) {
  const map = { chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox', brave: 'Brave', vivaldi: 'Vivaldi', opera: 'Opera', safari: 'Safari' }
  return map[b] || b
}

/** Turns common Windows Chromium cookie-lock and Reddit auth failures into clear, actionable error messages. */
function describeError(rawError, log, cookiesBrowser, useExtCookies) {
  const cleanError = stripAnsi(rawError).trim()
  const combined = `${cleanError}\n${log || ''}`
  if (/Windows/.test(navigator.userAgent) && CHROMIUM_BROWSERS.has(cookiesBrowser) && /Permission denied|Could not copy|App-Bound|DPAPI|failed to decrypt/i.test(combined)) {
    return t('downloader.error.browserCookies', { browser: browserLabel(cookiesBrowser) })
  }
  if (/\[Reddit\].*Account authentication is required/i.test(combined)) {
    if (useExtCookies) return t('downloader.error.redditCookies')
    return t('downloader.error.redditLogin')
  }
  if (/unrecognized arguments: .*--Print/.test(combined)) return t('downloader.error.oldGalleryDl')
  return cleanError || t('downloader.error.failed')
}

/** Subtitle files as companions of their video: plain English under the video's own name, where Curio's player looks, the others with their language. */
function subtitleCompanions(folder, subs) {
  const files = (Array.isArray(subs) ? subs : []).filter((s) => typeof s === 'string').map((s) => ({ path: resolvePath(folder, s), m: s.match(/\.([\w-]+)\.(vtt|srt)$/i) })).filter((f) => f.path && f.m)
  const first = files.find((f) => f.m[1].toLowerCase() === 'en') || files[0]
  return files.map((f) => ({ path: f.path, role: 'subtitles', suffix: f === first ? `.${f.m[2].toLowerCase()}` : `.${f.m[1]}.${f.m[2].toLowerCase()}` }))
}

/** Reports progress; a download cancelled meanwhile stops its program. */
function report(state, payload) {
  return curio.download.progress(payload).then((res) => {
    if (!res?.cancelled || state.cancelled) return
    state.cancelled = true
    if (state.job) curio.job.cancel({ job: state.job }).catch(() => {})
  }).catch(() => {})
}

/** Ends a download that added files: failed with its log when the program stopped early or a file could not be imported, so a part is never taken for the whole. */
async function finishWith(id, finished, imported, seen, log, cookiesBrowser, useExtCookies) {
  const added = { count: imported.toLocaleString() }
  if (finished.state !== 'done') return curio.download.finish({ id, error: t('downloader.error.stopped', { ...added, reason: describeError(finished.error, log, cookiesBrowser, useExtCookies) }, imported), log })
  if (imported < seen) return curio.download.finish({ id, error: t('downloader.error.partly', { ...added, failed: (seen - imported).toLocaleString() }, imported), log })
  return curio.download.finish({ id })
}

/** Classifies a YouTube URL so auto-generated Mix/Radio links (`list=RD...` or `start_radio=1`) stay single videos while real playlists and channels can expand. */
function inspectYouTubeUrl(raw) {
  try {
    const u = new URL(raw)
    const host = u.hostname.toLowerCase().replace(/^(?:www\.|m\.)/, '')
    const isYt = host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'youtu.be' || host === 'music.youtube.com'
    if (!isYt) return { isYt: false, videoId: null, isAutoMix: false, isPlaylistPage: false, isRealPlaylist: false, isChannel: false, cleanSingleUrl: raw }
    let videoId = null
    if (host === 'youtu.be') videoId = u.pathname.split('/').filter(Boolean)[0] || null
    else if (u.pathname === '/watch') videoId = u.searchParams.get('v')
    else if (/^\/(?:shorts|live|embed)\//.test(u.pathname)) videoId = u.pathname.split('/').filter(Boolean)[1] || null
    const list = u.searchParams.get('list') || ''
    const startRadio = u.searchParams.get('start_radio') === '1'
    // YouTube Music names its own playlists RD too, but only a mix starts from a video
    const isAutoMix = !!videoId && !!list && (startRadio || /^RD/i.test(list))
    const isPlaylistPage = u.pathname === '/playlist' && !!list && !isAutoMix
    const isRealPlaylist = isPlaylistPage || (!!list && !isAutoMix)
    const isChannel = !videoId && /^\/(?:@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)(?:\/(?:videos|shorts|streams|live|featured|podcasts|releases)?)?\/?$/i.test(u.pathname)
    let cleanSingleUrl = raw
    if (videoId && (isAutoMix || !isRealPlaylist)) {
      const clean = new URL(u.toString())
      clean.searchParams.delete('list')
      clean.searchParams.delete('index')
      clean.searchParams.delete('start_radio')
      clean.searchParams.delete('pp')
      cleanSingleUrl = clean.toString()
    }
    return { isYt: true, videoId, isAutoMix, isPlaylistPage, isRealPlaylist, isChannel, cleanSingleUrl }
  } catch {
    return { isYt: false, videoId: null, isAutoMix: false, isPlaylistPage: false, isRealPlaylist: false, isChannel: false, cleanSingleUrl: raw }
  }
}

function pickEntryThumb(entry, isYt) {
  if (typeof entry?.thumbnail === 'string' && /^https?:\/\//i.test(entry.thumbnail)) return entry.thumbnail
  if (Array.isArray(entry?.thumbnails) && entry.thumbnails.length) {
    const sorted = [...entry.thumbnails].filter((t) => typeof t?.url === 'string' && /^https?:\/\//i.test(t.url))
    const medium = sorted.find((t) => (t.width || 0) >= 240 && (t.width || 0) <= 640)
    if (medium) return medium.url
    if (sorted.length) return sorted[sorted.length - 1].url
  }
  if (isYt && typeof entry?.id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(entry.id)) {
    return `https://i.ytimg.com/vi/${entry.id}/mqdefault.jpg`
  }
  return undefined
}

function pickEntryUrl(entry, isYt) {
  for (const cand of [entry?.webpage_url, entry?.original_url, entry?.url]) {
    if (typeof cand === 'string' && /^https?:\/\//i.test(cand)) return cand
  }
  if (isYt && typeof entry?.id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(entry.id)) {
    return `https://www.youtube.com/watch?v=${entry.id}`
  }
  return null
}

function formatDuration(sec) {
  const n = Number(sec)
  if (!Number.isFinite(n) || n <= 0) return ''
  const s = Math.floor(n)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rem = s % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}` : `${m}:${String(rem).padStart(2, '0')}`
}

const NOBODY = /^(?:NA|\[deleted\])?$/

function pickArtist(...candidates) {
  for (const c of candidates) {
    if (typeof c === 'string') {
      const s = c.trim()
      if (!NOBODY.test(s)) return s
    } else if (Array.isArray(c)) {
      const parts = c.map((x) => (typeof x === 'string' ? x.trim() : '')).filter((s) => !NOBODY.test(s))
      if (parts.length) return parts.join(', ')
    } else if (c && typeof c === 'object') {
      const s = pickArtist(c.name, c.nick, c.username, c.handle, c.account, c.displayName, c.full_name)
      if (s) return s
    }
  }
  return null
}

function formatBytes(b) {
  const n = Number(b)
  if (!Number.isFinite(n) || n <= 0) return ''
  const K = 1024
  if (n >= K * K * K) return `${(n / (K * K * K)).toFixed(2)} GiB`
  if (n >= K * K) return `${(n / (K * K)).toFixed(1)} MiB`
  if (n >= K) return `${Math.round(n / K)} KiB`
  return `${Math.round(n)} B`
}

const EXPAND_LIMIT = 5000

/** Expands a playlist or channel into separate queue rows via compact per-entry `--print` lines so large lists never hit process output line limits. */
async function tryExpandPlaylist(data, cfg, yt, state, useExtCookies) {
  const { id, url } = data
  const looksMulti = /\/(?:playlist|playlists|sets|album|albums|collection|collections)(?:\/|$|\?)/i.test(url)
  const shouldProbe = !data.expanded && !yt.isAutoMix && (yt.isRealPlaylist || yt.isChannel || (!yt.isYt && looksMulti))
  if (!shouldProbe) return false

  const args = [
    '--flat-playlist',
    '--no-warnings',
    ...(await ytDlpArgs()),
    '--print',
    'CURIO_ENTRY:{"id":%(id|null)j,"url":%(url|null)j,"webpage_url":%(webpage_url|null)j,"title":%(title|null)j,"duration":%(duration|null)j,"uploader":%(uploader|null)j,"channel":%(channel|null)j,"playlist_uploader":%(playlist_uploader|null)j,"playlist_channel":%(playlist_channel|null)j,"thumbnail":%(thumbnail|null)j}',
  ]
  const cookiesBrowser = cookieBrowserOf(cfg)
  if (useExtCookies) args.push('--cookies', '{cookies}')
  else if (cookiesBrowser) args.push('--cookies-from-browser', cookiesBrowser)
  if (data.referer) args.push('--referer', data.referer)
  args.push(...parseExtraArgs(cfg.extraArgs), url)

  await curio.download.progress({ id, text: t('downloader.state.playlist') })
  if (state.cancelled) return true

  const run = await curio.process.run({ tool: 'yt-dlp', args, wait: false, title: url, ...(useExtCookies ? { download: id } : {}) })
  state.job = run.job
  const check = await curio.download.progress({ id, job: run.job, text: t('downloader.state.playlist') })
  if (state.cancelled || check?.cancelled) {
    curio.job.cancel({ job: run.job }).catch(() => {})
    return true
  }

  const isEntry = (line) => line.trim().startsWith('CURIO_ENTRY:')
  const heard = []
  let log = ''
  const finished = await waitForJob(run.job, (pipe, line) => {
    if (pipe === 'stdout' && isEntry(line)) heard.push(line)
    else if (pipe === 'stderr' && line.trim()) log = appendLog(log, line.trim())
  })
  if (state.cancelled || finished.state === 'cancelled') return true
  // the first lines may come before anyone listens, and the result keeps only the last lines of a long list
  const kept = String(finished.result?.stdout || '').split(/\r?\n/).filter(isEntry)
  const rawEntries = []
  for (const line of kept.length >= heard.length ? kept : heard) {
    try {
      const obj = JSON.parse(line.trim().slice('CURIO_ENTRY:'.length))
      if (obj && typeof obj === 'object') rawEntries.push(obj)
    } catch {
      /* ignore malformed entry */
    }
  }
  // a scan that stopped early names only the first entries: the download stays, to be tried again
  if (finished.state !== 'done' && rawEntries.length) {
    if (!log && finished.result?.stderr) log = appendLog(log, String(finished.result.stderr).trim())
    const reason = describeError(finished.error || t('downloader.error.toolFailed', { tool: 'yt-dlp' }), log, useExtCookies ? '' : cookiesBrowser, useExtCookies)
    await curio.download.finish({ id, error: t('downloader.error.playlistPartly', { count: rawEntries.length.toLocaleString(), reason }, rawEntries.length), log })
    return true
  }
  if (rawEntries.length <= 1) return false

  const entries = []
  const seenUrls = new Set()
  for (const e of rawEntries) {
    if (e.title === '[Deleted video]' || e.title === '[Private video]') continue
    const entryUrl = pickEntryUrl(e, yt.isYt)
    if (!entryUrl || seenUrls.has(entryUrl)) continue
    seenUrls.add(entryUrl)
    const dur = formatDuration(e.duration)
    const uploader = [e.uploader, e.channel, e.playlist_uploader, e.playlist_channel].find((x) => typeof x === 'string' && x.trim())?.trim() || ''
    const metaParts = [uploader, dur].filter(Boolean)
    entries.push({
      url: entryUrl,
      title: typeof e.title === 'string' && e.title.trim() ? e.title.trim() : undefined,
      thumbnail: pickEntryThumb(e, yt.isYt),
      statusText: metaParts.length ? metaParts.join(' · ') : undefined,
    })
    if (entries.length >= EXPAND_LIMIT) break
  }
  if (!entries.length) return false

  await curio.download.expand({ id, entries, ready: !!data.probe })
  return true
}

function codecSortOf(cfg) {
  const c = String(cfg?.codec || 'auto').trim()
  if (c === 'vp9') return 'vcodec:vp9'
  if (c === 'h264') return 'vcodec:h264'
  if (c === 'av01') return 'vcodec:av01'
  return ''
}

/** What yt-dlp's `-f` is given, empty for its own choice: the best picture and sound, mostly Opus. */
function formatOf(cfg, audioOnly) {
  const container = cfg.container || 'auto'
  const wanted = AUDIO_CODECS[cfg.audioCodec] || ''
  if (audioOnly) {
    // sound that is AAC or Opus already goes into such a file as it is
    const codec = wanted || AUDIO_CODECS[container === 'm4a' ? 'aac' : container] || ''
    return [...new Set([`bestaudio${codec}`, 'bestaudio', 'best'])].join('/')
  }
  const cap = /^\d+$/.test(cfg.resolution) ? `[height<=${cfg.resolution}]` : ''
  const mp4 = container === 'mp4' && !codecSortOf(cfg) ? '[ext=mp4]' : ''
  const audio = wanted || (mp4 && '[ext=m4a]')
  if (!cap && !mp4 && !audio) return ''
  const video = `bestvideo${cap}`
  return [...new Set([`${video}${mp4}+bestaudio${audio}`, `${video}${mp4}+bestaudio`, `${video}+bestaudio`, `best${cap}`, 'best'])].join('/')
}

/** Fetches title, cover thumbnail, duration and estimated size via a compact `--print` line (never truncated by `job.output`), then parks the row as `ready`. */
async function probeYtDlpSingle(data, cfg, yt, state, useExtCookies, audioOnly, targetUrl, soft = false) {
  const { id } = data
  const codecSort = codecSortOf(cfg)
  const args = [
    '--skip-download',
    '--no-playlist',
    '--no-warnings',
    ...(await ytDlpArgs()),
    '--print',
    'CURIO_PROBE:{"title":%(title|null)j,"thumbnail":%(thumbnail|null)j,"duration":%(duration|null)j,"uploader":%(uploader|null)j,"channel":%(channel|null)j,"height":%(height|null)j,"filesize":%(filesize|null)j,"filesize_approx":%(filesize_approx|null)j,"ext":%(ext|null)j,"id":%(id|null)j,"rf0":%(requested_formats.0.filesize|null)j,"rf0a":%(requested_formats.0.filesize_approx|null)j,"rf1":%(requested_formats.1.filesize|null)j,"rf1a":%(requested_formats.1.filesize_approx|null)j}',
  ]
  const ffmpegPath = await findToolPath('ffmpeg')
  if (ffmpegPath) args.push('--ffmpeg-location', ffmpegPath)
  const format = formatOf(cfg, audioOnly)
  if (format) args.push('-f', format)
  if (codecSort && !audioOnly) args.push('-S', codecSort)
  const cookiesBrowser = cookieBrowserOf(cfg)
  if (useExtCookies) args.push('--cookies', '{cookies}')
  else if (cookiesBrowser) args.push('--cookies-from-browser', cookiesBrowser)
  if (data.referer) args.push('--referer', data.referer)
  args.push(...parseExtraArgs(cfg.extraArgs), targetUrl)

  await curio.download.progress({ id, text: t('downloader.state.info') })
  if (state.cancelled) return { ok: true }

  const run = await curio.process.run({ tool: 'yt-dlp', args, wait: false, title: targetUrl, ...(useExtCookies ? { download: id } : {}) })
  state.job = run.job
  const check = await curio.download.progress({ id, job: run.job, text: t('downloader.state.info') })
  if (state.cancelled || check?.cancelled) {
    curio.job.cancel({ job: run.job }).catch(() => {})
    return { ok: true }
  }

  let info = null
  let log = ''
  let sawStderr = false
  const parseProbe = (line) => {
    const trimmed = line.trim()
    if (!trimmed.startsWith('CURIO_PROBE:')) return
    try {
      const obj = JSON.parse(trimmed.slice('CURIO_PROBE:'.length))
      if (obj && typeof obj === 'object') info = obj
    } catch {
      /* handled below */
    }
  }
  const finished = await waitForJob(run.job, (pipe, line) => {
    if (pipe === 'stdout') parseProbe(line)
    else if (line.trim()) {
      sawStderr = true
      log = appendLog(log, line.trim())
    }
  })
  if (state.cancelled || finished.state === 'cancelled') return { ok: true }
  if (!info && finished.result?.stdout) {
    for (const line of String(finished.result.stdout).split(/\r?\n/)) parseProbe(line)
  }
  if (!sawStderr && finished.result?.stderr) log = appendLog(log, String(finished.result.stderr).trim())

  if (!info || finished.state !== 'done') {
    const err = describeError(finished.error || t('downloader.error.noInfo'), log, useExtCookies ? '' : cookieBrowserOf(cfg), useExtCookies)
    if (soft) return { ok: false, error: err, rawError: finished.error || '', log }
    await curio.download.finish({ id, error: err, log })
    return { ok: false, error: err, log }
  }

  const pairSize = (parseNumber(info.rf0) ?? parseNumber(info.rf0a) ?? 0) + (parseNumber(info.rf1) ?? parseNumber(info.rf1a) ?? 0)
  const size = (pairSize > 0 ? pairSize : null) ?? parseNumber(info.filesize) ?? parseNumber(info.filesize_approx)
  const parts = []
  if (audioOnly) parts.push(container !== 'auto' ? container.toUpperCase() : t('downloader.state.audio'))
  else if (info.height) parts.push(`${info.height}p`)
  const sizeStr = formatBytes(size)
  if (sizeStr) parts.push(sizeStr)
  const durStr = formatDuration(info.duration)
  if (durStr) parts.push(durStr)
  const uploader = typeof info.uploader === 'string' && info.uploader.trim() ? info.uploader.trim() : typeof info.channel === 'string' && info.channel.trim() ? info.channel.trim() : ''
  if (uploader) parts.push(uploader)

  const prog = { id, text: parts.join(' · ') || t('downloader.state.ready') }
  if (typeof info.title === 'string' && info.title.trim()) prog.title = info.title.trim()
  const thumb = pickEntryThumb(info, yt.isYt)
  if (thumb) prog.thumbnail = thumb
  if (size != null && size > 0) prog.total = size
  await curio.download.progress(prog).catch(() => {})
  await curio.download.finish({ id, ready: true })
  return { ok: true }
}

async function runYtDlp(data, settings, state, fallbackFrom = null) {
  const { id, url } = data
  const cfg = fallbackFrom ? galleryYtDlp(settings) : settings?.ytdlp || {}
  const resolution = cfg.resolution || 'best'
  const container = cfg.container || 'auto'
  const subtitles = cfg.subtitles || 'none'
  const audioOnly = resolution === 'audio' || ['mp3', 'm4a', 'opus'].includes(container)
  const useExtCookies = !!data.hasCookies
  const yt = inspectYouTubeUrl(url)

  if (yt.videoId) {
    await report(state, { id, text: data.probe ? t('downloader.state.info') : t('downloader.state.starting', { tool: 'yt-dlp' }), thumbnail: `https://i.ytimg.com/vi/${yt.videoId}/mqdefault.jpg` })
    if (state.cancelled) return
  }

  if (!fallbackFrom && (await tryExpandPlaylist(data, cfg, yt, state, useExtCookies))) return
  if (state.cancelled) return

  const targetUrl = yt.isAutoMix || data.expanded ? yt.cleanSingleUrl : url
  if (data.probe) {
    await probeYtDlpSingle(data, cfg, yt, state, useExtCookies, audioOnly, targetUrl)
    return
  }
  const args = [
    '--newline',
    ...(await ytDlpArgs()),
    '--progress',
    '--continue',
    '--no-overwrites',
    // yt-dlp's own config may name another folder or an archive
    '-P', '.',
    '--no-download-archive',
    // short, as Windows allows 260 characters with the folder; Curio takes the title below
    '-o', '%(title).60B [%(id).80B].%(ext)s',
    '--progress-template', 'download:CURIO_PROG:{"done":%(progress.downloaded_bytes|null)j,"total":%(progress.total_bytes|null)j,"est":%(progress.total_bytes_estimate|null)j,"speed":%(progress._speed_str|null)j,"title":%(info.title|null)j}',
    '--print', 'before_dl:CURIO_META:{"title":%(title|null)j,"thumbnail":%(thumbnail|null)j}',
    '--print', 'after_move:CURIO_FILE:{"path":%(filepath|null)j,"title":%(title|null)j,"url":%(webpage_url|null)j,"artist":%(artist|null)j,"creator":%(creator|null)j,"channel":%(channel|null)j,"uploader":%(uploader|null)j,"subs":%(requested_subtitles.:.filepath|null)j,"covers":%(thumbnails.:.filepath|null)j}',
  ]

  const ffmpegPath = await findToolPath('ffmpeg')
  if (ffmpegPath) args.push('--ffmpeg-location', ffmpegPath)

  const format = formatOf(cfg, audioOnly)
  if (format) args.push('-f', format)
  if (audioOnly) {
    args.push('-x')
    if (['mp3', 'm4a', 'opus'].includes(container)) args.push('--audio-format', container, '--audio-quality', '0')
    if (ffmpegPath) args.push('--embed-thumbnail', '--convert-thumbnails', 'jpg', '--add-metadata')
  } else {
    const codecSort = codecSortOf(cfg)
    if (codecSort) args.push('-S', codecSort)
    if (['mp4', 'mkv', 'webm'].includes(container)) args.push('--merge-output-format', container === 'webm' ? 'webm/mkv' : container)
    if (ffmpegPath) args.push('--add-metadata')
    // a YouTube video's own cover says more than its first frame
    if (yt.isYt) args.push('--write-thumbnail', ...(ffmpegPath ? ['--convert-thumbnails', 'jpg'] : []))
  }

  if (yt.isAutoMix || data.expanded) args.push('--no-playlist')

  if (subtitles === 'embed') args.push('--write-subs', '--sub-langs', 'en.*,en', '--embed-subs')
  else if (subtitles === 'sidecar') args.push('--write-subs', '--sub-langs', 'en.*,en', '--sub-format', 'vtt/srt/best')

  const limitRate = rateLimitOf(cfg)
  if (limitRate) args.push('--limit-rate', limitRate)
  const cookiesBrowser = cookieBrowserOf(cfg)
  if (useExtCookies) args.push('--cookies', '{cookies}')
  else if (cookiesBrowser) args.push('--cookies-from-browser', cookiesBrowser)
  if (data.referer) args.push('--referer', data.referer)
  args.push(...parseExtraArgs(cfg.extraArgs))
  args.push(targetUrl)

  await curio.download.progress({ id, text: t(fallbackFrom ? 'downloader.state.trying' : 'downloader.state.starting', { tool: 'yt-dlp' }) })
  if (state.cancelled) return

  const run = await curio.process.run({ tool: 'yt-dlp', args, wait: false, timeout: RUN_SECONDS, title: targetUrl, download: id })
  state.job = run.job
  const check = await curio.download.progress({ id, job: run.job, text: t('downloader.state.info') })
  if (state.cancelled || check?.cancelled) {
    curio.job.cancel({ job: run.job }).catch(() => {})
    return
  }

  const seenFiles = new Set()
  let importChain = Promise.resolve()
  let imported = 0
  let log = fallbackFrom?.log ? `${fallbackFrom.log}\n--- yt-dlp fallback ---` : ''
  let sawStderr = false
  let lastProgressAt = 0

  const enqueueImport = (entry) => {
    importChain = importChain.then(async () => {
      if (state.cancelled) return
      try {
        const res = await curio.download.file({
          id,
          path: entry.path,
          name: entry.name || undefined,
          url: entry.url || targetUrl,
          ...(entry.artist ? { fields: { artist: entry.artist } } : {}),
          ...(entry.companions?.length ? { companions: entry.companions } : {}),
        })
        if (res?.ids?.length || res?.duplicates?.length) imported++
        for (const err of res?.errors || []) log = appendLog(log, String(err))
        if (entry.cover && res?.ids?.length) await curio.item.setThumbnail({ ids: res.ids, path: entry.cover }).catch((e) => (log = appendLog(log, `Cover: ${e?.message || e}`)))
      } catch (e) {
        log = appendLog(log, e?.message || String(e))
      }
    })
  }

  const handleStdoutLine = (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    if (trimmed.startsWith('CURIO_META:')) {
      try {
        const m = JSON.parse(trimmed.slice('CURIO_META:'.length))
        const payload = { id }
        if (typeof m?.title === 'string' && m.title.trim()) payload.title = m.title.trim()
        if (typeof m?.thumbnail === 'string' && /^https?:\/\//i.test(m.thumbnail)) payload.thumbnail = m.thumbnail
        if (payload.title || payload.thumbnail) report(state, payload)
      } catch {
        /* ignore malformed metadata */
      }
      return
    }
    if (trimmed.startsWith('CURIO_PROG:')) {
      const now = Date.now()
      if (now - lastProgressAt < 200) return
      lastProgressAt = now
      try {
        const p = JSON.parse(trimmed.slice('CURIO_PROG:'.length))
        const done = parseNumber(p?.done)
        const total = parseNumber(p?.total) ?? parseNumber(p?.est)
        const text = /\d/.test(p?.speed) ? p.speed.trim() : ''
        const title = typeof p?.title === 'string' && p.title.trim() ? p.title.trim() : undefined
        const payload = { id }
        if (done != null) payload.done = done
        if (total != null) payload.total = total
        if (text) payload.text = text
        if (title) payload.title = title
        if (done != null || total != null || text || title) {
          report(state, payload)
        }
      } catch {
        /* ignore malformed progress */
      }
      return
    }
    if (trimmed.startsWith('CURIO_FILE:')) {
      try {
        const f = JSON.parse(trimmed.slice('CURIO_FILE:'.length))
        const fullPath = resolvePath(run.folder, f?.path)
        if (!fullPath || seenFiles.has(fullPath)) return
        seenFiles.add(fullPath)
        const name = typeof f?.title === 'string' && f.title.trim() ? f.title.trim() : null
        const sourceUrl = typeof f?.url === 'string' && f.url.trim() ? f.url.trim() : targetUrl
        // For video downloads prefer channel/uploader so YouTube's Content ID background-music credit does not override the channel name.
        const artist = audioOnly ? pickArtist(f?.artist, f?.creator, f?.channel, f?.uploader) : pickArtist(f?.channel, f?.uploader, f?.creator, f?.artist)
        const cover = resolvePath(run.folder, (Array.isArray(f?.covers) ? f.covers : []).filter(Boolean).at(-1))
        enqueueImport({ path: fullPath, name, url: sourceUrl, artist, cover, companions: subtitles === 'sidecar' ? subtitleCompanions(run.folder, f?.subs) : [] })
      } catch {
        /* ignore malformed line */
      }
      return
    }
    log = appendLog(log, trimmed)
  }

  const finished = await waitForJob(run.job, (pipe, line) => {
    if (pipe === 'stdout') handleStdoutLine(line)
    else if (line.trim()) {
      sawStderr = true
      log = appendLog(log, line.trim())
    }
  })

  if (state.cancelled || finished.state === 'cancelled') return

  for (const line of String(finished.result?.stdout || '').split(/\r?\n/)) {
    if (line.trim().startsWith('CURIO_FILE:')) handleStdoutLine(line)
  }
  if (!sawStderr && finished.result?.stderr) {
    for (const line of String(finished.result.stderr).split(/\r?\n/)) {
      if (line.trim()) log = appendLog(log, line.trim())
    }
  }

  await importChain
  if (state.cancelled) return

  if (finished.state !== 'done' && !seenFiles.size) {
    const combinedRaw = finished.error || ''
    // If yt-dlp only ran as a fallback on a non-video post, keep gallery-dl's original error when yt-dlp merely says no video exists.
    const useOriginal = fallbackFrom && /\bno (?:video|media)\b|Unsupported URL/i.test(`${combinedRaw}\n${log}`)
    const err = useOriginal
      ? fallbackFrom.error
      : describeError(combinedRaw || t('downloader.error.toolFailed', { tool: 'yt-dlp' }), log, useExtCookies ? '' : cookieBrowserOf(cfg), useExtCookies)
    await curio.download.finish({ id, error: err, log })
    return
  }
  if (!seenFiles.size) {
    await curio.download.finish({ id, error: fallbackFrom?.error || t('downloader.error.noFiles', { tool: 'yt-dlp' }), log })
    return
  }
  if (!imported) {
    await curio.download.finish({ id, error: t('downloader.error.noImport'), log })
    return
  }
  await finishWith(id, finished, imported, seenFiles.size, log, useExtCookies ? '' : cookieBrowserOf(cfg), useExtCookies)
}

async function runGalleryDl(data, settings, state) {
  const { id, url } = data
  const cfg = settings?.gallerydl || {}
  const useExtCookies = !!data.hasCookies
  const mixedVideoHost = MIXED_VIDEO_HOSTS.test(hostOf(url))

  if (data.probe) {
    // Reddit posts frequently host v.redd.it videos; probe with yt-dlp first so Fetch shows the real title, cover and size.
    if (isRedditPost(url) && (await findToolPath('yt-dlp'))) {
      const ytCfg = galleryYtDlp(settings)
      const audioOnly = (ytCfg.resolution || 'best') === 'audio' || ['mp3', 'm4a', 'opus'].includes(ytCfg.container || 'auto')
      const res = await probeYtDlpSingle(data, ytCfg, inspectYouTubeUrl(url), state, useExtCookies, audioOnly, url, true)
      if (state.cancelled || res.ok) return
      if (/Account authentication is required/i.test(`${res.rawError || ''}\n${res.log || ''}`)) {
        await curio.download.finish({ id, error: res.error, log: res.log })
        return
      }
    }
    await curio.download.progress({ id, text: t('downloader.state.readyToScan') }).catch(() => {})
    await curio.download.finish({ id, ready: true })
    return
  }

  const args = [
    '-d', '.',
    ...GALLERY_TEXT,
    // a try after a failed one leaves out what was added
    '--download-archive', 'done.sqlite3',
    '-o', 'extractor.ytdl.enabled=true',
    '--Print', 'after:CURIO_GDL:{{"path":{_path!j},"artist":{artist|tags_artist|author[name]|author[nick]|author[username]|author[handle]|author|user[name]|user[username]|user[account]|username|user|uploader|creator|account|blog_name!j}}}',
  ]

  if (cfg.sleepRequest && /^\d+(?:\.\d+)?$/.test(String(cfg.sleepRequest))) args.push('--sleep-request', String(cfg.sleepRequest))
  const limitRate = rateLimitOf(cfg)
  if (limitRate) args.push('--limit-rate', limitRate)
  const cookiesBrowser = cookieBrowserOf(cfg)
  if (useExtCookies) args.push('--cookies', '{cookies}')
  else if (cookiesBrowser) args.push('--cookies-from-browser', cookiesBrowser)
  args.push(...parseExtraArgs(cfg.extraArgs))
  args.push(url)

  await curio.download.progress({ id, text: t('downloader.state.starting', { tool: 'gallery-dl' }) })
  if (state.cancelled) return

  const run = await curio.process.run({ tool: 'gallery-dl', args, wait: false, timeout: RUN_SECONDS, title: url, download: id })
  state.job = run.job
  const check = await curio.download.progress({ id, job: run.job, text: t('downloader.state.scanning') })
  if (state.cancelled || check?.cancelled) {
    curio.job.cancel({ job: run.job }).catch(() => {})
    return
  }

  const seenFiles = new Set()
  // paths without metadata, true for one gallery-dl skipped
  const pendingPaths = new Map()
  const retryEntries = []
  let importChain = Promise.resolve()
  let imported = 0
  let log = ''
  let sawStderr = false
  let lastProgressAt = 0

  const enqueueImport = (entry) => {
    importChain = importChain.then(async () => {
      if (state.cancelled) return
      try {
        const res = await curio.download.file({ id, path: entry.path, url, ...(entry.artist ? { fields: { artist: entry.artist } } : {}) })
        if (res?.ids?.length || res?.duplicates?.length) imported++
        for (const err of res?.errors || []) log = appendLog(log, String(err))
      } catch {
        // skipped as an earlier try added it, unless the file is still there
        if (entry.skipped) seenFiles.delete(entry.path)
        else retryEntries.push(entry)
      }
    })
  }

  const acceptFile = (fullPath, artist, emitProgress, skipped = false) => {
    if (!fullPath || seenFiles.has(fullPath)) return
    seenFiles.add(fullPath)
    enqueueImport({ path: fullPath, artist, skipped })
    if (emitProgress) {
      const now = Date.now()
      if (now - lastProgressAt >= 200 || seenFiles.size === 1) {
        lastProgressAt = now
        // files are counted here, and a fetched size is in bytes
        report(state, { id, done: seenFiles.size, total: 0, text: t('downloader.state.downloaded', { count: seenFiles.size.toLocaleString() }) })
      }
    }
  }

  const collectLine = (line, emitProgress) => {
    const trimmed = line.trim()
    if (!trimmed) return
    if (trimmed.startsWith('CURIO_GDL:')) {
      try {
        const g = JSON.parse(trimmed.slice('CURIO_GDL:'.length))
        const fullPath = resolvePath(run.folder, g?.path)
        acceptFile(fullPath, pickArtist(g?.artist), emitProgress)
      } catch {
        /* ignore malformed metadata line */
      }
      return
    }
    if (trimmed.startsWith('[')) {
      log = appendLog(log, trimmed)
      return
    }
    const skipped = trimmed.startsWith('# ')
    const raw = skipped ? trimmed.slice(2).trim() : trimmed
    if (!raw || /^[a-z]+:\/\//i.test(raw)) {
      log = appendLog(log, trimmed)
      return
    }
    const fullPath = resolvePath(run.folder, raw)
    // Hold bare path lines until `after:CURIO_GDL:` delivers artist metadata; any path without an `after:` event is imported on exit.
    if (fullPath && !seenFiles.has(fullPath)) pendingPaths.set(fullPath, skipped)
  }

  const finished = await waitForJob(run.job, (pipe, line) => {
    if (pipe === 'stdout') collectLine(line, true)
    else if (line.trim()) {
      sawStderr = true
      log = appendLog(log, line.trim())
    }
  })

  if (state.cancelled || finished.state === 'cancelled') return

  for (const line of String(finished.result?.stdout || '').split(/\r?\n/)) collectLine(line, false)
  for (const [fullPath, skipped] of pendingPaths) acceptFile(fullPath, null, false, skipped)
  if (!sawStderr && finished.result?.stderr) {
    for (const line of String(finished.result.stderr).split(/\r?\n/)) {
      if (line.trim()) log = appendLog(log, line.trim())
    }
  }

  await importChain
  for (const entry of retryEntries) {
    if (state.cancelled) return
    try {
      const res = await curio.download.file({ id, path: entry.path, url, ...(entry.artist ? { fields: { artist: entry.artist } } : {}) })
      if (res?.ids?.length || res?.duplicates?.length) imported++
      for (const err of res?.errors || []) log = appendLog(log, String(err))
    } catch (e) {
      log = appendLog(log, e?.message || String(e))
    }
  }

  if (!seenFiles.size && pendingPaths.size && finished.state === 'done') return curio.download.finish({ id })
  if (!seenFiles.size) {
    const gdlErr = describeError(finished.error || t('downloader.error.noFiles', { tool: 'gallery-dl' }), log, useExtCookies ? '' : cookieBrowserOf(cfg), useExtCookies)
    // Social posts on Reddit/X/Bluesky/Instagram often contain videos where yt-dlp succeeds even when gallery-dl is blocked or skips them.
    if (mixedVideoHost && (await findToolPath('yt-dlp'))) {
      await runYtDlp(data, settings, state, { error: gdlErr, log })
      return
    }
    await curio.download.finish({ id, error: gdlErr, log })
    return
  }
  if (!imported) {
    await curio.download.finish({ id, error: t('downloader.error.noImport'), log })
    return
  }
  await finishWith(id, finished, imported, seenFiles.size, log, useExtCookies ? '' : cookieBrowserOf(cfg), useExtCookies)
}

/** `raw` at the site's main address when it names another one that shows the same. */
function mainAddress(raw) {
  const name = OTHER_NAMES[hostOf(raw).replace(/^www\./, '')]
  if (!name) return raw
  const u = new URL(raw)
  u.host = name
  return u.toString()
}

curio.on('plugin.download', async ({ data: given }) => {
  const { id, handler } = given || {}
  if (!id || !given.url) return
  const data = { ...given, url: mainAddress(given.url) }
  const state = { job: null, cancelled: false }
  active.set(id, state)
  try {
    await ready
    const settings = (await curio.plugin.settings.get().catch(() => ({}))) || {}
    if (handler === 'gallery-dl') await runGalleryDl(data, settings, state)
    else await runYtDlp(data, settings, state)
  } catch (e) {
    if (state.job) curio.job.cancel({ job: state.job }).catch(() => {})
    if (!state.cancelled) {
      await curio.download.finish({ id, error: e?.message || String(e) }).catch(() => {})
    }
  } finally {
    // tried again already, it is the new try's
    if (active.get(id) === state) active.delete(id)
  }
})
