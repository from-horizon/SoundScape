import { spawn } from "node:child_process";
import { decoderPath } from "./audio-compat.mjs";
/** Header-only fallback for containers not supported by music-metadata, e.g. TTA. */
export function probeAudio(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      decoderPath,
      [
        "-hide_banner",
        "-nostdin",
        "-i",
        file,
        "-vn",
        "-t",
        "0",
        "-f",
        "ffmetadata",
        "pipe:1",
      ],
      { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "",
      log = "";
    const timer = setTimeout(() => child.kill(), 15000);
    child.stdout.on("data", (d) => {
      out = (out + d).slice(-65536);
    });
    child.stderr.on("data", (d) => {
      log = (log + d).slice(-65536);
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(Error("无法解析音频头"));
      const stream =
          /Audio:\s*([^,]+),\s*(\d+) Hz,\s*([^,]+),\s*([^\r\n]+)/.exec(log),
        time = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(log);
      if (!stream || !time) return reject(Error("缺少可播放音频参数"));
      const tags = {};
      for (const line of out.split(/\r?\n/)) {
        const m = /^([^;#=\[\]]+)=([^]*)$/.exec(line);
        if (m) tags[m[1].toLowerCase()] = m[2].replace(/\\([=;#\\])/g, "$1");
      }
      const hasAttachedPic = /Video:.*attached pic/i.test(log);
      resolve({
        common: {
          title: tags.title,
          album: tags.album,
          artist: tags.artist,
          albumartist: tags.album_artist,
          track: { no: parseInt(tags.track) || undefined },
          disk: { no: parseInt(tags.disc) || undefined },
        },
        format: {
          codec: stream[1],
          sampleRate: Number(stream[2]),
          numberOfChannels:
            stream[3] === "mono"
              ? 1
              : stream[3] === "stereo"
                ? 2
                : parseInt(stream[3]) || 2,
          bitsPerSample:
            Number(/\((\d+) bit\)/.exec(stream[4])?.[1]) ||
            Number(/(?:s|u|flt)(\d+)/.exec(stream[4])?.[1]) ||
            16,
          duration:
            Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]),
          lossless: true,
        },
        hasAttachedPic,
      });
    });
  });
}

/** Extract an embedded cover stream via ffmpeg when music-metadata cannot parse the container. */
export function extractEmbeddedCoverWithFfmpeg(file, maxBytes = 30 * 1024 * 1024) {
  return new Promise((resolve) => {
    const child = spawn(
      decoderPath,
      [
        "-hide_banner",
        "-nostdin",
        "-i",
        file,
        "-an",
        "-vframes",
        "1",
        "-c:v",
        "copy",
        "-f",
        "image2pipe",
        "pipe:1",
      ],
      { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
    );
    const chunks = [];
    let size = 0;
    let exceeded = false;
    const timer = setTimeout(() => {
      exceeded = true;
      child.kill();
    }, 15000);
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        exceeded = true;
        child.kill();
        return;
      }
      chunks.push(chunk);
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 || exceeded || size === 0) return resolve(null);
      resolve(Buffer.concat(chunks));
    });
  });
}
