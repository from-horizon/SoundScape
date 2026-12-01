import path from 'node:path'
import { promises as fs } from 'node:fs'
import { writeJsonAtomic } from './music-library.mjs'

const PLAY_MODES = new Set(['order', 'repeat-all', 'repeat-one', 'shuffle'])
const MAX_QUEUE_ITEMS = 5000

function defaultState() {
  return {
    version: 1,
    queueTrackIds: [],
    currentTrackId: null,
    currentTime: 0,
    playMode: 'order',
    updatedAt: null,
  }
}

export function sanitizePlaybackState(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw Object.assign(new Error('播放状态必须是对象'), { status: 400 })
  }
  const rawQueue = Array.isArray(input.queueTrackIds) ? input.queueTrackIds : []
  const seen = new Set()
  const queueTrackIds = []
  for (const id of rawQueue) {
    if (typeof id !== 'string') continue
    const trimmed = id.trim()
    if (!trimmed || trimmed.length > 128 || seen.has(trimmed)) continue
    seen.add(trimmed)
    queueTrackIds.push(trimmed)
    if (queueTrackIds.length >= MAX_QUEUE_ITEMS) break
  }
  const currentTrackId =
    typeof input.currentTrackId === 'string' && input.currentTrackId.trim().length > 0 && input.currentTrackId.trim().length <= 128
      ? input.currentTrackId.trim()
      : null
  const currentTime =
    Number.isFinite(input.currentTime) && input.currentTime >= 0
      ? Math.min(86400 * 7, Math.round(input.currentTime * 100) / 100)
      : 0
  const playMode = PLAY_MODES.has(input.playMode) ? input.playMode : 'order'
  return {
    version: 1,
    queueTrackIds,
    currentTrackId,
    currentTime,
    playMode,
    updatedAt: new Date().toISOString(),
  }
}

export class PlaybackStateStore {
  constructor({ dataDir }) {
    this.dataDir = path.resolve(dataDir)
    this.file = path.join(this.dataDir, 'playback-state.json')
    this.state = defaultState()
    this.writeChain = Promise.resolve()
  }

  async init() {
    await fs.mkdir(this.dataDir, { recursive: true })
    try {
      const raw = JSON.parse(await fs.readFile(this.file, 'utf8'))
      this.state = {
        ...sanitizePlaybackState(raw),
        updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : null,
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.state = defaultState()
      }
    }
    return this
  }

  get() {
    return {
      ...this.state,
      queueTrackIds: [...this.state.queueTrackIds],
    }
  }

  save(input) {
    const next = sanitizePlaybackState(input)
    this.state = next
    const snapshot = { ...next, queueTrackIds: [...next.queueTrackIds] }
    this.writeChain = this.writeChain
      .catch(() => {})
      .then(() => writeJsonAtomic(this.file, snapshot))
    return this.writeChain.then(() => this.get())
  }
}
