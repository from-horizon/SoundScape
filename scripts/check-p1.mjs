import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { parseFile } from 'music-metadata'
import { MusicPlayer } from '../src/music-player.ts'
import {
  buildLibrarySearchIndex,
  findArtistProfile,
  searchLibrary,
  splitArtists,
} from '../src/soundscape/library-search.ts'
import {
  filterHistoryByRange,
  recordThresholdSeconds,
  summarizeHistory,
} from '../src/soundscape/listening-stats.ts'
import { ListeningHistoryStore } from './listening-history.mjs'
import { FavoritesStore } from './favorites.mjs'
import { createMusicServer } from './music-server.mjs'
import { decoderPath } from './audio-compat.mjs'
import { writeTrackTags } from './track-tags.mjs'

function makeWav() {
  const wav = Buffer.alloc(44)
  wav.write('RIFF', 0); wav.writeUInt32LE(36, 4); wav.write('WAVE', 8)
  wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22); wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(88200, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(0, 40)
  return wav
}

// Valid minimal 1x1 PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

test('P1-1: multi-artist split, library search ranking, and artist profile lookup', () => {
  assert.deepEqual(splitArtists('周杰伦 / 费玉清'), ['周杰伦', '费玉清'])
  assert.deepEqual(splitArtists('Daft Punk feat. Pharrell Williams'), ['Daft Punk', 'Pharrell Williams'])
  assert.deepEqual(splitArtists('未知艺术家'), [])

  const albums = [
    {
      id: 'alb-1',
      title: 'Night Drive',
      artist: 'Kavinsky',
      genreId: 'electronic',
      rawGenres: [],
      folder: 'Night Drive',
      producers: [],
      offline: false,
      tracks: [
        { id: 't1', albumId: 'alb-1', title: 'Nightcall', artist: 'Kavinsky', duration: 258, format: 'FLAC', browserPlayable: true, audioUrl: '/api/audio/t1', relativePath: 'Night Drive/01.flac' },
        { id: 't2', albumId: 'alb-1', title: 'Midnight City', artist: 'Kavinsky / Guest', duration: 200, format: 'FLAC', browserPlayable: true, audioUrl: '/api/audio/t2', relativePath: 'Night Drive/02.flac' },
      ],
    },
  ]
  const index = buildLibrarySearchIndex(albums)
  const hit = searchLibrary(index, 'night')
  assert.equal(hit.tracks[0].id, 't1', 'title prefix match ranks above substring match')
  assert.equal(hit.tracks.length, 2)

  const artistHit = searchLibrary(index, 'kav')
  assert.equal(artistHit.artists.length, 1)
  assert.equal(artistHit.artists[0].name, 'Kavinsky')
  assert.equal(findArtistProfile(index, 'Kavinsky / Guest')?.name, 'Kavinsky')
})

test('P1-2 & P1-3: batch audit, local cover/LRC import with overwrite guard, persistent history & favorites', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'soundscape-p1-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const dataDir = path.join(dir, 'data')
  const root = path.join(dir, 'music')
  const albumDir = path.join(root, 'My Album')
  await fs.mkdir(albumDir, { recursive: true })
  await fs.writeFile(path.join(albumDir, '01 First Song.wav'), makeWav())
  await fs.writeFile(path.join(albumDir, '02 Second Song.wav'), makeWav())

  const { server, store } = await createMusicServer({
    dataDir,
    defaultRoots: [root],
    autoScan: false,
  })
  await store.scan()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}`

  const lib = await (await fetch(`${base}/api/library`)).json()
  assert.equal(lib.albums.length, 1)
  const album = lib.albums[0]
  const track1 = album.tracks[0]
  const track2 = album.tracks[1]

  // Batch metadata audit
  const batchRes = await (await fetch(`${base}/api/metadata-check/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackIds: [track1.id, track2.id] }),
  })).json()
  assert.equal(batchRes.count, 2)
  assert.equal(batchRes.results[track1.id].status, 'missing')

  // Local cover import rejects invalid image bytes
  const badCover = await fetch(`${base}/api/local-assets/cover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ albumId: album.id, contentBase64: Buffer.from('not-an-image').toString('base64') }),
  })
  assert.equal(badCover.status, 400)

  // Local cover import saves cover.png, blocks overwrite without confirmation, then overwrites with backup
  const coverOk = await fetch(`${base}/api/local-assets/cover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ albumId: album.id, contentBase64: TINY_PNG.toString('base64') }),
  })
  assert.equal(coverOk.status, 200)
  const coverData = await coverOk.json()
  assert.equal(coverData.fileName, 'cover.png')
  assert.match(coverData.coverUrl, /^\/api\/artwork\//)

  const coverDup = await fetch(`${base}/api/local-assets/cover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ albumId: album.id, contentBase64: TINY_PNG.toString('base64') }),
  })
  assert.equal(coverDup.status, 409)
  assert.equal((await coverDup.json()).exists, true)

  const coverOverwrite = await fetch(`${base}/api/local-assets/cover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ albumId: album.id, contentBase64: TINY_PNG.toString('base64'), overwrite: true }),
  })
  assert.equal(coverOverwrite.status, 200)

  // Local lyrics original + translation import and readback
  const lrcOk = await fetch(`${base}/api/local-assets/lyrics`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackId: track1.id, kind: 'original', content: '[00:01.00]Hello world' }),
  })
  assert.equal(lrcOk.status, 200)
  const zhOk = await fetch(`${base}/api/local-assets/lyrics`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackId: track1.id, kind: 'translation', content: '[00:01.00]你好世界' }),
  })
  assert.equal(zhOk.status, 200)
  const lyricsRead = await (await fetch(`${base}/api/lyrics/${track1.id}`)).json()
  assert.equal(lyricsRead.found, true)
  assert.match(lyricsRead.text, /Hello world/)
  assert.match(lyricsRead.translation, /你好世界/)

  // Persistent listening history records multiple plays of same track
  const now = Date.now()
  await fetch(`${base}/api/history`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackId: track1.id, playedAt: now - 1000, listenedSeconds: 45 }),
  })
  await fetch(`${base}/api/history`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackId: track1.id, playedAt: now, listenedSeconds: 60 }),
  })
  const hist = await (await fetch(`${base}/api/history`)).json()
  assert.equal(hist.events.length, 2, 'repeated plays must both be recorded')

  const reloadedHist = await new ListeningHistoryStore({ dataDir }).init()
  assert.equal(reloadedHist.snapshot().events.length, 2)

  // Favorites add/remove & reload
  await fetch(`${base}/api/favorites`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trackId: track1.id }),
  })
  const fav1 = await (await fetch(`${base}/api/favorites`)).json()
  assert.equal(fav1.items.length, 1)
  assert.equal(fav1.appearance?.variantId, 'B03')
  const favStyleRes = await fetch(`${base}/api/favorites/appearance`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: 1, variantId: 'D05' }),
  })
  assert.equal(favStyleRes.status, 200)
  assert.equal((await favStyleRes.json()).appearance?.variantId, 'D05')
  const favBadStyle = await fetch(`${base}/api/favorites/appearance`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: 1, variantId: 'A06' }),
  })
  assert.equal(favBadStyle.status, 400)
  const reloadedFav = await new FavoritesStore({ dataDir }).init()
  assert.equal(reloadedFav.snapshot().items[0].trackId, track1.id)
  assert.equal(reloadedFav.snapshot().appearance?.variantId, 'D05')
  await fetch(`${base}/api/favorites/${track1.id}`, { method: 'DELETE' })
  const fav2 = await (await fetch(`${base}/api/favorites`)).json()
  assert.equal(fav2.items.length, 0)
})

test('P1-3: listening stats range filtering, threshold, and play count aggregation', () => {
  assert.equal(recordThresholdSeconds(240), 30)
  assert.equal(recordThresholdSeconds(20), 10)
  assert.equal(recordThresholdSeconds(6), 5)

  const now = Date.UTC(2026, 11, 2)
  const old = now - 45 * 24 * 60 * 60 * 1000
  const events = [
    { trackId: 't1', playedAt: now - 1000, listenedSeconds: 120 },
    { trackId: 't1', playedAt: now - 5000, listenedSeconds: 120 },
    { trackId: 't2', playedAt: old, listenedSeconds: 90 },
  ]
  const monthOnly = filterHistoryByRange(events, 'month', now)
  assert.equal(monthOnly.length, 2)

  const tracks = new Map([
    ['t1', { id: 't1', albumId: 'a1', title: 'Song 1', artist: 'Artist X', duration: 180 }],
    ['t2', { id: 't2', albumId: 'a2', title: 'Song 2', artist: 'Artist Y', duration: 150 }],
  ])
  const albums = new Map([
    ['t1', { id: 'a1', title: 'Album 1', artist: 'Artist X' }],
    ['t2', { id: 'a2', title: 'Album 2', artist: 'Artist Y' }],
  ])
  const summary = summarizeHistory(events, (id) => tracks.get(id), (id) => albums.get(id))
  assert.equal(summary.totalPlays, 3)
  assert.equal(summary.uniqueTracks, 2)
  assert.equal(summary.topTracks[0].track.id, 't1')
  assert.equal(summary.topTracks[0].count, 2)
  assert.equal(summary.topArtists[0].name, 'Artist X')
  assert.equal(summary.topArtists[0].count, 2)
})

test('P1-4: enqueueNext, clearUpcoming, and album/year tag writeback with confirmation', async (t) => {
  const previousAudio = Object.getOwnPropertyDescriptor(globalThis, 'Audio')
  class StubAudio extends EventTarget {
    constructor() { super(); this.paused = true; this.ended = false; this.duration = 120; this.currentTime = 0; this.readyState = 1; this.volume = 1 }
    play() { this.paused = false; this.dispatchEvent(new Event('playing')); return Promise.resolve() }
    pause() { this.paused = true }
    removeAttribute() {}
    load() {}
  }
  Object.defineProperty(globalThis, 'Audio', { configurable: true, writable: true, value: StubAudio })
  t.after(() => {
    if (previousAudio) Object.defineProperty(globalThis, 'Audio', previousAudio)
    else delete globalThis.Audio
  })

  const makeTrack = (id) => ({ id, albumId: 'a1', title: id, artist: 'A', duration: 100, format: 'WAV', browserPlayable: true, audioUrl: `/api/audio/${id}`, relativePath: `${id}.wav` })
  const player = new MusicPlayer({ songFadeEnabled: false })
  t.after(() => player.dispose())
  await player.play('a', [makeTrack('a'), makeTrack('b'), makeTrack('c')])
  player.enqueueNext([makeTrack('c'), makeTrack('d')])
  assert.deepEqual(player.state.queue.map((x) => x.id), ['a', 'c', 'd', 'b'])

  const cleared = player.clearUpcoming()
  assert.equal(cleared, 3)
  assert.deepEqual(player.state.queue.map((x) => x.id), ['a'])
  assert.equal(player.state.currentTrack.id, 'a')

  // Test extended tag writeback (album + year)
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'soundscape-p1-tags-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const run = promisify(execFile)
  const file = path.join(dir, 'sample.flac')
  await run(decoderPath, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', '-metadata', 'title=Init', '-y', file], { windowsHide: true })
  const store = { trackPath: () => ({ path: file, root: dir }), scan: async () => {} }
  await writeTrackTags(store, 't1', {
    title: 'Updated Title',
    artist: 'Updated Artist',
    album: 'Updated Album',
    year: '2025',
    genre: 'Ambient',
    confirm: true,
  })
  const parsed = await parseFile(file)
  assert.equal(parsed.common.title, 'Updated Title')
  assert.equal(parsed.common.artist, 'Updated Artist')
  assert.equal(parsed.common.album, 'Updated Album')
  assert.equal(parsed.common.year, 2025)
  assert.deepEqual(parsed.common.genre, ['Ambient'])
})
