import path from 'node:path'
import { promises as fs } from 'node:fs'
import { writeJsonAtomic } from './music-library.mjs'
import { validateAppearance } from './playlists.mjs'

const MAX_FAVORITES = 20000
const DEFAULT_FAVORITES_APPEARANCE = { version: 1, variantId: 'B03' }

function defaultData() {
  return { version: 1, items: [], appearance: { ...DEFAULT_FAVORITES_APPEARANCE } }
}

function safeAppearance(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_FAVORITES_APPEARANCE }
  try {
    const validated = validateAppearance(raw)
    return validated.variantId ? validated : { ...DEFAULT_FAVORITES_APPEARANCE, ...validated }
  } catch {
    return { ...DEFAULT_FAVORITES_APPEARANCE }
  }
}

export class FavoritesStore {
  constructor({ dataDir }) {
    this.dataDir = path.resolve(dataDir)
    this.file = path.join(this.dataDir, 'favorites.json')
    this.data = defaultData()
    this.writeChain = Promise.resolve()
  }

  async init() {
    await fs.mkdir(this.dataDir, { recursive: true })
    try {
      const raw = JSON.parse(await fs.readFile(this.file, 'utf8'))
      const seen = new Set()
      const items = []
      if (Array.isArray(raw?.items)) {
        for (const entry of raw.items) {
          const trackId = typeof entry?.trackId === 'string' ? entry.trackId.trim() : ''
          if (!trackId || trackId.length > 128 || seen.has(trackId)) continue
          seen.add(trackId)
          items.push({
            trackId,
            addedAt: Number.isFinite(entry.addedAt) && entry.addedAt > 0 ? Math.floor(entry.addedAt) : Date.now(),
          })
          if (items.length >= MAX_FAVORITES) break
        }
      }
      this.data = { version: 1, items, appearance: safeAppearance(raw?.appearance) }
    } catch (error) {
      if (error.code !== 'ENOENT') this.data = defaultData()
    }
    return this
  }

  persist() {
    const snapshot = {
      version: 1,
      items: this.data.items.map((item) => ({ ...item })),
      appearance: { ...this.data.appearance },
    }
    this.writeChain = this.writeChain
      .catch(() => {})
      .then(() => writeJsonAtomic(this.file, snapshot))
    return this.writeChain
  }

  snapshot() {
    return {
      version: 1,
      items: this.data.items.map((item) => ({ ...item })),
      appearance: { ...this.data.appearance },
    }
  }

  async setAppearance(value) {
    const validated = validateAppearance(value)
    this.data.appearance = validated.variantId
      ? validated
      : { ...this.data.appearance, ...validated }
    await this.persist()
    return this.snapshot()
  }

  async add(trackId) {
    const clean = typeof trackId === 'string' ? trackId.trim() : ''
    if (!clean || clean.length > 128) throw Object.assign(new Error('无效的歌曲 ID'), { status: 400 })
    if (!this.data.items.some((item) => item.trackId === clean)) {
      this.data.items.unshift({ trackId: clean, addedAt: Date.now() })
      if (this.data.items.length > MAX_FAVORITES) this.data.items.length = MAX_FAVORITES
      await this.persist()
    }
    return this.snapshot()
  }

  async remove(trackId) {
    const clean = typeof trackId === 'string' ? trackId.trim() : ''
    const before = this.data.items.length
    this.data.items = this.data.items.filter((item) => item.trackId !== clean)
    if (this.data.items.length !== before) await this.persist()
    return this.snapshot()
  }
}
