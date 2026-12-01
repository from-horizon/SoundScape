import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { decoderPath } from "./audio-compat.mjs";
import { probeAudio } from "./audio-probe.mjs";
const within = (root, file) => {
  const r = path.relative(root, file);
  return (
    r === "" ||
    (r !== ".." && !r.startsWith(".." + path.sep) && !path.isAbsolute(r))
  );
};
export function pcmInfo(descriptor) {
  let rate = Number(descriptor.sampleRate),
    duration = Number(descriptor.duration),
    channels = Number(descriptor.numberOfChannels) || 2;
  if (!(
    rate > 0 &&
    rate <= 24576000 &&
    duration > 0 &&
    duration <= 86400 &&
    channels >= 1 &&
    channels <= 8
  ))
    throw Error("音频参数超出兼容播放范围");
  const dsd =
    /\.(dsf|dff)$/i.test(descriptor.path) ||
    /DSD|DST/i.test(descriptor.codec || "");
  if (dsd) rate = Math.min(352800, Math.round(rate / 8));
  // Keep standard RIFF seekable. Long DSD tracks use the highest 44.1k-family
  // PCM rate fitting RIFF; no source DSD or PCM file is modified.
  const candidates = dsd ? [352800, 176400, 88200, 44100] : [rate];
  rate = candidates.find(
    (r) =>
      r <= rate && Math.ceil(duration * r) * channels * 4 < 0xffffffff - 44,
  );
  if (!rate) throw Error("单曲PCM超过RIFF范围，请按曲目分段");
  const samples = Math.ceil(duration * rate),
    dataBytes = samples * channels * 4,
    total = dataBytes + 44,
    header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(total - 8, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * channels * 4, 28);
  header.writeUInt16LE(channels * 4, 32);
  header.writeUInt16LE(32, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataBytes, 40);
  return {
    rate,
    duration,
    channels,
    align: channels * 4,
    samples,
    total,
    header,
    dsd,
  };
}
/** Virtual constant-rate WAV. Small ranges are decoded on demand, not whole songs. */
export class PCMStream {
  constructor({ executable = decoderPath, maxMemory = 32 * 1024 * 1024, probe = probeAudio } = {}) {
    this.probe = probe;
    this.executable = executable;
    this.maxMemory = maxMemory;
    this.cache = new Map();
    this.cacheBytes = 0;
    this.jobs = new Map();
    this.active = 0;
    this.queue = [];
    this.probes = new Map();
  }
  async describe(descriptor) {
    const [source, root] = await Promise.all([
      fs.realpath(descriptor.path),
      fs.realpath(descriptor.allowedRoot),
    ]);
    if (!within(root, source))
      throw Object.assign(Error("歌曲已移出音乐目录"), { status: 403 });
    const stat = await fs.stat(source);
    if (!stat.isFile()) throw Error("音频不存在");
    let d = { ...descriptor, path: source };
    if (!d.sampleRate || !d.duration) {
      const key = JSON.stringify([source, stat.size, stat.mtimeMs]);
      let pending = this.probes.get(key);
      if (!pending) {
        pending = this.probe(source).catch(error=>{
          if(this.probes.get(key)===pending)this.probes.delete(key);
          throw error;
        });
        this.probes.set(key, pending);
        if (this.probes.size > 128)
          this.probes.delete(this.probes.keys().next().value);
      }
      const p = await pending;
      d = { ...d, ...p.format, ...(descriptor.cueStart !== undefined ? {duration:descriptor.duration} : {}) };
    }
    return {
      ...pcmInfo(d),
      path: source,
      cueStart: descriptor.cueStart||0,
      key: JSON.stringify([source, stat.size, stat.mtimeMs,descriptor.cueStart,descriptor.duration]),
    };
  }
  async chunk(info, index) {
    const frames = Math.max(1, Math.floor((1024 * 1024) / info.align)),
      start = index * frames,
      count = Math.min(frames, info.samples - start),
      key = JSON.stringify([info.key, info.rate, info.channels, index]);
    if (this.cache.has(key)) {
      const b = this.cache.get(key);
      this.cache.delete(key);
      this.cache.set(key, b);
      return b;
    }
    if (this.jobs.has(key)) return this.jobs.get(key);
    if (this.jobs.size >= 16)
      throw Object.assign(Error("正在准备其他音频，请稍后重试"), {
        status: 503,
      });
    const pending = (async () => {
      if (this.active >= 2)
        await new Promise((resolve) => this.queue.push(resolve));
      else this.active++;
      try {
        const seek = Math.max(0, Math.floor(start / info.rate) - 1),
          preroll = start - seek * info.rate;
        const bytes = await new Promise((resolve, reject) => {
          const args = [
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-protocol_whitelist",
            "file,pipe",
            "-ss",
            String(seek+(info.cueStart||0)),
            "-i",
            info.path,
            "-map",
            "0:a:0",
            "-vn",
            "-sn",
            "-dn",
            "-ar",
            String(info.rate),
            "-ac",
            String(info.channels),
            "-af",
            `aresample=${info.rate},atrim=start_sample=${preroll}:end_sample=${preroll + count}`,
            "-c:a",
            "pcm_s32le",
            "-f",
            "s32le",
            "pipe:1",
          ];
          const p = spawn(this.executable, args, {
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
          });
          const chunks = [];
          let size = 0,
            log = "";
          const timer = setTimeout(() => p.kill(), 30000);
          p.stdout.on("data", (d) => {
            size += d.length;
            if (size > count * info.align + 65536) p.kill();
            else chunks.push(d);
          });
          p.stderr.on("data", (d) => {
            log = (log + d).slice(-1000);
          });
          p.on("error", (e) => {
            clearTimeout(timer);
            reject(e);
          });
          p.on("close", (code) => {
            clearTimeout(timer);
            if (code !== 0) return reject(Error("兼容解码失败：" + log));
            const result = Buffer.concat(chunks);
            if (!result.length && start < info.samples - info.rate / 10)
              return reject(Error("未取得音频数据"));
            const output = Buffer.alloc(count * info.align);
            result.copy(output, 0, 0, output.length);
            resolve(output);
          });
        });
        while (
          this.cacheBytes + bytes.length > this.maxMemory &&
          this.cache.size
        ) {
          const first = this.cache.keys().next().value;
          this.cacheBytes -= this.cache.get(first).length;
          this.cache.delete(first);
        }
        this.cache.set(key, bytes);
        this.cacheBytes += bytes.length;
        return bytes;
      } finally {
        const next = this.queue.shift();
        if (next) next();
        else this.active--;
      }
    })().finally(() => this.jobs.delete(key));
    this.jobs.set(key, pending);
    return pending;
  }
  async serve(request, response, descriptor, parseRange) {
    const info = await this.describe(descriptor),
      range = parseRange(request.headers.range, info.total);
    const headers = {
      "Content-Type": "audio/wav",
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Rhine-PCM-Rate": String(info.rate),
      "X-Rhine-PCM-Channels": String(info.channels),
    };
    if (range === false) {
      response.writeHead(416, {
        ...headers,
        "Content-Range": `bytes */${info.total}`,
      });
      response.end();
      return;
    }
    const start = range?.start ?? 0,
      end = range?.end ?? info.total - 1;
    headers["Content-Length"] = end - start + 1;
    if (range) headers["Content-Range"] = `bytes ${start}-${end}/${info.total}`;
    // Decode the first requested block before committing HTTP headers, so errors
    // remain ordinary API failures. HEAD and header-only ranges never decode.
    const blockBytes = Math.floor((1024 * 1024) / info.align) * info.align;
    if (request.method !== "HEAD" && end >= 44)
      await this.chunk(info, Math.floor(Math.max(0, start - 44) / blockBytes));
    if (response.destroyed) return;
    response.writeHead(range ? 206 : 200, headers);
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    if (start < 44) {
      const last = Math.min(end + 1, 44);
      response.write(info.header.subarray(start, last));
    }
    let offset = Math.max(start, 44) - 44;
    while (offset <= end - 44 && !response.destroyed) {
      const index = Math.floor(offset / blockBytes),
        bytes = await this.chunk(info, index),
        from = offset - index * blockBytes,
        to = Math.min(bytes.length, end - 44 - index * blockBytes + 1);
      if (to <= from) break;
      if (!response.write(bytes.subarray(from, to))) {
        await new Promise((resolve) => {
          const done = () => {
            response.off("drain", done);
            response.off("close", done);
            resolve();
          };
          response.once("drain", done);
          response.once("close", done);
        });
      }
      offset = index * blockBytes + to;
    }
    if (!response.destroyed) response.end();
  }
}
