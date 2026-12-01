import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseFile } from "music-metadata";
export const sacdPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../vendor/sacd/sacd_extract.exe",
);
const within = (root, file) => {
  const r = path.relative(root, file);
  return (
    r === "" ||
    (r !== ".." && !r.startsWith(".." + path.sep) && !path.isAbsolute(r))
  );
};
const seconds = (s) => {
  const a = s.split(":").map(Number);
  return a[0] * 60 + a[1] + a[2] / 75;
};
/** A killed extraction can leave a DSF header claiming audio that isn't on disk. */
export async function validateDSF(file) {
  const handle = await fs.open(file, "r");
  try {
    const stat = await handle.stat(), header = Buffer.alloc(92);
    const { bytesRead } = await handle.read(header, 0, 92, 0);
    if (bytesRead !== 92 || header.toString("ascii", 0, 4) !== "DSD " ||
        header.toString("ascii", 28, 32) !== "fmt " || header.toString("ascii", 80, 84) !== "data" ||
        header.readBigUInt64LE(84) <= 12n || 80n + header.readBigUInt64LE(84) > BigInt(stat.size))
      throw Error("SACD单曲缓存不完整，需要重新提取");
    return stat;
  } finally { await handle.close(); }
}
export function parseSACDInfo(text, fallback) {
  const parts = text
    .split(/Area Information \[\d+\]:/)
    .slice(1)
    .map((part) => {
      const channels = Number(
          /Speaker config:\s*(\d+) Channel/.exec(part)?.[1],
        ),
        tracks = [...part.matchAll(/Duration:\s*(\d+:\d+:\d+)/g)].map(
          (m, i) => ({
            number: i + 1,
            duration: seconds(m[1]),
            title: `曲目 ${String(i + 1).padStart(2, "0")}`,
          }),
        );
      return {
        channels,
        tracks,
        codec: /Lossless DST/.test(part) ? "SACD DST" : "SACD DSD",
      };
    });
  const area =
    parts.find((a) => a.channels === 2) ||
    parts.find((a) => a.tracks.length && a.channels > 0);
  if (!area || !area.tracks.length) throw Error("未找到可读取的SACD音频区");
  const clean = (s) => (s && !/empty .*title|unknown/i.test(s) ? s : undefined);
  return {
    ...area,
    title: clean(/Album Title:\s*(.+)/.exec(text)?.[1]?.trim()) || fallback,
    artist:
      clean(/Album Artist:\s*(.+)/.exec(text)?.[1]?.trim()) || "未知艺术家",
  };
}
export class SACDReader {
  constructor(
    dataDir,
    { executable = sacdPath, maxBytes = 4 * 1024 ** 3 } = {},
  ) {
    this.directory = path.join(dataDir, "sacd-cache-v1");
    this.executable = executable;
    this.maxBytes = maxBytes;
    this.jobs = new Map();
    this.infos = new Map();
    this.status = new Map();
    this.tail = Promise.resolve();
  }
  async identity(file) {
    const stat = await fs.stat(file);
    if (!stat.isFile()) throw Error("SACD镜像不存在");
    return createHash("sha256")
      .update(JSON.stringify([file, stat.size, stat.mtimeMs]))
      .digest("hex");
  }
  async inspect(file) {
    const key = await this.identity(file);
    if (this.infos.has(key)) return this.infos.get(key);
    const pending = (async () => {
      await fs.mkdir(this.directory, { recursive: true });
      const infoFile = path.join(this.directory, key + ".json");
      try {
        const cached = JSON.parse(await fs.readFile(infoFile, "utf8"));
        if (cached.tracks?.length && cached.tracks.every(t => Number.isFinite(t.duration) && t.duration > 0) && cached.channels > 0) return cached;
      } catch {}
      const text = await this.run(
          ["-P", "-i", file],
          this.directory,
          undefined,
          30000,
        ),
        info = parseSACDInfo(text, path.basename(path.dirname(file)));
      await fs.writeFile(infoFile, JSON.stringify(info));
      return info;
    })();
    this.infos.set(key, pending);
    try {
      return await pending;
    } catch (e) {
      this.infos.delete(key);
      throw e;
    }
  }
  run(args, cwd, job, timeout = 300000) {
    return new Promise((resolve, reject) => {
      const p = spawn(this.executable, args, {
        cwd,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let log = "",
        timed = false;
      const timer = setTimeout(() => {
        timed = true;
        p.kill();
      }, timeout);
      const read = (d) => {
        const value = d.toString("utf8");
        log = (log + value).slice(-2 * 1024 * 1024);
        const m = [...value.matchAll(/Completed:\s*(\d+)%/g)].at(-1);
        if (job && m) job.percent = Number(m[1]);
      };
      p.stdout.on("data", read);
      p.stderr.on("data", read);
      p.on("error", (e) => {
        clearTimeout(timer);
        reject(Error("SACD读取工具不可用：" + e.message));
      });
      p.on("close", (code) => {
        clearTimeout(timer);
        if (code !== 0 || timed)
          reject(
            Error(timed ? "SACD准备超时" : /Not a ScarletBook|Can't read Master TOC/i.test(log) ? "此ISO不是可读取的SACD音频镜像（DVD视频等ISO不能按SACD播放）" : "SACD读取失败，请检查镜像是否完整"),
          );
        else resolve(log);
      });
    });
  }
  async prepare(descriptor) {
    const [file, root] = await Promise.all([
      fs.realpath(descriptor.path),
      fs.realpath(descriptor.allowedRoot),
    ]);
    if (!within(root, file))
      throw Object.assign(Error("镜像已移出音乐目录"), { status: 403 });
    const info = await this.inspect(file),
      number = Number(descriptor.sacdTrack);
    if (
      !Number.isInteger(number) ||
      !info.tracks.some((t) => t.number === number)
    )
      throw Error("SACD曲目不存在");
    const id = await this.identity(file),
      key = id + "-" + number,
      dir = path.join(this.directory, key),
      marker = path.join(dir, "ready.json");
    try {
      const saved = JSON.parse(await fs.readFile(marker, "utf8")),
        actual = await fs.realpath(path.resolve(dir, saved.file));
      if (!within(await fs.realpath(dir), actual)) throw Error("无效缓存路径");
      await validateDSF(actual);
      const m = await parseFile(actual, { skipCovers: true });
      return { path: actual, allowedRoot: dir, ...m.format, duration: m.format.duration || info.tracks.find(t => t.number === number).duration };
    } catch {}
    if (this.jobs.has(key)) return this.jobs.get(key);
    if (this.jobs.size >= 8)
      throw Object.assign(Error("正在准备其他SACD曲目，请稍后重试"), {
        status: 503,
      });
    const state = { running: true, phase: "queued", percent: 0, track: number };
    this.status.set(descriptor.trackId || key, state);
    const job = this.tail.then(async () => {
      state.phase = "extracting";
      const temp = path.join(
        this.directory,
        key + "." + randomUUID() + ".partial",
      );
      await fs.mkdir(temp, { recursive: true });
      try {
        await this.run(
          [
            info.channels === 2 ? "-2" : "-m",
            "-s",
            "-c",
            "-t",
            String(number),
            "-y",
            temp,
            "-i",
            file,
          ],
          temp,
          state,
        );
        const outputs = [];
        async function walk(folder) {
          for (const e of await fs.readdir(folder, { withFileTypes: true })) {
            const f = path.join(folder, e.name);
            if (e.isSymbolicLink()) throw Error("不安全的SACD输出");
            if (e.isDirectory()) await walk(f);
            else if (e.isFile() && /\.dsf$/i.test(e.name)) outputs.push(f);
          }
        }
        await walk(temp);
        if (outputs.length !== 1) throw Error("SACD单曲提取结果异常");
        const source = outputs[0],
          stat = await validateDSF(source);
        if (stat.size < 92 || stat.size > this.maxBytes)
          throw Error("SACD单曲缓存超出上限");
        await this.prune(stat.size, dir);
        await fs.mkdir(dir, { recursive: true });
        const target = path.join(dir, "audio.dsf");
        await fs.rename(source, target);
        const m = await parseFile(target, { skipCovers: true });
        await fs.writeFile(marker, JSON.stringify({ file: "audio.dsf" }));
        state.phase = "ready";
        state.percent = 100;
        return { path: target, allowedRoot: dir, ...m.format, duration: m.format.duration || info.tracks.find(t => t.number === number).duration };
      } catch (e) {
        state.phase = "error";
        state.error = e.message;
        throw e;
      } finally {
        state.running = false;
        const resolved = path.resolve(temp);
        if (
          within(path.resolve(this.directory), resolved) &&
          path.basename(resolved).endsWith(".partial")
        )
          await fs
            .rm(resolved, { recursive: true, force: true })
            .catch(() => {});
      }
    });
    this.tail = job.catch(() => {});
    this.jobs.set(key, job);
    void job.finally(() => this.jobs.delete(key)).catch(() => {});
    return job;
  }
  async prune(incoming, keep) {
    const entries = [];
    for (const e of await fs.readdir(this.directory, { withFileTypes: true })) {
      if (!e.isDirectory() || !/^([a-f0-9]{64})-\d+$/.test(e.name)) continue;
      const dir = path.join(this.directory, e.name);
      try {
        const stat = await fs.stat(path.join(dir, "audio.dsf"));
        entries.push({ dir, size: stat.size, time: stat.mtimeMs });
      } catch {}
    }
    let total = incoming + entries.reduce((s, e) => s + e.size, 0);
    for (const e of entries.sort((a, b) => a.time - b.time)) {
      if (total <= this.maxBytes) break;
      if (e.dir === keep) continue;
      const actual = await fs.realpath(e.dir);
      if (!within(await fs.realpath(this.directory), actual))
        throw Error("不安全的SACD缓存");
      try {
        await fs.rm(actual, { recursive: true });
        total -= e.size;
      } catch {}
    }
    if (total > this.maxBytes) throw Error("SACD缓存空间不足");
  }
}
