/**
 * Pre-rendered motion layer — Phase 5 controller.
 *
 * The 3D shelf is replaced by an offline-rendered video/still layer that
 * occupies exactly the old canvas box. While it is mounted `scene.update()` is
 * never called, so no WebGL work is submitted; the app's own state machine keeps
 * driving album data, audio and the DOM panes as before.
 *
 * Design notes (see docs/phase5/02-runtime-motion-engine.md):
 *
 *  - Business state is the absolute album index. The layer keeps two cells: the
 *    one the pixels currently show (`visual`) and the one the app has selected
 *    (`target`). Clips only ever interpolate between lattice neighbours, so the
 *    same six-shaped asset set serves any library size.
 *  - Continuity across a retarget is done by *seek*, not by restarting a clip:
 *    displacement is `distance * s`, where `s` is the clip's own normalised
 *    progress, so a new distance keeps `s * distance` constant.
 *  - `<video>.ended` is never the business trigger. A wall-clock deadline per
 *    motion closes the transition even if the media element stalls, and every
 *    completion is rejected if it belongs to a superseded motion revision.
 *  - Hit testing uses the live scene's already-submitted instance matrices
 *    (`ArchiveScene.projectShelf()`), which does not advance the clock.
 */

import { swipeDirection, prerenderOverscan, PRERENDER_PARALLAX_PIXELS } from "./viewport-layout";
import { AlbumLeaf } from "./album-leaf";
import { themeFrames } from "./theme-frames";

export type PrerenderPhase = "archive" | "opening" | "detail" | "closing";

/**
 * Lifecycle of the pre-rendered layer.
 *
 *   inactive -> checking -> active
 *                    |-> unsupported   (no baked assets for this theme/aspect)
 *                    `-> failed        (assets exist but cannot be prepared)
 *
 * `unsupported` must be recoverable: changing the theme or the window shape can
 * bring the layer back without a reload. `failed` is terminal until reload.
 */
export type PrerenderState = "inactive" | "checking" | "active" | "unsupported" | "failed";

/** One card face in CSS pixels, from the scene's last submitted frame. */
export interface ShelfQuad {
  index: number;
  lane: number;
  row: number;
  depth: number;
  center: [number, number];
  quad: [number, number][];
}

/** Lattice queries the controller needs; kept small so it can be unit tested. */
export interface ShelfModel {
  lanes(): number;
  /** Column length (albums) for a lane. */
  count(lane: number): number;
  /** Canonical cell of an album index. */
  location(index: number): { lane: number; row: number };
  /** Album index at a lattice cell, or -1. */
  indexAt(lane: number, row: number): number;
  idAt(index: number): string;
  indexOfId(id: string): number;
  /** Album index the archive currently centres, used to seed `visual`. */
  current(): number;
  cell(): { lane: number; row: number };
}

/** The app's archive navigation, structurally. */
export type PrerenderNavigation =
  | { axis: "row" | "lane"; direction: number }
  | { cell: { lane: number; row: number } };

export interface PrerenderOptions {
  base?: string;
  theme?: string;
  /** Rendered aspect buckets, widest first. */
  aspects?: string[];
  reduced?: boolean;
}

interface ClipSpec {
  id: string;
  file: string;
  /** Seconds; refined from the media element once metadata is known. */
  duration: number;
}

const ROW_DISTANCES = [1, 2, 3, 4, 5, 6, 8, 10];
const LANE_DISTANCES = [1, 2, 3];
const ROTATION_LIMIT = 0.8;
const PARALLAX_PIXELS = PRERENDER_PARALLAX_PIXELS;
/** How far the window may deviate from the baked aspect before we stop. */
const MAX_ASPECT_DRIFT = 0.25;

const STILL_FILES = { archive: "archive-still.png", detail: "detail-still.png" } as const;

function clipsForRow(): ClipSpec[] {
  const out: ClipSpec[] = [];
  for (const distance of ROW_DISTANCES)
    for (const dir of ["next", "prev"] as const)
      out.push({ id: `row-${dir}-${distance}`, file: `row-${dir}-${distance}.mp4`, duration: 1.5 });
  return out;
}
function clipsForLane(): ClipSpec[] {
  const out: ClipSpec[] = [];
  for (const distance of LANE_DISTANCES)
    for (const dir of ["next", "prev"] as const)
      out.push({ id: `lane-${dir}-${distance}`, file: `lane-${dir}-${distance}.mp4`, duration: 1.5 });
  return out;
}
const FIXED_CLIPS: ClipSpec[] = [
  { id: "open", file: "open.mp4", duration: 2.2 },
  { id: "close", file: "close.mp4", duration: 1.8 },
  { id: "detail-next", file: "detail-next.mp4", duration: 1.5 },
  { id: "detail-prev", file: "detail-prev.mp4", duration: 1.5 },
  { id: "rotate-left", file: "rotate-left.mp4", duration: 1.4 },
  { id: "rotate-right", file: "rotate-right.mp4", duration: 1.4 },
  { id: "idle", file: "idle.mp4", duration: 104 },
];
const ALL_CLIPS = [...clipsForRow(), ...clipsForLane(), ...FIXED_CLIPS];
const CORE_CLIPS = ["row-next-1", "row-prev-1", "open", "close"];

interface RunningMotion {
  clip: ClipSpec;
  /** Revision of the request this motion belongs to. */
  revision: number;
  startedAt: number;
  /** Progress (0..1) the clip was started at — reversal seeds this above 0. */
  from: number;
  direction: 1 | -1;
  /** Lattice hop this clip covers, in cells. */
  axis: "row" | "lane" | "none";
  hop: number;
  /** Wall-clock deadline in seconds; completion is forced past it. */
  deadline: number;
  seen: number;
}

export class PrerenderMotion {
  active = false;
  phase: PrerenderPhase = "archive";
  error?: string;

  /** Explicit lifecycle. `unsupported` is recoverable; `failed` is not. */
  state: PrerenderState = "inactive";
  /** Why the layer is not active, in words the UI can show verbatim. */
  reason = "";
  /** Last media-level failure, kept separate from the lifecycle reason. */
  lastMediaError = "";

  private root?: HTMLDivElement;
  private leaf?: AlbumLeaf;
  private leaving = false;
  setAlbum(coverUrl?: string) { this.leaf?.setCover(coverUrl); }
  private still?: HTMLImageElement;
  private detailStill?: HTMLImageElement;
  private idleVideo?: HTMLVideoElement;
  private video?: HTMLVideoElement;
  private rotateVideo?: HTMLVideoElement;
  private hitCanvas?: HTMLCanvasElement;
  private base: string;
  private theme: string;
  private resolved = new Map<string, string>();
  private loaded = new Set<string>();
  private durations = new Map<string, number>();
  private stills = new Map<keyof typeof STILL_FILES, string>();
  /** Letterboxed placement of the baked composition inside the host box. */
  private frame = { width: 0, height: 0, offsetX: 0, offsetY: 0 };
  /** Aspect of the composition actually in use, and how far the window drifts. */
  private bakedAspect = 1.92;
  private aspectDrift = 0;
  /** Bucket keys the caller knows exist on disk, widest first. */
  private declaredAspects: string[] = [];

  private model?: ShelfModel;
  private shelf?: (viewport?: { width: number; height: number }) => ShelfQuad[];
  /** Lattice offsets (lane,row) of each projected quad, captured at attach. */
  private shelfCells: { lane: number; row: number }[] = [];
  /** Signed screen step of one lattice unit, in CSS px. */
  private rowPitch = 40;
  private lanePitch = 90;

  /** Cell the pixels show. */
  private visual = { lane: 0, row: 0 };
  /** Cell the app has selected. */
  private target = { lane: 0, row: 0 };
  private motion?: RunningMotion;
  private fastReveal = false;
  private revision = 0;
  private themeRevision = 0;
  private themeBridge?: {node: HTMLElement; animation: Animation};
  private themeMetrics = {swaps:0, lastMs:0};

  private media?: HTMLDivElement;
  private lastParallaxTransform = "";
  private hovered: number | null = null;
  private hitPainted = false;
  private parallaxPointer = { x: 0, y: 0 };
  private parallax = { x: 0, y: 0 };
  private angle = 0;
  private rotateClip?: "left" | "right";
  private reduceMotion: boolean;
  private lastNow?: number;

  /** Diagnostics counters (never used for logic). */
  stats = { motions: 0, forced: 0, rejected: 0, seeks: 0, hitTests: 0, staleEnded: 0 };

  constructor(private readonly host: HTMLElement, options: PrerenderOptions = {}) {
    this.theme = options.theme ?? "dusk";
    this.base = options.base ?? "/prerender";
    this.reduceMotion = Boolean(options.reduced);
    this.declaredAspects = options.aspects ?? [];
    this.stills.set("archive", `${this.base}/${STILL_FILES.archive}`);
    this.stills.set("detail", `${this.base}/${STILL_FILES.detail}`);
    // No bucket until mount(): the live window decides, and only a bucket
    // whose directory actually exists is accepted.
  }

  /* ------------------------------------------------------------- assets -- */

  /** Aspect ratio encoded in a bucket key, e.g. "1920x1000" -> 1.92. */
  private bakedRatio(key: string) {
    const match = /^(\d+)x(\d+)$/.exec(key);
    if (match) return Number(match[1]) / Number(match[2]);
    const parts = key.split("x").map(Number);
    return parts.length === 2 && parts[1] > 0 ? parts[0] / parts[1] : 1.92;
  }

  /**
   * Every composition this build might have, nearest to the live window first.
   *
   * Picking the closest bucket and hoping its directory exists is what broke
   * 16:9: the closest bucket was `16x9`, which has no footage, while `1920x1000`
   * (7% further away) did. Callers now walk this list and keep the first bucket
   * that actually has files.
   */
  private aspectCandidates() {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    const aspect = width / height;
    const keys = this.declaredAspects.length
      ? this.declaredAspects
      : ["2560x1334", "21x9", "1920x1000", "16x9", "16x10", "portrait"];
    return keys
      .map((key) => {
        const ratio = this.bakedRatio(key);
        return { key, ratio, drift: Math.abs(ratio - aspect) / ratio };
      })
      .sort((a, b) => (a.drift + (a.key === "1920x1000" ? 0.002 : 0)) - (b.drift + (b.key === "1920x1000" ? 0.002 : 0)));
  }

  /** Point every asset URL at `<theme>-<bucket>`. */
  private useBucket(key: string, drift: number) {
    this.aspect = key;
    this.bakedAspect = this.bakedRatio(key);
    this.aspectDrift = drift;
    const dir = `${this.base}/${this.theme}-${key}`;
    this.resolved.clear();
    for (const clip of ALL_CLIPS) this.resolved.set(clip.id, `${dir}/${clip.file}`);
    for (const [name, file] of Object.entries(STILL_FILES) as [keyof typeof STILL_FILES, string][])
      this.stills.set(name, `${dir}/${file}`);
  }

  aspect = "";

  /** Letterbox placement of the composition, for diagnostics. */
  get frameRect() {
    return { ...this.frame };
  }

  /** How far the live window sits from the baked aspect (0 = identical). */
  get aspectDriftRatio() {
    return this.aspectDrift;
  }

  /**
   * Confirm the directory exists before building anything.
   *
   * `mount()` used to fail inside `loadStill()` whether the file was missing or
   * merely undecodable, so the caller could not tell "this theme has no footage"
   * from "the footage is broken". A HEAD request separates the two.
   */
  private async probeAssets(): Promise<"ok" | "missing" | "error"> {
    const still = this.stills.get("archive");
    if (!still) return "missing";
    try {
      const head = await fetch(still, { method: "HEAD", cache: "no-store" });
      if (head.status === 404) return "missing";
      if (!head.ok) return "error";
      return "ok";
    } catch {
      return "error";
    }
  }

  /** Resolve once the stills and the core clips can actually play. */
  async mount() {
    if (this.state === "failed") return false;
    this.state = "checking";
    this.reason = "";
    const candidates = this.aspectCandidates();
    let picked: { key: string; drift: number } | null = null;
    let probe: "ok" | "missing" | "error" = "missing";
    for (const candidate of candidates) {
      this.useBucket(candidate.key, candidate.drift);
      probe = await this.probeAssets();
      if (probe === "ok") { picked = candidate; break; }
      if (probe === "error") break;
    }
    if (!picked) {
      this.state = probe === "missing" ? "unsupported" : "failed";
      this.aspect = candidates[0]?.key ?? "";
      this.aspectDrift = candidates[0]?.drift ?? 0;
      this.reason = probe === "missing"
        ? `没有「${this.theme}」主题的预渲染素材`
        : `预渲染素材无法读取（${this.theme}）`;
      this.error = this.reason;
      return false;
    }
    this.useBucket(picked.key, picked.drift);
    const root = document.createElement("div");
    root.className = "prerender-stage";
    root.dataset.theme = this.theme;
    root.dataset.phase = "archive";
    root.innerHTML = `
      <div class="prerender-media">
        <img class="prerender-still" data-still="archive" alt="" draggable="false" />
        <video class="prerender-idle" muted playsinline loop preload="auto" disablepictureinpicture></video>
        <img class="prerender-still" data-still="detail" alt="" draggable="false" />
        <video class="prerender-clip" muted playsinline preload="auto" disablepictureinpicture></video>
        <video class="prerender-rotate" muted playsinline preload="auto" disablepictureinpicture></video>
      </div>
      <canvas class="prerender-hit" aria-hidden="true"></canvas>
    `;
    this.host.prepend(root);
    this.root = root;
    this.media = root.querySelector<HTMLDivElement>(".prerender-media")!;
    this.leaf = new AlbumLeaf(this.media);
    this.leaf.reduced = this.reduceMotion;
    this.lastParallaxTransform = "";
    this.still = root.querySelector<HTMLImageElement>('.prerender-still[data-still="archive"]')!;
    this.detailStill = root.querySelector<HTMLImageElement>('.prerender-still[data-still="detail"]')!;
    this.idleVideo = root.querySelector<HTMLVideoElement>(".prerender-idle")!;
    this.video = root.querySelector<HTMLVideoElement>(".prerender-clip")!;
    this.rotateVideo = root.querySelector<HTMLVideoElement>(".prerender-rotate")!;
    this.hitCanvas = root.querySelector<HTMLCanvasElement>(".prerender-hit")!;
    this.video.addEventListener("ended", () => this.onEnded(this.video!, this.motion));
    this.video.addEventListener("error", () => { this.error = "clip decode failed"; });

    try {
      await Promise.all([this.loadStill("archive"), this.loadStill("detail")]);
      const checks = await Promise.all(CORE_CLIPS.concat(["detail-next", "detail-prev"])
        .map(async (id) => {
          const source = this.resolved.get(id);
          if (!source) return null;
          try { await this.canPlay(source); return id; } catch { return null; }
        }));
      for (const id of checks) if (id) this.loaded.add(id);
      if (CORE_CLIPS.some((id) => !this.loaded.has(id)))
        throw new Error("missing core clips");
      // Optional clips: probe in the background so a missing variant degrades
      // to a shorter hop instead of blocking the whole layer.
      void this.probeOptional();
    } catch (error) {
      this.error = String(error);
      this.lastMediaError = String(error);
      this.state = "failed";
      this.reason = `预渲染影片无法解码（${this.theme}/${this.aspect}）`;
      root.remove();
      return false;
    }
    this.measureFrame();
    this.update(performance.now() / 1000);
    this.seed();
    this.active = true;
    this.state = "active";
    this.bindPointer();
    // The layer starts in `archive`, so no phase change ever fires: start the
    // breathing loop explicitly once its clip is known.
    this.startIdle();
    void (async () => {for(const theme of [this.theme,"day","dusk","night"]){if(!this.active)return;await themeFrames(this.base,theme,this.aspect).catch(()=>{});await new Promise(r=>setTimeout(r,30));}})();
    return true;
  }

  private async probeOptional() {
    for (const clip of ALL_CLIPS) {
      if (this.loaded.has(clip.id)) continue;
      const source = this.resolved.get(clip.id);
      if (!source) continue;
      try {
        const response = await fetch(source, {method:"HEAD"});
        if(!response.ok)throw Error(`missing optional clip ${clip.id}`);
        this.loaded.add(clip.id);
      } catch (error) {
        this.lastMediaError = String(error);
        this.error = "部分动画不可用，已保留静态画面。请重试。";
      }
      if (!this.active) return;
    }
    this.root?.setAttribute("data-assets", String(this.loaded.size));
    // `idle` may only have resolved now; hand it the background when it does.
    this.startIdle();
  }

  private loadStill(which: keyof typeof STILL_FILES) {
    return new Promise<void>((resolve, reject) => {
      const target = which === "detail" ? this.detailStill : this.still;
      if (!target) return resolve();
      const src = this.stills.get(which)!;
      if (target.complete && target.naturalWidth > 0 && target.getAttribute("src") === src) return resolve();
      const image = new Image();
      image.onload = () => {
        target.src = image.src;
        resolve();
      };
      image.onerror = () => reject(new Error(`missing still ${src}`));
      image.src = src;
    });
  }

  /** Idle breathing is a loop of the real 104 s idle wave, not a frozen frame. */
  private startIdle() {
    const video = this.idleVideo;
    if (!video || this.phase !== "archive") return;
    if (!this.loaded.has("idle") || this.reduceMotion) return;
    const source = this.resolved.get("idle")!;
    if (video.getAttribute("src") !== source) video.setAttribute("src", source);
    const root=this.root,theme=this.theme;
    const show=()=>{if(this.active&&this.root===root&&this.theme===theme&&this.phase==="archive"&&video.getAttribute("src")===source&&video.readyState>=2)root?.setAttribute("data-idle","ready");};
    void video.play().then(()=>{if(video.requestVideoFrameCallback)video.requestVideoFrameCallback(show);else show();}).catch(() => {});
  }

  private stopIdle() {
    this.idleVideo?.pause();
    this.root?.removeAttribute("data-idle");
  }

  /** Restore a theme in detail without replaying an unrelated open. */
  async showDetailImmediately() {
    await this.loadStill("detail");
    this.motion = undefined;
    this.video?.pause();
    this.root?.removeAttribute("data-playing");
    this.setPhase("detail");
  }

  private setPhase(phase: PrerenderPhase) {
    if (this.phase === phase) return;
    this.phase = phase;
    this.root?.setAttribute("data-phase", phase);
    if (phase === "detail") {
      if (this.leaf) this.leaf.enterDuration = this.fastReveal ? 350 : 900;
      void this.leaf?.enter();
      this.fastReveal = false;
    }
    else if (phase !== "closing") this.leaf?.clear();
    if (phase === "detail" || phase === "opening") this.stopIdle();
    else if (phase === "archive") this.startIdle();
  }

  private canPlay(src: string) {
    return new Promise<void>((resolve, reject) => {
      const probe = document.createElement("video");
      probe.preload = "auto";
      probe.muted = true;
      const done = () => { const duration=probe.duration;cleanup();if(duration>0)this.durations.set(src,duration);resolve(); };
      const fail = () => { cleanup(); reject(new Error(`cannot play ${src}`)); };
      const cleanup = () => {
        probe.removeEventListener("canplay", done);
        probe.removeEventListener("error", fail);
        probe.pause();probe.removeAttribute("src");probe.load();
      };
      probe.addEventListener("canplay", done);
      probe.addEventListener("error", fail);
      probe.src = src;
    });
  }

  /* -------------------------------------------------------------- lattice -- */

  /** Attach the live shelf projection and the album lattice. */
  attach(model: ShelfModel, project: (viewport?: { width: number; height: number }) => ShelfQuad[]) {
    this.model = model;
    this.shelf = project;
    this.captureShelf();
    this.seed();
  }

  private captureShelf() {
    if (!this.shelf || !this.model) return;
    const quads = this.shelf(this.bakedViewport());
    if (!quads.length) return;
    const cell = this.model.cell();
    this.shelfCells = quads.map((quad) => ({ lane: quad.lane - cell.lane, row: quad.row - cell.row }));
    // Signed screen step of one lattice row / one lane, measured from the
    // submitted frame so the hover layer follows the same direction the
    // renderer used instead of assuming screen-up means next.
    const find = (lane: number, row: number) =>
      this.shelfCells.findIndex((item) => item.lane === lane && item.row === row);
    for (let i = 0; i < this.shelfCells.length; i++) {
      const { lane, row } = this.shelfCells[i];
      const below = find(lane, row + 1);
      if (below >= 0) {
        this.rowPitch = quads[below].center[1] - quads[i].center[1];
        break;
      }
    }
    for (let i = 0; i < this.shelfCells.length; i++) {
      const { lane, row } = this.shelfCells[i];
      const right = find(lane + 1, row);
      if (right >= 0) {
        this.lanePitch = quads[right].center[0] - quads[i].center[0];
        break;
      }
    }
  }

  private seed() {
    if (!this.model) return;
    this.visual = { ...this.model.cell() };
    this.target = { ...this.visual };
  }

  /* ------------------------------------------------------------- motions -- */

  private revisionOf() { return this.revision; }

  private play(
    clipId: string,
    from: number,
    direction: 1 | -1,
    hop: { axis: "row" | "lane" | "none"; cells: number } = { axis: "none", cells: 0 },
  ) {
    const clip = ALL_CLIPS.find((item) => item.id === clipId);
    const source = this.resolved.get(clipId);
    const video = this.video;
    if (!clip || !source || !video || !this.loaded.has(clipId)) return false;
    // Inspection must never sit above a navigation/entry/return clip.
    this.resetInspect(false);
    const duration = this.durations.get(source) ?? clip.duration;
    const rate = this.fastReveal ? (clipId === "open" ? 4 : 6) : 1;
    // Loading a new src restores playbackRate from defaultPlaybackRate in WebView2.
    video.defaultPlaybackRate = rate;
    if (video.getAttribute("src") !== source) video.setAttribute("src", source);
    video.playbackRate = rate;
    const time = Math.max(0, Math.min(duration - 0.001, from * duration));
    if (Math.abs(video.currentTime - time) > 0.012) {
      video.currentTime = time;
      this.stats.seeks++;
    }
    this.stats.motions++;
    this.motion = {
      clip, revision: this.revisionOf(), startedAt: performance.now() / 1000,
      from, direction, axis: hop.axis, hop: hop.cells,
      // Search has a bounded visual budget even when the decoder stalls. The
      // matching decoded still supplies A1's endpoint when a frame is late.
      deadline: duration * (1 - from) / rate + (this.fastReveal ? .15 : 1.1), seen: 0,
    };
    this.root?.setAttribute("data-playing", "true");
    if (this.reduceMotion) {
      // Reduced motion still shows the endpoint, just without the travel.
      video.pause();
      return true;
    }
    const running = this.motion;
    void video.play().catch(error => {
      if (this.motion !== running || running.revision !== this.revisionOf()) return;
      if (error?.name !== "AbortError") {
        this.lastMediaError=String(error);this.error="动画播放失败，已保留静态画面。请重试。";
      }
      this.finishMotion(running);
    });
    return true;
  }

  /** Progress of the running clip in 0..1, from the media clock when possible. */
  private progressOf(motion: RunningMotion) {
    const video = this.video;
    const source = this.resolved.get(motion.clip.id)!;
    const duration = this.durations.get(source) ?? motion.clip.duration;
    if (video && video.readyState >= 2 && Number.isFinite(video.currentTime))
      return Math.max(0, Math.min(1, video.currentTime / duration));
    return Math.max(0, Math.min(1, motion.from + (performance.now() / 1000 - motion.startedAt) / duration));
  }

  private onEnded(video: HTMLVideoElement, motion?: RunningMotion) {
    if (!motion) return;
    const source=this.resolved.get(motion.clip.id),duration=source?this.durations.get(source)??motion.clip.duration:motion.clip.duration;
    if (motion !== this.motion || motion.revision !== this.revisionOf() || !video.ended || video.seeking || video.currentTime < duration-.06 || video.getAttribute("src") !== source) {
      // A superseded clip's tail must never close a newer transition.
      this.stats.staleEnded++;
      return;
    }
    this.finishMotion(motion);
  }

  private finishMotion(motion: RunningMotion) {
    if (motion !== this.motion) return;
    this.motion = undefined;
    if (this.phase === "opening") {
      // Keep the last decoded A1 frame until the matching theme's still is
      // ready. Clearing the video first exposed a dark, theme-independent gap.
      const revision = this.revision, root = this.root;
      this.video?.pause();
      void this.loadStill("detail").then(() => {
        if (revision !== this.revision || root !== this.root || this.phase !== "opening") return;
        this.setPhase("detail");
        this.root?.removeAttribute("data-playing");
        this.settle();
      }).catch(error => {
        if (revision !== this.revision || root !== this.root) return;
        this.lastMediaError=String(error);this.error="详情画面加载失败，请重试。";
        // Keep the decoded video endpoint visible instead of a dark blank.
        this.setPhase("detail");this.settle();
      });
      return;
    } else if (this.phase === "closing") {
      this.setPhase("archive");
    } else if (this.phase === "detail") {
      void this.leaf?.enter();
    }
    if (this.video) this.video.pause();
    this.root?.removeAttribute("data-playing");
    this.settle();
  }

  /** Apply the endpoint the finished motion was heading for. */
  private settle() {
    if (this.phase === "archive" || this.phase === "closing") {
      if (this.nextStep()) { this.startStep(); return; }
      this.angle = 0;
      this.root?.removeAttribute("data-detail");
    }
    this.visual = { ...this.target };
  }

  /** Next lattice hop toward `target`, respecting the original wrap rules. */
  private nextStep() {
    if (!this.model) return undefined;
    const laneDelta = this.target.lane - this.visual.lane;
    const rowDelta = this.target.row - this.visual.row;
    if (laneDelta !== 0 && Math.abs(rowDelta) < 1) {
      const distance = Math.min(Math.abs(laneDelta), LANE_DISTANCES[LANE_DISTANCES.length - 1]);
      const id = `lane-${laneDelta > 0 ? "next" : "prev"}-${distance}`;
      return this.loaded.has(id)
        ? { id, axis: "lane" as const, distance, direction: (laneDelta > 0 ? 1 : -1) as 1 | -1 }
        : undefined;
    }
    if (rowDelta !== 0) {
      const want = Math.abs(rowDelta);
      const distance = ROW_DISTANCES.find((value) => value >= want) ?? ROW_DISTANCES[ROW_DISTANCES.length - 1];
      const id = `row-${rowDelta > 0 ? "next" : "prev"}-${distance}`;
      if (this.loaded.has(id))
        return { id, axis: "row" as const, distance, direction: (rowDelta > 0 ? 1 : -1) as 1 | -1 };
    }
    return undefined;
  }

  private startStep() {
    const step = this.nextStep();
    if (!step) {
      this.visual = { ...this.target };
      return;
    }
    this.play(step.id, 0, step.direction, { axis: step.axis, cells: step.distance });
    // `visual` now holds the *destination* of the hop. While the clip runs the
    // pixels still show `destination - remaining`; `drift()` reports that.
    this.visual = advance(this.visual, step);
  }

  /* --------------------------------------------------------------- app API -- */

  get presentationReady() { return this.active && this.phase === "detail"; }
  get archiveReady() { return this.active && this.phase === "archive" && !this.motion; }
  get archiveInteractive() {
    if (!this.active) return false;
    if (this.phase === "archive") return true;
    if (this.phase === "closing")
      return !this.motion || this.progressOf(this.motion) > 0.55;
    return false;
  }

  enterDetail() {
    if (this.leaving) { this.revision++; this.leaving = false; void this.leaf?.enter(); return; }
    if (this.phase === "detail" || this.phase === "opening") return;
    if (this.phase === "closing") {
      // Interrupting a return: resume the opening from its mirrored progress.
      const progress = this.motion ? this.progressOf(this.motion) : 1;
      this.setPhase("opening");
      this.play("open", 1 - progress, 1);
      return;
    }
    this.setPhase("opening");
    this.revision++;
    this.play("open", 0, 1);
  }

  returnArchive() {
    if (this.phase === "archive" || this.phase === "closing") return;
    if (this.leaving) return;
    if (this.phase === "detail" && this.leaf) {
      this.leaving = true;
      const revision = ++this.revision;
      void this.leaf.leave().then(() => {
        if (revision !== this.revision || !this.active) return;
        this.leaving = false;
        this.setPhase("closing"); this.play("close", 0, 1);
      });
      return;
    }
    const progress = this.phase === "opening" && this.motion ? this.progressOf(this.motion) : 1;
    this.setPhase("closing");
    this.revision++;
    this.play("close", Math.max(0, 1 - progress), 1);
  }

  /** Detail-side album change (`switchMusicAlbum`); direction -1 / +1. */
  switchDetail(direction: number) {
    this.leaving = false;
    this.leaf?.clear();
    const id = direction >= 0 ? "detail-next" : "detail-prev";
    if (!this.loaded.has(id)) return false;
    this.revision++;
    this.play(id, 0, direction >= 0 ? 1 : -1);
    this.angle = 0;
    this.resetInspect();
    return true;
  }

  /** Absorb an app-level selection into the lattice target.
   *
   *  The jump is resolved in *cell* terms, exactly like `selectionCell()` in
   *  `archive-loop.ts`: a key step advances the cell by one, a click carries the
   *  absolute cell it hit. Deriving the cell from the album index instead would
   *  pick the wrong occurrence in a short column and step backwards at the wrap.
   */
  /** Search performs one adjacent hop regardless of the album's library distance. */
  revealSelection(index: number) {
    if (!this.model) return;
    this.revision++;
    this.motion = undefined;
    this.leaving = false;
    this.video?.pause();
    this.resetInspect(false);
    this.leaf?.clear();
    this.fastReveal = true;
    this.target = { ...this.model.location(index) };
    this.visual = { ...this.target };
    this.setPhase("archive");
    this.play("row-next-1", 0, 1, { axis: "row", cells: 1 });
  }

  setSelection(index: number, navigation?: PrerenderNavigation) {
    this.fastReveal = false;
    if (!this.model) return;
    const laneCount = (lane: number) => Math.max(1, this.model!.count(lane));
    let next: { lane: number; row: number };
    if (navigation && "cell" in navigation) {
      next = { lane: navigation.cell.lane, row: navigation.cell.row };
    } else if (navigation?.axis === "row") {
      next = { lane: this.target.lane, row: this.target.row + navigation.direction };
    } else if (navigation?.axis === "lane") {
      const lane = this.target.lane + navigation.direction;
      const location = this.model.location(index);
      const length = laneCount(lane);
      const rows = Math.round((this.target.row - location.row) / length);
      next = { lane, row: location.row + rows * length };
    } else {
      const location = this.model.location(index);
      const length = laneCount(location.lane);
      const rows = Math.round((this.visual.row - location.row) / length);
      next = { lane: location.lane, row: location.row + rows * length };
    }
    this.target = next;
    if (this.phase === "closing" && this.archiveInteractive) {
      // Browsing resumes during the tail of the return, exactly like the live
      // scene, so the pending hop starts as soon as the camera lands.
      this.setPhase("archive");
    }
    if (this.phase !== "archive") return;
    if (this.motion) {
      const motion = this.motion;
      const progress = this.progressOf(motion);
      const step = this.nextStep();
      if (!step) return;
      if (step.id === motion.clip.id) return;
      // A reversal resumes the mirrored clip at the complementary progress, so
      // the shelf continues from where it is instead of snapping to frame 0.
      const reversing = step.direction !== motion.direction;
      const from = reversing
        ? Math.max(0, Math.min(0.98, 1 - progress))
        : Math.max(0, Math.min(0.9, (progress * motion.hop) / step.distance));
      this.revision++;
      this.play(step.id, from, step.direction, { axis: step.axis, cells: step.distance });
      this.visual = advance(this.visual, step);
      return;
    }
    this.startStep();
  }

  /* --------------------------------------------------------- continuous -- */

  hover(index: number | null) {
    if (index === this.hovered) return;
    this.hovered = index;
    this.drawHit();
  }

  setParallax(x: number, y: number) {
    this.parallaxPointer.x = Math.max(-1, Math.min(1, x));
    this.parallaxPointer.y = Math.max(-1, Math.min(1, y));
  }

  setInspectAngle(angle: number, committed: boolean) {
    const clamped = Math.max(-ROTATION_LIMIT, Math.min(ROTATION_LIMIT, angle));
    if (Math.abs(clamped) < .004) { this.resetInspect(); return; }
    if (Math.abs(clamped - this.angle) < 0.004) return;
    this.angle = clamped;
    if (Math.abs(clamped) > .004) this.leaf?.clear();
    else if (this.phase === "detail" && !this.motion && !this.leaving) void this.leaf?.enter();
    // The turntable frames are baked per direction; the clip is scrubbed, never
    // played, so the pointer position owns the visual state in both directions.
    const id = this.angle >= 0 ? "rotate-right" : "rotate-left";
    if (!this.loaded.has(id)) return;
    const video = this.rotateVideo;
    if (!video) return;
    const source = this.resolved.get(id)!;
    if (video.getAttribute("src") !== source) video.setAttribute("src", source);
    const duration = this.durations.get(source) ?? 1.4;
    const time = (Math.abs(this.angle) / ROTATION_LIMIT) * duration;
    video.pause();
    if (Math.abs(video.currentTime - time) > 1 / 120) {
      video.currentTime = time;
      this.stats.seeks++;
    }
    const show = () => {
      if (this.angle !== clamped || this.phase !== "detail" || this.motion || this.leaving || video.readyState < 2 || video.seeking) return;
      this.root?.setAttribute("data-inspect", committed ? "committed" : "dragging");
    };
    video.onseeked = video.onloadeddata = show;
    show();
    this.root?.style.setProperty("--inspect", (Math.abs(this.angle) / ROTATION_LIMIT).toFixed(3));
  }

  resetInspect(reveal = true) {
    this.angle = 0;
    this.rotateClip = undefined;
    this.root?.removeAttribute("data-inspect");
    if (reveal && this.phase === "detail" && !this.motion && !this.leaving) void this.leaf?.enter();
  }

  /** Decode offscreen, then blend without replacing the album's scene or cover.
   * A generation guard makes rapid requests settle on the latest theme. */
  async setTheme(theme: string): Promise<boolean> {
    const request=++this.themeRevision, started=performance.now(), root=this.root;
    if(theme===this.theme)return true;
    try {
      const frames=await themeFrames(this.base,theme,this.aspect);
      // A moving A1/A2 completes continuously; no camera or leaf is reset.
      while(this.motion||this.leaving||this.phase==="opening"||this.phase==="closing"){
        if(request!==this.themeRevision||!this.active||root!==this.root)return false;
        await new Promise(resolve=>setTimeout(resolve,16));
      }
      if(request!==this.themeRevision||!this.active||root!==this.root)return false;
      this.themeBridge?.animation.cancel();this.themeBridge?.node.remove();this.themeBridge=undefined;
      const source=this.phase==="detail"?this.detailStill:this.still;
      const bridge=source?.cloneNode() as HTMLImageElement|undefined;
      if(bridge){bridge.className="prerender-theme-bridge";bridge.removeAttribute("data-still");bridge.style.opacity="1";this.media?.append(bridge);}
      this.stopIdle();this.resetInspect(false);
      this.theme=theme;this.useBucket(this.aspect,this.aspectDrift);
      this.still!.src=frames.archive.src;this.detailStill!.src=frames.detail.src;
      root!.dataset.theme=theme;
      // Idle starts only after the fade; detail keeps its existing real-cover canvas.
      if(bridge){
        const animation=bridge.animate([{opacity:1},{opacity:0}],{duration:this.reduceMotion?1:320,easing:"ease-in-out",fill:"forwards"});
        this.themeBridge={node:bridge,animation};
        await animation.finished.catch(()=>{});bridge.remove();
        if(this.themeBridge?.node===bridge)this.themeBridge=undefined;
      }
      if(request!==this.themeRevision||!this.active)return false;
      this.startIdle();this.themeMetrics.swaps++;this.themeMetrics.lastMs=performance.now()-started;
      return true;
    }catch(error){
      if(request===this.themeRevision)this.lastMediaError=String(error);
      return false; // The old decoded theme remains visible and interactive.
    }
  }

  setReduced(reduced: boolean) {
    if (this.leaf) this.leaf.reduced = reduced;
    this.reduceMotion = reduced;
    this.root?.toggleAttribute("data-reduced", reduced);
  }

  update(now: number) {
    const dt = this.lastNow === undefined ? 1 / 60 : Math.min(0.05, Math.max(0, now - this.lastNow));
    this.lastNow = now;
    const motion = this.motion;
    if (motion) {
      const elapsed = performance.now() / 1000 - motion.startedAt;
      if (elapsed > motion.deadline) {
        // Media stalls must not freeze the app's transition gates.
        this.stats.forced++;
        this.finishMotion(motion);
      } else {
        motion.seen++;
        const progress = this.progressOf(motion);
        if (this.phase === "archive" && progress >= 0.995) this.finishMotion(motion);
      }
    }
    // Parallax eases toward the pointer at the original camera-damping feel.
    const blend = 1 - Math.exp(-Math.min(dt, 0.05) * 9);
    this.parallax.x += (this.parallaxPointer.x - this.parallax.x) * blend;
    this.parallax.y += (this.parallaxPointer.y - this.parallax.y) * blend;
    if (this.media) {
      const scale = prerenderOverscan(this.host.clientWidth);
      const transform = `translate3d(${(-this.parallax.x * PARALLAX_PIXELS).toFixed(2)}px, ${(-this.parallax.y * PARALLAX_PIXELS).toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
      if (transform !== this.lastParallaxTransform) {
        this.lastParallaxTransform = transform;
        this.media.style.transform = transform;
      }
    }
  }

  /** Viewport used to project the lattice: the baked frame, or the host. */
  private bakedViewport() {
    return {
      width: this.frame.width || this.host.clientWidth,
      height: this.frame.height || this.host.clientHeight,
    };
  }

  /* ------------------------------------------------------------- hit test -- */

  /**
   * Screen shift of the drawn shelf relative to the settled layout, in CSS px.
   *
   * At rest this is zero, so hit testing is exact. Mid-hop it is an estimate:
   * the lattice slides as one block, so a single signed pitch is enough to keep
   * the hotspot travelling with the picture instead of staying behind.
   */
  private drift() {
    const motion = this.motion;
    if (!motion || motion.axis === "none") return { x: 0, y: 0 };
    const remaining = motion.hop * (1 - this.progressOf(motion));
    if (motion.axis === "row") return { x: 0, y: -remaining * this.rowPitch * motion.direction };
    return { x: -remaining * this.lanePitch * motion.direction, y: 0 };
  }

  /** Where a card hit landed, in absolute lattice terms. */
  hitTest(clientX: number, clientY: number): { index: number; cell: { lane: number; row: number } } | null {
    if (!this.active || !this.model || !this.root) return null;
    if (this.phase !== "archive") return null;
    this.stats.hitTests++;
    const rect = this.root.getBoundingClientRect();
    const shift = this.drift();
    // Quads live in the baked composition's coordinate space; subtract the
    // letterbox offset so a pointer on a card resolves to that card.
    const scale = prerenderOverscan(this.host.clientWidth);
    // Undo the media's overscan around its centre and its eased parallax.
    const x = (clientX - rect.left + this.parallax.x * PARALLAX_PIXELS - rect.width / 2) / scale + rect.width / 2 - this.frame.offsetX - shift.x;
    const y = (clientY - rect.top + this.parallax.y * PARALLAX_PIXELS - rect.height / 2) / scale + rect.height / 2 - this.frame.offsetY - shift.y;
    const quads = this.shelf?.({ width: this.frame.width, height: this.frame.height }) ?? [];
    if (!quads.length) return null;
    const origin = this.visual;
    // Quads are captured once from the settled shelf; the lattice is periodic,
    // so a hit resolves to `visual + offset`. Entries are sorted near-to-far,
    // which is the same occlusion order the renderer used.
    for (let i = 0; i < quads.length; i++) {
      const cell = this.shelfCells[i];
      if (!cell) continue;
      if (!inside(x, y, quads[i].quad)) continue;
      const resolved = { lane: origin.lane + cell.lane, row: origin.row + cell.row };
      const index = this.model.indexAt(resolved.lane, resolved.row);
      if (index >= 0) return { index, cell: resolved };
    }
    return null;
  }

  private drawHit() {
    const canvas = this.hitCanvas;
    const root = this.root;
    if (!canvas || !root) return;
    // An empty highlight needs no projection, layout read or canvas clear.
    if ((this.hovered === null || !this.model || this.phase !== "archive") && !this.hitPainted) return;
    const quads = this.shelf?.({ width: this.frame.width, height: this.frame.height }) ?? [];
    if (!quads.length) return;
    const rect = root.getBoundingClientRect();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(rect.width)), height = Math.max(1, Math.round(rect.height));
    if (canvas.width !== width * ratio || canvas.height !== height * ratio) {
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    const context = canvas.getContext("2d")!;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    this.hitPainted = false;
    if (this.hovered === null || !this.model || this.phase !== "archive") return;
    const shift = this.drift();
    const origin = this.visual;
    const scale = prerenderOverscan(this.host.clientWidth);
    const frameX = this.frame.offsetX, frameY = this.frame.offsetY;
    const project = (point: [number, number]): [number, number] => [
      (point[0] + shift.x + frameX - rect.width / 2) * scale + rect.width / 2 - this.parallax.x * PARALLAX_PIXELS,
      (point[1] + shift.y + frameY - rect.height / 2) * scale + rect.height / 2 - this.parallax.y * PARALLAX_PIXELS,
    ];
    for (let i = 0; i < quads.length; i++) {
      const cell = this.shelfCells[i];
      if (!cell) continue;
      const index = this.model.indexAt(origin.lane + cell.lane, origin.row + cell.row);
      if (index !== this.hovered) continue;
      const points = quads[i].quad.map(project);
      context.beginPath();
      context.moveTo(points[0][0], points[0][1]);
      for (let p = 1; p < points.length; p++) context.lineTo(points[p][0], points[p][1]);
      context.closePath();
      context.lineWidth = 1.25;
      context.strokeStyle = "rgba(240, 232, 214, 0.62)";
      context.stroke();
      context.fillStyle = "rgba(240, 232, 214, 0.05)";
      context.fill();
      this.hitPainted = true;
      return;
    }
  }

  /** Place the baked composition inside the current host box. */
  private measureFrame() {
    const W = Math.max(1, this.host.clientWidth);
    const H = Math.max(1, this.host.clientHeight);
    let width = W;
    let height = W / this.bakedAspect;
    if (height > H) {
      height = H;
      width = H * this.bakedAspect;
    }
    this.frame = { width, height, offsetX: (W - width) / 2, offsetY: (H - height) / 2 };
    const root = this.root;
    if (!root) return;
    root.style.setProperty("--pr-frame-w", `${width.toFixed(2)}px`);
    root.style.setProperty("--pr-frame-h", `${height.toFixed(2)}px`);
    root.style.setProperty("--pr-frame-x", `${this.frame.offsetX.toFixed(2)}px`);
    root.style.setProperty("--pr-frame-y", `${this.frame.offsetY.toFixed(2)}px`);
  }

  /**
   * Recomputed on resize.
   *
   * Returns false when the window has drifted so far from the baked aspect that
   * letterboxing would leave more background than picture. It deliberately does
   * NOT tear the layer down: resizing back restores it without a reload.
   */
  refreshLayout(): boolean {
    if (!this.active) return false;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    // The bucket is fixed once mounted (we do not swap footage mid-session);
    // only the letterbox and the reported drift follow the window.
    this.aspectDrift = Math.abs(this.bakedAspect - width / height) / this.bakedAspect;
    this.measureFrame();
    return this.aspectDrift <= MAX_ASPECT_DRIFT;
  }

  /* -------------------------------------------------------------- pointer -- */

  private bindPointer() {
    const root = this.root!;
    let drag: { id: number; x: number; startX: number; moved: boolean } | undefined;
    let swipe: { id: number; x: number; y: number; at: number } | undefined;
    let suppressClickUntil = 0;
    root.style.touchAction = "none";
    const local = (event: PointerEvent) => {
      const rect = root.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top, width: rect.width, height: rect.height };
    };
    root.addEventListener("pointermove", (event) => {
      if (drag && drag.id === event.pointerId) {
        if (!drag.moved && Math.abs(event.clientX - drag.startX) < 6) return;
        drag.moved = true;
        const delta = (event.clientX - drag.x) * 0.004;
        drag.x = event.clientX;
        this.setInspectAngle(this.angle + delta, false);
        return;
      }
      if (event.pointerType !== "mouse") return;
      const point = local(event);
      this.setParallax((point.x / point.width - 0.5) * 2, (point.y / point.height - 0.5) * 2);
      const hit = this.hitTest(event.clientX, event.clientY);
      root.style.cursor = hit ? "pointer" : this.phase === "detail" ? "grab" : "default";
      this.hover(hit ? hit.index : null);
    });
    root.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      if (this.phase === "archive" && event.pointerType !== "mouse") {
        if (swipe) { swipe = undefined; return; }
        swipe = { id: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now() };
        root.setPointerCapture(event.pointerId);
        return;
      }
      if (this.phase !== "detail") return;
      const point = local(event);
      // The card sits left of the detail copy; the copy and its buttons keep
      // their own hit areas above this layer.
      if (point.x / point.width > 0.62) return;
      if (this.motion || this.leaving) return;
      drag = { id: event.pointerId, x: event.clientX, startX: event.clientX, moved: false };
      root.setPointerCapture(event.pointerId);
      root.style.cursor = "grabbing";
    });
    root.addEventListener("pointerup", (event) => {
      if (swipe?.id === event.pointerId) {
        const start = swipe;
        swipe = undefined;
        const dx = event.clientX - start.x, dy = event.clientY - start.y;
        const navigation = swipeDirection(dx, dy, performance.now() - start.at);
        if (Math.hypot(dx, dy) > 6) suppressClickUntil = performance.now() + 500;
        if (navigation && this.phase === "archive") this.onNavigate?.(navigation.axis, navigation.direction);
        return;
      }
      if (!drag || drag.id !== event.pointerId) return;
      drag = undefined;
      root.style.cursor = "grab";
      this.resetInspect();
    });
    root.addEventListener("pointercancel", () => {
      drag = undefined; swipe = undefined;
      this.resetInspect();
      suppressClickUntil = performance.now() + 500;
    });
    root.addEventListener("pointerleave", () => {
      this.hover(null);
      this.setParallax(0, 0);
      if (!drag) root.style.cursor = "";
    });
    root.addEventListener("lostpointercapture", () => {
      if (drag) { drag = undefined; this.resetInspect(); }
    });
    root.addEventListener("click", (event) => {
      if (this.phase !== "archive" || performance.now() < suppressClickUntil) return;
      const hit = this.hitTest(event.clientX, event.clientY);
      if (!hit) return;
      event.preventDefault();
      this.onPick?.(hit.index, hit.cell);
    });
  }

  /** Wired by the app: a resolved card click re-enters the normal selection path. */
  onNavigate?: (axis: "row" | "lane", direction: number) => void;
  onPick?: (index: number, cell: { lane: number; row: number }) => void;

  /** Quads with the cell each one currently shows, for tests and debugging. */
  resolvedShelf() {
    const quads = this.shelf?.(this.bakedViewport()) ?? [];
    const rect = this.root?.getBoundingClientRect();
    if (!rect) return [];
    const scale = prerenderOverscan(this.host.clientWidth);
    const shift = this.drift();
    const project = (point: [number, number]): [number, number] => [
      rect.left + (point[0] + this.frame.offsetX + shift.x - rect.width / 2) * scale + rect.width / 2 - this.parallax.x * PARALLAX_PIXELS,
      rect.top + (point[1] + this.frame.offsetY + shift.y - rect.height / 2) * scale + rect.height / 2 - this.parallax.y * PARALLAX_PIXELS,
    ];
    return quads.map((quad, i) => {
      const offset = this.shelfCells[i] ?? { lane: 0, row: 0 };
      const cell = { lane: this.visual.lane + offset.lane, row: this.visual.row + offset.row };
      return {
        cell,
        index: this.model ? this.model.indexAt(cell.lane, cell.row) : -1,
        center: project(quad.center),
        quad: quad.quad.map(project),
        depth: quad.depth,
      };
    });
  }

  /* ---------------------------------------------------------- diagnostics -- */

  getDiagnostics() {
    const video = this.video;
    const quality = video && "getVideoPlaybackQuality" in video
      ? video.getVideoPlaybackQuality() : undefined;
    return {
      state: this.state,
      reason: this.reason,
      active: this.active,
      phase: this.phase,
      aspect: this.aspect,
      theme: this.theme,
      themeSwap: {...this.themeMetrics, pending:!!this.themeBridge},
      lastMediaError: this.lastMediaError || null,
      clip: this.motion?.clip.id,
      progress: this.motion ? Number(this.progressOf(this.motion).toFixed(4)) : null,
      visual: { ...this.visual },
      target: { ...this.target },
      hovered: this.hovered,
      angle: Number(this.angle.toFixed(3)),
      parallax: { x: Number(this.parallax.x.toFixed(3)), y: Number(this.parallax.y.toFixed(3)) },
      assets: { resolved: this.loaded.size, total: ALL_CLIPS.length, cells: this.shelfCells.length, quads: (this.shelf?.(this.bakedViewport()) ?? []).length },
      frame: { ...this.frame },
      aspectDrift: Number(this.aspectDrift.toFixed(4)),
      source: { width: this.still?.naturalWidth ?? 0, height: this.still?.naturalHeight ?? 0,
        upscale: this.still?.naturalWidth ? Number((this.frame.width * devicePixelRatio / this.still.naturalWidth).toFixed(3)) : null },
      presented: quality ? quality.totalVideoFrames : 0,
      dropped: quality ? quality.droppedVideoFrames : 0,
      counters: { ...this.stats },
      sceneUpdateCalls: (window as unknown as { __rhineSceneUpdates?: number }).__rhineSceneUpdates ?? 0,
      error: this.error,
    };
  }

  dispose() {
    this.themeRevision++;this.themeBridge?.animation.cancel();this.themeBridge?.node.remove();this.themeBridge=undefined;
    this.revision++; this.leaving = false;
    this.leaf?.dispose(); this.leaf = undefined;
    this.releaseMedia();
    this.active = false;
    this.state = "inactive";
    this.reason = "";
    this.motion = undefined;
    this.root?.remove();
    this.root = undefined;
    this.media = undefined;
    this.still = undefined;
    this.detailStill = undefined;
    this.idleVideo = undefined;
    this.video = undefined;
    this.rotateVideo = undefined;
    this.hitCanvas = undefined;
  }

  private releaseMedia() {
    for(const video of [this.video,this.rotateVideo,this.idleVideo]) {
      if(!video)continue;
      video.pause();video.removeAttribute("src");video.load();
    }
  }
}

function inside(x: number, y: number, quad: [number, number][]) {
  let positive = 0, negative = 0;
  for (let i = 0; i < quad.length; i++) {
    const [ax, ay] = quad[i];
    const [bx, by] = quad[(i + 1) % quad.length];
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (cross > 0) positive++;
    else if (cross < 0) negative++;
  }
  return positive === 0 || negative === 0;
}

function advance(
  cell: { lane: number; row: number },
  step: { axis: "row" | "lane"; direction: 1 | -1; distance: number },
) {
  return step.axis === "row"
    ? { lane: cell.lane, row: cell.row + step.direction * step.distance }
    : { lane: cell.lane + step.direction * step.distance, row: cell.row };
}
