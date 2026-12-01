import { DEFAULT_BRAND_RGB, DEFAULT_ACCENT } from "./soundscape/theme";
import {MetadataReview} from "./soundscape/metadata-review";

import { AdaptiveBrandIcon, NIGHT_BRAND_RGB } from "./soundscape/adaptive-brand";
import brandIconSvg from "./soundscape/brand-icon.svg?raw";
import {albumNoteGroups,noteMarkup} from "./soundscape/staff-navigation";

import { BUILD_VERSION } from "./build-version";
import { coverColor, readableAccent, lineProgress, type RGB } from "./soundscape/color-lyrics";
import { navIcon, variants, variantFor } from "./soundscape/artwork";
import { installSleeveDrag, listeningView, listeningVisual } from "./soundscape/listening-visual";
import { readHistory, rememberTrack } from "./soundscape/history";
import { bindMediaSession } from "./soundscape/media-session";
import {
  buildLibrarySearchIndex,
  findArtistProfile,
  searchLibrary,
  type LibrarySearchIndex,
} from "./soundscape/library-search";
import {
  filterHistoryByRange,
  recordThresholdSeconds,
  summarizeHistory,
  type HistoryRange,
} from "./soundscape/listening-stats";
import {
  defaultSortDirection,
  normalizeSortDirection,
  normalizeSortMode,
  sortAlbums,
  type AlbumSortMode,
  type SortDirection,
} from "./soundscape/album-sort";
import {
  formatGainDb,
  normalizeReplayGainMode,
  type ReplayGainMode,
} from "./soundscape/replay-gain";
import "./soundscape/soundscape.css";
import "./soundscape/refresh.css";
import { MusicPlayer, type MusicPlayerState, type PlayMode } from "./music-player";
import type {
  FavoriteItem,
  ListeningEvent,
  MusicLibrary,
  MusicAlbum,
  MusicTrack,
  MusicPlaylist,
  PersistedPlaybackState,
} from "./music-types";
import { parseBilingualLrc, activeLyricIndex, type LyricLine } from "./lyrics";


import {
  api,
  service,
  migratePreferences,
  preferenceStorage,
  escape as e,
  time,
  cassette,
} from "./soundscape/service";


const PLAY_MODE_META: Record<PlayMode, { label: string; icon: string }> = {
  order: { label: "顺序播放", icon: "mode-order" },
  "repeat-all": { label: "列表循环", icon: "mode-repeat-all" },
  "repeat-one": { label: "单曲循环", icon: "mode-repeat-one" },
  shuffle: { label: "随机播放", icon: "mode-shuffle" },
};
const PLAYBACK_STORAGE_KEY = "soundscape-playback-v1";

const prefs = migratePreferences(preferenceStorage),
  player = new MusicPlayer({
    volume: prefs.volume,
    muted: prefs.muted === true,
    playMode: prefs.playMode,
    replayGainMode: normalizeReplayGainMode(prefs.replayGainMode),
    gaplessEnabled: prefs.gaplessEnabled !== false,
    songFadeEnabled: false,
  });
let state = player.state,
  library: MusicLibrary = {
    version: 1,
    albums: [],
    genres: [],
    roots: [],
    scan: { running: false },
    onlineEnabled: false,
  },
  lists: MusicPlaylist[] = [],
  route = "albums",
  albumId = "",
  listId = "",
  query = "",
  sort: AlbumSortMode = normalizeSortMode(prefs.sortMode),
  sortDir: SortDirection = normalizeSortDirection(prefs.sortDir, sort),
  genre = "",
  lyricRevision = 0,
  lyrics: LyricLine[] = [],
  lyricIndex = -2,
  lastTrack = "",
  playbackRestored = false,
  selectedArtistKey = "",
  searchTracksExpanded = false,
  auditMode = false,
  historyRange: HistoryRange = "all",
  historyLimit = 50,
  historyEvents: ListeningEvent[] = [],
  historyLoaded = false,
  favoriteItems: FavoriteItem[] = [],
  favoriteIds = new Set<string>(),
  favoriteAppearance: MusicPlaylist["appearance"] = { version: 1, variantId: "B03" },
  favoritesLoaded = false;
// Keep legacy local history as migration source & offline fallback.
let historyIds = readHistory(preferenceStorage.getItem("soundscape-history-v1"));
function readTimes(key:string):Record<string,number>{try{const v=JSON.parse(localStorage.getItem(key)||'{}');return Object.fromEntries(Object.entries(v).filter(([,n])=>typeof n==='number'&&Number.isFinite(n)&&n>0)) as Record<string,number>;}catch{return {};}}
const playlistTimes=readTimes("soundscape-playlist-times"),historyTimes=readTimes("soundscape-listening-times");
let pendingPlaylistId="";function markPlaylist(){pendingPlaylistId=listId;}
function formatDurationTotal(totalSeconds: number) {
  const mins = Math.round((totalSeconds || 0) / 60);
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}
function historyMarkup() {
  const scoped = filterHistoryByRange(historyEvents, historyRange);
  const resolved = scoped
    .map((ev) => ({ event: ev, track: track(ev.trackId) }))
    .filter((item): item is { event: ListeningEvent; track: MusicTrack } => !!item.track);
  if (!resolved.length) {
    return `<div class="empty"><p>${historyRange === "month" ? "近 30 天暂无播放记录" : "暂无播放记录"}</p></div>`;
  }
  const summary = summarizeHistory(scoped, track, albumFor);
  let lastGroup = "";
  const shown = resolved.slice(0, historyLimit);
  return `<section class="history-stats">
    <div class="stat-card"><strong>${summary.totalPlays}</strong><small>累计聆听（次）</small></div>
    <div class="stat-card"><strong>${formatDurationTotal(summary.totalSeconds)}</strong><small>累计聆听时长</small></div>
    <div class="stat-card"><strong>${summary.uniqueTracks}</strong><small>听过曲目（首）</small></div>
  </section>
  <section class="frequent-artists"><h2>常听歌手</h2><p>按实际播放次数统计</p><div>${summary.topArtists.map((a) => `<button class="stat-chip" data-artist="${e(a.name)}">${e(a.name)} <small>${a.count} 次</small></button>`).join("")}</div></section>
  ${summary.topAlbums.length ? `<section class="frequent-albums"><h2>常听专辑</h2><div class="frequent-album-grid">${summary.topAlbums.map(({ album, count }) => `<button class="frequent-album-card" data-album="${e(album.id)}">${cover(album)}<div><strong>${e(album.title)}</strong><small>${e(album.artist)} · ${count} 次</small></div></button>`).join("")}</div></section>` : ""}
  ${summary.topTracks.length ? `<section class="frequent-tracks"><h2>常听单曲</h2><div class="frequent-track-list">${summary.topTracks.map(({ track: t, count }, idx) => `<button class="frequent-track-row" data-play="${e(t.id)}" ${t.offline ? "disabled" : ""}><span>${idx + 1}</span><strong>${e(t.title)}</strong><small>${e(t.artist)}</small><em>${count} 次</em></button>`).join("")}</div></section>` : ""}
  <section class="history-tickets"><h2>聆听票根</h2>${shown.map(({ event: ev, track: t }) => {
    const stamp = ev.playedAt;
    const group = stamp ? new Date(stamp).toLocaleDateString() : "较早记录 · 未记录时间";
    const heading = group !== lastGroup ? `<h3>${e(group)}</h3>` : "";
    lastGroup = group;
    return heading + `<div class="history-ticket">${cover(albumFor(t.id))}<button data-play="${e(t.id)}" ${t.offline ? "disabled" : ""}><strong>${e(t.title)}</strong><small>${e(t.artist)} · ${e(albumFor(t.id)?.title || "")}</small></button><span class="ticket-time">${stamp ? new Date(stamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "时间未记录"}<small>${time(t.duration)}</small></span><details class="more-menu"><summary aria-label="歌曲更多操作">···</summary><div><button data-enqueue-next="${e(t.id)}">下一首播放</button><button data-enqueue="${e(t.id)}">加入队列</button><button data-favorite="${e(t.id)}">${favoriteIds.has(t.id) ? "取消喜欢" : "加入喜欢"}</button><button data-add="${e(t.id)}">加入歌单</button><button data-album="${e(t.albumId)}">查看专辑</button><button data-reveal="${e(t.id)}">打开文件所在位置</button></div></details></div>`;
  }).join("")}${resolved.length > historyLimit ? `<button class="load-more" data-action="history-more">加载更多记录 · ${shown.length} / ${resolved.length}</button>` : ""}</section>`;
}

const trackById = new Map<string,MusicTrack>();
const albumByTrackId = new Map<string,MusicAlbum>();
const albumSearch = new Map<string,string>();
const albumCollator = new Intl.Collator("zh-CN");
let searchIndex: LibrarySearchIndex = buildLibrarySearchIndex([]);
let libraryLoaded=false, dataKey="", listsKey="", coversHydrating=false;
let libraryError="";
let loadTask: Promise<void> | undefined;
let pageAlbums: MusicAlbum[] = [], shownAlbums=0;
let albumCache: {fragment:DocumentFragment,key:string,view:string}|undefined;
let usedAlbumCache=false;
let folderKey = "", albumFolderKey = "";
let noteGroups = albumNoteGroups(library);

const ALBUM_BATCH=80;
function indexLibrary(){
 metadataReview.prune(library.albums.flatMap(a=>a.tracks));
 noteGroups = albumNoteGroups(library);
 searchIndex = buildLibrarySearchIndex(library.albums);
 if(!noteGroups.some(g=>g.key===folderKey))folderKey="";
 trackById.clear();albumByTrackId.clear();albumSearch.clear();
 for(const a of library.albums){
  albumSearch.set(a.id,[a.title,a.artist,...a.tracks.map(t=>`${t.title} ${t.artist} ${t.relativePath}`)].join(" ").toLowerCase());
  for(const t of a.tracks){trackById.set(t.id,t);albumByTrackId.set(t.id,a);}
 }
}
let poll: ReturnType<typeof setTimeout>;
const match = matchMedia("(prefers-reduced-motion: reduce)");
const app =
  document.querySelector<HTMLDivElement>("#app") ||
  document.body.appendChild(document.createElement("div"));
app.className = "soundscape";
app.dataset.startup="loading";
app.dataset.audit="off";
app.innerHTML = `<aside class="sidebar"><a class="brand" href="#albums" aria-label="SOUNDSCAPE" title="SOUNDSCAPE ${BUILD_VERSION}">${brandIconSvg.replace("<svg ", '<svg class="sidebar-brand-icon" aria-hidden="true" ')}<span>SOUNDSCAPE</span></a><nav aria-label="主导航"><i class="dock-selection" aria-hidden="true"></i>${[["albums","专辑"],["playlists","歌单"],["playing","正在播放"],["queue","播放队列"],["history","音乐轨迹"]].map(([id,label])=>`<button data-route="${id}" aria-label="${label}" title="${label}">${navIcon(id)}<span>${label}</span></button>`).join("")}</nav><div class="sidebar-tools" aria-label="界面设置"><button data-action="dock-side" aria-label="将侧边栏移到右侧" title="将侧边栏移到右侧">${navIcon("dock-side")}</button><button data-action="theme" aria-label="切换为夜间主题" title="切换为夜间主题">${navIcon("theme")}</button></div></aside><section class="workspace"><main id="content" tabindex="-1"></main><button class="back-to-top" data-action="back-to-top" aria-label="回到顶部" title="回到顶部" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 5h12M7 13l5-5 5 5M12 8v11"/></svg></button></section><footer class="mini-player"><button id="mini-cover" data-route="playing" aria-label="打开正在播放"></button><div class="mini-info"><strong id="mini-title">尚未播放</strong><small id="mini-artist">选择一首本地歌曲</small></div><button id="mini-favorite" data-action="toggle-current-favorite" aria-label="加入喜欢" title="加入喜欢" disabled>${navIcon("heart")}</button><div class="transport"><button id="mini-play-mode" data-action="play-mode" data-mode="${state.playMode}" aria-label="${PLAY_MODE_META[state.playMode].label}" title="${PLAY_MODE_META[state.playMode].label}">${navIcon(PLAY_MODE_META[state.playMode].icon)}</button><button data-action="previous" aria-label="上一首" title="上一首 (Ctrl + ←)">${navIcon("previous")}</button><button data-action="toggle" aria-label="播放或暂停" id="mini-toggle">${navIcon("play")}</button><button data-action="next" aria-label="下一首" title="下一首 (Ctrl + →)">${navIcon("next")}</button><button data-action="stop" aria-label="停止" title="停止">${navIcon("stop")}</button></div><div class="mini-seek"><span id="elapsed">0:00</span><input id="seek" type="range" min="0" max="0" value="0" step=".1" aria-label="播放进度"><span id="duration">0:00</span></div><button data-action="lyrics">歌词</button><div class="volume-label"><button id="mini-mute" data-action="mute" aria-label="静音" title="静音 (M)">${navIcon("volume-high")}</button><input id="volume" type="range" min="0" max="1" step=".01" value="${state.muted ? 0 : state.volume}" aria-label="音量"></div></footer><div id="toast" role="status" aria-live="polite"></div><dialog id="dialog"><div class="dialog-heading"><strong id="dialog-title"></strong><button id="close-dialog" aria-label="关闭">×</button></div><div id="dialog-body"></div></dialog>`;
const $ = <T extends Element = HTMLElement>(s: string) =>
  document.querySelector<T>(s)!;
const content = $("#content");
const metadataReview=new MetadataReview();
let metadataFilter="all",metadataRefreshTimer=0;
function syncMetadataReview(){
  const progress=document.querySelector('#metadata-progress');if(progress)progress.textContent=metadataReview.progress();
  const albumProgress=document.querySelector('#metadata-album-progress');if(albumProgress)albumProgress.textContent=metadataReview.progress();
  document.querySelectorAll<HTMLButtonElement>('[data-action="metadata-check"],[data-action="metadata-check-album"],[data-action="metadata-cover"],[data-action="metadata-lyrics"],[data-action="metadata-cover-album"],[data-action="metadata-lyrics-album"]').forEach(button=>{button.disabled=metadataReview.running;});
  document.querySelectorAll<HTMLButtonElement>('[data-action="metadata-stop"]').forEach(button=>{button.hidden=!metadataReview.running;button.disabled=metadataReview.stopping;button.textContent=metadataReview.stopping?'停止中…':'停止';});
  document.querySelectorAll<HTMLElement>('[data-metadata-album]').forEach(node=>{const album=library.albums.find(a=>a.id===node.dataset.metadataAlbum);if(album){const markup=metadataReview.badges(album);if(node.innerHTML!==markup)node.innerHTML=markup;}});
  document.querySelectorAll<HTMLElement>('[data-metadata-track]').forEach(node=>{const t=track(node.dataset.metadataTrack!);if(t){node.textContent=metadataReview.label(t);const tone=metadataReview.labelTone(t);if(node.classList.contains('missing')!==(tone==='missing'))node.classList.toggle('missing',tone==='missing');if(node.classList.contains('pending')!==(tone==='pending'))node.classList.toggle('pending',tone==='pending');}});
}
metadataReview.changed=()=>{
  albumCache=undefined;
  if(metadataRefreshTimer)return;
  metadataRefreshTimer=window.setTimeout(()=>{metadataRefreshTimer=0;albumCache=undefined;syncMetadataReview();},180);
};
async function checkMetadata(tracks:readonly MusicTrack[],automatic=false,fields?:'lyrics'|'cover'){
  if(metadataReview.running)return;
  await metadataReview.check(tracks,automatic,fields);
  if(automatic){await load();if(state.currentTrack)await loadLyrics(state.currentTrack);}
  syncMetadataReview();
  if(route==='albums'&&metadataFilter!=='all'){const scroll=content.scrollTop;refreshAlbumResults(Math.max(ALBUM_BATCH,shownAlbums));content.scrollTop=scroll;}
}
// Local validation is explicitly part of scanning, never a startup task.
function maybeAutoCheck() {}
let scanTask: Promise<void> | undefined;
function scanAndCheck(roots?: string[]): Promise<void> {
  if (scanTask) return roots ? scanTask.then(() => scanAndCheck(roots)) : scanTask;
  scanTask = (async () => {
    if (metadataReview.running) { metadataReview.stop(); while(metadataReview.running) await new Promise(resolve=>setTimeout(resolve,100)); }
    await api("/api/library/scan", roots ? {roots} : {});
    await load(true);
    for (;;) {
      const status=await api<{scan:{running:boolean;error?:string}}>("/api/library/status");
      library.scan=status.scan; updateScanStatus();
      if (!status.scan.running) { if(status.scan.error) throw new Error(status.scan.error); break; }
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    await load(true);
    if (auditMode) await checkMetadata(library.albums.flatMap(a=>a.tracks));
  })().finally(()=>{scanTask=undefined;});
  return scanTask;
}
const backToTop = $(".back-to-top");
function syncBackToTop() {
  backToTop.hidden = !["albums", "album", "artist"].includes(route) || content.scrollTop < 320;
}
content.addEventListener("scroll", syncBackToTop, {passive:true});
const cancelSleeveDrag = installSleeveDrag(app, staticMotion);
const adaptiveBrand = new AdaptiveBrandIcon($<SVGSVGElement>(".sidebar-brand-icon"));
function notice(text: string) {
  $("#toast").textContent = text;
  $("#toast").classList.add("shown");
  setTimeout(() => $("#toast").classList.remove("shown"), 4500);
}
let coverRGB: RGB | undefined;
let coverRequest = 0;
const paletteCache = new Map<string, RGB | undefined>();
function applyCoverPalette() {
 const dark = prefs.theme === "dark";
 const fallback: RGB = dark ? NIGHT_BRAND_RGB : DEFAULT_BRAND_RGB;
 const rgb = coverRGB || fallback;
 void adaptiveBrand.update(undefined,false);
 document.documentElement.style.setProperty("--cover-color", `rgb(${rgb.join(",")})`);
 document.documentElement.style.setProperty("--accent", DEFAULT_ACCENT);
 document.documentElement.style.setProperty("--accent-text", readableAccent(fallback,dark));
 document.documentElement.style.setProperty("--lyric-accent", readableAccent(rgb,dark));
}
async function extractCoverPalette(url?: string) {
 const request = ++coverRequest;
 coverRGB = undefined; applyCoverPalette();
 if(!url) return;
 if(paletteCache.has(url)){coverRGB=paletteCache.get(url);applyCoverPalette();return;}
 try {
  const img = new Image(); img.crossOrigin="anonymous"; img.src=url; await img.decode();
  const canvas = document.createElement("canvas");canvas.width=32;canvas.height=32;
  const ctx=canvas.getContext("2d",{willReadFrequently:true})!;ctx.drawImage(img,0,0,32,32);
  const rgb=coverColor(ctx.getImageData(0,0,32,32).data);paletteCache.set(url,rgb);
  if(request===coverRequest){coverRGB=rgb;applyCoverPalette();}
 } catch { if(request===coverRequest){coverRGB=undefined;applyCoverPalette();} }
}
function persist(key:string,value:unknown){try{localStorage.setItem(key,JSON.stringify(value));}catch{}}
function save() {
  persist("soundscape-preferences-v1", prefs);
  let old = {};
  try {
    old = JSON.parse(localStorage.getItem("rhine-music-preferences") || "{}");
  } catch {}
  persist(
    "rhine-music-preferences",
    {
      ...old,
      volume: prefs.volume,
      songFade: prefs.songFade,
    },
  );
  document.documentElement.dataset.theme = prefs.theme;
  app.dataset.dock = prefs.dockSide === "right" ? "right" : "left";
  delete prefs.dockExpanded;delete prefs.motion;delete prefs.reduced;delete prefs.intensity;
  const dockButton=document.querySelector<HTMLElement>('[data-action="dock-side"]')!,themeButton=document.querySelector<HTMLElement>('.sidebar-tools [data-action="theme"]')!;
  const dockLabel=prefs.dockSide==="right"?"将侧边栏移到左侧":"将侧边栏移到右侧",themeLabel=prefs.theme==="dark"?"切换为日间主题":"切换为夜间主题";
  dockButton.title=dockLabel;dockButton.setAttribute("aria-label",dockLabel);dockButton.setAttribute("aria-pressed",String(prefs.dockSide==="right"));
  themeButton.title=themeLabel;themeButton.setAttribute("aria-label",themeLabel);themeButton.setAttribute("aria-pressed",String(prefs.theme==="dark"));
  document.documentElement.dataset.motion = staticMotion()
    ? "static"
    : "normal";
  document.querySelector<HTMLElement>(".turntable")?.setAttribute("data-theme","porcelain");
  document.querySelector<HTMLElement>(".turntable")?.setAttribute("aria-label","瓷白机芯唱机，随实际播放状态转动");
  applyCoverPalette();
}
function staticMotion() { return match.matches; }

function albumFor(id?: string) {
  return id ? albumByTrackId.get(id) : undefined;
}
function track(id: string) {
  return trackById.get(id);
}
function cover(a?: MusicAlbum, cls = "cover") {
  return a?.coverUrl
    ? `<img class="${cls}" src="${e(a.coverUrl)}" alt="${e(a.title)}封面" loading="lazy">`
    : `<div class="${cls} cover-placeholder" aria-label="无封面">${e(a?.title?.slice(0, 1) || "S")}</div>`;
}
function tracksMarkup(tracks: readonly MusicTrack[], showAlbum = false) {
  return `<div class="track-table"><div class="track-head"><span>#</span><span>歌曲 / 艺术家</span><span>文件信息</span><span>时长</span><span></span></div>${tracks.map((t, i) => {
    const liked = favoriteIds.has(t.id);
    const alb = showAlbum ? albumFor(t.id) : undefined;
    return `<div class="track ${t.id === state.currentTrack?.id ? "active" : ""}" data-row="${e(t.id)}"><button data-play="${e(t.id)}" ${t.offline ? "disabled" : ""} class="track-main"><span>${String(i + 1).padStart(2, "0")}</span><span><strong>${e(t.title)}</strong><small>${e(t.artist)}${alb ? " · " + e(alb.title) : ""}${t.offline ? " · 目录离线" : ""}</small><span class="metadata-track-label ${metadataReview.labelTone(t)}" data-metadata-track="${e(t.id)}">${e(metadataReview.label(t))}</span></span><span class="format">${e(t.format)}</span><span>${time(t.duration)}</span></button><div class="track-actions"><button data-favorite="${e(t.id)}" class="fav-btn ${liked ? "is-liked" : ""}" aria-label="${liked ? "取消喜欢" : "加入喜欢"}" aria-pressed="${liked}" title="${liked ? "取消喜欢" : "加入喜欢"}" data-tooltip="${liked ? "取消喜欢" : "加入喜欢"}">${navIcon(liked ? "heart-filled" : "heart")}</button><button data-enqueue-next="${e(t.id)}" aria-label="下一首播放" title="下一首播放" data-tooltip="下一首播放">${navIcon("play-next")}</button><button data-enqueue="${e(t.id)}" aria-label="加入队列" title="加入播放队列" data-tooltip="加入播放队列">${navIcon("enqueue")}</button><button data-add="${e(t.id)}" aria-label="加入歌单" title="加入歌单" data-tooltip="加入歌单">${navIcon("add")}</button><button data-info="${e(t.id)}" aria-label="歌曲资料" title="歌曲资料" data-tooltip="歌曲资料">${navIcon("more")}</button></div></div>`;
  }).join("")}</div>`;
}
let queueRenderKey = "";
function queueKey(){return JSON.stringify([state.queue.map(t=>t.id),state.currentIndex,state.transport]);}
function queueMarkup(){
 const current=state.currentTrack, upcoming=state.queue.slice(Math.max(0,state.currentIndex+1));
 return `<section class="page-heading"><div><h1>播放队列</h1><p>${upcoming.length} 首待播放</p></div><div class="queue-page-actions"><button data-action="queue-to-playlist" ${state.queue.length ? "" : "disabled"}>存为歌单</button><button data-action="clear-queue" ${upcoming.length ? "" : "disabled"}>清空待播</button></div></section><section class="queue-current"><h2>当前歌曲</h2>${current?`<div class="queue-row active">${cover(albumFor(current.id))}<button data-route="playing"><strong>${e(current.title)}</strong><small>${e(current.artist)} · ${e(albumFor(current.id)?.title||"")} · ${time(current.duration)} · ${state.playing?'正在播放':state.loading?'准备播放':state.transport==='idle'?'已停止':'已暂停'}</small></button></div>`:'<p class="folder-caption">尚未选择歌曲</p>'}</section><section><h2>待播放歌曲</h2>${upcoming.length?`<div class="queue-list">${upcoming.map((t,i)=>`<div class="queue-row ${i===0?"next-up":""}" draggable="true" data-queue-row="${e(t.id)}"><button class="queue-handle" aria-label="拖动排序；按 Alt 加方向键调整" title="拖动排序；Alt + ↑ / ↓" data-drag-id="${e(t.id)}">⠿</button>${cover(albumFor(t.id))}<span>${i===0?"下一首":i+1}</span><button data-queue-play="${e(t.id)}" ${t.offline?'disabled':''}><strong>${e(t.title)}</strong><small>${e(t.artist)} · ${e(albumFor(t.id)?.title||"")} · ${time(t.duration)}</small></button><button data-queue-remove="${e(t.id)}" aria-label="移出队列">×</button></div>`).join('')}</div>`:'<p class="folder-caption">暂无待播放歌曲，可在专辑歌曲旁点击“加入队列”。</p>'}</section>`;
}
function toolbar() {
  const dirLabel = sortDir === "desc" ? "当前降序，点击切换为升序" : "当前升序，点击切换为降序";
  return `<div class="library-toolbar"><input id="search" type="search" value="${e(query)}" placeholder="搜索歌曲、歌手、专辑、文件名… (Ctrl+F)" aria-label="搜索"><button data-action="roots">曲库目录</button><button data-action="scan">扫描音乐库</button><button data-action="audit-mode" aria-pressed="${auditMode}" class="${auditMode ? "is-active-tool" : ""}">曲库体检</button><select id="sort" aria-label="排序">${[
    ["album", "专辑名"],
    ["artist", "歌手"],
    ["year", "发行年份"],
    ["added", "最近添加"],
  ]
    .map(
      ([v, n]) =>
        `<option value="${v}" ${sort === v ? "selected" : ""}>按${n}</option>`,
    )
    .join("")}</select><button id="sort-dir" data-action="sort-dir" aria-label="${dirLabel}" title="${dirLabel}">${navIcon(sortDir === "desc" ? "sort-desc" : "sort-asc")}</button></div>`;
}
function cassettePicker(name:string, appearance:MusicPlaylist["appearance"], id:string) {
 const current=variantFor(id,appearance?.variantId);
 const selected=current.id;
 const families=[...new Set([...variants.filter(v=>!/^[A-E]0[1-5]$/.test(v.id)),...variants.filter(v=>/^[A-E]0[1-5]$/.test(v.id))].map(v=>v.family))];
 const half=Math.ceil(families.length/2);
 const leftFamilies=families.slice(0,half),rightFamilies=families.slice(half);
 const pillMarkup=(f:string,side:"left"|"right")=>{
  const group=variants.filter(v=>v.family===f);
  const swatches=[group[0],group[2],group[4]].filter(Boolean).map(v=>`<i style="background:${v.shell};box-shadow:inset 0 0 0 1px ${v.accent}55"></i>`).join("");
  const isCurrent=f===current.family;
  return `<button type="button" class="family-pill family-pill-${side}" role="tab" data-family="${e(f)}" aria-selected="${isCurrent?"true":"false"}" data-has-selected="${isCurrent?"true":"false"}"><span class="family-swatches" aria-hidden="true">${swatches}</span><span class="family-name">${e(f)}</span><span class="family-dot" aria-hidden="true"></span></button>`;
 };
 const setsMarkup=families.map(f=>{
  const group=variants.filter(v=>v.family===f);
  return `<div class="subpanel-family-set" data-family-set="${e(f)}" ${f===current.family?"":"hidden"}>${group.map(v=>`<label class="variant-tile" data-variant-id="${v.id}" data-variant-family="${e(v.family)}" data-variant-colorway="${e(v.colorway)}"><input type="radio" name="variantId" value="${v.id}" ${selected===v.id?"checked":""}><img src="/assets/cassettes/${v.file}" alt="${e(v.family+" "+v.colorway)}" loading="lazy"><span>${e(v.colorway)}</span><small>${v.id}</small></label>`).join("")}</div>`;
 }).join("");
 return `<div class="cassette-studio" data-picker-name="${e(name)}" data-picker-id="${e(id)}" data-selected="${selected}" data-active-family="${e(current.family)}"><div class="cassette-orbit"><div class="family-wing family-wing-left" role="tablist" aria-label="磁带风格系列">${leftFamilies.map(f=>pillMarkup(f,"left")).join("")}</div><div class="cassette-center-stage"><div class="cassette-hero-stage"><div id="cassette-preview">${cassette(name,appearance,id)}</div><div class="cassette-hero-caption"><span class="hero-mode-badge" data-hero-badge>已选</span><strong data-hero-title>${e(current.family)} · ${e(current.colorway)}</strong><code data-hero-id>${selected}</code></div></div><div class="cassette-subpanel" role="tabpanel" aria-label="系列配色缩略图"><div class="subpanel-head"><strong data-subpanel-family>${e(current.family)}</strong><small>悬停预览大图 · 点击选定（5 款）</small></div><div class="subpanel-grid">${setsMarkup}</div></div></div><div class="family-wing family-wing-right" role="tablist" aria-label="磁带风格系列">${rightFamilies.map(f=>pillMarkup(f,"right")).join("")}</div></div></div>`;
}
function bindCassetteStudio(root: ParentNode) {
 const studio=root.querySelector<HTMLElement>(".cassette-studio");
 if(!studio||studio.dataset.bound==="true")return;
 studio.dataset.bound="true";
 const pickerName=studio.dataset.pickerName||"新歌单";
 const pickerId=studio.dataset.pickerId||"new-playlist";
 const preview=studio.querySelector<HTMLElement>("#cassette-preview");
 const badge=studio.querySelector<HTMLElement>("[data-hero-badge]");
 const heroTitle=studio.querySelector<HTMLElement>("[data-hero-title]");
 const heroId=studio.querySelector<HTMLElement>("[data-hero-id]");
 const subFamily=studio.querySelector<HTMLElement>("[data-subpanel-family]");
 const footerSummary=studio.closest("form")?.querySelector<HTMLElement>("[data-selected-summary]");
 let hoverTimer:number|undefined;

 const showHero=(variantId:string,isPreview:boolean)=>{
  const v=variantFor(pickerId,variantId);
  if(preview)preview.innerHTML=cassette(pickerName,{version:1,variantId:v.id},pickerId);
  if(badge){badge.textContent=isPreview?"预览":"已选";badge.classList.toggle("is-preview",isPreview);}
  if(heroTitle)heroTitle.textContent=`${v.family} · ${v.colorway}`;
  if(heroId)heroId.textContent=v.id;
 };

 const activateFamily=(family:string)=>{
  if(!family||studio.dataset.activeFamily===family)return;
  studio.dataset.activeFamily=family;
  studio.querySelectorAll<HTMLElement>(".family-pill").forEach(btn=>{
   btn.setAttribute("aria-selected",btn.dataset.family===family?"true":"false");
  });
  studio.querySelectorAll<HTMLElement>(".subpanel-family-set").forEach(set=>{
   set.hidden=set.dataset.familySet!==family;
  });
  if(subFamily)subFamily.textContent=family;
 };

 const syncSelected=(variantId:string)=>{
  const v=variantFor(pickerId,variantId);
  studio.dataset.selected=v.id;
  studio.querySelectorAll<HTMLElement>(".family-pill").forEach(btn=>{
   btn.dataset.hasSelected=btn.dataset.family===v.family?"true":"false";
  });
  if(footerSummary)footerSummary.textContent=`已选：${v.family} · ${v.colorway} (${v.id})`;
  showHero(v.id,false);
 };

 studio.querySelectorAll<HTMLButtonElement>(".family-pill").forEach(btn=>{
  const fam=btn.dataset.family||"";
  btn.addEventListener("pointerenter",()=>{
   clearTimeout(hoverTimer);
   hoverTimer=window.setTimeout(()=>activateFamily(fam),65);
  });
  btn.addEventListener("pointerleave",()=>clearTimeout(hoverTimer));
  btn.addEventListener("focus",()=>activateFamily(fam));
  btn.addEventListener("click",()=>{clearTimeout(hoverTimer);activateFamily(fam);});
 });

 const subpanel=studio.querySelector<HTMLElement>(".cassette-subpanel");
 subpanel?.addEventListener("pointerleave",()=>{
  showHero(studio.dataset.selected||"A01",false);
 });
 studio.querySelectorAll<HTMLElement>(".variant-tile").forEach(tile=>{
  const vid=tile.dataset.variantId||"";
  tile.addEventListener("pointerenter",()=>{
   if(vid)showHero(vid,vid!==studio.dataset.selected);
  });
  tile.addEventListener("focusin",()=>{
   if(vid)showHero(vid,vid!==studio.dataset.selected);
  });
 });
 studio.addEventListener("change",(ev)=>{
  const input=ev.target as HTMLInputElement;
  if(input?.name==="variantId"&&input.value)syncSelected(input.value);
 });
 syncSelected(studio.dataset.selected||"A01");
}
const albumPages = new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))appendAlbumPage();},{root:content,rootMargin:"320px"});
function albumCard(a:MusicAlbum){return `<button class="album-card" data-album="${e(a.id)}">${cover(a)}<strong>${e(a.title)}</strong><small>${e(a.artist)} · ${a.tracks.length} 首</small><span class="metadata-badges" data-metadata-album="${e(a.id)}">${metadataReview.badges(a)}</span></button>`;}
function appendAlbumPage(amount=ALBUM_BATCH){
 const grid=document.querySelector(".album-grid");if(!grid||route!=="albums")return;
 albumPages.disconnect();document.querySelector("#more-albums")?.remove();
 const next=pageAlbums.slice(shownAlbums,shownAlbums+amount);shownAlbums+=next.length;
 grid.insertAdjacentHTML("beforeend",next.map(albumCard).join(""));
 if(shownAlbums<pageAlbums.length){grid.insertAdjacentHTML("afterend",`<button id="more-albums" class="load-more" data-action="more-albums">继续加载专辑 · ${shownAlbums} / ${pageAlbums.length}</button>`);albumPages.observe($("#more-albums"));}
}
function selectedAlbums(){
 const q=query.toLowerCase();const source=folderKey?[...(noteGroups.find(g=>g.key===folderKey)?.albums||[])]:library.albums;return sortAlbums(source.filter(a=>metadataReview.matches(a,metadataFilter)&&(!genre||a.genreId===genre)&&(!q||albumSearch.get(a.id)?.includes(q))),sort,sortDir,albumCollator);
}
function refreshFolderNavigation(){
 const host=document.querySelector("#album-folders");if(!host)return;
 const matching=new Set(library.albums.filter(a=>albumSearch.get(a.id)?.includes(query.toLowerCase())).map(a=>a.id));
 host.innerHTML=noteMarkup(noteGroups,folderKey,query?matching:undefined);

}
function renderSearchAggregation() {
  const host = document.querySelector("#search-results");
  const foldersHost = document.querySelector<HTMLElement>("#album-folders");
  if (!host) return;
  const trimmed = query.trim();
  if (!trimmed) {
    host.innerHTML = "";
    if (foldersHost) foldersHost.hidden = false;
    return;
  }
  if (foldersHost) foldersHost.hidden = true;
  const { tracks: matchedTracks, artists: matchedArtists } = searchLibrary(searchIndex, trimmed);
  const visibleTracks = searchTracksExpanded ? matchedTracks : matchedTracks.slice(0, 8);
  const tracksSection = matchedTracks.length
    ? `<section class="search-section"><div class="search-section-head"><h2>命中歌曲 <small>${matchedTracks.length} 首</small></h2>${matchedTracks.length > 8 ? `<button class="link-btn" data-action="toggle-search-tracks">${searchTracksExpanded ? "收起" : `展开全部 ${matchedTracks.length} 首`}</button>` : ""}</div><div class="search-track-list">${visibleTracks.map((t) => {
        const alb = albumFor(t.id);
        const liked = favoriteIds.has(t.id);
        return `<div class="search-track-row ${t.id === state.currentTrack?.id ? "active" : ""}" data-row="${e(t.id)}">${cover(alb)}<button class="search-track-main" data-search-track="${e(t.id)}" ${t.offline ? "disabled" : ""}><strong>${e(t.title)}</strong><small>${e(t.artist)} · ${e(alb?.title || "")}</small></button><span class="format">${e(t.format)}</span><span class="search-duration">${time(t.duration)}</span><div class="track-actions"><button data-favorite="${e(t.id)}" class="fav-btn ${liked ? "is-liked" : ""}" aria-label="${liked ? "取消喜欢" : "加入喜欢"}" aria-pressed="${liked}" title="${liked ? "取消喜欢" : "加入喜欢"}">${navIcon(liked ? "heart-filled" : "heart")}</button><button data-enqueue-next="${e(t.id)}" aria-label="下一首播放" title="下一首播放">${navIcon("play-next")}</button><button data-enqueue="${e(t.id)}" aria-label="加入队列" title="加入队列">${navIcon("enqueue")}</button><button data-add="${e(t.id)}" aria-label="加入歌单" title="加入歌单">${navIcon("add")}</button></div></div>`;
      }).join("")}</div></section>`
    : "";
  const artistsSection = matchedArtists.length
    ? `<section class="search-section"><h2>命中歌手 <small>${matchedArtists.length} 位</small></h2><div class="artist-chip-list">${matchedArtists.slice(0, 12).map((a) => `<button class="stat-chip" data-artist-key="${e(a.key)}">${e(a.name)} <small>${a.albums.length} 专辑 · ${a.tracks.length} 首</small></button>`).join("")}</div></section>`
    : "";
  const albumsHeading = `<h2 class="search-albums-heading">命中专辑 <small>${pageAlbums.length} 张</small></h2>`;
  host.innerHTML = tracksSection + artistsSection + albumsHeading;
}
function refreshAlbumResults(amount=ALBUM_BATCH){
 refreshFolderNavigation();
 const grid=document.querySelector(".album-grid");if(!grid)return;
 pageAlbums=selectedAlbums();shownAlbums=0;grid.innerHTML="";appendAlbumPage(amount);
 renderSearchAggregation();
 if(!pageAlbums.length)grid.innerHTML='<p class="folder-caption">'+(query||genre?'没有符合条件的专辑。':'此目录没有专辑。')+'</p>';
}
function render(preserve=false) {
  requestAnimationFrame(syncBackToTop);
  cancelSleeveDrag();
  const restoreCount=preserve?Math.max(ALBUM_BATCH,shownAlbums):ALBUM_BATCH;
  content.classList.toggle("no-page-motion",preserve);
  albumPages.disconnect();
  cassetteVisibility.disconnect();
  const activeRoute = route === "album" || route === "artist" ? "albums" : route === "playlist" || route === "favorites" ? "playlists" : route;
  const activeIndex = ["albums", "playlists", "playing", "queue", "history"].indexOf(activeRoute);
  $(".sidebar nav").style.setProperty("--active-index", String(Math.max(0, activeIndex)));
  document.querySelectorAll<HTMLElement>(".sidebar [data-route]").forEach(n => {
    const selected = n.dataset.route === activeRoute;
    n.classList.toggle("selected", selected);
    if (selected) n.setAttribute("aria-current", "page"); else n.removeAttribute("aria-current");
  });
  usedAlbumCache=false;
  if(route==="albums"&&albumCache){
    const cache=albumCache;albumCache=undefined;
    if(cache.key===dataKey&&cache.view===JSON.stringify([query,genre,sort,sortDir,folderKey,auditMode])){
      content.replaceChildren(cache.fragment);usedAlbumCache=true;
      const more=document.querySelector("#more-albums");if(more)albumPages.observe(more);
      updateScanStatus();syncMetadataReview();syncTransport();maybeAutoCheck();return;
    }
  }
  if (route === "albums") {
    content.innerHTML = `<section class="page-heading"><div><p>${library.albums.length} 张专辑 · ${trackById.size} 首歌曲 <span id="scan-status"></span></p></div></section>${toolbar()}${libraryLoaded&&auditMode?metadataReview.tools(metadataFilter):""}${!libraryLoaded ? '<div class="library-loading" role="status"><span class="loading-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>正在加载专辑…</span></div>' : !library.albums.length && !noteGroups.length ? '<div class="empty"><h2>暂无专辑</h2><p>音乐始终保存在你的本地目录。</p><button class="primary" data-action="import">导入本地音乐 ↗</button></div>' : '<div id="album-folders"></div><div id="search-results"></div><div class="album-grid"></div>'}`;
    refreshAlbumResults(restoreCount); updateScanStatus(); maybeAutoCheck();
  }
  if (route === "artist") {
    const profile = searchIndex.artists.get(selectedArtistKey);
    if (!profile) {
      content.innerHTML = `<div class="album-page-tools"><button data-route="albums" class="back-to-albums">← 返回专辑</button></div><p>未找到该歌手信息。</p>`;
      return;
    }
    const playable = profile.tracks.filter((t) => !t.offline);
    content.innerHTML = `<div class="album-page-tools"><button data-route="albums" class="back-to-albums">← 返回专辑</button></div><section class="artist-heading"><div><small>ARTIST</small><h1>${e(profile.name)}</h1><p>${profile.albums.length} 张专辑 · ${profile.tracks.length} 首歌曲</p><div class="actions"><button class="primary" data-action="play-artist" ${playable.length ? "" : "disabled"}>播放全部</button><button data-action="enqueue-artist" ${playable.length ? "" : "disabled"}>加入队列</button></div></div></section>${profile.albums.length ? `<section class="artist-section"><h2>专辑</h2><div class="album-grid">${profile.albums.map(albumCard).join("")}</div></section>` : ""}<section class="artist-section"><h2>全部歌曲</h2>${tracksMarkup(profile.tracks, true)}</section>`;
  }
  if (route === "album") {
    const a = visibleAlbum();
    if (!a) {
      content.innerHTML = "<p>专辑暂不可用。</p>";
      return;
    }
    content.innerHTML = `<div class="album-page-tools"><button data-route="albums" class="back-to-albums">← 返回专辑</button><div class="album-management"><button data-action="roots">曲库目录</button><button data-action="scan">扫描音乐库</button></div></div><div class="album-heading">${cover(a)}<div><small>ALBUM / ${e(a.year || "本地收藏")}</small><h1>${e(a.title)}</h1><p><button class="now-link" data-artist="${e(a.artist)}" title="查看歌手页"><span class="now-link-text">${e(a.artist)}</span></button></p><p>${a.tracks.length} 首 · ${time(a.tracks.reduce((s, t) => s + t.duration, 0))} ${a.offline ? " · 目录离线" : ""}</p><div class="actions"><button class="primary" data-play="${e(a.tracks[0]?.id)}" ${a.offline ? "disabled" : ""}>播放全部</button><button data-action="enqueue-album">加入队列</button><details class="more-menu"><summary aria-label="专辑更多操作">···</summary><div><button data-action="import-cover">导入本地封面</button><button data-action="introduction">专辑介绍</button><button data-action="folder-playlist">目录生成歌单</button></div></details></div></div></div>${[...new Set(a.tracks.map(t=>t.cueWarning).filter(Boolean))].map(w=>`<p role="status">${e(w)}</p>`).join("")}<div class="metadata-album-summary"><span class="metadata-badges" data-metadata-album="${e(a.id)}">${metadataReview.badges(a)}</span><button data-action="import-cover" ${a.offline?"disabled":""}>导入本地封面</button><button data-action="metadata-stop" ${metadataReview.running?"":"hidden"}>${metadataReview.stopping?"停止中…":"停止"}</button><span id="metadata-album-progress" role="status">${metadataReview.progress()}</span></div>${tracksMarkup(a.tracks)}`;
  }
  if (route === "playing") {
    const t = state.currentTrack,
      a = albumFor(t?.id),
      liked = !!t && favoriteIds.has(t.id);
    content.innerHTML = `<section class="listening"><div class="listening-heading"><h1>正在播放</h1></div><div class="listening-info">${listeningVisual(listeningView(prefs.playingVisual),"porcelain",a)}<div class="now-details"><small>${a ? `<button class="now-link" data-album="${e(a.id)}" title="查看专辑"><span class="now-link-text">${e(a.title)}</span></button>` : "本地音频"}</small><h1>${e(t?.title || "尚未播放")}</h1><p>${t?.artist ? `<button class="now-link" data-artist="${e(t.artist)}" title="查看歌手页"><span class="now-link-text">${e(t.artist)}</span></button>` : "选择一首本地歌曲"}</p><span class="playback-status" role="status"></span>${t ? `<p class="file-info">${e(t.format)} ${t.bitsPerSample ? t.bitsPerSample + " bit" : ""} ${t.sampleRate ? t.sampleRate / 1000 + " kHz" : ""}</p><div class="actions"><button data-favorite="${e(t.id)}" class="fav-action ${liked ? "is-liked" : ""}" aria-pressed="${liked}">${navIcon(liked ? "heart-filled" : "heart")} ${liked ? "已喜欢" : "喜欢"}</button><button data-action="lyrics">歌词</button><button data-action="sound-quality">音质信息</button><button data-info="${e(t.id)}">歌曲资料</button></div>` : ""}</div><div id="inline-lyrics" class="lyrics-scroll" aria-label="同步歌词"></div></div></section>`;
    renderLyrics();
  }
  if (route === "playlists") {
    const favTracks = favoriteItems.map((item) => track(item.trackId)).filter((t): t is MusicTrack => !!t);
    const favCard = `<article class="cassette-card favorites-cassette-card"><button class="playlist-open" data-route="favorites" aria-label="打开我的喜欢">${cassette("我的喜欢", favoriteAppearance, "favorites-built-in")}<strong>我的喜欢</strong><small>${favTracks.length} 首收藏歌曲</small></button><small>红心收藏自动汇聚</small><button class="playlist-quick" data-action="play-favorites" ${favTracks.some(t => !t.offline) ? "" : "disabled"} aria-label="播放我的喜欢">${navIcon("play")} 播放</button></article>`;
    content.innerHTML = `<section class="page-heading"><div><h1>歌单</h1></div><button class="primary" data-action="new-playlist">新建歌单</button></section><div class="cassette-grid">${favCard}${lists.map((p) => `<article class="cassette-card"><button class="playlist-open" data-list="${e(p.id)}" aria-label="打开${e(p.name)}">${cassette(p.name, p.appearance, p.id, library.albums.find(a=>a.id===p.appearance?.artworkRef)?.coverUrl)}<strong>${e(p.name)}</strong><small>${p.tracks.length} 首歌曲</small></button><small>最近播放：${playlistTimes[p.id]?new Date(playlistTimes[p.id]).toLocaleString():"暂无记录"}</small><button class="playlist-quick" data-play-playlist="${e(p.id)}" aria-label="播放${e(p.name)}">${navIcon("play")} 播放</button></article>`).join("")}</div>`;
  }
  if (route === "favorites") {
    const favTracks = favoriteItems.map((item) => track(item.trackId)).filter((t): t is MusicTrack => !!t);
    const playable = favTracks.filter((t) => !t.offline);
    content.innerHTML = `<div class="playlist-page-tools"><button data-route="playlists" class="back-to-playlists">← 返回歌单</button></div><div class="playlist-heading">${cassette("我的喜欢", favoriteAppearance, "favorites-built-in")}<div><h1>我的喜欢</h1><p>${favTracks.length} 首 · 按收藏时间倒序</p><div class="actions"><button data-action="play-favorites" class="primary" ${playable.length ? "" : "disabled"}>播放全部</button><button data-action="enqueue-favorites" ${playable.length ? "" : "disabled"}>加入队列</button><button data-action="favorites-appearance">更换风格</button></div></div></div>${favTracks.length ? tracksMarkup(favTracks, true) : '<div class="empty"><p>还没有收藏歌曲，点击曲目旁的红心即可加入。</p></div>'}`;
  }
  if (route === "playlist") {
    const p = lists.find((p) => p.id === listId);
    if (!p) {
      content.innerHTML = "<p>歌单不可用。</p>";
      return;
    }
    content.innerHTML = `<div class="playlist-page-tools"><button data-route="playlists" class="back-to-playlists">← 返回歌单</button></div><div class="playlist-heading">${cassette(p.name, p.appearance, p.id, library.albums.find(a=>a.id===p.appearance?.artworkRef)?.coverUrl)}<div><h1>${e(p.name)}</h1><p>${p.tracks.length} 首 · 支持拖拽调整顺序</p><div class="actions"><button data-action="play-list" class="primary">播放</button><button data-action="appearance">更换风格</button><button data-action="rename-list">重命名</button><button data-action="delete-list">删除歌单</button></div></div></div><div class="playlist-rows">${p.tracks.map((t, i) => `<div class="playlist-track" draggable="true" data-playlist-row="${e(t.id)}"><button class="queue-handle" aria-label="拖动排序；按 Alt 加方向键调整" title="拖动排序；Alt + ↑ / ↓" data-playlist-drag="${e(t.id)}">⠿</button><button data-list-track="${e(t.trackId)}" ${!t.available ? "disabled" : ""}><span>${i + 1}</span><strong>${e(t.title)}</strong><small>${e(t.artist)}${!t.available ? " · 离线" : ""}</small></button><button data-move="${e(t.id)}" data-direction="-1" ${i === 0 ? "disabled" : ""} aria-label="上移">↑</button><button data-move="${e(t.id)}" data-direction="1" ${i === p.tracks.length - 1 ? "disabled" : ""} aria-label="下移">↓</button><button data-remove="${e(t.id)}" aria-label="移除">×</button></div>`).join("")}</div>`;
  }
  if (route === "queue") { content.innerHTML = queueMarkup(); queueRenderKey = queueKey(); }
  if (route === "history") {
    content.innerHTML = `<section class="page-heading"><div><h1>音乐轨迹</h1><p>持久化个人聆听档案</p></div><div class="history-tools"><div class="segmented" role="group" aria-label="统计范围"><button data-history-range="all" aria-pressed="${historyRange === "all"}">全部时间</button><button data-history-range="month" aria-pressed="${historyRange === "month"}">近 30 天</button></div><button data-action="clear-history" ${historyEvents.length ? "" : "disabled"}>清空轨迹</button></div></section>${historyMarkup()}`;
  }
  syncTransport();
}
function updateScanStatus(){
 const status=document.querySelector("#scan-status");if(status)status.textContent=library.scan.running?` · 扫描 ${library.scan.completed||0}/${library.scan.total||library.scan.discovered||0}`:"";
}
function schedulePoll(delay=library.scan.running||coversHydrating?900:15000){clearTimeout(poll);poll=setTimeout(()=>void pollLibrary(),delay);}
async function pollLibrary(){
 try {
  if(library.scan.running||coversHydrating){
   const status=await api<{scan:MusicLibrary["scan"],hydrating?:boolean}>("/api/library/status");
   const wasHydrating=coversHydrating;library.scan=status.scan;coversHydrating=!!status.hydrating;updateScanStatus();
   if((library.scan.running||coversHydrating)&&!(wasHydrating&&!coversHydrating)){schedulePoll();return;}
  }
  await load();
 }catch{schedulePoll(5000);}
}
async function syncHistoryAndFavorites() {
  try {
    const [histRes, favRes] = await Promise.all([
      service.history().catch(() => null),
      service.favorites().catch(() => null),
    ]);
    if (histRes && !histRes.loading) {
      historyEvents = histRes.events || [];
      historyLoaded = true;
      if (!histRes.legacyImported && historyIds.length) {
        const legacyPayload: ListeningEvent[] = historyIds.map((id, idx) => ({
          trackId: id,
          playedAt: historyTimes[id] || Math.max(1, Date.now() - (idx + 1) * 60_000),
          listenedSeconds: Math.round(track(id)?.duration || 0),
        }));
        const migrated = await service.importHistory(legacyPayload).catch(() => null);
        if (migrated?.events) historyEvents = migrated.events;
      }
      if (route === "history") render(true);
    }
    if (favRes && !favRes.loading) {
      favoriteItems = favRes.items || [];
      favoriteIds = new Set(favoriteItems.map((i) => i.trackId));
      if (favRes.appearance) favoriteAppearance = favRes.appearance;
      favoritesLoaded = true;
      if (["playlists", "favorites"].includes(route)) render(true);
      syncTransport();
    }
  } catch {}
}
function load(initial=false):Promise<void>{
 if(loadTask)return loadTask;
 loadTask=(async()=>{
  const pendingLists=service.playlists().then(value=>({value}),error=>({error}));
  try{
   const next=await service.refreshLibrary();
   if(next?.loading){schedulePoll(300);return;}
   if(next){
    const currentAlbum=JSON.stringify(albumFor(state.currentTrack?.id));
    const nextKey=JSON.stringify([next.albums,next.genres,next.roots,next.onlineEnabled]);
    const changed=nextKey!==dataKey,first=!libraryLoaded;
    library=next;coversHydrating=!!next.hydrating;libraryLoaded=true;app.dataset.startup="ready";
    if(changed){dataKey=nextKey;indexLibrary();}
    const pageUsesLibrary=["albums","album","artist","history","playlist","favorites"].includes(route);
    if(first||(changed&&(pageUsesLibrary||(route==="playing"&&currentAlbum!==JSON.stringify(albumFor(state.currentTrack?.id)))))){
     const scroll=content.scrollTop;render(true);content.scrollTop=scroll;
    }
    updateScanStatus();if(library.scan.error)notice(library.scan.error);
    if(first){
     performance.mark("soundscape-library-ready");
     (window as any).chrome?.webview?.postMessage({type:"soundscape-library-ready"});
     void restorePlaybackOnce();
     void syncHistoryAndFavorites();
    } else if (!historyLoaded || !favoritesLoaded) {
     void syncHistoryAndFavorites();
    }
    if(changed&&state.currentTrack)mediaSession.sync(state);
   }
   const result=await pendingLists;
   if("value" in result&&result.value){
    const key=JSON.stringify(result.value.playlists);const changed=key!==listsKey;listsKey=key;lists=result.value.playlists;
    if(changed&&["playlists","playlist"].includes(route)){const scroll=content.scrollTop;render(true);content.scrollTop=scroll;}
   }else if("error" in result)notice(String(result.error));
   schedulePoll((result as any).value?.loading?300:undefined);
  }catch(err){
   notice((err as Error).message);
    if(!libraryLoaded){
     libraryError=(err as Error).message;
     if(route==="albums"){
      const waiting=content.querySelector('.library-loading,.library-error');
      if(waiting)waiting.outerHTML='<div class="empty library-error"><h2>本地音乐服务暂未连接</h2><p>'+e(libraryError)+'</p><button data-action="retry">重试</button></div>';
     }
    }
   schedulePoll(5000);
  }
 })().finally(()=>{loadTask=undefined;});return loadTask;
}
let albumView={scroll:0,count:ALBUM_BATCH,anchor:"",offset:0};
let playlistWallScroll=0;
function navigate(next: string) {
  next=["albums","album","artist","playlists","playlist","favorites","playing","queue","history"].includes(next)?next:"albums";
  if(next===route)return;
  if(route==="playlists")playlistWallScroll=content.scrollTop;
  if(route==="albums"){
    const top=content.getBoundingClientRect().top;
    const visible=[...document.querySelectorAll<HTMLElement>(".album-card")].find(n=>n.getBoundingClientRect().bottom>top+8);
    albumView={scroll:content.scrollTop,count:shownAlbums,anchor:visible?.dataset.album||"",offset:visible?visible.getBoundingClientRect().top-top:0};
    const fragment=document.createDocumentFragment();while(content.firstChild)fragment.append(content.firstChild);
    albumCache={fragment,key:dataKey,view:JSON.stringify([query,genre,sort,sortDir,folderKey,auditMode])};
  }
  route=next;
  if(next==="albums"){
    const anchorIndex=selectedAlbums().findIndex(a=>a.id===albumView.anchor);
    shownAlbums=Math.max(albumView.count,Math.ceil((anchorIndex+1)/ALBUM_BATCH)*ALBUM_BATCH);
    render(true);content.scrollTop=albumView.scroll;
    if(usedAlbumCache){
      content.style.overflowAnchor="none";let frames=3;
      const restoreCached=()=>{if(route!=="albums"){content.style.overflowAnchor="";return;}content.scrollTop=albumView.scroll;if(--frames>0)requestAnimationFrame(restoreCached);else content.style.overflowAnchor="";};
      requestAnimationFrame(restoreCached);return;
    }
    let remaining=3;content.style.overflowAnchor="none";
    const restore=()=>{
      if(route!=="albums"){content.style.overflowAnchor="";return;}
      const anchor=document.querySelector<HTMLElement>(`[data-album="${CSS.escape(albumView.anchor)}"]`);
      if(anchor)content.scrollTop+=anchor.getBoundingClientRect().top-content.getBoundingClientRect().top-albumView.offset;
      if(--remaining>0)requestAnimationFrame(restore);else content.style.overflowAnchor="";
    };
    requestAnimationFrame(restore);
  }else{render();content.scrollTop=next==="playlists"?playlistWallScroll:0;}
}
function visibleAlbum() {
  const group = noteGroups.find(entry => entry.key === albumFolderKey);
  return group ? [...group.albums].find(album => album.id === albumId)
    : library.albums.find(album => album.id === albumId);
}
function play(id: string, queue?: MusicTrack[]) {
  const t = track(id);
  if (!t || t.offline) return;
  const list = queue ||
    (route === "history"
      ? filterHistoryByRange(historyEvents, historyRange).map((ev) => track(ev.trackId)).filter((x): x is MusicTrack => !!x)
      : route === "favorites"
        ? favoriteItems.map((item) => track(item.trackId)).filter((x): x is MusicTrack => !!x)
        : route === "artist"
          ? searchIndex.artists.get(selectedArtistKey)?.tracks
          : route === "album"
            ? visibleAlbum()?.tracks
            : albumFor(id)?.tracks) || [t];
  void player.play(
    id,
    list.filter((t) => !t.offline),
  );
}
function showDialog(title: string, html: string) {
  $("#dialog-title").textContent = title;
  const body = $("#dialog-body");
  body.innerHTML = html;
  bindCassetteStudio(body);
  const d = $<HTMLDialogElement>("#dialog");
  if (!d.open) d.showModal();
}
async function showLyrics() {
  showDialog("同步歌词", '<div id="lyrics-lines"></div>');
  renderLyrics();
}
function renderLyrics() {
  document.querySelectorAll("#lyrics-lines,#inline-lyrics").forEach(box => {
    box.innerHTML = lyrics.length ? lyrics.map((l,i)=>`<button data-lyric="${l.time}" class="lyric" data-line="${i}" aria-label="跳转到 ${e(l.text)}"><span class="lyric-text">${Array.from(l.text).map(c=>`<span class="lyric-char">${e(c)}</span>`).join("")}</span>${l.translation?`<small>${e(l.translation)}</small>`:""}</button>`).join("") : '<p class="lyrics-empty">暂无歌词，可将同名 LRC 文件放入歌曲所在目录。</p>';
  });
  updateLyrics(true);
}
function updateLyrics(force = false) {
  const pos = player.playbackTime;
  const idx = activeLyricIndex(lyrics, pos);
  const changed = idx !== lyricIndex;
  lyricIndex = idx;
  const progress = lineProgress(lyrics,idx,pos,state.duration);
  document.querySelectorAll<HTMLElement>("[data-line]").forEach(n => {
    const index = Number(n.dataset.line), current = index === idx;
    if (!current && !changed && !force) return;
    n.classList.toggle("current",current);
    n.setAttribute("aria-current",current ? "true" : "false");
    const chars = n.querySelectorAll<HTMLElement>(".lyric-char");
    chars.forEach((char,i)=> char.style.setProperty("--char-fill",`${current?Math.max(0,Math.min(1,progress*chars.length-i))*100:0}%`));
    if(current && (changed || force)) {
      const box = n.parentElement!;
      box.scrollTo({top:Math.max(0,n.offsetTop-box.clientHeight/2+n.clientHeight/2),behavior:staticMotion()?"instant":"smooth"});
    }
  });
}
async function loadLyrics(t: MusicTrack) {
  const rev = ++lyricRevision;
  lyrics = [];
  lyricIndex = -2;
  renderLyrics();
  try {
    const r = await api<{ text?: string; translation?: string }>(
      "/api/lyrics/" + t.id,
    );
    if (rev !== lyricRevision) return;
    lyrics = parseBilingualLrc(r.text || "", r.translation || "");
    renderLyrics();
  } catch { renderLyrics(); }
}
const cassetteSources = new Map<string, Promise<string>>();
const cassetteVisibility = new IntersectionObserver(entries => entries.forEach(entry => {
  entry.target.classList.toggle("in-view", entry.isIntersecting);
}), {threshold: 0.1});
async function animateCassette(n: HTMLElement) {
  if (n.closest("dialog") || n.dataset.loaded || !n.classList.contains("is-active")) return;
  const img = n.querySelector("img");
  if (!img) return;
  n.dataset.loaded = "true";
  const url = img.getAttribute("src")!;
  if (!cassetteSources.has(url)) cassetteSources.set(url, fetch(url).then(r => {if(!r.ok) throw Error("磁带素材无法加载"); return r.text();}));
  try {
    let svg = await cassetteSources.get(url)!;
    if (!n.isConnected) return;
    const prefix = "cassette-" + n.dataset.cassetteList + "-";
    svg = svg.replace(/id="([^"]+)"/g, (_, id) => `id="${prefix}${id}"`).replace(/url\(#([^)]+)\)/g, (_, id) => `url(#${prefix}${id})`);
    const temp = document.createElement("div"); temp.innerHTML = svg;
    const art = temp.querySelector("svg");
    if (art) { img.replaceWith(art); cassetteVisibility.observe(n); }
  } catch { delete n.dataset.loaded; }
}
function syncTransport() {
  const t = state.currentTrack,
    a = albumFor(t?.id);
  $("#mini-title").textContent = t?.title || "尚未播放";
  $("#mini-artist").textContent = t?.artist || "选择一首本地歌曲";
  const toggle=$("#mini-toggle");
  if(toggle.dataset.playing!==String(state.playing)){
    toggle.innerHTML=navIcon(state.playing?"pause":"play");toggle.dataset.playing=String(state.playing);
    toggle.setAttribute("aria-label",state.playing?"暂停":"播放");toggle.setAttribute("title",state.playing?"暂停":"播放");
  }
  $("#mini-toggle").setAttribute("aria-pressed", String(state.playing));
  const modeBtn = document.querySelector<HTMLButtonElement>("#mini-play-mode");
  if (modeBtn) {
    const meta = PLAY_MODE_META[state.playMode];
    if (modeBtn.dataset.mode !== state.playMode) {
      modeBtn.dataset.mode = state.playMode;
      modeBtn.innerHTML = navIcon(meta.icon);
    }
    modeBtn.setAttribute("aria-label", meta.label);
    modeBtn.setAttribute("title", meta.label);
    modeBtn.setAttribute("aria-pressed", String(state.playMode !== "order"));
  }
  const muteBtn = document.querySelector<HTMLButtonElement>("#mini-mute");
  const effectiveVolume = state.muted ? 0 : state.volume;
  if (muteBtn) {
    const iconName = effectiveVolume === 0 ? "volume-muted" : effectiveVolume < 0.5 ? "volume-low" : "volume-high";
    if (muteBtn.dataset.icon !== iconName) {
      muteBtn.dataset.icon = iconName;
      muteBtn.innerHTML = navIcon(iconName);
    }
    const muteLabel = effectiveVolume === 0 ? "取消静音 (M)" : "静音 (M)";
    muteBtn.setAttribute("aria-label", muteLabel);
    muteBtn.setAttribute("title", muteLabel);
    muteBtn.setAttribute("aria-pressed", String(effectiveVolume === 0));
  }
  const volumeSlider = document.querySelector<HTMLInputElement>("#volume");
  if (volumeSlider) {
    if (document.activeElement !== volumeSlider) volumeSlider.value = String(effectiveVolume);
    volumeSlider.style.setProperty("--fill", `${Math.round(effectiveVolume * 100)}%`);
  }
  const miniFav = document.querySelector<HTMLButtonElement>("#mini-favorite");
  if (miniFav) {
    const liked = !!t && favoriteIds.has(t.id);
    miniFav.disabled = !t;
    miniFav.classList.toggle("is-liked", liked);
    miniFav.innerHTML = navIcon(liked ? "heart-filled" : "heart");
    miniFav.setAttribute("aria-pressed", String(liked));
    miniFav.setAttribute("aria-label", liked ? "取消喜欢" : "加入喜欢");
    miniFav.title = liked ? "取消喜欢" : "加入喜欢";
  }
  document.querySelectorAll<HTMLButtonElement>("[data-favorite]").forEach((btn) => {
    const id = btn.dataset.favorite!;
    const liked = favoriteIds.has(id);
    btn.classList.toggle("is-liked", liked);
    btn.setAttribute("aria-pressed", String(liked));
    if (btn.classList.contains("fav-btn")) {
      btn.innerHTML = navIcon(liked ? "heart-filled" : "heart");
      btn.title = liked ? "取消喜欢" : "加入喜欢";
      btn.setAttribute("aria-label", liked ? "取消喜欢" : "加入喜欢");
      btn.dataset.tooltip = liked ? "取消喜欢" : "加入喜欢";
    } else if (btn.classList.contains("fav-action")) {
      btn.innerHTML = `${navIcon(liked ? "heart-filled" : "heart")} ${liked ? "已喜欢" : "喜欢"}`;
    }
  });
  const c = $("#mini-cover");
  if (c.dataset.id !== a?.id) {
    c.dataset.id = a?.id || "";
    c.innerHTML = cover(a);
  }
  document.body.dataset.transport = state.transport;
  const status = document.querySelector(".playback-status");
  if (status) status.textContent = ({idle:"待机",loading:"缓冲中",playing:"正在播放",paused:"已暂停",error:"播放失败"})[state.transport];
  document.querySelectorAll<HTMLElement>("[data-cassette-list]").forEach(n => {
    const p = lists.find(p => p.id === n.dataset.cassetteList);
    n.classList.toggle("is-active", !!t && !!p?.tracks.some(item => item.trackId === t.id));
    if (n.classList.contains("is-active")) void animateCassette(n);
  });
  document.querySelectorAll<HTMLElement>('.track.active').forEach(n=>{if(n.dataset.row!==t?.id)n.classList.remove('active')});
  if(t)document.querySelector<HTMLElement>('[data-row="'+CSS.escape(t.id)+'"]')?.classList.add('active');
}
const mediaSession = bindMediaSession(player, albumFor);
let playbackSaveTimer: ReturnType<typeof setTimeout> | undefined;
let lastPlaybackSignature = "";
let lastPeriodicSaveAt = 0;

function buildPlaybackSnapshot(): Omit<PersistedPlaybackState, "version" | "updatedAt"> {
  return {
    queueTrackIds: state.queue.map((t) => t.id),
    currentTrackId: state.currentTrack?.id ?? null,
    currentTime: Math.round(player.playbackTime * 100) / 100,
    playMode: state.playMode,
  };
}

function schedulePlaybackSave(immediate = false) {
  if (!playbackRestored && !state.currentTrack && !state.queue.length) return;
  const payload = buildPlaybackSnapshot();
  persist(PLAYBACK_STORAGE_KEY, payload);
  clearTimeout(playbackSaveTimer);
  const send = () => {
    playbackSaveTimer = undefined;
    void service.savePlaybackState(buildPlaybackSnapshot()).catch(() => {});
  };
  if (immediate) send();
  else playbackSaveTimer = setTimeout(send, 400);
}

function flushPlaybackBeacon() {
  if (!playbackRestored && !state.currentTrack && !state.queue.length) return;
  const payload = buildPlaybackSnapshot();
  persist(PLAYBACK_STORAGE_KEY, payload);
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon(
        "/api/playback-state",
        new Blob([JSON.stringify(payload)], { type: "application/json" }),
      );
    }
  } catch {}
}

function readLocalPlaybackFallback(): Partial<PersistedPlaybackState> | null {
  try {
    const raw = JSON.parse(preferenceStorage.getItem(PLAYBACK_STORAGE_KEY) || "null");
    return raw && typeof raw === "object" ? raw : null;
  } catch {
    return null;
  }
}

async function restorePlaybackOnce() {
  if (playbackRestored) return;
  playbackRestored = true;
  if (player.state.currentTrack || player.state.queue.length) return;
  let saved: Partial<PersistedPlaybackState> | null = null;
  try {
    const remote = await service.playbackState();
    if (remote && !remote.loading && (remote.queueTrackIds?.length || remote.currentTrackId)) {
      saved = remote;
    }
  } catch {}
  if (!saved) saved = readLocalPlaybackFallback();
  if (!saved || !Array.isArray(saved.queueTrackIds) || !saved.queueTrackIds.length) return;
  if (player.state.currentTrack || player.state.queue.length) return;
  const queue = saved.queueTrackIds
    .map((id) => track(id))
    .filter((t): t is MusicTrack => !!t && !t.offline);
  if (!queue.length) return;
  const playMode = (["order", "repeat-all", "repeat-one", "shuffle"] as const).includes(saved.playMode as PlayMode)
    ? (saved.playMode as PlayMode)
    : prefs.playMode;
  player.restoreSession({
    queue,
    currentTrackId: saved.currentTrackId ?? null,
    currentTime: typeof saved.currentTime === "number" ? saved.currentTime : 0,
    playMode,
  });
}

function showRootsDialog() {
  const statusText = (status: string) =>
    status === "online" ? "在线" : status === "offline" ? "目录离线" : "未扫描";
  const rows = library.roots.length
    ? library.roots
        .map(
          (r) => `<div class="root-row"><div class="root-info"><strong>${e(r.path)}</strong><small>${statusText(r.status)} · ${r.albumCount ?? 0} 张专辑 · ${r.trackCount ?? 0} 首歌曲${r.error ? " · " + e(r.error) : ""}</small></div><div class="root-actions"><button data-scan-root="${e(r.path)}" ${library.scan.running ? "disabled" : ""}>重新扫描</button><button class="danger-text" data-remove-root="${e(r.path)}" ${library.scan.running ? "disabled" : ""}>移出</button></div></div>`,
        )
        .join("")
    : '<p class="folder-caption">尚未添加任何音乐目录。</p>';
  showDialog(
    "曲库目录管理",
    `<p class="dialog-lead">管理参与扫描的本地音乐根目录。移出目录仅从索引移除，绝不会删除硬盘中的音频文件。</p><div class="roots-list">${rows}</div><div class="dialog-footer-actions"><button class="primary" data-action="import">添加文件夹</button><button data-action="scan" ${library.scan.running ? "disabled" : ""}>扫描全部目录</button></div>`,
  );
}

function showShortcutsDialog() {
  const items: Array<[string, string]> = [
    ["Space", "播放 / 暂停"],
    ["← / →", "快退 / 快进 5 秒"],
    ["Ctrl + ← / →", "上一首 / 下一首"],
    ["↑ / ↓", "音量增加 / 减小 5%"],
    ["M", "静音 / 取消静音"],
    ["Ctrl + F 或 /", "聚焦搜索框"],
    ["Alt + ↑ / ↓", "在播放队列中上下移动歌曲"],
    ["?", "显示快捷键说明"],
    ["Esc", "关闭弹窗或退出搜索焦点"],
  ];
  showDialog(
    "键盘快捷键",
    `<div class="shortcut-list">${items
      .map(
        ([k, desc]) =>
          `<div class="shortcut-row"><kbd>${e(k)}</kbd><span>${e(desc)}</span></div>`,
      )
      .join("")}</div>`,
  );
}

function adjustVolume(delta: number) {
  const base = state.muted ? 0 : state.volume;
  const next = Math.max(0, Math.min(1, Math.round((base + delta) * 100) / 100));
  prefs.volume = next;
  prefs.muted = false;
  player.setVolume(next);
  save();
  notice(`音量 ${Math.round(next * 100)}%`);
}

function toggleMute() {
  const muted = player.toggleMute();
  prefs.muted = muted;
  prefs.volume = player.state.volume;
  save();
  notice(muted ? "已静音" : `音量 ${Math.round(player.state.volume * 100)}%`);
}

function focusSearch() {
  if (route !== "albums") navigate("albums");
  requestAnimationFrame(() => {
    const input = document.querySelector<HTMLInputElement>("#search");
    if (input) {
      input.focus();
      input.select();
    }
  });
}

let playAccumTrackId = "";
let playAccumSeconds = 0;
let playAccumRecorded = false;
let lastTickAt = Date.now();

async function toggleFavorite(trackId: string) {
  if (!trackId) return;
  const wasLiked = favoriteIds.has(trackId);
  const res = wasLiked ? await service.removeFavorite(trackId) : await service.addFavorite(trackId);
  favoriteItems = res.items || [];
  favoriteIds = new Set(favoriteItems.map((i) => i.trackId));
  syncTransport();
  if (["playlists", "favorites"].includes(route)) render(true);
  notice(wasLiked ? "已取消喜欢" : "已加入我的喜欢");
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取本地文件失败"));
    reader.readAsDataURL(file);
  });
}

function fileToText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取本地歌词文件失败"));
    reader.readAsText(file, "utf-8");
  });
}

let pendingCoverUpload: { albumId?: string; trackId?: string; contentBase64: string; fileName: string } | null = null;
let pendingLyricsUpload: { trackId: string; kind: "original" | "translation"; content: string; fileName: string } | null = null;

async function commitCoverUpload(overwrite = false) {
  if (!pendingCoverUpload) return;
  try {
    const res = await service.saveLocalCover({
      albumId: pendingCoverUpload.albumId,
      trackId: pendingCoverUpload.trackId,
      contentBase64: pendingCoverUpload.contentBase64,
      overwrite,
    });
    pendingCoverUpload = null;
    $<HTMLDialogElement>("#dialog").close();
    albumCache = undefined;
    await load(true);
    if (state.currentTrack) void extractCoverPalette(albumFor(state.currentTrack.id)?.coverUrl);
    notice(`封面已保存为 ${res.fileName}`);
  } catch (err: any) {
    if (err?.status === 409 && err?.exists && !overwrite) {
      showDialog(
        "覆盖已有封面",
        `<p class="dialog-lead">目录中已存在 <strong>${e(err.existingName || "封面文件")}</strong>。确认覆盖吗？旧文件会自动备份到应用数据目录。</p><div class="dialog-footer-actions"><button data-action="close-dialog">取消</button><button class="primary" data-action="confirm-overwrite-cover">确认覆盖</button></div>`,
      );
      return;
    }
    throw err;
  }
}

async function commitLyricsUpload(overwrite = false) {
  if (!pendingLyricsUpload) return;
  try {
    const res = await service.saveLocalLyrics({
      trackId: pendingLyricsUpload.trackId,
      kind: pendingLyricsUpload.kind,
      content: pendingLyricsUpload.content,
      overwrite,
    });
    const uploadedTrack = track(pendingLyricsUpload.trackId);
    pendingLyricsUpload = null;
    $<HTMLDialogElement>("#dialog").close();
    if (uploadedTrack) {
      await checkMetadata([uploadedTrack]);
      if (state.currentTrack?.id === uploadedTrack.id) await loadLyrics(uploadedTrack);
    }
    notice(`歌词已保存为 ${res.fileName}`);
  } catch (err: any) {
    if (err?.status === 409 && err?.exists && !overwrite) {
      showDialog(
        "覆盖已有歌词",
        `<p class="dialog-lead">目录中已存在 <strong>${e(err.existingName || "同名 LRC")}</strong>。确认覆盖吗？旧文件会自动备份到应用数据目录。</p><div class="dialog-footer-actions"><button data-action="close-dialog">取消</button><button class="primary" data-action="confirm-overwrite-lyrics">确认覆盖</button></div>`,
      );
      return;
    }
    throw err;
  }
}

function showCoverImportDialog(target: { albumId?: string; trackId?: string; title: string }) {
  showDialog(
    "导入本地封面",
    `<p class="dialog-lead">为“<strong>${e(target.title)}</strong>”选择或拖入本地 JPG / PNG / WebP 图片，将保存到歌曲所在目录（已有文件会提示确认）。</p><label class="asset-dropzone" data-drop-kind="cover" data-album-id="${e(target.albumId || "")}" data-track-id="${e(target.trackId || "")}"><strong>点击选择图片，或直接拖拽图片文件到此区域</strong><small>支持 .jpg / .png / .webp，最大 15 MB</small><input type="file" accept="image/jpeg,image/png,image/webp" hidden></label>`,
  );
}

function showLyricsImportDialog(t: MusicTrack) {
  showDialog(
    "导入本地歌词",
    `<p class="dialog-lead">为“<strong>${e(t.title)}</strong>”选择或拖入 .lrc 文件，将按同名规范保存到歌曲所在目录。</p><div class="lyrics-import-kind"><label><input type="radio" name="lyricKind" value="original" checked> 原版歌词（.lrc）</label><label><input type="radio" name="lyricKind" value="translation"> 中文翻译（.zh.lrc）</label></div><label class="asset-dropzone" data-drop-kind="lyrics" data-track-id="${e(t.id)}"><strong>点击选择 LRC 文件，或直接拖拽到此处</strong><small>UTF-8 文本，最大 1 MiB</small><input type="file" accept=".lrc,.txt,text/plain" hidden></label>`,
  );
}

function showTrackInfoDialog(t: MusicTrack, a: MusicAlbum) {
  const canEditTags = !t.offline && !t.cue && t.format !== "SACD ISO";
  const genreName = library.genres.find((g) => g.id === a.genreId)?.name || a.rawGenres[0] || "";
  showDialog(
    "歌曲资料",
    `<h2>${e(t.title)}</h2><p>${e(t.artist)} · ${e(a.title)}</p><p class="dialog-path">${e(t.relativePath || "")}</p><div class="song-info-actions"><button data-reveal="${e(t.id)}" ${t.offline ? "disabled" : ""}>打开文件所在位置</button><button data-import-track-lyrics="${e(t.id)}" ${t.offline ? "disabled" : ""}>导入本地歌词</button><button data-import-track-cover="${e(t.id)}" ${t.offline ? "disabled" : ""}>导入本地封面</button><button data-metadata-detail="${e(t.id)}">封面与歌词检查</button></div><details class="tag-editor-panel"><summary>修正歌曲标签（写回音频原文件）</summary>${
      canEditTags
        ? `<form id="track-tag-form" data-track-id="${e(t.id)}" class="track-tag-editor"><label>歌名<input name="title" maxlength="300" required value="${e(t.title)}"></label><label>歌手<input name="artist" maxlength="300" value="${e(t.artist)}"></label><label>专辑<input name="album" maxlength="300" value="${e(a.title)}"></label><div class="tag-editor-row"><label>年份<input name="year" maxlength="4" pattern="\\d{4}" placeholder="如 2024" value="${e(a.year || "")}"></label><label>流派<input name="genre" maxlength="300" value="${e(genreName)}"></label></div><label class="tag-confirm-check"><input type="checkbox" name="confirm" required><span>我已确认将直接修改本地音频原文件内嵌标签（不重编码、不生成备份）</span></label><div class="dialog-footer-actions"><button class="primary" type="submit">保存标签</button></div></form>`
        : `<p class="dialog-lead">${t.offline ? "该曲目所在目录已离线，暂不可修改标签。" : "CUE / SACD 虚拟分轨仅支持分轨播放，不直接修改母轨内嵌标签。"}</p>`
    }</details>`,
  );
}

player.subscribe((s) => {
  const changed = s.currentTrack?.id !== lastTrack;
  state = s;
  if(route==="queue"&&queueRenderKey!==queueKey())render(true);
  syncTransport();
  mediaSession.sync(s);
  const sig = JSON.stringify([s.queue.map(t => t.id), s.currentTrack?.id || "", s.playMode, s.transport === "paused" || s.transport === "idle" ? Math.round(player.playbackTime) : ""]);
  if (sig !== lastPlaybackSignature) {
    lastPlaybackSignature = sig;
    schedulePlaybackSave();
  }
  if (changed) {
    playAccumTrackId = s.currentTrack?.id || "";
    playAccumSeconds = 0;
    playAccumRecorded = false;
    lastTrack = s.currentTrack?.id || "";
    if (s.currentTrack) {
      void loadLyrics(s.currentTrack);
      void extractCoverPalette(albumFor(s.currentTrack.id)?.coverUrl);
      if(pendingPlaylistId){if(lists.find(p=>p.id===pendingPlaylistId)?.tracks.some(t=>t.trackId===s.currentTrack!.id)){playlistTimes[pendingPlaylistId]=Date.now();persist("soundscape-playlist-times",playlistTimes);}pendingPlaylistId="";}
    }
    if (route === "playing") render();
  }
  if (s.error) notice(s.error);
  applyCoverPalette();
});
// Focus remains after seeking; only an active pointer gesture owns the thumb.
const seekControl = $<HTMLInputElement>("#seek");
let seekPointer: number | null = null;
seekControl.addEventListener("pointerdown", ev => {
  if (!ev.isPrimary || ev.button !== 0) return;
  seekPointer = ev.pointerId;
});
const releaseSeek = (ev: PointerEvent) => {
  if (ev.pointerId === seekPointer) seekPointer = null;
};
window.addEventListener("pointerup", releaseSeek);
window.addEventListener("pointercancel", releaseSeek);
window.addEventListener("blur", () => { seekPointer = null; });
setInterval(() => {
  const now = Date.now();
  const deltaSec = Math.min(1, Math.max(0, (now - lastTickAt) / 1000));
  lastTickAt = now;
  const pos = player.playbackTime;
  $("#elapsed").textContent = time(pos);
  $("#duration").textContent = time(state.duration);
  const seek = $<HTMLInputElement>("#seek");
  seek.max = String(state.duration);
  if (seekPointer === null) seek.value = String(pos);
  seek.style.setProperty(
    "--fill",
    `${state.duration > 0 ? Math.max(0, Math.min(100, Number(seek.value) / state.duration * 100)) : 0}%`,
  );
  updateLyrics();
  if (state.playing && state.currentTrack) {
    mediaSession.syncPosition(state.duration, pos);
    if (playAccumTrackId !== state.currentTrack.id) {
      playAccumTrackId = state.currentTrack.id;
      playAccumSeconds = 0;
      playAccumRecorded = false;
    }
    playAccumSeconds += deltaSec;
    if (!playAccumRecorded && playAccumSeconds >= recordThresholdSeconds(state.duration || state.currentTrack.duration)) {
      playAccumRecorded = true;
      const recordedId = state.currentTrack.id;
      const listened = Math.round(playAccumSeconds);
      historyIds = rememberTrack(historyIds, recordedId);
      historyTimes[recordedId] = now;
      persist("soundscape-listening-times", historyTimes);
      try { localStorage.setItem("soundscape-history-v1", JSON.stringify(historyIds)); } catch {}
      void service.recordHistory({ trackId: recordedId, playedAt: now, listenedSeconds: listened }).then((res) => {
        if (res?.events) {
          historyEvents = res.events;
          if (route === "history") render(true);
        }
      }).catch(() => {});
    }
    if (now - lastPeriodicSaveAt >= 10_000) {
      lastPeriodicSaveAt = now;
      schedulePlaybackSave();
    }
  }
}, 50);
$("#close-dialog").onclick = () => {
  $<HTMLDialogElement>("#dialog").close();
};
$("#dialog").addEventListener("close", () => {
});
let draggedQueueId="";
let draggedPlaylistItemId="";
function clearQueueDrag(){document.querySelectorAll('.queue-row,.playlist-track').forEach(n=>n.classList.remove('dragging','drop-before','drop-after'));}
async function handleAssetDropOrPick(zone: HTMLElement, file?: File) {
  if (!file) return;
  const kind = zone.dataset.dropKind;
  if (kind === "cover") {
    const contentBase64 = await fileToBase64(file);
    pendingCoverUpload = {
      albumId: zone.dataset.albumId || undefined,
      trackId: zone.dataset.trackId || undefined,
      contentBase64,
      fileName: file.name,
    };
    await commitCoverUpload(false);
  } else if (kind === "lyrics") {
    const trackId = zone.dataset.trackId || "";
    const lyricKind = (document.querySelector<HTMLInputElement>('input[name="lyricKind"]:checked')?.value === "translation" ? "translation" : "original") as "original" | "translation";
    const content = await fileToText(file);
    pendingLyricsUpload = { trackId, kind: lyricKind, content, fileName: file.name };
    await commitLyricsUpload(false);
  }
}
app.addEventListener('dragstart',ev=>{
  const row=(ev.target as HTMLElement).closest<HTMLElement>('[data-queue-row]');
  if(row){draggedQueueId=row.dataset.queueRow!;ev.dataTransfer?.setData('text/plain',draggedQueueId);if(ev.dataTransfer)ev.dataTransfer.effectAllowed='move';row.classList.add('dragging');return;}
  const prow=(ev.target as HTMLElement).closest<HTMLElement>('[data-playlist-row]');
  if(prow){draggedPlaylistItemId=prow.dataset.playlistRow!;ev.dataTransfer?.setData('text/plain',draggedPlaylistItemId);if(ev.dataTransfer)ev.dataTransfer.effectAllowed='move';prow.classList.add('dragging');}
});
app.addEventListener('dragover',ev=>{
  const zone=(ev.target as HTMLElement).closest<HTMLElement>('.asset-dropzone');
  if(zone){ev.preventDefault();zone.classList.add('is-dragover');return;}
  const row=(ev.target as HTMLElement).closest<HTMLElement>('[data-queue-row]');
  if(row&&draggedQueueId){ev.preventDefault();document.querySelectorAll('.drop-before,.drop-after').forEach(n=>n.classList.remove('drop-before','drop-after'));row.classList.add(ev.clientY<row.getBoundingClientRect().top+row.offsetHeight/2?'drop-before':'drop-after');const r=content.getBoundingClientRect();if(ev.clientY>r.bottom-50)content.scrollTop+=16;if(ev.clientY<r.top+50)content.scrollTop-=16;return;}
  const prow=(ev.target as HTMLElement).closest<HTMLElement>('[data-playlist-row]');
  if(prow&&draggedPlaylistItemId){ev.preventDefault();document.querySelectorAll('.drop-before,.drop-after').forEach(n=>n.classList.remove('drop-before','drop-after'));prow.classList.add(ev.clientY<prow.getBoundingClientRect().top+prow.offsetHeight/2?'drop-before':'drop-after');const r=content.getBoundingClientRect();if(ev.clientY>r.bottom-50)content.scrollTop+=16;if(ev.clientY<r.top+50)content.scrollTop-=16;}
});
app.addEventListener('dragleave',ev=>{
  const zone=(ev.target as HTMLElement).closest<HTMLElement>('.asset-dropzone');
  if(zone&&!zone.contains(ev.relatedTarget as Node))zone.classList.remove('is-dragover');
});
app.addEventListener('drop',ev=>{
  const zone=(ev.target as HTMLElement).closest<HTMLElement>('.asset-dropzone');
  if(zone){ev.preventDefault();zone.classList.remove('is-dragover');const file=ev.dataTransfer?.files?.[0];if(file)void handleAssetDropOrPick(zone,file).catch(err=>notice((err as Error).message));return;}
  const row=(ev.target as HTMLElement).closest<HTMLElement>('[data-queue-row]');
  if(row&&draggedQueueId){ev.preventDefault();const target=row.dataset.queueRow!;if(target!==draggedQueueId){const ids=state.queue.slice(state.currentIndex+1).map(t=>t.id).filter(id=>id!==draggedQueueId);const index=ids.indexOf(target)+(row.classList.contains('drop-after')?1:0);ids.splice(index,0,draggedQueueId);player.reorderUpcoming(ids);}draggedQueueId='';clearQueueDrag();return;}
  const prow=(ev.target as HTMLElement).closest<HTMLElement>('[data-playlist-row]');
  if(prow&&draggedPlaylistItemId){
    ev.preventDefault();
    const target=prow.dataset.playlistRow!;
    const dropAfter=prow.classList.contains('drop-after');
    const moving=draggedPlaylistItemId;
    draggedPlaylistItemId='';clearQueueDrag();
    if(target!==moving){
      const p=lists.find(item=>item.id===listId);
      if(p){
        const ids=p.tracks.map(t=>t.id).filter(id=>id!==moving);
        const idx=ids.indexOf(target)+(dropAfter?1:0);
        ids.splice(idx,0,moving);
        void (async()=>{await api('/api/playlists/'+listId+'/tracks',{itemIds:ids},'PUT');lists=(await service.playlists()).playlists;render(true);})().catch(err=>notice((err as Error).message));
      }
    }
  }
});
app.addEventListener('dragend',()=>{draggedQueueId='';draggedPlaylistItemId='';clearQueueDrag();});
app.addEventListener('keydown',ev=>{
  const id=(ev.target as HTMLElement).dataset.dragId;
  if(id&&ev.altKey&&['ArrowUp','ArrowDown'].includes(ev.key)){ev.preventDefault();const ids=state.queue.slice(state.currentIndex+1).map(t=>t.id),i=ids.indexOf(id),j=i+(ev.key==='ArrowUp'?-1:1);if(j<0||j>=ids.length)return;[ids[i],ids[j]]=[ids[j],ids[i]];player.reorderUpcoming(ids);document.querySelector<HTMLElement>(`[data-drag-id="${CSS.escape(id)}"]`)?.focus();return;}
  const pid=(ev.target as HTMLElement).dataset.playlistDrag;
  if(pid&&ev.altKey&&['ArrowUp','ArrowDown'].includes(ev.key)){
    ev.preventDefault();
    const p=lists.find(item=>item.id===listId);if(!p)return;
    const ids=p.tracks.map(t=>t.id),i=ids.indexOf(pid),j=i+(ev.key==='ArrowUp'?-1:1);
    if(j<0||j>=ids.length)return;
    [ids[i],ids[j]]=[ids[j],ids[i]];
    void (async()=>{await api('/api/playlists/'+listId+'/tracks',{itemIds:ids},'PUT');lists=(await service.playlists()).playlists;render(true);document.querySelector<HTMLElement>(`[data-playlist-drag="${CSS.escape(pid)}"]`)?.focus();})().catch(err=>notice((err as Error).message));
  }
});
app.addEventListener("click", (ev) => {
  const b = (ev.target as HTMLElement).closest<HTMLElement>("button");
  if (!b) return;
  const d = b.dataset;
  const run = async () => {
    if(d.playPlaylist){listId=d.playPlaylist;const p=lists.find(p=>p.id===listId);const tracks=p?.tracks.flatMap(t=>t.track?[t.track]:[])||[];if(tracks.length){markPlaylist();play(tracks[0].id,tracks);}return;}
    if (d.folder !== undefined) {
      const left=document.querySelector(".folder-notes")?.scrollLeft||0;folderKey=d.folder;albumCache=undefined;render();document.querySelector(".folder-notes")!.scrollLeft=left;return;
    }
    if (d.route) {
      navigate(d.route);
      return;
    }
    if (d.searchTrack) {
      play(d.searchTrack);
      return;
    }
    if (d.artistKey) {
      selectedArtistKey = d.artistKey;
      navigate("artist");
      return;
    }
    if (d.artist) {
      const profile = findArtistProfile(searchIndex, d.artist);
      if (profile) {
        selectedArtistKey = profile.key;
        navigate("artist");
        return;
      }
      query = d.artist;
      genre = "";
      folderKey = "";
      metadataFilter = "all";
      albumCache = undefined;
      albumView = {scroll:0,count:ALBUM_BATCH,anchor:"",offset:0};
      navigate("albums");
      return;
    }
    if (d.historyRange === "all" || d.historyRange === "month") {
      historyRange = d.historyRange;
      historyLimit = 50;
      render(true);
      return;
    }
    if (d.favorite) {
      await toggleFavorite(d.favorite);
      return;
    }
    if (d.reveal) {
      await service.revealTrack(d.reveal);
      notice("已在文件资源管理器中定位");
      return;
    }
    if (d.importTrackCover) {
      const t = track(d.importTrackCover), a = albumFor(d.importTrackCover);
      if (t && a) showCoverImportDialog({ albumId: a.id, trackId: t.id, title: a.title });
      return;
    }
    if (d.importTrackLyrics) {
      const t = track(d.importTrackLyrics);
      if (t) showLyricsImportDialog(t);
      return;
    }
    if (d.enqueueNext) {
      const t = track(d.enqueueNext);
      if (t && !t.offline) {
        player.enqueueNext([t]);
        notice("已设为下一首播放");
      }
      return;
    }
    if (d.album) {
      albumFolderKey = route === "albums" ? folderKey : "";
      albumId = d.album;
      navigate("album");
      return;
    }
    if (d.list) {
      listId = d.list;
      navigate("playlist");
      return;
    }
    if (d.play) {
      play(d.play);
      return;
    }
    if (d.queuePlay) { void player.play(d.queuePlay,state.queue); return; }
    if (d.enqueue) {
      const t = track(d.enqueue);
      if (t && !t.offline) player.enqueue([t]);
      notice("已加入队列");
      return;
    }
    if (d.add) {
      showDialog(
        "加入歌单",
        lists.length
          ? lists
              .map(
                (p) =>
                  `<button class="choice" data-add-to="${e(p.id)}" data-track="${e(d.add)}">${e(p.name)}</button>`,
              )
              .join("")
          : "<p>请先到歌单创建歌单。</p>",
      );
      return;
    }
    if (d.addTo) {
      await api("/api/playlists/" + d.addTo + "/tracks", {
        trackIds: [d.track],
      });
      lists = (await service.playlists()).playlists;
      $<HTMLDialogElement>("#dialog").close();
      notice("已加入歌单");
      return;
    }
    if(d.metadataDetail){const t=track(d.metadataDetail);if(t)showDialog('封面与歌词检查',metadataReview.details(t));return;}
    if(d.metadataChoice){const t=track(d.track||''),body=$('#dialog-body'),first=body.firstElementChild;if(t){(b as HTMLButtonElement).disabled=true;try{await metadataReview.choose(t,d.metadataChoice);await checkMetadata([t]);if(state.currentTrack?.id===t.id)await loadLyrics(t);if($<HTMLDialogElement>('#dialog').open&&body.firstElementChild===first)showDialog('封面与歌词检查',metadataReview.details(t));}finally{(b as HTMLButtonElement).disabled=false;}}return;}
    if(d.metadataRecheck){const t=track(d.metadataRecheck),body=$('#dialog-body'),first=body.firstElementChild;if(t){(b as HTMLButtonElement).disabled=true;await checkMetadata([t]);if($<HTMLDialogElement>('#dialog').open&&body.firstElementChild===first)showDialog('封面与歌词检查',metadataReview.details(t));}return;}
    if (d.info) {
      const t = track(d.info),
        a = albumFor(d.info);
      if (!t || !a) return;
      showTrackInfoDialog(t, a);
      return;
    }
    if (d.listTrack) {
      markPlaylist();
      const p = lists.find((p) => p.id === listId);
      play(
        d.listTrack,
        p?.tracks.flatMap((t) => (t.track ? [t.track] : [])),
      );
      return;
    }
    if (d.move) {
      const p = lists.find((p) => p.id === listId)!;
      const ids = p.tracks.map((t) => t.id),
        i = ids.indexOf(d.move),
        j = i + Number(d.direction);
      if (j >= 0 && j < ids.length) {
        [ids[i], ids[j]] = [ids[j], ids[i]];
        await api(
          "/api/playlists/" + listId + "/tracks",
          { itemIds: ids },
          "PUT",
        );
        lists = (await service.playlists()).playlists;
        render();
      }
      return;
    }
    if (d.remove) {
      await api(
        "/api/playlists/" + listId + "/tracks/" + d.remove,
        undefined,
        "DELETE",
      );
      lists = (await service.playlists()).playlists;
      render();
      return;
    }
    if (d.queueMove) {
      player.moveQueuedTrack(d.queueMove, Number(d.direction) as -1 | 1);
      render();
      return;
    }
    if (d.queueRemove) {
      player.removeQueuedTrack(d.queueRemove);
      render();
      return;
    }
    if (d.scanRoot) {
      $<HTMLDialogElement>("#dialog").close();
      notice("正在扫描曲库…");
      await scanAndCheck();
      return;
    }
    if (d.removeRoot) {
      const target = d.removeRoot;
      showDialog(
        "移出曲库目录",
        `<p class="dialog-lead">确定将以下目录移出曲库索引吗？硬盘中的原始音乐文件不会被删除。</p><p class="dialog-path"><strong>${e(target)}</strong></p><div class="dialog-footer-actions"><button data-action="roots">取消</button><button class="primary danger-button" data-confirm-remove-root="${e(target)}">确认移出</button></div>`,
      );
      return;
    }
    if (d.confirmRemoveRoot) {
      const target = d.confirmRemoveRoot;
      const nextRoots = library.roots.map((r) => r.path).filter((p) => p !== target);
      await service.updateRoots(nextRoots);
      albumCache = undefined;
      await load(true);
      if ($<HTMLDialogElement>("#dialog").open) showRootsDialog();
      notice("已从曲库索引移出该目录");
      return;
    }
    if (d.lyric) {
      player.seek(Number(d.lyric));
      mediaSession.syncPosition(state.duration, Number(d.lyric), true);
      return;
    }
    switch (d.action) {
      case "close-dialog":
        $<HTMLDialogElement>("#dialog").close();
        return;
      case "confirm-overwrite-cover":
        await commitCoverUpload(true);
        return;
      case "confirm-overwrite-lyrics":
        await commitLyricsUpload(true);
        return;
      case "audit-mode": {
        auditMode = !auditMode;
        app.dataset.audit = auditMode ? "on" : "off";
        if (!auditMode) {
          metadataFilter = "all";
          if (metadataReview.running) metadataReview.stop();
        }
        albumCache = undefined;
        render(true);
        return;
      }
      case "metadata-check":
        await checkMetadata(library.albums.flatMap((a) => a.tracks));
        return;
      case "import-cover": {
        const a = visibleAlbum();
        if (a && !a.offline) showCoverImportDialog({ albumId: a.id, title: a.title });
        return;
      }
      case "toggle-search-tracks":
        searchTracksExpanded = !searchTracksExpanded;
        renderSearchAggregation();
        return;
      case "play-artist": {
        const profile = searchIndex.artists.get(selectedArtistKey);
        const playable = profile?.tracks.filter((t) => !t.offline) || [];
        if (playable.length) play(playable[0].id, playable);
        return;
      }
      case "enqueue-artist": {
        const profile = searchIndex.artists.get(selectedArtistKey);
        const playable = profile?.tracks.filter((t) => !t.offline) || [];
        if (playable.length) notice(`已加入 ${player.enqueue(playable)} 首歌曲`);
        return;
      }
      case "toggle-current-favorite":
        if (state.currentTrack) await toggleFavorite(state.currentTrack.id);
        return;
      case "play-favorites": {
        const favTracks = favoriteItems.map((item) => track(item.trackId)).filter((t): t is MusicTrack => !!t && !t.offline);
        if (favTracks.length) play(favTracks[0].id, favTracks);
        return;
      }
      case "enqueue-favorites": {
        const favTracks = favoriteItems.map((item) => track(item.trackId)).filter((t): t is MusicTrack => !!t && !t.offline);
        if (favTracks.length) notice(`已加入 ${player.enqueue(favTracks)} 首歌曲`);
        return;
      }
      case "clear-queue": {
        const removed = player.clearUpcoming();
        if (removed) {
          notice(`已清空 ${removed} 首待播放歌曲`);
          if (route === "queue") render(true);
        }
        return;
      }
      case "queue-to-playlist": {
        if (!state.queue.length) return;
        showDialog(
          "将队列存为歌单",
          `<form id="create-playlist" data-source="queue"><div class="studio-name-row"><label>歌单名称<input name="name" maxlength="100" required autofocus value="播放队列 ${new Date().toLocaleDateString()}"></label><small class="skin-hint">将保存当前队列中的 ${state.queue.length} 首歌曲</small></div>${cassettePicker("播放队列", { version: 1, variantId: "A01" }, "new-playlist")}<div class="playlist-form-actions studio-footer"><span class="studio-selected-summary" data-selected-summary></span><div class="studio-footer-btns"><button type="button" data-action="close-dialog">取消</button><button class="primary" type="submit">创建并保存</button></div></div></form>`,
        );
        return;
      }
      case "history-more":
        historyLimit += 50;
        render(true);
        return;
      case "clear-history":
        showDialog(
          "清空音乐轨迹",
          `<p class="dialog-lead">确定清空全部持久化聆听记录吗？此操作不可撤销，不会影响音乐文件与歌单。</p><div class="dialog-footer-actions"><button data-action="close-dialog">取消</button><button class="primary danger-button" data-action="confirm-clear-history">确认清空</button></div>`,
        );
        return;
      case "confirm-clear-history": {
        const res = await service.clearHistory();
        historyEvents = res.events || [];
        historyIds = [];
        try { localStorage.removeItem("soundscape-history-v1"); localStorage.removeItem("soundscape-listening-times"); } catch {}
        $<HTMLDialogElement>("#dialog").close();
        render(true);
        notice("音乐轨迹已清空");
        return;
      }
      case "metadata-stop":metadataReview.stop();return;
      case "back-to-top":
        content.scrollTo({top:0,behavior:staticMotion()?"instant":"smooth"});
        content.focus({preventScroll:true});
        return;
      case "roots":
        showRootsDialog();
        return;
      case "sort-dir": {
        sortDir = sortDir === "desc" ? "asc" : "desc";
        prefs.sortDir = sortDir;
        albumCache = undefined;
        save();
        const dirBtn = document.querySelector<HTMLButtonElement>("#sort-dir");
        if (dirBtn) {
          const dirLabel = sortDir === "desc" ? "当前降序，点击切换为升序" : "当前升序，点击切换为降序";
          dirBtn.innerHTML = navIcon(sortDir === "desc" ? "sort-desc" : "sort-asc");
          dirBtn.title = dirLabel;
          dirBtn.setAttribute("aria-label", dirLabel);
        }
        refreshAlbumResults();
        return;
      }
      case "play-mode": {
        const nextMode = player.cyclePlayMode();
        prefs.playMode = nextMode;
        save();
        notice(PLAY_MODE_META[nextMode].label);
        return;
      }
      case "mute":
        toggleMute();
        return;
      case "sound-quality":{
        const t = state.currentTrack;
        if (!t) break;
        const rg = t.replayGain;
        showDialog(
          "音质与回放设置",
          `<h2>${e(t.title)}</h2><p>格式：${e(t.format)} · ${e(t.codec || "未记录编码")}${t.bitrate ? ` · ${Math.round(t.bitrate / 1000)} kbps` : ""}</p><p>采样率：${t.sampleRate ? t.sampleRate / 1000 + " kHz" : "未记录"} · 位深：${t.bitsPerSample || "未记录"} · 声道：${t.numberOfChannels || "未记录"}</p><p>${t.lossless === true ? "无损源文件" : t.lossless === false ? "有损源文件" : "无损信息未记录"}；实际输出由系统音频设备决定。</p><div class="audio-tuning-panel"><h3>回放均衡与衔接</h3><p class="rg-readout">当前曲目 ReplayGain：专辑 ${e(formatGainDb(rg?.albumGainDb))} · 单曲 ${e(formatGainDb(rg?.trackGainDb))}${rg ? "" : "（重新扫描音乐库可提取标签）"}</p><label class="tuning-row"><span>响度均衡（ReplayGain）</span><select id="replay-gain-mode">${[
            ["off", "关闭"],
            ["album", "按专辑优先（推荐）"],
            ["track", "按单曲均衡"],
          ].map(([v, label]) => `<option value="${v}" ${state.replayGainMode === v ? "selected" : ""}>${label}</option>`).join("")}</select></label><label class="tuning-row tuning-check"><span>普通分轨无缝衔接（Gapless）<small>在切轨前预缓冲衔接，减少现场与古典专辑停顿</small></span><input id="gapless-toggle" type="checkbox" ${state.gaplessEnabled ? "checked" : ""}></label></div>`,
        );
        break;
      }
      case "new-playlist":showDialog("新建歌单",`<form id="create-playlist"><div class="studio-name-row"><label>歌单名称<input name="name" maxlength="100" required autofocus placeholder="输入歌单名称"></label><small class="skin-hint">选择一款磁带外观，之后随时可更换</small></div>${cassettePicker("新歌单",{version:1,variantId:"A01"},"new-playlist")}<div class="playlist-form-actions studio-footer"><span class="studio-selected-summary" data-selected-summary></span><div class="studio-footer-btns"><button type="button" data-action="close-dialog">取消</button><button class="primary" type="submit">创建歌单</button></div></div></form>`);break;
      case "enqueue-album":{const a=visibleAlbum();if(a)notice(`已加入 ${player.enqueue(a.tracks.filter(t=>!t.offline))} 首歌曲`);break;}
      case "toggle":
        await player.toggle();
        break;
      case "previous":
        await player.previous();
        break;
      case "next":
        await player.next();
        break;
      case "stop":
        player.stop();
        break;

      case "playing-visual": {
        cancelSleeveDrag();prefs.playingVisual=listeningView(prefs.playingVisual)==="cover"?"deck":"cover";save();
        document.querySelector('.listening-visual')?.replaceWith(document.createRange().createContextualFragment(listeningVisual(listeningView(prefs.playingVisual),"porcelain",albumFor(state.currentTrack?.id))));
        break;
      }
      case "dock-side": prefs.dockSide=prefs.dockSide==="right"?"left":"right";save();break;
      case "theme":
        prefs.theme = prefs.theme === "dark" ? "light" : "dark";
        save();
        break;
      case "lyrics":
        await showLyrics();
        break;
      case "retry":
        await load(true);
        break;
      case "import": {
        const bridge = (window as any).chrome?.webview;
        if (bridge) bridge.postMessage({ type: "pick-music-folder" });
        else notice("请在 Windows 桌面程序中使用系统文件夹选择。");
        break;
      }
      case "more-albums": appendAlbumPage(); break;
      case "scan":
        if ($<HTMLDialogElement>("#dialog").open) $<HTMLDialogElement>("#dialog").close();
        await scanAndCheck();
        break;
      case "play-list": {
        markPlaylist();
        const p = lists.find((p) => p.id === listId),
          tracks = p?.tracks.flatMap((t) => (t.track ? [t.track] : [])) || [];
        if (tracks.length) play(tracks[0].id, tracks);
        break;
      }
      case "rename-list": {
        const p = lists.find((p) => p.id === listId);
        if (!p) break;
        showDialog(
          "重命名歌单",
          `<form id="rename-playlist-form"><label>歌单名称<input name="name" maxlength="100" value="${e(p.name)}" required autofocus></label><div class="dialog-footer-actions"><button type="button" data-action="close-dialog">取消</button><button class="primary" type="submit">保存名称</button></div></form>`,
        );
        break;
      }
      case "delete-list": {
        const p = lists.find((p) => p.id === listId);
        if (!p) break;
        showDialog(
          "删除歌单",
          `<p class="dialog-lead">确定删除歌单“<strong>${e(p.name)}</strong>”吗？这不会删除本地音乐文件。</p><div class="dialog-footer-actions"><button data-action="close-dialog">取消</button><button class="primary danger-button" data-action="confirm-delete-list">确认删除</button></div>`,
        );
        break;
      }
      case "confirm-delete-list": {
        await api("/api/playlists/" + listId, undefined, "DELETE");
        $<HTMLDialogElement>("#dialog").close();
        lists = (await service.playlists()).playlists;
        navigate("playlists");
        notice("歌单已删除");
        break;
      }
      case "appearance": {
        const p = lists.find((p) => p.id === listId)!,
          a = p.appearance;
        showDialog(
          `更换风格 · ${p.name}`,
          `<form id="appearance-form">${cassettePicker(p.name,a,p.id)}<div class="playlist-form-actions studio-footer"><span class="studio-selected-summary" data-selected-summary></span><div class="studio-footer-btns"><button type="button" data-action="close-dialog">取消</button><button class="primary" type="submit">保存风格</button></div></div></form>`,
        );
        break;
      }
      case "favorites-appearance": {
        showDialog(
          "更换风格 · 我的喜欢",
          `<form id="appearance-form" data-target="favorites">${cassettePicker("我的喜欢", favoriteAppearance, "favorites-built-in")}<div class="playlist-form-actions studio-footer"><span class="studio-selected-summary" data-selected-summary></span><div class="studio-footer-btns"><button type="button" data-action="close-dialog">取消</button><button class="primary" type="submit">保存风格</button></div></div></form>`,
        );
        break;
      }
      case "introduction": {
        const a = library.albums.find((a) => a.id === albumId)!;
        showDialog(
          "专辑介绍",
          `<h2>${e(a.title)}</h2><p>${e(a.description || a.localNote || "暂无已确认的专辑介绍。")}</p><button data-action="refresh-introduction">查询 / 更新介绍</button>`,
        );
        break;
      }
      case "refresh-introduction":
        await api("/api/library/introductions", {
          albumIds: [albumId],
          force: true,
        });
        notice("正在查询专辑介绍");
        break;
      case "folder-playlist": {
        const a = library.albums.find((a) => a.id === albumId)!;
        const p = await api<{ playlist: MusicPlaylist }>("/api/playlists", {
          name: a.title,
        });
        for (let i = 0; i < a.tracks.length; i += 1000)
          await api("/api/playlists/" + p.playlist.id + "/tracks", {
            trackIds: a.tracks.slice(i, i + 1000).map((t) => t.id),
          });
        lists = (await service.playlists()).playlists;
        notice("目录歌单已创建");
        break;
      }
    }
  };
  void run().catch((err) => notice((err as Error).message));
});
app.addEventListener("submit", (ev) => {
  const form = ev.target as HTMLFormElement;
  ev.preventDefault();
  if(!["create-playlist","appearance-form","rename-playlist-form","track-tag-form"].includes(form.id))return;
  if(form.dataset.submitting==="true")return;
  const submit=form.querySelector<HTMLButtonElement>('button[type="submit"]');
  form.dataset.submitting="true";if(submit)submit.disabled=true;
  void (async () => {
    const data = new FormData(form);
    if (form.id === "create-playlist") {
      const created = await api<{ playlist: MusicPlaylist }>("/api/playlists", { name: data.get("name"), appearance: {version:1,variantId:String(data.get("variantId")||"A01")} });
      if (form.dataset.source === "queue" && state.queue.length) {
        const ids = state.queue.map((t) => t.id);
        for (let i = 0; i < ids.length; i += 1000) {
          await api("/api/playlists/" + created.playlist.id + "/tracks", { trackIds: ids.slice(i, i + 1000) });
        }
        notice(`已将队列保存为歌单“${created.playlist.name}”`);
      }
      $<HTMLDialogElement>("#dialog").close();
      lists = (await service.playlists()).playlists;
      render();
    }
    if (form.id === "appearance-form") {
      const nextVariantId = String(data.get("variantId") || "A01");
      if (form.dataset.target === "favorites") {
        const updated = await service.favoritesAppearance({
          ...favoriteAppearance,
          version: 1,
          variantId: nextVariantId,
        });
        favoriteAppearance = updated.appearance || { version: 1, variantId: nextVariantId };
        $<HTMLDialogElement>("#dialog").close();
        render(true);
        notice("已更新「我的喜欢」磁带风格");
      } else {
        await service.appearance(listId, {
          ...lists.find(p=>p.id===listId)?.appearance,
          version: 1,
          variantId: nextVariantId,
        });
        lists = (await service.playlists()).playlists;
        $<HTMLDialogElement>("#dialog").close();
        render();
      }
    }
    if (form.id === "rename-playlist-form") {
      const name = String(data.get("name") || "").trim();
      if (!name) throw new Error("歌单名称不能为空");
      await api("/api/playlists/" + listId, { name }, "PATCH");
      lists = (await service.playlists()).playlists;
      $<HTMLDialogElement>("#dialog").close();
      render();
      notice("歌单已重命名");
    }
    if (form.id === "track-tag-form") {
      const trackId = form.dataset.trackId || "";
      await service.writeTrackTags(trackId, {
        title: String(data.get("title") || ""),
        artist: String(data.get("artist") || ""),
        album: String(data.get("album") || ""),
        year: String(data.get("year") || ""),
        genre: String(data.get("genre") || ""),
        confirm: data.get("confirm") === "on",
      });
      $<HTMLDialogElement>("#dialog").close();
      albumCache = undefined;
      await load(true);
      notice("歌曲标签已写回原文件并刷新索引");
    }
  })().catch((err) => notice(err.message)).finally(()=>{delete form.dataset.submitting;if(submit)submit.disabled=false;});
});
app.addEventListener("input", (ev) => {
  const n = ev.target as HTMLInputElement;
  if (n.id === "seek") {
    player.seek(Number(n.value));
    mediaSession.syncPosition(state.duration, Number(n.value), true);
  }
  if (n.id === "volume" || n.id === "settings-volume") {
    prefs.volume = Number(n.value);
    prefs.muted = false;
    player.setVolume(prefs.volume);
    save();
  }
  if (n.id === "search") {
    query = n.value;
    searchTracksExpanded = false;
    refreshAlbumResults();
  }
});
app.addEventListener("change", (ev) => {
  const n = ev.target as HTMLInputElement;
  if (n.type === "file") {
    const zone = n.closest<HTMLElement>(".asset-dropzone");
    if (zone && n.files?.[0]) {
      void handleAssetDropOrPick(zone, n.files[0]).catch((err) => notice((err as Error).message));
      n.value = "";
    }
    return;
  }
  if (n.id === "replay-gain-mode") {
    const mode = normalizeReplayGainMode(n.value);
    prefs.replayGainMode = mode;
    player.setReplayGainMode(mode);
    save();
    notice(mode === "off" ? "已关闭 ReplayGain 响度均衡" : mode === "album" ? "已开启按专辑响度均衡" : "已开启按单曲响度均衡");
    return;
  }
  if (n.id === "gapless-toggle") {
    prefs.gaplessEnabled = n.checked;
    player.setGaplessEnabled(n.checked);
    save();
    notice(n.checked ? "已开启普通分轨无缝衔接" : "已关闭普通分轨无缝衔接");
    return;
  }
  if(n.id==='metadata-filter'){metadataFilter=n.value;if(!['all','cover','missing'].includes(metadataFilter))metadataFilter='all';refreshAlbumResults();return;}
  if (n.id === "genre") {
    genre = n.value;
    refreshAlbumResults();
  }
  if (n.id === "sort") {
    sort = normalizeSortMode(n.value);
    sortDir = defaultSortDirection(sort);
    prefs.sortMode = sort;
    prefs.sortDir = sortDir;
    albumCache = undefined;
    save();
    const dirBtn = document.querySelector<HTMLButtonElement>("#sort-dir");
    if (dirBtn) {
      const dirLabel = sortDir === "desc" ? "当前降序，点击切换为升序" : "当前升序，点击切换为降序";
      dirBtn.innerHTML = navIcon(sortDir === "desc" ? "sort-desc" : "sort-asc");
      dirBtn.title = dirLabel;
      dirBtn.setAttribute("aria-label", dirLabel);
    }
    refreshAlbumResults();
  }
});
window.addEventListener("keydown", (ev) => {
  const target = ev.target as HTMLElement;
  const dialog = $<HTMLDialogElement>("#dialog");
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "f") {
    ev.preventDefault();
    if (dialog.open) dialog.close();
    focusSearch();
    return;
  }
  if (target.id === "search" && ev.key === "Escape") {
    (target as HTMLInputElement).blur();
    return;
  }
  if (
    target.closest(
      "input,textarea,select,[contenteditable]",
    )
  )
    return;
  if (dialog.open) return;
  if (ev.code === "Space") {
    ev.preventDefault();
    void player.toggle();
    return;
  }
  if ((ev.ctrlKey || ev.altKey) && ev.key === "ArrowLeft") {
    ev.preventDefault();
    void player.previous();
    return;
  }
  if ((ev.ctrlKey || ev.altKey) && ev.key === "ArrowRight") {
    ev.preventDefault();
    void player.next();
    return;
  }
  if (!ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    if (ev.key === "ArrowRight") {
      ev.preventDefault();
      const next = player.playbackTime + 5;
      player.seek(next);
      mediaSession.syncPosition(state.duration, next, true);
      return;
    }
    if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      const next = Math.max(0, player.playbackTime - 5);
      player.seek(next);
      mediaSession.syncPosition(state.duration, next, true);
      return;
    }
    if (ev.key === "ArrowUp" && !target.closest("[data-drag-id]")) {
      ev.preventDefault();
      adjustVolume(0.05);
      return;
    }
    if (ev.key === "ArrowDown" && !target.closest("[data-drag-id]")) {
      ev.preventDefault();
      adjustVolume(-0.05);
      return;
    }
    if (ev.key === "m" || ev.key === "M") {
      ev.preventDefault();
      toggleMute();
      return;
    }
    if (ev.key === "/") {
      ev.preventDefault();
      focusSearch();
      return;
    }
    if (ev.key === "?") {
      ev.preventDefault();
      showShortcutsDialog();
      return;
    }
  }
});
match.addEventListener("change", save);
(window as any).chrome?.webview?.addEventListener(
  "message",
  async (ev: any) => {
    if (ev.data?.type === "music-folder-picked") {
      try {
        if ($<HTMLDialogElement>("#dialog").open) $<HTMLDialogElement>("#dialog").close();
        await scanAndCheck([...new Set([...library.roots.map(r=>r.path),ev.data.path])]);
      } catch (err) {
        notice((err as Error).message);
      }
    }
    if (ev.data?.type === "music-folder-picker-error") notice(ev.data.message);
  },
);
window.addEventListener("pagehide", flushPlaybackBeacon);
window.addEventListener("beforeunload", () => {
  flushPlaybackBeacon();
  clearTimeout(playbackSaveTimer);
  mediaSession.dispose();
  cancelSleeveDrag();
  player.dispose();
  clearTimeout(poll);
});
document.title = `SOUNDSCAPE · ${BUILD_VERSION}`;
save();
render(true);
// Give the visible shell a paint before any library request/JSON work begins.
requestAnimationFrame(()=>requestAnimationFrame(()=>{
 document.documentElement.dataset.shellReady="true";
 performance.mark("soundscape-shell-painted");
 const bridge=(window as any).chrome?.webview;
 bridge?.postMessage({type:"soundscape-shell-ready"});
 setTimeout(()=>void load(true),0);
}));
(window as any).soundscape = {
  get library() {
    return library;
  },
  get player() {
    return player.state;
  },
  get playbackTime() {
    return player.playbackTime;
  },
  get route() {
    return route;
  },
  get terrain() {
    return undefined;
  },
  get draws() {
    return 0;
  },
  get preferences() {
    return { ...prefs };
  },
  navigate,
  playerController: player,
};

function activeWindow() {
  document.body.classList.toggle(
    "inactive",
    document.hidden || !document.hasFocus(),
  );
}
document.addEventListener("visibilitychange", activeWindow);
window.addEventListener("focus", activeWindow);
window.addEventListener("blur", activeWindow);
activeWindow();

app.addEventListener(
  "error",
  (event) => {
    const image = event.target;
    if (image instanceof HTMLImageElement) {
      const fallback = document.createElement("div");
      fallback.className = image.className + " cover-placeholder";
      fallback.textContent = "S";
      fallback.setAttribute("aria-label", "封面不可用");
      image.replaceWith(fallback);
    }
  },
  true,
);








