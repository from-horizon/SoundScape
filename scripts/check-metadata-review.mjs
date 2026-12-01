import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {classifyLyrics,classifyTrackLyrics,isNarrationTitle,inspectTrackMetadata,createInstrumentalLyrics} from './metadata-review.mjs'
import {QQMetadata} from './qq-metadata.mjs'
test('another song sidecar cannot cover this track, including a stale album artwork index',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'soundscape-wrong-cover-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const audio=path.join(dir,'mine.flac'),other=path.join(dir,'other.cover.jpg');await fs.writeFile(audio,'audio');await fs.writeFile(other,Buffer.from([255,216,0,0,0,0,0,0]));
 const store={trackRecord:()=>({track:{id:'track-a'},albumTitle:'Album',albumId:'a'}),trackPath:()=>({path:audio,root:dir}),artworkFile:()=>({path:other,allowedRoot:dir})};const inspect=()=>inspectTrackMetadata(store,{cached:async()=>null},'track-a',async()=>({found:false}),async()=>({common:{}}));assert.equal((await inspect()).cover.status,'present');await fs.writeFile(path.join(dir,'mine.cover.jpg'),Buffer.from([255,216,0,0,0,0,0,0]));assert.equal((await inspect()).cover.status,'present');
});

test('local files determine lyric presence; names and embedded lyrics do not exempt missing files',()=>{
 for(const title of ['梁祝','Song (Instrumental)','歌曲（伴奏版）'])assert.equal(classifyLyrics('',title).status,'missing')
 assert.equal(classifyLyrics('纯音乐 请欣赏').status,'instrumental')
 assert.equal(classifyLyrics('[00:00.00]纯音乐，请欣赏').status,'instrumental')
 assert.equal(classifyLyrics('[ar:Artist]').status,'missing')
 assert.equal(classifyLyrics('[00:01]Actual lyric').status,'present')
})
test('Demo / 引子 / 对白 are not treated as missing lyrics',()=>{
 for(const title of ['心乱飞(Acappella Demo)','Overture-找自己 (Live)','Introduction (Album Version)','Talking-The Power Of Soul Power (Live)','今天晚间新闻(Today Evening News)','第 1 乐章 序曲'])assert.equal(isNarrationTitle(title),true,title)
 for(const title of ['普通朋友','Song (Instrumental)','永远的第一天'])assert.equal(isNarrationTitle(title),false,title)
 assert.equal(classifyTrackLyrics('','心乱飞(Acappella Demo)','').status,'narration')
 assert.equal(classifyTrackLyrics('','今天晚间新闻(Today Evening News)','').status,'narration')
 // 真有歌词文件时仍按文件判定，不会被曲名改写。
 assert.equal(classifyTrackLyrics('[00:01]Actual lyric','Intro').status,'present')
 assert.equal(classifyTrackLyrics('','普通朋友').status,'missing')
})
test('independently inspect embedded and local artwork, lyric files and unreadable files',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'soundscape-review2-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}))
 const file=path.join(dir,'song.wav');await fs.writeFile(file,'audio')
 let local='',cached='',picture=false,offline=false
 const store={trackRecord:()=>({offline,track:{id:'track-a',title:'Song (Instrumental)'},albumTitle:'Album'}),trackPath:()=>({path:file,root:dir})}
 const qq={cached:async(track,options)=>{assert.equal(options.readOnly,true);return {lyrics:cached,cover:true,coverPath:path.join(dir,'removed-cover.jpg'),cacheRoot:dir}}}
 const read=async()=>({found:!!local,text:local})
 const parser=async()=>({common:{lyrics:[{text:'Embedded lyric'}],picture:picture?[{data:Buffer.from('image')}]:[]}})
 const inspect=()=>inspectTrackMetadata(store,qq,'track-a',read,parser)
 let result=await inspect();assert.equal(result.status,'missing');assert.equal(result.cover.status,'missing');assert.equal(result.cover.album,'missing');assert.equal(result.cover.track,'missing')
 picture=true;result=await inspect();assert.equal(result.cover.embedded,'present');assert.equal(result.cover.local,'missing');assert.equal(result.cover.status,'present')
 picture=false;await fs.mkdir(path.join(dir,'cover'));await fs.writeFile(path.join(dir,'cover','front.png'),Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0,0,0,0,0]))
 result=await inspect();assert.equal(result.cover.local,'missing');assert.equal(result.cover.embedded,'missing');assert.equal(result.cover.status,'missing')
 local='纯音乐 请欣赏';assert.equal((await inspect()).status,'instrumental')
 local='';cached='[00:01]Local cached lyric';assert.equal((await inspect()).status,'missing')
 assert.equal((await inspectTrackMetadata(store,qq,'track-a',async()=>{throw Error('EACCES')},parser)).status,'unavailable')
 offline=true;assert.equal((await inspect()).cover.status,'unknown')
 offline=false;await fs.writeFile(path.join(dir,'cover.jpg'),Buffer.from([255,216,255,224,0,16,74,70,73,70,0]));await fs.writeFile(path.join(dir,'song.cover.png'),Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0,0,0,0,0]))
 result=await inspect();assert.equal(result.cover.album,'present');assert.equal(result.cover.track,'present');assert.equal(result.cover.albumPath,path.join(dir,'cover.jpg'))
 assert.deepEqual((await fs.readdir(dir)).sort(),['cover','cover.jpg','song.cover.png','song.wav'])
})
test('create exact one-line pure music file, protect existing files and distinguish segments',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'soundscape-pure-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}))
 const file=path.join(dir,'album.wav');await fs.writeFile(file,'audio');let cueNumber
 const store={trackRecord:()=>({offline:false}),trackPath:()=>({path:file,root:dir,cueNumber})}
 await createInstrumentalLyrics(store,'track-a');assert.equal(await fs.readFile(path.join(dir,'album.lrc'),'utf8'),'纯音乐 请欣赏')
 await assert.rejects(createInstrumentalLyrics(store,'track-a'),/已有同名/)
 cueNumber=1;await createInstrumentalLyrics(store,'track-b');assert.equal(await fs.readFile(path.join(dir,'album.01.lrc'),'utf8'),'纯音乐 请欣赏')
 cueNumber=2;await fs.writeFile(path.join(dir,'ALBUM.02.LRC'),'Keep original');await assert.rejects(createInstrumentalLyrics(store,'track-c'),/已有同名/)
 assert.equal(await fs.readFile(path.join(dir,'ALBUM.02.LRC'),'utf8'),'Keep original')
 const outside={trackRecord:()=>({offline:false}),trackPath:()=>({path:file,root:path.join(dir,'other')})};await fs.mkdir(path.join(dir,'other'));await assert.rejects(createInstrumentalLyrics(outside,'track-x'))
})
test('read-only QQ cache access does not migrate or write sidecars',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'soundscape-readonly-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  let writes=0;const track={id:'track-a',title:'Song',artist:'Artist',albumTitle:'Album',duration:123}
  const {trackKey}=await import('./qq-metadata.mjs');const metadata={mid:'00000000000001',trackKey:trackKey(track),cover:false}
  const qq=new QQMetadata(dir,{sidecar:{read:async()=>null,write:async()=>{writes++;throw Error('unexpected write')}}})
  await fs.mkdir(path.join(dir,track.id),{recursive:true});await fs.writeFile(path.join(dir,track.id,'selection.json'),JSON.stringify({mid:metadata.mid}))
  const target=qq.directoryFor(track,metadata.mid);await fs.mkdir(target,{recursive:true});await fs.writeFile(path.join(target,'metadata.json'),JSON.stringify(metadata));await fs.writeFile(path.join(target,'lyrics.lrc'),'[00:01]Cached lyric')
  assert.equal((await qq.cached(track,{readOnly:true})).lyrics,'[00:01]Cached lyric');assert.equal(writes,0)
})
