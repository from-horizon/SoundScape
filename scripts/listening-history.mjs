import path from 'node:path'
import { promises as fs } from 'node:fs'
import { writeJsonAtomic } from './music-library.mjs'

const MAX_EVENTS = 20000

function defaultData() {
  return { version: 1, legacyImported: false, events: [] }
}

function sanitizeEvent(item) {
  if (!item || typeof item !== 'object') return null
  const trackId = typeof item.trackId === 'string' ? item.trackId.trim() : ''
  if (!trackId || trackId.length > 128) return null
  const playedAt = Number.isFinite(item.playedAt) && item.playedAt > 0
    ? Math.floor(item.playedAt)
    : Date.now()
  const listenedSeconds = Number.isFinite(item.listenedSeconds) && item.listenedSeconds >= 0
    ? Math.min(86400, Math.round(item.listenedSeconds))
    : 0
  return { trackId, playedAt, listenedSeconds }
}

export class ListeningHistoryStore {
  constructor({ dataDir }) {
    this.dataDir = path.resolve(dataDir)
    this.file = path.join(this.dataDir, 'listening-history.json')
    this.data = defaultData()
    this.writeChain = Promise.resolve()
  }

  async init() {
    await fs.mkdir(this.dataDir, { recursive: true })
    try {
      const raw = JSON.parse(await fs.readFile(this.file, 'utf8'))
      const events = Array.isArray(raw?.events)
        ? raw.events.map(sanitizeEvent).filter(Boolean).slice(0, MAX_EVENTS)
        : []
      this.data = {
        version: 1,
        legacyImported: raw?.legacyImported === true,
        events,
      }
    } catch (error) {
      if (error.code !== 'ENOENT') this.data = defaultData()
    }
    return this
  }

  persist() {
    const snapshot = {
      version: 1,
      legacyImported: this.data.legacyImported,
      events: this.data.events.map((e) => ({ ...e })),
    }
    this.writeChain = this.writeChain
      .catch(() => {})
      .then(() => writeJsonAtomic(this.file, snapshot))
    return this.writeChain
  }

  snapshot() {
    return {
      version: 1,
      legacyImported: this.data.legacyImported,
      events: this.data.events.map((e) => ({ ...e })),
    }
  }

  async record(input) {
    const event = sanitizeEvent(input)
    if (!event) throw Object.assign(new Error('无效的播放记录'), { status: 400 })
    this.data.events.unshift(event)
    if (this.data.events.length > MAX_EVENTS) this.data.events.length = MAX_EVENTS
    await this.persist()
    return event
  }

  async importLegacy(items) {
    if (this.data.legacyImported) return { imported: 0, total: this.data.events.length }
    const clean = Array.isArray(items) ? items.map(sanitizeEvent).filter(Boolean) : []
    this.data.legacyImported = true
    if (clean.length) {
      const existingKeys = new Set(this.data.events.map((e) => `${e.trackId}:${e.playedAt}`))
      let added = 0
      for (const item of clean) {
        const key = `${item.trackId}:${item.playedAt}`
        if (existingKeys.has(key)) continue
        existingKeys.add(key)
        this.data.events.push(item)
        added += 1
      }
      this.data.events.sort((a, b) => b.playedAt - a.playedAt)
      if (this.data.events.length > MAX_EVENTS) this.data.events.length = MAX_EVENTS
      await this.persist()
      return { imported: added, total: this.data.events.length }
    }
    await this.persist()
    return { imported: 0, total: this.data.events.length }
  }

  async clear() {
    this.data.events = []
    this.data.legacyImported = true
    await this.persist()
    return this.snapshot()
  }
}
