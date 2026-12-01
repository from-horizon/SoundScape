import { variantFor } from "./cassette-variants.ts";
export const preferenceStorage: Pick<Storage,"getItem"|"setItem"> = {
  getItem(key){try{return localStorage.getItem(key);}catch{return null;}},
  setItem(key,value){try{localStorage.setItem(key,value);}catch{}},
};
import type {
  FavoriteItem,
  ListeningEvent,
  MusicLibrary,
  MusicPlaylist,
  MusicTrack,
  PersistedPlaybackState,
  PlaylistAppearance,
} from "../music-types";
// Desktop UI assets boot independently; only data requests wait for Node.
// Ordinary browser builds have no gate and keep the existing request behavior.
export async function waitForDesktopService(): Promise<void> {
  await (window as Window & { soundscapeDesktopService?: Promise<void> }).soundscapeDesktopService;
}
export async function api<T = unknown>(
  url: string,
  value?: unknown,
  method = value === undefined ? "GET" : "POST",
  signal?: AbortSignal,
): Promise<T> {
  await waitForDesktopService();
  // A stalled provider must not freeze the whole batch; the caller can also abort early.
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException("请求超时", "TimeoutError")),
    90_000,
  );
  const forward = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", forward, { once: true });
  try {
    const r = await fetch(url, {
      method,
      signal: controller.signal,
      ...(value === undefined
        ? {}
        : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(value),
          }),
    });
    const data = await r.json();
    if (!r.ok) {
      const err = Object.assign(Error(data.error || "本地服务请求失败"), data, { status: r.status });
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", forward);
  }
}
let libraryEtag = "";
async function refreshLibrary(): Promise<(MusicLibrary & {hydrating?:boolean;loading?:boolean}) | undefined> {
 await waitForDesktopService();
 const r=await fetch("/api/library",{headers:libraryEtag?{"If-None-Match":libraryEtag}:{},cache:"no-cache"});
 if(r.status===304)return undefined;
 const value=await r.json();if(!r.ok)throw Error(value.error||"本地服务请求失败");
 libraryEtag=r.headers.get("ETag")||"";return value;
}
export const service = {
  refreshLibrary,
  library: () => api<MusicLibrary>("/api/library"),
  playlists: () => api<{ playlists: MusicPlaylist[] }>("/api/playlists"),
  appearance: (id: string, a: PlaylistAppearance) =>
    api("/api/playlists/" + id + "/appearance", a, "PATCH"),
  playbackState: () => api<PersistedPlaybackState & { loading?: boolean }>("/api/playback-state"),
  savePlaybackState: (state: Omit<PersistedPlaybackState, "version" | "updatedAt">) =>
    api<PersistedPlaybackState>("/api/playback-state", state, "PUT"),
  updateRoots: (roots: string[]) => api("/api/library/config", { roots }, "POST"),
  history: () => api<{ version: 1; legacyImported?: boolean; events: ListeningEvent[]; loading?: boolean }>("/api/history"),
  recordHistory: (event: { trackId: string; playedAt?: number; listenedSeconds?: number }) =>
    api<{ events: ListeningEvent[] }>("/api/history", event, "POST"),
  importHistory: (importEvents: ListeningEvent[]) =>
    api<{ imported: number; events: ListeningEvent[] }>("/api/history", { importEvents }, "POST"),
  clearHistory: () => api<{ events: ListeningEvent[] }>("/api/history", undefined, "DELETE"),
  favorites: () => api<{ version: 1; items: FavoriteItem[]; appearance?: PlaylistAppearance; loading?: boolean }>("/api/favorites"),
  favoritesAppearance: (a: PlaylistAppearance) =>
    api<{ version: 1; items: FavoriteItem[]; appearance: PlaylistAppearance }>("/api/favorites/appearance", a, "PATCH"),
  addFavorite: (trackId: string) => api<{ items: FavoriteItem[] }>("/api/favorites", { trackId }, "POST"),
  removeFavorite: (trackId: string) =>
    api<{ items: FavoriteItem[] }>("/api/favorites/" + encodeURIComponent(trackId), undefined, "DELETE"),
  revealTrack: (trackId: string) =>
    api<{ revealed: boolean }>("/api/tracks/" + encodeURIComponent(trackId) + "/reveal", {}, "POST"),
  saveLocalCover: (payload: { albumId?: string; trackId?: string; contentBase64: string; overwrite?: boolean }) =>
    api<{ ok: boolean; fileName: string; albumId: string; coverUrl: string }>("/api/local-assets/cover", payload, "POST"),
  saveLocalLyrics: (payload: { trackId: string; kind: "original" | "translation"; content: string; overwrite?: boolean }) =>
    api<{ ok: boolean; fileName: string; trackId: string; kind: string }>("/api/local-assets/lyrics", payload, "POST"),
  writeTrackTags: (trackId: string, payload: { title: string; artist: string; album?: string; year?: string; genre: string; confirm: boolean }) =>
    api<{ updated: boolean }>("/api/track-tags/" + encodeURIComponent(trackId), payload, "POST"),
};
export function migratePreferences(
  storage: Pick<Storage, "getItem" | "setItem">,
) {
  let old: Record<string, any> = {},
    current: Record<string, any> = {};
  try {
    old = JSON.parse(storage.getItem("rhine-music-preferences") || "{}");
  } catch {}
  try {
    current = JSON.parse(storage.getItem("soundscape-preferences-v1") || "{}");
  } catch {}
  const p: Record<string, any> = {
    ...old,
    theme: old.theme === "night" ? "dark" : "light",
    motion: old.reduced === true ? "reduced" : "normal",
    intensity: "standard",
    ...current,
  };
  p.turntableTheme = "porcelain";
  delete p.bgm;
  delete p.bgmVolume;
  if (!["light", "dark"].includes(p.theme)) p.theme = "light";
  try { storage.setItem("soundscape-preferences-v1", JSON.stringify(p)); } catch {}
  return p;
}
export const escape = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export const time = (s: number) =>
  `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, "0")}`;
export function cassette(name: string, a?: PlaylistAppearance, id = name, cover?: string) {
  const v = variantFor(id, a?.variantId);
  return `<div class="cassette-art" data-cassette-list="${escape(id)}"><img src="/assets/cassettes/${v.file}" alt="${escape(v.family + ' ' + v.colorway)}磁带" loading="lazy"></div>`;
}
