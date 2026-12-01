import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PCMStream, pcmInfo } from "./pcm-stream.mjs";
import { parseSACDInfo } from "./sacd.mjs";
import { probeAudio } from "./audio-probe.mjs";
import { decoderPath } from "./audio-compat.mjs";
import { parseRange } from "./music-server.mjs";
import { MusicLibraryStore } from "./music-library.mjs";

test("DSD128 and long SACD select seekable PCM rates without oversized RIFF", () => {
  const base = {
    path: "canon.dsf",
    sampleRate: 5644800,
    duration: 339.48538531,
    numberOfChannels: 2,
  };
  assert.equal(pcmInfo(base).rate, 352800);
  const long = pcmInfo({ ...base, duration: 1671.84, sampleRate: 2822400 });
  assert.equal(long.rate, 176400);
  assert.ok(long.total < 0xffffffff);
  assert.equal(long.header.readUInt32LE(40), long.total - 44);
  assert.equal(
    pcmInfo({ ...base, path: "long.ape", sampleRate: 44100, duration: 4751 })
      .rate,
    44100,
  );
  assert.throws(() => pcmInfo({ ...base, duration: Infinity }));
});

test("SACD TOC prefers stereo, converts 75fps, and rejects non-audio ISO", () => {
  const info = parseSACDInfo(
    "Area Information [0]:\nSpeaker config: 6 Channels\nDuration: 03:04:00\nArea Information [1]:\nSpeaker config: 2 Channels\nLossless DST\nDuration: 27:51:63\nDuration: 03:31:44",
    "梁祝",
  );
  assert.equal(info.channels, 2);
  assert.equal(info.codec, "SACD DST");
  assert.equal(info.title, "梁祝");
  assert.equal(info.tracks.length, 2);
  assert.equal(info.tracks[0].duration, 1671.84);
  assert.throws(() => parseSACDInfo("not an SACD", "bad"));
});

test("SACD virtual tracks retain independent IDs and portable references after rescan", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rhine-sacd-index-"));
  t.after(() =>
    fs.rm(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    }),
  );
  const music = path.join(root, "music");
  await fs.mkdir(music);
  await fs.writeFile(path.join(music, "Disc.iso"), "mock read-only TOC input");
  const store = await new MusicLibraryStore({
    dataDir: path.join(root, "data"),
    defaultRoots: [music],
  }).init();
  store.sacd.inspect = async () => ({
    title: "Album",
    artist: "Artist",
    channels: 2,
    codec: "SACD DSD",
    tracks: [1, 2, 3, 4, 5].map((number) => ({
      number,
      title: "曲目 " + number,
      duration: 100 + number,
    })),
  });
  await store.scan();
  const a = store.snapshot().albums[0].tracks;
  assert.equal(a.length, 5);
  assert.equal(new Set(a.map((x) => x.id)).size, 5);
  assert.equal(new Set(a.map((x) => x.relativePath)).size, 5);
  assert.ok(a.every((x) => !("_path" in x) && !("_sacdTrack" in x)));
  for (const x of a)
    assert.equal(store.trackPath(x.id).sacdTrack, x.trackNumber);
  const refs = a.map((x) => store.trackRecord(x.id));
  assert.deepEqual(
    store.resolveTrackReferences(refs).map((x) => x.track.id),
    a.map((x) => x.id),
  );
  await store.scan();
  assert.deepEqual(
    store.snapshot().albums[0].tracks.map((x) => x.id),
    a.map((x) => x.id),
  );
});

test("TTA header fallback and virtual WAV ranges preserve PCM across chunk boundaries", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rhine-pcm-range-"));
  t.after(() =>
    fs.rm(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    }),
  );
  const file = path.join(root, "tone.tta"),
    run = promisify(execFile);
  await run(
    decoderPath,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=997:sample_rate=44100:duration=7",
      "-ac",
      "2",
      "-c:a",
      "tta",
      "-metadata",
      "title=Range fixture",
      file,
    ],
    { windowsHide: true },
  );
  const metadata = await probeAudio(file);
  assert.equal(metadata.common.title, "Range fixture");
  assert.equal(metadata.format.sampleRate, 44100);
  assert.equal(metadata.format.duration, 7);
  const descriptor = { path: file, allowedRoot: root, ...metadata.format },
    pcm = new PCMStream(),
    info = await pcm.describe(descriptor);
  const reference = (
    await run(
      decoderPath,
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        file,
        "-c:a",
        "pcm_s32le",
        "-f",
        "s32le",
        "pipe:1",
      ],
      { encoding: "buffer", maxBuffer: 8 * 1024 * 1024, windowsHide: true },
    )
  ).stdout;
  const chunks = [];
  for (let i = 0; i < Math.ceil(reference.length / (1024 * 1024)); i++)
    chunks.push(await pcm.chunk(info, i));
  assert.deepEqual(Buffer.concat(chunks), reference);
  const full = Buffer.concat([info.header, reference]),
    server = http.createServer((req, res) => {
      pcm.serve(req, res, descriptor, parseRange).catch((e) => {
        res.writeHead(500);
        res.end(e.message);
      });
    });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((r) => server.close(r));
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  for (const [start, end] of [
    [0, 50],
    [20, 100],
    [1048500, 1048700],
    [full.length - 31, full.length - 1],
  ]) {
    const response = await fetch(url, {
      headers: { Range: `bytes=${start}-${end}` },
    });
    assert.equal(response.status, 206);
    assert.deepEqual(
      Buffer.from(await response.arrayBuffer()),
      full.subarray(start, end + 1),
    );
  }
  const head = await fetch(url, { method: "HEAD" });
  assert.equal(Number(head.headers.get("content-length")), full.length);
  const bad = await fetch(url, { headers: { Range: `bytes=${full.length}-` } });
  assert.equal(bad.status, 416);
  await assert.rejects(
    pcm.describe({ ...descriptor, allowedRoot: path.join(root, "missing") }),
  );
  const outside = await fs.mkdtemp(
    path.join(os.tmpdir(), "rhine-pcm-outside-"),
  );
  t.after(() => fs.rm(outside, { recursive: true, force: true }));
  await assert.rejects(
    pcm.describe({ ...descriptor, allowedRoot: outside }),
    (e) => e.status === 403,
  );
});
