import type { ListeningEvent, MusicAlbum, MusicTrack } from "../music-types";
import { splitArtists } from "./library-search.ts";

export type HistoryRange = "all" | "month";

export interface HistorySummary {
  totalPlays: number;
  totalSeconds: number;
  uniqueTracks: number;
  topArtists: Array<{ name: string; count: number }>;
  topAlbums: Array<{ album: MusicAlbum; count: number }>;
  topTracks: Array<{ track: MusicTrack; count: number }>;
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export function recordThresholdSeconds(duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 15;
  return Math.min(30, Math.max(5, Math.floor(duration * 0.5)));
}

export function filterHistoryByRange(
  events: readonly ListeningEvent[],
  range: HistoryRange,
  now = Date.now(),
): ListeningEvent[] {
  if (range === "all") return [...events];
  const cutoff = now - THIRTY_DAYS_MS;
  return events.filter((event) => event.playedAt >= cutoff);
}

export function summarizeHistory(
  events: readonly ListeningEvent[],
  trackLookup: (id: string) => MusicTrack | undefined,
  albumLookup: (trackId: string) => MusicAlbum | undefined,
): HistorySummary {
  const artistCounts = new Map<string, { name: string; count: number }>();
  const albumCounts = new Map<string, { album: MusicAlbum; count: number }>();
  const trackCounts = new Map<string, { track: MusicTrack; count: number }>();
  const uniqueIds = new Set<string>();
  let totalPlays = 0;
  let totalSeconds = 0;

  for (const event of events) {
    const track = trackLookup(event.trackId);
    if (!track) continue;
    totalPlays += 1;
    uniqueIds.add(track.id);
    totalSeconds += event.listenedSeconds > 0 ? event.listenedSeconds : Math.round(track.duration || 0);

    const existingTrack = trackCounts.get(track.id);
    if (existingTrack) existingTrack.count += 1;
    else trackCounts.set(track.id, { track, count: 1 });

    const album = albumLookup(track.id);
    if (album) {
      const existingAlbum = albumCounts.get(album.id);
      if (existingAlbum) existingAlbum.count += 1;
      else albumCounts.set(album.id, { album, count: 1 });
    }

    const artists = splitArtists(track.artist);
    const names = artists.length ? artists : [track.artist || "未知艺术家"];
    for (const name of names) {
      const key = name.normalize("NFKC").toLowerCase();
      const existingArtist = artistCounts.get(key);
      if (existingArtist) existingArtist.count += 1;
      else artistCounts.set(key, { name, count: 1 });
    }
  }

  return {
    totalPlays,
    totalSeconds,
    uniqueTracks: uniqueIds.size,
    topArtists: [...artistCounts.values()].sort((a, b) => b.count - a.count).slice(0, 8),
    topAlbums: [...albumCounts.values()].sort((a, b) => b.count - a.count).slice(0, 6),
    topTracks: [...trackCounts.values()].sort((a, b) => b.count - a.count).slice(0, 8),
  };
}
