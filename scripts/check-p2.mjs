import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { MusicPlayer } from '../src/music-player.ts'
import { computeReplayGainLinear, formatGainDb } from '../src/soundscape/replay-gain.ts'
import { MusicLibraryStore } from './music-library.mjs'
import { createMusicServer } from './music-server.mjs'
import { decoderPath } from './audio-compat.mjs'

const near = (a, b, eps = 0.002) => assert.ok(Math.abs(a - b) <= eps, `expected ${a} ≈ ${b}`)

test('P2-1: computeReplayGainLinear applies album/track priority and anti-clipping peak cap', () => {
  const rg = { albumGainDb: -6, albumPeak: 0.9, trackGainDb: 6, trackPeak: 0.8 }
  assert.equal(computeReplayGainLinear(rg, 'off'), 1)
  near(computeReplayGainLinear(rg, 'album'), 10 ** (-6 / 20))
  // +6 dB is ~1.995x linear, but peak 0.8 caps max gain to 1/0.8 = 1.25 to prevent clipping
  near(computeReplayGainLinear(rg, 'track'), 1.25)
  assert.equal(formatGainDb(-6.4), '-6.40 dB')
  assert.equal(formatGainDb(2.5), '+2.50 dB')
})

test('P2-1: MusicPlayer applies ReplayGain volume attenuation and split-track gapless handoff', async (t) => {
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
      this.readyState = 3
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
    pause() { this.paused = true }
    removeAttribute(name) { if (name === 'src') this.src = '' }
    load() {}
  }
  Object.defineProperty(globalThis, 'Audio', { configurable: true, writable: true, value: ControlledAudio })
  t.after(() => {
    if (previousAudio) Object.defineProperty(globalThis, 'Audio', previousAudio)
    else delete globalThis.Audio
  })

  const a = {
    id: 'rg-a',
    albumId: 'alb',
    title: 'A',
    artist: 'Artist',
    duration: 120,
    format: 'FLAC',
    browserPlayable: true,
    audioUrl: '/api/audio/rg-a',
    relativePath: 'a.flac',
    replayGain: { albumGainDb: -6, trackGainDb: -12 },
  }
  const b = {
    id: 'rg-b',
    albumId: 'alb',
    title: 'B',
    artist: 'Artist',
    duration: 120,
    format: 'FLAC',
    browserPlayable: true,
    audioUrl: '/api/audio/rg-b',
    relativePath: 'b.flac',
  }

  const player = new MusicPlayer({ volume: 1, songFadeEnabled: false, replayGainMode: 'album', gaplessEnabled: true })
  t.after(() => player.dispose())
  await player.play(a.id, [a, b])
  near(instances[0].volume, 10 ** (-6 / 20))

  player.setReplayGainMode('track')
  near(instances[0].volume, 10 ** (-12 / 20))

  player.setReplayGainMode('off')
  near(instances[0].volume, 1)

  // Trigger preload and verify gapless handoff schedules before `ended`
  instances[0].currentTime = 119.95
  instances[0].dispatchEvent(new Event('timeupdate'))
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(player.state.currentTrack.id, 'rg-b', 'gapless handoff switches seamlessly before ended event')
  assert.equal(player.state.playing, true)
})

test('P2-1: MusicLibraryStore extracts ReplayGain tags from FLAC files', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'soundscape-p2-rg-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const musicDir = path.join(dir, 'music', 'RG Album')
  await fs.mkdir(musicDir, { recursive: true })
  const file = path.join(musicDir, '01.flac')
  const run = promisify(execFile)
  await run(decoderPath, [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1',
    '-metadata', 'title=RG Song',
    '-metadata', 'REPLAYGAIN_TRACK_GAIN=-5.25 dB',
    '-metadata', 'REPLAYGAIN_TRACK_PEAK=0.95',
    '-metadata', 'REPLAYGAIN_ALBUM_GAIN=-6.10 dB',
    '-y', file,
  ], { windowsHide: true })

  const store = await new MusicLibraryStore({ dataDir: path.join(dir, 'data'), defaultRoots: [path.join(dir, 'music')] }).init()
  await store.scan()
  const track = store.snapshot().albums[0].tracks[0]
  assert.ok(track.replayGain, 'track snapshot exposes replayGain metadata')
  near(track.replayGain.trackGainDb, -5.25)
  near(track.replayGain.trackPeak, 0.95)
  near(track.replayGain.albumGainDb, -6.1)
})

test('P2-2: foobar2000 proxy routes are completely removed and modern now-link CSS has no underline', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'soundscape-p2-clean-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const { server } = await createMusicServer({ dataDir: path.join(dir, 'data'), autoScan: false })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}`

  const statusRes = await fetch(`${base}/api/foobar/status`)
  assert.equal(statusRes.status, 404)
  const playerRes = await fetch(`${base}/api/foobar/player`)
  assert.equal(playerRes.status, 404)

  const css = await fs.readFile(path.resolve('src/soundscape/soundscape.css'), 'utf8')
  assert.match(css, /\.now-link\{[^}]*text-decoration:none/)
  assert.doesNotMatch(css, /\.now-details \.now-link\{[^}]*text-decoration:underline/)
})
