import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { terrainGeometry, TerrainStore } from "./soundscape-terrain.mjs";
import { PlaylistStore } from "./playlists.mjs";
import { MusicLibraryStore } from "./music-library.mjs";
import { createMusicServer } from "./music-server.mjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "soundscape-test-")),
    music = path.join(dir, "music"),
    dataDir = path.join(dir, "data");
  await fs.mkdir(music);
  await fs.mkdir(dataDir);
  t.after(() =>
    fs.rm(dir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    }),
  );
  const rate = 8000,
    bytes = rate * 4 * 2,
    b = Buffer.alloc(44 + bytes);
  b.write("RIFF");
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(bytes, 40);
  for (let i = 0; i < rate * 4; i++)
    b.writeInt16LE(
      Math.round(Math.sin(i * 0.3) * (i < rate * 2 ? 2000 : 12000)),
      44 + i * 2,
    );
  const file = path.join(music, "test.wav");
  await fs.writeFile(file, b);
  const store = await new MusicLibraryStore({
    dataDir,
    defaultRoots: [music],
  }).init();
  await store.scan();
  const track = store.snapshot().albums[0].tracks[0];
  return { dir, music, dataDir, file, store, track, b };
}
async function ready(terrain, id) {
  for (let i = 0; i < 100; i++) {
    const r = await terrain.get(id);
    if (r.status !== "pending") return r;
    await sleep(30);
  }
  throw Error("analysis timeout");
}
test("deterministic broad geometry and invalid inputs remain bounded", () => {
  const a = [0.1, 0.3, 0.9, 0.4, 0.2, 0.8];
  assert.deepEqual(terrainGeometry(a), terrainGeometry(a));
  assert.notDeepEqual(terrainGeometry(a), terrainGeometry([...a].reverse()));
  for (const input of [[], [NaN, Infinity, -1], [0], [0, 0, 0]])
    assert.ok(
      terrainGeometry(input).every(
        (v) => Number.isFinite(v) && v >= 0 && v <= 1,
      ),
    );
});
test("actual streaming analysis, cache hit, corruption recovery, CUE identity and invalidation", async (t) => {
  const f = await fixture(t),
    terrain = new TerrainStore(f.store);
  const a = await ready(terrain, f.track.id);
  assert.equal(a.status, "ready");
  assert.equal(a.profile.source, "audio-analysis");
  assert.ok(a.profile.envelope.length <= 4096);
  assert.ok(a.profile.envelope.at(-1) > a.profile.envelope[0]);
  const files = await fs.readdir(terrain.dir);
  assert.equal(files.length, 1);
  const fresh = new TerrainStore(f.store);
  fresh.analyze = () => {
    throw Error("must hit cache");
  };
  assert.deepEqual((await ready(fresh, f.track.id)).profile, a.profile);
  await fs.writeFile(path.join(terrain.dir, files[0]), "broken");
  assert.equal(
    (await ready(new TerrainStore(f.store), f.track.id)).status,
    "ready",
  );
  const descriptor = f.store.trackFile(f.track.id);
  const virtual = {
    ...f.store,
    trackFile: (id) => ({
      ...descriptor,
      cueStart: id === "track-a" ? 0 : 2,
      duration: 2,
    }),
  };
  const cue = new TerrainStore(virtual);
  const first = await ready(cue, "track-a"),
    second = await ready(cue, "track-b");
  assert.equal(first.profile.durationSeconds, 2);
  assert.equal(second.profile.durationSeconds, 2);
  assert.notEqual(first.profile.trackId, second.profile.trackId);
  assert.notDeepEqual(first.profile.envelope, second.profile.envelope);
  await fs.utimes(f.file, new Date(), new Date(Date.now() + 1000));
  await ready(new TerrainStore(f.store), f.track.id);
  assert.ok((await fs.readdir(terrain.dir)).length >= 4);
  const count = (await fs.readdir(terrain.dir)).length;
  await ready(
    new TerrainStore(f.store, { algorithm: "next-test-version" }),
    f.track.id,
  );
  assert.equal((await fs.readdir(terrain.dir)).length, count + 1);
  assert.deepEqual(await fs.readFile(f.file), f.b);
});
test("missing decoder fallback is stable, deduplicated and clear only removes owned features", async (t) => {
  const f = await fixture(t),
    terrain = new TerrainStore(f.store, {
      executable: path.join(f.dir, "missing.exe"),
    });
  await Promise.all([terrain.get(f.track.id), terrain.get(f.track.id)]);
  assert.ok(terrain.jobs.size <= 1);
  const a = await ready(terrain, f.track.id);
  assert.equal(a.status, "fallback");
  assert.deepEqual(a, await terrain.get(f.track.id));
  await fs.writeFile(path.join(f.dataDir, "playlists.json"), "retained");
  await terrain.clear();
  assert.equal(
    await fs.readFile(path.join(f.dataDir, "playlists.json"), "utf8"),
    "retained",
  );
  assert.deepEqual(await fs.readFile(f.file), f.b);
});
test("terrain API preserves origin/path guards and does not expose paths", async (t) => {
  const f = await fixture(t);
  const { server } = await createMusicServer({
    store: f.store,
    autoScan: false,
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((r) => server.close(r));
  });
  const base = `http://127.0.0.1:${server.address().port}`,
    url = base + "/api/soundscape/terrain/" + f.track.id;
  assert.equal(
    (await fetch(base + "/api/soundscape/terrain/track-missing")).status,
    404,
  );
  assert.equal(
    (await fetch(url, { headers: { Origin: "https://evil.example" } })).status,
    403,
  );
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.ok(!(await response.text()).includes(f.music));
  assert.equal(
    (
      await fetch(
        base + "/api/soundscape/terrain/" + encodeURIComponent(f.file),
      )
    ).status,
    400,
  );
});
test("old playlists roundtrip without rewriting defaults; appearance saves without changing refs/order", async (t) => {
  const f = await fixture(t),
    p = await new PlaylistStore({ dataDir: f.dataDir }).init(),
    item = await p.create("Old");
  await p.addTracks(item.id, [f.track.id], f.store);
  const raw = await fs.readFile(p.file, "utf8");
  const reopened = await new PlaylistStore({ dataDir: f.dataDir }).init();
  const listed = await reopened.list(f.store);
  assert.equal(listed[0].appearance.version, 1);
  assert.equal(await fs.readFile(p.file, "utf8"), raw);
  const refs = structuredClone(reopened.value.playlists[0].tracks);
  await reopened.appearance(item.id, {
    version: 1,
    labelText: "Evening",
    catalogNumber: "SC-008",
    accentColor: "#8066F2",
  });
  await reopened.rename(item.id, "New");
  assert.deepEqual(reopened.value.playlists[0].tracks, refs);
  assert.equal(
    (await new PlaylistStore({ dataDir: f.dataDir }).init()).value.playlists[0]
      .appearance.labelText,
    "Evening",
  );
  await assert.rejects(
    reopened.appearance(item.id, {
      version: 1,
      accentColor: "url(file:///secret)",
    }),
  );
  await assert.rejects(
    reopened.appearance(item.id, {
      version: 1,
      artworkRef: "C:/private/photo.png",
    }),
  );
});

test('metadata check API reads local LRC without touching music and blocks cross-origin',async t=>{
 const f=await fixture(t),{server}=await createMusicServer({store:f.store,autoScan:false});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
 const base='http://127.0.0.1:'+server.address().port,url=base+'/api/metadata-check/'+f.track.id;
 const file=path.join(f.music,path.parse(f.file).name+'.lrc');
 await fs.writeFile(file,'[00:01.00]纯音乐，请欣赏');
 const before=await fs.readdir(f.music);
 assert.equal((await(await fetch(url)).json()).status,'instrumental');
 await fs.writeFile(file,'[00:01.00]Actual lyric');
 assert.equal((await(await fetch(url)).json()).status,'present');
 await fs.writeFile(file,'[ar:Artist]');
 assert.equal((await(await fetch(url)).json()).status,'missing');
 for (const text of ['', '暂无歌词', '[00:01.00]No lyrics available']) {
  await fs.writeFile(file,text);
  assert.equal((await(await fetch(url)).json()).status,'missing');
 }
 await fs.rm(file);
 assert.equal((await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'instrumental'})})).status,200);
 assert.equal(await fs.readFile(file,'utf8'),'纯音乐 请欣赏');
 assert.equal((await(await fetch(url)).json()).status,'instrumental');
 assert.equal((await fetch(url,{headers:{Origin:'https://example.com'}})).status,403);
 assert.deepEqual(await fs.readdir(f.music),before);
});

