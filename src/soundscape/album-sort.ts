import type { MusicAlbum } from "../music-types";

export type AlbumSortMode = "album" | "artist" | "year" | "added";
export type SortDirection = "asc" | "desc";

export function normalizeSortMode(value: unknown): AlbumSortMode {
  if (value === "artist" || value === "year" || value === "added" || value === "album") {
    return value;
  }
  return "album";
}

export function defaultSortDirection(mode: AlbumSortMode): SortDirection {
  return mode === "year" || mode === "added" ? "desc" : "asc";
}

export function normalizeSortDirection(value: unknown, mode: AlbumSortMode): SortDirection {
  if (value === "asc" || value === "desc") return value;
  return defaultSortDirection(mode);
}

export function sortAlbums(
  albums: readonly MusicAlbum[],
  mode: AlbumSortMode,
  direction: SortDirection,
  collator = new Intl.Collator("zh-CN"),
): MusicAlbum[] {
  const dir = direction === "desc" ? -1 : 1;
  return [...albums].sort((a, b) => {
    if (mode === "artist") {
      return collator.compare(a.artist, b.artist) * dir || collator.compare(a.title, b.title);
    }
    if (mode === "year") {
      const ay = Number.isFinite(a.year) && (a.year ?? 0) > 0 ? a.year! : null;
      const by = Number.isFinite(b.year) && (b.year ?? 0) > 0 ? b.year! : null;
      if (ay === null && by === null) return collator.compare(a.title, b.title);
      if (ay === null) return 1;
      if (by === null) return -1;
      return (ay - by) * dir || collator.compare(a.title, b.title);
    }
    if (mode === "added") {
      const aa = Number.isFinite(a.addedAt) && (a.addedAt ?? 0) > 0 ? a.addedAt! : null;
      const ba = Number.isFinite(b.addedAt) && (b.addedAt ?? 0) > 0 ? b.addedAt! : null;
      if (aa === null && ba === null) return collator.compare(a.title, b.title);
      if (aa === null) return 1;
      if (ba === null) return -1;
      return (aa - ba) * dir || collator.compare(a.title, b.title);
    }
    return collator.compare(a.title, b.title) * dir;
  });
}
