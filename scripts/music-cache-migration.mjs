import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {trackKey} from './qq-metadata.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const within=(root,file)=>{const r=path.relative(root,file);return r===''||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r)};
async function inventory(base){
 const files=[],dirs=[];let metadata=0;
 const visit=async(folder,rel='')=>{
  const stat=await fs.lstat(folder);if(!stat.isDirectory()||stat.isSymbolicLink()||path.resolve(await fs.realpath(folder))!==path.resolve(folder))throw Error('旧缓存含链接，已保留');dirs.push(folder);
  for(const entry of await fs.readdir(folder,{withFileTypes:true})){
   const name=(rel?rel+'/':'')+entry.name,file=path.join(folder,entry.name);
   if(entry.isDirectory()){
    if(!/^(covers|tracks|tracks\/[a-f0-9]{24}|tracks\/[a-f0-9]{24}\/auto-[a-f0-9]{20})$/.test(name))throw Error('旧缓存含未知目录，已保留');
    await visit(file,name);continue;
   }
   if(!entry.isFile()||! /^(covers\/[a-f0-9]{64}\.jpg|tracks\/[a-f0-9]{24}\/(?:metadata\.json|lyrics\.lrc|translation\.zh\.lrc)|tracks\/[a-f0-9]{24}\/auto-[a-f0-9]{20}\/(?:metadata\.json|lyrics\.lrc|cover\.jpg))$/.test(name))throw Error('旧缓存含未知文件，已保留');
   const s=await fs.lstat(file);if(s.isSymbolicLink()||s.size>8*1024*1024||!within(base,await fs.realpath(file)))throw Error('旧缓存文件不安全，已保留');
   const bytes=await fs.readFile(file);if(name.endsWith('metadata.json')){const value=JSON.parse(bytes.toString('utf8'));if(value.schema!==1||typeof value.trackKey!=='string'||!/^[A-Za-z0-9]{10,20}$/.test(value.mid||''))throw Error('旧缓存来源无法确认，已保留');metadata++;}
   files.push({file,name,digest:hash(bytes)});
  }
 };await visit(base);if(files.length&&!metadata)throw Error('没有可识别的应用缓存记录，已保留');return {files,dirs};
}
async function archiveAndRemove(base,dataDir){
 const original=await inventory(base),destination=path.resolve(dataDir,'legacy-music-cache-backups',hash(base).slice(0,20)+'-'+randomUUID());
 if(within(base,destination))throw Error('备份目录不能位于旧缓存内');
 if(original.files.length)await fs.mkdir(destination,{recursive:true});
 for(const file of original.files){const bytes=await fs.readFile(file.file);if(hash(bytes)!==file.digest)throw Error('旧缓存正在变化，已保留');const target=path.join(destination,...file.name.split('/'));await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,bytes,{flag:'wx'});if(hash(await fs.readFile(target))!==file.digest)throw Error('备份校验失败，已保留');}
 const latest=await inventory(base);if(JSON.stringify(latest.files.map(f=>[f.name,f.digest]).sort())!==JSON.stringify(original.files.map(f=>[f.name,f.digest]).sort()))throw Error('旧缓存正在变化，已保留');
 // Delete only verified application files, and remove directories only when empty.
 for(const file of latest.files){if(!within(base,await fs.realpath(file.file))||hash(await fs.readFile(file.file))!==file.digest)throw Error('旧缓存发生变化，停止清理');await fs.unlink(file.file);}
 for(const dir of latest.dirs.sort((a,b)=>b.length-a.length))await fs.rmdir(dir);
 return destination;
}
export async function migrateMusicCaches(store,sidecar,migrateExternal){
 const result={migrated:0,cleaned:0,retained:0,errors:[]},folders=new Map();
 for(const album of store.index.albums)for(const item of album.tracks){const record=store.trackRecord(item.id);if(!record||record.offline)continue;const track={...record.track,albumTitle:record.albumTitle};try{const loc=await sidecar.paths(track);if(!folders.has(loc.folder))folders.set(loc.folder,[]);folders.get(loc.folder).push(track);}catch{}}
 for(const [folder,tracks]of folders){
  if(migrateExternal)for(const track of tracks)try{await migrateExternal(track)}catch(error){result.errors.push(error.message);}
  for(const name of ['.soundscapemusic','.rhine-music']){const base=path.join(folder,name);try{await fs.lstat(base);}catch(e){if(e.code==='ENOENT')continue;result.retained++;continue;}
   try{
    await inventory(base);if(!store.dataDir)throw Error('缺少安全备份目录，旧缓存已保留');
    for(const track of tracks){const migrated=await sidecar.migrate(track,trackKey(track));if(migrated&&(migrated.written.lyrics||migrated.written.cover))result.migrated++;}
    await archiveAndRemove(base,store.dataDir);result.cleaned++;
   }catch(error){result.retained++;result.errors.push(error.message);}
  }
 }return result;
}
