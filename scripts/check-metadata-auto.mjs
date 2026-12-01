import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {strictQQMatch,albumLyricsMatch} from './strict-qq-match.mjs'
import {autoSupplement} from './metadata-auto.mjs'
import {MusicSidecar} from './music-sidecar.mjs'
import {QQMetadata,trackKey} from './qq-metadata.mjs'
import {inspectTrackMetadata} from './metadata-review.mjs'
const track={id:'track-a',title:'Song',artist:'Artist',albumTitle:'Album',duration:120};
const candidate={mid:'00000000000001',title:'Song',artists:['Artist'],album:'Album',albumMid:'00000000000002',duration:121,source:'https://y.qq.com/n/ryqq/songDetail/00000000000001'};
test('strict auto match requires exact names, full artists and <=3s duration; version only breaks ties',()=>{
 assert.equal(strictQQMatch(track,[candidate]).candidate.mid,candidate.mid);
 for(const edit of [{title:'Songs'},{title:'Song (Live)'},{artists:['Another']},{artists:['Artist','Guest']},{duration:0},{duration:NaN},{duration:124},{duration:123.5}])assert.equal(strictQQMatch(track,[{...candidate,...edit}]).candidate,null);
 // A single compliant candidate is accepted even when the edition label differs; this keeps
 // manual selection consistent with the automatic <=3s rule.
 for(const edit of [{duration:122},{duration:123},{album:'Album Live'},{album:'Album Remastered'}])assert.equal(strictQQMatch(track,[{...candidate,...edit}]).candidate.mid,candidate.mid);
 assert.equal(strictQQMatch({...track,duration:0},[candidate]).candidate,null);
 assert.equal(strictQQMatch({...track,artist:'Artist / Guest'},[{...candidate,artists:['Guest','Artist']}]).candidate.mid,candidate.mid);
 assert.equal(strictQQMatch({...track,title:'ＳＯＮＧ'},[candidate]).candidate.mid,candidate.mid);
 assert.equal(strictQQMatch({...track,artist:'未知艺术家'},[{...candidate,artists:['未知艺术家']}]).candidate,null);
});
test('ambiguity is not resolved by score or order; only unique exact album resolves ties',()=>{
 const second={...candidate,mid:'00000000000003'};
 assert.equal(strictQQMatch(track,[candidate,second]).candidate,null);
 assert.equal(strictQQMatch(track,[{...second,album:'Other'},candidate]).candidate.mid,candidate.mid);
 assert.equal(strictQQMatch({...track,albumTitle:''},[candidate,second]).candidate,null);
 assert.equal(strictQQMatch(track,[candidate,candidate]).candidate.mid,candidate.mid);
});
test('same album + same title + close duration is adopted for missing lyrics',()=>{
 // 同专辑同名曲目因母带差异差 8 秒，歌手写成拼音也不影响采纳。
 assert.equal(albumLyricsMatch(track,[{...candidate,duration:128,artists:['Artist Pinyin']}]).candidate.mid,candidate.mid);
 // 时长过远（>15 秒）或歌名/歌手都不同则不采纳。
 assert.equal(albumLyricsMatch(track,[{...candidate,duration:140}]).candidate,null);
 assert.equal(albumLyricsMatch(track,[{...candidate,album:'Other',artists:['Another'],duration:120}]).candidate,null);
 assert.equal(albumLyricsMatch(track,[{...candidate,title:'Other Song',duration:120}]).candidate,null);
 // 专辑名被翻成另一种语言时，同歌名 + 同版本 + 歌手一致 + ≤3 秒仍可采纳。
 assert.equal(albumLyricsMatch(track,[{...candidate,album:'专辑精选',duration:122}]).candidate.mid,candidate.mid);
 // 现场版不能顶替录音室版。
 assert.equal(albumLyricsMatch(track,[{...candidate,title:'Song (Live)',album:'Other',duration:121}]).candidate,null);
});
test('automatic assets are flat, additive, readable after restart and preserve originals',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'soundscape-auto-files-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'song.wav');await fs.writeFile(file,'ORIGINAL AUDIO');
 const store={dataDir:path.join(dir,'appdata'),trackPath:()=>({path:file,root:dir})},sidecar=new MusicSidecar(store),key=trackKey(track),meta={trackKey:key,mid:candidate.mid,candidate,source:candidate.source};
 await sidecar.write(track,{...meta,lyrics:'ORIGINAL LYRICS',translation:'ORIGINAL TRANSLATION'},undefined);
 const saved=await sidecar.writeAuto(track,meta,{lyrics:'NEW LYRICS',coverBytes:Buffer.from([255,216,0,0,0,0,0,0])});assert.equal(saved.written.lyrics,false);assert.equal(saved.written.cover,true);
 const loc=await sidecar.paths(track);const before=await fs.readFile(loc.cover);await sidecar.writeAuto(track,{...meta,mid:'00000000000004'},{lyrics:'REPLACEMENT',coverBytes:Buffer.from([255,216,1,1,1,1,1,1])});
 assert.equal(await fs.readFile(loc.lyrics,'utf8'),'ORIGINAL LYRICS');assert.deepEqual(await fs.readFile(loc.cover),before);assert.equal(await fs.readFile(file,'utf8'),'ORIGINAL AUDIO');
 const qq=new QQMetadata(path.join(dir,'old-cache'),{sidecar:new MusicSidecar(store)}),merged=await qq.cached(track,{readOnly:true});assert.equal(merged.lyrics,'ORIGINAL LYRICS');assert.equal(merged.cover,true);
 assert.equal((await fs.readdir(dir)).some(n=>n==='.soundscapemusic'||n==='.rhine-music'),false);
});test('auto pipeline skips complete/invalid tracks, retains ambiguity, rechecks before writing and records failures',async()=>{
 let local={status:'missing',cover:{status:'missing'}},searches=0,writes=0;
 const store={trackRecord:()=>({track,albumTitle:track.albumTitle})};
 const qq={search:async()=>{searches++;return [candidate]},fetchSupplement:async()=>({lyrics:'[00:01]Actual lyric',coverBytes:Buffer.from([255,216]),errors:[]}),sidecar:{writeAuto:async()=>{writes++;local={status:'present',cover:{status:'present'}};return {written:{lyrics:true,cover:true},cache:{}}}}};
 const inspect=async()=>local;
 assert.equal((await autoSupplement(store,qq,track.id,inspect)).auto.state,'filled');assert.equal(writes,1);
 await autoSupplement(store,qq,track.id,inspect);assert.equal(searches,1);
 local={status:'missing',cover:{status:'missing'}};qq.search=async()=>[candidate,{...candidate,mid:'00000000000003'}];assert.equal((await autoSupplement(store,qq,track.id,inspect)).auto.state,'review');assert.equal(writes,1);
 qq.search=async()=>[candidate];qq.fetchSupplement=async()=>{local={status:'present',cover:{status:'present'}};return {lyrics:'NEW',coverBytes:Buffer.from([255,216]),errors:[]}};
 await autoSupplement(store,qq,track.id,inspect);assert.equal(writes,1,'user files added while searching must win');
 local={status:'missing',cover:{status:'missing'}};qq.search=async()=>{throw Error('Network unavailable')};assert.equal((await autoSupplement(store,qq,track.id,inspect)).auto.state,'failed');
 const invalid={trackRecord:()=>({track:{...track,duration:0},albumTitle:'Album'})};let network=false;assert.equal((await autoSupplement(invalid,{search:()=>{network=true}},track.id,inspect)).auto.state,'review');assert.equal(network,false);
});
test('valid SACD containers use local artwork detection instead of unsupported tag errors',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'soundscape-auto-sacd-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'disc.iso');await fs.writeFile(file,'SACD TEST');
 const store={trackRecord:()=>({track,albumTitle:'Album'}),trackPath:()=>({path:file,root:dir,sacdTrack:1}),sacd:{inspect:async()=>({tracks:[{duration:120}]})}};
 const result=await inspectTrackMetadata(store,{cached:async()=>null},track.id,async()=>({found:false}),async()=>{throw Error('must not use music tag parser for ISO')});
 assert.equal(result.cover.embedded,'not-applicable');assert.equal(result.cover.status,'missing');
});
test('provider downloads only requested fields and accepts explicit instrumental evidence',async()=>{
 const requests=[];let pure=false;
 const qq=new QQMetadata('unused',{interval:0,fetcher:async url=>{requests.push(String(url));return String(url).includes('lyric')?new Response(JSON.stringify({code:0,lyric:pure?'[00:00]纯音乐，请欣赏':'[00:01]Actual line'})):new Response(Buffer.from([255,216,0,0,0,0,0,0]),{headers:{'content-type':'image/jpeg'}})}});
 let result=await qq.fetchSupplement(track,candidate,{lyrics:true,cover:false});assert.match(result.lyrics,/Actual/);assert.equal(requests.length,1);
 pure=true;result=await qq.fetchSupplement(track,candidate,{lyrics:true,cover:false});assert.equal(result.lyrics,'纯音乐 请欣赏');assert.equal(result.errors.length,0);
 result=await qq.fetchSupplement(track,candidate,{lyrics:false,cover:true});assert.ok(result.coverBytes);assert.equal(requests.length,3);
});
test('a matching recording on a different album may fill lyrics but never that album cover',async()=>{
 let local={status:'missing',cover:{status:'missing'}},requested;
 const store={trackRecord:()=>({track,albumTitle:'Album'})};
 const qq={search:async()=>[{...candidate,album:'Another Album'}],fetchSupplement:async(t,c,need)=>{requested=need;return {lyrics:'Actual lyric',coverBytes:undefined,errors:[]}},sidecar:{writeAuto:async()=>{local={status:'present',cover:{status:'missing'}};return {written:{lyrics:true,cover:false},cache:{}}}}};
 const result=await autoSupplement(store,qq,track.id,async()=>local);
 assert.equal(requested.cover,false);assert.equal(requested.lyrics,true);assert.equal(result.auto.state,'review');assert.match(result.auto.reason,/专辑与本地不同/);
});



test('same album cannot bypass edition validation for vocal and instrumental recordings',()=>{
 const instrumental={...track,title:track.title+' (Instrumental)'};
 assert.equal(albumLyricsMatch(instrumental,[candidate]).candidate,null);
 assert.equal(albumLyricsMatch(instrumental,[candidate],{sameAlbumOnly:true}).candidate,null);
 const liveAlbum={...candidate,album:track.albumTitle+' (Live)'};
 assert.equal(albumLyricsMatch(track,[liveAlbum]).candidate,null);
});
