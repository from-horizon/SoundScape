import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { MusicPlayer } from '../src/music-player.ts'
import { bindMediaSession } from '../src/soundscape/media-session.ts'
import {
  defaultSortDirection,
  normalizeSortMode,
  sortAlbums,
} from '../src/soundscape/album-sort.ts'
import { PlaybackStateStore } from './playback-state.mjs'
import { createMusicServer } from './music-server.mjs'

const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() }

function mockAudioEnv(t) {
  const instances = []
  const previousAudio = Object.getOwnPropertyDescriptor(globalThis, 'Audio')
  class ControlledAudio extends EventTarget {
    constructor(src = '') {
      super()
      this.src = src
      this.volume = 1
      this.paused = true
      this.ended = false
      this.duration = 120
      this.currentTime = 0
      this.readyState = 1
      this.playCalls = 0
      instances.push(this)
    }
    play() {
      this.playCalls += 1
      this.paused = false
      this.ended = false
      this.dispatchEvent(new Event('playing'))
      return Promise.resolve()
    }
    pause() {
      if (this.paused) return
      this.paused = true
      this.dispatchEvent(new Event('pause'))
    }
    removeAttribute(name) { if (name === 'src') this.src = '' }
    load() {}
  }
  Object.defineProperty(globalThis, 'Audio', { configurable: true, writable: true, value: ControlledAudio })
  t.after(() => {
    if (previousAudio) Object.defineProperty(globalThis, 'Audio', previousAudio)
    else delete globalThis.Audio
  })
  return { instances }
}

const makeTrack = (id, extra = {}) => ({
  id,
  albumId: 'album-1',
  title: `Track ${id}`,
  artist: 'Artist A',
  duration: 120,
  format: 'FLAC',
  browserPlayable: true,
  relativePath: `${id}.flac`,
  audioUrl: `/api/audio/${id}`,
  ...extra,
})

test('P0-1: repeat-one loops on natural end, advances on manual next, and loops CUE segment', async (t) => {
  const env = mockAudioEnv(t)
  const player = new MusicPlayer({ songFadeEnabled: false, playMode: 'repeat-one' })
  t.after(() => player.dispose())
  const [a, b] = [makeTrack('a'), makeTrack('b')]
  await player.play(a.id, [a, b])
  const firstAudio = env.instances[0]
  firstAudio.ended = true
  firstAudio.dispatchEvent(new Event('ended'))
  await settle()
  assert.equal(player.state.currentTrack.id, 'a')
  assert.equal(player.state.playing, true)

  await player.next()
  assert.equal(player.state.currentTrack.id, 'b')

  // Switching to repeat-one mid contiguous CUE run must loop current CUE track instead of advancing.
  player.setPlayMode('order')
  const ca = makeTrack('ca', { duration: 10, cue: { source: 'sheet', start: 0 } })
  const cb = makeTrack('cb', { duration: 10, cue: { source: 'sheet', start: 10 } })
  await player.play(ca.id, [ca, cb])
  const cueAudio = env.instances.at(-1)
  player.setPlayMode('repeat-one')
  cueAudio.currentTime = 10.2
  cueAudio.dispatchEvent(new Event('timeupdate'))
  assert.equal(player.state.currentTrack.id, 'ca')
  assert.equal(cueAudio.currentTime, 0)
})

test('P0-1: repeat-all wraps on natural end, next, and previous', async (t) => {
  const env = mockAudioEnv(t)
  const player = new MusicPlayer({ songFadeEnabled: false, playMode: 'repeat-all' })
  t.after(() => player.dispose())
  const [a, b, c] = ['a', 'b', 'c'].map((id) => makeTrack(id))
  await player.play(c.id, [a, b, c])
  const lastAudio = env.instances[0]
  lastAudio.ended = true
  lastAudio.dispatchEvent(new Event('ended'))
  await settle()
  assert.equal(player.state.currentTrack.id, 'a')

  await player.previous()
  assert.equal(player.state.currentTrack.id, 'c')

  await player.next()
  assert.equal(player.state.currentTrack.id, 'a')
})

test('P0-1: shuffle pins current track, restores original order, and preserves enqueued/removed tracks', async (t) => {
  mockAudioEnv(t)
  // Deterministic PRNG that reverses indices so shuffle differs from order
  let seed = 0.25
  const player = new MusicPlayer({ songFadeEnabled: false, random: () => (seed = (seed + 0.37) % 1) })
  t.after(() => player.dispose())
  const tracks = ['a', 'b', 'c', 'd', 'e'].map((id) => makeTrack(id))
  await player.play('b', tracks)
  player.setPlayMode('shuffle')
  assert.equal(player.state.queue[0].id, 'b')
  assert.equal(player.state.currentIndex, 0)
  assert.equal(new Set(player.state.queue.map((x) => x.id)).size, 5)

  const f = makeTrack('f')
  player.enqueue([f])
  player.removeQueuedTrack('d')
  player.setPlayMode('order')
  assert.deepEqual(
    player.state.queue.map((x) => x.id),
    ['a', 'b', 'c', 'e', 'f'],
  )
  assert.equal(player.state.currentTrack.id, 'b')
  assert.equal(player.state.currentIndex, 1)
})

test('P0-2: mute toggles audio volume cleanly and unmutes on volume change', async (t) => {
  const env = mockAudioEnv(t)
  const player = new MusicPlayer({ volume: 0.6, songFadeEnabled: false })
  t.after(() => player.dispose())
  await player.play('a', [makeTrack('a')])
  assert.equal(env.instances[0].volume, 0.6)

  assert.equal(player.toggleMute(), true)
  assert.equal(player.state.muted, true)
  assert.equal(env.instances[0].volume, 0)

  assert.equal(player.toggleMute(), false)
  assert.equal(player.state.muted, false)
  assert.equal(env.instances[0].volume, 0.6)

  player.toggleMute()
  player.setVolume(0.35)
  assert.equal(player.state.muted, false)
  assert.equal(env.instances[0].volume, 0.35)
})

test('P0-3: Media Session syncs metadata, state, position and invokes transport handlers', async (t) => {
  mockAudioEnv(t)
  const player = new MusicPlayer({ songFadeEnabled: false })
  t.after(() => player.dispose())
  const handlers = new Map()
  const positions = []
  const fakeSession = {
    metadata: null,
    playbackState: 'none',
    setActionHandler(action, fn) { handlers.set(action, fn) },
    setPositionState(pos) { positions.push(pos) },
  }
  class FakeMetadata {
    constructor(init) { Object.assign(this, init) }
  }
  const binding = bindMediaSession(
    player,
    () => ({ id: 'album-1', title: 'Test Album', artist: 'Artist A', coverUrl: '/api/artwork/album-1' }),
    fakeSession,
    FakeMetadata,
  )
  t.after(() => binding.dispose())

  const [a, b] = [makeTrack('a'), makeTrack('b')]
  await player.play(a.id, [a, b])
  binding.sync(player.state)
  assert.equal(fakeSession.playbackState, 'playing')
  assert.equal(fakeSession.metadata.title, 'Track a')
  assert.equal(fakeSession.metadata.album, 'Test Album')
  assert.equal(fakeSession.metadata.artwork[0].src, '/api/artwork/album-1')
  assert.ok(positions.length >= 1)

  handlers.get('pause')()
  await settle()
  assert.equal(player.state.playing, false)

  handlers.get('play')()
  await settle()
  assert.equal(player.state.playing, true)

  handlers.get('nexttrack')()
  await settle()
  assert.equal(player.state.currentTrack.id, 'b')

  handlers.get('seekto')({ seekTime: 42 })
  assert.equal(player.playbackTime, 42)

  binding.dispose()
  assert.equal(handlers.get('play'), null)
})

test('P0-4: restoreSession restores paused breakpoint and seeks on first play', async (t) => {
  const env = mockAudioEnv(t)
  const player = new MusicPlayer({ songFadeEnabled: false })
  t.after(() => player.dispose())
  const [a, b] = [makeTrack('a'), makeTrack('b')]
  const ok = player.restoreSession({
    queue: [a, b],
    currentTrackId: 'b',
    currentTime: 37.5,
    playMode: 'repeat-all',
  })
  assert.equal(ok, true)
  assert.equal(player.state.transport, 'paused')
  assert.equal(player.state.playing, false)
  assert.equal(player.state.currentTrack.id, 'b')
  assert.equal(player.state.currentTime, 37.5)
  assert.equal(player.state.playMode, 'repeat-all')
  assert.equal(env.instances.length, 0, 'restoreSession must not auto-start audio')

  await player.toggle()
  assert.equal(player.state.playing, true)
  assert.equal(env.instances[0].currentTime, 37.5)
})

test('P0-4 & P0-5: playback-state API persists atomically and root config removal updates snapshot counts', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'soundscape-p0-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const dataDir = path.join(dir, 'data')
  const rootA = path.join(dir, 'music-a')
  const rootB = path.join(dir, 'music-b')
  await fs.mkdir(path.join(rootA, 'Album A'), { recursive: true })
  await fs.mkdir(path.join(rootB, 'Album B'), { recursive: true })
  // Minimal valid 44-byte WAV header
  const wav = Buffer.alloc(44)
  wav.write('RIFF', 0); wav.writeUInt32LE(36, 4); wav.write('WAVE', 8)
  wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22); wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(88200, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(0, 40)
  await fs.writeFile(path.join(rootA, 'Album A', '01.wav'), wav)
  await fs.writeFile(path.join(rootB, 'Album B', '01.wav'), wav)

  const { server, store } = await createMusicServer({
    dataDir,
    defaultRoots: [rootA, rootB],
    autoScan: false,
  })
  await store.scan()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}`

  // Verify playback state PUT/GET + reload from disk
  const putRes = await fetch(`${base}/api/playback-state`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      queueTrackIds: ['track-1', 'track-2', 'track-1'],
      currentTrackId: 'track-2',
      currentTime: 55.25,
      playMode: 'shuffle',
    }),
  })
  assert.equal(putRes.status, 200)
  const saved = await (await fetch(`${base}/api/playback-state`)).json()
  assert.deepEqual(saved.queueTrackIds, ['track-1', 'track-2'])
  assert.equal(saved.currentTrackId, 'track-2')
  assert.equal(saved.currentTime, 55.25)
  assert.equal(saved.playMode, 'shuffle')

  const reloadedStore = await new PlaybackStateStore({ dataDir }).init()
  assert.equal(reloadedStore.get().currentTrackId, 'track-2')

  // Verify root albumCount/trackCount & addedAt, then remove rootB
  const lib1 = await (await fetch(`${base}/api/library`)).json()
  assert.equal(lib1.roots.length, 2)
  assert.equal(lib1.roots[0].albumCount, 1)
  assert.equal(lib1.roots[0].trackCount, 1)
  assert.ok(lib1.albums.every((a) => typeof a.addedAt === 'number' && a.addedAt > 0))

  const cfgRes = await fetch(`${base}/api/library/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roots: [rootA] }),
  })
  assert.equal(cfgRes.status, 200)
  const lib2 = await (await fetch(`${base}/api/library`)).json()
  assert.equal(lib2.roots.length, 1)
  assert.equal(lib2.albums.length, 1)
  // Original file in rootB remains untouched on disk
  await fs.access(path.join(rootB, 'Album B', '01.wav'))
})

test('P0-6: album sorting handles year, addedAt, artist, album, and legacy title mode', () => {
  assert.equal(normalizeSortMode('title'), 'album')
  assert.equal(defaultSortDirection('year'), 'desc')
  assert.equal(defaultSortDirection('added'), 'desc')
  assert.equal(defaultSortDirection('album'), 'asc')

  const albums = [
    { id: '1', title: 'Beta', artist: 'Zed', year: 2010, addedAt: 1000 },
    { id: '2', title: 'Alpha', artist: 'Amy', year: undefined, addedAt: 3000 },
    { id: '3', title: 'Gamma', artist: 'Ben', year: 2024, addedAt: undefined },
  ]
  assert.deepEqual(sortAlbums(albums, 'album', 'asc').map((a) => a.id), ['2', '1', '3'])
  assert.deepEqual(sortAlbums(albums, 'album', 'desc').map((a) => a.id), ['3', '1', '2'])
  assert.deepEqual(sortAlbums(albums, 'artist', 'asc').map((a) => a.id), ['2', '3', '1'])
  assert.deepEqual(sortAlbums(albums, 'year', 'desc').map((a) => a.id), ['3', '1', '2'])
  assert.deepEqual(sortAlbums(albums, 'year', 'asc').map((a) => a.id), ['1', '3', '2'])
  assert.deepEqual(sortAlbums(albums, 'added', 'desc').map((a) => a.id), ['2', '1', '3'])
  assert.deepEqual(sortAlbums(albums, 'added', 'asc').map((a) => a.id), ['1', '2', '3'])
})
