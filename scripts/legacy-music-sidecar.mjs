import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
export const SIDECAR_DIRECTORY = '.soundscapemusic';
export const LEGACY_SIDECAR_DIRECTORY = '.rhine-music';

const within=(root,file)=>{const r=path.relative(root,file);return r===''||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r)};
const digest=value=>createHash('sha256').update(value).digest('hex');
async function bounded(file,max){const stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>max)throw Error('无效或过大的资料缓存');return fs.readFile(file)}
async function directory(parent,name,create){
 const target=path.join(parent,name);
 if(create)await fs.mkdir(target).catch(e=>{if(e.code!=='EEXIST')throw e});
 const stat=await fs.lstat(target);
 if(!stat.isDirectory()||stat.isSymbolicLink()||path.resolve(await fs.realpath(target))!==path.resolve(target))throw Error('资料目录不能是符号链接或重解析点');
 return target;
}
async function writeOnce(file,bytes){
 const value=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes);
 try{const old=await bounded(file,8*1024*1024);if(old.equals(value))return}catch(e){if(e.code!=='ENOENT')throw e}
 const temp=file+'.'+randomUUID()+'.tmp';
 try{await fs.writeFile(temp,value,{flag:'wx'});await fs.rename(temp,file)}finally{await fs.rm(temp,{force:true})}
}
/** A path-independent binding kept next to the audio, never inside its tags. */
export class LegacyMusicSidecar {
 constructor(store){this.store=store}
 async readAuto(track,key,cacheName=SIDECAR_DIRECTORY){
  try{
   const loc=await this.location(track,false,cacheName),name='auto-'+digest(key).slice(0,20),entry=await directory(loc.entry,name,false);
   const meta=JSON.parse((await bounded(path.join(entry,'metadata.json'),1024*1024)).toString('utf8'));
   if(meta.trackKey!==key||!/^[A-Za-z0-9]{10,20}$/.test(meta.mid))return null;
   const lyrics=await bounded(path.join(entry,'lyrics.lrc'),1024*1024).then(b=>b.toString('utf8')).catch(()=>'');
   const coverPath=path.join(entry,'cover.jpg'),cover=await bounded(coverPath,8*1024*1024).then(b=>b[0]===255&&b[1]===216).catch(()=>false);
   return lyrics||cover?{...meta,lyrics,translation:'',cover,coverPath:cover?coverPath:undefined,cacheRoot:loc.base,storage:'music-folder',cached:true}:null;
  }catch{return null}
 }
 async writeAuto(track,result,assets){
  const loc=await this.location(track,true),entry=await directory(loc.entry,'auto-'+digest(result.trackKey).slice(0,20),true);
  const metadata=path.join(entry,'metadata.json');
  try{await fs.writeFile(metadata,JSON.stringify({...result,schema:1}),{flag:'wx'})}catch(e){if(e.code!=='EEXIST')throw e;const old=JSON.parse((await bounded(metadata,1024*1024)).toString('utf8'));if(old.mid!==result.mid||old.trackKey!==result.trackKey)throw Error('已有其他版本的自动补全资料，请手动核对')}
  const written={lyrics:false,cover:false};
  for(const [kind,file,bytes]of [['lyrics','lyrics.lrc',assets.lyrics],['cover','cover.jpg',assets.coverBytes]])if(bytes?.length){
   try{await fs.writeFile(path.join(entry,file),bytes,{flag:'wx'});written[kind]=true}catch(e){if(e.code!=='EEXIST')throw e;}
  }
  return {written,cache:await this.readAuto(track,result.trackKey)};
 }
 async location(track,create=false,cacheName=SIDECAR_DIRECTORY){
  const record=this.store.trackPath(track.id);if(!record)throw Error('本地音乐不可用');
  const [audio,root]=await Promise.all([fs.realpath(record.path),fs.realpath(record.root)]);
  if(!within(root,audio))throw Error('歌曲已移出音乐目录');
  const stat=await fs.stat(audio),name=path.basename(audio)+(record.cueNumber?` · CUE ${String(record.cueNumber).padStart(2,'0')}`:'')+(record.sacdTrack?` · ${String(record.sacdTrack).padStart(2,'0')}`:'');
  const key=createHash('sha256').update(JSON.stringify([name,stat.size])).digest('hex').slice(0,24);
  const base=await directory(path.dirname(audio),create?SIDECAR_DIRECTORY:cacheName,create);
  const tracks=await directory(base,'tracks',create),covers=await directory(base,'covers',create);
  const entry=await directory(tracks,key,create);
  return {base,covers,entry,name,size:stat.size};
 }
 async read(track,key){
  for(const cacheName of [SIDECAR_DIRECTORY,LEGACY_SIDECAR_DIRECTORY]){
  try{
   const loc=await this.location(track,false,cacheName),meta=JSON.parse((await bounded(path.join(loc.entry,'metadata.json'),1024*1024)).toString('utf8'));
   if(meta.schema!==1||meta.trackKey!==key||meta.file!==loc.name||meta.size!==loc.size||!/^[A-Za-z0-9]{10,20}$/.test(meta.mid))continue;
   const lyrics=(await bounded(path.join(loc.entry,'lyrics.lrc'),1024*1024).catch(()=>Buffer.alloc(0))).toString('utf8');
   const translation=(await bounded(path.join(loc.entry,'translation.zh.lrc'),1024*1024).catch(()=>Buffer.alloc(0))).toString('utf8');
   if(meta.lyricsSHA256&&meta.lyricsSHA256!==digest(lyrics)||meta.translationSHA256&&meta.translationSHA256!==digest(translation))continue;
   const coverPath=/^[a-f0-9]{64}\.jpg$/.test(meta.coverFile||'')?path.join(loc.covers,meta.coverFile):undefined;
   const cover=coverPath?await bounded(coverPath,8*1024*1024).then(b=>b[0]===255&&b[1]===216).catch(()=>false):false;
   return {...meta,lyrics,translation,cover,coverPath:cover?coverPath:undefined,cacheRoot:loc.base,storage:'music-folder',cached:true};
  }catch{}
  }
  return null;
 }
 async write(track,result,coverBytes){
  const loc=await this.location(track,true);let coverFile;
  if(coverBytes){coverFile=createHash('sha256').update(coverBytes).digest('hex')+'.jpg';await writeOnce(path.join(loc.covers,coverFile),coverBytes)}
  await writeOnce(path.join(loc.entry,'lyrics.lrc'),result.lyrics||'');
  await writeOnce(path.join(loc.entry,'translation.zh.lrc'),result.translation||'');
  const {lyrics,translation,coverPath,cacheRoot,storage,cached,...metadata}=result;
  await writeOnce(path.join(loc.entry,'metadata.json'),JSON.stringify({...metadata,schema:1,file:loc.name,size:loc.size,coverFile,cover:!!coverFile,lyricsSHA256:digest(result.lyrics||''),translationSHA256:digest(result.translation||'')},null,2));
  return {...result,storage:'music-folder',storageMessage:'已保存到歌曲目录的 .soundscapemusic，随音乐文件夹携带。',coverPath:coverFile?path.join(loc.covers,coverFile):undefined,cacheRoot:loc.base};
 }
}
