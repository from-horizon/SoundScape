import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {MusicLibraryStore} from './music-library.mjs';
import {SACDReader,validateDSF} from './sacd.mjs';

test('broken tag parsing falls back to decoder and stale zero duration retries on rescan',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'soundscape-tags-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const music=path.join(root,'music');await fs.mkdir(music);
 const original=await fs.readFile(new URL('../work/ui-v1/audio/First Light.wav',import.meta.url));
 const file=path.join(music,'曲目.wav');await fs.writeFile(file,original);
 let calls=0;
 const store=await new MusicLibraryStore({dataDir:path.join(root,'data'),defaultRoots:[music],metadataParser:async()=>{calls++;throw Error('Illegal remaining size: -1');}}).init();
 await store.scan();
 let track=store.index.albums[0].tracks[0];
 assert.ok(track.duration>0);assert.ok(track.sampleRate>0);assert.equal(track._common.metadataError,undefined);
 track.duration=0;track._common.metadataError='old parser failure';
 await store.scan();assert.equal(calls,2);track=store.index.albums[0].tracks[0];
 assert.ok(track.duration>0);assert.equal(track._common.metadataError,undefined);
 assert.deepEqual(await fs.readFile(file),original);
});

function dsf(){
 const b=Buffer.alloc(92+8192);b.write('DSD ');b.writeBigUInt64LE(28n,4);b.writeBigUInt64LE(BigInt(b.length),12);
 b.write('fmt ',28);b.writeBigUInt64LE(52n,32);b.writeUInt32LE(1,40);b.writeUInt32LE(2,48);b.writeUInt32LE(2,52);b.writeUInt32LE(2822400,56);b.writeUInt32LE(1,60);b.writeBigUInt64LE(32768n,64);b.writeUInt32LE(4096,72);
 b.write('data',80);b.writeBigUInt64LE(8204n,84);return b;
}
test('truncated SACD cache is regenerated rather than served as a complete track',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'soundscape-sacd-repair-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const iso=path.join(root,'disc.iso');await fs.writeFile(iso,'test source');
 const reader=new SACDReader(root);reader.inspect=async()=>({channels:2,tracks:[{number:1,duration:1}]});
 const key=await reader.identity(iso),dir=path.join(reader.directory,key+'-1');await fs.mkdir(dir,{recursive:true});
 const audio=path.join(dir,'audio.dsf');await fs.writeFile(audio,dsf().subarray(0,100));await fs.writeFile(path.join(dir,'ready.json'),JSON.stringify({file:'audio.dsf'}));
 await assert.rejects(validateDSF(audio),/不完整/);
 let extracts=0;reader.run=async(args,cwd)=>{extracts++;await fs.writeFile(path.join(cwd,'track.dsf'),dsf());return '';};
 const descriptor={path:iso,allowedRoot:root,sacdTrack:1};
 const result=await reader.prepare(descriptor);assert.ok(result.duration>0);assert.equal(extracts,1);await validateDSF(result.path);
 await reader.prepare(descriptor);assert.equal(extracts,1);assert.equal(await fs.readFile(iso,'utf8'),'test source');
});
