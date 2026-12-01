import { terrainGeometry } from "./soundscape-terrain.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { migratePreferences } from "../src/soundscape/service.ts";
import { geometry, envelopeAt } from "../src/soundscape/terrain-types.ts";
import fs from "node:fs/promises";
test("preference migration is idempotent and preserves original audio settings and data key", () => {
  const values = new Map([
      [
        "rhine-music-preferences",
        JSON.stringify({
          theme: "night",
          volume: 0.25,
          songFade: false,
          custom: "retained",
        }),
      ],
    ]),
    s = {
      getItem: (k) => values.get(k) || null,
      setItem: (k, v) => values.set(k, v),
    };
  const old = s.getItem("rhine-music-preferences");
  const p = migratePreferences(s);
  assert.equal(p.theme, "dark");
  assert.equal(p.volume, 0.25);
  assert.equal(p.songFade, false);
  assert.equal(s.getItem("rhine-music-preferences"), old);
  s.setItem(
    "soundscape-preferences-v1",
    JSON.stringify({ ...p, theme: "light" }),
  );
  assert.equal(migratePreferences(s).theme, "light");
});
test("frontend geometry and envelope interpolation remain deterministic and bounded", () => {
  const p = {
    version: 1,
    trackId: "track-test",
    source: "audio-analysis",
    geometry: geometry([0.2, 0.8, 0.3]),
    envelope: [0, 0.5, 1],
    hopSeconds: 0.5,
    durationSeconds: 1,
  };
  assert.deepEqual(p.geometry, geometry([0.2, 0.8, 0.3]));
  assert.equal(envelopeAt(p, -2), 0);
  assert.equal(envelopeAt(p, 0.25), 0.25);
  assert.equal(envelopeAt(p, 100), 1);
});
test("production assets have no legacy render dependencies", async () => {
  const files = await fs.readdir("dist", { recursive: true });
  assert.ok(!files.some((n) => /\.(glb|gltf|mp4)$/.test(n)));
  const js = files.filter(
    (n) => String(n).endsWith(".js") && String(n).startsWith("assets"),
  );
  assert.ok(js.length <= 3);
  for (const f of js) {
    const text = await fs.readFile("dist/" + f, "utf8");
    assert.ok(
      !/WebGLRenderer|PrerenderMotion|GLTFLoader|new WebGL/.test(text),
      f,
    );
  }
});

test("server and frontend use identical terrain geometry", () => {
  for (const values of [[], [0.1, 0.8, 0.2, 0.3], [NaN, 0, Infinity]])
    assert.deepEqual(geometry(values), terrainGeometry(values));
});

test('album categories use scanned first-level folders and scope merged releases', async () => {
  const { albumNoteGroups } = await import('../src/soundscape/staff-navigation.ts')
  const root = 'E:/music/无损'
  const tracks = [
    { id: 'a', sourceRoot: root, relativePath: '纯音/深层/专辑/a.flac' },
    { id: 'b', sourceRoot: root, relativePath: '新建/b.flac' },
    { id: 'c', sourceRoot: root, relativePath: 'c.flac' },
  ]
  const groups = albumNoteGroups({
    roots: [{ path: root, folders: ['纯音', '新建', '空目录'] }],
    genres: [], albums: [{ id: 'merged', rawGenres: [], tracks }],
  })
  assert.deepEqual(new Set(groups.map(group => group.name)), new Set(['纯音', '新建', '空目录']))
  assert.deepEqual([...groups.find(group => group.name === '纯音').albums][0].tracks, [tracks[0]])
  assert.deepEqual([...groups.find(group => group.name === '新建').albums][0].tracks, [tracks[1]])
})
