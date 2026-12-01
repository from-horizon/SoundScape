import {localAssetStem} from './local-lyric-names.mjs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { parseFile } from 'music-metadata'

export function classifyLyrics(text) {
 const lines=String(text||'').replace(/\[[^\]\r\n]*\]/g,'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
 const marker=/^(?:纯音乐(?:\s*[，,]?\s*请欣赏)?|此歌曲为没有填词的纯音乐(?:\s*[，,]?\s*请(?:您)?欣赏)?|instrumental(?: music)?|純音樂(?:\s*[，,]?\s*請欣賞)?)[。.!！\s]*$/i
 if(lines.length&&lines.every(s=>marker.test(s)))return {status:'instrumental',reason:'本地歌词文件已标注纯音乐'}
 if(lines.length&&lines.every(s=>/^(?:暂无歌词|暂时没有歌词|无歌词|no lyrics(?: available)?)[。.!！\s]*$/i.test(s)))return {status:'missing',reason:'本地仅有无歌词提示，不能据此认定纯音乐'}
 return lines.length?{status:'present',reason:'已有本地歌词文件'}:{status:'missing',reason:'未找到有效的本地歌词文件'}
}
// Demo、引子、序曲、过渡段与口白本来就没有歌词，不该算“缺歌词”催着去补。
const NARRATION_TITLE=/\b(?:demo|intro|introduction|interlude|prelude|overture|talking|skit|narration|prologue|epilogue)\b|口白|旁白|引子|序曲|试听|前奏曲/i
const NARRATION_KNOWN=[[/today evening news|晚间新闻/i],[/my lips are dry.*talking/i]]
/** 曲名是否属于“非歌曲”（Demo/引子/对白），这类不要求歌词。 */
export function isNarrationTitle(title,albumTitle=''){
 const text=String(title||'').normalize('NFKC')
 if(!text)return false
 if(NARRATION_TITLE.test(text))return true
 return NARRATION_KNOWN.some(([pattern])=>pattern.test(text)||pattern.test(String(albumTitle||'')))
}
/** 先按歌词文件判状态；没有歌词时再看曲名是不是 Demo/引子/对白。 */
export function classifyTrackLyrics(text,title,albumTitle){
 const base=classifyLyrics(text)
 if(base.status==='missing'&&isNarrationTitle(title,albumTitle))return {status:'narration',reason:'曲目是 Demo、引子或对白，通常没有歌词（可不补）'}
 return base
}
const within=(root,file)=>{const r=path.relative(root,file);return r===''||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r)}
async function readablePicture(file,root){
 const [actual,base]=await Promise.all([fs.realpath(file),fs.realpath(root)])
 if(!within(base,actual))return false
 const stat=await fs.stat(actual);if(!stat.isFile()||stat.size<8)return false
 const handle=await fs.open(actual,'r'),head=Buffer.alloc(16)
 try{await handle.read(head,0,16,0)}finally{await handle.close()}
 return head[0]===255&&head[1]===216||head.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||head.toString('ascii',0,3)==='GIF'||head.toString('ascii',0,2)==='BM'||head.toString('ascii',0,4)==='RIFF'&&head.toString('ascii',8,12)==='WEBP'
}
async function location(store,id){
 const d=store.trackPath(id);if(!d)throw Error('歌曲不可用')
 const [file,root]=await Promise.all([fs.realpath(d.path),fs.realpath(d.root)])
 if(!within(root,file))throw Error('文件已移出音乐目录')
 const stem=localAssetStem(file,d)
 return {...d,file,root,directory:path.dirname(file),stem}
}
async function localPictures(directory,root,depth=0,entries,stem){
 let failed=false
 entries=entries||await fs.readdir(directory,{withFileTypes:true})
 // Check a named album/track cover first so a folder with dozens of scans returns immediately.
 const preferred=name=>/^(?:cover|folder|front|albumart|album|封面)\.(?:jpe?g|png|webp)$/i.test(name)||/\.cover\.(?:jpe?g|png|webp)$/i.test(name)
 for(const entry of [...entries].sort((a,b)=>Number(preferred(b.name))-Number(preferred(a.name)))){
  if(entry.isFile()&&/\.(jpe?g|png|webp|gif|bmp)$/i.test(entry.name))try{
   const file=await fs.realpath(path.join(directory,entry.name));if(!within(root,file))continue
   const stat=await fs.stat(file);if(!stat.isFile()||stat.size<8)continue
   const handle=await fs.open(file,'r');const head=Buffer.alloc(16)
   try{await handle.read(head,0,16,0)}finally{await handle.close()}
   if(head[0]===255&&head[1]===216||head.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||head.toString('ascii',0,3)==='GIF'||head.toString('ascii',0,2)==='BM'||head.toString('ascii',0,4)==='RIFF'&&head.toString('ascii',8,12)==='WEBP')return 'present'
  }catch{failed=true}
  if(false&&entry.isDirectory()&&/^(?:covers?|artworks?|scans?|booklet)$/i.test(entry.name))try{
   const sub=await fs.realpath(path.join(directory,entry.name));if(!within(root,sub))continue
   const status=await localPictures(sub,root,depth+1,undefined,stem);if(status==='present')return status;if(status==='unknown')failed=true
  }catch{failed=true}
 }
 return failed?'unknown':'missing'
}
const ALBUM_COVER=/^(?:cover|folder|front|albumart|album|封面)\.(?:jpe?g|png|webp)$/i
export async function inspectTrackMetadata(store,qq,id,readLocal,parser=parseFile){
 const record=store.trackRecord(id)
 const result={status:'unavailable',reason:'目录离线或歌曲不可用',cover:{embedded:'unknown',local:'unknown',track:'unknown',album:'unknown',status:'unknown'}}
 if(!record||record.offline)return result
 let loc;try{loc=await location(store,id)}catch{return result}
 try{const local=await readLocal(store,id);Object.assign(result,local.found?classifyLyrics(local.text):{status:'missing',reason:'未找到同目录同名歌词文件'},{source:'本地 LRC'})}catch{result.reason='歌词文件未能完整读取'}
 // Read the folder once and reuse it for both the "any picture" and named-cover checks.
 let entries=[];try{entries=await fs.readdir(loc.directory,{withFileTypes:true})}catch{}
 try{result.cover.local=await localPictures(loc.directory,loc.root,0,entries,loc.stem)}catch{}
 // Album art is the folder-level standard name; a per-track sidecar is a separate layer.
 const names=entries.filter(entry=>entry.isFile()).map(entry=>entry.name)
 const fold=name=>name.normalize('NFKC').toLowerCase()
 const pictureAt=async name=>{if(!name)return 'missing';try{return await readablePicture(path.join(loc.directory,name),loc.root)?'present':'missing'}catch{return 'missing'}}
 const albumName=names.find(name=>ALBUM_COVER.test(name))
 const trackName=names.find(name=>['jpg','jpeg','png','webp'].some(ext=>fold(name)===fold(loc.stem+'.cover.'+ext)))
 result.cover.album=await pictureAt(albumName)
 result.cover.track=await pictureAt(trackName)
 result.cover.albumPath=albumName?path.join(loc.directory,albumName):undefined
 result.cover.trackPath=trackName?path.join(loc.directory,trackName):undefined
 // Parsing audio for embedded art is expensive and only matters when no local cover exists.
 if(!/\.iso$/i.test(loc.file)&&!loc.sacdTrack)try{
  const metadata=await parser(loc.file,{duration:false,skipCovers:false})
  result.cover.embedded=metadata.common?.picture?.some(p=>p.data?.length>0)?'present':'missing'
 }catch{} // Unsupported containers stay unknown, never falsely missing.
 else if(loc.sacdTrack&&store.sacd?.inspect)try{
  const info=await store.sacd.inspect(loc.file);
  if(info.tracks?.length){result.cover.embedded='not-applicable';result.cover.note='SACD 镜像不使用常规歌曲内嵌图片标签，已检查独立本地封面';}
 }catch{}
 result.cover.preferred=result.cover.embedded==='present'?'embedded':result.cover.local==='present'?'local':undefined
 result.cover.status=[result.cover.embedded,result.cover.local].includes('present')?'present':[result.cover.embedded,result.cover.local].includes('unknown')?'unknown':'missing'
 return result
}
export async function createInstrumentalLyrics(store,id){
 const record=store.trackRecord(id);if(!record||record.offline)throw Error('本地歌曲不可用')
 const loc=await location(store,id),fold=s=>s.normalize('NFKC').toLocaleLowerCase('en-US')
 const entries=await fs.readdir(loc.directory)
 if(entries.some(name=>fold(name)===fold(loc.stem+'.lrc')))throw Error('已有同名歌词文件，未覆盖；请检查或编辑现有文件')
 const target=path.join(loc.directory,loc.stem+'.lrc')
 // The filename comes only from a validated track, never from a client-supplied path.
 await fs.writeFile(target,'纯音乐 请欣赏',{encoding:'utf8',flag:'wx'})
 return {ok:true,text:'纯音乐 请欣赏'}
}
