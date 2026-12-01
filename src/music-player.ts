import type { MusicTrack } from "./music-types";
import {
  computeReplayGainLinear,
  normalizeReplayGainMode,
  type ReplayGainMode,
} from "./soundscape/replay-gain.ts";

export type { ReplayGainMode };
export type PlayMode = "order" | "repeat-all" | "repeat-one" | "shuffle";
export const PLAY_MODES: readonly PlayMode[] = ["order", "repeat-all", "repeat-one", "shuffle"];

export interface MusicPlayerState {
  transport: "idle" | "loading" | "playing" | "paused" | "error";
  currentTrack: MusicTrack | null;
  queue: readonly MusicTrack[];
  currentIndex: number;
  playing: boolean;
  loading: boolean;
  duration: number;
  currentTime: number;
  volume: number;
  muted: boolean;
  playMode: PlayMode;
  replayGainMode: ReplayGainMode;
  gaplessEnabled: boolean;
  songFadeEnabled: boolean;
  bgmVolume: number;
  bgmEnabled: boolean;
  bgmPlaying: boolean;
  error: string | null;
  bgmError: string | null;
  /** This preview uses browser decoding; it does not imply a foobar2000 connection. */
  backend: "browser";
}

type Listener = (state: MusicPlayerState) => void;
type Transport = MusicPlayerState["transport"];
type Fade = { timer: ReturnType<typeof setTimeout>; finish: () => void };

const SONG_FADE_MS = 450;
const SWITCH_FADE_OUT_MS = 150;
const SWITCH_FADE_IN_MS = 100;
const unit = (value: number) => Math.max(0, Math.min(1, value));
const seconds = (value: number) =>
  Number.isFinite(value) && value > 0 ? value : 0;
const isPlayMode = (value: unknown): value is PlayMode =>
  typeof value === "string" && (PLAY_MODES as readonly string[]).includes(value);
const uniqueTracks = (tracks: readonly MusicTrack[]): MusicTrack[] => {
  const seen = new Set<string>();
  return tracks.filter((track) => {
    if (seen.has(track.id)) return false;
    seen.add(track.id);
    return true;
  });
};
const shuffleList = <T>(items: readonly T[], random = Math.random): T[] => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

/** Music transport is independent from TerminalAudio and the Three.js scene lifecycle. */
export class MusicPlayer {
  private value: Omit<MusicPlayerState, "transport">;
  private listeners = new Set<Listener>();
  private originalQueue: MusicTrack[] = [];
  private lastNonZeroVolume = 0.7;
  private random: () => number;
  private song?: HTMLAudioElement;
  private preparingSong?: HTMLAudioElement;
  private preloaded?: { id: string; url: string; audio: HTMLAudioElement };
  private cueRun: MusicTrack[] = [];
  private skipCueRun = false;
  private songTrackId?: string;
  private songGain = 1;
  private songFade?: Fade;
  private transport: Transport = "idle";
  private operation = 0;
  private disposed = false;
  private pendingSeek: number | null = null;
  private restoredSeek: { id: string; time: number } | null = null;
  private gaplessTimer?: ReturnType<typeof setTimeout>;
  private gaplessTargetId?: string;
  private audioCtx?: AudioContext;
  private boostNodes = new WeakMap<HTMLAudioElement, GainNode>();

  constructor(
    options: {
      volume?: number;
      muted?: boolean;
      playMode?: PlayMode;
      replayGainMode?: ReplayGainMode;
      gaplessEnabled?: boolean;
      songFadeEnabled?: boolean;
      bgmVolume?: number;
      bgmEnabled?: boolean;
      random?: () => number;
    } = {},
  ) {
    const initialVolume = Number.isFinite(options.volume) ? unit(options.volume!) : 0.7;
    if (initialVolume > 0) this.lastNonZeroVolume = initialVolume;
    this.random = options.random ?? Math.random;
    this.value = {
      currentTrack: null,
      queue: [],
      currentIndex: -1,
      playing: false,
      loading: false,
      duration: 0,
      currentTime: 0,
      volume: initialVolume,
      muted: options.muted === true,
      playMode: isPlayMode(options.playMode) ? options.playMode : "order",
      replayGainMode: normalizeReplayGainMode(options.replayGainMode),
      gaplessEnabled: options.gaplessEnabled ?? true,
      songFadeEnabled: options.songFadeEnabled ?? true,
      bgmVolume: 0,
      bgmEnabled: false,
      bgmPlaying: false,
      error: null,
      bgmError: null,
      backend: "browser",
    };
    // Intentionally no visibilitychange handler: music must continue in the background.
  }

  get state(): MusicPlayerState {
    return { ...this.value, transport: this.transport, queue: [...this.value.queue] };
  }

  /** Read the audio element's live clock without emitting player state each frame. */
  get playbackTime(): number {
    if (this.song && this.songTrackId === this.value.currentTrack?.id) {
      if (this.pendingSeek !== null) return this.pendingSeek;
      try {
        return seconds(this.song.currentTime - this.cueOffset);
      } catch {
        // Fall back to the last state update if the browser clock is unavailable.
      }
    }
    return this.value.currentTime;
  }

  subscribe(listener: Listener): () => void {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  private buildShuffledQueue(tracks: readonly MusicTrack[], pinnedId?: string): MusicTrack[] {
    if (!pinnedId) return shuffleList(tracks, this.random);
    const pinned = tracks.find((track) => track.id === pinnedId);
    if (!pinned) return shuffleList(tracks, this.random);
    return [pinned, ...shuffleList(tracks.filter((track) => track.id !== pinnedId), this.random)];
  }

  private reshuffleAvoidingFirst(avoidId?: string): MusicTrack[] {
    const base = this.originalQueue.length ? this.originalQueue : this.value.queue;
    const shuffled = shuffleList(base, this.random);
    if (avoidId && shuffled.length > 1 && shuffled[0].id === avoidId) {
      [shuffled[0], shuffled[shuffled.length - 1]] = [shuffled[shuffled.length - 1], shuffled[0]];
    }
    return shuffled;
  }

  setPlayMode(mode: PlayMode): void {
    if (this.disposed || !isPlayMode(mode) || this.value.playMode === mode) return;
    const previous = this.value.playMode;
    this.value.playMode = mode;
    const currentId = this.value.currentTrack?.id;
    if (mode === "shuffle") {
      this.originalQueue = [...this.value.queue];
      if (this.value.queue.length > 1) {
        this.value.queue = this.buildShuffledQueue(this.value.queue, currentId);
        this.value.currentIndex = currentId
          ? this.value.queue.findIndex((track) => track.id === currentId)
          : -1;
      }
    } else if (previous === "shuffle") {
      const present = new Map(this.value.queue.map((track) => [track.id, track]));
      const restored: MusicTrack[] = [];
      const seen = new Set<string>();
      for (const track of this.originalQueue) {
        const live = present.get(track.id);
        if (live && !seen.has(live.id)) {
          seen.add(live.id);
          restored.push(live);
        }
      }
      for (const track of this.value.queue) {
        if (!seen.has(track.id)) {
          seen.add(track.id);
          restored.push(track);
        }
      }
      this.value.queue = restored;
      this.originalQueue = [...restored];
      this.value.currentIndex = currentId
        ? restored.findIndex((track) => track.id === currentId)
        : -1;
    }
    this.emit();
  }

  cyclePlayMode(): PlayMode {
    const next = PLAY_MODES[(PLAY_MODES.indexOf(this.value.playMode) + 1) % PLAY_MODES.length];
    this.setPlayMode(next);
    return next;
  }

  restoreSession(session: {
    queue: readonly MusicTrack[];
    currentTrackId?: string | null;
    currentTime?: number;
    playMode?: PlayMode;
  }): boolean {
    if (this.disposed || this.transport === "playing" || this.transport === "loading") return false;
    if (isPlayMode(session.playMode)) this.value.playMode = session.playMode;
    const clean = uniqueTracks(session.queue.filter((track) => !track.offline));
    if (!clean.length) return false;
    this.originalQueue = [...clean];
    this.value.queue = clean;
    const targetIndex = session.currentTrackId
      ? clean.findIndex((track) => track.id === session.currentTrackId)
      : -1;
    const index = targetIndex >= 0 ? targetIndex : 0;
    const track = clean[index];
    const duration = seconds(track.duration);
    const pos = Math.max(0, duration > 0 ? Math.min(duration, seconds(session.currentTime ?? 0)) : seconds(session.currentTime ?? 0));
    this.releaseSong();
    this.value.currentTrack = track;
    this.value.currentIndex = index;
    this.value.duration = duration;
    this.value.currentTime = pos;
    this.value.playing = false;
    this.value.loading = false;
    this.value.error = null;
    this.transport = "paused";
    this.restoredSeek = pos > 0 ? { id: track.id, time: pos } : null;
    this.emit();
    return true;
  }

  setQueue(tracks: readonly MusicTrack[]): void {
    if (this.disposed) return;
    const clean = uniqueTracks(tracks);
    this.originalQueue = [...clean];
    const id = this.value.currentTrack?.id;
    const queue = this.value.playMode === "shuffle" ? this.buildShuffledQueue(clean, id) : clean;
    const index = queue.findIndex((track) => track.id === id);
    this.value.queue = queue;
    if (id && index === -1) {
      this.stop();
      this.value.currentTrack = null;
      this.value.duration = 0;
    } else if (index !== -1) {
      this.value.currentTrack = queue[index];
    }
    this.value.currentIndex = index;
    this.emit();
  }

  enqueue(tracks: readonly MusicTrack[]): number {
    if (this.disposed) return 0;
    const queue = [...this.value.queue];
    const known = new Set(queue.map((track) => track.id));
    let added = 0;
    for (const track of tracks) {
      if (known.has(track.id)) continue;
      known.add(track.id);
      queue.push(track);
      this.originalQueue.push(track);
      added += 1;
    }
    if (!added) return 0;
    const currentId = this.value.currentTrack?.id;
    this.value.queue = queue;
    this.value.currentIndex = currentId
      ? queue.findIndex((track) => track.id === currentId)
      : -1;
    this.emit();
    return added;
  }

  enqueueNext(tracks: readonly MusicTrack[]): number {
    if (this.disposed) return 0;
    const currentId = this.value.currentTrack?.id;
    const incoming = uniqueTracks(tracks).filter((track) => track.id !== currentId);
    if (!incoming.length) return 0;
    const incomingIds = new Set(incoming.map((track) => track.id));
    const filtered = this.value.queue.filter((track) => !incomingIds.has(track.id));
    const insertAt = currentId
      ? Math.max(0, filtered.findIndex((track) => track.id === currentId) + 1)
      : 0;
    filtered.splice(insertAt, 0, ...incoming);
    this.value.queue = filtered;
    const filteredOriginal = this.originalQueue.filter((track) => !incomingIds.has(track.id));
    const origInsertAt = currentId
      ? Math.max(0, filteredOriginal.findIndex((track) => track.id === currentId) + 1)
      : 0;
    filteredOriginal.splice(origInsertAt, 0, ...incoming);
    this.originalQueue = filteredOriginal;
    this.value.currentIndex = currentId
      ? filtered.findIndex((track) => track.id === currentId)
      : -1;
    this.emit();
    return incoming.length;
  }

  clearUpcoming(): number {
    if (this.disposed) return 0;
    const currentId = this.value.currentTrack?.id;
    if (!currentId || this.value.currentIndex < 0) {
      const removed = this.value.queue.length;
      if (!removed) return 0;
      this.value.queue = [];
      this.originalQueue = [];
      this.value.currentIndex = -1;
      this.emit();
      return removed;
    }
    const keep = this.value.queue.slice(0, this.value.currentIndex + 1);
    const removed = this.value.queue.length - keep.length;
    if (!removed) return 0;
    const keepIds = new Set(keep.map((track) => track.id));
    this.value.queue = keep;
    this.originalQueue = this.originalQueue.filter((track) => keepIds.has(track.id));
    this.emit();
    return removed;
  }

  removeQueuedTrack(trackId: string): boolean {
    if (this.disposed || this.value.currentTrack?.id === trackId) return false;
    const index = this.value.queue.findIndex((track) => track.id === trackId);
    if (index < 0) return false;
    const queue = [...this.value.queue];
    queue.splice(index, 1);
    this.value.queue = queue;
    this.originalQueue = this.originalQueue.filter((track) => track.id !== trackId);
    if (this.value.currentIndex > index) this.value.currentIndex -= 1;
    this.emit();
    return true;
  }

  moveQueuedTrack(trackId: string, direction: -1 | 1): boolean {
    if (this.disposed) return false;
    const from = this.value.queue.findIndex((track) => track.id === trackId);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= this.value.queue.length) return false;
    const queue = [...this.value.queue];
    [queue[from], queue[to]] = [queue[to], queue[from]];
    const currentId = this.value.currentTrack?.id;
    this.value.queue = queue;
    if (this.value.playMode !== "shuffle") this.originalQueue = [...queue];
    this.value.currentIndex = currentId
      ? queue.findIndex((track) => track.id === currentId)
      : -1;
    this.emit();
    return true;
  }

  reorderUpcoming(ids: readonly string[]): boolean {
    if(this.disposed)return false;
    const start=this.value.currentIndex+1, tail=this.value.queue.slice(start);
    if(ids.length!==tail.length||new Set(ids).size!==tail.length)return false;
    const lookup=new Map(tail.map(t=>[t.id,t]));
    if(ids.some(id=>!lookup.has(id)))return false;
    this.value.queue=[...this.value.queue.slice(0,start),...ids.map(id=>lookup.get(id)!)];
    if (this.value.playMode !== "shuffle") this.originalQueue = [...this.value.queue];
    this.emit();return true;
  }

  async play(id: string, tracks?: readonly MusicTrack[]): Promise<void> {
    if (this.disposed) return;
    let queue: MusicTrack[];
    if (tracks) {
      const clean = uniqueTracks(tracks);
      this.originalQueue = [...clean];
      queue = this.value.playMode === "shuffle" ? this.buildShuffledQueue(clean, id) : clean;
    } else {
      queue = [...this.value.queue];
    }
    const index = queue.findIndex((track) => track.id === id);
    if (index === -1) {
      this.value.error = "这首歌曲已不在播放队列中，请重新选择。";
      this.emit();
      return;
    }
    const track = queue[index];
    // Updating the queue in a play request keeps cross-album switches in the same fade.
    this.value.queue = queue;
    const request = ++this.operation;
    this.cancelSongFade();
    this.releasePreparingSong();
    if (this.song && !this.song.ended && this.songTrackId !== id &&
        this.cueRun.some(entry => entry.id === id && entry.cue?.source === track.cue?.source &&
          entry.cue?.start === track.cue?.start)) {
      this.songTrackId = id;
      this.pendingSeek = 0;
      this.applySeek(this.song, track);
    }
    const resume =
      this.songTrackId === id && this.song && !this.song.ended
        ? this.song
        : undefined;
    const savedSeek = !resume && this.restoredSeek?.id === id ? this.restoredSeek.time : null;
    this.restoredSeek = null;
    this.value.currentTrack = track;
    this.value.currentIndex = index;
    this.value.error = null;
    this.value.loading = true;
    this.transport = "loading";
    this.value.playing = !!resume && !resume.paused;
    this.value.currentTime = resume
      ? this.pendingSeek ?? seconds(resume.currentTime - this.cueOffset)
      : savedSeek ?? 0;
    this.value.duration =
      (resume && !this.cueRun.length ? seconds(resume.duration) : 0) || seconds(track.duration);
    if (!resume) this.pendingSeek = savedSeek;
    const unsupported = this.unsupported(track);
    if (unsupported) {
      this.fail(unsupported);
      return;
    }
    this.emit();
    if (request !== this.operation || this.disposed) return;

    const switching = !!this.song && !resume;
    let prepared: HTMLAudioElement | undefined;
    if (!resume) {
      const outgoing = this.song;
      if (
        outgoing &&
        !outgoing.paused &&
        !outgoing.ended &&
        this.value.songFadeEnabled
      ) {
        prepared = this.createSongElement(track);
        this.preparingSong = prepared;
        await this.fadeSong(outgoing, 0, SWITCH_FADE_OUT_MS);
        if (request !== this.operation || this.disposed) return;
        this.preparingSong = undefined;
        if (prepared.error) {
          this.unloadSong(prepared);
          prepared = undefined;
        }
      }
      if (!prepared) {
        const run = this.skipCueRun ? [] : this.contiguousCueTracks(track, index);
        prepared = this.takePreloaded(this.cueSource(track, run));
      }
      // Release the outgoing source before the next one can start: songs never overlap.
      this.releaseSong();
      if (savedSeek !== null) this.pendingSeek = savedSeek;
    }
    const audio = this.song ?? this.createSong(track, prepared);
    if (!resume && savedSeek !== null && audio.readyState >= 1) this.applySeek(audio);

    // A shared transition promise keeps rapid BGM toggles from bypassing this silence gate.
    if (request !== this.operation || this.disposed || this.song !== audio)
      return;
    try {
      await audio.play();
      if (request !== this.operation || this.disposed || this.song !== audio) {
        if (this.song !== audio || !this.expectsSong()) audio.pause();
        return;
      }
      if (!audio.paused) {
        this.transport = "playing";
        this.value.playing = true;
        this.value.loading = false;
        this.emit();
        if (request !== this.operation || this.disposed || this.song !== audio)
          return;
        if (this.value.songFadeEnabled)
          await this.fadeSong(audio, 1, switching ? SWITCH_FADE_IN_MS : SONG_FADE_MS);
        else this.setSongGain(1);
      }
    } catch (error) {
      if (request !== this.operation || this.disposed || this.song !== audio)
        return;
      if (!this.retryCompatibility(track, audio, error)) this.fail(this.playbackError(track, error));
    }
  }

  async toggle(): Promise<void> {
    if (this.disposed) return;
    if (this.transport === "loading" || this.transport === "playing") {
      ++this.operation;
      this.cancelGaplessHandoff();
      this.cancelSongFade();
      this.releasePreparingSong();
      this.transport = "paused";
      this.song?.pause();
      if (this.songTrackId !== this.value.currentTrack?.id) this.releaseSong();
      else this.setSongGain(1);
      this.value.playing = false;
      this.value.loading = false;
      this.emit();
        return;
    }
    const track = this.value.currentTrack ?? this.value.queue[0];
    if (track) await this.play(track.id);
  }

  async next(): Promise<void> {
    if (this.disposed) return;
    const track = this.value.queue[this.value.currentIndex + 1];
    if (track) {
      await this.play(track.id);
      return;
    }
    if ((this.value.playMode === "repeat-all" || this.value.playMode === "shuffle") && this.value.queue.length) {
      if (this.value.playMode === "shuffle" && this.value.queue.length > 1) {
        this.value.queue = this.reshuffleAvoidingFirst(this.value.currentTrack?.id);
      }
      await this.play(this.value.queue[0].id);
      return;
    }
    this.stop();
  }

  async previous(): Promise<void> {
    if (this.disposed) return;
    if (this.playbackTime > 3 && (this.song || this.value.currentTrack)) {
      this.seek(0);
      return;
    }
    if (this.value.currentIndex > 0) {
      const track = this.value.queue[this.value.currentIndex - 1];
      if (track) await this.play(track.id);
      return;
    }
    if ((this.value.playMode === "repeat-all" || this.value.playMode === "shuffle") && this.value.queue.length > 1) {
      await this.play(this.value.queue[this.value.queue.length - 1].id);
      return;
    }
    const track = this.value.queue[0];
    if (track) {
      if (track.id === this.value.currentTrack?.id) this.seek(0);
      await this.play(track.id);
    }
  }

  seek(position: number): void {
    if (this.disposed || !Number.isFinite(position)) return;
    if (!this.song || this.songTrackId !== this.value.currentTrack?.id) {
      if (!this.value.currentTrack) return;
      const duration = this.value.duration;
      const target = Math.max(0, duration > 0 ? Math.min(duration, position) : position);
      this.restoredSeek = { id: this.value.currentTrack.id, time: target };
      this.value.currentTime = target;
      this.emit();
      return;
    }
    const duration = this.cueRun.length ? this.value.duration : seconds(this.song.duration) || this.value.duration;
    const target = Math.max(
      0,
      duration > 0 ? Math.min(duration, position) : position,
    );
    this.pendingSeek = target;
    if (this.song.readyState >= 1) this.applySeek(this.song);
    this.cancelGaplessHandoff();
    this.value.currentTime = target;
    this.emit();
  }

  stop(): void {
    if (this.disposed) return;
    ++this.operation;
    this.transport = "idle";
    this.restoredSeek = null;
    this.releaseSong();
    this.value.playing = false;
    this.value.loading = false;
    this.value.currentTime = 0;
    this.value.error = null;
    this.emit();
  }

  setVolume(volume: number): void {
    if (this.disposed || !Number.isFinite(volume)) return;
    const clamped = unit(volume);
    this.value.volume = clamped;
    if (clamped > 0) {
      this.lastNonZeroVolume = clamped;
      this.value.muted = false;
    }
    this.setSongGain(this.songGain);
    this.emit();
  }

  setMuted(muted: boolean): void {
    if (this.disposed || this.value.muted === muted) return;
    if (!muted && this.value.volume === 0) {
      this.value.volume = this.lastNonZeroVolume > 0 ? this.lastNonZeroVolume : 0.7;
    } else if (muted && this.value.volume > 0) {
      this.lastNonZeroVolume = this.value.volume;
    }
    this.value.muted = muted;
    this.setSongGain(this.songGain);
    this.emit();
  }

  toggleMute(): boolean {
    if (this.disposed) return this.value.muted;
    const shouldMute = !this.value.muted && this.value.volume > 0;
    this.setMuted(shouldMute);
    return this.value.muted;
  }

  setSongFadeEnabled(enabled: boolean): void {
    if (this.disposed) return;
    this.value.songFadeEnabled = enabled;
    if (!enabled) {
      this.cancelSongFade();
      // A pending switch will release the old song as soon as its fade resolves.
      if (this.songTrackId === this.value.currentTrack?.id) this.setSongGain(1);
    }
    this.emit();
  }

  setReplayGainMode(mode: ReplayGainMode): void {
    const clean = normalizeReplayGainMode(mode);
    if (this.disposed || this.value.replayGainMode === clean) return;
    this.value.replayGainMode = clean;
    this.setSongGain(this.songGain);
    this.emit();
  }

  setGaplessEnabled(enabled: boolean): void {
    if (this.disposed || this.value.gaplessEnabled === enabled) return;
    this.value.gaplessEnabled = enabled;
    if (!enabled) this.cancelGaplessHandoff();
    this.emit();
  }

  /** Compatibility for old preferences; ambient audio has been removed. */
  setBgmVolume(_volume: number): void {}
  setBgmEnabled(_enabled: boolean): void {}

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    ++this.operation;
    this.cancelGaplessHandoff();
    this.releaseSong();
    this.listeners.clear();
    void this.audioCtx?.close().catch(() => {});
  }

  private createSongElement(track: MusicTrack, preload: "auto" | "metadata" = "auto"): HTMLAudioElement {
    const audio = new Audio();
    audio.preload = preload;
    audio.src = track.audioUrl || `/api/audio/${encodeURIComponent(track.id)}`;
    return audio;
  }

  private createSong(track: MusicTrack, prepared?: HTMLAudioElement): HTMLAudioElement {
    const run = this.skipCueRun ? [] : this.contiguousCueTracks(track, this.value.currentIndex);
    this.skipCueRun = false;
    this.cueRun = run;
    const audio = prepared ?? this.createSongElement(this.cueSource(track, run), "metadata");
    this.song = audio;
    this.songTrackId = track.id;
    this.songGain = this.value.songFadeEnabled ? 0 : 1;
    this.setSongGain(this.songGain);
    const active = () =>
      !this.disposed &&
      this.song === audio &&
      this.value.currentTrack?.id === this.songTrackId;
    audio.addEventListener("loadedmetadata", () => {
      if (!active()) return;
      if (!this.cueRun.length) this.value.duration = seconds(audio.duration) || seconds(track.duration);
      this.applySeek(audio);
      this.emit();
    });
    audio.addEventListener("durationchange", () => {
      if (!active()) return;
      if (!this.cueRun.length) this.value.duration = seconds(audio.duration) || seconds(track.duration);
      this.emit();
    });
    audio.addEventListener("timeupdate", () => {
      if (!active() || this.pendingSeek !== null) return;
      if (!this.advanceCue(audio)) return;
      this.value.currentTime = Math.min(this.cueRun.length ? this.value.duration : Infinity,
        seconds(audio.currentTime - this.cueOffset));
      this.maybeScheduleGaplessHandoff(audio);
      this.emit();
    });
    audio.addEventListener("playing", () => {
      if (!active() || audio.paused) return;
      if (this.transport !== "loading" && this.transport !== "playing") {
        audio.pause();
        return;
      }
      this.transport = "playing";
      this.value.playing = true;
      this.value.loading = false;
      this.emit();
    });
    audio.addEventListener("waiting", () => {
      if (!active() || this.transport !== "playing") return;
      this.value.loading = true;
      this.emit();
    });
    audio.addEventListener("pause", () => {
      if (!active() && this.song === audio && audio.paused) {
        this.cancelSongFade();
        return;
      }
      if (
        !active() ||
        this.transport !== "playing" ||
        audio.ended ||
        !audio.paused
      )
        return;
      ++this.operation;
      this.cancelSongFade();
      this.setSongGain(1);
      this.transport = "paused";
      this.value.playing = false;
      this.value.loading = false;
      this.value.currentTime = seconds(audio.currentTime - this.cueOffset);
      this.emit();
    });
    audio.addEventListener("ended", () => {
      if (!active() && this.song === audio && audio.ended) {
        // The outgoing song can finish naturally during its fade-out.
        this.cancelSongFade();
        return;
      }
      if (!active() || this.transport !== "playing") return;
      if (!this.advanceCue(audio)) return;
      this.cancelSongFade();
      this.value.playing = false;
      this.value.loading = false;
      this.value.currentTime = this.value.duration;
      if (this.value.playMode === "repeat-one" && this.value.currentTrack) {
        void this.play(this.value.currentTrack.id);
        return;
      }
      const next = this.value.queue[this.value.currentIndex + 1];
      if (next) {
        // No idle intermediate state, so BGM never appears between songs.
        void this.play(next.id);
      } else if ((this.value.playMode === "repeat-all" || this.value.playMode === "shuffle") && this.value.queue.length) {
        if (this.value.playMode === "shuffle" && this.value.queue.length > 1) {
          this.value.queue = this.reshuffleAvoidingFirst(this.value.currentTrack?.id);
        }
        void this.play(this.value.queue[0].id);
      } else {
        ++this.operation;
        this.transport = "idle";
        this.emit();
      }
    });
    audio.addEventListener("error", () => {
      if (active() && this.expectsSong()) {
        const current = this.value.currentTrack!;
        if (!this.retryCompatibility(current, audio, audio.error)) this.fail(this.playbackError(current, audio.error));
      }
      else if (this.song === audio) this.cancelSongFade();
    });
    if (audio.readyState >= 1 && !run.length)
      this.value.duration = seconds(audio.duration) || seconds(track.duration);
    return audio;
  }

  private retryCompatibility(track: MusicTrack, audio: HTMLAudioElement, error: unknown): boolean {
    if (this.cueRun.length && this.expectsSong() &&
        !(error instanceof DOMException && error.name === "NotAllowedError")) {
      const position = this.playbackTime;
      this.releaseSong();
      this.skipCueRun = true;
      void this.play(track.id);
      if (position > 0) this.seek(position);
      return true;
    }
    const name = error instanceof DOMException ? error.name : "";
    if (!track.compatibilityUrl || track.audioUrl === track.compatibilityUrl ||
      !this.expectsSong() || (name !== "NotSupportedError" && audio.error?.code !== 3 && audio.error?.code !== 4)) return false;
    const position = seconds(audio.currentTime);
    const queue = this.value.queue.map(entry => entry.id === track.id
      ? { ...entry, audioUrl: track.compatibilityUrl!, browserPlayable: true } : entry);
    this.releaseSong();
    void this.play(track.id, queue);
    if (position > 0) this.pendingSeek = position;
    return true;
  }

  private applySeek(audio: HTMLAudioElement, track = this.value.currentTrack): void {
    if (this.pendingSeek === null || audio.readyState < 1) return;
    const target = Math.max(
      0,
      seconds(audio.duration) > 0
        ? Math.min(audio.duration, this.pendingSeek)
        : this.pendingSeek,
    );
    try {
      audio.currentTime = target + this.offsetFor(track);
      this.pendingSeek = null;
      this.value.currentTime = target;
    } catch {
      // Metadata may still be arriving; retain the user's seek until it is available.
    }
  }

  private releaseSong(): void {
    this.cancelGaplessHandoff();
    this.cancelSongFade();
    this.releasePreparingSong();
    this.clearPreloaded();
    const old = this.song;
    this.song = undefined;
    this.songTrackId = undefined;
    this.cueRun = [];
    this.songGain = 1;
    this.pendingSeek = null;
    if (old) this.unloadSong(old);
  }

  private contiguousCueTracks(track: MusicTrack, index: number): MusicTrack[] {
    if (!track.cue || this.value.songFadeEnabled || this.value.playMode === "repeat-one" || this.value.playMode === "shuffle") return [];
    const run = [track];
    for (const next of this.value.queue.slice(index + 1)) {
      const previous = run.at(-1)!;
      if (!next.cue || next.cue.source !== track.cue.source || next.readError ||
          !(previous.duration > 0) || !(next.duration > 0) ||
          Math.abs(next.cue.start - previous.cue!.start - previous.duration) > 0.000001) break;
      run.push(next);
    }
    return run.length > 1 ? run : [];
  }

  private cueSource(track: MusicTrack, run: MusicTrack[]): MusicTrack {
    const last = run.at(-1);
    return last ? {
      ...track, audioUrl: `/api/audio/${encodeURIComponent(track.id)}?through=${encodeURIComponent(last.id)}`,
    } : track;
  }

  private offsetFor(track: MusicTrack | null): number {
    return track?.cue && this.cueRun.length ? track.cue.start - this.cueRun[0].cue!.start : 0;
  }

  private get cueOffset(): number {
    return this.offsetFor(this.value.currentTrack);
  }

  private advanceCue(audio: HTMLAudioElement): boolean {
    if (!this.cueRun.length || this.transport !== "playing" || audio.seeking) return true;
    let index = this.cueRun.findIndex(track => track.id === this.songTrackId);
    while (index >= 0 && index + 1 < this.cueRun.length) {
      const next = this.cueRun[index + 1];
      if (audio.currentTime < this.offsetFor(next)) break;
      if (this.value.playMode === "repeat-one") {
        this.seek(0);
        return false;
      }
      const queued = this.value.queue[this.value.currentIndex + 1];
      if (queued?.id !== next.id) {
        void this.next();
        return false;
      }
      this.songTrackId = next.id;
      this.value.currentTrack = queued;
      this.value.currentIndex += 1;
      this.value.duration = next.duration;
      index += 1;
    }
    return true;
  }

  private updatePreload(): void {
    if (this.value.playMode === "repeat-one") {
      this.clearPreloaded();
      return;
    }
    let index = this.value.currentIndex + 1;
    let next = this.value.queue[index];
    if (!next && this.value.playMode === "repeat-all" && this.value.queue.length > 1) {
      index = 0;
      next = this.value.queue[0];
    }
    if (this.transport !== "playing" || !next || next.offline || this.unsupported(next) ||
        this.cueRun.some(track => track.id === next.id)) {
      this.clearPreloaded();
      return;
    }
    const source = this.cueSource(next, this.contiguousCueTracks(next, index));
    if (this.preloaded?.id === next.id && this.preloaded.url === source.audioUrl) return;
    this.clearPreloaded();
    if (this.value.loading || !this.song || this.song.readyState < 3) return;
    const audio = this.createSongElement(source);
    this.preloaded = { id: next.id, url: source.audioUrl, audio };
  }

  private takePreloaded(track: MusicTrack): HTMLAudioElement | undefined {
    const saved = this.preloaded;
    if (!saved || saved.id !== track.id || saved.url !== track.audioUrl || saved.audio.error) return;
    this.preloaded = undefined;
    return saved.audio;
  }

  private clearPreloaded(): void {
    const saved = this.preloaded;
    this.preloaded = undefined;
    if (saved) this.unloadSong(saved.audio);
  }

  private releasePreparingSong(): void {
    const audio = this.preparingSong;
    this.preparingSong = undefined;
    if (audio) this.unloadSong(audio);
  }

  private unloadSong(audio: HTMLAudioElement): void {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }

  private cancelGaplessHandoff(): void {
    if (this.gaplessTimer !== undefined) {
      clearTimeout(this.gaplessTimer);
      this.gaplessTimer = undefined;
    }
    this.gaplessTargetId = undefined;
  }

  private upcomingTrackForGapless(): MusicTrack | undefined {
    if (this.value.playMode === "repeat-one") return undefined;
    const direct = this.value.queue[this.value.currentIndex + 1];
    if (direct) return direct;
    if (this.value.playMode === "repeat-all" && this.value.queue.length > 1) {
      return this.value.queue[0];
    }
    return undefined;
  }

  private maybeScheduleGaplessHandoff(audio: HTMLAudioElement): void {
    if (
      !this.value.gaplessEnabled ||
      this.value.songFadeEnabled ||
      this.cueRun.length ||
      this.transport !== "playing" ||
      audio.paused ||
      audio.seeking
    ) {
      this.cancelGaplessHandoff();
      return;
    }
    const duration = seconds(audio.duration);
    if (duration <= 1) return;
    const remaining = duration - audio.currentTime;
    if (remaining <= 0 || remaining > 0.35) {
      if (remaining > 0.5) this.cancelGaplessHandoff();
      return;
    }
    const next = this.upcomingTrackForGapless();
    if (!next || next.offline || this.preloaded?.id !== next.id || this.preloaded.audio.readyState < 3) {
      return;
    }
    if (this.gaplessTargetId === next.id && this.gaplessTimer !== undefined) return;
    this.cancelGaplessHandoff();
    this.gaplessTargetId = next.id;
    const delayMs = Math.max(0, Math.round((remaining - 0.03) * 1000));
    const currentId = this.songTrackId;
    this.gaplessTimer = setTimeout(() => {
      this.gaplessTimer = undefined;
      const target = this.gaplessTargetId;
      this.gaplessTargetId = undefined;
      if (
        this.disposed ||
        this.transport !== "playing" ||
        this.song !== audio ||
        this.songTrackId !== currentId ||
        !target ||
        this.preloaded?.id !== target
      ) {
        return;
      }
      void this.play(target);
    }, delayMs);
  }

  private setBoostGain(audio: HTMLAudioElement, linear: number): void {
    const existing = this.boostNodes.get(audio);
    if (linear <= 1.001) {
      if (existing) existing.gain.value = 1;
      return;
    }
    if (existing) {
      existing.gain.value = linear;
      return;
    }
    const AudioCtx = (globalThis as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AudioCtx) return;
    try {
      this.audioCtx ??= new AudioCtx();
      if (this.audioCtx.state === "suspended") void this.audioCtx.resume().catch(() => {});
      const source = this.audioCtx.createMediaElementSource(audio);
      const gainNode = this.audioCtx.createGain();
      gainNode.gain.value = linear;
      source.connect(gainNode);
      gainNode.connect(this.audioCtx.destination);
      this.boostNodes.set(audio, gainNode);
    } catch {
      // Fallback safely to unity if MediaElementSource cannot attach.
    }
  }

  private setSongGain(gain: number): void {
    this.songGain = unit(gain);
    if (!this.song) return;
    if (this.value.muted) {
      this.song.volume = 0;
      return;
    }
    const rg = computeReplayGainLinear(this.value.currentTrack?.replayGain, this.value.replayGainMode);
    if (rg <= 1) {
      this.setBoostGain(this.song, 1);
      this.song.volume = unit(this.value.volume * this.songGain * rg);
    } else {
      this.song.volume = unit(this.value.volume * this.songGain);
      this.setBoostGain(this.song, rg);
    }
  }

  private fadeSong(audio: HTMLAudioElement, target: number, duration = SONG_FADE_MS): Promise<void> {
    this.cancelSongFade();
    if (this.song !== audio) return Promise.resolve();
    const start = this.songGain;
    if (audio.paused || audio.ended || Math.abs(start - target) < 0.001) {
      this.setSongGain(target);
      return Promise.resolve();
    }
    const startedAt = performance.now();
    return new Promise((resolve) => {
      const fade: Fade = {
        timer: 0 as unknown as ReturnType<typeof setTimeout>,
        finish: resolve,
      };
      const step = () => {
        if (this.songFade !== fade) return;
        const progress = Math.min(1, (performance.now() - startedAt) / duration);
        this.setSongGain(start + (target - start) * progress);
        if (progress < 1) fade.timer = setTimeout(step, 16);
        else {
          this.songFade = undefined;
          resolve();
        }
      };
      this.songFade = fade;
      step();
    });
  }

  private cancelSongFade(): void {
    if (!this.songFade) return;
    const fade = this.songFade;
    this.songFade = undefined;
    clearTimeout(fade.timer);
    fade.finish();
  }

  private expectsSong(): boolean {
    return this.transport === "loading" || this.transport === "playing";
  }

  private unsupported(track: MusicTrack): string | null {
    if (track.readError) return track.readError;
    if (track.compatibilityUrl) return null;
    if (
      /^(DSD|DSF|DFF)$/i.test(track.format) ||
      /\.(dsf|dff)$/i.test(track.relativePath)
    ) {
      return "当前版本暂不支持 DSF / DFF（DSD）播放，请选择浏览器支持的音频文件。";
    }
    if (!track.browserPlayable)
      return `${track.format} 无法在当前浏览器中播放，请选择浏览器支持的音频文件。`;
    return null;
  }

  private playbackError(track: MusicTrack, error: unknown): string {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "NotAllowedError")
      return "浏览器暂未允许播放，请点击播放按钮重试。";
    const media = this.song?.error;
    if (media?.code === 2)
      return "音频读取失败：请检查本地服务和音乐文件是否仍然可用。";
    if (name === "AbortError") return "歌曲播放被中断，请点击播放按钮重试。";
    if (track.audioUrl === track.compatibilityUrl)
      return "本地音频解码失败：请检查原文件是否完整、未受 DRM 保护，以及本地音乐服务是否正常。";
    if (/M4A|ALAC/i.test(`${track.format} ${track.codec ?? ""}`)) {
      return "此 M4A / ALAC 文件未能由当前浏览器解码，或文件已不可用。请检查原文件，或尝试支持该编码的浏览器。";
    }
    if (
      media?.code === 3 ||
      media?.code === 4 ||
      name === "NotSupportedError"
    ) {
      return `无法播放此 ${track.format} 文件：当前浏览器不支持它的编码，或文件已损坏、不可读取。`;
    }
    return `播放失败，请检查 ${track.format} 文件及本地音乐服务后重试。`;
  }

  private fail(message: string): void {
    ++this.operation;
    this.transport = "error";
    this.releaseSong();
    this.value.playing = false;
    this.value.loading = false;
    this.value.error = message;
    this.emit();
  }

  private emit(): void {
    if (this.disposed) return;
    if (this.transport !== "loading") this.updatePreload();
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch (error) {
        console.error("MusicPlayer state listener failed", error);
      }
    }
  }
}
