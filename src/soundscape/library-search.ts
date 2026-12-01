import type { MusicAlbum, MusicTrack } from "../music-types";

export interface ArtistProfile {
  key: string;
  name: string;
  albums: MusicAlbum[];
  tracks: MusicTrack[];
}

export interface LibrarySearchIndex {
  artists: Map<string, ArtistProfile>;
  artistList: ArtistProfile[];
  tracks: Array<{
    track: MusicTrack;
    album: MusicAlbum;
    titleLower: string;
    artistLower: string;
    haystack: string;
  }>;
}

const PLACEHOLDER_ARTISTS = new Set(["未知艺术家", "多位艺人", "various artists", "unknown artist", ""]);

export function normalizeArtistKey(name: string): string {
  return String(name || "").normalize("NFKC").trim().toLowerCase();
}

export function splitArtists(raw: string): string[] {
  const cleaned = String(raw || "").normalize("NFKC").trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/\s*[/、;；]\s*|\s+(?:feat\.?|ft\.?|featuring)\s+/i)
    .map((s) => s.trim())
    .filter((s) => !PLACEHOLDER_ARTISTS.has(normalizeArtistKey(s)));
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of parts) {
    const key = normalizeArtistKey(part);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(part);
  }
  return result;
}

export function buildLibrarySearchIndex(albums: readonly MusicAlbum[]): LibrarySearchIndex {
  const artists = new Map<string, { name: string; albumSet: Map<string, MusicAlbum>; trackSet: Map<string, MusicTrack> }>();
  const tracks: LibrarySearchIndex["tracks"] = [];

  const ensureArtist = (name: string) => {
    const key = normalizeArtistKey(name);
    let entry = artists.get(key);
    if (!entry) {
      entry = { name, albumSet: new Map(), trackSet: new Map() };
      artists.set(key, entry);
    }
    return entry;
  };

  for (const album of albums) {
    for (const artistName of splitArtists(album.artist)) {
      ensureArtist(artistName).albumSet.set(album.id, album);
    }
    for (const track of album.tracks) {
      const titleLower = track.title.normalize("NFKC").toLowerCase();
      const artistLower = track.artist.normalize("NFKC").toLowerCase();
      const haystack = `${titleLower} ${artistLower} ${album.title.normalize("NFKC").toLowerCase()} ${track.relativePath.normalize("NFKC").toLowerCase()}`;
      tracks.push({ track, album, titleLower, artistLower, haystack });
      for (const artistName of splitArtists(track.artist)) {
        const entry = ensureArtist(artistName);
        entry.albumSet.set(album.id, album);
        entry.trackSet.set(track.id, track);
      }
    }
  }

  const collator = new Intl.Collator("zh-CN");
  const resolved = new Map<string, ArtistProfile>();
  const artistList: ArtistProfile[] = [];
  for (const [key, value] of artists.entries()) {
    const profile: ArtistProfile = {
      key,
      name: value.name,
      albums: [...value.albumSet.values()].sort((a, b) => collator.compare(a.title, b.title)),
      tracks: [...value.trackSet.values()],
    };
    resolved.set(key, profile);
    artistList.push(profile);
  }
  artistList.sort((a, b) => b.tracks.length - a.tracks.length || collator.compare(a.name, b.name));
  return { artists: resolved, artistList, tracks };
}

export function findArtistProfile(index: LibrarySearchIndex, artistName: string): ArtistProfile | undefined {
  const direct = index.artists.get(normalizeArtistKey(artistName));
  if (direct) return direct;
  const first = splitArtists(artistName)[0];
  return first ? index.artists.get(normalizeArtistKey(first)) : undefined;
}

export function searchLibrary(index: LibrarySearchIndex, query: string): {
  tracks: MusicTrack[];
  artists: ArtistProfile[];
} {
  const q = String(query || "").normalize("NFKC").trim().toLowerCase();
  if (!q) return { tracks: [], artists: [] };

  const matchedTracks: Array<{ track: MusicTrack; rank: number }> = [];
  for (const item of index.tracks) {
    if (!item.haystack.includes(q)) continue;
    const rank = item.titleLower === q
      ? 0
      : item.titleLower.startsWith(q)
        ? 1
        : item.titleLower.includes(q)
          ? 2
          : item.artistLower.includes(q)
            ? 3
            : 4;
    matchedTracks.push({ track: item.track, rank });
  }
  matchedTracks.sort((a, b) => a.rank - b.rank || a.track.title.localeCompare(b.track.title, "zh-CN"));

  const matchedArtists = index.artistList
    .filter((artist) => artist.key.includes(q))
    .sort((a, b) => {
      const ar = a.key === q ? 0 : a.key.startsWith(q) ? 1 : 2;
      const br = b.key === q ? 0 : b.key.startsWith(q) ? 1 : 2;
      return ar - br || b.tracks.length - a.tracks.length;
    });

  return {
    tracks: matchedTracks.map((item) => item.track),
    artists: matchedArtists,
  };
}
