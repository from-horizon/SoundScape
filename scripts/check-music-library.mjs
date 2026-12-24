import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import { promises as fs } from 'node:fs'
import { MusicLibraryStore } from './music-library.mjs'
import { PlaylistStore } from './playlists.mjs'
import { createMusicServer, parseRange } from './music-server.mjs'
import { trackKey } from './qq-metadata.mjs'

async function fixture(t, options = {}) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'rhine-music-test-'))
  t.after(() => fs.rm(temporary, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 }))
  const root = path.join(temporary, 'music')
  await fs.mkdir(root)
  const store = await new MusicLibraryStore({ dataDir: path.join(temporary, 'index'), defaultRoots: [root], rootRetryDelays: [], ...options }).init()
  return { temporary, root, store }
}

async function fakeAlbum(root, name = 'Album', files = ['01.flac']) {
  const folder = path.join(root, name)
  await fs.mkdir(folder, { recursive: true })
  for (const file of files) await fs.writeFile(path.join(folder, file), Buffer.from('only a temporary metadata fixture'))
  return folder
}
test('a named track sidecar is not promoted into a shared folder album cover',async t=>{
 const {root,store}=await fixture(t,{metadataParser:async()=>({common:{album:'Album',artist:'Artist'},format:{duration:120}})});const folder=await fakeAlbum(root,'Album',['01.flac','02.flac']);await fs.writeFile(path.join(folder,'02.cover.jpg'),Buffer.from([255,216,0,0,0,0,0,0]));await store.scan();assert.ok(store.snapshot().albums[0].coverUrl);
});

function wavFixture() {
  const sampleRate = 48000
  const dataSize = sampleRate * 2
  const bytes = Buffer.alloc(44 + dataSize)
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * 2, 28)
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(dataSize, 40)
  return bytes
}

test('real WAV parsing exposes duration, lossless technical metadata, and byte-accurate Range playback', async (t) => {
  const { root, store, temporary } = await fixture(t)
  const folder = await fakeAlbum(root, 'Test WAV', [])
  const bytes = wavFixture()
  await fs.writeFile(path.join(folder, '1-01 Test.wav'), bytes)
  await store.scan()
  const track = store.snapshot().albums[0].tracks[0]
  assert.equal(track.format, 'WAV')
  assert.equal(track.duration, 1)
  assert.equal(track.sampleRate, 48000)
  assert.equal(track.bitsPerSample, 16)
  assert.equal(track.lossless, true)
  assert.equal(track.discNumber, 1)
  assert.equal(track.trackNumber, 1)
  assert.equal(track.browserPlayable, true)
  assert.equal('_path' in track, false)
  const distDir = path.join(temporary, 'dist')
  await fs.mkdir(distDir)
  await fs.writeFile(path.join(distDir, 'index.html'), '<h1>fixture</h1>')
  const { server } = await createMusicServer({ store, distDir, autoScan: false })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)) })
  const origin = `http://127.0.0.1:${server.address().port}`
  const ranged = await fetch(`${origin}${track.audioUrl}`, { headers: { Range: 'bytes=0-43' } })
  assert.equal(ranged.status, 206)
  assert.equal(ranged.headers.get('content-range'), `bytes 0-43/${bytes.length}`)
  assert.deepEqual(Buffer.from(await ranged.arrayBuffer()), bytes.subarray(0, 44))
  const suffix = await fetch(`${origin}${track.audioUrl}`, { headers: { Range: 'bytes=-9' } })
  assert.equal(suffix.status, 206)
  assert.equal((await suffix.arrayBuffer()).byteLength, 9)
  const invalid = await fetch(`${origin}${track.audioUrl}`, { headers: { Range: `bytes=${bytes.length}-` } })
  assert.equal(invalid.status, 416)
  assert.equal(invalid.headers.get('content-range'), `bytes */${bytes.length}`)
  assert.equal((await fetch(`${origin}/api/audio/not-indexed`)).status, 404)
  assert.equal((await fetch(`${origin}/api/library`, { headers: { Origin: 'https://unrelated.example' } })).status, 403)
  assert.equal((await fetch(`${origin}/api/library/scan`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 415)
  assert.equal((await fetch(`${origin}/api/foobar/player`)).status, 404)
  const library = await (await fetch(`${origin}/api/library`)).json()
  assert.equal(library.albums.length, 1)
  store.introductionProvider = { lookup: async () => ({ status: 'matched', description: 'A synthetic encyclopedia introduction.', descriptionSource: { name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Test_fixture' } }) }
  const introduction = await fetch(`${origin}/api/library/introductions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ albumIds: [library.albums[0].id], force: true }) })
  assert.equal(introduction.status, 202, 'introduction updates must not require a MusicBrainz contact')
  await store.introductionsPromise
  assert.equal(store.snapshot().introductions.updated, 1)
  assert.equal(store.snapshot().albums[0].description, 'A synthetic encyclopedia introduction.')
  const malformedUpdate = await fetch(`${origin}/api/library/introductions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"force":"yes"}' })
  assert.equal(malformedUpdate.status, 400)
})

test('incremental scan detects additions/removals, caches unchanged tags, and preserves a disconnected root', async (t) => {
  let reads = 0
  const { root, store } = await fixture(t, { metadataParser: async (file) => { reads += 1; return { common: { album: file.includes('Second') ? 'Second Album' : 'First Album', artist: 'Artist', genre: ['Mandopop'] }, format: { duration: 10 } } } })
  const first = await fakeAlbum(root, 'First')
  await store.scan()
  assert.equal(reads, 1)
  const firstId = store.snapshot().albums[0].id
  await store.scan()
  assert.equal(reads, 1, 'unchanged metadata should be read from the cached index')
  await fakeAlbum(root, 'Second')
  await store.scan()
  assert.equal(store.snapshot().albums.length, 2)
  assert.equal(reads, 2)
  await fs.rm(first, { recursive: true })
  await store.scan()
  assert.equal(store.snapshot().albums.length, 1)
  assert.ok(store.snapshot().albums.every((album) => album.id !== firstId))
  const disconnected = `${root}-disconnected`
  await fs.rename(root, disconnected)
  await store.scan()
  assert.equal(store.snapshot().albums.length, 1)
  assert.equal(store.snapshot().roots[0].status, 'offline')
  assert.equal(store.snapshot().albums[0].offline, true)
  await fs.rename(disconnected, root)
  await store.scan()
  assert.equal(store.snapshot().albums[0].offline, false)
})

test('matching album tags group tracks from multiple disc folders and root files', async (t) => {
  let reads = 0
  const { root, store } = await fixture(t, { metadataParser: async (file) => {
    reads += 1
    return { common: { album: '同一张专辑', albumartist: '同一位歌手', artist: '同一位歌手', title: path.basename(file), disk: { no: file.includes('CD2') ? 2 : 1 } }, format: { duration: 180 } }
  } })
  await fakeAlbum(root, 'CD1', ['01.flac'])
  await fakeAlbum(root, 'CD2', ['01.flac'])
  await fs.writeFile(path.join(root, '03.flac'), 'tagged root track')
  await store.scan()
  const albums = store.snapshot().albums
  assert.equal(albums.length, 1)
  assert.equal(albums[0].title, '同一张专辑')
  assert.equal(albums[0].tracks.length, 3)
  assert.ok(albums[0].tracks.every((track) => track.albumId === albums[0].id && store.trackFile(track.id)))
  await store.scan()
  assert.equal(reads, 3, 'merged albums should retain metadata cache on rescans')
})

test('normalized album title alone merges releases across roots, artists, discs, and metadata variants', async (t) => {
  let reads = 0
  const { root, store, temporary } = await fixture(t, { metadataParser: async (file) => {
    reads += 1
    const secondary = file.includes('Music B')
    const rootTrack = secondary && path.dirname(file) === path.join(temporary, 'Music B')
    return {
      common: {
        album: secondary ? 'rhine café' : 'Ｒｈｉｎｅ　Ｃａｆé',
        albumartist: secondary ? 'Second Album Artist' : 'First Album Artist',
        artist: secondary ? 'Guest Singer' : 'Lead Singer',
        composer: secondary ? ['Composer B'] : ['Composer A'],
        lyricist: secondary ? ['Lyricist B'] : ['Lyricist A'],
        title: path.parse(file).name,
        musicbrainz_albumid: secondary ? 'bd934c98-0bbd-4060-8ebf-c5a23d2f2b6b' : 'ad934c98-0bbd-4060-8ebf-c5a23d2f2b6b',
        disk: { no: rootTrack ? 2 : secondary ? 2 : 1, of: 2 },
        track: { no: rootTrack ? 3 : secondary ? 2 : 1 },
      },
      format: { duration: 10 },
    }
  } })
  const secondRoot = path.join(temporary, 'Music B')
  const firstDisc = path.join(root, 'Release A', 'CD1')
  const secondDisc = path.join(secondRoot, 'Release B', 'Disc 2')
  await fs.mkdir(firstDisc, { recursive: true })
  await fs.mkdir(secondDisc, { recursive: true })
  await fs.writeFile(path.join(firstDisc, '01.flac'), 'first synthetic track')
  await fs.writeFile(path.join(secondDisc, '02.flac'), 'second synthetic track')
  await fs.mkdir(secondRoot, { recursive: true })
  await fs.writeFile(path.join(secondRoot, '03.flac'), 'tagged root synthetic track')
  await fs.writeFile(path.join(firstDisc, 'Cover.png'), 'first synthetic cover')
  await store.updateConfig({ roots: [root, secondRoot] })

  await store.scan()
  const firstSnapshot = store.snapshot()
  assert.equal(firstSnapshot.albums.length, 1, 'Unicode/case variants with the same album name merge across configured roots')
  const album = firstSnapshot.albums[0]
  assert.equal(album.tracks.length, 3)
  assert.equal(album.artist, '多位艺人')
  assert.deepEqual(album.tracks.map((track) => track.discNumber), [1, 2, 2], 'multi-disc tracks retain stable disc/track ordering')
  assert.ok(album.tracks.every((track) => track.albumId === album.id))
  assert.ok(album.tracks.every((track) => store.trackFile(track.id)), 'each merged track retains its own root for playback')
  assert.equal(store.artworkFile(album.id).allowedRoot, root, 'merged album artwork retains the directory that owns the cover')
  const stableId = album.id
  await store.scan()
  assert.equal(reads, 3, 'merged albums reuse cached per-file metadata on rescans')
  assert.equal(store.snapshot().albums[0].id, stableId)

  const legacyIds = ['source-111111', 'source-222222']
  const legacyAlbums = [root, secondRoot].map((folderRoot, index) => {
    const tracks = store.index.albums[0].tracks.filter((track) => track._path.startsWith(folderRoot))
    const legacy = { ...store.index.albums[0], id: legacyIds[index], _root: folderRoot, tracks: tracks.map((track) => ({ ...track, albumId: legacyIds[index] })) }
    delete legacy._roots
    delete legacy._sourceEntries
    delete legacy._coverRoot
    return legacy
  })
  await fs.writeFile(path.join(store.dataDir, 'library-index.json'), JSON.stringify({ version: 1, albums: legacyAlbums, roots: [{ path: root, status: 'online' }, { path: secondRoot, status: 'online' }], scannedAt: new Date().toISOString() }))
  await fs.writeFile(path.join(store.dataDir, 'genre-rules.json'), JSON.stringify({ ...store.rules, albumOverrides: { [legacyIds[0]]: 'jazz', [legacyIds[1]]: 'jazz' } }))
  const migrated = await new MusicLibraryStore({ dataDir: store.dataDir, defaultRoots: [root, secondRoot], metadataParser: async () => ({ common: {}, format: {} }) }).init()
  assert.equal(migrated.snapshot().albums.length, 1, 'older per-folder cache entries migrate into one title-keyed album')
  assert.equal(migrated.snapshot().albums[0].id, stableId, 'migration keeps the stable normalized-title ID')
  assert.equal(migrated.snapshot().albums[0].genreId, 'jazz', 'genre overrides keyed by prior IDs migrate with their album')
  assert.equal(migrated.artworkFile(stableId).allowedRoot, root, 'cached covers retain a valid allowed root after migration')

  const disconnected = `${secondRoot}-offline`
  await fs.rename(secondRoot, disconnected)
  await migrated.scan()
  const offlineSnapshot = migrated.snapshot()
  assert.equal(offlineSnapshot.albums.length, 1)
  assert.equal(offlineSnapshot.albums[0].offline, false, 'one unavailable source does not disable tracks from an online root')
  assert.equal(offlineSnapshot.albums[0].tracks.filter((track) => track.offline).length, 2)
  assert.ok(offlineSnapshot.albums[0].tracks.filter((track) => !track.offline).every((track) => migrated.trackFile(track.id)))
  assert.ok(offlineSnapshot.albums[0].tracks.filter((track) => track.offline).every((track) => !migrated.trackFile(track.id)))
  await fs.rename(disconnected, secondRoot)
})

test('lyrics endpoint finds a same-basename LRC beside Unicode paths without writing either file', async (t) => {
  const { root, store, temporary } = await fixture(t, { metadataParser: async (file) => ({ common: { album: '歌词测试', title: path.parse(file).name }, format: { duration: 8 } }) })
  const folder = path.join(root, '中文 专辑')
  await fs.mkdir(folder)
  const audioPath = path.join(folder, 'Café 歌曲.wav')
  const sidecarPath = path.join(folder, 'Cafe\u0301 歌曲.LRC')
  const audio = Buffer.from('synthetic audio file')
  const sidecar = '[00:01.25]中文歌词\r\n[offset:+20]\r\n[00:02]第二句'
  await fs.writeFile(audioPath, audio)
  await fs.writeFile(sidecarPath, sidecar, 'utf8')
  await store.scan()
  const track = store.snapshot().albums[0].tracks[0]
  const distDir = path.join(temporary, 'dist')
  await fs.mkdir(distDir)
  const { server } = await createMusicServer({ store, distDir, autoScan: false })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)) })
  const origin = `http://127.0.0.1:${server.address().port}`
  const response = await fetch(`${origin}/api/lyrics/${track.id}`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { found: true, text: sidecar, translation: '', source: '本地 LRC' })
  await fs.unlink(sidecarPath)
  assert.deepEqual(await (await fetch(`${origin}/api/lyrics/${track.id}`)).json(), { found: false, text: '', translation: '', source: '本地 LRC' })
  assert.deepEqual(await fs.readFile(audioPath), audio, 'lyrics lookup never changes the source audio file')
})

test('playlists survive restart and rescans while removed files remain visible as unavailable references', async (t) => {
  const { root, store, temporary } = await fixture(t, { metadataParser: async (file) => ({ common: { album: 'Playlist Album', albumartist: 'Artist', artist: 'Singer', title: path.parse(file).name }, format: { duration: 7 } }) })
  const folder = await fakeAlbum(root, 'Playlist Album', ['01.flac', '02.flac'])
  await store.scan()
  const [first, second] = store.snapshot().albums[0].tracks
  const distDir = path.join(temporary, 'dist')
  await fs.mkdir(distDir)
  const { server } = await createMusicServer({ store, distDir, autoScan: false })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)) })
  const origin = `http://127.0.0.1:${server.address().port}`
  const headers = { 'Content-Type': 'application/json' }
  const created = await fetch(`${origin}/api/playlists`, { method: 'POST', headers, body: JSON.stringify({ name: '通勤' }) })
  assert.equal(created.status, 201)
  const playlist = (await created.json()).playlist
  const added = await fetch(`${origin}/api/playlists/${playlist.id}/tracks`, { method: 'POST', headers, body: JSON.stringify({ trackIds: [first.id, second.id] }) })
  assert.equal((await added.json()).added, 2)
  const reordered = await fetch(`${origin}/api/playlists/${playlist.id}/tracks`, { method: 'PUT', headers, body: JSON.stringify({ itemIds: [playlist.tracks?.[1]?.id, playlist.tracks?.[0]?.id] }) })
  assert.equal(reordered.status, 400, 'unknown references are rejected without altering the playlist')
  const current = (await (await fetch(`${origin}/api/playlists`)).json()).playlists[0]
  assert.deepEqual(current.tracks.map((track) => track.trackId), [first.id, second.id])
  const itemIds = current.tracks.map((track) => track.id)
  assert.equal((await fetch(`${origin}/api/playlists/${playlist.id}/tracks`, { method: 'PUT', headers, body: JSON.stringify({ itemIds: [...itemIds].reverse() }) })).status, 200)
  assert.equal((await fetch(`${origin}/api/playlists/${playlist.id}`, { method: 'PATCH', headers, body: JSON.stringify({ name: '上下班' }) })).status, 200)

  await fs.unlink(path.join(folder, '01.flac'))
  await store.scan()
  const unavailable = (await (await fetch(`${origin}/api/playlists`)).json()).playlists[0]
  assert.equal(unavailable.name, '上下班')
  assert.equal(unavailable.tracks.length, 2, 'rescan preserves the playlist entry after its source file is removed')
  assert.equal(unavailable.tracks.filter((track) => !track.available).length, 1)
  const reloaded = await new PlaylistStore({ dataDir: store.dataDir }).init()
  assert.equal((await reloaded.list(store))[0].tracks.length, 2, 'playlist references persist in their own data file')
  const retained = (await reloaded.list(store))[0].tracks.find((track) => !track.available)
  assert.equal((await fetch(`${origin}/api/playlists/${playlist.id}/tracks/${retained.id}`, { method: 'DELETE' })).status, 200)
  assert.equal((await fetch(`${origin}/api/playlists/${playlist.id}`, { method: 'DELETE' })).status, 200)
  assert.equal((await fetch(`${origin}/api/playlists`)).status, 200)
})

test('embedded art takes priority over folder art and survives folder cover removal', async (t) => {
  const embedded = Buffer.from('embedded-test-image')
  const { root, store } = await fixture(t, { metadataParser: async (_file, options) => ({ common: { picture: options.skipCovers ? [] : [{ format: 'image/png', type: 'Cover (front)', data: embedded }] }, format: {} }) })
  const folder = await fakeAlbum(root)
  const cover = path.join(folder, 'Cover.png')
  await fs.writeFile(cover, 'folder-test-image')
  await store.scan()
  const album = store.snapshot().albums[0]
  assert.deepEqual(await fs.readFile(store.artworkFile(album.id).path), embedded)
  assert.equal(store.artworkFile(album.id).embedded, true)
  await fs.unlink(cover)
  await store.scan()
  assert.equal(store.artworkFile(album.id).embedded, true)
  assert.deepEqual(await fs.readFile(store.artworkFile(album.id).path), embedded)
})

test('embedded covers with missing/non-standard MIME are detected by magic bytes, backed up beside audio, and separated per album', async (t) => {
  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9])
  const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const { root, store } = await fixture(t, {
    metadataParser: async (file) => {
      if (file.endsWith('single.mp3')) {
        return { common: { title: 'Root Single', artist: 'Solo', picture: [{ format: '', data: pngBytes }] }, format: { duration: 60 } }
      }
      if (file.endsWith('01.flac')) {
        return { common: { album: 'Album One', artist: 'Artist A', title: 'Track 1', picture: [{ format: 'JPG', data: jpegBytes }] }, format: { duration: 120 } }
      }
      return { common: { album: 'Album Two', artist: 'Artist B', title: 'Track 2', picture: [{ format: 'IMAGE/PNG', data: pngBytes }] }, format: { duration: 120 } }
    },
  })
  const folder = await fakeAlbum(root, 'Mixed', ['01.flac', '02.flac'])
  await fs.writeFile(path.join(root, 'single.mp3'), Buffer.from('synthetic single'))
  await store.scan()

  const albums = store.snapshot().albums
  const albumOne = albums.find((a) => a.title === 'Album One')
  const albumTwo = albums.find((a) => a.title === 'Album Two')
  const rootSingle = albums.find((a) => a.tracks.some((t) => t.title === 'Root Single'))
  assert.ok(albumOne?.coverUrl, 'Album One should recognize embedded JPEG with non-standard format "JPG"')
  assert.ok(albumTwo?.coverUrl, 'Album Two should recognize embedded PNG with uppercase MIME "IMAGE/PNG"')
  assert.ok(rootSingle?.coverUrl, 'Root single should recognize embedded PNG with empty MIME')
  assert.notEqual(albumOne.coverUrl, albumTwo.coverUrl, 'mixed-folder albums should keep their own embedded covers')
  assert.deepEqual(await fs.readFile(store.artworkFile(albumOne.id).path), jpegBytes)
  assert.deepEqual(await fs.readFile(store.artworkFile(albumTwo.id).path), pngBytes)

  // Backup cover files should be saved beside audio without overwriting existing covers.
  assert.deepEqual(await fs.readFile(path.join(folder, 'cover.jpg')), jpegBytes)
  assert.deepEqual(await fs.readFile(path.join(root, 'single.cover.png')), pngBytes)

  // Deleting the cached artwork in dataDir/artwork/ should self-heal on next scan.
  const cachedArt = store.artworkFile(albumOne.id).path
  await fs.unlink(cachedArt)
  await store.scan()
  assert.deepEqual(await fs.readFile(store.artworkFile(albumOne.id).path), jpegBytes)
})

test('manual genres survive rescans and online refresh; editing the rules needs no audio rewrite', async (t) => {
  const { root, store } = await fixture(t, { metadataParser: async () => ({ common: { genre: ['国语流行音乐'], album: 'Album', artist: 'Artist' }, format: {} }) })
  await fakeAlbum(root)
  await store.scan()
  const album = store.snapshot().albums[0]
  assert.equal(album.genreId, 'mandopop')
  await store.updateRules({ ...store.rules, albumOverrides: { [album.id]: 'jazz' } })
  store.index.albums[0]._onlineGenres = ['Rock']
  assert.equal(store.snapshot().albums[0].genreId, 'jazz')
  await store.scan()
  assert.equal(store.snapshot().albums[0].genreId, 'jazz')
  const rulesFile = path.join(store.dataDir, 'genre-rules.json')
  const rules = JSON.parse(await fs.readFile(rulesFile, 'utf8'))
  rules.albumOverrides[album.id] = 'classical'
  await fs.writeFile(rulesFile, JSON.stringify(rules))
  await store.reloadRules()
  assert.equal(store.snapshot().albums[0].genreId, 'classical')
  assert.ok(await fs.stat(`${rulesFile}.backup`))
})

test('DSD exposes the local PCM compatibility path, and overlapping scans coalesce', async (t) => {
  let release
  let reads = 0
  const gate = new Promise((resolve) => { release = resolve })
  const { root, store } = await fixture(t, { metadataParser: async () => { reads += 1; await gate; return { common: {}, format: { codec: 'DSD', sampleRate: 2822400 } } } })
  await fakeAlbum(root, 'DSD', ['01.dsf', '02.dff'])
  const first = store.scan()
  const second = store.scan()
  release()
  await Promise.all([first, second])
  assert.equal(reads, 2)
  const tracks = store.snapshot().albums[0].tracks
  assert.deepEqual(tracks.map(track => track.browserPlayable), [true, true])
  assert.ok(tracks.every(track => track.audioUrl.endsWith('?compat=1') && track.audioUrl === track.compatibilityUrl))
  const reloaded = await new MusicLibraryStore({ dataDir: store.dataDir }).init()
  assert.equal(reloaded.snapshot().albums.length, 1, 'cached library is available before another scan')
})

test('retired metadata provider never makes a network request',async t=>{
 let calls=0;const {root,store}=await fixture(t,{fetcher:async()=>{calls++;throw Error('Unexpected network')}});
 await fakeAlbum(root);await store.scan();await assert.rejects(()=>store.enrich(),/已移除/);assert.equal(calls,0);
});

test('bounded scanning reports progress and reuses the unchanged tag cache',async t=>{
 let active=0,peak=0;const {root,store}=await fixture(t,{metadataParser:async()=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,15));active--;return {common:{},format:{duration:180}}}});
 for(let i=0;i<12;i++)await fakeAlbum(root,'Album'+i,['01.flac','02.flac']);
 const scan=store.scan();let observed=false;while(store.scanStatus.running){if(store.scanStatus.completed>0&&store.scanStatus.completed<24)observed=true;await new Promise(resolve=>setTimeout(resolve,5))}await scan;
 assert.ok(observed);assert.ok(peak>1&&peak<=4);assert.equal(store.scanStatus.completed,24);assert.equal(store.scanStatus.total,24);
 await store.scan();assert.equal(store.scanStatus.cached,24);assert.equal(store.scanStatus.parsed,0);
});

test('Range validation rejects malformed and multipart requests and clips an excessive end', () => {
  assert.equal(parseRange('bytes=0-2,4-5', 10), false)
  assert.equal(parseRange('bytes=-0', 10), false)
  assert.equal(parseRange('bytes=7-2', 10), false)
  assert.equal(parseRange('bytes=0-', 0), false)
  assert.deepEqual(parseRange('bytes=7-99', 10), { start: 7, end: 9 })
})

async function settledLibrary(origin){
 for(let i=0;i<100;i++){const value=await(await fetch(origin+'/api/library')).json();if(!value.hydrating)return value;await new Promise(r=>setTimeout(r,20));}
 throw Error('Background cover hydration did not finish');
}
test('QQ cache fills missing artwork/lyrics on restart while local files take priority',async t=>{
 const {root,store,temporary}=await fixture(t,{metadataParser:async()=>({common:{album:'QA',artist:'QA',title:'Song'},format:{duration:10}})});
 const folder=await fakeAlbum(root,'Album',['01.wav']);await store.scan();const album=store.snapshot().albums[0],track=album.tracks[0],mid='0039MnYb0qxYhV';
 const cache=path.join(store.dataDir,'qq-cache-v1',track.id,mid);await fs.mkdir(cache,{recursive:true});
 await fs.writeFile(path.join(cache,'lyrics.lrc'),'[00:01]Controlled cached text');await fs.writeFile(path.join(cache,'cover.jpg'),Buffer.from([255,216,255,217]));
 await fs.writeFile(path.join(cache,'metadata.json'),JSON.stringify({mid,cover:true,trackKey:trackKey({...track,albumTitle:album.title}),candidate:{title:'Song',artists:['QA'],album:'QA'},source:'https://y.qq.com/n/ryqq/songDetail/'+mid}));
 await fs.writeFile(path.join(cache,'../selection.json'),JSON.stringify({mid}));
 const {server}=await createMusicServer({store,distDir:temporary,autoScan:false});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve))});const origin=`http://127.0.0.1:${server.address().port}`;
 const snapshot=await settledLibrary(origin);assert.ok(snapshot.albums[0].coverUrl.startsWith('/api/qq/cover/'));
 let lyrics=await(await fetch(origin+'/api/lyrics/'+track.id)).json();assert.equal(lyrics.source,'本地 LRC');
 assert.equal((await fetch(origin+'/api/library',{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
 // A user-supplied Chinese LRC is also used when the original comes from QQ.
 await fs.writeFile(path.join(folder,'01.zh.lrc'),'[00:01]本地测试译文');
 lyrics=await(await fetch(origin+'/api/lyrics/'+track.id)).json();assert.equal(lyrics.translation,'[00:01]本地测试译文');
 await fs.writeFile(path.join(folder,'01.lrc'),'[00:01]Controlled local text');lyrics=await(await fetch(origin+'/api/lyrics/'+track.id)).json();assert.equal(lyrics.text,'[00:01]Controlled local text');
 store.index.albums[0]._cover={version:'local'};assert.ok(store.snapshot().albums[0].coverUrl.startsWith('/api/artwork/'));
 const fresh=await new MusicLibraryStore({dataDir:path.join(temporary,'fresh-data'),defaultRoots:[root],metadataParser:async()=>({common:{album:'QA',artist:'QA',title:'Song'},format:{duration:10}})}).init();
 const second=await createMusicServer({store:fresh,distDir:temporary,autoScan:false});await fresh.scan();
 await new Promise(resolve=>second.server.listen(0,'127.0.0.1',resolve));t.after(()=>{second.server.closeAllConnections();return new Promise(resolve=>second.server.close(resolve))});
 const freshOrigin=`http://127.0.0.1:${second.server.address().port}`,library=await settledLibrary(freshOrigin);
 assert.ok(library.albums[0].coverUrl,'fresh scan discovers flat artwork without the old user-data cache');
 assert.equal((await fetch(freshOrigin+library.albums[0].coverUrl)).status,200);
});

test('folder covers are cached in app data, survive an offline external drive, and reconnect self-recovers', async (t) => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9])
  const { root, store } = await fixture(t, { metadataParser: async () => ({ common: { album: 'Removable Album', artist: 'Artist' }, format: { duration: 120 } }) })
  const folder = await fakeAlbum(root, 'Removable Album', ['01.flac'])
  await fs.writeFile(path.join(folder, 'cover.jpg'), jpeg)
  await store.scan()
  let album = store.snapshot().albums[0]
  assert.ok(album.coverUrl)
  const descriptor = store.artworkFile(album.id)
  assert.equal(descriptor.allowedRoot, store.dataDir, 'cached folder cover is served from the app data directory')
  assert.ok(descriptor.path.startsWith(path.join(store.dataDir, 'artwork')))
  assert.deepEqual(await fs.readFile(descriptor.path), jpeg)

  // External drive offline: the root is renamed away and rescanned. Tracks go offline, the cover does not disappear.
  const detached = `${root}-detached`
  await fs.rename(root, detached)
  await store.scan()
  album = store.snapshot().albums[0]
  assert.equal(store.snapshot().roots[0].status, 'offline')
  assert.equal(album.offline, true)
  assert.ok(album.coverUrl, 'offline album keeps its cover URL')
  const offlineCover = store.artworkFile(album.id)
  assert.equal(offlineCover.allowedRoot, store.dataDir)
  assert.deepEqual(await fs.readFile(offlineCover.path), jpeg, 'cached cover stays readable while the drive is offline')

  // Drive reconnected: probing the offline root triggers a rescan automatically, without a manual scan.
  await fs.rename(detached, root)
  assert.equal(await store.probeOfflineRoots({ force: true }), true, 'a reachable offline root requests a rescan')
  await store.scanPromise
  assert.equal(store.snapshot().roots[0].status, 'online')
  album = store.snapshot().albums[0]
  assert.equal(album.offline, false)
  assert.deepEqual(await fs.readFile(store.artworkFile(album.id).path), jpeg)
  assert.equal(await store.probeOfflineRoots({ force: true }), false, 'online roots are not probed')
})

test('a transient root stat failure is retried before the root is marked offline', async (t) => {
  const { root, store } = await fixture(t, { rootRetryDelays: [10, 10], metadataParser: async () => ({ common: { album: 'Retry Album', artist: 'Artist' }, format: { duration: 100 } }) })
  await fakeAlbum(root, 'Retry Album')
  const original = store.statRootDirectory.bind(store)
  let calls = 0
  store.statRootDirectory = async (value) => {
    calls += 1
    if (calls < 3) throw new Error('UNKNOWN: unknown error, stat (simulated sleeping USB drive)')
    return original(value)
  }
  const snapshot = await store.scan()
  assert.equal(calls, 3, 'root availability is retried until the drive answers')
  assert.equal(snapshot.roots[0].status, 'online')
  assert.equal(snapshot.albums[0].offline, false)
})

test('polling /api/library recovers a root that becomes available again', async (t) => {
  const { root, store, temporary } = await fixture(t, { rootRetryDelays: [], rootProbeIntervalMs: 0, metadataParser: async () => ({ common: { album: 'Auto Recover', artist: 'Artist' }, format: { duration: 10 } }) })
  await fakeAlbum(root, 'Auto Recover')
  await store.scan()
  const detached = `${root}-away`
  await fs.rename(root, detached)
  await store.scan()
  assert.equal(store.snapshot().albums[0].offline, true)
  await fs.rename(detached, root)

  const { server } = await createMusicServer({ store, distDir: temporary, autoScan: false })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)) })
  const origin = `http://127.0.0.1:${server.address().port}`
  const first = await (await fetch(`${origin}/api/library`)).json()
  assert.equal(first.albums[0].offline, true, 'the first response reflects the saved offline snapshot while the rescan starts')

  for (let i = 0; i < 250 && store.snapshot().albums[0].offline; i++) await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(store.snapshot().roots[0].status, 'online', 'the library poll starts a background rescan once the drive is reachable')
  const second = await (await fetch(`${origin}/api/library`)).json()
  assert.equal(second.albums[0].offline, false)
})
