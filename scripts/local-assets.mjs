import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { localAssetStem } from './local-lyric-names.mjs'
import { inspectTrackMetadata } from './metadata-review.mjs'
import { cacheFolderCoverFile } from './music-library.mjs'

const MAX_COVER_BYTES = 15 * 1024 * 1024
const MAX_LYRIC_BYTES = 1024 * 1024

function pathIsWithin(root, file) {
  const rel = path.relative(path.resolve(root), path.resolve(file))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

export function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    return { ext: '.jpg', mime: 'image/jpeg' }
  }
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { ext: '.png', mime: 'image/png' }
  }
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { ext: '.webp', mime: 'image/webp' }
  }
  return null
}

async function writeFileSafe(target, content, { overwrite = false, dataDir }) {
  let existed = false
  try {
    await fs.access(target)
    existed = true
  } catch {}
  if (existed && !overwrite) {
    throw Object.assign(new Error(`目标文件 ${path.basename(target)} 已存在，请确认是否覆盖`), {
      status: 409,
      exists: true,
      existingName: path.basename(target),
    })
  }
  if (existed && overwrite && dataDir) {
    const backupDir = path.join(dataDir, 'replaced-assets-backup')
    await fs.mkdir(backupDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backupFile = path.join(backupDir, `${stamp}-${path.basename(target)}`)
    await fs.copyFile(target, backupFile).catch(() => {})
  }
  const tmp = `${target}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(tmp, content)
    await fs.rename(tmp, target)
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => {})
  }
}

export async function saveLocalCover(store, body) {
  const { albumId, trackId, contentBase64, overwrite = false } = body ?? {}
  if (typeof contentBase64 !== 'string' || !contentBase64.length) {
    throw Object.assign(new Error('请提供有效的图片内容'), { status: 400 })
  }
  const cleanBase64 = contentBase64.replace(/^data:image\/[^;]+;base64,/i, '')
  const buffer = Buffer.from(cleanBase64, 'base64')
  if (!buffer.length || buffer.length > MAX_COVER_BYTES) {
    throw Object.assign(new Error('封面图片大小必须在 1 字节至 15 MB 之间'), { status: 413 })
  }
  const image = detectImageType(buffer)
  if (!image) {
    throw Object.assign(new Error('仅支持 JPG、PNG 或 WebP 格式的图片文件'), { status: 400 })
  }

  let targetTrackId = typeof trackId === 'string' ? trackId : ''
  let album = albumId ? store.index.albums.find((a) => a.id === albumId) : null
  if (!album && targetTrackId) {
    album = store.index.albums.find((a) => a.tracks.some((t) => t.id === targetTrackId))
  }
  if (!album) throw Object.assign(new Error('专辑或歌曲不存在'), { status: 404 })
  if (!targetTrackId) targetTrackId = album.tracks.find((t) => !t.offline)?.id || ''
  const descriptor = targetTrackId ? store.trackPath(targetTrackId) : null
  if (!descriptor) throw Object.assign(new Error('歌曲文件不可用或目录离线'), { status: 404 })

  const [audioPath, rootPath] = await Promise.all([
    fs.realpath(descriptor.path),
    fs.realpath(descriptor.root),
  ])
  if (!pathIsWithin(rootPath, audioPath)) {
    throw Object.assign(new Error('歌曲已移出配置的音乐目录'), { status: 403 })
  }
  const directory = path.dirname(audioPath)
  const isRootSingle = directory === rootPath || album.tracks.length === 1 && album.tracks[0]._singleFile
  const baseName = isRootSingle ? `${localAssetStem(audioPath, descriptor)}.cover${image.ext}` : `cover${image.ext}`
  const target = path.join(directory, baseName)
  if (!pathIsWithin(rootPath, target)) {
    throw Object.assign(new Error('目标路径超出允许范围'), { status: 403 })
  }

  await writeFileSafe(target, buffer, { overwrite: overwrite === true, dataDir: store.dataDir })
  const stat = await fs.stat(target)
  const version = createHash('sha256').update(`${target}:${stat.size}:${stat.mtimeMs}`).digest('hex').slice(0, 24)
  // 导入的封面同样缓存进应用数据目录，移动硬盘离线时封面依然可见。
  album._cover = (await cacheFolderCoverFile(store.dataDir, target, stat)) ?? { path: target, mime: image.mime, version, embedded: false }
  album._coverRoot = rootPath
  store.onChange?.()
  await store.saveIndex()
  return {
    ok: true,
    fileName: baseName,
    albumId: album.id,
    coverUrl: `/api/artwork/${album.id}?v=${version}`,
  }
}

export async function saveLocalLyrics(store, body) {
  const { trackId, kind = 'original', content, overwrite = false } = body ?? {}
  if (typeof trackId !== 'string' || !trackId) {
    throw Object.assign(new Error('缺少歌曲 ID'), { status: 400 })
  }
  if (!['original', 'translation'].includes(kind)) {
    throw Object.assign(new Error('歌词类型必须是 original 或 translation'), { status: 400 })
  }
  if (typeof content !== 'string' || !content.trim()) {
    throw Object.assign(new Error('歌词内容不能为空'), { status: 400 })
  }
  const buffer = Buffer.from(content, 'utf8')
  if (buffer.length > MAX_LYRIC_BYTES) {
    throw Object.assign(new Error('LRC 文件不能超过 1 MiB'), { status: 413 })
  }
  const descriptor = store.trackPath(trackId)
  if (!descriptor) throw Object.assign(new Error('歌曲不存在或目录离线'), { status: 404 })
  const [audioPath, rootPath] = await Promise.all([
    fs.realpath(descriptor.path),
    fs.realpath(descriptor.root),
  ])
  if (!pathIsWithin(rootPath, audioPath)) {
    throw Object.assign(new Error('歌曲已移出配置的音乐目录'), { status: 403 })
  }
  const directory = path.dirname(audioPath)
  const stem = localAssetStem(audioPath, descriptor)
  const suffix = kind === 'translation' ? '.zh.lrc' : '.lrc'
  const target = path.join(directory, `${stem}${suffix}`)
  if (!pathIsWithin(rootPath, target)) {
    throw Object.assign(new Error('目标路径超出允许范围'), { status: 403 })
  }

  await writeFileSafe(target, buffer, { overwrite: overwrite === true, dataDir: store.dataDir })
  return { ok: true, fileName: `${stem}${suffix}`, trackId, kind }
}

export async function inspectBatchMetadata(store, qq, trackIds, readLocal) {
  const allIds = Array.isArray(trackIds) && trackIds.length
    ? trackIds.filter((id) => typeof id === 'string')
    : store.index.albums.flatMap((a) => a.tracks.map((t) => t.id))
  const uniqueIds = [...new Set(allIds)]
  const results = {}
  let cursor = 0
  const workers = Array.from({ length: Math.min(8, Math.max(1, uniqueIds.length)) }, async () => {
    while (cursor < uniqueIds.length) {
      const id = uniqueIds[cursor++]
      try {
        results[id] = await inspectTrackMetadata(store, qq, id, readLocal)
      } catch {
        results[id] = { status: 'unavailable', reason: '本地文件暂不可用' }
      }
    }
  })
  await Promise.all(workers)
  return { checkedAt: new Date().toISOString(), count: uniqueIds.length, results }
}
