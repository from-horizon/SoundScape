import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import{MusicSidecar}from'./music-sidecar.mjs';import{QQMetadata,trackKey,readLyrics}from'./qq-metadata.mjs';
const mid='0039MnYb0qxYhV',albumMid='000MkMni19ClKG';
async function fixture(t){const base=await fs.mkdtemp(path.join(os.tmpdir(),'rhine-sidecar-'));t.after(()=>fs.rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:100}));const music=path.join(base,'music');await fs.mkdir(music);const audio=path.join(music,'01.test.flac');await fs.writeFile(audio,'fixture-not-audio');const track={id:'track-123abc',title:'Fixture',artist:'Artist',albumTitle:'Album',duration:180};const store={trackPath:()=>({path:audio,root:music})};return{base,music,audio,track,sidecar:new MusicSidecar(store)}}
function provider(directory,sidecar){let requests=0;const qq=new QQMetadata(directory,{sidecar,interval:0,fetcher:async url=>{requests++;if(String(url).includes('lyric'))return Response.json({code:0,lyric:'[00:01]Controlled original',trans:Buffer.from('[00:01]测试译文').toString('base64')});return new Response(Buffer.from([255,216,255,217]),{headers:{'content-type':'image/jpeg'}})}});return{qq,count:()=>requests}}
function issue(qq,track){qq.issued.set(track.id,{key:trackKey(track),songs:new Map([[mid,{mid,title:track.title,artists:['Artist'],album:'Album',albumMid,source:'https://y.qq.com/n/ryqq/songDetail/'+mid}]])})}
test('album cover is written beside the audio and never replaces a valid one',async t=>{
 const f=await fixture(t);
 const jpeg=Buffer.from([255,216,255,224,0,16,74,70,73,70,0,1,2,3]);
 const first=await f.sidecar.writeAlbumCover(f.track,jpeg);
 assert.equal(first.written,true);
 assert.ok((await fs.readFile(path.join(f.music,'cover.jpg'))).equals(jpeg));
 const second=await f.sidecar.writeAlbumCover(f.track,Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0,0,0,0,0]));
 assert.equal(second.written,false);
 assert.equal(await fs.readFile(path.join(f.music,'cover.jpg')).then(b=>b.length),jpeg.length);
});
test('lyrics-only selection writes ordinary files beside the audio and never requests a cover',async t=>{
 const f=await fixture(t),p=provider(path.join(f.base,'data'),f.sidecar);issue(p.qq,f.track);const result=await p.qq.select(f.track,mid,{fields:'lyrics'});
 assert.equal(p.count(),1);assert.equal(result.cover,false);assert.match(await fs.readFile(path.join(f.music,'01.test.lrc'),'utf8'),/Controlled/);
 assert.deepEqual((await fs.readdir(f.music)).sort(),['01.test.flac','01.test.lrc','01.test.zh.lrc']);
});
test('cover-only selection never changes existing lyrics, translation or original folder cover',async t=>{
 const f=await fixture(t),p=provider(path.join(f.base,'data'),f.sidecar);issue(p.qq,f.track);
 await fs.writeFile(path.join(f.music,'01.test.lrc'),'MY LYRICS');await fs.writeFile(path.join(f.music,'01.test.zh.lrc'),'MY TRANSLATION');await fs.writeFile(path.join(f.music,'cover.jpg'),'MY ALBUM COVER');
 await p.qq.select(f.track,mid,{fields:'cover'});assert.equal(p.count(),1);
 assert.equal(await fs.readFile(path.join(f.music,'01.test.lrc'),'utf8'),'MY LYRICS');assert.equal(await fs.readFile(path.join(f.music,'01.test.zh.lrc'),'utf8'),'MY TRANSLATION');assert.equal(await fs.readFile(path.join(f.music,'cover.jpg'),'utf8'),'MY ALBUM COVER');
 assert.ok((await fs.readFile(path.join(f.music,'01.test.cover.jpg'))).length);
});
test('explicit both fields remain portable after moving music without any cache directory or network',async t=>{
 const f=await fixture(t),p=provider(path.join(f.base,'data'),f.sidecar);issue(p.qq,f.track);await p.qq.select(f.track,mid,{fields:'both'});assert.equal(p.count(),2);
 const next=path.join(f.base,'moved');await fs.rename(f.music,next);const track={...f.track,id:'track-abcdef'},qq=new QQMetadata(path.join(f.base,'fresh-data'),{sidecar:new MusicSidecar({trackPath:()=>({path:path.join(next,path.basename(f.audio)),root:next})}),fetcher:()=>{throw Error('No network')}});
 const value=await qq.cached(track);assert.match(value.lyrics,/Controlled/);assert.match(value.translation,/测试译文/);assert.equal(value.cover,true);assert.equal((await fs.readdir(next)).some(n=>n.startsWith('.')||n.endsWith('.json')),false);
});
test('repeated selection preserves every file and reuses network cache',async t=>{
 const f=await fixture(t),p=provider(path.join(f.base,'data'),f.sidecar);issue(p.qq,f.track);await p.qq.select(f.track,mid,{fields:'both'});const loc=await f.sidecar.paths(f.track),before=await fs.readFile(loc.cover),mtime=(await fs.stat(loc.lyrics)).mtimeMs;
 await p.qq.select(f.track,mid,{fields:'both'});assert.equal(p.count(),2);assert.deepEqual(await fs.readFile(loc.cover),before);assert.equal((await fs.stat(loc.lyrics)).mtimeMs,mtime);
});
test('an unwritable music directory reports failure instead of silently creating another music cache',async t=>{
 const f=await fixture(t),p=provider(path.join(f.base,'data'),{read:async()=>null,write:async()=>{throw Error('Music directory is read-only')}});issue(p.qq,f.track);await assert.rejects(p.qq.select(f.track,mid),/read-only/);await assert.rejects(fs.access(path.join(f.base,'data')));
});
test('different lyric versions cannot replace existing local lyrics or mix in new translation',async t=>{
 const f=await fixture(t);await fs.writeFile(path.join(f.music,'01.test.lrc'),'ORIGINAL');await fs.writeFile(path.join(f.music,'01.test.zh.lrc'),'TRANSLATION');
 await f.sidecar.write(f.track,{mid,trackKey:trackKey(f.track),lyrics:'OTHER VERSION',translation:'OTHER TRANSLATION',candidate:{album:'Other'}});
 assert.equal(await fs.readFile(path.join(f.music,'01.test.lrc'),'utf8'),'ORIGINAL');assert.equal(await fs.readFile(path.join(f.music,'01.test.zh.lrc'),'utf8'),'TRANSLATION');
});
test('case variants of an existing local file are protected and CUE segments have separate flat names',async t=>{
 const f=await fixture(t);await fs.writeFile(path.join(f.music,'01.TEST.LRC'),'KEEP');await f.sidecar.write(f.track,{mid,trackKey:trackKey(f.track),lyrics:'NEW'});assert.equal(await fs.readFile(path.join(f.music,'01.TEST.LRC'),'utf8'),'KEEP');
 const side=new MusicSidecar({trackPath:()=>({path:f.audio,root:f.music,cueNumber:2})});await side.write(f.track,{mid,trackKey:trackKey(f.track),lyrics:'SEGMENT'});assert.equal(await fs.readFile(path.join(f.music,'01.test.02.lrc'),'utf8'),'SEGMENT');
});
test('provenance JSON is stored only in application data, never beside music',async t=>{
 const f=await fixture(t),dataDir=path.join(f.base,'appdata'),side=new MusicSidecar({dataDir,trackPath:()=>({path:f.audio,root:f.music})});await side.write(f.track,{mid,trackKey:trackKey(f.track),lyrics:'TEXT'});
 assert.equal((await fs.readdir(f.music)).some(n=>n.endsWith('.json')||n.startsWith('.')),false);assert.equal((await fs.readdir(path.join(dataDir,'file-metadata-v1'))).length,1);
});
test('lyrics response without translation and invalid numeric entities remain safe',()=>{assert.equal(readLyrics({code:0,lyric:'[00:01]Hello &#99999999;'}),'[00:01]Hello ');assert.throws(()=>readLyrics({code:0,lyric:'[00:01]Hello'},'trans'),/暂无歌词/);});
test('a user-supplied lyric file never inherits another cached version translation',async t=>{
 const {LegacyMusicSidecar}=await import('./legacy-music-sidecar.mjs');const f=await fixture(t),legacy=new LegacyMusicSidecar({trackPath:()=>({path:f.audio,root:f.music})});
 await legacy.write(f.track,{mid,trackKey:trackKey(f.track),lyrics:'OLD VERSION',translation:'OLD TRANSLATION',candidate:{album:'Album'}});await fs.writeFile(path.join(f.music,'01.test.lrc'),'NEW USER VERSION');
 const qq=new QQMetadata(path.join(f.base,'data'),{sidecar:f.sidecar});const cached=await qq.cached(f.track);assert.equal(cached.lyrics,'NEW USER VERSION');assert.equal(cached.translation,'');
});

test('PNG and WebP covers keep their true format beside music and never create a hidden cache',async t=>{
 const f=await fixture(t),png=Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);await f.sidecar.write(f.track,{mid,trackKey:trackKey(f.track),candidate:{album:'Album'},lyrics:''},png);
 assert.deepEqual(await fs.readFile(path.join(f.music,'01.test.cover.png')),png);const loaded=await f.sidecar.readFlat(f.track,trackKey(f.track));assert.equal(loaded.coverMime,'image/png');assert.equal(loaded.cover,true);await assert.rejects(fs.access(path.join(f.music,'01.test.cover.jpg')));
 await f.sidecar.write(f.track,{mid,trackKey:trackKey(f.track)},Buffer.from([255,216,0,0]));assert.deepEqual(await fs.readFile(path.join(f.music,'01.test.cover.png')),png);assert.equal((await fs.readdir(f.music)).some(n=>n.startsWith('.')),false);
});
