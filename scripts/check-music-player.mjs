import test from 'node:test'
import assert from 'node:assert/strict'
import { MusicPlayer } from '../src/music-player.ts'

const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() }

/** No browser, network, real timers, or actual sound is used by these tests. */
function environment(t) {
  let now = 0
  let nextTimer = 1
  const timers = new Map()
  const instances = []
  const document = new EventTarget()
  const previousAudio = Object.getOwnPropertyDescriptor(globalThis, 'Audio')
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const previousTimeout = globalThis.setTimeout
  const previousClear = globalThis.clearTimeout
  const previousNow = Object.getOwnPropertyDescriptor(performance, 'now')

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
      this.deferred = []
      this.holdPlay = false
      instances.push(this)
    }

    play() {
      this.playCalls += 1
      if (this.holdPlay) {
        this.holdPlay = false
        return new Promise((resolve) => this.deferred.push(() => { this.begin(); resolve() }))
      }
      this.begin()
      return Promise.resolve()
    }

    begin() {
      this.paused = false
      this.dispatchEvent(new Event('playing'))
    }

    resolvePlay() {
      assert.ok(this.deferred.length, 'there must be a held audio play request')
      this.deferred.shift()()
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
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: document })
  Object.defineProperty(performance, 'now', { configurable: true, value: () => now })
  globalThis.setTimeout = (callback, delay = 0) => {
    const id = nextTimer++
    timers.set(id, { callback, at: now + Number(delay) })
    return id
  }
  globalThis.clearTimeout = (id) => timers.delete(id)
  t.after(() => {
    if (previousAudio) Object.defineProperty(globalThis, 'Audio', previousAudio)
    else delete globalThis.Audio
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument)
    else delete globalThis.document
    if (previousNow) Object.defineProperty(performance, 'now', previousNow)
    else delete performance.now
    globalThis.setTimeout = previousTimeout
    globalThis.clearTimeout = previousClear
  })

  return {
    instances,
    gesture: () => document.dispatchEvent(new Event('pointerdown')),
    pendingTimers: () => timers.size,
    async advance(milliseconds) {
      await settle()
      const end = now + milliseconds
      let next
      while ((next = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0])) {
        now = next[1].at
        timers.delete(next[0])
        next[1].callback()
        await settle()
      }
      now = end
      await settle()
    },
  }
}

const track = (id) => ({ id, albumId: 'album-test', title: id, artist: 'Test artist', duration: 120, format: 'WAV', browserPlayable: true, relativePath: `${id}.wav`, audioUrl: `/api/audio/${id}` })

test('drag reorder changes only upcoming tracks and rejects invalid permutations',async t=>{
 environment(t);const player=new MusicPlayer({songFadeEnabled:false});t.after(()=>player.dispose());
 await player.play('a',[track('a'),track('b'),track('c')]);
 assert.equal(player.reorderUpcoming(['c','b']),true);
 assert.deepEqual(player.state.queue.map(t=>t.id),['a','c','b']);assert.equal(player.state.currentTrack.id,'a');assert.equal(player.state.playing,true);
 assert.equal(player.reorderUpcoming(['a','b']),false);assert.equal(player.reorderUpcoming(['b','b']),false);
 assert.deepEqual(player.state.queue.map(t=>t.id),['a','c','b']);
});

test('codec rejection retries the local decoder once and rejects stale source events', async t => {
 const env = environment(t), player = new MusicPlayer({songFadeEnabled:false,bgmEnabled:false})
 const entry = {...track('codec'), compatibilityUrl:'/api/audio/codec?compat=1'}
 await player.play(entry.id,[entry]);const original=env.instances[0]
 original.error={code:4};original.dispatchEvent(new Event('error'));await settle()
 const decoded=env.instances[1];assert.equal(decoded.src,entry.compatibilityUrl);assert.equal(player.transport,'playing')
 original.dispatchEvent(new Event('error'));assert.equal(player.transport,'playing')
 decoded.error={code:4};decoded.dispatchEvent(new Event('error'));await settle()
 assert.equal(env.instances.length,2);assert.match(player.state.error,/本地音频解码失败/)
 player.dispose()
})

test('pausing or switching before a codec error cannot restart the outgoing song', async t => {
 const env=environment(t),player=new MusicPlayer({songFadeEnabled:false,bgmEnabled:false})
 const a={...track('a'),compatibilityUrl:'/api/audio/a?compat=1'},b=track('b')
 await player.play(a.id,[a,b]);const old=env.instances[0]
 await player.toggle();old.error={code:4};old.dispatchEvent(new Event('error'));await settle()
 assert.equal(player.transport,'paused');assert.equal(env.instances.length,1)
 await player.play(b.id);old.dispatchEvent(new Event('error'));await settle()
 assert.equal(player.state.currentTrack.id,b.id);assert.equal(player.transport,'playing')
 player.dispose()
})
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.0001, `expected ${actual} ≈ ${expected}`)

test('adjacent CUE tracks advance in one stream and expose track-relative seek and time', async t => {
  const env = environment(t)
  const player = new MusicPlayer({ songFadeEnabled: false })
  const a = { ...track('cue-a'), duration: 10, cue: { source: 'image', start: 20 } }
  const b = { ...track('cue-b'), duration: 12, cue: { source: 'image', start: 30 } }
  await player.play(a.id, [a, b])
  const [audio] = env.instances
  assert.match(audio.src, /\?through=cue-b$/)
  audio.currentTime = 10.5
  audio.dispatchEvent(new Event('timeupdate'))
  assert.equal(player.state.currentTrack.id, b.id)
  near(player.playbackTime, .5)
  assert.equal(player.state.duration, 12)
  player.seek(3)
  near(audio.currentTime, 13)
  await player.play(a.id)
  near(audio.currentTime, 0)
  assert.equal(env.instances.length, 1)
  player.dispose()
})

test('ready playback buffers one upcoming track, replaces it on reordering, and reuses it on next', async t => {
  const env = environment(t)
  const player = new MusicPlayer({ songFadeEnabled: false })
  const [a, b, c] = ['load-a', 'load-b', 'load-c'].map(track)
  await player.play(a.id, [a, b, c])
  const [audio] = env.instances
  audio.readyState = 3
  audio.dispatchEvent(new Event('timeupdate'))
  const first = env.instances[1]
  assert.equal(first.src, b.audioUrl)
  player.moveQueuedTrack(c.id, -1)
  assert.equal(first.src, '')
  const replacement = env.instances[2]
  assert.equal(replacement.src, c.audioUrl)
  assert.equal(replacement.playCalls, 0)
  await player.next()
  assert.equal(replacement.playCalls, 1)
  assert.equal(audio.paused, true)
  assert.equal(env.instances.length, 3)
  player.dispose()
})

test('a manual switch loads the incoming track during the fade and plays it only after the outgoing track stops', async t => {
  const env = environment(t)
  const player = new MusicPlayer()
  const a = track('fade-a'), b = track('fade-b'), c = track('fade-c')
  const first = player.play(a.id, [a, b, c])
  await settle()
  await env.advance(480)
  await first

  const skipped = player.play(b.id)
  const [outgoing, discarded] = env.instances
  assert.equal(discarded.preload, 'auto')
  assert.equal(discarded.playCalls, 0)
  assert.equal(outgoing.paused, false)

  const latest = player.play(c.id)
  const incoming = env.instances[2]
  assert.equal(discarded.src, '')
  assert.equal(incoming.playCalls, 0)
  await env.advance(160)
  assert.equal(outgoing.paused, true)
  assert.equal(incoming.playCalls, 1)
  await env.advance(120)
  await Promise.all([skipped, latest])
  near(incoming.volume, player.state.volume)
  player.dispose()
})

test('removed ambient audio cannot be enabled by old preferences or ordinary gestures', async t => {
 const env=environment(t),player=new MusicPlayer({bgmEnabled:true,bgmVolume:1,songFadeEnabled:false})
 assert.equal(env.instances.length,0)
 env.gesture();document.dispatchEvent(new Event('keydown'))
 player.setBgmEnabled(true);player.setBgmVolume(1);await env.advance(1000)
 assert.equal(env.instances.length,0);assert.equal(player.state.bgmEnabled,false)
 const entry=track('selected');await player.play(entry.id,[entry]);assert.equal(env.instances.length,1)
 const song=env.instances[0];assert.equal(song.src,entry.audioUrl)
 await player.toggle();await env.advance(1000);assert.equal(song.paused,true);assert.equal(song.playCalls,1)
 player.stop();env.gesture();await env.advance(1000)
 assert.equal(env.instances.length,1);assert.equal(player.state.bgmPlaying,false);player.dispose()
})

test('playback queue deduplicates, reorders around the active track, and advances safely', async (t) => {
  const env = environment(t)
  const player = new MusicPlayer({ songFadeEnabled: false, bgmEnabled: false })
  const tracks = [track('queue-a'), track('queue-b'), track('queue-c')]
  assert.equal(player.enqueue(tracks), 3)
  assert.equal(player.enqueue([tracks[0]]), 0)
  assert.deepEqual(player.state.queue.map((entry) => entry.id), ['queue-a', 'queue-b', 'queue-c'])
  assert.equal(player.state.currentIndex, -1)

  await player.toggle()
  assert.equal(player.state.currentTrack.id, 'queue-a', 'toggle starts the first queued item')
  player.moveQueuedTrack('queue-c', -1)
  assert.deepEqual(player.state.queue.map((entry) => entry.id), ['queue-a', 'queue-c', 'queue-b'])
  assert.equal(player.state.currentIndex, 0, 'reordering preserves the active track identity')
  assert.equal(player.removeQueuedTrack('queue-a'), false, 'the active song cannot be removed')

  await player.next()
  assert.equal(player.state.currentTrack.id, 'queue-c')
  assert.equal(player.state.currentIndex, 1)
  assert.equal(player.removeQueuedTrack('queue-a'), true)
  assert.deepEqual(player.state.queue.map((entry) => entry.id), ['queue-c', 'queue-b'])
  assert.equal(player.state.currentIndex, 0, 'removing an earlier item adjusts the active queue index')
  await player.next()
  assert.equal(player.state.currentTrack.id, 'queue-b')
  assert.equal(player.state.currentIndex, 1)
  player.dispose()
})

test('live playback clock follows the audio element and preserves pause and seek position', async (t) => {
  const env = environment(t)
  const player = new MusicPlayer({ songFadeEnabled: false, bgmEnabled: false })
  player.setQueue([track('clock-track')])
  await player.play('clock-track')
  const song = env.instances[0]
  song.currentTime = 2.375
  near(player.playbackTime, 2.375)
  player.seek(6.5)
  near(player.playbackTime, 6.5)
  near(player.state.currentTime, 6.5)
  song.currentTime = 7.125
  song.pause()
  near(player.state.currentTime, 7.125)
  near(player.playbackTime, 7.125)
  player.seek(9.25)
  near(player.playbackTime, 9.25)
  near(player.state.currentTime, 9.25)
  player.stop()
  near(player.playbackTime, 0)
  player.dispose()
})
