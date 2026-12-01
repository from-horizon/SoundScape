import type { MusicAlbum } from "./music-types";
// Corrected addendum: one reduction from the 20px compositing baseline.
const ARTWORK_BLUR_PX = 14;

/** One-shot artwork compositing. Never reads or samples the WebGL scene. */
export class DetailArtwork {
  private revision = 0;
  private probe?: HTMLImageElement;
  private timer?: ReturnType<typeof setTimeout>;
  private layer?: HTMLDivElement;
  private cache = new Map<string, string>();
  clear() {
    this.revision++;
    clearTimeout(this.timer);
    if (this.probe) { this.probe.onload = this.probe.onerror = null; this.probe.src = ""; }
    this.probe = undefined;
    this.layer?.remove(); this.layer = undefined;
  }
  show(album: MusicAlbum, demo = false) {
    this.clear();
    const host = document.getElementById("album-detail-content");
    if (!host || demo || album.offline || !album.coverUrl) return;
    const id = album.id, uri = album.coverUrl, revision = this.revision;
    const key = JSON.stringify([id, uri]);
    const layer = document.createElement("div");
    layer.id = "detail-artwork"; layer.className = "detail-artwork";
    layer.setAttribute("aria-hidden", "true");layer.dataset.albumId = id;layer.dataset.uri = uri;layer.dataset.state = "loading";
    const image = document.createElement("img");image.alt = "";layer.append(image);host.prepend(layer);this.layer = layer;
    const current = () => revision === this.revision && layer.isConnected && this.layer === layer;
    const ready = (source: string) => { if (current()) { image.src = source;layer.dataset.state = "ready"; } };
    const cached = this.cache.get(key);if(cached){ready(cached);return;}
    const probe = new Image();this.probe = probe;probe.decoding = "async";
    const fail = () => { if(!current()) return;layer.dataset.state="empty";image.removeAttribute("src");clearTimeout(this.timer); };
    this.timer = setTimeout(fail, 5000);
    probe.onerror = fail;
    probe.onload = () => {
      if(!current()) return;
      clearTimeout(this.timer);
      try {
        const canvas=document.createElement("canvas");canvas.width=canvas.height=768;
        const ctx=canvas.getContext("2d")!;
        const scale=Math.max(768/probe.naturalWidth,768/probe.naturalHeight)*1.12;
        const w=probe.naturalWidth*scale,h=probe.naturalHeight*scale;
        ctx.filter=`blur(${ARTWORK_BLUR_PX}px) saturate(0.65) contrast(0.8)`;
        ctx.drawImage(probe,(768-w)/2,(768-h)/2,w,h);
        const source=canvas.toDataURL("image/png");this.cache.set(key,source);
        if(this.cache.size>8)this.cache.delete(this.cache.keys().next().value!);
        ready(source);
      }catch{fail();}
    };
    probe.src=uri;
  }
}
