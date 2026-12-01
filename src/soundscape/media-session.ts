import type { MusicPlayer, MusicPlayerState } from "../music-player";
import type { MusicAlbum } from "../music-types";

export interface MediaSessionBinding {
  sync(state: MusicPlayerState): void;
  syncPosition(duration: number, position: number, force?: boolean): void;
  dispose(): void;
}

const POSITION_SYNC_INTERVAL_MS = 1000;

function resolveArtworkUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    if (typeof location !== "undefined" && location.origin && location.origin !== "null") {
      return new URL(url, location.origin).href;
    }
  } catch {}
  return url;
}

export function bindMediaSession(
  player: Pick<MusicPlayer, "play" | "toggle" | "stop" | "previous" | "next" | "seek" | "playbackTime" | "state">,
  albumFor: (trackId?: string) => MusicAlbum | undefined,
  mediaSession: MediaSession | undefined = typeof navigator !== "undefined" ? navigator.mediaSession : undefined,
  MetadataCtor: typeof MediaMetadata | undefined = typeof MediaMetadata !== "undefined" ? MediaMetadata : undefined,
): MediaSessionBinding {
  if (!mediaSession) {
    return { sync() {}, syncPosition() {}, dispose() {} };
  }

  let lastMetaKey = "";
  let lastPositionSync = 0;

  const setHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    try {
      mediaSession.setActionHandler(action, handler);
    } catch {
      // Some WebView / browser builds do not support every action (e.g. stop).
    }
  };

  setHandler("play", () => {
    const s = player.state;
    if (!s.playing) void player.toggle();
  });
  setHandler("pause", () => {
    const s = player.state;
    if (s.playing || s.loading) void player.toggle();
  });
  setHandler("stop", () => {
    player.stop();
  });
  setHandler("previoustrack", () => {
    void player.previous();
  });
  setHandler("nexttrack", () => {
    void player.next();
  });
  setHandler("seekbackward", (details) => {
    const offset = Number.isFinite(details?.seekOffset) && (details!.seekOffset! > 0) ? details!.seekOffset! : 10;
    player.seek(Math.max(0, player.playbackTime - offset));
  });
  setHandler("seekforward", (details) => {
    const offset = Number.isFinite(details?.seekOffset) && (details!.seekOffset! > 0) ? details!.seekOffset! : 10;
    player.seek(player.playbackTime + offset);
  });
  setHandler("seekto", (details) => {
    if (details && Number.isFinite(details.seekTime)) {
      player.seek(Math.max(0, details.seekTime!));
    }
  });

  const syncPosition = (duration: number, position: number, force = false) => {
    if (typeof mediaSession.setPositionState !== "function") return;
    const now = Date.now();
    if (!force && now - lastPositionSync < POSITION_SYNC_INTERVAL_MS) return;
    lastPositionSync = now;
    if (!Number.isFinite(duration) || duration <= 0) {
      try {
        mediaSession.setPositionState();
      } catch {}
      return;
    }
    const clampedPosition = Math.max(0, Math.min(duration, Number.isFinite(position) ? position : 0));
    try {
      mediaSession.setPositionState({
        duration,
        playbackRate: 1,
        position: clampedPosition,
      });
    } catch {}
  };

  const sync = (state: MusicPlayerState) => {
    const track = state.currentTrack;
    const album = albumFor(track?.id);
    mediaSession.playbackState = !track || state.transport === "idle"
      ? "none"
      : state.playing
        ? "playing"
        : "paused";

    const artworkUrl = resolveArtworkUrl(album?.coverUrl);
    const metaKey = track ? JSON.stringify([track.id, track.title, track.artist, album?.title || "", artworkUrl || ""]) : "";
    if (metaKey !== lastMetaKey) {
      lastMetaKey = metaKey;
      if (track && MetadataCtor) {
        try {
          mediaSession.metadata = new MetadataCtor({
            title: track.title,
            artist: track.artist,
            album: album?.title || "",
            artwork: artworkUrl ? [{ src: artworkUrl }] : [],
          });
        } catch {}
      } else if (!track) {
        try {
          mediaSession.metadata = null;
        } catch {}
      }
    }
    syncPosition(state.duration, player.playbackTime, true);
  };

  const dispose = () => {
    for (const action of [
      "play",
      "pause",
      "stop",
      "previoustrack",
      "nexttrack",
      "seekbackward",
      "seekforward",
      "seekto",
    ] as MediaSessionAction[]) {
      setHandler(action, null);
    }
  };

  return { sync, syncPosition, dispose };
}
