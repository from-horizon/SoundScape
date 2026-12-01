/** The approved cover-leaf study, composited at the frozen A1 endpoint. */
export class AlbumLeaf {
  readonly canvas = document.createElement('canvas');
  private context: CanvasRenderingContext2D;
  private image?: HTMLImageElement;
  private uri = '';
  private imageRevision = 0;
  private animation = 0;
  private finish?: () => void;
  private amount = 0;
  private wanted = false;
  private disposed = false;
  reduced = false;
  enterDuration = 900;
  constructor(host: HTMLElement) {
    this.canvas.className = 'prerender-leaf';
    this.canvas.width = 2560; this.canvas.height = 1334;
    this.canvas.setAttribute('aria-hidden', 'true');
    this.context = this.canvas.getContext('2d')!;
    host.append(this.canvas);
  }
  setCover(uri?: string) {
    if ((uri || '') === this.uri) return;
    this.uri = uri || ''; const revision = ++this.imageRevision;
    this.cancel(); this.image = undefined; this.amount = 0; this.draw();
    if (!uri) return;
    const image = new Image(); image.decoding = 'async';
    image.onload = () => {
      if (this.disposed || revision !== this.imageRevision) return;
      this.image = image;
      if (this.wanted) void this.enter();
    };
    image.onerror = () => { if (revision === this.imageRevision) this.canvas.dataset.state = 'empty'; };
    image.src = uri;
  }
  enter() { this.wanted = true; return this.animate(1, this.reduced ? 100 : this.enterDuration); }
  leave() { this.wanted = false; return this.animate(0, this.reduced ? 100 : 400); }
  clear() { this.wanted = false; this.cancel(); this.amount = 0; this.draw(); }
  private cancel() { cancelAnimationFrame(this.animation); this.finish?.(); this.finish = undefined; }
  private animate(to: number, duration: number): Promise<void> {
    this.cancel();
    if (!this.image || this.amount === to) return Promise.resolve();
    const from = this.amount, start = performance.now();
    this.canvas.dataset.state = to ? 'entering' : 'leaving';
    return new Promise(resolve => {
      this.finish = resolve;
      const frame = () => {
        const t = Math.min(1, (performance.now() - start) / duration);
        this.amount = from + (to - from) * t; this.draw();
        if (t < 1) this.animation = requestAnimationFrame(frame);
        else { this.canvas.dataset.state = to ? 'ready' : 'hidden'; this.finish = undefined; resolve(); }
      };
      frame();
    });
  }
  private draw() {
    const c = this.context, b = this.amount, p = b * b * (3 - 2 * b);
    c.clearRect(0, 0, 2560, 1334);
    this.canvas.dataset.progress = b.toFixed(3);
    if (!this.image || b <= 0) return;
    c.save(); c.translate(0, (1 - p) * 13);
    c.transform(.50, -.023, 0, .47, 310, 384);
    c.globalAlpha = .97 * p;
    c.shadowColor = 'rgba(63,61,58,.13)'; c.shadowBlur = 22; c.shadowOffsetY = 7;
    c.filter = `blur(${(1 - p) * 13}px) saturate(${.72 + .28 * p})`;
    c.drawImage(this.image, 0, 0, 1400, 1400);
    c.filter = 'none'; c.shadowBlur = 0; c.shadowOffsetY = 0;
    const wash = c.createLinearGradient(0, 0, 1400, 1400);
    wash.addColorStop(0, 'rgba(255,255,255,.18)'); wash.addColorStop(.55, 'rgba(255,255,255,0)'); wash.addColorStop(1, 'rgba(155,179,201,.12)');
    c.fillStyle = wash; c.fillRect(0, 0, 1400, 1400);
    c.strokeStyle = 'rgba(255,255,255,.8)'; c.lineWidth = 2; c.strokeRect(0, 0, 1400, 1400);
    if (b < 1) {
      const sweep = -650 + p * 2900, g = c.createLinearGradient(sweep - 180, 0, sweep + 180, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(.5, `rgba(255,255,255,${.30 * Math.sin(Math.PI * b)})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(0, 0, 1400, 1400);
    }
    c.restore();
  }
  dispose() { this.disposed = true; this.imageRevision++; this.clear(); this.canvas.remove(); }
}
