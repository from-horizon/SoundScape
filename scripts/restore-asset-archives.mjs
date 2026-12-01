import fs from 'node:fs/promises';import path from 'node:path';
import {matchingAssets} from './acquire-metadata.mjs';import {trackKey} from './qq-metadata.mjs';
// Read-only archive discovery. Restored assets are created beside audio; archives remain intact.
export async function restoreAssetArchives(store,sidecar,dataDir,onProgress=()=>{}){
 const records=store.index.albums.flatMap(a=>a.tracks.map(t=>store.trackRecord(t.id))).filter(r=>r&&!r.offline),tracks=records.map(r=>({...r.track,albumTitle:r.albumTitle}));
 const byKey=new Map();for(const t of tracks){const k=trackKey(t);byKey.set(k,[...(byKey.get(k)||[]),t]);}
 const result={records:0,lyrics:0,covers:0,errors:[]};
 async function visit(folder,base){let entries;try{entries=await fs.readdir(folder,{withFileTypes:true})}catch{return;}
  for(const e of entries){const file=path.join(folder,e.name);if(e.isSymbolicLink())continue;if(e.isDirectory()){await visit(file,base);continue;}if(e.name!=='metadata.json')continue;
   try{const meta=JSON.parse(await fs.readFile(file,'utf8'));if(typeof meta.trackKey!=='string')continue;result.records++;
    let bound=byKey.get(meta.trackKey);if(!bound){const [title,artist,album,duration]=JSON.parse(meta.trackKey);const c={mid:meta.mid,title,artists:[artist],album,duration};bound=tracks.filter(t=>matchingAssets(t,[c]).length);}
    if(!bound?.length)continue;
    const lyrics=await fs.readFile(path.join(folder,'lyrics.lrc'),'utf8').catch(()=>''),translation=await fs.readFile(path.join(folder,'translation.zh.lrc'),'utf8').catch(()=>'');
    let cover;
    if(meta.coverFile&&/^[a-f0-9]{64}\.jpg$/.test(meta.coverFile)){const relative=path.relative(base,folder).split(path.sep),p=relative.indexOf('tracks');if(p>=0)cover=path.join(base,...relative.slice(0,p),'covers',meta.coverFile);}
    else if(meta.cover)cover=path.join(folder,'cover.jpg');
    const coverBytes=cover?await fs.readFile(cover).catch(()=>undefined):undefined;
    for(const t of bound){const saved=await sidecar.writeAuto(t,{...meta,trackKey:trackKey(t)},{lyrics,translation,coverBytes});if(saved.written.lyrics)result.lyrics++;if(saved.written.cover)result.covers++;}
   }catch(error){if(result.errors.length<30)result.errors.push(error.message)}onProgress(result);
  }
 }
 for(const name of ['qq-cache-v1','legacy-music-cache-backups'])await visit(path.join(dataDir,name),path.join(dataDir,name));
 return result;
}
