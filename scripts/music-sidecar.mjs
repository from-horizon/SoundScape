import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {LegacyMusicSidecar,SIDECAR_DIRECTORY,LEGACY_SIDECAR_DIRECTORY} from './legacy-music-sidecar.mjs';
import {decodeLocalText} from './text-decoding.mjs';
import {musicImageFormat} from './music-image.mjs';
import {usableAssetLyrics} from './asset-matching.mjs';
export {SIDECAR_DIRECTORY,LEGACY_SIDECAR_DIRECTORY};
const hash=v=>createHash('sha256').update(v).digest('hex');
const norm=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
const within=(root,file)=>{const r=path.relative(root,file);return r===''||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r)};
async function read(file,max){const stat=await fs.lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>max)throw Error('资料文件不安全或过大');return fs.readFile(file)}
async function create(file,bytes){if(!bytes?.length)return false;try{await fs.writeFile(file,bytes,{flag:'wx'});return true}catch(e){if(e.code==='EEXIST')return false;throw e}}
async function saveInvalid(loc,file,bytes,valid,dataDir){
 if(!bytes?.length)return false;
 try{if(await create(file,bytes))return true;const old=await read(file,8*1024*1024);if(valid(old))return false;
  if(!dataDir)throw Error('无效旧文件需要备份目录，未覆盖');
  const backups=path.join(dataDir,'asset-replacement-backups');await fs.mkdir(backups,{recursive:true});const backup=path.join(backups,hash(file+'#'+hash(old))+path.extname(file));await fs.writeFile(backup,old,{flag:'wx'}).catch(e=>{if(e.code!=='EEXIST')throw e});
  if(!(await fs.readFile(backup)).equals(old))throw Error('旧文件备份验证失败');
  if(!within(loc.root,await fs.realpath(file))||!(await read(file,8*1024*1024)).equals(old))throw Error('文件在获取过程中变化，已保留');
  const temp=file+'.'+randomUUID()+'.tmp';try{await fs.writeFile(temp,bytes,{flag:'wx'});await fs.rename(temp,file)}finally{await fs.rm(temp,{force:true})}return true;
 }catch(error){throw error}
}
export class MusicSidecar{
 constructor(store){this.store=store;this.legacy=new LegacyMusicSidecar(store);this.bindings=new Map();this.pending=new Map()}
 async paths(track){
  const record=this.store.trackPath(track.id);if(!record)throw Error('本地歌曲不可用');
  const [audio,root]=await Promise.all([fs.realpath(record.path),fs.realpath(record.root)]);if(!within(root,audio))throw Error('歌曲已移出音乐目录');
  const stem=path.parse(audio).name+(record.cueNumber?'.'+String(record.cueNumber).padStart(2,'0'):'')+(record.sacdTrack?'.'+String(record.sacdTrack).padStart(2,'0'):'');
  const folder=path.dirname(audio),entries=await fs.readdir(folder),actual=name=>path.join(folder,entries.find(n=>n.normalize('NFKC').toLowerCase()===name.normalize('NFKC').toLowerCase())||name);
  const covers=['jpg','jpeg','png','webp'].map(ext=>stem+'.cover.'+ext).filter(name=>entries.some(n=>n.normalize('NFKC').toLowerCase()===name.normalize('NFKC').toLowerCase()));
  let coverName=covers[0]||stem+'.cover.jpg';
  if(covers.length>1)for(const name of covers)try{if(musicImageFormat(await read(actual(name),8*1024*1024))){coverName=name;break;}}catch{}
  return {audio,root,folder,stem,lyrics:actual(stem+'.lrc'),translation:actual(stem+'.zh.lrc'),cover:actual(coverName),binding:hash(audio+'#'+stem)};
 }
 async metadata(loc){if(this.bindings.has(loc.binding))return this.bindings.get(loc.binding);for(const folder of [this.store.dataDir,...this.store.metadataReadDirs||[]].filter(Boolean))try{return JSON.parse((await read(path.join(folder,'file-metadata-v1',loc.binding+'.json'),1024*1024)).toString('utf8'))}catch{}return {}}
 async saveMetadata(loc,value){this.bindings.set(loc.binding,value);if(!this.store.dataDir)return;const folder=path.join(this.store.dataDir,'file-metadata-v1');await fs.mkdir(folder,{recursive:true});const target=path.join(folder,loc.binding+'.json'),temp=target+'.'+randomUUID()+'.tmp';try{await fs.writeFile(temp,JSON.stringify(value),{flag:'wx'});await fs.rename(temp,target)}finally{await fs.rm(temp,{force:true})}}
 async readFlat(track,key){
  try{const loc=await this.paths(track),meta=await this.metadata(loc),lyrics=await read(loc.lyrics,1024*1024).then(decodeLocalText).catch(()=>''),translation=await read(loc.translation,1024*1024).then(decodeLocalText).catch(()=>'');
   const format=await read(loc.cover,8*1024*1024).then(musicImageFormat).catch(()=>null),cover=!!format;
   if(!lyrics.trim()&&!cover)return null;const binding=lyrics.trim()?(meta.lyrics||{}):(meta.cover||{}),candidate=binding.candidate||{title:track.title,artists:[track.artist],album:track.albumTitle};
   return {...binding,candidate,mid:binding.mid||'',trackKey:key,lyrics,translation,cover,coverMime:format?.mime,coverPath:cover?loc.cover:undefined,cacheRoot:loc.root,storage:'music-folder',cached:true,errors:[],lyricsCandidate:meta.lyrics?.candidate,coverCandidate:meta.cover?.candidate,source:binding.source||'',fetchedAt:binding.fetchedAt};
  }catch{return null}
 }
 async readAuto(track,key){return this.readFlat(track,key)}
 async readLegacy(track,key){const normal=await this.legacy.read(track,key),auto=await this.legacy.readAuto(track,key)||await this.legacy.readAuto(track,key,LEGACY_SIDECAR_DIRECTORY);let value=normal||auto;if(normal&&auto)value={...normal,lyrics:normal.lyrics?.trim()?normal.lyrics:auto.lyrics,cover:normal.cover||auto.cover,coverPath:normal.cover?normal.coverPath:auto.coverPath,cacheRoot:normal.cover?normal.cacheRoot:auto.cacheRoot};
  if(value?.cover){value={...value,coverCandidate:(normal?.cover?normal:auto)?.candidate};}if(value?.cover&&norm(value.coverCandidate?.album)!==norm(track.albumTitle))value={...value,cover:false,coverPath:undefined};return value;
 }
 async read(track,key){const flat=await this.readFlat(track,key),old=await this.readLegacy(track,key);if(!flat)return old;if(!old)return flat;return {...old,...flat,lyrics:flat.lyrics?.trim()?flat.lyrics:old.lyrics,translation:flat.lyrics?.trim()?flat.translation||(flat.lyrics.trim()===old.lyrics?.trim()?old.translation:''):old.translation,cover:flat.cover||old.cover,coverPath:flat.cover?flat.coverPath:old.coverPath,cacheRoot:flat.cover?flat.cacheRoot:old.cacheRoot}}
 async writeAssets(track,result,assets){
  const loc=await this.paths(track),previous=this.pending.get(loc.binding)||Promise.resolve();
  const task=previous.catch(()=>{}).then(async()=>{
   const meta=await this.metadata(loc),written={lyrics:false,cover:false};
   written.lyrics=assets.replaceInvalid?await saveInvalid(loc,loc.lyrics,assets.lyrics,b=>{try{return !!usableAssetLyrics(decodeLocalText(b))}catch{return false}},this.store.dataDir):await create(loc.lyrics,assets.lyrics);
   if(written.lyrics){meta.lyrics=result;if(assets.translation)await create(loc.translation,assets.translation)}
   else if(meta.lyrics?.mid===result.mid&&assets.translation)await create(loc.translation,assets.translation);
   if(assets.coverBytes?.length){const format=musicImageFormat(assets.coverBytes);if(!format)throw Error('封面图片格式无效');let exists=false;try{await fs.lstat(loc.cover);exists=true}catch(e){if(e.code!=='ENOENT')throw e}if(assets.replaceInvalid){const target=path.join(loc.folder,loc.stem+'.cover.'+format.extension);written.cover=await saveInvalid(loc,exists?loc.cover:target,assets.coverBytes,b=>!!musicImageFormat(b),this.store.dataDir);if(written.cover&&exists&&loc.cover!==target)try{await fs.rm(target,{force:true});await fs.rename(loc.cover,target)}catch{/* 同目录重命名失败时保留原文件名，内容已替换 */}} else if(!exists)written.cover=await create(path.join(loc.folder,loc.stem+'.cover.'+format.extension),assets.coverBytes);}
   if(written.cover)meta.cover={...result,candidate:result.coverCandidate||result.candidate};
   if(written.lyrics||written.cover)await this.saveMetadata(loc,meta);
   return {written,cache:await this.readFlat(track,result.trackKey)};
  });this.pending.set(loc.binding,task);try{return await task}finally{if(this.pending.get(loc.binding)===task)this.pending.delete(loc.binding)}
 }
 async writeAuto(track,result,assets){return this.writeAssets(track,result,assets)}
 /** Save an album-level cover.jpg|png|webp beside the audio, never replacing a valid one. */
 async writeAlbumCover(track,bytes){
  const format=musicImageFormat(bytes);if(!format)throw Error('封面图片格式无效');
  const loc=await this.paths(track),target=path.join(loc.folder,'cover.'+format.extension);
  if(!within(loc.root,target))throw Error('封面目标不在音乐目录');
  let entries=[];try{entries=await fs.readdir(loc.folder)}catch{}
  const existing=entries.find(name=>/^(?:cover|folder|front|albumart|album|封面)\.(?:jpe?g|png|webp)$/i.test(name));
  if(existing)try{if(musicImageFormat(await read(path.join(loc.folder,existing),8*1024*1024)))return {written:false,path:path.join(loc.folder,existing),reason:'已有专辑封面'}}catch{}
  const temp=target+'.'+randomUUID()+'.tmp';
  try{await fs.writeFile(temp,bytes,{flag:'wx'});await fs.rename(temp,target)}finally{await fs.rm(temp,{force:true})}
  return {written:true,path:target};
 }
 async write(track,result,coverBytes){
  const saved=await this.writeAssets(track,result,{lyrics:result.lyrics,translation:result.translation,coverBytes});
  return {...result,...saved.cache,errors:result.errors||[],storage:'music-folder',storageMessage:'歌词和封面已保存到歌曲同一目录；已有文件保持不变。',written:saved.written};
 }
 async migrate(track,key){const old=await this.readLegacy(track,key);if(!old)return null;let coverBytes;if(old.cover)try{coverBytes=await read(old.coverPath,8*1024*1024)}catch{}return this.writeAssets(track,old,{lyrics:old.lyrics,translation:old.translation,coverBytes})}
}

