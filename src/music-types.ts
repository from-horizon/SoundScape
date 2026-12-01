/** JSON contract shared by the local music service and the visual interface. */
export interface TrackReplayGain {
  trackGainDb?: number;
  trackPeak?: number;
  albumGainDb?: number;
  albumPeak?: number;
}

export interface MusicTrack {
  readError?: string;
  cueWarning?:string;
  id: string;
  albumId: string;
  title: string;
  artist: string;
  trackNumber?: number;
  discNumber?: number;
  duration: number;
  format: string;
  codec?: string;
  bitsPerSample?: number;
  sampleRate?: number;
  bitrate?: number;
  numberOfChannels?: number;
  lossless?: boolean;
  replayGain?: TrackReplayGain;
  browserPlayable: boolean;
  audioUrl: string;
  cue?: { source: string; start: number };
  /** Optional local PCM fallback when the browser rejects a codec. */
  compatibilityUrl?: string;
  relativePath: string;
  sourceRoot?: string;
  offline?: boolean;
}

export interface PlaylistTrack {
  id: string;
  trackId: string;
  albumId: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  available: boolean;
  track?: MusicTrack;
}

export interface PlaylistAppearance {version:1;variantId?:string;labelText?:string;catalogNumber?:string;accentColor?:string;artworkRef?:string}
export interface MusicPlaylist {
  appearance?:PlaylistAppearance;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  tracks: PlaylistTrack[];
}

export interface MusicProducer {
  name: string;
  role: string;
  source: "local" | "MusicBrainz" | "manual";
  trackTitle?: string;
  url?: string;
}

export interface MusicAlbum {
  id: string;
  title: string;
  artist: string;
  year?: number;
  addedAt?: number;
  discCount?: number;
  description?: string;
  descriptionSource?: {
    name: string;
    url: string;
    checkedAt?: string;
    license?: string;
  };
  localNote?: string;
  introduction?: {
    status: "unqueried" | "matched" | "not-found" | "uncertain" | "error";
    checkedAt?: string;
    error?: string;
    candidateUrl?: string;
  };
  genreId: string;
  rawGenres: string[];
  folder: string;
  coverUrl?: string;
  tracks: MusicTrack[];
  producers: MusicProducer[];
  offline: boolean;
  online?: {
    status: "unqueried" | "matched" | "uncertain" | "not-found" | "error";
    releaseId?: string;
    releaseGroupId?: string;
    checkedAt?: string;
    sourceUrl?: string;
    error?: string;
    descriptionStatus?: "available" | "not-found" | "error";
    descriptionError?: string;
  };
}

export interface MusicGenre {
  id: string;
  name: string;
  aliases?: string[];
  albumCount?: number;
}

export interface GenreRules {
  version: 1;
  genres: MusicGenre[];
  albumOverrides: Record<string, string>;
}

export interface LibraryRoot {
  path: string;
  status: "online" | "offline" | "unscanned";
  folders?: string[];
  albumCount?: number;
  trackCount?: number;
  error?: string;
}

export interface PersistedPlaybackState {
  version: 1;
  queueTrackIds: string[];
  currentTrackId: string | null;
  currentTime: number;
  playMode: "order" | "repeat-all" | "repeat-one" | "shuffle";
  updatedAt: string | null;
}

export interface ListeningEvent {
  trackId: string;
  playedAt: number;
  listenedSeconds: number;
}

export interface FavoriteItem {
  trackId: string;
  addedAt: number;
}

export interface MusicLibrary {
  version: 1;
  albums: MusicAlbum[];
  genres: MusicGenre[];
  roots: LibraryRoot[];
  scan: {
    running: boolean;
    phase?: string; discovered?: number; directories?: number; total?: number; completed?: number; cached?: number; parsed?: number; currentFile?: string;
    startedAt?: string;
    finishedAt?: string;
    error?: string;
  };
  onlineEnabled: boolean;
  enrich?: {
    running: boolean;
    completed: number;
    total: number;
    error?: string;
  };
  introductions?: {
    running: boolean;
    completed: number;
    total: number;
    updated: number;
    notFound: number;
    failed: number;
    currentAlbum?: string;
    error?: string;
  };
}
