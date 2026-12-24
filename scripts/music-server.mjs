import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {inspectTrackMetadata,createInstrumentalLyrics} from './metadata-review.mjs'
import {saveLocalCover,saveLocalLyrics,inspectBatchMetadata} from './local-assets.mjs'
import {ListeningHistoryStore} from './listening-history.mjs'
import {FavoritesStore} from './favorites.mjs'
import {localLyricNames,localAssetStem} from './local-lyric-names.mjs'
import {restoreAssetArchives} from './restore-asset-archives.mjs'
import {migrateMusicCaches} from './music-cache-migration.mjs'
import {decodeLocalText} from './text-decoding.mjs'
import {TerrainStore} from './soundscape-terrain.mjs'
import {writeTrackTags} from './track-tags.mjs'
import { PCMStream } from './pcm-stream.mjs'
import { MusicSidecar, SIDECAR_DIRECTORY, LEGACY_SIDECAR_DIRECTORY } from './music-sidecar.mjs'
import { QQMetadata, trackKey as qqTrackKey, publicQQResult } from './qq-metadata.mjs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promises as fs, createReadStream } from 'node:fs'
import { MusicLibraryStore, safeRootList } from './music-library.mjs'
import { PlaylistStore } from './playlists.mjs'
import { PlaybackStateStore } from './playback-state.mjs'
import { AudioCompatibility, needsAudioDecode } from './audio-compat.mjs'

const PROJECT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' }
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])
const LYRIC_LIMIT = 1024 * 1024

function pathIsWithin(root, file) {
  const relative = path.relative(path.resolve(root), path.resolve(file))
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

export async function readTrackLyrics(store, trackId) {
  const track = store.trackPath(trackId)
  if (!track) return { found: false, text: '' }
  const [audioPath, rootPath] = await Promise.all([fs.realpath(track.path), fs.realpath(track.root)])
  if (!pathIsWithin(rootPath, audioPath)) throw Object.assign(new Error('歌曲已移出配置的音乐目录'), { status: 403 })
  const directory = path.dirname(audioPath)
  const stem = localAssetStem(audioPath,track).normalize('NFKC').toLocaleLowerCase('en-US')
  const entries = await fs.readdir(directory, { withFileTypes: true })
  async function read(stems) {
    const candidate=entries.filter(e=>e.isFile()&&path.extname(e.name).toLowerCase()==='.lrc'&&stems.includes(path.parse(e.name).name.normalize('NFKC').toLocaleLowerCase('en-US'))).sort((a,b)=>a.name.localeCompare(b.name))[0];
    if(!candidate)return null;
    const actual=await fs.realpath(path.join(directory,candidate.name));
    if(!pathIsWithin(rootPath,actual)||path.dirname(actual)!==directory)return '';
    const stat=await fs.stat(actual);if(!stat.isFile())return '';
    if(stat.size>LYRIC_LIMIT)throw Object.assign(Error('LRC 文件超过 1 MiB 限制'),{status:413});
    return decodeLocalText(await fs.readFile(actual));
  }
  const stems=localLyricNames(entries,stem,store.trackRecord?.(trackId)?.track).map(s=>s.normalize('NFKC').toLocaleLowerCase('en-US'));
  const [text,translation]=await Promise.all([read(stems),read(stems.flatMap(s=>[s+'.zh',s+'.zh-cn']))]);
  return {found:text!==null,text:text||'',translation:translation||'',source:'本地 LRC'};
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(data))
}

async function bodyJson(request, maxBytes = 128 * 1024) {
  if (!request.headers['content-type']?.toLowerCase().startsWith('application/json')) throw Object.assign(new Error('请使用 application/json 请求体'), { status: 415 })
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > maxBytes) throw Object.assign(new Error('请求体过大'), { status: 413 })
    chunks.push(chunk)
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('JSON 请求体必须是对象')
  return value
}

/** Returns null for no Range; false for invalid or unsatisfiable single ranges. */
export function parseRange(header, size) {
  if (header === undefined) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!match || (!match[1] && !match[2]) || size === 0) return false
  let start
  let end
  if (!match[1]) {
    const suffix = Number(match[2])
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return false
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(match[1])
    end = match[2] ? Number(match[2]) : size - 1
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return false
    end = Math.min(end, size - 1)
  }
  return { start, end }
}

async function serveFile(request, response, descriptor, { cache = 'no-cache' } = {}) {
  const [actualPath, actualRoot] = await Promise.all([fs.realpath(descriptor.path), fs.realpath(descriptor.allowedRoot)])
  const relative = path.relative(actualRoot, actualPath)
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw Object.assign(new Error('文件已移出配置的音乐目录'), { status: 403 })
  const stat = await fs.stat(actualPath)
  if (!stat.isFile()) throw Object.assign(new Error('文件不存在'), { status: 404 })
  const range = parseRange(request.headers.range, stat.size)
  const headers = {
    'Content-Type': descriptor.mime ?? MIME[path.extname(actualPath).toLowerCase()] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes', 'Cache-Control': cache,
    'Last-Modified': stat.mtime.toUTCString(), 'X-Content-Type-Options': 'nosniff',
  }
  if (range === false) {
    response.writeHead(416, { ...headers, 'Content-Range': `bytes */${stat.size}`, 'Content-Length': 0 })
    response.end()
    return
  }
  if (range) {
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`
    headers['Content-Length'] = range.end - range.start + 1
  } else headers['Content-Length'] = stat.size
  response.writeHead(range ? 206 : 200, headers)
  if (request.method === 'HEAD' || stat.size === 0) return response.end()
  const stream = createReadStream(actualPath, range ?? {})
  stream.on('error', () => response.destroy())
  response.on('close', () => stream.destroy())
  stream.pipe(response)
}

export async function createMusicServer({
  dataDir = process.env.MUSIC_DATA_DIR ?? path.join(PROJECT_DIR, '..', 'music-data-v3'),
  distDir = path.join(PROJECT_DIR, 'dist'),
  defaultRoots = process.env.MUSIC_ROOTS ? process.env.MUSIC_ROOTS.split(path.delimiter).filter(Boolean) : [],
  store: providedStore,
  playlistStore: providedPlaylistStore,
  autoScan = true,
  lazyInit = false,
  initializationRetryMs = 5000,
} = {}) {
  const store = providedStore ?? new MusicLibraryStore({ dataDir, defaultRoots })
  let initialized=!!providedStore,initializationError,initializing,initializationScheduled=false,initializationFailedAt=0;
  if(!providedStore&&!lazyInit){await store.init();initialized=true;}
  const playlists = providedPlaylistStore ?? new PlaylistStore({ dataDir: store.dataDir });
  const playbackState = new PlaybackStateStore({ dataDir: store.dataDir });
  const listeningHistory = new ListeningHistoryStore({ dataDir: store.dataDir });
  const favorites = new FavoritesStore({ dataDir: store.dataDir });
  if(!providedPlaylistStore&&(!lazyInit||providedStore))await playlists.init();
  if(!lazyInit||providedStore){await playbackState.init();await listeningHistory.init();await favorites.init();}
  function initialize(){
    if(initialized)return Promise.resolve();if(initializing)return initializing;
    initializationError=undefined;
    initializing=(async()=>{try{await store.init();if(!providedPlaylistStore)await playlists.init();await playbackState.init();await listeningHistory.init();await favorites.init();initialized=true;void hydrateQQCovers().catch(()=>{});if(autoScan)void store.scan().catch(()=>{});}catch(error){initializationError=error;initializationFailedAt=Date.now();}finally{initializing=undefined;}})();return initializing;
  }
  const audioCompatibility = new AudioCompatibility(store.dataDir)
  const pcm = new PCMStream()
  // Retained read-only to continue serving previously cached covers/lyrics for existing users.
  const qq = new QQMetadata(path.join(store.dataDir, 'qq-cache-v1'),{sidecar:new MusicSidecar(store)})
  const qqCovers = new Map()
  store.metadataArtwork=albumId=>{
    const album=store.index.albums.find(a=>a.id===albumId);if(!album)return null;
    for(const track of album.tracks){const cache=qqCovers.get(track.id);if(cache?.cover&&cache.trackKey===qqTrackKey({...track,albumTitle:album.title}))return {path:cache.coverPath,allowedRoot:cache.cacheRoot};}
    return null;
  }
  let coverRevision=0,libraryRevision=0
  const originalChange=store.onChange?.bind(store)
  store.onChange=(...args)=>{libraryRevision++;return originalChange?.(...args)}
  const rememberCover=(id,value)=>{qqCovers.set(id,value);coverRevision++}
  const originalSnapshot = store.snapshot.bind(store)
  store.snapshot = () => {
    const value = originalSnapshot()
    for(const album of value.albums) {
      if(album.coverUrl) continue
      const selected = album.tracks.map(track=>({track,cache:qqCovers.get(track.id)})).find(({track,cache})=>cache?.cover&&cache.trackKey===qqTrackKey({...track,albumTitle:album.title}))
      if(selected) album.coverUrl = `/api/qq/cover/${selected.track.id}?v=${encodeURIComponent(selected.cache.mid)}`
    }
    return value
  }
  let hydratedIndex,hydrationTask,migrationStatus;
  function hydrateQQCovers(){
    if(hydratedIndex===store.index)return Promise.resolve();
    if(hydrationTask)return hydrationTask;
    const index=store.index;
    hydrationTask=(async()=>{
      migrationStatus=await migrateMusicCaches(store,qq.sidecar,track=>qq.migrateFlat(track));
      migrationStatus.restored=await restoreAssetArchives(store,qq.sidecar,store.dataDir);
      const legacyIds=new Set(await fs.readdir(qq.directory).catch(()=>[])),folders=new Map();
      let cursor=0;
      async function worker(){
        while(cursor<index.albums.length){
          const album=index.albums[cursor++];if(album._cover){try{await fs.access(album._cover.path);continue;}catch{delete album._cover;coverRevision++;}}
          for(const item of album.tracks){
            const flatTrack={...item,albumTitle:album.title},flat=await qq.sidecar.readFlat(flatTrack,qqTrackKey(flatTrack));
            if(flat?.cover){rememberCover(item.id,flat);break;}
            const folder=item._path&&path.dirname(item._path);if(!folder)continue;
            if(!folders.has(folder))folders.set(folder,Promise.all([SIDECAR_DIRECTORY,LEGACY_SIDECAR_DIRECTORY].map(name=>fs.access(path.join(folder,name)).then(()=>true).catch(()=>false))).then(found=>found.some(Boolean)));
            if(!await folders.get(folder)&&!legacyIds.has(item.id))continue;
            const record=store.trackRecord(item.id);if(!record||record.offline)continue;
            const cache=await qq.cached({...record.track,albumTitle:record.albumTitle});
            if(cache){rememberCover(item.id,cache);if(cache.cover)break;}
          }
        }
      }
      await Promise.all(Array.from({length:4},()=>worker()));hydratedIndex=index;
    })().finally(()=>{hydrationTask=undefined;});return hydrationTask;
  }
  let cachedIndex,cachedKey,cachedBody,cachedEtag;
  async function libraryResponse(request,response){
    await store.reloadRules();void hydrateQQCovers().catch(()=>{});
    // 外接硬盘重新可用时自动重扫，前端轮询 /api/library 即可无感恢复在线状态。
    void store.probeOfflineRoots?.().catch(()=>{});
    const key=JSON.stringify([libraryRevision,coverRevision,store.rules,store.config,store.scanStatus,store.enrichStatus,store.introductionsStatus,!!hydrationTask]);
    if(cachedIndex!==store.index||key!==cachedKey||!cachedBody){
      cachedIndex=store.index;cachedKey=key;
      cachedBody=JSON.stringify({...store.snapshot(),hydrating:!!hydrationTask});
      cachedEtag='"'+createHash('sha1').update(cachedBody).digest('hex')+'"';
    }
    response.setHeader('ETag',cachedEtag);response.setHeader('Cache-Control','private, no-cache');
    if(request.headers['if-none-match']===cachedEtag){response.writeHead(304);return response.end();}
    response.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});response.end(cachedBody);
  }
  const terrain=new TerrainStore(store);

  const server = http.createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'same-origin')
    try {
      const host = new URL(`http://${request.headers.host ?? ''}`)
      if (!LOOPBACK.has(host.hostname)) return json(response, 403, { error: '本服务仅接受 localhost 请求' })
      const url = new URL(request.url, host)
      if (request.headers['sec-fetch-site'] === 'cross-site' || request.headers.origin && request.headers.origin !== host.origin) return json(response, 403, { error: '不接受跨站点访问本地曲库' })
      const route = decodeURIComponent(url.pathname)
      if (route.includes('\0') || route.includes('\\')) return json(response, 400, { error: '无效路径' })
      const get = request.method === 'GET' || request.method === 'HEAD'
      if(lazyInit&&!initialized){
        if(route==='/api/health')return json(response,200,{service:'soundscape-local-music',projectDir:PROJECT_DIR,pid:process.pid,ready:false});
        if(route.startsWith('/api/')){
          if(initializationError){
            if(route==='/api/library'&&Date.now()-initializationFailedAt>=initializationRetryMs){void initialize();return json(response,202,{loading:true});}
            return json(response,500,{error:'音乐库读取失败：'+initializationError.message});
          }
          if(route==='/api/library'){
            if(!initializing&&!initializationScheduled){
              initializationScheduled=true;
              response.once('finish',()=>setImmediate(()=>{initializationScheduled=false;void initialize();}));
            }
            return json(response,202,{loading:true});
          }
          if(route==='/api/playlists')return json(response,202,{playlists:[],loading:true});
          if(route==='/api/playback-state'&&get)return json(response,202,{loading:true});
          if(route==='/api/history'&&get)return json(response,202,{events:[],loading:true});
          if(route==='/api/favorites'&&get)return json(response,202,{items:[],loading:true});
          if(route==='/api/library/status')return json(response,200,{scan:{running:false},initializing:true});
          return json(response,503,{error:'音乐库正在加载，请稍后重试'});
        }
      }
      const terrainRoute=/^\/api\/soundscape\/terrain\/(track-[a-f0-9]+)$/.exec(route);
      if(terrainRoute&&get)return json(response,200,await terrain.get(terrainRoute[1]));
      if(route==='/api/soundscape/terrain-cache'&&request.method==='DELETE'){await terrain.clear();return json(response,200,{cleared:true})}
      const appearanceRoute=/^\/api\/playlists\/([0-9a-f-]{36})\/appearance$/.exec(route);
      if(appearanceRoute&&request.method==='PATCH'){const value=await bodyJson(request);if(value.artworkRef&&!store.snapshot().albums.some(a=>a.id===value.artworkRef))return json(response,400,{error:'封面不存在'});return json(response,200,{appearance:await playlists.appearance(appearanceRoute[1],value)})}
      const tagRoute=/^\/api\/track-tags\/(track-[a-f0-9]+)$/.exec(route)
      if(tagRoute&&request.method==='POST')return json(response,200,await writeTrackTags(store,tagRoute[1],await bodyJson(request)))
      const qqRoute = /^\/api\/qq\/(cache|search|select|cover)\/(track-[a-f0-9]+)$/.exec(route)
      if(qqRoute) {
        const [,action,id]=qqRoute, record=store.trackRecord(id)
        if(!record||record.offline)return json(response,404,{error:'本地歌曲不可用'})
        const track={...record.track,albumTitle:record.albumTitle}
        if(action==='cache'&&get)return json(response,200,{result:publicQQResult(await qq.cached(track))})
        if(action==='cover'&&get){const cache=await qq.cached(track);if(!cache?.cover)return json(response,404,{error:'尚无缓存封面'});return await serveFile(request,response,{path:cache.coverPath,allowedRoot:cache.cacheRoot,mime:cache.coverMime||'image/jpeg'})}
        if(request.method!=='POST')return json(response,405,{error:'需要POST请求'})
        const body=await bodyJson(request)
        return json(response,410,{error:'1.6 已移除在线歌词与封面获取'});
      }
      if (route === '/api/health' && get) return json(response, 200, { service: 'soundscape-local-music', projectDir: PROJECT_DIR, pid: process.pid })
      if (route === '/api/playback-state') {
        if (get) return json(response, 200, playbackState.get())
        if (request.method === 'PUT' || request.method === 'POST') {
          return json(response, 200, await playbackState.save(await bodyJson(request)))
        }
        return json(response, 405, { error: '不支持的请求方法' })
      }
      if (route === '/api/history') {
        if (get) return json(response, 200, listeningHistory.snapshot())
        if (request.method === 'POST') {
          const value = await bodyJson(request, 512 * 1024)
          if (Array.isArray(value.importEvents)) {
            return json(response, 200, { ...await listeningHistory.importLegacy(value.importEvents), ...listeningHistory.snapshot() })
          }
          const event = await listeningHistory.record(value)
          return json(response, 201, { event, ...listeningHistory.snapshot() })
        }
        if (request.method === 'DELETE') return json(response, 200, await listeningHistory.clear())
        return json(response, 405, { error: '不支持的请求方法' })
      }
      if (route === '/api/favorites/appearance' && request.method === 'PATCH') {
        const value = await bodyJson(request)
        if (value.artworkRef && !store.snapshot().albums.some((a) => a.id === value.artworkRef)) {
          return json(response, 400, { error: '封面不存在' })
        }
        return json(response, 200, await favorites.setAppearance(value))
      }
      if (route === '/api/favorites') {
        if (get) return json(response, 200, favorites.snapshot())
        if (request.method === 'POST') {
          const value = await bodyJson(request)
          return json(response, 200, await favorites.add(value.trackId))
        }
        return json(response, 405, { error: '不支持的请求方法' })
      }
      const favoriteItem = /^\/api\/favorites\/(track-[A-Za-z0-9-]+)$/.exec(route)
      if (favoriteItem && request.method === 'DELETE') {
        return json(response, 200, await favorites.remove(favoriteItem[1]))
      }
      if (route === '/api/metadata-check/batch' && request.method === 'POST') {
        const value = await bodyJson(request, 512 * 1024)
        return json(response, 200, await inspectBatchMetadata(store, qq, value.trackIds, readTrackLyrics))
      }
      if (route === '/api/local-assets/cover' && request.method === 'POST') {
        const value = await bodyJson(request, 24 * 1024 * 1024)
        return json(response, 200, await saveLocalCover(store, value))
      }
      if (route === '/api/local-assets/lyrics' && request.method === 'POST') {
        const value = await bodyJson(request, 2 * 1024 * 1024)
        return json(response, 200, await saveLocalLyrics(store, value))
      }
      const revealRoute = /^\/api\/tracks\/(track-[A-Za-z0-9-]+)\/reveal$/.exec(route)
      if (revealRoute && request.method === 'POST') {
        const descriptor = store.trackPath(revealRoute[1])
        if (!descriptor) return json(response, 404, { error: '歌曲不存在或目录离线' })
        const [actualPath, actualRoot] = await Promise.all([fs.realpath(descriptor.path), fs.realpath(descriptor.root)])
        if (!pathIsWithin(actualRoot, actualPath)) return json(response, 403, { error: '歌曲已移出配置的音乐目录' })
        const stat = await fs.stat(actualPath)
        if (!stat.isFile()) return json(response, 404, { error: '音频文件不存在' })
        if (process.platform === 'win32') {
          const child = spawn('explorer.exe', [`/select,${actualPath}`], { windowsHide: false, detached: true, stdio: 'ignore' })
          child.unref()
        }
        return json(response, 200, { revealed: true })
      }
      const metadataCheck = /^\/api\/metadata-check\/(track-[a-f0-9]+)$/.exec(route)
      if (metadataCheck && get) return json(response,200,await inspectTrackMetadata(store,qq,metadataCheck[1],readTrackLyrics))
      if (metadataCheck && request.method==='POST') {
        const value=await bodyJson(request)
        if(value.action!=='instrumental')return json(response,400,{error:'不支持的歌词操作'})
        return json(response,200,await createInstrumentalLyrics(store,metadataCheck[1]))
      }
      if (route === '/api/library/status' && get) { void store.probeOfflineRoots?.().catch(()=>{}); return json(response, 200, { scan: { ...store.scanStatus }, revision:libraryRevision+coverRevision, hydrating:!!hydrationTask }) }
      if(route==='/api/metadata-migration/status'&&get)return json(response,200,migrationStatus||{running:!!hydrationTask});
      if (route === '/api/library' && get) return await libraryResponse(request,response)
      if (route === '/api/library/scan' && request.method === 'POST') {
        const value = await bodyJson(request)
        const roots = value.roots === undefined ? undefined : safeRootList(value.roots)
        if (roots !== undefined) {
          while (store.scanPromise) await store.scanPromise
        } else if (store.scanPromise) return json(response, 202, store.snapshot())
        void store.scan({ roots }).catch(() => {})
        return json(response, 202, store.snapshot())
      }
      if (route === '/api/genre-rules' && get) {
        await store.reloadRules()
        return json(response, 200, store.rules)
      }
      if (route === '/api/genre-rules' && request.method === 'POST') return json(response, 200, await store.updateRules(await bodyJson(request)))
      if (['/api/config', '/api/library/config'].includes(route)) {
        if (get) return json(response, 200, { ...store.config, musicBrainzConfigured: !!store.musicBrainzContact })
        if (request.method === 'POST') {
          const value = await bodyJson(request)
          if (value.roots !== undefined && store.scanPromise) return json(response, 409, { error: '正在扫描，请完成后再更改根目录' })
          return json(response, 200, { ...await store.updateConfig(value), musicBrainzConfigured: !!store.musicBrainzContact })
        }
      }
      if (route === '/api/library/enrich') return json(response, 410, { error: 'MusicBrainz 功能已移除' })
      if (route === '/api/library/introductions' && request.method === 'POST') {
        const value = await bodyJson(request)
        if (value.albumIds !== undefined && (!Array.isArray(value.albumIds) || value.albumIds.length > 10000 || value.albumIds.some((id) => typeof id !== 'string'))) return json(response, 400, { error: 'albumIds 必须是专辑 ID 数组' })
        if (value.force !== undefined && typeof value.force !== 'boolean') return json(response, 400, { error: 'force 必须为布尔值' })
        void store.updateIntroductions({ albumIds: value.albumIds, force: value.force ?? false }).catch(() => {})
        return json(response, 202, store.snapshot())
      }
      if (route === '/api/playlists' && get) return json(response, 200, { version: 1, playlists: await playlists.list(store) })
      if (route === '/api/playlists' && request.method === 'POST') {
        const value = await bodyJson(request)
        if (typeof value.name !== 'string') return json(response, 400, { error: 'name 必须是文本' })
        const playlist = await playlists.create(value.name, value.appearance)
        return json(response, 201, { playlist: (await playlists.list(store)).find((entry) => entry.id === playlist.id) })
      }
      const playlistTrack = /^\/api\/playlists\/([0-9a-f-]{36})\/tracks(?:\/([a-f0-9]{24}))?$/.exec(route)
      const playlistRoute = /^\/api\/playlists\/([0-9a-f-]{36})$/.exec(route)
      if (playlistTrack) {
        const [, playlistId, itemId] = playlistTrack
        if (request.method === 'POST' && !itemId) {
          const value = await bodyJson(request)
          const result = await playlists.addTracks(playlistId, value.trackIds, store)
          return json(response, 200, { ...result, playlist: (await playlists.list(store)).find((entry) => entry.id === playlistId) })
        }
        if (request.method === 'PUT' && !itemId) {
          const value = await bodyJson(request)
          await playlists.reorder(playlistId, value.itemIds)
          return json(response, 200, { playlist: (await playlists.list(store)).find((entry) => entry.id === playlistId) })
        }
        if (request.method === 'DELETE' && itemId) {
          await playlists.removeTrack(playlistId, itemId)
          return json(response, 200, { playlist: (await playlists.list(store)).find((entry) => entry.id === playlistId) })
        }
      }
      if (playlistRoute) {
        const [, playlistId] = playlistRoute
        if (request.method === 'PATCH') {
          const value = await bodyJson(request)
          if (typeof value.name !== 'string') return json(response, 400, { error: 'name 必须是文本' })
          await playlists.rename(playlistId, value.name)
          return json(response, 200, { playlist: (await playlists.list(store)).find((entry) => entry.id === playlistId) })
        }
        if (request.method === 'DELETE') {
          await playlists.delete(playlistId)
          return json(response, 200, { ok: true })
        }
      }
      const preparing=/^\/api\/audio-preparation\/(track-[a-zA-Z0-9-]+)$/.exec(route)
      if(preparing&&get){if(!store.trackPath(preparing[1]))return json(response,404,{error:'歌曲不存在'});return json(response,200,store.sacd.status.get(preparing[1])||{running:false,phase:'idle',percent:0})}
      const audio = /^\/api\/audio\/([a-zA-Z0-9-]+)$/.exec(route)
      const artwork = /^\/api\/artwork\/([a-zA-Z0-9-]+)$/.exec(route)
      if ((audio || artwork) && get) {
        let file = audio ? store.trackFile(audio[1]) : store.artworkFile(artwork[1])
        if (!file) return json(response, 404, { error: '索引中没有此文件' })
        if (audio && file.cueStart !== undefined) {
          const through = url.searchParams.get('through')
          if (through !== null) {
            const last = store.trackFile(through)
            if (!last || last.path !== file.path || !Number.isFinite(last.cueStart) ||
                last.cueStart < file.cueStart || !(last.duration > 0))
              return json(response, 400, { error: '无效的连续 CUE 播放范围' })
            file = { ...file, duration: last.cueStart - file.cueStart + last.duration }
          }
          return await pcm.serve(request,response,file,parseRange)
        }
        if (audio && (url.searchParams.get('compat') === '1' || needsAudioDecode(file.path, file.codec))) {
          if(file.sacdTrack)file=await store.sacd.prepare(file)
          const large=(file.duration||0)*(file.sampleRate||44100)*(file.numberOfChannels||2)*4>900*1024*1024
          if(file.sacdTrack||/\.(dsf|dff|tta)$/i.test(file.path)||large)return await pcm.serve(request,response,file,parseRange)
          file = await audioCompatibility.prepare(file)
        }
        return await serveFile(request, response, file, { cache: artwork ? 'private, max-age=3600' : 'private, no-cache' })
      }
      const lyrics = /^\/api\/lyrics\/(track-[A-Za-z0-9-]+)$/.exec(route)
      if (lyrics && get) {
        const local=await readTrackLyrics(store,lyrics[1]);
        const record=store.trackRecord(lyrics[1]);const cache=record&&!record.offline?await qq.cached({...record.track,albumTitle:record.albumTitle}):null
        return json(response,200,local.found?{...local,translation:local.translation||cache?.translation||''}:cache?.lyrics?{found:true,text:cache.lyrics,translation:local.translation||cache.translation||'',source:cache.storage==='music-folder'?'音乐目录缓存':'QQ音乐缓存',url:cache.source}:local)
      }
      if (route.startsWith('/api/')) return json(response, 404, { error: 'API 不存在或请求方法不支持' })
      if (!get) return json(response, 405, { error: '只接受 GET/HEAD' })
      const asset = path.resolve(distDir, `.${route === '/' ? '/index.html' : route}`)
      return await serveFile(request, response, { path: asset, allowedRoot: distDir }, { cache: route.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' })
    } catch (error) {
      if (!response.headersSent) {
        const extra = error.exists ? { exists: true, existingName: error.existingName } : {}
        json(response, error.status ?? (['ENOENT', 'ENOTDIR'].includes(error.code) ? 404 : 400), { error: error.message, ...extra })
      } else response.destroy()
    }
  })
  server.requestTimeout = 30_000
  server.once('listening', () => { if(initialized){void hydrateQQCovers().catch(()=>{}); if(autoScan)void store.scan().catch(() => {})} })
  return { server, store }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const portFlag = process.argv.indexOf('--port')
  const port = Number(portFlag >= 0 ? process.argv[portFlag + 1] : process.env.PORT ?? 5173)
  const { server, store } = await createMusicServer({lazyInit:true})
  server.on('error', (error) => { console.error(error.message); process.exitCode = 1 })
  server.listen(port, '127.0.0.1', () => {
    console.log(`SoundScape Local Music  http://127.0.0.1:${port}/`)
    console.log(`音乐索引：${store.dataDir}`)
    console.log(`音乐目录：${store.config.roots.join('、') || '尚未配置，在界面添加目录'}`)
  })
  const close = () => { server.close(() => process.exit()); server.closeAllConnections() }
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
}
