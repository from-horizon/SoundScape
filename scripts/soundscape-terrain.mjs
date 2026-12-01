import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { decoderPath } from "./audio-compat.mjs";
import { writeJsonAtomic } from "./music-library.mjs";
export function terrainGeometry(values, count = 96) {
  const a = values.map((v) => (Number.isFinite(v) ? Math.max(0, v) : 0)),
    sorted = [...a].sort((a, b) => a - b),
    top = sorted[Math.floor(sorted.length * 0.95)] || 1,
    e = a.map((v) => Math.min(1, v / top));
  if (!e.length)
    return Array.from(
      { length: count },
      (_, i) =>
        0.22 +
        0.36 * Math.exp(-1 * ((i / count - 0.57) / 0.19) ** 2) +
        0.12 * Math.exp(-1 * ((i / count - 0.27) / 0.1) ** 2),
    );
  return Array.from({ length: count }, (_, i) => {
    const c = (i / (count - 1)) * (e.length - 1),
      radius = Math.max(1, e.length / 14);
    let sum = 0,
      wSum = 0;
    for (
      let k = Math.max(0, Math.floor(c - radius));
      k < Math.min(e.length, c + radius + 1);
      k++
    ) {
      const w = Math.exp(-1 * ((k - c) / radius) ** 2 * 4);
      sum += e[k] * w;
      wSum += w;
    }
    return (
      0.12 +
      (sum / (wSum || 1)) *
        (0.08 + 0.72 * Math.sin((Math.PI * i) / (count - 1)) ** 2)
    );
  });
}
export class TerrainStore {
  constructor(store, { executable = decoderPath, algorithm = "1.1" } = {}) {
    this.store = store;
    this.algorithm = algorithm;
    this.executable = executable;
    this.dir = path.join(store.dataDir, "soundscape", "terrain-v1");
    this.jobs = new Map();
    this.results = new Map();
    this.tail = Promise.resolve();
    this.generation = 0;
  }
  fallback(id, duration, reason) {
    return {
      version: 1,
      trackId: id,
      source: "fallback",
      geometry: terrainGeometry([]),
      envelope: [],
      hopSeconds: 0.5,
      durationSeconds: duration || 0,
      reason,
    };
  }
  async ensureDirectory() {
    await fs.mkdir(this.dir, { recursive: true });
    const root = await fs.realpath(this.store.dataDir),
      actual = await fs.realpath(this.dir),
      relative = path.relative(root, actual);
    if (
      !relative ||
      relative === ".." ||
      relative.startsWith(".." + path.sep) ||
      path.isAbsolute(relative)
    )
      throw Error("无效分析缓存目录");
  }
  async get(id) {
    const d = this.store.trackFile(id);
    if (!d) throw Object.assign(Error("歌曲不可用"), { status: 404 });
    const [file, root] = await Promise.all([
        fs.realpath(d.path),
        fs.realpath(d.allowedRoot),
      ]),
      rel = path.relative(root, file);
    if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel))
      throw Object.assign(Error("目录不可用"), { status: 403 });
    const stat = await fs.stat(file),
      key = createHash("sha256")
        .update(
          JSON.stringify([
            id,
            file,
            stat.size,
            stat.mtimeMs,
            d.cueStart,
            d.sacdTrack,
            d.duration,
            "terrain-v" + this.algorithm,
          ]),
        )
        .digest("hex");
    if (this.results.has(key)) return this.results.get(key);
    await this.ensureDirectory();
    try {
      const cacheStat = await fs.lstat(path.join(this.dir, key + ".json"));
      if (
        !cacheStat.isFile() ||
        cacheStat.isSymbolicLink() ||
        cacheStat.size > 256 * 1024
      )
        throw Error("cache");
      const p = JSON.parse(
        await fs.readFile(path.join(this.dir, key + ".json"), "utf8"),
      );
      if (
        p.version !== 1 ||
        p.trackId !== id ||
        !Array.isArray(p.geometry) ||
        p.geometry.length !== 96 ||
        !p.geometry.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) ||
        !Array.isArray(p.envelope) ||
        p.envelope.length > 4096 ||
        !p.envelope.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
      )
        throw Error("cache");
      if (
        p.source !== "audio-analysis" ||
        !(p.hopSeconds > 0 && p.durationSeconds > 0)
      )
        throw Error("cache");
      const value = {
        status: "ready",
        profile: {
          version: 1,
          trackId: id,
          source: "audio-analysis",
          geometry: p.geometry,
          envelope: p.envelope,
          hopSeconds: p.hopSeconds,
          durationSeconds: p.durationSeconds,
        },
      };
      this.remember(key, value);
      return value;
    } catch {}
    const fallback = this.fallback(id, d.duration, "analysis-pending");
    if (this.jobs.has(key)) return { status: "pending", profile: fallback };
    if (this.jobs.size >= 4)
      return {
        status: "fallback",
        profile: { ...fallback, reason: "analysis-busy" },
      };
    this.requestedId = id;
    if (this.active && this.active.id !== id) this.active.child.kill();
    const gen = this.generation;
    const job = this.tail
      .then(async () => {
        try {
          if (this.requestedId !== id) return;
          if (d.sacdTrack) throw Error("unsupported-container");
          const p = await this.analyze({ ...d, path: file }, id);
          if (gen !== this.generation) return;
          await writeJsonAtomic(path.join(this.dir, key + ".json"), p);
          this.remember(key, { status: "ready", profile: p });
          await this.prune();
        } catch {
          if (gen === this.generation && this.requestedId === id)
            this.remember(key, {
              status: "fallback",
              profile: this.fallback(
                id,
                d.duration,
                "decoder-unavailable-or-analysis-failed",
              ),
            });
        }
      })
      .finally(() => this.jobs.delete(key));
    this.jobs.set(key, job);
    this.tail = job.catch(() => {});
    return { status: "pending", profile: fallback };
  }
  remember(k, v) {
    this.results.set(k, v);
    if (this.results.size > 128)
      this.results.delete(this.results.keys().next().value);
  }
  analyze(d, id) {
    return new Promise((resolve, reject) => {
      if (!(d.duration > 0 && d.duration <= 86400))
        return reject(Error("duration"));
      const hop = Math.max(0.5, d.duration / 4096),
        window = Math.ceil(hop * 8000);
      const args = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-threads",
        "1",
        "-protocol_whitelist",
        "file,pipe",
        ...(d.cueStart !== undefined ? ["-ss", String(d.cueStart)] : []),
        "-i",
        d.path,
        "-t",
        String(d.duration),
        "-vn",
        "-sn",
        "-dn",
        "-ac",
        "1",
        "-ar",
        "8000",
        "-f",
        "s16le",
        "pipe:1",
      ];
      const child = spawn(this.executable, args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
      this.active = { id, child };
      let carry = Buffer.alloc(0),
        sum = 0,
        count = 0,
        total = 0;
      const rms = [];
      const timer = setTimeout(() => child.kill(), 90000);
      child.stdout.on("data", (chunk) => {
        const b = Buffer.concat([carry, chunk]);
        let i = 0;
        for (; i + 1 < b.length; i += 2) {
          const x = b.readInt16LE(i) / 32768;
          sum += x * x;
          count++;
          total++;
          if (count >= window) {
            rms.push(Math.sqrt(sum / count));
            sum = 0;
            count = 0;
          }
          if (total > 8000 * 86401) {
            child.kill();
            break;
          }
        }
        carry = b.subarray(i);
      });
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (this.active?.child === child) this.active = null;
        if (code || !total) return reject(Error("decode"));
        if (count) rms.push(Math.sqrt(sum / count));
        const max =
          [...rms].sort((a, b) => a - b)[Math.floor(rms.length * 0.95)] || 1;
        resolve({
          version: 1,
          trackId: id,
          source: "audio-analysis",
          geometry: terrainGeometry(rms),
          envelope: rms.map((v) => Math.min(1, v / max)),
          hopSeconds: window / 8000,
          durationSeconds: d.duration,
        });
      });
    });
  }
  async prune() {
    const entries = [];
    for (const n of await fs.readdir(this.dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(n)) continue;
      const stat = await fs.lstat(path.join(this.dir, n));
      if (stat.isFile() && !stat.isSymbolicLink())
        entries.push({ n, size: stat.size, time: stat.mtimeMs });
    }
    let size = entries.reduce((s, e) => s + e.size, 0);
    for (const e of entries.sort((a, b) => a.time - b.time)) {
      if (size <= 32 * 1024 * 1024) break;
      await fs.unlink(path.join(this.dir, e.n));
      size -= e.size;
    }
  }
  async clear() {
    this.generation++;
    this.active?.child.kill();
    this.results.clear();
    await this.ensureDirectory();
    for (const n of await fs.readdir(this.dir))
      if (/^[a-f0-9]{64}\.json$/.test(n)) {
        const p = path.join(this.dir, n),
          s = await fs.lstat(p);
        if (s.isFile() && !s.isSymbolicLink()) await fs.unlink(p);
      }
  }
}
