import {excludedFromScan} from './library-scan-policy.mjs'
import {cueTracks} from './cue.mjs'
import {repairRiffMetadata} from './riff-text.mjs'
import {repairTagText, isGarbledTagText, artistFromFolder, artistFromTitle, artistFromKnownAlbum, artistFromTrackTitle, artistFromFolderName, isPlaceholderArtist} from './tag-repair.mjs'
import {stripTrackNumber} from './text-normalize.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { promises as fs, existsSync } from 'node:fs'
import path from 'node:path'
import { SACDReader } from './sacd.mjs'
import { probeAudio } from './audio-probe.mjs'
import { parseFile } from 'music-metadata'
import { AlbumIntroductionProvider } from './album-introductions.mjs'
import { decoderPath, needsAudioDecode } from './audio-compat.mjs'

const AUDIO_EXTENSIONS = new Set(['.flac', '.wav', '.m4a', '.mp4', '.alac', '.dsf', '.dff', '.mp3', '.aac', '.aiff', '.aif', '.ogg', '.opus', '.wma', '.ape', '.wv', '.tta', '.iso'])
const BROWSER_EXTENSIONS = new Set(['.flac', '.wav', '.m4a', '.mp4', '.mp3', '.aac', '.ogg', '.opus'])
const MBID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const unique = (items) => [...new Set(items.filter(Boolean))]
const hash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 24)
// 读取标签时顺手修掉日文/西文编码误解造成的乱码，界面不再出现 � 与全角乱码。
const text = (value) => typeof value === 'string' ? repairTagText(value) : ''
// 标签本身损坏时，文件名（去掉曲序号）通常更准确，例如“06 everlasting snow(instrumental).wav”。
const compactTitle = (value) => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const similarTitle = (tagged, fileName) => {
  const a = compactTitle(tagged), b = compactTitle(fileName)
  if (!a || !b) return false
  return a === b || a.includes(b) || b.includes(a) || a.slice(0, 8) === b.slice(0, 8)
}
const normalized = (value) => text(value).normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
// Album identity is deliberately narrower than genre/search normalization:
// trim, Unicode compatibility-normalize, and case-fold, but keep punctuation
// and interior whitespace so distinct titles do not collapse accidentally.
export const normalizeAlbumName = (value) => text(value).normalize('NFKC').toLocaleLowerCase('en-US').normalize('NFKC')
const pathIsWithin = (root, file) => {
  const relative = path.relative(path.resolve(root), path.resolve(file))
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}
const pathKey = (file) => {
  const absolute = path.resolve(file).normalize('NFC')
  return process.platform === 'win32' ? absolute.toLocaleLowerCase('en-US') : absolute
}
const exists = async (file) => { try { await fs.access(file); return true } catch { return false } }
const timestamp = () => new Date().toISOString()
// 16：提取 ReplayGain 标签（曲目/专辑增益与峰值）。
const METADATA_VERSION = 16

function parseReplayGainDb(value) {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'object' && Number.isFinite(value.dB)) return value.dB
  const match = String(value).trim().match(/^([+-]?\d+(?:\.\d+)?)\s*(?:dB)?$/i)
  if (!match) return undefined
  const num = Number(match[1])
  return Number.isFinite(num) ? num : undefined
}

function parseReplayGainPeak(value) {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : undefined
  if (typeof value === 'object' && Number.isFinite(value.ratio) && value.ratio > 0) return value.ratio
  const num = Number(String(value).trim())
  return Number.isFinite(num) && num > 0 ? num : undefined
}

function extractReplayGain(metadata) {
  const common = metadata?.common ?? {}
  const nativeTags = Object.values(metadata?.native ?? {}).flat()
  const findNative = (pattern) => nativeTags.find((tag) => pattern.test(String(tag?.id || '')))?.value
  const trackGainDb = parseReplayGainDb(common.replaygain_track_gain ?? findNative(/replaygain_track_gain/i))
  const trackPeak = parseReplayGainPeak(common.replaygain_track_peak ?? findNative(/replaygain_track_peak/i))
  const albumGainDb = parseReplayGainDb(common.replaygain_album_gain ?? findNative(/replaygain_album_gain/i))
  const albumPeak = parseReplayGainPeak(common.replaygain_album_peak ?? findNative(/replaygain_album_peak/i))
  if (trackGainDb === undefined && trackPeak === undefined && albumGainDb === undefined && albumPeak === undefined) {
    return undefined
  }
  return {
    ...(trackGainDb !== undefined ? { trackGainDb } : {}),
    ...(trackPeak !== undefined ? { trackPeak } : {}),
    ...(albumGainDb !== undefined ? { albumGainDb } : {}),
    ...(albumPeak !== undefined ? { albumPeak } : {}),
  }
}

export const DEFAULT_RULES = {
  version: 1,
  genres: [
    { id: 'mandopop', name: '华语流行', aliases: ['Mandopop', '国语流行音乐', '华语流行音乐', '华语流行', '国语流行', 'Chinese Pop'] },
    { id: 'pop', name: '流行', aliases: ['Pop', '流行音乐'] },
    { id: 'rock', name: '摇滚', aliases: ['Rock', '摇滚音乐'] },
    { id: 'jazz', name: '爵士', aliases: ['Jazz', '爵士乐'] },
    { id: 'classical', name: '古典', aliases: ['Classical', '古典音乐'] },
    { id: 'electronic', name: '电子', aliases: ['Electronic', 'Electronica', '电子音乐'] },
    { id: 'ambient', name: '氛围', aliases: ['Ambient', '氛围音乐'] },
    { id: 'soundtrack', name: '原声', aliases: ['Soundtrack', 'OST', '原声音乐', '电影原声'] },
    { id: 'unclassified', name: '未分类', aliases: [] },
  ],
  albumOverrides: {},
}

export async function writeJsonAtomic(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
    await fs.rename(temporary, file)
  } finally {
    await fs.rm(temporary, { force: true })
  }
}

async function readJson(file, fallback) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return structuredClone(fallback); throw new Error(`无法读取 ${file}: ${error.message}`) }
}

export function validateRules(value) {
  if (!value || value.version !== 1 || !Array.isArray(value.genres) || value.genres.length > 1000 || !value.albumOverrides || typeof value.albumOverrides !== 'object' || Array.isArray(value.albumOverrides)) throw new Error('流派规则需要 version:1、genres 数组和 albumOverrides 对象')
  const ids = new Set()
  const genres = value.genres.map((genre) => {
    if (!genre || typeof genre.id !== 'string' || !/^[\w-]{1,100}$/.test(genre.id) || ids.has(genre.id) || !text(genre.name) || (genre.aliases !== undefined && (!Array.isArray(genre.aliases) || genre.aliases.some((alias) => typeof alias !== 'string')))) throw new Error('流派 ID 必须唯一，名称和别名必须为文本')
    ids.add(genre.id)
    return { id: genre.id, name: text(genre.name), aliases: unique((genre.aliases ?? []).map(text)) }
  })
  if (!ids.has('unclassified')) genres.push({ id: 'unclassified', name: '未分类', aliases: [] })
  ids.add('unclassified')
  const albumOverrides = {}
  for (const [id, genreId] of Object.entries(value.albumOverrides)) {
    if (!ids.has(genreId)) throw new Error(`专辑 ${id} 的人工流派 ${genreId} 不存在`)
    Object.defineProperty(albumOverrides, id, { value: genreId, enumerable: true, writable: true, configurable: true })
  }
  return { version: 1, genres, albumOverrides }
}

export function resolveGenre(album, rules) {
  const override = Object.hasOwn(rules.albumOverrides, album.id) ? rules.albumOverrides[album.id] : undefined
  if (override && rules.genres.some((genre) => genre.id === override)) return override
  const inputs = unique([...(album._onlineGenres ?? []), ...(album._localGenres ?? album.rawGenres ?? [])])
  for (const input of inputs) {
    const target = normalized(input)
    const match = rules.genres.find((genre) => [genre.name, genre.id, ...(genre.aliases ?? [])].some((alias) => normalized(alias) === target))
    if (match) return match.id
  }
  return inputs.length ? `source-${hash(normalized(inputs[0]))}` : 'unclassified'
}

export function safeRootList(roots) {
  if (!Array.isArray(roots) || roots.length > 64 || roots.some((root) => typeof root !== 'string' || !path.isAbsolute(root) || root.includes('\0'))) throw new Error('音乐目录必须是绝对路径数组（最多 64 个）')
  // Nested roots would scan the same album twice; keep the highest selected root.
  const windows = process.platform === 'win32'
  const resolved = []
  const seen = new Set()
  for (const root of roots) {
    const absolute = path.resolve(root)
    const key = windows ? absolute.toLocaleLowerCase('en-US') : absolute
    if (!seen.has(key)) {
      seen.add(key)
      resolved.push(absolute)
    }
  }
  return resolved.filter((root) => !resolved.some((parent) => {
    const relative = path.relative(parent, root)
    return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
  }))
}

function audioMime(file) {
  return ({ '.flac': 'audio/flac', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.mp3': 'audio/mpeg', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.aiff': 'audio/aiff', '.aif': 'audio/aiff' })[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
}

export function imageMime(file) {
  return ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif':'image/gif', '.bmp':'image/bmp' })[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
}

/** Root-level files are singles; nested folders are albums. Source files stay read-only. */
async function walkAlbums(root, progress = () => {}) {
  const folders = []
  const firstLevel = []
  const visit = async (folder) => {
    if(excludedFromScan(folder))return;
    const entries = await fs.readdir(folder, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
    const files = entries.filter((entry) => entry.isFile()&&!excludedFromScan(path.join(folder,entry.name)))
    const tracks = files.filter((entry) => AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())).map((entry) => path.join(folder, entry.name))
    progress(folder, tracks.length)
    if (tracks.length) {
      const images = files.filter((entry) => /\.(png|jpe?g|webp|gif|bmp)$/i.test(entry.name))
      const preferred = ['cover', 'folder', 'front']
      images.sort((a, b) => {
        const rank = (entry) => { const value = preferred.indexOf(path.parse(entry.name).name.toLowerCase()); return value < 0 ? 99 : value }
        return rank(a) - rank(b) || a.name.localeCompare(b.name)
      })
      if (folder === root) {
        for (const file of tracks) {
          const name = path.parse(file).name.normalize('NFC').toLocaleLowerCase()
          const image = images.find((entry) => [name,name+'.cover'].includes(path.parse(entry.name).name.normalize('NFC').toLocaleLowerCase()))
          folders.push({ folder, tracks: [file], singleFile: file, cover: (image||images[0]) ? path.join(folder, (image||images[0]).name) : undefined })
        }
      } else {
        const shared = images[0]
        folders.push({ folder, tracks, cover: shared ? path.join(folder, shared.name) : undefined })
      }
    }
    for (const entry of entries) {
      const child = path.join(folder, entry.name)
      if (!entry.isDirectory() || entry.name.startsWith('.') || excludedFromScan(child)) continue
      if (folder === root) firstLevel.push(entry.name)
      await visit(child)
    }
  }
  await visit(root)
  return { folders, firstLevel }
}

const albumEntryId = (entry) => `source-${hash(entry.singleFile ?? entry.folder)}`
const albumId = (name) => `album-${hash(`title:${normalizeAlbumName(name)}`)}`
const firstString = (value) => Array.isArray(value) ? text(value[0]) : text(value)
const numberOrUndefined = (value) => Number.isFinite(value) && value > 0 ? value : undefined
const trackMtimeMs = (track) => {
  if (Number.isFinite(track._mtimeMs) && track._mtimeMs > 0) return track._mtimeMs
  if (typeof track._fingerprint === 'string') {
    const ms = Number(track._fingerprint.split(':')[1])
    if (Number.isFinite(ms) && ms > 0) return ms
  }
  return 0
}
const decoderAvailable = existsSync(decoderPath)
const publicTrack = (track) => {
  const { _path, _cueStart, _cueFile, _cueNumber, _embeddedCue, _cueMetadataRead, _riffTextRead, _sacdTrack, _fingerprint, _common, _embeddedCover, _metadataVersion, _singleFile, _albumFallback, _coverResolved, ...visible } = track
  if (!decoderAvailable) return visible
  if (_path && Number.isFinite(_cueStart)) visible.cue = { source: hash(pathKey(_path)), start: _cueStart }
  const compatibilityUrl = `/api/audio/${encodeURIComponent(track.id)}?compat=1`
  return { ...visible, browserPlayable: true, compatibilityUrl,
    audioUrl: needsAudioDecode(_path ?? track.relativePath ?? '', track.codec) ? compatibilityUrl : visible.audioUrl }
}
const trackReferencePath = track => track._path + (track._cueNumber ? ` · CUE ${String(track._cueNumber).padStart(2,'0')}` : '') + (track._sacdTrack ? ` · ${String(track._sacdTrack).padStart(2,'0')}` : '')
const fallbackAlbumTitle = (root, folder) => {
  const relative = path.relative(root, folder)
  const parts = relative.split(path.sep).filter(Boolean)
  if (parts.length > 1 && /^(?:cd|disc|disk|盘)\s*0*\d+$/i.test(parts.at(-1))) parts.pop()
  return parts.at(-1) || path.basename(folder)
}

function combineAlbums(albums) {
  const groups = new Map()
  for (const album of albums) {
    for (const track of album.tracks) {
      const tagged = text(track._common?.album)
      const sourceRoot = track._path && (album._roots ?? [album._root]).find((root) => root && pathIsWithin(root, track._path))
      const singleFile = !!track._singleFile || (!tagged && sourceRoot && track._path && path.dirname(track._path) === sourceRoot)
      const fallbackTitle = text(track._albumFallback) || (singleFile ? track.title : album.title)
      const title = tagged || fallbackTitle || track.title || '未命名专辑'
      const key = normalizeAlbumName(title)
      const groupKey = singleFile && !tagged ? `single:${track.id}` : `album:${key}`
      let group = groups.get(groupKey)
      if (!group) {
        group = { key, titles: [], tracks: [], sources: new Set(), sourceEntries: new Map(), isSingle: groupKey.startsWith('single:') }
        groups.set(groupKey, group)
      }
      group.titles.push(title)
      group.tracks.push(track)
      group.sources.add(album)
      const entry = { id: album._sourceEntryId ?? album.id, root: sourceRoot ?? album._root, folder: album._folderPath ?? album.folder }
      group.sourceEntries.set(`${entry.root}\0${entry.folder}`, entry)
    }
  }
  return [...groups.values()].map((group) => {
    const sources = [...group.sources].sort((a, b) => (a.folder ?? '').localeCompare(b.folder ?? '', 'zh-CN', { numeric: true }) || a.id.localeCompare(b.id))
    const tracks = [...new Map(group.tracks.map((track) => [track.id, track])).values()]
    tracks.sort((a, b) => (a.discNumber ?? 1) - (b.discNumber ?? 1) || (a.trackNumber ?? 9999) - (b.trackNumber ?? 9999) || a.relativePath.localeCompare(b.relativePath, 'zh-CN', { numeric: true }) || (a._path ?? '').localeCompare(b._path ?? '', 'zh-CN', { numeric: true }))
    const title = group.titles.sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))[0]
    const albumArtists = unique(tracks.map((track) => text(track._common?.albumartist)).filter((name) => name && !isPlaceholderArtist(name)))
    // 曲目歌手已经纠错过（含目录名兜底），专辑歌手优先用它，避免整张显示“未知艺术家”。
    const trackArtists = unique(tracks.map((track) => text(track.artist)).filter((name) => name && !isPlaceholderArtist(name)))
    const artist = albumArtists.length === 1 ? albumArtists[0] : albumArtists.length > 1 ? '多位艺人' : trackArtists.length === 1 ? trackArtists[0] : trackArtists.length > 1 ? '多位艺人' : '未知艺术家'
    const releaseIds = unique(tracks.map((track) => track._common?.releaseId).filter((id) => MBID.test(id ?? '')).map((id) => id.toLowerCase()))
    const enrichmentSafe = albumArtists.length <= 1 && trackArtists.length <= 1 && releaseIds.length <= 1
    const primary = sources[0]
    const id = group.isSingle ? `single-${hash(tracks[0]?.id ?? title)}` : albumId(title)
    const folders = unique(sources.map((source) => source.folder).filter(Boolean))
    const roots = unique(tracks.map((track) => track._path && sources.flatMap((source) => source._roots ?? [source._root]).find((root) => root && pathIsWithin(root, track._path))).filter(Boolean))
    const coverSources = sources.filter((source) => source._cover && !source.offline).concat(sources.filter((source) => source._cover && source.offline))
    const coverSource = coverSources.find((source) => source._cover.embedded) ?? coverSources[0]
    const localGenres = unique(sources.flatMap((album) => album._localGenres ?? []))
    const sameTitleSources = sources.filter((album) => normalizeAlbumName(album.title) === group.key)
    const richest = [...sameTitleSources].sort((a, b) => (b.online?.checkedAt ?? '').localeCompare(a.online?.checkedAt ?? ''))[0]
    const online = enrichmentSafe ? richest?.online : { status: 'uncertain' }
    const description = enrichmentSafe ? richest?.description : undefined
    const descriptionSource = enrichmentSafe ? richest?.descriptionSource : undefined
    const introduction = enrichmentSafe ? richest?.introduction : undefined
    const producers = uniqueProducers([
      ...tracks.flatMap((track) => (track._common?.producers ?? []).map((name) => ({ name, role: 'producer', source: 'local', trackTitle: track.title }))),
      ...(enrichmentSafe ? sources.flatMap((album) => (album.producers ?? []).filter((person) => person.source !== 'local')) : []),
    ])
    const mergedTracks = tracks.map((track) => ({ ...track, albumId: id }))
    return {
      ...primary, id, title, artist,
      year: tracks.find((track) => track._common?.year)?._common.year ?? sources.find((album) => album.year)?.year,
      discCount: Math.max(1, ...tracks.map((track) => track._common?.discTotal ?? track.discNumber ?? 1)),
      localNote: unique(tracks.flatMap((track) => track._common?.comments ?? [])).join('\n') || undefined,
      description, descriptionSource, introduction,
      genreId: 'unclassified', rawGenres: localGenres,
      folder: folders[0] ?? '', folders, tracks: mergedTracks,
      offline: mergedTracks.every((track) => !!track.offline),
      producers, online: online ?? { status: enrichmentSafe ? 'unqueried' : 'uncertain' },
      _root: roots[0] ?? primary._root, _roots: roots,
      _cover: coverSource?._cover, _coverRoot: coverSource?._coverRoot ?? coverSource?._root,
      _localGenres: localGenres,
      _onlineGenres: enrichmentSafe ? unique(sources.flatMap((album) => album._onlineGenres ?? [])) : [],
      _enrichmentSafe: enrichmentSafe,
      _sourceEntries: [...group.sourceEntries.values()].filter((entry) => entry.root && entry.folder),
    }
  })
}

export class MusicLibraryStore {
  constructor({ dataDir, defaultRoots = [], metadataParser = parseFile, fetcher = globalThis.fetch, musicBrainzContact = process.env.MUSICBRAINZ_CONTACT, introductionProvider, onChange = () => {} }) {
    this.dataDir = path.resolve(dataDir)
    this.defaultRoots = defaultRoots
    this.sacd = new SACDReader(dataDir)
    this.parseFile = metadataParser
    this.fetcher = fetcher
    this.musicBrainzContact = musicBrainzContact
    this.environmentContact = musicBrainzContact
    this.onChange = onChange
    this.config = { version: 1, roots: [], onlineEnabled: false }
    this.index = { version: 1, albums: [], roots: [], scannedAt: null }
    this.rules = structuredClone(DEFAULT_RULES)
    this.scanStatus = { running: false }
    this.enrichStatus = { running: false, completed: 0, total: 0 }
    this.introductionsStatus = { running: false, completed: 0, total: 0, updated: 0, notFound: 0, failed: 0 }
    this.introductionProvider = introductionProvider ?? new AlbumIntroductionProvider({ fetcher, contact: () => this.musicBrainzContact })
    this.lastMusicBrainzRequest = 0
    this.saveChain = Promise.resolve()
  }

  async init() {
    await fs.mkdir(this.dataDir, { recursive: true })
    this.config = await readJson(path.join(this.dataDir, 'config.json'), { ...this.config, roots: safeRootList(this.defaultRoots) })
    this.musicBrainzContact = this.config.musicBrainzContact || this.environmentContact
    this.config.roots = safeRootList(this.config.roots)
    this.index = await readJson(path.join(this.dataDir, 'library-index.json'), this.index)
    if (this.index.version !== 1 || !Array.isArray(this.index.albums)) throw new Error('曲库索引版本或格式不受支持，已保留原文件')
    const legacyAlbums = this.index.albums
    const albumIdentityMigrationNeeded = this.index.albumIdentityVersion !== 1
    const normalizedAlbums = legacyAlbums.map((album) => {
      const roots = album._roots ?? [album._root].filter(Boolean)
      const tracks = (album.tracks ?? []).map((track) => {
        const root = track._path && roots.find((candidate) => candidate && pathIsWithin(candidate, track._path))
        const tagged = text(track._common?.album)
        const singleFile = !tagged && !!root && path.dirname(track._path) === root
        return {
          ...track,
          _singleFile: singleFile,
          _albumFallback: text(track._albumFallback) || (singleFile ? track.title : album.title),
          offline: !!track.offline || !!album.offline,
        }
      })
      return { ...album, _roots: roots, tracks }
    })
    this.index = { ...this.index, albums: combineAlbums(normalizedAlbums), albumIdentityVersion: 1 }
    this.rules = validateRules(await readJson(path.join(this.dataDir, 'genre-rules.json'), DEFAULT_RULES))
    const newAlbumByTrack = new Map(this.index.albums.flatMap((album) => album.tracks.map((track) => [track.id, album.id])))
    const migratedTargets = new Map()
    for (const album of legacyAlbums) {
      const targets = unique((album.tracks ?? []).map((track) => newAlbumByTrack.get(track.id)))
      if (targets.length) migratedTargets.set(album.id, targets)
    }
    let rulesChanged = false
    const migratedOverrides = {}
    for (const [oldId, genreId] of Object.entries(this.rules.albumOverrides)) {
      const targets = migratedTargets.get(oldId) ?? [oldId]
      for (const target of targets) {
        if (!Object.hasOwn(migratedOverrides, target)) migratedOverrides[target] = genreId
      }
      if (targets.length !== 1 || targets[0] !== oldId) rulesChanged = true
    }
    if (rulesChanged) this.rules = validateRules({ ...this.rules, albumOverrides: migratedOverrides })
    if (albumIdentityMigrationNeeded) await this.saveIndex()
    if (rulesChanged) await writeJsonAtomic(path.join(this.dataDir, 'genre-rules.json'), this.rules)
    if (!(await exists(path.join(this.dataDir, 'genre-rules.json')))) await writeJsonAtomic(path.join(this.dataDir, 'genre-rules.json'), this.rules)
    await writeJsonAtomic(path.join(this.dataDir, 'config.json'), this.config)
    return this
  }

  saveIndex() {
    // Serialize snapshots so an enrichment finishing during a scan cannot leave
    // an older snapshot on disk after a newer one has been written.
    const snapshot = structuredClone(this.index)
    this.saveChain = this.saveChain.catch(() => {}).then(() => writeJsonAtomic(path.join(this.dataDir, 'library-index.json'), snapshot))
    return this.saveChain
  }

  async reloadRules() {
    this.rules = validateRules(await readJson(path.join(this.dataDir, 'genre-rules.json'), DEFAULT_RULES))
  }

  async updateRules(value) {
    const rules = validateRules(value)
    const file = path.join(this.dataDir, 'genre-rules.json')
    if (await exists(file)) await fs.copyFile(file, `${file}.backup`)
    await writeJsonAtomic(file, rules)
    this.rules = rules
    this.onChange()
    return rules
  }

  async updateConfig(value) {
    const next = { ...this.config }
    if (value.roots !== undefined) next.roots = safeRootList(value.roots)
    if (value.onlineEnabled !== undefined) {
      if (typeof value.onlineEnabled !== 'boolean') throw new Error('onlineEnabled 必须为布尔值')
      next.onlineEnabled = value.onlineEnabled
    }
    if (value.musicBrainzContact !== undefined) {
      if (typeof value.musicBrainzContact !== 'string' || value.musicBrainzContact.length > 500 || /[\r\n]/.test(value.musicBrainzContact)) throw new Error('MusicBrainz 联系方式必须是邮箱或项目网址')
      const contact = value.musicBrainzContact.trim()
      if (contact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) && !/^https?:\/\/\S+$/.test(contact)) throw new Error('请输入有效的联系邮箱或 http(s) 项目网址')
      next.musicBrainzContact = contact
    }
    delete next.foobarBaseUrl
    await writeJsonAtomic(path.join(this.dataDir, 'config.json'), next)
    this.config = next
    this.musicBrainzContact = next.musicBrainzContact || this.environmentContact
    this.onChange()
    return next
  }

  snapshot() {
    const counts = new Map()
    const generated = new Map()
    const albums = this.index.albums.filter((album) => (album._roots ?? [album._root]).some((root) => this.config.roots.includes(root))).map((album) => {
      const genreId = resolveGenre(album, this.rules)
      counts.set(genreId, (counts.get(genreId) ?? 0) + 1)
      if (genreId.startsWith('source-')) generated.set(genreId, { id: genreId, name: album._onlineGenres?.[0] ?? album._localGenres?.[0] ?? album.rawGenres[0] })
      const tracks = album.tracks.filter((track) => {
        if(track._path&&excludedFromScan(track._path))return false
        if (!track._path) return this.config.roots.includes(album._root)
        return this.config.roots.some((root) => pathIsWithin(root, track._path))
      })
      const addedAt = tracks.reduce((latest, track) => Math.max(latest, trackMtimeMs(track)), 0)
      return {
        id: album.id, title: album.title, artist: album.artist, year: album.year, addedAt: addedAt > 0 ? addedAt : undefined, discCount: album.discCount,
        description: album.descriptionSource?.url ? album.description : undefined, descriptionSource: album.descriptionSource?.url ? album.descriptionSource : undefined,
        localNote: album.localNote,
        introduction: album.introduction,
        genreId, rawGenres: unique([...(album._onlineGenres ?? []), ...(album._localGenres ?? [])]),
        folder: album.folder, coverUrl: album._cover ? `/api/artwork/${album.id}?v=${album._cover.version}` : undefined,
        tracks: tracks.map((track) => {
          const root=this.config.roots.filter(root=>track._path&&pathIsWithin(root,track._path)).sort((a,b)=>b.length-a.length)[0]
          return {...publicTrack(track),sourceRoot:root,relativePath:root&&track._path?path.relative(root,trackReferencePath(track)):track.relativePath,offline:!!track.offline}
        }),
        producers: album.producers ?? [], offline: tracks.length === 0 || tracks.every((track) => !!track.offline),
        online: album.online ?? { status: 'unqueried' },
      }
    })
    const visibleAlbums = albums.filter(a=>a.tracks.length)
    const rootTrackCounts = new Map()
    const rootAlbumSets = new Map()
    for (const album of visibleAlbums) {
      for (const track of album.tracks) {
        if (!track.sourceRoot) continue
        rootTrackCounts.set(track.sourceRoot, (rootTrackCounts.get(track.sourceRoot) ?? 0) + 1)
        if (!rootAlbumSets.has(track.sourceRoot)) rootAlbumSets.set(track.sourceRoot, new Set())
        rootAlbumSets.get(track.sourceRoot).add(album.id)
      }
    }
    const genres = [...this.rules.genres, ...generated.values()].filter((genre) => counts.has(genre.id)).map((genre) => ({ ...genre, albumCount: counts.get(genre.id) ?? 0 }))
    return {
      version: 1, albums:visibleAlbums, genres,
      roots: this.config.roots.map((root) => ({
        ...(this.index.roots.find((entry) => entry.path === root) ?? { path: root, status: 'unscanned' }),
        albumCount: rootAlbumSets.get(root)?.size ?? 0,
        trackCount: rootTrackCounts.get(root) ?? 0,
      })),
      scan: { ...this.scanStatus }, onlineEnabled: false, enrich: { ...this.enrichStatus },
      introductions: { ...this.introductionsStatus },
    }
  }

  async scan({ roots } = {}) {
    if (this.scanPromise) return this.scanPromise
    this.scanStatus = { running: true, phase: 'enumerating', startedAt: timestamp(), directories: 0, discovered: 0, total: 0, completed: 0, cached: 0, parsed: 0 }
    this.scanPromise = (async () => {
      try {
        if (roots !== undefined) await this.updateConfig({ roots })
        await this.reloadRules()
        const previousAlbums = this.index.albums
        const previousTracks = new Map()
        const previousAlbumByTrack = new Map()
        for (const album of previousAlbums) for (const track of album.tracks) {
          if (!track._path) continue
          const key = pathKey(track._path)
          previousTracks.set(key, track)
          previousAlbumByTrack.set(key, album)
        }
        const sourceAlbums = []
        const nextRoots = []
        for (const root of this.config.roots) {
          const rootSourceAlbums = []
          try {
            const stat = await fs.stat(root)
            if (!stat.isDirectory()) throw new Error('根目录不是文件夹')
            // Finish enumeration before replacing anything: partial permission
            // failures must never masquerade as deletions.
            this.scanStatus.phase = 'enumerating'
            const { folders, firstLevel } = await walkAlbums(root, (_folder, count) => { this.scanStatus.directories++; this.scanStatus.discovered += count })
            this.scanStatus.total += folders.reduce((sum, folder) => sum + folder.tracks.length, 0)
            this.scanStatus.phase = 'reading'
            const results = new Array(folders.length)
            let cursor = 0
            const workers = await Promise.allSettled(Array.from({length: Math.min(4, folders.length)}, async () => {
            while (cursor < folders.length) {
              const position = cursor++, folder = folders[position]
              const cachedTracks = new Map(folder.tracks.map((file) => [pathKey(file), previousTracks.get(pathKey(file))]).filter(([, track]) => track))
              const cachedAlbums = unique(folder.tracks.map((file) => previousAlbumByTrack.get(pathKey(file))))
              results[position] = await this.readAlbum(root, folder, { tracks: cachedTracks, previousAlbum: cachedAlbums[0] })
            }
            }))
            const failure=workers.find(result=>result.status==='rejected')
            if(failure) throw failure.reason
            rootSourceAlbums.push(...results)
            sourceAlbums.push(...rootSourceAlbums)
            nextRoots.push({ path: root, status: 'online', folders: firstLevel })
          } catch (error) {
            nextRoots.push({ path: root, status: 'offline', error: error.message, folders: this.index.roots.find(entry => entry.path === root)?.folders })
            for (const album of previousAlbums) {
              const tracks = album.tracks.filter((track) => track._path && pathIsWithin(root, track._path))
              if (!tracks.length) continue
              const folder = tracks[0]._singleFile ? root : path.dirname(tracks[0]._path)
              sourceAlbums.push({
                ...album, id: albumId(album.title), _sourceEntryId: album.id, _root: root, _roots: [root],
                _folderPath: folder, folder, tracks: tracks.map((track) => ({ ...track, offline: true })), offline: true,
              })
            }
          }
        }
        this.scanStatus.phase = 'saving'
        const previousByName = new Map()
        for(const album of previousAlbums){const key=normalizeAlbumName(album.title);if(!previousByName.has(key))previousByName.set(key,[]);previousByName.get(key).push(album)}
        const nextAlbums = combineAlbums(sourceAlbums)
        // A concurrent online request may have updated the prior objects.
        for (const album of nextAlbums) {
          const candidates = (previousByName.get(normalizeAlbumName(album.title)) ?? [])
          const current = candidates.sort((a, b) => (b.online?.checkedAt ?? '').localeCompare(a.online?.checkedAt ?? ''))[0]
          const newReleaseIds = unique(album.tracks.map((track) => track._common?.releaseId).filter((id) => MBID.test(id ?? '')).map((id) => id.toLowerCase()))
          const candidateRelease = current?.online?.releaseId?.toLowerCase()
          const releaseStillMatches = !newReleaseIds.length || (candidateRelease && newReleaseIds.includes(candidateRelease))
          const enrichmentStillSafe = album._enrichmentSafe && current?._enrichmentSafe !== false && normalizeAlbumName(current?.title) === normalizeAlbumName(album.title) && releaseStillMatches && (album.artist === current?.artist || album.artist === '多位艺人')
          if (enrichmentStillSafe && current?.online?.checkedAt && (!album.online?.checkedAt || current.online.checkedAt > album.online.checkedAt)) {
            album.online = current.online
            album._onlineGenres = current._onlineGenres ?? []
            album.description = current.description
            album.descriptionSource = current.descriptionSource
            album.producers = uniqueProducers([...(album.producers ?? []).filter((person) => person.source !== 'MusicBrainz'), ...(current.producers ?? []).filter((person) => person.source === 'MusicBrainz')])
          }
          if (enrichmentStillSafe && current?.introduction?.checkedAt && (!album.introduction?.checkedAt || current.introduction.checkedAt > album.introduction.checkedAt)) {
            album.introduction = current.introduction
            album.description ??= current.description
            album.descriptionSource ??= current.descriptionSource
          }
        }
        this.index = { version: 1, albumIdentityVersion: 1, albums: nextAlbums, roots: nextRoots, scannedAt: timestamp() }
        await this.saveIndex()
        this.scanStatus.finishedAt = timestamp()
      } catch (error) {
        this.scanStatus.error = error.message
      } finally {
        this.scanStatus.phase = this.scanStatus.error ? 'error' : 'done'
        this.scanStatus.running = false
        this.scanPromise = null
        this.onChange()
      }
      // MusicBrainz enrichment has been retired.
      return this.snapshot()
    })()
    return this.scanPromise
  }

  async readAlbum(root, entry, previous) {
    const id = albumEntryId(entry)
    let fileCover
    if (entry.cover) {
      const stat = await fs.stat(entry.cover)
      fileCover = { path: entry.cover, mime: imageMime(entry.cover), version: hash(`${entry.cover}:${stat.size}:${stat.mtimeMs}`), embedded: false }
    }
    // A single owns its embedded artwork; a matching image is only a fallback.
    let cover = entry.singleFile ? undefined : fileCover
    const tracks = []
    for (const file of entry.tracks) {
      this.scanStatus.currentFile = path.basename(file)
      const stat = await fs.stat(file)
      const fingerprint = `${stat.size}:${stat.mtimeMs}`
      if(path.extname(file).toLowerCase()==='.iso'){
        try{
          const info=await this.sacd.inspect(file);
          for(const item of info.tracks){const trackId=`track-${hash(pathKey(file)+'#sacd:'+item.number)}`;tracks.push({id:trackId,albumId:id,title:item.title,artist:isPlaceholderArtist(info.artist)?(artistFromFolder(entry.folder)||artistFromKnownAlbum(info.title,path.basename(entry.folder))||artistFromFolderName(entry.folder)||info.artist):info.artist,trackNumber:item.number,discNumber:1,duration:item.duration,format:'SACD ISO',codec:info.codec,sampleRate:2822400,numberOfChannels:info.channels,bitsPerSample:1,lossless:true,browserPlayable:false,audioUrl:`/api/audio/${trackId}`,relativePath:path.relative(root,file)+` · ${String(item.number).padStart(2,'0')}`,_path:file,_sacdTrack:item.number,_fingerprint:fingerprint,_metadataVersion:METADATA_VERSION,_singleFile:false,_albumFallback:info.title,_coverResolved:true,_common:{album:info.title,albumartist:info.artist,genres:[],producers:[],comments:[]},offline:false})}
        }catch(error){const trackId=`track-${hash(pathKey(file))}`;tracks.push({id:trackId,albumId:id,title:path.parse(file).name,artist:artistFromFolder(entry.folder)||artistFromFolderName(entry.folder)||'未知艺术家',duration:0,format:'SACD ISO',readError:error.message,browserPlayable:false,audioUrl:`/api/audio/${trackId}`,relativePath:path.relative(root,file),_path:file,_fingerprint:fingerprint,_metadataVersion:METADATA_VERSION,_common:{genres:[],producers:[],comments:[],metadataError:error.message},offline:false})}
        this.scanStatus.completed++;this.scanStatus.parsed++;continue;
      }
      const old = previous?.tracks.get(pathKey(file))
      if (old?._cueStart === undefined && old?._fingerprint === fingerprint && old._metadataVersion === METADATA_VERSION && (cover || old._coverResolved === true) && old.duration > 0 && !old._common?.metadataError && (old._riffTextRead === 2 || path.extname(file).toLowerCase()!=='.wav') && (old._cueMetadataRead || !['.flac','.ape','.wv'].includes(path.extname(file).toLowerCase()))) {
        tracks.push({ ...old, albumId: id, offline: false })
        if (old._embeddedCover && !cover?.embedded) cover = old._embeddedCover
        this.scanStatus.completed++; this.scanStatus.cached++
        continue
      }
      this.scanStatus.parsed++
      let metadata
      let metadataError
      try {
        metadata = path.extname(file).toLowerCase()==='.tta' ? await probeAudio(file) : await this.parseFile(file, { duration: true, skipCovers: false })
      } catch (error) { metadataError = error.message; metadata = { common: {}, format: {} } }
      if (!(metadata.format?.duration > 0) && path.extname(file).toLowerCase() !== '.tta') {
        try {
          const fallback = await probeAudio(file)
          metadata = { ...metadata, common: { ...fallback.common, ...metadata.common }, format: { ...metadata.format, ...fallback.format } }
          metadataError = undefined
        } catch (error) { metadataError ||= error.message }
      }
      metadata = repairRiffMetadata(metadata)
      const common = metadata.common ?? {}
      let embedded = null
      {
        const picture = common.picture?.find((image) => /front/i.test(image.type ?? '')) ?? common.picture?.[0]
        if (picture?.data?.length && picture.data.length < 30 * 1024 * 1024) {
          const mime = picture.format === 'image/jpg' ? 'image/jpeg' : picture.format
          const extension = ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' })[mime]
          if (extension) {
            const version = hash(picture.data)
            const target = path.join(this.dataDir, 'artwork', `${version}${extension}`)
            await fs.mkdir(path.dirname(target), { recursive: true })
            if (!(await exists(target))) await fs.writeFile(target, picture.data, { mode: 0o600 })
            embedded = { path: target, mime, version, embedded: true }
            if (!cover?.embedded) cover = embedded
          }
        }
      }
      const extension = path.extname(file).toLowerCase()
      const trackId = `track-${hash(file)}`
      // 标签缺歌手时，用目录名（常见为“歌手 - 专辑”）补上，避免整张专辑显示“未知艺术家”。
      const albumFallbackTitle = fallbackAlbumTitle(root, entry.folder)
      const folderName = entry.folder ? path.basename(entry.folder) : ''
      const albumArtistFallback = artistFromFolder(entry.folder) || artistFromKnownAlbum(albumFallbackTitle, text(common.album), folderName) || artistFromTitle(albumFallbackTitle)
      const taggedTitle = text(common.title)
      // 标签是编码损坏的乱码时，文件名（去掉曲序号）比损坏的标签可靠，且必须与修好的文本对得上。
      const stemTitle = stripTrackNumber(path.parse(file).name)
      const damagedTag = isGarbledTagText(common.title)
      // 标签损坏时修出来的字也可能是错的（“»¨”既能解成 EUC-JP 的“雑”也能解成 GBK 的“花”），
      // 文件名是作者自己起的，优先级更高；纯数字文件名除外。
      const usableStem = stemTitle && /[\p{L}]/u.test(stemTitle) && !/^\d+$/.test(stemTitle)
      const trackTitle = damagedTag && usableStem
        ? stemTitle
        : (taggedTitle || stemTitle || path.parse(file).name)
      let trackArtist = text(common.artist) || text(common.albumartist)
      // 有些标签把同名歌名写进了歌手字段（“Symphony N… 1”），这种等同于没有歌手。
      if (trackArtist && (trackArtist === taggedTitle || trackArtist === trackTitle)) trackArtist = ''
      // 依次尝试：标签 → 目录名里的“歌手 - 专辑” → 已核实的专辑 → 曲名里的“歌手 - 歌名” → 目录名本身。
      const resolvedArtist = isPlaceholderArtist(trackArtist)
        ? (albumArtistFallback || artistFromTrackTitle(trackTitle) || artistFromFolderName(entry.folder) || trackArtist || '未知艺术家')
        : trackArtist
      const discPrefix = path.basename(file).match(/^(\d{1,2})[-_](\d{1,3})(?:[\s._-]|$)/)
      const folderDisc = path.basename(path.dirname(file)).match(/^(?:cd|disc|disk|盘)\s*0*(\d{1,2})$/i)
      const discNumber = numberOrUndefined(common.disk?.no) ?? (discPrefix ? numberOrUndefined(Number(discPrefix[1])) : undefined) ?? (folderDisc ? numberOrUndefined(Number(folderDisc[1])) : undefined)
      const trackNumber = numberOrUndefined(common.track?.no) ?? (discPrefix ? numberOrUndefined(Number(discPrefix[2])) : undefined)
      const replayGain = extractReplayGain(metadata)
      tracks.push({
        id: trackId, albumId: id, title: trackTitle,
        artist: resolvedArtist,
        trackNumber, discNumber,
        duration: Number.isFinite(metadata.format?.duration) ? metadata.format.duration : 0,
        format: extension.slice(1).toUpperCase(), codec: metadata.format?.codec,
        bitsPerSample: numberOrUndefined(metadata.format?.bitsPerSample), sampleRate: numberOrUndefined(metadata.format?.sampleRate),
        bitrate: numberOrUndefined(metadata.format?.bitrate), numberOfChannels: numberOrUndefined(metadata.format?.numberOfChannels),
        lossless: typeof metadata.format?.lossless === 'boolean' ? metadata.format.lossless : undefined,
        ...(replayGain ? { replayGain } : {}),
        browserPlayable: BROWSER_EXTENSIONS.has(extension), audioUrl: `/api/audio/${trackId}`,
        relativePath: path.relative(root, file),
        _path: file, _fingerprint: fingerprint, _metadataVersion: METADATA_VERSION,
        _cueMetadataRead: true,
        _riffTextRead: 2,
        _embeddedCue: [...new Set(Object.values(metadata.native ?? {}).flat().filter(tag => /^CUESHEET$/i.test(tag.id) && typeof tag.value === 'string' && tag.value.length <= 1024 * 1024).map(tag => tag.value))],
        _singleFile: !!entry.singleFile, _albumFallback: entry.singleFile ? path.parse(file).name : fallbackAlbumTitle(root, entry.folder),
        _coverResolved: !entry.cover || !!entry.singleFile, offline: false,
        _common: {
          album: text(common.album), albumartist: text(common.albumartist), year: numberOrUndefined(common.year),
          genres: unique((common.genre ?? []).map(text)), producers: unique((common.producer ?? []).map(text)),
          releaseId: firstString(common.musicbrainz_albumid), releaseGroupId: firstString(common.musicbrainz_releasegroupid),
          discTotal: numberOrUndefined(common.disk?.of), discNumberSource: common.disk?.no ? 'tag' : discPrefix ? 'filename' : undefined,
          comments: (common.comment ?? []).map((comment) => typeof comment === 'string' ? comment : text(comment.text)).filter(Boolean),
          ...(metadataError ? { metadataError } : {}),
        },
        _embeddedCover: cover && !embedded ? undefined : embedded,
      })
      this.scanStatus.completed++
    }
    const splitTracks=await cueTracks(tracks,entry.folder);tracks.splice(0,tracks.length,...splitTracks)
    cover ??= fileCover
    tracks.sort((a, b) => (a.discNumber ?? 1) - (b.discNumber ?? 1) || (a.trackNumber ?? 9999) - (b.trackNumber ?? 9999) || a.relativePath.localeCompare(b.relativePath, 'zh-CN', { numeric: true }))
    const first = tracks[0]
    const localGenres = unique(tracks.flatMap((track) => track._common.genres))
    const releaseId = tracks.map((track) => track._common.releaseId).find((value) => MBID.test(value))
    const releaseGroupId = tracks.map((track) => track._common.releaseGroupId).find((value) => MBID.test(value))
    const title = first?._cueNumber ? first._common.album || fallbackAlbumTitle(root,entry.folder) : entry.singleFile ? first?.title || path.parse(entry.singleFile).name : first?._common.album || fallbackAlbumTitle(root, entry.folder)
    const albumArtistRaw = entry.singleFile ? first?.artist : first?._common.albumartist || first?.artist
    // 专辑级歌手写的是“未知艺术家”时，用已纠正的曲目歌手或目录名代替。
    const artist = isPlaceholderArtist(albumArtistRaw)
      ? (first?.artist || artistFromFolder(entry.folder) || artistFromFolderName(entry.folder) || '未知艺术家')
      : albumArtistRaw
    return {
      id, title, artist, year: first?._common.year,
      discCount: Math.max(1, ...tracks.map((track) => track._common.discTotal ?? track.discNumber ?? 1)),
      localNote: unique(tracks.flatMap((track) => track._common.comments ?? [])).join('\n') || undefined,
      description: undefined, descriptionSource: undefined, introduction: undefined,
      genreId: 'unclassified', rawGenres: localGenres,
      folder: entry.folder, tracks, offline: false,
      producers: uniqueProducers(tracks.flatMap((track) => track._common.producers.map((name) => ({ name, role: 'producer', source: 'local', trackTitle: track.title })))),
      online: { status: 'unqueried', releaseId, releaseGroupId },
      _root: root, _roots: [root], _sourceEntryId: id, _folderPath: entry.folder,
      _cover: cover, _coverRoot: cover ? (cover.embedded ? undefined : root) : undefined, _localGenres: localGenres,
      _onlineGenres: [],
    }
  }

  trackRecord(id) {
    for (const album of this.index.albums) {
      const track = album.tracks.find((entry) => entry.id === id)
      if (!track || !track._path) continue
      const root = this.config.roots.find((candidate) => pathIsWithin(candidate, track._path))
      if (root) return {
        track: publicTrack(track), albumId: album.id, albumTitle: album.title,
        rootPath: root, relativePath: path.relative(root, trackReferencePath(track)), offline: !!track.offline,
      }
    }
    return null
  }

  resolveTrackReferences(references) {
    const indexed = new Map()
    for (const album of this.index.albums) for (const track of album.tracks) {
      if (!track._path) continue
      const rootPath = this.config.roots.find((root) => pathIsWithin(root, track._path))
      if (!rootPath) continue
      indexed.set(pathKey(trackReferencePath(track)), {
        track: publicTrack(track), albumId: album.id, albumTitle: album.title,
        rootPath, relativePath: path.relative(rootPath, trackReferencePath(track)), offline: !!track.offline,
      })
    }
    return references.map((reference) => {
      if (!reference || typeof reference.rootPath !== 'string' || typeof reference.relativePath !== 'string' || path.isAbsolute(reference.relativePath)) return null
      const root = this.config.roots.find((candidate) => pathKey(candidate) === pathKey(reference.rootPath))
      if (!root) return null
      const absolute = path.resolve(root, reference.relativePath)
      if (!pathIsWithin(root, absolute)) return null
      return indexed.get(pathKey(absolute)) ?? null
    })
  }

  trackPath(id) {
    for (const album of this.index.albums) {
      const track = album.tracks.find((entry) => entry.id === id)
      if (!track || track.offline || !track._path || excludedFromScan(track._path)) continue
      const root = this.config.roots.find((candidate) => pathIsWithin(candidate, track._path))
      if (root) return { path: track._path, root, codec: track.codec, duration:track.duration,sampleRate:track.sampleRate,numberOfChannels:track.numberOfChannels,sacdTrack:track._sacdTrack,cueStart:track._cueStart,cueNumber:track._cueNumber,cueShared:!!track._cueNumber && album.tracks.filter(t=>t._path===track._path).length>1,trackId:track.id }
    }
    return null
  }

  trackFile(id) {
    const location = this.trackPath(id)
    return location ? { ...location, mime: audioMime(location.path), allowedRoot: location.root } : null
  }

  artworkFile(id) {
    const album = this.index.albums.find((entry) => entry.id === id && (entry._roots ?? [entry._root]).some((root) => this.config.roots.includes(root)))
    if (!album?._cover) return null
    if (album._cover.embedded) return { ...album._cover, allowedRoot: this.dataDir }
    const root = this.config.roots.find((candidate) => pathIsWithin(candidate, album._cover.path))
    return root ? { ...album._cover, allowedRoot: root } : null
  }

  async enrich() { throw Object.assign(new Error('MusicBrainz 功能已移除'), {status:410}) }

  async updateIntroductions({ albumIds, force = false } = {}) {
    if (this.introductionsPromise) return this.introductionsPromise
    if (albumIds !== undefined && (!Array.isArray(albumIds) || albumIds.length > 10000 || albumIds.some((id) => typeof id !== 'string'))) throw new Error('albumIds 必须是专辑 ID 数组')
    if (typeof force !== 'boolean') throw new Error('force 必须为布尔值')
    const selected = this.index.albums.filter((album) => {
      if (!(album._roots ?? [album._root]).some((root) => this.config.roots.includes(root)) || album._enrichmentSafe === false || (albumIds && !albumIds.includes(album.id))) return false
      if (force) return true
      if (album.description && album.descriptionSource?.url) return false
      const cached = album.introduction
      return !cached || cached.status === 'error' || !cached.checkedAt || Date.now() - Date.parse(cached.checkedAt) > 7 * 86400_000
    }).map((album) => ({ id: album.id, title: album.title, artist: album.artist, year: album.year }))
    this.introductionsStatus = { running: true, completed: 0, total: selected.length, updated: 0, notFound: 0, failed: 0 }
    this.introductionsPromise = (async () => {
      await Promise.resolve()
      let consecutiveFailures = 0
      try {
        for (const album of selected) {
          this.introductionsStatus.currentAlbum = album.title
          this.onChange()
          let result
          try { result = await this.introductionProvider.lookup(album) }
          catch (error) { result = { status: 'error', checkedAt: timestamp(), error: error.message } }
          if (!['matched', 'not-found', 'uncertain', 'error'].includes(result?.status)) result = { status: 'error', checkedAt: timestamp(), error: '专辑介绍来源返回无效状态' }
          const current = this.index.albums.find((entry) => entry.id === album.id)
          if (current && current.title === album.title && current.artist === album.artist && current.year === album.year) {
            current.introduction = { status: result.status, checkedAt: result.checkedAt ?? timestamp(), ...(result.error ? { error: result.error } : {}), ...(result.candidateUrl ? { candidateUrl: result.candidateUrl } : {}) }
            if (result.status === 'matched' && result.description && result.descriptionSource?.url) {
              current.description = result.description
              current.descriptionSource = result.descriptionSource
              this.introductionsStatus.updated += 1
            } else if (result.status === 'error' || result.status === 'matched') {
              current.introduction.status = 'error'
              current.introduction.error ||= '来源未提供可引用的专辑介绍'
              this.introductionsStatus.failed += 1
            } else this.introductionsStatus.notFound += 1
          }
          this.introductionsStatus.completed += 1
          if (result.status === 'error') {
            consecutiveFailures += 1
            this.introductionsStatus.error = result.error
          } else consecutiveFailures = 0
          await this.saveIndex()
          this.onChange()
          if (consecutiveFailures >= 3 && this.introductionsStatus.completed < selected.length) {
            this.introductionsStatus.error = `百科来源连续 3 次访问失败，已暂停剩余 ${selected.length - this.introductionsStatus.completed} 张，避免重复超时。${result.error ?? ''}`
            break
          }
        }
      } catch (error) { this.introductionsStatus.error = `更新未完成：${error.message}` }
      finally {
        this.introductionsStatus.running = false
        delete this.introductionsStatus.currentAlbum
        this.introductionsPromise = null
        this.onChange()
      }
      return this.snapshot()
    })()
    return this.introductionsPromise
  }


}

function uniqueProducers(producers) {
  const seen = new Set()
  return producers.filter((producer) => {
    const key = `${producer.name}:${producer.role}:${producer.trackTitle ?? ''}:${producer.source}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

