import { envelopeAt, geometry, type TerrainProfile } from "./terrain-types";
export class TerrainRenderer {
  private ctx: CanvasRenderingContext2D;
  private observer: ResizeObserver;
  private raf = 0;
  private shown = true;
  private last = 0;
  private amplitude = 0;
  private heights = geometry([]);
  profile: TerrainProfile = {
    version: 1,
    trackId: "",
    source: "fallback",
    geometry: geometry([]),
    envelope: [],
    hopSeconds: 0.5,
    durationSeconds: 0,
  };
  draws = 0;
  constructor(
    private canvas: HTMLCanvasElement,
    private state: () => {
      playing: boolean;
      time: number;
      static: boolean;
      low: boolean;
    },
  ) {
    this.ctx = canvas.getContext("2d")!;
    this.observer = new ResizeObserver(() => this.draw(0));
    this.observer.observe(canvas);
    document.addEventListener("visibilitychange", this.lifecycle);
    window.addEventListener("blur", this.lifecycle);
    window.addEventListener("focus", this.lifecycle);
  }
  private lifecycle = () => this.update();
  setProfile(p: TerrainProfile) {
    this.profile = p;
    this.update();
  }
  visible(v: boolean) {
    this.shown = v;
    this.update();
  }
  update() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (!this.shown || document.hidden || !document.hasFocus()) return;
    this.draw(performance.now());
    if (!this.state().static) this.raf = requestAnimationFrame(this.tick);
  }
  private tick = (now: number) => {
    if (!this.shown || document.hidden || !document.hasFocus()) {
      this.raf = 0;
      return;
    }
    const s = this.state();
    if (s.static) {
      this.draw(now);
      this.raf = 0;
      return;
    }
    if (now - this.last >= (s.playing ? 16 : 66)) {
      this.last = now;
      this.draw(now);
    }
    this.raf = requestAnimationFrame(this.tick);
  };
  private draw(now: number) {
    if (!this.shown) return;
    const box = this.canvas.getBoundingClientRect(),
      w = box.width,
      h = box.height,
      dpr = Math.min(2, devicePixelRatio || 1);
    if (!w || !h) return;
    if (
      this.canvas.width !== Math.round(w * dpr) ||
      this.canvas.height !== Math.round(h * dpr)
    ) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const s = this.state(),
      dark = document.documentElement.dataset.theme === "dark",
      target = s.playing ? envelopeAt(this.profile, s.time) : 0;
    this.amplitude = s.static
      ? 0
      : this.amplitude + (target - this.amplitude) * 0.08;
    for (let i = 0; i < this.heights.length; i++)
      this.heights[i] = s.static
        ? this.profile.geometry[i]
        : this.heights[i] + (this.profile.geometry[i] - this.heights[i]) * 0.08;
    for (let layer = 4; layer >= 0; layer--) {
      const points = this.heights.map((v, i) => {
        const x = i / (this.heights.length - 1);
        const breath = s.static
          ? 0
          : Math.sin(((now / 1000) * Math.PI) / 4) * 0.002;
        const local =
          Math.exp(-1 * ((x - 0.55) / 0.22) ** 2) *
          this.amplitude *
          (s.low ? 0.012 : 0.026);
        return {
          x: w * (0.035 + x * 0.93),
          y:
            h *
            (0.8 -
              layer * 0.036 -
              (v + local + breath) * (0.55 - layer * 0.055)),
        };
      });
      c.beginPath();
      c.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length - 1; i++)
        c.quadraticCurveTo(
          points[i].x,
          points[i].y,
          (points[i].x + points[i + 1].x) / 2,
          (points[i].y + points[i + 1].y) / 2,
        );
      c.lineTo(points.at(-1)!.x, points.at(-1)!.y);
      c.strokeStyle = dark
        ? `rgba(190,184,209,${0.73 - layer * 0.12})`
        : `rgba(65,61,82,${0.74 - layer * 0.13})`;
      c.lineWidth = layer ? 0.8 : 1.25;
      c.stroke();
    }
    this.draws++;
  }
  destroy() {
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    document.removeEventListener("visibilitychange", this.lifecycle);
    window.removeEventListener("blur", this.lifecycle);
    window.removeEventListener("focus", this.lifecycle);
  }
}
